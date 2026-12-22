import crypto from 'crypto';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import { createDefaultConsoleThemeConfig, db, generateNextUniqueInvoiceNumber, toPublicUser } from './db.ts';
import { cacheStore } from './cache.ts';
import {
  calculateBranchCommission,
  calculateOrderTotalsServer,
  formatTime12h,
  generateUniqueOrderNumber,
  getPakistanNow,
  isBranchOpenNow,
  resolveTenantBillingConfig,
  toPakistanDateStr,
} from './money.ts';
import {
  decryptSecret,
  encryptSecret,
  formatPosActorRole,
  generateId,
  generateOneTimePassword,
  generateReceiptToken,
  generateUniqueUserCode,
  hashPassword,
  parseCookies,
  SESSION_COOKIE_NAME,
  serializeClearSessionCookie,
  serializeSessionCookie,
  signSessionToken,
  signWebhookPayload,
  verifyPassword,
  verifySessionToken,
  verifyWebhookSignature,
} from './security.ts';
import {
  SUPER_ADMIN_MODULES,
  assertTenantAccess,
  getBossAllowedBranchIds,
  hasBossBranchAccess,
  hasPermission,
  hasSuperPermission,
  isFullAccessBoss,
  isPrimarySuperAdmin,
  normalizeSuperAdminPermissions,
} from './permissions.ts';
import {
  deleteUploadedFileByUrl,
  getImageContentType,
  resolveSafeUploadPath,
  saveValidatedImageUpload,
  saveValidatedLogoUpload,
} from './uploads.ts';
import { runScheduledBillingCycle } from './billingScheduler.ts';
import {
  applyRestaurantTrialUpdate,
  computeTrialInfo,
  enforceTrialExpiries,
  isRestaurantTrialExpired,
} from './trialManager.ts';
import {
  buildKotEscPosBuffer,
  buildReceiptEscPosBuffer,
  dispatchDirectPrint,
  isAllowedPrintBridgeUrl,
  testPrinterConnectivity,
} from './escpos.ts';
import {
  buildMonthlyAttendanceGrid,
  buildShiftClosingReconciliation,
  computePayrollForMonth,
  computeSalesChannelMetrics,
  createWhatsAppPairingQr,
  creditLoyaltyForOrder,
  dispatchWhatsAppMessage,
  expirePastReservations,
  findReservationOverlap,
  hashOtpValue,
  isRiderUser,
  normalizePhoneKey,
  resolveOrderPaymentChannel,
  sanitizeShiftForManager,
  validateOpenWaGatewayUrl,
  verifyOtpValue,
} from './operations.ts';
import type {
  AttendanceStatus,
  BankAccountSetting,
  BillingMode,
  Branch,
  BranchShiftSession,
  CashDepositEntry,
  ConsoleThemeConfig,
  Deal,
  DealTarget,
  DeliveryLocation,
  DomainRecord,
  EmployeeDesignation,
  Invoice,
  InvoiceBranchLine,
  LoyaltyCampaign,
  MaintenanceInfo,
  MaintenanceScheduleConfig,
  MenuItem,
  Order,
  OrderDetailPayload,
  OrderStatus,
  PaymentChannel,
  PaymentSubmission,
  PlatformReceiptSettings,
  PosCategory,
  PosMenuItem,
  PrinterConfig,
  ReceiptTemplateId,
  Restaurant,
  RestaurantDetailedReport,
  RestaurantFloor,
  RestaurantReceiptSettings,
  SuperAdminActionKey,
  SuperAdminModuleKey,
  SuperCustomerRecord,
  SupportChatMessage,
  SupportChatThread,
  TableReservation,
  User,
  UserRole,
  WhatsAppOtpSession,
} from '../shared/types.ts';
import { TRIAL_EXPIRED_MESSAGE } from '../shared/types.ts';
import {
  DEFAULT_CONSOLE_LOGIN_CONFIG,
  diffLoginPageSections,
  normalizeLoginPageConfig,
} from '../shared/loginPageConfig.ts';

interface AuthedRequest extends Request {
  user?: User;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || '127.0.0.1';
}

function sanitizeRestaurantForClient(r: Restaurant) {
  return {
    ...r,
    trialInfo: computeTrialInfo(r),
    paymentGateway: {
      provider: r.paymentGateway.provider,
      mode: r.paymentGateway.mode,
      merchantId: r.paymentGateway.merchantId,
      apiKeyLast4: r.paymentGateway.apiKeyLast4,
      apiSecretLast4: r.paymentGateway.apiSecretLast4,
      hasKeys: Boolean(r.paymentGateway.apiKeyEncrypted && r.paymentGateway.apiSecretEncrypted),
      allowCash: r.paymentGateway.allowCash,
      lastTestedAt: r.paymentGateway.lastTestedAt,
      lastTestStatus: r.paymentGateway.lastTestStatus,
    },
  };
}

function stripOrderTransactionUuid<T extends Order>(order: T): Omit<T, 'transactionUuid'> {
  const { transactionUuid: _tx, ...rest } = order;
  return rest;
}

function stripOrdersTransactionUuid<T extends Order>(orders: T[]): Omit<T, 'transactionUuid'>[] {
  return orders.map(stripOrderTransactionUuid);
}

function resolveReceiptSettings(restaurant?: Restaurant | null): PlatformReceiptSettings {
  const base = db.state.platformSettings.receiptSettings;
  const ov: RestaurantReceiptSettings | undefined = restaurant?.receiptSettings;
  if (!ov) return base;
  return {
    logoUrl: ov.logoUrl !== undefined ? ov.logoUrl : base.logoUrl,
    headerText: ov.headerText !== undefined ? ov.headerText : base.headerText,
    footerText: ov.footerText !== undefined ? ov.footerText : base.footerText,
    reviewQrUrl: ov.reviewQrUrl !== undefined ? ov.reviewQrUrl : base.reviewQrUrl,
    reviewQrDescription:
      ov.reviewQrDescription !== undefined ? ov.reviewQrDescription : base.reviewQrDescription,
    defaultTemplateId: ov.defaultTemplateId || base.defaultTemplateId,
    availableTemplateIds: base.availableTemplateIds,
    updatedAt: ov.updatedAt || base.updatedAt,
  };
}

function isBranchPosEnabled(rest: Restaurant, branch: Branch): boolean {
  if (rest.suspended) return false;
  if (typeof branch.posEnabled === 'boolean') return branch.posEnabled;
  return rest.permissions?.posModuleEnabled !== false;
}

function isBranchDineInEnabled(rest: Restaurant, branch: Branch): boolean {
  if (rest.suspended) return false;
  if (typeof branch.dineInEnabled === 'boolean') return branch.dineInEnabled;
  return Boolean(rest.dineInEnabled);
}

function isBranchWebOrderingEnabled(rest: Restaurant, branch: Branch): boolean {
  if (rest.suspended || !rest.orderingEnabled || !branch.orderingEnabled) return false;
  if (typeof branch.webOrderingEnabled === 'boolean') return branch.webOrderingEnabled;
  return true;
}

function generateUniqueBranchPin(branchId: string, usedPins: Set<string>): string {
  for (let i = 0; i < 900; i++) {
    const candidate = String(Math.floor(100 + Math.random() * 900));
    if (!usedPins.has(candidate)) {
      usedPins.add(candidate);
      return candidate;
    }
  }
  const fallback = String(100 + ((usedPins.size + branchId.length) % 900));
  usedPins.add(fallback);
  return fallback;
}

function getEffectiveMaintenanceState(): MaintenanceInfo {
  const ps = db.state.platformSettings;
  const sched = ps.maintenanceSchedule;
  const now = Date.now();
  let schedActive = false;
  if (sched?.enabled) {
    const startMs = sched.startAt ? Date.parse(sched.startAt) : NaN;
    const endMs = sched.endAt ? Date.parse(sched.endAt) : NaN;
    if (!Number.isNaN(endMs) && now > endMs) {
      sched.enabled = false;
      ps.maintenanceMode = ps.maintenanceMode;
      db.save();
    } else if (!Number.isNaN(startMs)) {
      if (now >= startMs && (Number.isNaN(endMs) || now <= endMs)) {
        schedActive = true;
      }
    } else if (Number.isNaN(endMs) || now <= endMs) {
      schedActive = true;
    }
  }
  const manualEnabled = Boolean(ps.maintenanceMode);
  const active = manualEnabled || schedActive;
  const resumeAt = sched?.enabled && sched.endAt ? sched.endAt : undefined;
  return {
    active,
    manualEnabled,
    scheduledEnabled: Boolean(sched?.enabled),
    startAt: sched?.startAt,
    endAt: sched?.endAt,
    resumeAt: active ? resumeAt : undefined,
    message: sched?.message,
  };
}

function normalizeOrderSearch(q: string): string {
  return q.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function matchesOrderNumber(orderNumber: string, rawQuery: string): boolean {
  const cleanQuery = normalizeOrderSearch(rawQuery);
  if (!cleanQuery) return false;
  const cleanNum = normalizeOrderSearch(orderNumber);
  if (cleanNum === cleanQuery) return true;
  const digitsOnly = orderNumber.split('-')[1] || '';
  if (/^\d+$/.test(cleanQuery)) {
    return digitsOnly === cleanQuery.padStart(6, '0') || digitsOnly.endsWith(cleanQuery);
  }
  return cleanNum.includes(cleanQuery);
}

// Forward-only status validation (with KDS 'preparing' -> 'ready' stage)
const DELIVERY_FLOW: OrderStatus[] = [
  'received',
  'preparing',
  'ready',
  'out_for_delivery',
  'delivered',
];
const PICKUP_FLOW: OrderStatus[] = ['received', 'preparing', 'ready', 'completed'];
const DINEIN_FLOW: OrderStatus[] = ['received', 'preparing', 'ready', 'completed'];

function getAllowedNextStatus(order: Order): OrderStatus | null {
  if (order.status === 'rejected' || order.status === 'delivered' || order.status === 'completed') {
    return null;
  }
  // Support legacy seeded states gracefully
  if (order.status === 'accepted') return 'ready';
  if (order.status === 'ready_for_pickup') return 'completed';
  const flow =
    order.orderType === 'delivery'
      ? DELIVERY_FLOW
      : order.orderType === 'pickup'
        ? PICKUP_FLOW
        : DINEIN_FLOW;
  const idx = flow.indexOf(order.status);
  if (idx === -1 || idx >= flow.length - 1) return null;
  return flow[idx + 1];
}

function redactCustomerOrders(restaurantId: string, rawMobile: string): number {
  const targetNorm = rawMobile.trim();
  const redactedTag = `REDACTED-${crypto.createHash('sha256').update(targetNorm).digest('hex').slice(0, 8).toUpperCase()}`;
  let touched = 0;
  for (const ord of db.state.orders) {
    if (ord.restaurantId === restaurantId && ord.customer.mobile === targetNorm) {
      ord.customer.fullName = 'Deleted Customer';
      ord.customer.mobile = redactedTag;
      ord.customer.altMobile = undefined;
      ord.customer.email = undefined;
      ord.customer.deliveryAddress = '[Redacted]';
      touched += 1;
    }
  }
  return touched;
}

export function createApiRouter(io: SocketIOServer): express.Router {
  const router = express.Router();

  // Prevent browser HTTP caching on dynamic JSON APIs + invalidate caches synchronously on writes
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const method = req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          cacheStore.invalidateAllDataCachesSync();
          void cacheStore.invalidateAllDataCaches();
        }
      });
    }
    next();
  });

  // Global Maintenance Mode guard: block operational mutations on Boss & Manager panels
  // while keeping Super Admin, Login/Logout, and Live Support Chat operational.
  router.use((req, res, next) => {
    const method = req.method.toUpperCase();
    if (
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
      (req.path.startsWith('/boss/') || req.path.startsWith('/manager/'))
    ) {
      const maint = getEffectiveMaintenanceState();
      if (maint.active) {
        const resumeHint = maint.resumeAt
          ? ` Service resumes on ${new Date(maint.resumeAt).toLocaleString('en-PK')}.`
          : '';
        res.status(503).json({
          error: `Maintenance Mode is currently ON. Operations and POS order creation are temporarily disabled.${resumeHint}`,
          code: 'MAINTENANCE_MODE',
          maintenance: maint,
        });
        return;
      }
    }
    next();
  });

  function isHttpsRequest(req: Request): boolean {
    return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
  }

  function buildJwtClaimsForUser(user: User) {
    return {
      sub: user.id,
      jti: crypto.randomUUID(),
      userId: user.id,
      role: user.role,
      userCode: user.userCode,
      restaurantId: user.restaurantId,
      branchId: user.branchId,
      branchAccessMode: user.branchAccessMode,
      allowedBranchIds: user.allowedBranchIds,
      isPrimarySuperAdmin: user.isPrimarySuperAdmin,
      isPrimaryBoss: user.isPrimaryBoss,
      tokenVersion: user.tokenVersion,
    };
  }

  function issueUserJwtAndRegister(user: User): { token: string; jti: string; expiresAtIso: string } {
    const durationHours = db.state.platformSettings.sessionDurationHours || 12;
    const claims = buildJwtClaimsForUser(user);
    const token = signSessionToken(claims, durationHours);
    const ttlSeconds = Math.max(60, Math.round(durationHours * 3600));
    cacheStore.registerSessionSync(claims.jti, user.id, user.tokenVersion, ttlSeconds);
    return {
      token,
      jti: claims.jti,
      expiresAtIso: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    };
  }

  function nextUserCode(users: User[] = db.state.users): string {
    const existing = new Set<string>();
    for (const u of users) {
      if (u.userCode && /^\d{6}$/.test(u.userCode)) {
        existing.add(u.userCode);
      }
    }
    return generateUniqueUserCode(existing);
  }

  // Middleware: verify Bearer JWT OR HttpOnly session cookie + Redis revocation check + active user + tokenVersion
  function requireAuth(allowedRoles?: UserRole[], allowMustChangePassword = false) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      const authHeader = req.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
      const token = bearerToken || cookieToken;
      if (!token) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      // Enforce CSRF custom header when browser relies on HttpOnly cookie on mutating routes
      if (!bearerToken && cookieToken && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
        if (req.headers['x-requested-with'] !== 'DineGrid-Console') {
          res.status(403).json({ error: 'Invalid console request header.' });
          return;
        }
      }
      const payload = verifySessionToken(token);
      if (!payload || cacheStore.isSessionRevokedSync(payload.jti)) {
        res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
        return;
      }
      const user = db.state.users.find((u) => u.id === payload.userId);
      if (!user || user.archived) {
        res.status(401).json({ error: 'Account disabled or session revoked.' });
        return;
      }
      if ((user.role === 'boss' || user.role === 'manager') && user.restaurantId) {
        const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
        if (rest && isRestaurantTrialExpired(rest)) {
          enforceTrialExpiries(io);
          res.setHeader('Set-Cookie', serializeClearSessionCookie(isHttpsRequest(req)));
          res.status(403).json({
            error: TRIAL_EXPIRED_MESSAGE,
            code: 'TRIAL_EXPIRED',
          });
          return;
        }
      }
      if (user.disabled || user.tokenVersion !== payload.tokenVersion) {
        res.status(401).json({ error: 'Account disabled or session revoked.' });
        return;
      }
      if (user.mustChangePassword && !allowMustChangePassword) {
        res.status(403).json({
          error: 'You must set a new password before accessing the console.',
          mustChangePassword: true,
        });
        return;
      }
      if (allowedRoles && !allowedRoles.includes(user.role)) {
        res.status(403).json({ error: 'You do not have permission for this action.' });
        return;
      }
      req.user = user;
      next();
    };
  }

  function requireSuperPerm(module: SuperAdminModuleKey, action: SuperAdminActionKey) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!hasSuperPermission(req.user, module, action)) {
        res.status(403).json({
          error: 'You are not authorized to perform this action.',
        });
        return;
      }
      next();
    };
  }

  function requirePrimarySuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
    if (!isPrimarySuperAdmin(req.user)) {
      res.status(403).json({
        error: 'You are not authorized to perform this action.',
      });
      return;
    }
    next();
  }

  function emitRestaurantStatus(rest: Restaurant) {
    const restBranches = db.state.branches.filter((b) => b.restaurantId === rest.id);
    const payload = {
      id: rest.id,
      orderingEnabled: rest.orderingEnabled,
      suspended: rest.suspended,
      dineInEnabled: rest.dineInEnabled,
      menuLayout: rest.menuLayout || 'grid',
      posModuleEnabled: rest.permissions?.posModuleEnabled !== false,
      branchModules: restBranches.map((br) => ({
        branchId: br.id,
        posEnabled: isBranchPosEnabled(rest, br),
        dineInEnabled: isBranchDineInEnabled(rest, br),
        webOrderingEnabled: isBranchWebOrderingEnabled(rest, br),
      })),
    };
    io.to(`restaurant:${rest.id}`).emit('restaurant:updated', payload);
    restBranches.forEach((br) => {
      io.to(`branch:${br.id}`).emit('restaurant:updated', {
        ...payload,
        branchPosEnabled: isBranchPosEnabled(rest, br),
        branchDineInEnabled: isBranchDineInEnabled(rest, br),
        branchWebOrderingEnabled: isBranchWebOrderingEnabled(rest, br),
      });
    });
  }

  // ============================================================================
  // 0. SECURE UPLOAD SERVING & IMAGE UPLOAD ROUTES
  // ============================================================================

  router.get('/uploads/:scope/:tenantFolder/:filename', (req: AuthedRequest, res) => {
    const { scope, tenantFolder, filename } = req.params;
    if (!['menu', 'proofs', 'deposits', 'platform', 'branding'].includes(scope)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    // Payment proofs strictly restricted to Super Admin or owning full-access Boss ONLY (never Manager/Staff)
    if (scope === 'proofs' || scope === 'deposits') {
      const authHeader = req.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
      const token = bearerToken || cookieToken;
      if (!token) {
        res.status(401).json({ error: 'Authentication required to access protected document.' });
        return;
      }
      const payload = verifySessionToken(token);
      if (!payload) {
        res.status(401).json({ error: 'Invalid or expired session.' });
        return;
      }
      const user = db.state.users.find((u) => u.id === payload.userId);
      if (!user || user.disabled || user.archived || user.tokenVersion !== payload.tokenVersion) {
        res.status(401).json({ error: 'Account unavailable.' });
        return;
      }
      if (scope === 'proofs') {
        if (
          user.role !== 'super_admin' &&
          (user.role !== 'boss' || user.restaurantId !== tenantFolder || !isFullAccessBoss(user))
        ) {
          res.status(403).json({ error: 'Access denied: payment proofs are restricted to full-access Restaurant Boss and Super Admin.' });
          return;
        }
      } else {
        if (
          user.role !== 'super_admin' &&
          ((user.role !== 'boss' && user.role !== 'manager' && user.role !== 'staff') ||
            user.restaurantId !== tenantFolder)
        ) {
          res.status(403).json({ error: 'Access denied to branch cash deposit slip.' });
          return;
        }
        if (user.role === 'boss' && !isFullAccessBoss(user)) {
          const matchingDeposit = db.state.cashDeposits.find(
            (d) => d.restaurantId === tenantFolder && d.slipImageUrl?.endsWith(`/${filename}`)
          );
          if (matchingDeposit && !hasBossBranchAccess(user, matchingDeposit.branchId)) {
            res.status(403).json({ error: 'Access denied to branch cash deposit slip.' });
            return;
          }
        }
      }
    }

    const safePath = resolveSafeUploadPath(scope, tenantFolder, filename);
    if (!safePath) {
      res.status(404).json({ error: 'Uploaded file not found.' });
      return;
    }

    const contentType = getImageContentType(filename);
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (contentType === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    }
    res.setHeader(
      'Cache-Control',
      scope === 'proofs' || scope === 'deposits' ? 'private, no-store' : 'public, max-age=86400'
    );
    res.sendFile(safePath);
  });

  const imageUploadSchema = z.object({
    filename: z.string().min(1).max(200),
    mimeType: z.string().min(1).max(80),
    dataBase64: z.string().min(10).max(5_500_000),
    restaurantId: z.string().optional(),
  });

  router.post(
    '/menu-images/upload',
    requireAuth(['super_admin', 'boss', 'manager']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!hasPermission(user, 'menu:image:manage')) {
        res.status(403).json({ error: 'You do not have permission to manage menu images.' });
        return;
      }
      const parsed = imageUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid image payload.' });
        return;
      }
      const targetRestId =
        user.role === 'super_admin' ? parsed.data.restaurantId || '' : user.restaurantId || '';
      const restaurant = db.state.restaurants.find((r) => r.id === targetRestId && !r.archived);
      if (!restaurant) {
        res.status(404).json({ error: 'Target restaurant not found.' });
        return;
      }
      try {
        assertTenantAccess(user, restaurant.id);
        const saved = saveValidatedImageUpload({
          scope: 'menu',
          tenantFolder: restaurant.id,
          filename: parsed.data.filename,
          mimeType: parsed.data.mimeType,
          dataBase64: parsed.data.dataBase64,
        });
        res.status(201).json({ imageUrl: saved.relativeUrl, format: saved.format, bytes: saved.bytes });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Image upload failed.' });
      }
    }
  );

  router.post(
    '/super/branding/upload',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
      const schema = z.object({
        restaurantId: z.string().min(1),
        assetType: z.enum([
          'logo',
          'slider',
          'receipt_logo',
          'receipt_qr',
          'footer_logo',
          'footer_slogan',
          'footer_app',
        ]),
        filename: z.string().min(1).max(200),
        mimeType: z.string().min(1).max(80),
        dataBase64: z.string().min(10).max(5_500_000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid branding image payload.' });
        return;
      }
      const rest = db.state.restaurants.find(
        (r) => r.id === parsed.data.restaurantId && !r.archived
      );
      if (!rest) {
        res.status(404).json({ error: 'Target restaurant not found.' });
        return;
      }
      try {
        const allowSvg = ['logo', 'receipt_logo', 'footer_logo', 'footer_slogan'].includes(
          parsed.data.assetType
        );
        const saved = allowSvg
          ? saveValidatedLogoUpload({
              scope: 'branding',
              tenantFolder: rest.id,
              filename: parsed.data.filename,
              mimeType: parsed.data.mimeType,
              dataBase64: parsed.data.dataBase64,
            })
          : saveValidatedImageUpload({
              scope: 'branding',
              tenantFolder: rest.id,
              filename: parsed.data.filename,
              mimeType: parsed.data.mimeType,
              dataBase64: parsed.data.dataBase64,
            });
        res.status(201).json({ imageUrl: saved.relativeUrl, format: saved.format, bytes: saved.bytes });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Branding upload failed.' });
      }
    }
  );

  // ============================================================================
  // 1. PUBLIC STOREFRONT & ORDERING ROUTES
  // ============================================================================

  router.get('/public/stores', async (_req, res) => {
    const maint = getEffectiveMaintenanceState();
    const cached = await cacheStore.getJson<Record<string, unknown>>('public', 'stores');
    if (cached) {
      res.json({
        ...cached,
        maintenanceMode: maint.active,
        maintenanceInfo: maint,
        consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
      });
      return;
    }
    const stores = db.state.restaurants
      .filter((r) => !r.archived)
      .map((r) => {
        const restBranches = db.state.branches.filter((b) => b.restaurantId === r.id);
        const primaryDomain =
          db.state.domains.find((d) => d.restaurantId === r.id && d.isPrimary)?.hostname ||
          `${r.slug}.${db.state.platformSettings.mainDomain}`;
        return {
          id: r.id,
          name: r.name,
          slug: r.slug,
          primaryDomain,
          orderingEnabled: r.orderingEnabled,
          suspended: r.suspended,
          dineInEnabled: restBranches.some((br) => isBranchDineInEnabled(r, br)),
          storefrontLogoUrl: r.storefrontLogoUrl,
          showStorefrontName: r.showStorefrontName !== false,
          branchCount: restBranches.length,
          cities: Array.from(new Set(restBranches.map((b) => b.city))),
          theme: r.theme,
        };
      });
    const payload = {
      maintenanceMode: maint.active,
      maintenanceInfo: maint,
      consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
      mainDomain: db.state.platformSettings.mainDomain,
      stores,
    };
    await cacheStore.setJson('public', 'stores', payload, 30);
    res.json(payload);
  });

  // Always accessible so customers can view menu/categories/prices/images even when ordering is disabled or suspended
  router.get('/public/store/:slug', async (req, res) => {
    const slug = req.params.slug.toLowerCase().trim();
    const restaurant = db.state.restaurants.find((r) => r.slug === slug && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant storefront not found.' });
      return;
    }

    const maint = getEffectiveMaintenanceState();
    const buildPublicBranches = () =>
      db.state.branches
        .filter((b) => b.restaurantId === restaurant.id)
        .map((b) => ({
          ...b,
          monthlyFee: undefined,
          commissionRate: undefined,
          printers: undefined,
          posEnabled: isBranchPosEnabled(restaurant, b),
          dineInEnabled: isBranchDineInEnabled(restaurant, b),
          webOrderingEnabled: isBranchWebOrderingEnabled(restaurant, b),
          openStatus: isBranchOpenNow(b, restaurant),
        }));

    const cachedBase = await cacheStore.getJson<Record<string, unknown>>('public', `store:${slug}`);
    if (cachedBase) {
      res.json({
        ...cachedBase,
        maintenanceMode: maint.active,
        maintenanceInfo: maint,
        consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
        branches: buildPublicBranches(),
      });
      return;
    }

    const branches = buildPublicBranches();
    const deliveryLocations = db.state.deliveryLocations.filter(
      (l) => l.restaurantId === restaurant.id
    );
    const categories = db.state.categories
      .filter((c) => c.restaurantId === restaurant.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const addonGroups = db.state.addonGroups.filter((g) => g.restaurantId === restaurant.id);
    const menuItems = db.state.menuItems.filter((m) => m.restaurantId === restaurant.id);
    const branchIds = new Set(branches.map((b) => b.id));
    const branchMenuOverrides = db.state.branchMenuOverrides.filter((o) =>
      branchIds.has(o.branchId)
    );

    const today = getPakistanNow();
    const activePromos = db.state.discounts
      .filter(
        (d) =>
          d.restaurantId === restaurant.id &&
          d.active &&
          (d.weekdays.length === 0 || d.weekdays.includes(today.weekday))
      )
      .map((d) => ({
        id: d.id,
        name: d.name,
        couponCode: d.couponCode,
        type: d.type,
        value: d.value,
        minOrderAmount: d.minOrderAmount,
        maxDiscountAmount: d.maxDiscountAmount,
        branchIds: d.branchIds,
        orderTypes: d.orderTypes,
        isAutomatic: !d.couponCode,
      }));

    const primaryDomain =
      db.state.domains.find((d) => d.restaurantId === restaurant.id && d.isPrimary)?.hostname ||
      `${restaurant.slug}.${db.state.platformSettings.mainDomain}`;

    const waConfig = db.state.whatsappConfigs.find((w) => w.restaurantId === restaurant.id);

    const storePayload = {
      maintenanceMode: maint.active,
      maintenanceInfo: maint,
      consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
      restaurant: sanitizeRestaurantForClient(restaurant),
      whatsappConnected: waConfig?.status === 'connected',
      primaryDomain,
      todayStr: today.dateStr,
      branches,
      deliveryLocations,
      categories,
      addonGroups,
      menuItems,
      branchMenuOverrides,
      activePromos,
      deals: db.state.deals.filter((d) => {
        if (d.restaurantId !== restaurant.id || !d.active) return false;
        if (d.startDate && today.dateStr < d.startDate.slice(0, 10)) return false;
        if (d.endDate && today.dateStr > d.endDate.slice(0, 10)) return false;
        return true;
      }),
    };
    await cacheStore.setJson('public', `store:${slug}`, storePayload, 20);
    res.json(storePayload);
  });

  // Public Loyalty lookup for storefront (campaigns + customer earned rewards)
  router.get('/public/store/:slug/loyalty', (req, res) => {
    const slug = req.params.slug.toLowerCase().trim();
    const restaurant = db.state.restaurants.find((r) => r.slug === slug && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (restaurant.permissions?.loyaltyModuleEnabled === false) {
      res.json({ enabled: false, campaigns: [], progress: [], rewards: [] });
      return;
    }
    const campaigns = db.state.loyaltyCampaigns.filter(
      (c) => c.restaurantId === restaurant.id && c.active
    );
    const rawMobile = String(req.query.mobile || '').trim();
    const phoneKey = rawMobile ? normalizePhoneKey(rawMobile) : '';
    const progress = phoneKey
      ? db.state.loyaltyProgress.filter(
          (p) => p.restaurantId === restaurant.id && normalizePhoneKey(p.mobile) === phoneKey
        )
      : [];
    const rewards = phoneKey
      ? db.state.customerRewards.filter(
          (r) =>
            r.restaurantId === restaurant.id &&
            normalizePhoneKey(r.mobile) === phoneKey &&
            r.status === 'available'
        )
      : [];
    res.json({ enabled: true, campaigns, progress, rewards });
  });

  // Public Reservation availability feed (for future online booking integration; returns disabled if module is off)
  router.get('/public/store/:slug/reservations/availability', (req, res) => {
    const slug = req.params.slug.toLowerCase().trim();
    const restaurant = db.state.restaurants.find((r) => r.slug === slug && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (!restaurant.permissions?.reservationModuleEnabled) {
      res.json({ enabled: false, floors: [], tables: [], reservedSlots: [] });
      return;
    }
    const pkNow = getPakistanNow();
    const nowTimeHHMM = `${String(Math.floor(pkNow.minutesSinceMidnight / 60)).padStart(2, '0')}:${String(
      pkNow.minutesSinceMidnight % 60
    ).padStart(2, '0')}`;
    if (expirePastReservations(db.state.reservations, pkNow.dateStr, nowTimeHHMM)) {
      db.save();
    }
    const branchId = String(req.query.branchId || '').trim();
    const date = String(req.query.date || pkNow.dateStr).trim();
    const floors = db.state.floors.filter(
      (f) => f.restaurantId === restaurant.id && (!branchId || f.branchId === branchId)
    );
    const tables = db.state.dineInTables.filter(
      (t) => t.restaurantId === restaurant.id && t.active && (!branchId || t.branchId === branchId)
    );
    const reservedSlots = db.state.reservations
      .filter(
        (r) =>
          r.restaurantId === restaurant.id &&
          r.reservationDate === date &&
          (!branchId || r.branchId === branchId) &&
          (r.status === 'confirmed' || r.status === 'seated')
      )
      .map((r) => ({
        tableId: r.tableId,
        floorId: r.floorId,
        reservationTime: r.reservationTime,
        durationMinutes: r.durationMinutes,
        status: r.status,
      }));
    res.json({ enabled: true, date, floors, tables, reservedSlots });
  });

  // Public WhatsApp OTP checkout verification endpoints
  router.post('/public/store/:slug/otp/request', async (req, res) => {
    const slug = req.params.slug.toLowerCase().trim();
    const restaurant = db.state.restaurants.find((r) => r.slug === slug && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (restaurant.suspended || !restaurant.orderingEnabled) {
      res.status(403).json({ error: 'Online ordering is currently unavailable for this restaurant.' });
      return;
    }
    const schema = z.object({
      branchId: z.string().min(1),
      mobile: z.string().trim().min(7).max(25),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid branch and mobile number are required.' });
      return;
    }
    const branch = db.state.branches.find(
      (b) => b.id === parsed.data.branchId && b.restaurantId === restaurant.id
    );
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const waConfig = db.state.whatsappConfigs.find((w) => w.restaurantId === restaurant.id);
    if (!waConfig || waConfig.status !== 'connected') {
      res.status(503).json({
        error: 'Restaurant WhatsApp OTP sender is not connected yet. Ask the owner to pair WhatsApp in Boss Panel.',
      });
      return;
    }

    const phoneKey = normalizePhoneKey(parsed.data.mobile);
    const nowMs = Date.now();
    const recent = db.state.whatsappOtpSessions.find(
      (s) =>
        s.restaurantId === restaurant.id &&
        s.branchId === branch.id &&
        s.mobile === phoneKey &&
        !s.used &&
        nowMs - new Date(s.lastSentAt).getTime() < 30_000
    );
    if (recent) {
      const waitSec = Math.ceil((30_000 - (nowMs - new Date(recent.lastSentAt).getTime())) / 1000);
      res.status(429).json({ error: `Please wait ${waitSec}s before requesting a new OTP code.` });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const sessionId = generateId('otp');
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(nowMs + 5 * 60 * 1000).toISOString();
    const otpHash = hashOtpValue(otpCode, sessionId);

    const session: WhatsAppOtpSession = {
      id: sessionId,
      restaurantId: restaurant.id,
      branchId: branch.id,
      mobile: phoneKey,
      otpHash,
      attempts: 0,
      used: false,
      verified: false,
      expiresAt,
      lastSentAt: nowIso,
      createdAt: nowIso,
    };

    const dispatch = await dispatchWhatsAppMessage({
      config: waConfig,
      toMobile: parsed.data.mobile,
      branchId: branch.id,
      messageType: 'otp',
      text: `${restaurant.name} (${branch.name}): Your checkout verification OTP is ${otpCode}. Valid for 5 minutes.`,
      outbox: db.state.whatsappOutbox,
    });
    if (!dispatch.ok) {
      db.save();
      res.status(502).json({ error: dispatch.error || 'Failed to send WhatsApp OTP.' });
      return;
    }

    db.state.whatsappOtpSessions.unshift(session);
    if (db.state.whatsappOtpSessions.length > 500) db.state.whatsappOtpSessions.length = 500;
    db.save();
    io.to(`restaurant:${restaurant.id}`).emit('whatsapp:outbox', { branchId: branch.id });

    res.status(201).json({
      ok: true,
      sessionId: session.id,
      maskedMobile: `${phoneKey.slice(0, 4)}****${phoneKey.slice(-2)}`,
      expiresInSeconds: 300,
      resendCooldownSeconds: 30,
    });
  });

  router.post('/public/store/:slug/otp/verify', (req, res) => {
    const slug = req.params.slug.toLowerCase().trim();
    const restaurant = db.state.restaurants.find((r) => r.slug === slug && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    const schema = z.object({
      sessionId: z.string().min(1),
      mobile: z.string().trim().min(7).max(25),
      otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP code.'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OTP request.' });
      return;
    }
    const phoneKey = normalizePhoneKey(parsed.data.mobile);
    const session = db.state.whatsappOtpSessions.find(
      (s) =>
        s.id === parsed.data.sessionId &&
        s.restaurantId === restaurant.id &&
        s.mobile === phoneKey
    );
    if (!session) {
      res.status(404).json({ error: 'OTP session not found for this mobile number.' });
      return;
    }
    if (session.used) {
      res.status(409).json({ error: 'This OTP session has already been used. Request a new code.' });
      return;
    }
    if (Date.now() > new Date(session.expiresAt).getTime()) {
      res.status(410).json({ error: 'OTP code expired. Please request a new code.' });
      return;
    }
    if (session.attempts >= 5) {
      res.status(429).json({ error: 'Too many invalid attempts. Please request a new OTP.' });
      return;
    }

    if (!verifyOtpValue(parsed.data.otp, session.id, session.otpHash)) {
      session.attempts += 1;
      db.save();
      res.status(400).json({ error: `Incorrect OTP code (${5 - session.attempts} attempts remaining).` });
      return;
    }

    session.verified = true;
    session.verificationToken = generateReceiptToken();
    db.save();

    res.json({
      ok: true,
      verificationToken: session.verificationToken,
      expiresAt: session.expiresAt,
    });
  });

  // When dine-in is off or branch suspended, restrict table QR access and NEVER expose dailyCode
  router.get('/public/store/:slug/dinein', (req, res) => {
    const slug = req.params.slug.toLowerCase().trim();
    const branchIdFilter = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const restaurant = db.state.restaurants.find((r) => r.slug === slug && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant storefront not found.' });
      return;
    }
    const restBranches = db.state.branches.filter((b) => b.restaurantId === restaurant.id);
    const enabledBranches = restBranches.filter((b) => isBranchDineInEnabled(restaurant, b));
    if (enabledBranches.length === 0) {
      res.status(404).json({ error: 'Dine-in ordering is not enabled for this restaurant.' });
      return;
    }
    if (branchIdFilter && !enabledBranches.some((b) => b.id === branchIdFilter)) {
      res.status(404).json({ error: 'Dine-in ordering is disabled for this branch.' });
      return;
    }
    const enabledBranchIds = new Set(enabledBranches.map((b) => b.id));
    const tables = db.state.dineInTables
      .filter(
        (t) =>
          t.restaurantId === restaurant.id &&
          t.active &&
          enabledBranchIds.has(t.branchId) &&
          (!branchIdFilter || t.branchId === branchIdFilter)
      )
      .map(({ dailyCode: _hiddenPin, ...safeTable }) => ({
        ...safeTable,
        pinActive: Boolean(safeTable.pinActive),
      }));
    const floors = db.state.floors
      .filter(
        (f) =>
          f.restaurantId === restaurant.id &&
          enabledBranchIds.has(f.branchId) &&
          (!branchIdFilter || f.branchId === branchIdFilter)
      )
      .sort((a, b) => a.sortOrder - b.sortOrder);
    res.json({
      restaurantId: restaurant.id,
      orderingEnabled: restaurant.orderingEnabled && !restaurant.suspended,
      enabledBranchIds: Array.from(enabledBranchIds),
      floors,
      tables,
    });
  });

  const quoteSchema = z.object({
    branchId: z.string().min(1),
    orderType: z.enum(['delivery', 'pickup', 'dine_in']),
    deliveryLocationId: z.string().optional(),
    paymentMethod: z.enum(['cash_on_delivery', 'pay_at_pickup', 'online_payment']).optional(),
    couponCode: z.string().optional(),
    customerMobile: z.string().optional(),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          variationId: z.string().optional(),
          addonIds: z.array(z.string()).default([]),
          quantity: z.number().int().min(1).max(99),
          notes: z.string().max(250).optional(),
        })
      )
      .min(1),
  });

  router.post('/public/store/:slug/quote', (req, res) => {
    const parsed = quoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid cart data.' });
      return;
    }
    const restaurant = db.state.restaurants.find(
      (r) => r.slug === req.params.slug.toLowerCase().trim() && !r.archived
    );
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (restaurant.suspended) {
      res.status(403).json({
        error: 'Account Suspended – Ordering Disabled. Online ordering is currently unavailable.',
      });
      return;
    }
    const branch = db.state.branches.find(
      (b) => b.id === parsed.data.branchId && b.restaurantId === restaurant.id
    );
    if (!branch) {
      res.status(400).json({ error: 'Selected branch does not belong to this restaurant.' });
      return;
    }
    if (parsed.data.orderType === 'dine_in') {
      if (!isBranchDineInEnabled(restaurant, branch)) {
        res.status(404).json({ error: 'Dine-in ordering is disabled for this branch.' });
        return;
      }
    } else if (!isBranchWebOrderingEnabled(restaurant, branch)) {
      res.status(403).json({ error: 'Customer web ordering is currently disabled for this branch.' });
      return;
    }
    const deliveryLoc = parsed.data.deliveryLocationId
      ? db.state.deliveryLocations.find(
          (l) =>
            l.id === parsed.data.deliveryLocationId &&
            l.restaurantId === restaurant.id &&
            l.branchId === branch.id
        )
      : undefined;

    const quoteDateStr = getPakistanNow().dateStr;
    const eligibleMenuItems = db.state.menuItems.filter((m) => {
      if (m.restaurantId !== restaurant.id) return false;
      if (!m.dealId) return true;
      const deal = db.state.deals.find((d) => d.id === m.dealId && d.restaurantId === restaurant.id);
      if (!deal || !deal.active) return false;
      if (deal.branchId && deal.branchId !== branch.id) return false;
      if (deal.startDate && quoteDateStr < deal.startDate.slice(0, 10)) return false;
      if (deal.endDate && quoteDateStr > deal.endDate.slice(0, 10)) return false;
      return true;
    });

    try {
      const totals = calculateOrderTotalsServer({
        restaurant,
        branch,
        orderType: parsed.data.orderType,
        orderSource: 'website',
        paymentMethod: parsed.data.paymentMethod,
        deliveryLocation: deliveryLoc,
        itemsInput: parsed.data.items,
        menuItems: eligibleMenuItems,
        addonGroups: db.state.addonGroups,
        branchOverrides: db.state.branchMenuOverrides,
        discounts: db.state.discounts,
        couponCode: parsed.data.couponCode,
        customerMobile: parsed.data.customerMobile,
        previousOrders: db.state.orders,
      });
      res.json({
        ...totals,
        openStatus: isBranchOpenNow(branch, restaurant),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to calculate totals.' });
    }
  });

  const createOrderSchema = z.object({
    branchId: z.string().min(1),
    orderType: z.enum(['delivery', 'pickup', 'dine_in']),
    tableNumber: z.string().max(20).optional(),
    dailyTableCode: z.string().max(12).optional(),
    deliveryLocationId: z.string().optional(),
    paymentMethod: z.enum(['cash_on_delivery', 'pay_at_pickup', 'online_payment']),
    paymentChannel: z.enum(['cash', 'card', 'qr', 'bank_transfer']).optional(),
    otpVerificationToken: z.string().max(160).optional(),
    couponCode: z.string().max(40).optional(),
    customer: z.object({
      title: z.string().max(12).optional(),
      fullName: z.string().trim().min(2, 'Full name is required.').max(120),
      mobile: z.string().trim().min(7, 'Valid mobile number is required.').max(25),
      altMobile: z.string().max(25).optional(),
      email: z.string().email('Invalid email address.').optional().or(z.literal('')),
      notes: z.string().max(400).optional(),
      deliveryAddress: z.string().max(400).optional(),
      changeRequest: z.number().nonnegative().max(100000).optional(),
    }),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          variationId: z.string().optional(),
          addonIds: z.array(z.string()).default([]),
          quantity: z.number().int().min(1).max(99),
          notes: z.string().max(250).optional(),
        })
      )
      .min(1, 'Your cart is empty.'),
  });

  router.post('/public/store/:slug/orders', (req, res) => {
    const maint = getEffectiveMaintenanceState();
    if (maint.active) {
      const resumeText = maint.resumeAt
        ? ` Service will resume on ${new Date(maint.resumeAt).toLocaleString('en-PK')}.`
        : '';
      res.status(503).json({
        error: `Ordering is temporarily paused during scheduled maintenance.${resumeText}`,
        code: 'MAINTENANCE_MODE',
        maintenance: maint,
      });
      return;
    }

    const restaurant = db.state.restaurants.find(
      (r) => r.slug === req.params.slug.toLowerCase().trim() && !r.archived
    );
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (restaurant.suspended) {
      res.status(403).json({
        error: 'Account Suspended – Ordering Disabled. Online ordering is currently unavailable for this restaurant.',
      });
      return;
    }

    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order details.' });
      return;
    }
    const data = parsed.data;

    const branch = db.state.branches.find(
      (b) => b.id === data.branchId && b.restaurantId === restaurant.id
    );
    if (!branch) {
      res.status(400).json({ error: 'Branch does not belong to this restaurant.' });
      return;
    }

    if (data.orderType === 'dine_in') {
      if (!isBranchDineInEnabled(restaurant, branch)) {
        res.status(404).json({ error: `Dine-in QR ordering is not enabled for ${branch.name} branch.` });
        return;
      }
    } else if (!isBranchWebOrderingEnabled(restaurant, branch)) {
      res.status(403).json({ error: `Customer web ordering is currently disabled for ${branch.name} branch.` });
      return;
    }

    const openCheck = isBranchOpenNow(branch, restaurant);
    if (!openCheck.isOpen) {
      res.status(403).json({ error: openCheck.message });
      return;
    }

    // Per-branch mandatory WhatsApp OTP enforcement
    let verifiedOtpSession: WhatsAppOtpSession | undefined;
    if (branch.checkoutAuthMode === 'whatsapp_otp') {
      const token = data.otpVerificationToken?.trim();
      const phoneKey = normalizePhoneKey(data.customer.mobile);
      if (!token) {
        res.status(403).json({
          error: 'WhatsApp OTP verification is required to place an order at this branch.',
          requiresWhatsappOtp: true,
        });
        return;
      }
      verifiedOtpSession = db.state.whatsappOtpSessions.find(
        (s) =>
          s.restaurantId === restaurant.id &&
          s.branchId === branch.id &&
          s.mobile === phoneKey &&
          s.verified &&
          !s.used &&
          s.verificationToken === token &&
          Date.now() <= new Date(s.expiresAt).getTime()
      );
      if (!verifiedOtpSession) {
        res.status(403).json({
          error: 'Invalid, expired, or already used WhatsApp OTP verification. Please re-verify your number.',
          requiresWhatsappOtp: true,
        });
        return;
      }
    }

    let deliveryAreaName: string | undefined;
    let deliveryLocationObj: DeliveryLocation | undefined;
    if (data.orderType === 'delivery') {
      const loc = db.state.deliveryLocations.find(
        (l) =>
          l.id === data.deliveryLocationId &&
          l.restaurantId === restaurant.id &&
          l.branchId === branch.id
      );
      if (!loc) {
        res.status(400).json({ error: 'Please select a valid delivery area served by this branch.' });
        return;
      }
      if (!data.customer.deliveryAddress || data.customer.deliveryAddress.trim().length < 5) {
        res.status(400).json({ error: 'Please enter your complete delivery address.' });
        return;
      }
      deliveryLocationObj = loc;
      deliveryAreaName = `${loc.areaName}, ${loc.city}`;
    }

    if (data.orderType === 'dine_in') {
      const tableNum = data.tableNumber?.trim();
      if (!tableNum) {
        res.status(400).json({ error: 'Please select your dine-in table number.' });
        return;
      }
      const table = db.state.dineInTables.find(
        (t) =>
          t.restaurantId === restaurant.id &&
          t.branchId === branch.id &&
          t.tableNumber === tableNum &&
          t.active
      );
      if (!table) {
        res.status(400).json({ error: 'Invalid table number for this branch.' });
        return;
      }
      if (!table.pinActive || !/^\d{3}$/.test(table.dailyCode || '')) {
        res.status(403).json({
          error: `Table ${table.tableNumber} PIN is not active yet. Please ask staff to open the daily branch session or confirm the active 3-digit table PIN.`,
        });
        return;
      }
      const submittedPin = (data.dailyTableCode || '').trim();
      if (!/^\d{3}$/.test(submittedPin) || submittedPin !== table.dailyCode) {
        res.status(400).json({ error: 'Invalid 3-digit table PIN. Please check the PIN displayed on your table.' });
        return;
      }
      if (restaurant.permissions?.reservationModuleEnabled) {
        const pkNow = getPakistanNow();
        const hhmm = `${String(Math.floor(pkNow.minutesSinceMidnight / 60)).padStart(2, '0')}:${String(
          pkNow.minutesSinceMidnight % 60
        ).padStart(2, '0')}`;
        const conflict = findReservationOverlap({
          reservations: db.state.reservations,
          tableId: table.id,
          reservationDate: pkNow.dateStr,
          reservationTime: hhmm,
          durationMinutes: 60,
        });
        if (conflict && conflict.status === 'confirmed') {
          res.status(409).json({
            error: `Table ${table.tableNumber} is reserved right now for ${conflict.customerName} (${conflict.reservationTime}).`,
          });
          return;
        }
      }
    }

    const hasGateway =
      restaurant.paymentGateway.provider !== 'none' &&
      Boolean(restaurant.paymentGateway.apiKeyEncrypted);
    if (data.orderType === 'delivery' && data.paymentMethod === 'pay_at_pickup') {
      res.status(400).json({ error: 'Pay at Pickup is not allowed on a delivery order.' });
      return;
    }
    if (data.orderType === 'pickup' && data.paymentMethod === 'cash_on_delivery') {
      res.status(400).json({ error: 'Cash on Delivery is not allowed on a pickup order.' });
      return;
    }
    if (data.paymentMethod === 'online_payment' && !hasGateway) {
      res.status(400).json({ error: 'Online payment is not enabled for this restaurant.' });
      return;
    }
    if (
      (data.paymentMethod === 'cash_on_delivery' || data.paymentMethod === 'pay_at_pickup') &&
      !restaurant.paymentGateway.allowCash
    ) {
      res.status(400).json({ error: 'Cash payments are disabled for this restaurant.' });
      return;
    }

    const paymentChannel: PaymentChannel =
      data.paymentMethod !== 'online_payment'
        ? 'cash'
        : data.paymentChannel && ['card', 'qr', 'bank_transfer'].includes(data.paymentChannel)
          ? data.paymentChannel
          : 'card';

    const orderDateStr = getPakistanNow().dateStr;
    const eligibleMenuItems = db.state.menuItems.filter((m) => {
      if (m.restaurantId !== restaurant.id) return false;
      if (!m.dealId) return true;
      const deal = db.state.deals.find((d) => d.id === m.dealId && d.restaurantId === restaurant.id);
      if (!deal || !deal.active) return false;
      if (deal.branchId && deal.branchId !== branch.id) return false;
      if (deal.startDate && orderDateStr < deal.startDate.slice(0, 10)) return false;
      if (deal.endDate && orderDateStr > deal.endDate.slice(0, 10)) return false;
      return true;
    });

    let totals;
    try {
      totals = calculateOrderTotalsServer({
        restaurant,
        branch,
        orderType: data.orderType,
        orderSource: 'website',
        paymentMethod: data.paymentMethod,
        deliveryLocation: deliveryLocationObj,
        itemsInput: data.items,
        menuItems: eligibleMenuItems,
        addonGroups: db.state.addonGroups,
        branchOverrides: db.state.branchMenuOverrides,
        discounts: db.state.discounts,
        couponCode: data.couponCode,
        customerMobile: data.customer.mobile,
        previousOrders: db.state.orders,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order validation failed.' });
      return;
    }

    let tracker = db.state.orderPrefixTrackers.find((t) => t.restaurantId === restaurant.id);
    if (!tracker) {
      tracker = { restaurantId: restaurant.id, currentPrefix: 'A', usedNumbers: [] };
      db.state.orderPrefixTrackers.push(tracker);
    }
    const existingSet = new Set(tracker.usedNumbers);
    const { orderNumber, nextPrefix } = generateUniqueOrderNumber(
      existingSet,
      tracker.currentPrefix,
      db.state.platformSettings.orderIdSwitchThresholdPct
    );
    tracker.currentPrefix = nextPrefix;
    tracker.usedNumbers.push(orderNumber);

    const nowIso = new Date().toISOString();
    const order: Order = {
      internalId: db.state.nextOrderInternalId++,
      id: generateId('ord'),
      transactionUuid: crypto.randomUUID(),
      restaurantId: restaurant.id,
      branchId: branch.id,
      orderNumber,
      receiptToken: generateReceiptToken(),
      orderType: data.orderType,
      source: 'website',
      tableNumber: data.orderType === 'dine_in' ? data.tableNumber : undefined,
      status: 'received',
      paymentMethod: data.paymentMethod,
      paymentChannel,
      paymentStatus: 'pending',
      customer: {
        title: data.customer.title,
        fullName: data.customer.fullName,
        mobile: data.customer.mobile,
        altMobile: data.customer.altMobile || undefined,
        email: data.customer.email || undefined,
        notes: data.customer.notes || undefined,
        deliveryArea: deliveryAreaName,
        deliveryAddress: data.customer.deliveryAddress || undefined,
        changeRequest: data.customer.changeRequest,
      },
      items: totals.lines,
      preDiscountTotal: totals.preDiscountTotal,
      discountName: totals.discountName,
      discountCode: totals.discountCode,
      discountAmount: totals.discountAmount,
      deliveryLocationId: deliveryLocationObj?.id,
      deliveryCharge: totals.deliveryCharge,
      taxName: totals.taxName,
      taxRate: totals.taxRate,
      taxInclusive: totals.taxInclusive,
      taxAmount: totals.taxAmount,
      finalTotal: totals.finalTotal,
      estimatedPrepMinutes: branch.defaultPrepMinutes,
      statusHistory: [
        {
          status: 'received',
          at: nowIso,
          byUserName: 'Customer Website',
        },
      ],
      printedCount: 0,
      createdAt: nowIso,
    };

    if (totals.discountId) {
      const dRule = db.state.discounts.find((d) => d.id === totals.discountId);
      if (dRule) dRule.usageCount += 1;
    }

    if (verifiedOtpSession) {
      verifiedOtpSession.used = true;
    }

    db.state.orders.unshift(order);
    db.save();

    const safeOrder = stripOrderTransactionUuid(order);
    io.to(`branch:${branch.id}`).emit('order:created', safeOrder);
    io.to(`restaurant:${restaurant.id}`).emit('order:created', safeOrder);

    res.status(201).json({
      order: safeOrder,
      requiresGatewayPayment: data.paymentMethod === 'online_payment',
      gatewayProvider: restaurant.paymentGateway.provider,
      gatewayMode: restaurant.paymentGateway.mode,
      gatewayMerchantId: restaurant.paymentGateway.merchantId,
    });
  });

  router.get('/public/receipt/:token', (req, res) => {
    const order = db.state.orders.find((o) => o.receiptToken === req.params.token && !o.archived);
    if (!order) {
      res.status(404).json({ error: 'Order receipt not found.' });
      return;
    }
    const restaurant = db.state.restaurants.find((r) => r.id === order.restaurantId);
    const branch = db.state.branches.find((b) => b.id === order.branchId);
    res.json({
      order: stripOrderTransactionUuid(order),
      restaurant: restaurant ? sanitizeRestaurantForClient(restaurant) : null,
      branch: branch
        ? {
            id: branch.id,
            name: branch.name,
            city: branch.city,
            address: branch.address,
            phone: branch.phone,
            lat: branch.lat,
            lng: branch.lng,
            taxName: branch.taxName,
            receiptTemplateId: branch.receiptTemplateId,
          }
        : null,
      receiptSettings: resolveReceiptSettings(restaurant),
    });
  });

  router.post('/public/webhooks/payment-gateway', (req, res) => {
    const sig = req.headers['x-gateway-signature'];
    if (typeof sig !== 'string' || !sig) {
      res.status(401).json({ error: 'Missing webhook signature.' });
      return;
    }
    const rawBody = JSON.stringify(req.body);
    if (!verifyWebhookSignature(rawBody, sig)) {
      res.status(403).json({ error: 'Invalid webhook signature.' });
      return;
    }
    const { orderId, status, transactionId } = req.body as {
      orderId: string;
      status: 'paid' | 'failed';
      transactionId: string;
    };
    const order = db.state.orders.find((o) => o.id === orderId && !o.archived);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    order.paymentStatus = status === 'paid' ? 'paid' : 'failed';
    order.gatewayTransactionId = transactionId;
    db.save();

    const safeOrder = stripOrderTransactionUuid(order);
    io.to(`branch:${order.branchId}`).emit('order:updated', safeOrder);
    io.to(`receipt:${order.receiptToken}`).emit('order:updated', safeOrder);

    res.json({ ok: true, paymentStatus: order.paymentStatus });
  });

  router.post('/public/orders/:token/complete-sandbox-payment', (req, res) => {
    const order = db.state.orders.find((o) => o.receiptToken === req.params.token && !o.archived);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.paymentMethod !== 'online_payment') {
      res.status(400).json({ error: 'Order is not an online payment order.' });
      return;
    }
    const txnId = `PF-TXN-${Math.floor(100000 + Math.random() * 899999)}`;
    const payload = { orderId: order.id, status: 'paid' as const, transactionId: txnId };
    const raw = JSON.stringify(payload);
    const signature = signWebhookPayload(raw);

    if (!verifyWebhookSignature(raw, signature)) {
      res.status(500).json({ error: 'Webhook verification failed.' });
      return;
    }

    order.paymentStatus = 'paid';
    order.gatewayTransactionId = txnId;
    db.save();

    const safeOrder = stripOrderTransactionUuid(order);
    io.to(`branch:${order.branchId}`).emit('order:updated', safeOrder);
    io.to(`receipt:${order.receiptToken}`).emit('order:updated', safeOrder);

    res.json({ ok: true, order: safeOrder });
  });

  // ============================================================================
  // 2. AUTHENTICATION & FIRST-LOGIN PASSWORD FLOW
  // ============================================================================

  router.get('/auth/status', async (_req, res) => {
    const maint = getEffectiveMaintenanceState();
    const cached = await cacheStore.getJson<Record<string, unknown>>('auth_meta', 'status');
    if (cached) {
      res.json({
        ...cached,
        maintenanceInfo: maint,
        consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
      });
      return;
    }
    let loginPageConfig = structuredClone(DEFAULT_CONSOLE_LOGIN_CONFIG);
    try {
      loginPageConfig = normalizeLoginPageConfig(db.state.platformSettings.consoleLoginConfig);
    } catch {
      loginPageConfig = structuredClone(DEFAULT_CONSOLE_LOGIN_CONFIG);
    }
    const payload = {
      superAdminClaimed: db.state.superAdminClaimed,
      companyName: db.state.platformSettings.companyName,
      mainDomain: db.state.platformSettings.mainDomain,
      minPasswordLength: db.state.platformSettings.minPasswordLength,
      loginPageConfig,
      maintenanceInfo: maint,
      consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
    };
    await cacheStore.setJson('auth_meta', 'status', payload, 30);
    res.json(payload);
  });

  router.get('/auth/csrf', (_req, res) => {
    res.json({
      csrfToken: 'DineGrid-Console',
      headerName: 'X-Requested-With',
      headerValue: 'DineGrid-Console',
    });
  });

  router.get('/auth/session', (req, res) => {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
    const token = bearerToken || cookieToken;
    if (!token) {
      res.json(null);
      return;
    }
    const payload = verifySessionToken(token);
    if (!payload || cacheStore.isSessionRevokedSync(payload.jti)) {
      res.json(null);
      return;
    }
    const user = db.state.users.find((u) => u.id === payload.userId);
    if (!user || user.disabled || user.archived || user.tokenVersion !== payload.tokenVersion) {
      res.json(null);
      return;
    }
    res.json({
      user: {
        ...toPublicUser(user),
        sub: user.id,
      },
      expires: new Date(payload.exp).toISOString(),
      tokenType: 'jwt',
      jti: payload.jti,
    });
  });

  const bootstrapSchema = z.object({
    name: z.string().trim().min(2).max(80).default('Platform Owner'),
    email: z.string().trim().email().default('owner@dinegrid.pk'),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(100),
  });

  router.post('/auth/bootstrap-super-admin', (req, res) => {
    if (db.state.superAdminClaimed || process.env.SUPER_ADMIN_PASSWORD?.trim()) {
      res.status(403).json({ error: 'Super admin account has already been configured.' });
      return;
    }
    const parsed = bootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup input.' });
      return;
    }
    const superUser = db.state.users.find((u) => u.role === 'super_admin');
    if (!superUser) {
      res.status(500).json({ error: 'Super admin record missing.' });
      return;
    }

    superUser.name = parsed.data.name;
    superUser.email = parsed.data.email;
    superUser.passwordHash = hashPassword(parsed.data.password);
    superUser.mustChangePassword = false;
    superUser.lastLoginAt = new Date().toISOString();
    db.state.superAdminClaimed = true;
    db.save();

    db.appendLog({
      userId: superUser.id,
      userName: superUser.name,
      role: 'super_admin',
      action: 'SUPER_ADMIN_CLAIMED',
      newValue: superUser.username,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });

    const { token } = issueUserJwtAndRegister(superUser);
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(token, db.state.platformSettings.sessionDurationHours * 3600, isHttpsRequest(req))
    );
    res.json({ token, user: toPublicUser(superUser) });
  });

  const loginSchema = z.object({
    identifier: z.string().trim().min(1, 'Email address is required.'),
    password: z.string().min(1, 'Password is required.'),
  });

  router.post('/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
      return;
    }
    const rawIdentifier = parsed.data.identifier.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier)) {
      res.status(400).json({
        error: 'Login via username is disabled. Sign in strictly using your Email Address and Password.',
      });
      return;
    }
    enforceTrialExpiries(io);
    const idLower = rawIdentifier.toLowerCase();
    const user = db.state.users.find(
      (u) => !u.archived && u.email.trim().toLowerCase() === idLower
    );
    if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({
        error: 'Invalid email address or password. Contact your administrator if your password needs a reset.',
      });
      return;
    }
    if ((user.role === 'boss' || user.role === 'manager') && user.restaurantId) {
      const loginRest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
      if (loginRest && isRestaurantTrialExpired(loginRest)) {
        res.status(403).json({
          error: TRIAL_EXPIRED_MESSAGE,
          code: 'TRIAL_EXPIRED',
        });
        return;
      }
    }
    if (user.disabled) {
      res.status(403).json({ error: 'This account has been disabled.' });
      return;
    }

    user.lastLoginAt = new Date().toISOString();
    db.save();

    const restaurant = user.restaurantId
      ? db.state.restaurants.find((r) => r.id === user.restaurantId)
      : undefined;
    const branch = user.branchId
      ? db.state.branches.find((b) => b.id === user.branchId)
      : undefined;

    db.appendLog({
      userId: user.id,
      userName: user.name,
      userCode: user.userCode,
      role: user.role,
      restaurantId: user.restaurantId,
      restaurantName: restaurant?.name,
      branchId: user.branchId,
      branchName: branch?.name,
      action: 'USER_LOGIN',
      newValue: user.mustChangePassword ? 'First login (password change required)' : 'Authenticated via email',
      ipAddress: getClientIp(req),
    });

    const { token } = issueUserJwtAndRegister(user);
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(token, db.state.platformSettings.sessionDurationHours * 3600, isHttpsRequest(req))
    );
    res.json({
      token,
      user: toPublicUser(user),
      restaurantName: restaurant?.name,
      branchName: branch?.name,
      consoleThemeConfig:
        restaurant?.consoleThemeConfig || db.state.platformSettings.consoleThemeConfig,
    });
  });

  const firstLoginPassSchema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(100),
  });

  router.post(
    '/auth/first-login-password',
    requireAuth(undefined, true),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!user.mustChangePassword) {
        res.status(403).json({
          error: 'Users cannot change their own password after initial setup. Ask a higher role to reset it.',
        });
        return;
      }
      const parsed = firstLoginPassSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'New password must meet minimum length requirements.' });
        return;
      }
      if (parsed.data.newPassword.length < db.state.platformSettings.minPasswordLength) {
        res.status(400).json({
          error: `Password must be at least ${db.state.platformSettings.minPasswordLength} characters.`,
        });
        return;
      }
      if (!verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Current temporary password is incorrect.' });
        return;
      }
      if (parsed.data.currentPassword === parsed.data.newPassword) {
        res.status(400).json({ error: 'New password must be different from the temporary password.' });
        return;
      }

      user.passwordHash = hashPassword(parsed.data.newPassword);
      user.mustChangePassword = false;
      db.save();

      const restaurant = user.restaurantId
        ? db.state.restaurants.find((r) => r.id === user.restaurantId)
        : undefined;
      const branch = user.branchId
        ? db.state.branches.find((b) => b.id === user.branchId)
        : undefined;

      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: user.restaurantId,
        restaurantName: restaurant?.name,
        branchId: user.branchId,
        branchName: branch?.name,
        action: 'FIRST_LOGIN_PASSWORD_SET',
        newValue: 'Completed mandatory password update',
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, user: toPublicUser(user) });
    }
  );

  router.get('/auth/me', requireAuth(undefined, true), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restaurant = user.restaurantId
      ? db.state.restaurants.find((r) => r.id === user.restaurantId)
      : undefined;
    const branch = user.branchId
      ? db.state.branches.find((b) => b.id === user.branchId)
      : undefined;
    const { token } = issueUserJwtAndRegister(user);
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(token, db.state.platformSettings.sessionDurationHours * 3600, isHttpsRequest(req))
    );
    res.json({
      token,
      user: toPublicUser(user),
      restaurantName: restaurant?.name,
      branchName: branch?.name,
    });
  });

  router.post('/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
    const token = bearerToken || cookieToken;
    if (token) {
      const payload = verifySessionToken(token);
      if (payload) {
        if (payload.jti) {
          cacheStore.revokeSessionSync(
            payload.jti,
            Math.max(60, (db.state.platformSettings.sessionDurationHours || 12) * 3600)
          );
        }
        const user = db.state.users.find((u) => u.id === payload.userId);
        if (user) {
          const restaurant = user.restaurantId
            ? db.state.restaurants.find((r) => r.id === user.restaurantId)
            : undefined;
          const branch = user.branchId
            ? db.state.branches.find((b) => b.id === user.branchId)
            : undefined;
          db.appendLog({
            userId: user.id,
            userName: user.name,
            userCode: user.userCode,
            role: user.role,
            restaurantId: user.restaurantId,
            restaurantName: restaurant?.name,
            branchId: user.branchId,
            branchName: branch?.name,
            action: 'USER_LOGOUT',
            newValue: 'Signed out',
            ipAddress: getClientIp(req),
          });
        }
      }
    }
    res.setHeader('Set-Cookie', serializeClearSessionCookie(isHttpsRequest(req)));
    res.json({ ok: true });
  });

  // ============================================================================
  // 3. SUPER ADMIN ROUTES
  // ============================================================================

  router.get('/super/overview', requireAuth(['super_admin']), async (req: AuthedRequest, res) => {
    enforceTrialExpiries(io);
    const actor = req.user!;
    const cached = await cacheStore.getJson<Record<string, unknown>>('super', `overview:${actor.id}`);
    if (cached) {
      res.json(cached);
      return;
    }
    const canDashboard = hasSuperPermission(actor, 'dashboard', 'view');
    const canRestaurants = hasSuperPermission(actor, 'restaurants', 'view');
    const canInvoices = hasSuperPermission(actor, 'invoices', 'view');
    const canPayments = hasSuperPermission(actor, 'payments', 'view');
    const canReports = hasSuperPermission(actor, 'reports', 'view');
    const canBranding = hasSuperPermission(actor, 'branding', 'view');
    const canUsers = hasSuperPermission(actor, 'users', 'view');

    const activeRestaurants = db.state.restaurants.filter((r) => !r.archived);
    const activeRestaurantIds = new Set(activeRestaurants.map((r) => r.id));
    const activeBranches = db.state.branches.filter((b) => activeRestaurantIds.has(b.restaurantId));
    const activeInvoices = db.state.invoices.filter((i) => !i.archived && i.status !== 'voided');

    const nowMonth = new Date().toISOString().slice(0, 7);
    const currentMonthOrders = db.state.orders.filter(
      (o) =>
        !o.archived &&
        o.createdAt.startsWith(nowMonth) &&
        o.status !== 'rejected' &&
        o.paymentStatus !== 'refunded'
    );
    const thisMonthSales = currentMonthOrders.reduce((s, o) => s + o.preDiscountTotal, 0);
    const activeRestMap = new Map(activeRestaurants.map((r) => [r.id, r]));
    let thisMonthCommission = 0;
    let thisMonthSubscriptionFees = 0;
    let thisMonthOrderServiceFee = 0;
    for (const br of activeBranches) {
      const rest = activeRestMap.get(br.restaurantId);
      const calc = calculateBranchCommission(currentMonthOrders, br, rest);
      thisMonthCommission += calc.commissionAmount;
      thisMonthSubscriptionFees += calc.fixedBranchFee;
      thisMonthOrderServiceFee += calc.orderServiceFee;
    }
    thisMonthOrderServiceFee = Math.round(thisMonthOrderServiceFee * 100) / 100;
    const thisMonthPlatformRevenue =
      Math.round((thisMonthSubscriptionFees + thisMonthOrderServiceFee + thisMonthCommission) * 100) / 100;
    const subscriptionRestaurantsCount = activeRestaurants.filter(
      (r) => r.billingMode !== 'PER_ORDER'
    ).length;
    const perOrderRestaurantsCount = activeRestaurants.filter(
      (r) => r.billingMode === 'PER_ORDER'
    ).length;
    const billedSubscriptionRevenue = activeInvoices
      .filter((i) => i.billingMode !== 'PER_ORDER')
      .reduce((s, i) => s + i.grandTotal, 0);
    const billedPerOrderRevenue = activeInvoices
      .filter((i) => i.billingMode === 'PER_ORDER')
      .reduce((s, i) => s + i.grandTotal, 0);

    const unpaidInvoices = activeInvoices.filter((i) => i.status === 'unpaid');
    const overdueInvoices = activeInvoices.filter((i) => i.status === 'overdue');
    const suspendedRestaurants = activeRestaurants.filter((r) => r.suspended);

    // Build rich customer directory per restaurant for Super Admin Customers tab & retention tools
    const customerMap = new Map<string, SuperCustomerRecord>();
    for (const o of db.state.orders) {
      if (o.archived || !activeRestaurantIds.has(o.restaurantId)) continue;
      const key = `${o.restaurantId}::${o.customer.mobile}`;
      const rest = activeRestaurants.find((r) => r.id === o.restaurantId);
      const cur = customerMap.get(key) || {
        restaurantId: o.restaurantId,
        restaurantName: rest?.name || o.restaurantId,
        mobile: o.customer.mobile,
        name: o.customer.fullName,
        email: o.customer.email,
        lastDeliveryArea: o.customer.deliveryArea,
        lastDeliveryAddress: o.customer.deliveryAddress,
        ordersCount: 0,
        totalSpent: 0,
        lastOrderAt: o.createdAt,
        lastOrderId: o.id,
        lastOrderNumber: o.orderNumber,
        redacted: o.customer.mobile.startsWith('REDACTED-'),
      };
      cur.ordersCount += 1;
      if (o.status !== 'rejected' && o.paymentStatus !== 'refunded') cur.totalSpent += o.finalTotal;
      if (o.createdAt > cur.lastOrderAt) {
        cur.lastOrderAt = o.createdAt;
        cur.lastOrderId = o.id;
        cur.lastOrderNumber = o.orderNumber;
        if (o.customer.email) cur.email = o.customer.email;
        if (o.customer.deliveryArea) cur.lastDeliveryArea = o.customer.deliveryArea;
        if (o.customer.deliveryAddress) cur.lastDeliveryAddress = o.customer.deliveryAddress;
      }
      customerMap.set(key, cur);
    }

    const allActiveOrders = db.state.orders.filter(
      (o) => !o.archived && activeRestaurantIds.has(o.restaurantId)
    );
    const nonRejectedAll = allActiveOrders.filter(
      (o) => o.status !== 'rejected' && o.paymentStatus !== 'refunded'
    );
    const allMetrics = computeSalesChannelMetrics(allActiveOrders);
    const restaurantSalesBreakdown = activeRestaurants.map((r) => {
      const rOrders = nonRejectedAll.filter((o) => o.restaurantId === r.id);
      return {
        restaurantId: r.id,
        name: r.name,
        ordersCount: rOrders.length,
        revenue: rOrders.reduce((s, o) => s + o.finalTotal, 0),
        posSalesTotal: rOrders.filter((o) => o.source === 'pos').reduce((s, o) => s + o.finalTotal, 0),
        websiteSalesTotal: rOrders.filter((o) => o.source !== 'pos').reduce((s, o) => s + o.finalTotal, 0),
      };
    });
    const orderStatusBreakdown = [
      { label: 'Live / Active', value: allActiveOrders.filter((o) => !['delivered', 'completed', 'rejected'].includes(o.status)).length },
      { label: 'Completed', value: allActiveOrders.filter((o) => o.status === 'delivered' || o.status === 'completed').length },
      { label: 'Rejected', value: allActiveOrders.filter((o) => o.status === 'rejected').length },
    ];
    const paymentMethodSplit = [
      { label: 'Cash (In-Store)', value: allMetrics.cashInStoreSales },
      { label: 'Cash on Delivery', value: allMetrics.cashOnDeliverySales },
      { label: 'Card', value: allMetrics.cardSales },
      { label: 'QR Code', value: allMetrics.qrSales },
      { label: 'Bank Transfer', value: allMetrics.bankTransferSales },
    ];
    const sourceSplit = [
      {
        label: 'Dine-In',
        value: nonRejectedAll
          .filter((o) => o.orderType === 'dine_in')
          .reduce((s, o) => s + o.finalTotal, 0),
      },
      {
        label: 'POS In-Store',
        value: nonRejectedAll
          .filter((o) => o.source === 'pos' && o.orderType !== 'dine_in')
          .reduce((s, o) => s + o.finalTotal, 0),
      },
      {
        label: 'Website Online',
        value: nonRejectedAll
          .filter((o) => o.source !== 'pos' && o.orderType !== 'dine_in')
          .reduce((s, o) => s + o.finalTotal, 0),
      },
    ];
    const dineInSalesTotal = sourceSplit[0].value;

    const overviewPayload = {
      kpis: canDashboard || canReports
        ? {
            totalRestaurants: activeRestaurants.length,
            totalBranches: activeBranches.length,
            thisMonthSales,
            thisMonthCommission,
            thisMonthSubscriptionFees,
            thisMonthOrderServiceFee,
            thisMonthPlatformRevenue,
            subscriptionRestaurantsCount,
            perOrderRestaurantsCount,
            billedSubscriptionRevenue,
            billedPerOrderRevenue,
            dineInSalesTotal,
            totalOrdersAllTime: allActiveOrders.length,
            liveOrdersCount: allActiveOrders.filter((o) => !['delivered', 'completed', 'rejected'].includes(o.status)).length,
            unpaidInvoicesCount: canInvoices ? unpaidInvoices.length : 0,
            unpaidAmount: canInvoices ? unpaidInvoices.reduce((s, i) => s + i.grandTotal, 0) : 0,
            overdueInvoicesCount: canInvoices ? overdueInvoices.length : 0,
            overdueAmount: canInvoices ? overdueInvoices.reduce((s, i) => s + i.grandTotal, 0) : 0,
            suspendedAccountsCount: suspendedRestaurants.length,
            paidAmountTotal: canInvoices
              ? activeInvoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.grandTotal, 0)
              : 0,
            pendingProofsCount: canPayments
              ? db.state.paymentSubmissions.filter((p) => !p.archived && p.status === 'pending').length
              : 0,
            posSalesTotal: allMetrics.posSalesTotal,
            websiteSalesTotal: allMetrics.websiteSalesTotal,
            refundedOrdersCount: allMetrics.refundedOrdersCount,
          }
        : {
            totalRestaurants: activeRestaurants.length,
            totalBranches: activeBranches.length,
            thisMonthSales: 0,
            thisMonthCommission: 0,
            totalOrdersAllTime: 0,
            liveOrdersCount: 0,
            unpaidInvoicesCount: 0,
            unpaidAmount: 0,
            overdueInvoicesCount: 0,
            overdueAmount: 0,
            suspendedAccountsCount: suspendedRestaurants.length,
            paidAmountTotal: 0,
            pendingProofsCount: 0,
          },
      charts:
        canDashboard || canReports
          ? {
              restaurantSalesBreakdown,
              orderStatusBreakdown,
              paymentMethodSplit,
              sourceSplit,
            }
          : {
              restaurantSalesBreakdown: [],
              orderStatusBreakdown: [],
              paymentMethodSplit: [],
              sourceSplit: [],
            },
      recentOrders:
        canDashboard || canReports
          ? allActiveOrders.slice(0, 12).map((o) => ({
              ...o,
              restaurantName: activeRestaurants.find((r) => r.id === o.restaurantId)?.name || o.restaurantId,
              branchName: activeBranches.find((b) => b.id === o.branchId)?.name || o.branchId,
            }))
          : [],
      lastSchedulerRunAt: db.state.lastSchedulerRunAt,
      restaurants:
        canRestaurants || canDashboard || canInvoices || canReports || canBranding
          ? activeRestaurants.map(sanitizeRestaurantForClient)
          : [],
      branches:
        canRestaurants || canDashboard || canInvoices || canReports || canUsers
          ? activeBranches
          : [],
      deliveryLocations:
        canRestaurants || canReports
          ? db.state.deliveryLocations.filter((l) => activeRestaurantIds.has(l.restaurantId))
          : [],
      users: canUsers ? db.state.users.filter((u) => !u.archived).map(toPublicUser) : [],
      invoices: canInvoices ? db.state.invoices.filter((i) => !i.archived) : [],
      paymentSubmissions: canPayments
        ? db.state.paymentSubmissions.filter((p) => !p.archived)
        : [],
      domains: canRestaurants
        ? db.state.domains.filter((d) => activeRestaurantIds.has(d.restaurantId))
        : [],
      customers:
        canDashboard || canReports
          ? Array.from(customerMap.values()).sort((a, b) => b.lastOrderAt.localeCompare(a.lastOrderAt))
          : [],
      activityLogs: canUsers || canReports || canDashboard ? db.state.activityLogs : [],
      platformSettings: db.state.platformSettings,
      maintenanceInfo: getEffectiveMaintenanceState(),
      supportOpenThreadsCount: db.state.supportThreads.filter((t) => t.status !== 'closed').length,
    };
    await cacheStore.setJson('super', `overview:${actor.id}`, overviewPayload, 15);
    res.json(overviewPayload);
  });

  // Super Admin: Custom Free Trial Management list
  router.get('/super/trials', requireAuth(['super_admin']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (
      !hasSuperPermission(actor, 'restaurants', 'view') &&
      !hasSuperPermission(actor, 'dashboard', 'view')
    ) {
      res.status(403).json({ error: 'You are not authorized to view trial management.' });
      return;
    }
    enforceTrialExpiries(io);
    const activeRestaurants = db.state.restaurants.filter((r) => !r.archived);
    const rows = activeRestaurants.map((rest) => {
      const info = computeTrialInfo(rest, db.state.users);
      const restUsers = db.state.users.filter(
        (u) => !u.archived && u.restaurantId === rest.id && (u.role === 'boss' || u.role === 'manager')
      );
      const bossUsers = restUsers.filter((u) => u.role === 'boss');
      const managerUsers = restUsers.filter((u) => u.role === 'manager');
      return {
        restaurantId: rest.id,
        name: rest.name,
        slug: rest.slug,
        suspended: rest.suspended,
        orderingEnabled: rest.orderingEnabled,
        createdAt: rest.createdAt,
        activatedAt: rest.activatedAt,
        trial: rest.trial || null,
        trialInfo: info,
        bossCount: bossUsers.length,
        activeBossCount: bossUsers.filter((u) => !u.disabled).length,
        managerCount: managerUsers.length,
        activeManagerCount: managerUsers.filter((u) => !u.disabled).length,
        branchesCount: db.state.branches.filter((b) => b.restaurantId === rest.id).length,
      };
    });

    const summary = {
      totalRestaurants: rows.length,
      activeTrials: rows.filter((r) => r.trialInfo.status === 'active').length,
      expiringSoon: rows.filter(
        (r) =>
          r.trialInfo.status === 'active' &&
          r.trialInfo.remainingDays !== null &&
          r.trialInfo.remainingDays <= 7
      ).length,
      expiredTrials: rows.filter((r) => r.trialInfo.status === 'expired').length,
      noTrialLimit: rows.filter((r) => r.trialInfo.status === 'none').length,
    };

    res.json({ summary, trials: rows });
  });

  const trialUpdateSchema = z.object({
    mode: z.enum(['assign', 'modify', 'extend', 'disable']),
    durationDays: z.number().int().min(1).max(3650).optional(),
    startDate: z.string().trim().max(40).optional(),
  });

  // Super Admin: Assign, modify, extend, or remove a restaurant's custom free trial
  router.put(
    '/super/restaurants/:id/trial',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    async (req: AuthedRequest, res) => {
      const parsed = trialUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Enter a valid trial duration (1–3650 days).',
        });
        return;
      }
      const { mode, durationDays, startDate } = parsed.data;
      if (mode !== 'disable' && (!durationDays || durationDays < 1 || durationDays > 3650)) {
        res.status(400).json({ error: 'Please enter a valid number of trial days (1–3650).' });
        return;
      }

      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }

      let result: ReturnType<typeof applyRestaurantTrialUpdate>;
      try {
        result = applyRestaurantTrialUpdate(
          rest,
          { mode, durationDays, startDate },
          req.user!.name
        );
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to update free trial.',
        });
        return;
      }

      db.save();
      await cacheStore.invalidateAllDataCaches();

      const actionName =
        mode === 'disable'
          ? 'TRIAL_REMOVED'
          : mode === 'extend'
            ? 'TRIAL_EXTENDED'
            : 'TRIAL_UPDATED';

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: req.user!.role,
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: actionName,
        newValue: result.summary,
        ipAddress: getClientIp(req),
      });

      const updatedTrialInfo = computeTrialInfo(rest, db.state.users);
      const evtPayload = {
        restaurantId: rest.id,
        id: rest.id,
        trialInfo: updatedTrialInfo,
        message: TRIAL_EXPIRED_MESSAGE,
      };
      if (updatedTrialInfo.status === 'expired') {
        io.to(`restaurant:${rest.id}`).emit('trial:expired', evtPayload);
        const restBranches = db.state.branches.filter((b) => b.restaurantId === rest.id);
        for (const br of restBranches) {
          io.to(`branch:${br.id}`).emit('trial:expired', evtPayload);
        }
      } else {
        io.to(`restaurant:${rest.id}`).emit('trial:updated', evtPayload);
      }
      io.to(`restaurant:${rest.id}`).emit('restaurant:updated', {
        id: rest.id,
        orderingEnabled: rest.orderingEnabled,
        suspended: rest.suspended,
        dineInEnabled: rest.dineInEnabled,
      });

      res.json({
        ok: true,
        restaurant: sanitizeRestaurantForClient(rest),
        trialInfo: updatedTrialInfo,
        reenabledUsersCount: result.reenabledUsersCount,
        disabledUsersCount: result.disabledUsersCount,
        summary: result.summary,
      });
    }
  );

  // Dedicated role-scoped Order + Full Customer Details modal endpoint (Super Admin, Boss, Manager, Staff)
  // transactionUuid is strictly visible ONLY to Super Admin.
  router.get(
    '/orders/:orderId/detail',
    requireAuth(['super_admin', 'boss', 'manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (
        user.role === 'super_admin' &&
        !hasSuperPermission(user, 'reports', 'view') &&
        !hasSuperPermission(user, 'dashboard', 'view')
      ) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const order = db.state.orders.find(
        (o) => !o.archived && (o.id === req.params.orderId || o.orderNumber === req.params.orderId)
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      try {
        assertTenantAccess(user, order.restaurantId, order.branchId);
      } catch (err) {
        res.status(403).json({ error: err instanceof Error ? err.message : 'Access denied.' });
        return;
      }
      const rest = db.state.restaurants.find((r) => r.id === order.restaurantId);
      const br = db.state.branches.find((b) => b.id === order.branchId);
      const visibleOrder = user.role === 'super_admin' ? order : stripOrderTransactionUuid(order);
      const detail: OrderDetailPayload = {
        order: visibleOrder as Order,
        restaurantName: rest?.name || order.restaurantId,
        branchName: br?.name || order.branchId,
        branchPhone: br?.phone || '',
        branchAddress: br?.address || '',
        receiptSettings: resolveReceiptSettings(rest),
        receiptTemplateId:
          br?.receiptTemplateId ||
          rest?.receiptSettings?.defaultTemplateId ||
          db.state.platformSettings.receiptSettings.defaultTemplateId,
      };
      res.json(detail);
    }
  );

  // Super Admin ONLY: Search & browse all orders by 36-char Transaction UUID
  router.get(
    '/super/transactions',
    requireAuth(['super_admin']),
    requireSuperPerm('reports', 'view'),
    (req: AuthedRequest, res) => {
      const q = String(req.query.q || '').trim().toLowerCase();
      const restaurantId = String(req.query.restaurantId || 'all');
      const orderType = String(req.query.orderType || 'all');
      const source = String(req.query.source || 'all');
      const fromDate = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : '';
      const toDate = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : '';

      const restMap = new Map(db.state.restaurants.filter((r) => !r.archived).map((r) => [r.id, r.name]));
      const brMap = new Map(db.state.branches.map((b) => [b.id, b.name]));

      const matches = db.state.orders
        .filter((o) => {
          if (o.archived || !restMap.has(o.restaurantId)) return false;
          if (restaurantId !== 'all' && o.restaurantId !== restaurantId) return false;
          if (orderType !== 'all' && o.orderType !== orderType) return false;
          if (source !== 'all' && o.source !== source) return false;
          const dStr = toPakistanDateStr(o.createdAt);
          if (fromDate && dStr < fromDate) return false;
          if (toDate && dStr > toDate) return false;
          if (q) {
            const uuidMatch = (o.transactionUuid || '').toLowerCase().includes(q);
            const numMatch = o.orderNumber.toLowerCase().includes(q) || matchesOrderNumber(o.orderNumber, q);
            const custMatch =
              o.customer.fullName.toLowerCase().includes(q) || o.customer.mobile.toLowerCase().includes(q);
            return uuidMatch || numMatch || custMatch;
          }
          return true;
        })
        .map((o) => ({
          ...o,
          restaurantName: restMap.get(o.restaurantId) || o.restaurantId,
          branchName: brMap.get(o.branchId) || o.branchId,
        }));

      res.json({
        totalMatched: matches.length,
        transactions: matches.slice(0, 200),
      });
    }
  );

  // Super Admin Dedicated Per-Restaurant Detailed Reports (Requirement 5)
  router.get(
    '/super/reports/restaurant/:restaurantId',
    requireAuth(['super_admin']),
    requireSuperPerm('reports', 'view'),
    (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find(
        (r) => r.id === req.params.restaurantId && !r.archived
      );
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }

      const fromDate = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)
        ? req.query.from
        : '';
      const toDate = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)
        ? req.query.to
        : '';

      const restOrders = db.state.orders.filter((o) => {
        if (o.restaurantId !== rest.id || o.archived) return false;
        const day = o.createdAt.slice(0, 10);
        if (fromDate && day < fromDate) return false;
        if (toDate && day > toDate) return false;
        return true;
      });

      const nonRejected = restOrders.filter(
        (o) => o.status !== 'rejected' && o.paymentStatus !== 'refunded'
      );
      const channelMetrics = computeSalesChannelMetrics(restOrders);
      const cancelledOrders = restOrders.filter((o) => o.status === 'rejected').length;
      const completedOrders = restOrders.filter(
        (o) => o.status === 'delivered' || o.status === 'completed'
      ).length;
      const pendingOrders = restOrders.filter(
        (o) =>
          o.status === 'received' ||
          o.status === 'accepted' ||
          o.status === 'preparing' ||
          o.status === 'out_for_delivery' ||
          o.status === 'ready_for_pickup'
      ).length;

      const totalSalesRevenue = nonRejected.reduce((s, o) => s + o.finalTotal, 0);
      const preDiscountRevenue = nonRejected.reduce((s, o) => s + o.preDiscountTotal, 0);
      const averageOrderValue =
        nonRejected.length > 0 ? Math.round(totalSalesRevenue / nonRejected.length) : 0;

      // Best-selling items
      const itemMap = new Map<string, { itemId: string; name: string; quantity: number; revenue: number }>();
      for (const o of nonRejected) {
        for (const line of o.items) {
          const cur = itemMap.get(line.itemId) || {
            itemId: line.itemId,
            name: line.name,
            quantity: 0,
            revenue: 0,
          };
          cur.quantity += line.quantity;
          cur.revenue += line.lineTotal;
          itemMap.set(line.itemId, cur);
        }
      }
      const bestSellingItems = Array.from(itemMap.values())
        .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
        .slice(0, 10);

      // Customer stats
      const custMap = new Map<string, { name: string; mobile: string; ordersCount: number; totalSpent: number }>();
      for (const o of nonRejected) {
        const key = o.customer.mobile;
        const cur = custMap.get(key) || {
          name: o.customer.fullName,
          mobile: o.customer.mobile,
          ordersCount: 0,
          totalSpent: 0,
        };
        cur.ordersCount += 1;
        cur.totalSpent += o.finalTotal;
        custMap.set(key, cur);
      }
      const uniqueCustomers = custMap.size;
      const repeatCustomers = Array.from(custMap.values()).filter((c) => c.ordersCount > 1).length;
      const topCustomers = Array.from(custMap.values())
        .sort((a, b) => b.totalSpent - a.totalSpent)
        .slice(0, 10);

      // Payment info
      const cashOnDeliveryAmount = nonRejected
        .filter((o) => o.paymentMethod === 'cash_on_delivery')
        .reduce((s, o) => s + o.finalTotal, 0);
      const payAtPickupAmount = nonRejected
        .filter((o) => o.paymentMethod === 'pay_at_pickup')
        .reduce((s, o) => s + o.finalTotal, 0);
      const onlinePaymentAmount = nonRejected
        .filter((o) => o.paymentMethod === 'online_payment')
        .reduce((s, o) => s + o.finalTotal, 0);

      const restInvoices = db.state.invoices.filter(
        (i) => i.restaurantId === rest.id && !i.archived && i.status !== 'voided'
      );
      const restProofs = db.state.paymentSubmissions.filter(
        (p) => p.restaurantId === rest.id && !p.archived
      );

      const restBranches = db.state.branches.filter((b) => b.restaurantId === rest.id);
      const branchBreakdown = restBranches.map((br) => {
        const brOrders = nonRejected.filter((o) => o.branchId === br.id);
        return {
          branchId: br.id,
          branchName: br.name,
          ordersCount: brOrders.length,
          revenue: brOrders.reduce((s, o) => s + o.finalTotal, 0),
          posSalesTotal: brOrders.filter((o) => o.source === 'pos').reduce((s, o) => s + o.finalTotal, 0),
          websiteSalesTotal: brOrders.filter((o) => o.source !== 'pos').reduce((s, o) => s + o.finalTotal, 0),
        };
      });

      const report: RestaurantDetailedReport = {
        restaurantId: rest.id,
        restaurantName: rest.name,
        slug: rest.slug,
        activatedAt: rest.activatedAt,
        suspended: rest.suspended,
        orderingEnabled: rest.orderingEnabled,
        fromDate: fromDate || 'All time',
        toDate: toDate || 'Today',
        totalOrders: restOrders.length,
        posOrdersCount: channelMetrics.posOrdersCount,
        websiteOrdersCount: channelMetrics.websiteOrdersCount,
        totalSalesRevenue,
        preDiscountRevenue,
        posSalesTotal: channelMetrics.posSalesTotal,
        websiteSalesTotal: channelMetrics.websiteSalesTotal,
        refundedOrdersCount: channelMetrics.refundedOrdersCount,
        refundedAmount: channelMetrics.refundedAmount,
        pendingOrders,
        completedOrders,
        cancelledOrders,
        averageOrderValue,
        bestSellingItems,
        customerStats: {
          uniqueCustomers,
          repeatCustomers,
          topCustomers,
        },
        paymentInfo: {
          cashOnDeliveryAmount,
          payAtPickupAmount,
          onlinePaymentAmount,
          cashInStoreAmount: channelMetrics.cashInStoreSales,
          cardAmount: channelMetrics.cardSales,
          qrAmount: channelMetrics.qrSales,
          bankTransferAmount: channelMetrics.bankTransferSales,
          paidOrdersCount: nonRejected.filter((o) => o.paymentStatus === 'paid').length,
          unpaidOrdersCount: nonRejected.filter((o) => o.paymentStatus !== 'paid').length,
          invoicedTotal: restInvoices.reduce((s, i) => s + i.grandTotal, 0),
          paidInvoicesTotal: restInvoices
            .filter((i) => i.status === 'paid')
            .reduce((s, i) => s + i.grandTotal, 0),
          unpaidInvoicesTotal: restInvoices
            .filter((i) => i.status === 'unpaid' || i.status === 'overdue')
            .reduce((s, i) => s + i.grandTotal, 0),
          approvedProofsCount: restProofs.filter((p) => p.status === 'approved').length,
          pendingProofsCount: restProofs.filter((p) => p.status === 'pending').length,
        },
        branchBreakdown,
      };

      res.json({ report });
    }
  );

  // Atomic New Restaurant Creation
  const newRestaurantSchema = z.object({
    name: z.string().trim().min(2).max(100),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]+$/, 'Subdomain can only contain lowercase letters, numbers, and hyphens.')
      .min(2)
      .max(40),
    activatedAt: z.string().optional(),
    posModuleEnabled: z.boolean().default(true),
    billingMode: z.enum(['SUBSCRIPTION_MONTHLY', 'PER_ORDER']).default('SUBSCRIPTION_MONTHLY'),
    firstBranchFee: z.number().min(0).max(10000000).optional(),
    additionalBranchFee: z.number().min(0).max(10000000).optional(),
    perOrderFee: z.number().min(0).max(1000000).optional(),
    commissionEnabled: z.boolean().default(true),
    commissionRate: z.number().min(0).max(0.5).optional(),
    boss: z.object({
      name: z.string().trim().min(2),
      email: z.string().trim().email(),
      username: z.string().trim().min(3).max(40),
      password: z.string().min(8).optional(),
    }),
    branches: z
      .array(
        z.object({
          name: z.string().trim().min(2),
          code: z.string().trim().min(2).max(20),
          city: z.string().trim().min(2),
          address: z.string().trim().min(5),
          phone: z.string().trim().min(6),
          lat: z.number().default(24.8607),
          lng: z.number().default(67.0011),
          posCommissionEnabled: z.boolean().default(true),
          deliveryAreas: z.array(z.string().trim().min(1)).default([]),
          manager: z.object({
            name: z.string().trim().min(2),
            email: z.string().trim().email(),
            username: z.string().trim().min(3).max(40),
            password: z.string().min(8).optional(),
          }),
        })
      )
      .min(1, 'At least one branch is required.'),
  });

  router.post(
    '/super/restaurants',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'create'),
    (req: AuthedRequest, res) => {
    const parsed = newRestaurantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid restaurant form.' });
      return;
    }
    const input = parsed.data;
    const settings = db.state.platformSettings;

    if (settings.reservedSubdomains.includes(input.slug)) {
      res.status(400).json({ error: `"${input.slug}" is a reserved platform subdomain.` });
      return;
    }
    if (db.state.restaurants.some((r) => !r.archived && r.slug === input.slug)) {
      res.status(409).json({ error: `Subdomain "${input.slug}" is already taken.` });
      return;
    }

    const usernames = [
      input.boss.username.toLowerCase(),
      ...input.branches.map((b) => b.manager.username.toLowerCase()),
    ];
    if (new Set(usernames).size !== usernames.length) {
      res.status(400).json({ error: 'All usernames in the form must be unique.' });
      return;
    }
    for (const uname of usernames) {
      if (db.state.users.some((u) => !u.archived && u.username.toLowerCase() === uname)) {
        res.status(409).json({ error: `Username "${uname}" already exists.` });
        return;
      }
    }

    const issuedCredentials: {
      role: string;
      branch?: string;
      name: string;
      username: string;
      password: string;
    }[] = [];

    try {
      const created = db.transaction((draft) => {
        const nowIso = new Date().toISOString();
        const activatedIso =
          input.activatedAt && !Number.isNaN(Date.parse(input.activatedAt))
            ? new Date(input.activatedAt).toISOString()
            : nowIso;
        const restId = generateId('rest');
        const initials = input.name
          .split(/\s+/)
          .map((w) => w[0])
          .join('')
          .toUpperCase()
          .slice(0, 3);

        const restaurant: Restaurant = {
          id: restId,
          name: input.name,
          slug: input.slug,
          orderingEnabled: true,
          suspended: false,
          dineInEnabled: false,
          bypassOpeningHours: false,
          taxInclusive: true,
          showStorefrontName: true,
          menuLayout: 'grid',
          promoSlides: [],
          consoleThemeConfig: createDefaultConsoleThemeConfig(),
          activatedAt: activatedIso,
          billingCycleDays: 30,
          billingMode: input.billingMode,
          firstBranchFee:
            typeof input.firstBranchFee === 'number'
              ? Math.round(input.firstBranchFee * 100) / 100
              : draft.platformSettings.defaultFirstBranchFee,
          additionalBranchFee:
            typeof input.additionalBranchFee === 'number'
              ? Math.round(input.additionalBranchFee * 100) / 100
              : draft.platformSettings.defaultExtraBranchFee,
          perOrderFee:
            typeof input.perOrderFee === 'number'
              ? Math.round(input.perOrderFee * 100) / 100
              : 0,
          commissionEnabled: input.commissionEnabled !== false,
          commissionRate:
            typeof input.commissionRate === 'number'
              ? input.commissionRate
              : draft.platformSettings.defaultCommissionRate,
          permissions: {
            bossCanEditAppearance: false,
            bossCanEditTaxAndDelivery: true,
            bossCanSelectReceiptTemplate: true,
            reservationModuleEnabled: false,
            loyaltyModuleEnabled: true,
            posModuleEnabled: input.posModuleEnabled,
          },
          theme: {
            preset: 'crimson',
            primaryColor: '#b91c1c',
            accentColor: '#991b1b',
            surfaceTint: '#fef2f2',
            backgroundColor: '#fafafa',
            cardStyle: 'bordered',
            buttonRadius: 'rounded',
            fontFamily: 'Plus Jakarta Sans',
            tagline: 'Freshly prepared for delivery & pickup',
            logoText: initials || 'RST',
          },
          paymentGateway: {
            provider: 'none',
            mode: 'sandbox',
            merchantId: '',
            allowCash: true,
          },
          createdAt: nowIso,
        };
        draft.restaurants.push(restaurant);

        const hostname = `${input.slug}.${draft.platformSettings.mainDomain}`;
        const subdomain: DomainRecord = {
          id: generateId('dom'),
          restaurantId: restId,
          hostname,
          type: 'subdomain',
          isPrimary: true,
          status: 'active',
          sslStatus: 'issued',
          dnsTargetIp: draft.platformSettings.serverIp,
          dnsCnameTarget: hostname,
          createdAt: nowIso,
          verifiedAt: nowIso,
        };
        draft.domains.push(subdomain);

        draft.orderPrefixTrackers.push({
          restaurantId: restId,
          currentPrefix: 'A',
          usedNumbers: [],
        });

        const catId = generateId('cat');
        draft.categories.push({
          id: catId,
          restaurantId: restId,
          name: 'House Specials',
          description: 'Chef signature dishes available for online ordering.',
          bannerArt: 'bbq',
          sortOrder: 1,
        });
        draft.menuItems.push({
          id: generateId('item'),
          restaurantId: restId,
          categoryId: catId,
          name: 'Signature Platter',
          description: 'Freshly cooked house specialty served with dips and bread.',
          basePrice: 1200,
          variations: [],
          addonGroupIds: [],
          popular: true,
          artType: 'seekh_kebab',
          createdAt: nowIso,
        });

        const bossPass = input.boss.password || generateOneTimePassword(10);
        draft.users.push({
          id: generateId('usr'),
          userCode: nextUserCode(draft.users),
          name: input.boss.name,
          email: input.boss.email,
          username: input.boss.username,
          role: 'boss',
          restaurantId: restId,
          isPrimaryBoss: true,
          branchAccessMode: 'all',
          allowedBranchIds: [],
          passwordHash: hashPassword(bossPass),
          mustChangePassword: true,
          disabled: false,
          tokenVersion: 1,
          createdAt: nowIso,
        });
        issuedCredentials.push({
          role: 'Boss',
          name: input.boss.name,
          username: input.boss.username,
          password: bossPass,
        });

        input.branches.forEach((brIn, idx) => {
          const brId = generateId('br');
          const isFirst = idx === 0;
          const branch: Branch = {
            id: brId,
            restaurantId: restId,
            name: brIn.name,
            code: brIn.code,
            city: brIn.city,
            address: brIn.address,
            phone: brIn.phone,
            lat: brIn.lat,
            lng: brIn.lng,
            isFirstBranch: isFirst,
            orderingEnabled: true,
            posEnabled: input.posModuleEnabled,
            dineInEnabled: false,
            webOrderingEnabled: true,
            monthlyFee:
              restaurant.billingMode === 'PER_ORDER'
                ? 0
                : isFirst
                  ? restaurant.firstBranchFee ?? draft.platformSettings.defaultFirstBranchFee
                  : restaurant.additionalBranchFee ?? draft.platformSettings.defaultExtraBranchFee,
            commissionRate: restaurant.commissionRate ?? draft.platformSettings.defaultCommissionRate,
            posCommissionEnabled: brIn.posCommissionEnabled,
            taxName: 'GST',
            taxRate: 15,
            codTaxRate: 15,
            onlineTaxRate: 15,
            deliveryCharge: 150,
            receiptTemplateId: draft.platformSettings.receiptSettings.defaultTemplateId,
            defaultPrepMinutes: 30,
            openingHours: { openTime: '12:00', closeTime: '23:59', timezone: 'Asia/Karachi' },
            requireOpeningCash: true,
            printers: [
              {
                id: generateId('prt'),
                name: `${brIn.name} Thermal 80mm`,
                role: 'both',
                connectionType: 'browser_direct',
                paperWidth: 80,
                copies: 1,
                status: 'online',
              },
            ],
            createdAt: nowIso,
          };
          draft.branches.push(branch);

          const areas =
            brIn.deliveryAreas.length > 0
              ? brIn.deliveryAreas
              : [`${brIn.name} Central`, `${brIn.name} Phase 1`];
          for (const areaName of areas) {
            draft.deliveryLocations.push({
              id: generateId('loc'),
              restaurantId: restId,
              branchId: brId,
              city: brIn.city,
              areaName,
              deliveryCharge: branch.deliveryCharge,
            });
          }

          const mgrPass = brIn.manager.password || generateOneTimePassword(10);
          draft.users.push({
            id: generateId('usr'),
            userCode: nextUserCode(draft.users),
            name: brIn.manager.name,
            email: brIn.manager.email,
            username: brIn.manager.username,
            role: 'manager',
            restaurantId: restId,
            branchId: brId,
            passwordHash: hashPassword(mgrPass),
            mustChangePassword: true,
            disabled: false,
            tokenVersion: 1,
            createdAt: nowIso,
          });
          issuedCredentials.push({
            role: 'Manager',
            branch: brIn.name,
            name: brIn.manager.name,
            username: brIn.manager.username,
            password: mgrPass,
          });
        });

        return { restaurant, hostname };
      });

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: created.restaurant.id,
        restaurantName: created.restaurant.name,
        action: 'RESTAURANT_CREATED',
        newValue: `${created.restaurant.name} (${input.branches.length} branch(es), ${created.hostname})`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        restaurant: sanitizeRestaurantForClient(created.restaurant),
        liveSubdomain: created.hostname,
        issuedCredentials,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Transaction failed.' });
    }
  });

  // Add branch + manager to existing restaurant
  const addBranchSchema = z.object({
    name: z.string().trim().min(2),
    code: z.string().trim().min(2).max(20),
    city: z.string().trim().min(2),
    address: z.string().trim().min(5),
    phone: z.string().trim().min(6),
    lat: z.number().default(24.8607),
    lng: z.number().default(67.0011),
    posCommissionEnabled: z.boolean().default(true),
    deliveryAreas: z.array(z.string().trim().min(1)).default([]),
    openingHours: z
      .object({
        openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('12:00'),
        closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('23:59'),
      })
      .optional(),
    requireOpeningCash: z.boolean().default(true),
    manager: z.object({
      name: z.string().trim().min(2),
      email: z.string().trim().email(),
      username: z.string().trim().min(3).max(40),
      password: z.string().min(8).optional(),
    }),
  });

  router.post(
    '/super/restaurants/:id/branches',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const parsed = addBranchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid branch details.' });
        return;
      }
      if (
        db.state.users.some(
          (u) => !u.archived && u.username.toLowerCase() === parsed.data.manager.username.toLowerCase()
        )
      ) {
        res.status(409).json({ error: 'Manager username already exists.' });
        return;
      }

      const mgrPass = parsed.data.manager.password || generateOneTimePassword(10);
      const nowIso = new Date().toISOString();

      const br = db.transaction((draft) => {
        const brId = generateId('br');
        const branch: Branch = {
          id: brId,
          restaurantId: rest.id,
          name: parsed.data.name,
          code: parsed.data.code,
          city: parsed.data.city,
          address: parsed.data.address,
          phone: parsed.data.phone,
          lat: parsed.data.lat,
          lng: parsed.data.lng,
          isFirstBranch: false,
          orderingEnabled: true,
          posEnabled: rest.permissions?.posModuleEnabled !== false,
          dineInEnabled: Boolean(rest.dineInEnabled),
          webOrderingEnabled: true,
          monthlyFee:
            rest.billingMode === 'PER_ORDER'
              ? 0
              : rest.additionalBranchFee ?? draft.platformSettings.defaultExtraBranchFee,
          commissionRate: rest.commissionRate ?? draft.platformSettings.defaultCommissionRate,
          posCommissionEnabled: parsed.data.posCommissionEnabled,
          taxName: 'GST',
          taxRate: 15,
          codTaxRate: 15,
          onlineTaxRate: 15,
          deliveryCharge: 150,
          receiptTemplateId: draft.platformSettings.receiptSettings.defaultTemplateId,
          defaultPrepMinutes: 30,
          openingHours: {
            openTime: parsed.data.openingHours?.openTime || '12:00',
            closeTime: parsed.data.openingHours?.closeTime || '23:59',
            timezone: 'Asia/Karachi',
          },
          requireOpeningCash: parsed.data.requireOpeningCash,
          printers: [
            {
              id: generateId('prt'),
              name: `${parsed.data.name} Thermal 80mm`,
              role: 'both',
              connectionType: 'browser_direct',
              paperWidth: 80,
              copies: 1,
              status: 'online',
            },
          ],
          createdAt: nowIso,
        };
        draft.branches.push(branch);

        const areas =
          parsed.data.deliveryAreas.length > 0
            ? parsed.data.deliveryAreas
            : [`${parsed.data.name} Main`];
        for (const areaName of areas) {
          draft.deliveryLocations.push({
            id: generateId('loc'),
            restaurantId: rest.id,
            branchId: brId,
            city: parsed.data.city,
            areaName,
            deliveryCharge: branch.deliveryCharge,
          });
        }

        draft.users.push({
          id: generateId('usr'),
          userCode: nextUserCode(draft.users),
          name: parsed.data.manager.name,
          email: parsed.data.manager.email,
          username: parsed.data.manager.username,
          role: 'manager',
          restaurantId: rest.id,
          branchId: brId,
          passwordHash: hashPassword(mgrPass),
          mustChangePassword: true,
          disabled: false,
          tokenVersion: 1,
          createdAt: nowIso,
        });

        return branch;
      });

      db.appendLog({
        userId: req.user!.id,
        userCode: req.user!.userCode,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        branchId: br.id,
        branchName: br.name,
        action: 'BRANCH_ADDED',
        newValue: `${br.name} (PKR ${br.monthlyFee}/mo + ${br.commissionRate * 100}%)`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        branch: br,
        issuedCredential: {
          role: 'Manager',
          branch: br.name,
          name: parsed.data.manager.name,
          username: parsed.data.manager.username,
          password: mgrPass,
        },
      });
    }
  );

  // Update restaurant suspension, online ordering toggle, activation date, theme, payment gateway
  router.patch(
    '/super/restaurants/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    async (req: AuthedRequest, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    if (typeof body.suspended === 'boolean' && body.suspended !== rest.suspended) {
      const oldVal = String(rest.suspended);
      rest.suspended = body.suspended;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: rest.suspended ? 'RESTAURANT_SUSPENDED' : 'RESTAURANT_REACTIVATED',
        oldValue: oldVal,
        newValue: rest.suspended
          ? 'Account Suspended – Ordering Disabled'
          : 'Account Reactivated',
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });
    }

    if (typeof body.orderingEnabled === 'boolean' && body.orderingEnabled !== rest.orderingEnabled) {
      const oldVal = String(rest.orderingEnabled);
      rest.orderingEnabled = body.orderingEnabled;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: rest.orderingEnabled
          ? 'RESTAURANT_ORDERING_ENABLED'
          : 'RESTAURANT_ORDERING_DISABLED',
        oldValue: oldVal,
        newValue: String(rest.orderingEnabled),
        ipAddress: getClientIp(req),
      });
    }

    if (typeof body.activatedAt === 'string' && !Number.isNaN(Date.parse(body.activatedAt))) {
      const oldVal = rest.activatedAt;
      rest.activatedAt = new Date(body.activatedAt).toISOString();
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'ONBOARDING_DATE_UPDATED',
        oldValue: oldVal.slice(0, 10),
        newValue: rest.activatedAt.slice(0, 10),
        ipAddress: getClientIp(req),
      });
    }

    if (typeof body.dineInEnabled === 'boolean' && body.dineInEnabled !== rest.dineInEnabled) {
      const oldVal = String(rest.dineInEnabled);
      rest.dineInEnabled = body.dineInEnabled;
      db.state.branches
        .filter((b) => b.restaurantId === rest.id)
        .forEach((b) => {
          b.dineInEnabled = body.dineInEnabled as boolean;
        });
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'FEATURE_DINE_IN_TOGGLED',
        oldValue: oldVal,
        newValue: String(rest.dineInEnabled),
        ipAddress: getClientIp(req),
      });
    }

    if (typeof body.bypassOpeningHours === 'boolean') {
      rest.bypassOpeningHours = body.bypassOpeningHours;
    }
    if (typeof body.taxInclusive === 'boolean') {
      rest.taxInclusive = body.taxInclusive;
    }

    // Tenant billing mode & dynamic pricing configuration (SUBSCRIPTION_MONTHLY | PER_ORDER)
    let billingUpdated = false;
    if (body.billingMode === 'SUBSCRIPTION_MONTHLY' || body.billingMode === 'PER_ORDER') {
      const nextMode = body.billingMode as BillingMode;
      if (rest.billingMode !== nextMode) {
        const oldMode = rest.billingMode || 'SUBSCRIPTION_MONTHLY';
        rest.billingMode = nextMode;
        billingUpdated = true;
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          restaurantId: rest.id,
          restaurantName: rest.name,
          action: 'BILLING_MODE_UPDATED',
          oldValue: oldMode,
          newValue: nextMode,
          ipAddress: getClientIp(req),
          protectedRetention: true,
        });
      }
    }
    if (
      typeof body.firstBranchFee === 'number' &&
      Number.isFinite(body.firstBranchFee) &&
      body.firstBranchFee >= 0 &&
      body.firstBranchFee <= 10000000
    ) {
      rest.firstBranchFee = Math.round(body.firstBranchFee * 100) / 100;
      billingUpdated = true;
    }
    if (
      typeof body.additionalBranchFee === 'number' &&
      Number.isFinite(body.additionalBranchFee) &&
      body.additionalBranchFee >= 0 &&
      body.additionalBranchFee <= 10000000
    ) {
      rest.additionalBranchFee = Math.round(body.additionalBranchFee * 100) / 100;
      billingUpdated = true;
    }
    if (
      typeof body.perOrderFee === 'number' &&
      Number.isFinite(body.perOrderFee) &&
      body.perOrderFee >= 0 &&
      body.perOrderFee <= 1000000
    ) {
      rest.perOrderFee = Math.round(body.perOrderFee * 100) / 100;
      billingUpdated = true;
    }
    if (typeof body.commissionEnabled === 'boolean') {
      rest.commissionEnabled = body.commissionEnabled;
      billingUpdated = true;
    }
    if (
      typeof body.commissionRate === 'number' &&
      Number.isFinite(body.commissionRate) &&
      body.commissionRate >= 0 &&
      body.commissionRate <= 0.5
    ) {
      rest.commissionRate = body.commissionRate;
      billingUpdated = true;
    }
    if (billingUpdated) {
      const cfg = resolveTenantBillingConfig(rest, db.state.platformSettings);
      db.state.branches
        .filter((b) => b.restaurantId === rest.id)
        .forEach((b) => {
          b.monthlyFee =
            cfg.billingMode === 'PER_ORDER'
              ? 0
              : b.isFirstBranch
                ? cfg.firstBranchFee
                : cfg.additionalBranchFee;
          b.commissionRate = cfg.commissionRate;
        });
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'BILLING_CONFIG_UPDATED',
        newValue:
          cfg.billingMode === 'PER_ORDER'
            ? `Mode=PER_ORDER, PerOrderFee=PKR ${cfg.perOrderFee}, Commission=${cfg.commissionEnabled ? `${(cfg.commissionRate * 100).toFixed(2)}% (All Orders)` : 'OFF'}`
            : `Mode=SUBSCRIPTION_MONTHLY, First=PKR ${cfg.firstBranchFee}, Extra=PKR ${cfg.additionalBranchFee}, Commission=${cfg.commissionEnabled ? `${(cfg.commissionRate * 100).toFixed(2)}% (All Orders)` : 'OFF'}`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });
    }

    if (body.permissions && typeof body.permissions === 'object') {
      const p = body.permissions as Partial<Restaurant['permissions']>;
      rest.permissions = {
        bossCanEditAppearance:
          typeof p.bossCanEditAppearance === 'boolean'
            ? p.bossCanEditAppearance
            : rest.permissions.bossCanEditAppearance,
        bossCanEditTaxAndDelivery:
          typeof p.bossCanEditTaxAndDelivery === 'boolean'
            ? p.bossCanEditTaxAndDelivery
            : rest.permissions.bossCanEditTaxAndDelivery,
        bossCanSelectReceiptTemplate:
          typeof p.bossCanSelectReceiptTemplate === 'boolean'
            ? p.bossCanSelectReceiptTemplate
            : rest.permissions.bossCanSelectReceiptTemplate,
        reservationModuleEnabled:
          typeof p.reservationModuleEnabled === 'boolean'
            ? p.reservationModuleEnabled
            : Boolean(rest.permissions.reservationModuleEnabled),
        loyaltyModuleEnabled:
          typeof p.loyaltyModuleEnabled === 'boolean'
            ? p.loyaltyModuleEnabled
            : rest.permissions.loyaltyModuleEnabled !== false,
        posModuleEnabled:
          typeof p.posModuleEnabled === 'boolean'
            ? p.posModuleEnabled
            : rest.permissions.posModuleEnabled !== false,
      };
      if (typeof p.posModuleEnabled === 'boolean') {
        db.state.branches
          .filter((b) => b.restaurantId === rest.id)
          .forEach((b) => {
            b.posEnabled = p.posModuleEnabled;
          });
      }
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'RESTAURANT_PERMISSIONS_UPDATED',
        newValue: `Appearance=${rest.permissions.bossCanEditAppearance}, Tax/Delivery=${rest.permissions.bossCanEditTaxAndDelivery}, ReceiptTemplate=${rest.permissions.bossCanSelectReceiptTemplate}, Reservations=${rest.permissions.reservationModuleEnabled}, Loyalty=${rest.permissions.loyaltyModuleEnabled}, POS=${rest.permissions.posModuleEnabled}`,
        ipAddress: getClientIp(req),
      });
    }

    if (body.theme && typeof body.theme === 'object') {
      rest.theme = { ...rest.theme, ...(body.theme as Partial<Restaurant['theme']>) };
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'THEME_UPDATED',
        newValue: `${rest.theme.preset} / ${rest.theme.primaryColor} / ${rest.theme.fontFamily}`,
        ipAddress: getClientIp(req),
      });
    }

    if (body.paymentGateway && typeof body.paymentGateway === 'object') {
      const gw = body.paymentGateway as {
        provider?: Restaurant['paymentGateway']['provider'];
        mode?: 'sandbox' | 'live';
        merchantId?: string;
        apiKey?: string;
        apiSecret?: string;
        allowCash?: boolean;
      };
      const oldProvider = rest.paymentGateway.provider;
      if (gw.provider) rest.paymentGateway.provider = gw.provider;
      if (gw.mode) rest.paymentGateway.mode = gw.mode;
      if (typeof gw.merchantId === 'string') rest.paymentGateway.merchantId = gw.merchantId.trim();
      if (typeof gw.allowCash === 'boolean') rest.paymentGateway.allowCash = gw.allowCash;
      if (gw.apiKey && gw.apiKey.trim().length > 0) {
        const enc = encryptSecret(gw.apiKey.trim());
        rest.paymentGateway.apiKeyEncrypted = enc.encrypted;
        rest.paymentGateway.apiKeyLast4 = enc.last4;
      }
      if (gw.apiSecret && gw.apiSecret.trim().length > 0) {
        const enc = encryptSecret(gw.apiSecret.trim());
        rest.paymentGateway.apiSecretEncrypted = enc.encrypted;
        rest.paymentGateway.apiSecretLast4 = enc.last4;
      }
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'GATEWAY_CONFIG_UPDATED',
        oldValue: oldProvider,
        newValue: `${rest.paymentGateway.provider} (${rest.paymentGateway.mode}) merchant ${rest.paymentGateway.merchantId || 'unset'}`,
        ipAddress: getClientIp(req),
      });
    }

    db.save();
    await cacheStore.invalidateAllDataCaches();
    emitRestaurantStatus(rest);
    res.json({ restaurant: sanitizeRestaurantForClient(rest) });
  });

  router.post(
    '/super/restaurants/:id/test-gateway',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const gw = rest.paymentGateway;
      if (gw.provider === 'none' || !gw.merchantId || !gw.apiKeyEncrypted || !gw.apiSecretEncrypted) {
        gw.lastTestedAt = new Date().toISOString();
        gw.lastTestStatus = 'failed';
        db.save();
        res.status(400).json({
          ok: false,
          error: 'Gateway provider, merchant ID, API key, and secret are required.',
        });
        return;
      }
      try {
        const key = decryptSecret(gw.apiKeyEncrypted);
        const sec = decryptSecret(gw.apiSecretEncrypted);
        const valid = key.length >= 6 && sec.length >= 6;
        gw.lastTestedAt = new Date().toISOString();
        gw.lastTestStatus = valid ? 'ok' : 'failed';
        db.save();
        res.json({
          ok: valid,
          message: valid
            ? `Verified encrypted ${gw.provider.toUpperCase()} (${gw.mode}) credentials for merchant ${gw.merchantId}.`
            : 'Stored keys appear too short.',
          restaurant: sanitizeRestaurantForClient(rest),
        });
      } catch {
        gw.lastTestedAt = new Date().toISOString();
        gw.lastTestStatus = 'failed';
        db.save();
        res.status(500).json({ ok: false, error: 'Failed to decrypt gateway keys.' });
      }
    }
  );

  // Update individual branch toggle & custom rates
  router.patch(
    '/super/branches/:branchId',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
    const branch = db.state.branches.find((b) => b.id === req.params.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const rest = db.state.restaurants.find((r) => r.id === branch.restaurantId);
    const body = req.body as Partial<Branch>;

    if (typeof body.orderingEnabled === 'boolean' && body.orderingEnabled !== branch.orderingEnabled) {
      const oldVal = String(branch.orderingEnabled);
      branch.orderingEnabled = body.orderingEnabled;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'BRANCH_ORDERING_TOGGLED',
        oldValue: oldVal,
        newValue: String(branch.orderingEnabled),
        ipAddress: getClientIp(req),
      });
    }

    if (
      typeof body.posCommissionEnabled === 'boolean' &&
      body.posCommissionEnabled !== (branch.posCommissionEnabled !== false)
    ) {
      const oldVal = String(branch.posCommissionEnabled !== false);
      branch.posCommissionEnabled = body.posCommissionEnabled;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'BRANCH_POS_COMMISSION_TOGGLED',
        oldValue: oldVal,
        newValue: body.posCommissionEnabled
          ? 'Platform commission applied to all order channels (Dine-in, Web & POS)'
          : 'Platform commission flag updated (all channels follow tenant billing settings)',
        ipAddress: getClientIp(req),
      });
    }

    if (typeof body.monthlyFee === 'number' && body.monthlyFee >= 0 && body.monthlyFee !== branch.monthlyFee) {
      const oldVal = `PKR ${branch.monthlyFee}`;
      branch.monthlyFee = Math.round(body.monthlyFee);
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'BRANCH_FEE_CHANGED',
        oldValue: oldVal,
        newValue: `PKR ${branch.monthlyFee} (future invoices only)`,
        ipAddress: getClientIp(req),
      });
    }

    if (
      typeof body.commissionRate === 'number' &&
      body.commissionRate >= 0 &&
      body.commissionRate <= 0.5 &&
      body.commissionRate !== branch.commissionRate
    ) {
      const oldVal = `${(branch.commissionRate * 100).toFixed(2)}%`;
      branch.commissionRate = body.commissionRate;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'COMMISSION_RATE_CHANGED',
        oldValue: oldVal,
        newValue: `${(branch.commissionRate * 100).toFixed(2)}% (future invoices only)`,
        ipAddress: getClientIp(req),
      });
    }

    if (typeof body.taxName === 'string' && body.taxName.trim().length > 0) {
      branch.taxName = body.taxName.trim().slice(0, 40);
    }
    if (typeof body.taxRate === 'number' && body.taxRate >= 0 && body.taxRate <= 50) {
      branch.taxRate = body.taxRate;
    }
    if (typeof body.codTaxRate === 'number' && body.codTaxRate >= 0 && body.codTaxRate <= 50) {
      branch.codTaxRate = body.codTaxRate;
    }
    if (typeof body.onlineTaxRate === 'number' && body.onlineTaxRate >= 0 && body.onlineTaxRate <= 50) {
      branch.onlineTaxRate = body.onlineTaxRate;
    }
    if (typeof body.deliveryCharge === 'number' && body.deliveryCharge >= 0) {
      branch.deliveryCharge = Math.round(body.deliveryCharge);
    }
    if (
      typeof body.receiptTemplateId === 'string' &&
      ['classic_thermal', 'modern_orange', 'compact_minimal', 'bold_boxed'].includes(
        body.receiptTemplateId
      )
    ) {
      branch.receiptTemplateId = body.receiptTemplateId as ReceiptTemplateId;
    }
    if (
      typeof body.checkoutAuthMode === 'string' &&
      (body.checkoutAuthMode === 'guest' || body.checkoutAuthMode === 'whatsapp_otp')
    ) {
      const oldMode = branch.checkoutAuthMode || 'guest';
      branch.checkoutAuthMode = body.checkoutAuthMode;
      if (oldMode !== branch.checkoutAuthMode) {
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          restaurantId: rest?.id,
          restaurantName: rest?.name,
          branchId: branch.id,
          branchName: branch.name,
          action: 'BRANCH_CHECKOUT_AUTH_CHANGED',
          oldValue: oldMode,
          newValue: branch.checkoutAuthMode,
          ipAddress: getClientIp(req),
        });
      }
    }

    if (
      body.openingHours &&
      typeof body.openingHours.openTime === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(body.openingHours.openTime) &&
      typeof body.openingHours.closeTime === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(body.openingHours.closeTime)
    ) {
      branch.openingHours = {
        ...branch.openingHours,
        openTime: body.openingHours.openTime,
        closeTime: body.openingHours.closeTime,
      };
    }
    if (typeof body.requireOpeningCash === 'boolean') {
      branch.requireOpeningCash = body.requireOpeningCash;
    }

    db.save();
    res.json({ branch });
  });

  // Super Admin: Branch-wise module toggles (POS, Dine-In, Customer Web Ordering)
  router.patch(
    '/super/branches/:branchId/modules',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
      const branch = db.state.branches.find((b) => b.id === req.params.branchId);
      if (!branch) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }
      const rest = db.state.restaurants.find((r) => r.id === branch.restaurantId && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const schema = z.object({
        posEnabled: z.boolean().optional(),
        dineInEnabled: z.boolean().optional(),
        webOrderingEnabled: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid branch module payload.' });
        return;
      }
      if (typeof parsed.data.posEnabled === 'boolean') {
        branch.posEnabled = parsed.data.posEnabled;
      }
      if (typeof parsed.data.dineInEnabled === 'boolean') {
        branch.dineInEnabled = parsed.data.dineInEnabled;
      }
      if (typeof parsed.data.webOrderingEnabled === 'boolean') {
        branch.webOrderingEnabled = parsed.data.webOrderingEnabled;
      }
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'BRANCH_MODULES_UPDATED',
        newValue: `POS=${isBranchPosEnabled(rest, branch)}, DineIn=${isBranchDineInEnabled(rest, branch)}, WebOrder=${isBranchWebOrderingEnabled(rest, branch)}`,
        ipAddress: getClientIp(req),
      });

      emitRestaurantStatus(rest);
      res.json({ branch });
    }
  );

  // Super Admin: Area-wise delivery charges CRUD per branch
  router.post(
    '/super/branches/:branchId/areas',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
      const branch = db.state.branches.find((b) => b.id === req.params.branchId);
      if (!branch) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }
      const schema = z.object({
        areaName: z.string().trim().min(2).max(100),
        city: z.string().trim().min(2).max(60).optional(),
        deliveryCharge: z.number().min(0).max(10000).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid area details.' });
        return;
      }
      const loc: DeliveryLocation = {
        id: generateId('loc'),
        restaurantId: branch.restaurantId,
        branchId: branch.id,
        city: parsed.data.city || branch.city,
        areaName: parsed.data.areaName,
        deliveryCharge:
          typeof parsed.data.deliveryCharge === 'number'
            ? Math.round(parsed.data.deliveryCharge)
            : branch.deliveryCharge,
      };
      db.state.deliveryLocations.push(loc);
      db.save();
      res.status(201).json({ area: loc });
    }
  );

  router.patch(
    '/super/areas/:areaId',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
    const loc = db.state.deliveryLocations.find((l) => l.id === req.params.areaId);
    if (!loc) {
      res.status(404).json({ error: 'Delivery area not found.' });
      return;
    }
    const schema = z.object({
      areaName: z.string().trim().min(2).max(100).optional(),
      city: z.string().trim().min(2).max(60).optional(),
      deliveryCharge: z.number().min(0).max(10000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid area update.' });
      return;
    }
    if (parsed.data.areaName !== undefined) loc.areaName = parsed.data.areaName;
    if (parsed.data.city !== undefined) loc.city = parsed.data.city;
    if (parsed.data.deliveryCharge !== undefined) {
      loc.deliveryCharge = Math.round(parsed.data.deliveryCharge);
    }
    db.save();
    res.json({ area: loc });
  });

  router.delete(
    '/super/areas/:areaId',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'edit'),
    (req: AuthedRequest, res) => {
    const idx = db.state.deliveryLocations.findIndex((l) => l.id === req.params.areaId);
    if (idx === -1) {
      res.status(404).json({ error: 'Delivery area not found.' });
      return;
    }
    db.state.deliveryLocations.splice(idx, 1);
    db.save();
    res.json({ ok: true });
  });

  // Super Admin: Receipt Content, Footer, Header & Logo Settings (strictly Super Admin controlled)
  const receiptSettingsSchema = z.object({
    headerText: z.string().trim().max(180),
    footerText: z.string().trim().max(260),
    defaultTemplateId: z.enum(['classic_thermal', 'modern_orange', 'compact_minimal', 'bold_boxed']),
  });

  router.patch(
    '/super/receipt-settings',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
    if (!hasPermission(req.user!, 'receipt:content:manage')) {
      res.status(403).json({ error: 'You are not authorized to perform this action.' });
      return;
    }
    const parsed = receiptSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid receipt settings.' });
      return;
    }
    const rs = db.state.platformSettings.receiptSettings;
    rs.headerText = parsed.data.headerText;
    rs.footerText = parsed.data.footerText;
    rs.defaultTemplateId = parsed.data.defaultTemplateId;
    rs.updatedAt = new Date().toISOString();
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      action: 'RECEIPT_SETTINGS_UPDATED',
      newValue: `Template=${rs.defaultTemplateId}`,
      ipAddress: getClientIp(req),
    });

    res.json({ receiptSettings: rs });
  });

  router.post(
    '/super/receipt-settings/logo',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
      if (!hasPermission(req.user!, 'receipt:content:manage')) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const action = req.body?.action === 'remove' ? 'remove' : 'upload';
      const rs = db.state.platformSettings.receiptSettings;
      if (action === 'remove') {
        deleteUploadedFileByUrl(rs.logoUrl);
        rs.logoUrl = undefined;
        rs.updatedAt = new Date().toISOString();
        db.save();
        res.json({ receiptSettings: rs });
        return;
      }
      const schema = z.object({
        filename: z.string().min(1).max(200),
        mimeType: z.string().min(1).max(80),
        dataBase64: z.string().min(10).max(5_500_000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid logo image is required.' });
        return;
      }
      try {
        const saved = saveValidatedImageUpload({
          scope: 'platform',
          tenantFolder: 'receipts',
          filename: parsed.data.filename,
          mimeType: parsed.data.mimeType,
          dataBase64: parsed.data.dataBase64,
        });
        deleteUploadedFileByUrl(rs.logoUrl);
        rs.logoUrl = saved.relativeUrl;
        rs.updatedAt = new Date().toISOString();
        db.save();
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          action: 'RECEIPT_LOGO_UPDATED',
          newValue: saved.relativeUrl,
          ipAddress: getClientIp(req),
        });
        res.json({ logoUrl: saved.relativeUrl, receiptSettings: rs });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Logo upload failed.' });
      }
    }
  );

  // Super Admin: Per-Restaurant Receipt Customization (Logo, Header/Footer, Custom Review QR + Description)
  router.patch(
    '/super/restaurants/:id/receipt-settings',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
      if (!hasPermission(req.user!, 'receipt:content:manage')) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const schema = z.object({
        logoUrl: z.string().max(400).nullable().optional(),
        headerText: z.string().trim().max(180).optional(),
        footerText: z.string().trim().max(260).optional(),
        reviewQrUrl: z.string().max(400).nullable().optional(),
        reviewQrDescription: z.string().trim().max(220).optional(),
        defaultTemplateId: z
          .enum(['classic_thermal', 'modern_orange', 'compact_minimal', 'bold_boxed'])
          .optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid restaurant receipt settings.' });
        return;
      }
      const current = rest.receiptSettings || {};
      const next: RestaurantReceiptSettings = {
        ...current,
        updatedAt: new Date().toISOString(),
      };
      if (parsed.data.logoUrl !== undefined) {
        if (parsed.data.logoUrl === null || parsed.data.logoUrl === '') {
          deleteUploadedFileByUrl(current.logoUrl);
          next.logoUrl = undefined;
        } else {
          next.logoUrl = parsed.data.logoUrl;
        }
      }
      if (parsed.data.reviewQrUrl !== undefined) {
        if (parsed.data.reviewQrUrl === null || parsed.data.reviewQrUrl === '') {
          deleteUploadedFileByUrl(current.reviewQrUrl);
          next.reviewQrUrl = undefined;
        } else {
          next.reviewQrUrl = parsed.data.reviewQrUrl;
        }
      }
      if (parsed.data.headerText !== undefined) next.headerText = parsed.data.headerText;
      if (parsed.data.footerText !== undefined) next.footerText = parsed.data.footerText;
      if (parsed.data.reviewQrDescription !== undefined) {
        next.reviewQrDescription = parsed.data.reviewQrDescription;
      }
      if (parsed.data.defaultTemplateId !== undefined) {
        next.defaultTemplateId = parsed.data.defaultTemplateId;
      }
      rest.receiptSettings = next;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'RESTAURANT_RECEIPT_CUSTOMIZED',
        newValue: `QR=${next.reviewQrUrl ? 'Yes' : 'No'}, Logo=${next.logoUrl ? 'Yes' : 'Default'}`,
        ipAddress: getClientIp(req),
      });

      res.json({
        restaurant: sanitizeRestaurantForClient(rest),
        resolvedReceiptSettings: resolveReceiptSettings(rest),
      });
    }
  );

  // Super Admin: Per-Restaurant Storefront Branding, Hero Promo Sliders & Editorial Footer
  router.patch(
    '/super/restaurants/:id/branding',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const slideSchema = z.object({
        id: z.string().min(1).max(60),
        imageUrl: z.string().min(1).max(400),
        title: z.string().trim().max(120).optional(),
        subtitle: z.string().trim().max(220).optional(),
        ctaLabel: z.string().trim().max(40).optional(),
      });
      const footerSchema = z.object({
        enabled: z.boolean().optional(),
        logoUrl: z.string().max(400).optional(),
        aboutText: z.string().trim().max(600).optional(),
        sloganText: z.string().trim().max(180).optional(),
        sloganImageUrl: z.string().max(400).optional(),
        bgColor: z.string().max(30).optional(),
        textColor: z.string().max(30).optional(),
        accentColor: z.string().max(30).optional(),
        contactPhone: z.string().trim().max(60).optional(),
        contactEmail: z.string().trim().max(120).optional(),
        contactAddress: z.string().trim().max(240).optional(),
        facebookUrl: z.string().trim().max(300).optional(),
        instagramUrl: z.string().trim().max(300).optional(),
        linkedinUrl: z.string().trim().max(300).optional(),
        youtubeUrl: z.string().trim().max(300).optional(),
        showAppSection: z.boolean().optional(),
        appPreviewImageUrl: z.string().max(400).optional(),
        appSectionTitle: z.string().trim().max(80).optional(),
        appSectionDescription: z.string().trim().max(180).optional(),
        appleStoreUrl: z.string().trim().max(300).optional(),
        googlePlayUrl: z.string().trim().max(300).optional(),
        poweredByText: z.string().trim().max(120).optional(),
        privacyPolicyUrl: z.string().trim().max(300).optional(),
        faqsUrl: z.string().trim().max(300).optional(),
      });
      const schema = z.object({
        storefrontLogoUrl: z.string().max(400).nullable().optional(),
        showStorefrontName: z.boolean().optional(),
        menuLayout: z.enum(['grid', 'list']).optional(),
        promoSlides: z.array(slideSchema).max(12).optional(),
        footerConfig: footerSchema.optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid branding settings.' });
        return;
      }
      if (parsed.data.storefrontLogoUrl !== undefined) {
        if (parsed.data.storefrontLogoUrl === null || parsed.data.storefrontLogoUrl === '') {
          deleteUploadedFileByUrl(rest.storefrontLogoUrl);
          rest.storefrontLogoUrl = undefined;
        } else {
          rest.storefrontLogoUrl = parsed.data.storefrontLogoUrl;
        }
      }
      if (parsed.data.showStorefrontName !== undefined) {
        rest.showStorefrontName = parsed.data.showStorefrontName;
      }
      if (parsed.data.menuLayout !== undefined) {
        rest.menuLayout = parsed.data.menuLayout;
      }
      if (parsed.data.promoSlides !== undefined) {
        rest.promoSlides = parsed.data.promoSlides;
      }
      if (parsed.data.footerConfig !== undefined) {
        rest.footerConfig = {
          ...(rest.footerConfig || {}),
          ...parsed.data.footerConfig,
        };
      }
      db.save();
      cacheStore.invalidateAllDataCachesSync();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'STOREFRONT_BRANDING_UPDATED',
        newValue: `Logo=${rest.storefrontLogoUrl ? 'Custom' : 'Text'}, Layout=${rest.menuLayout || 'grid'}, Slides=${(rest.promoSlides || []).length}`,
        ipAddress: getClientIp(req),
      });

      emitRestaurantStatus(rest);
      res.json({ restaurant: sanitizeRestaurantForClient(rest) });
    }
  );

  // ============================================================================
  // 4B. SUPER ADMIN CONSOLE LOGIN PAGE EDITOR (Strictly Super Admin only)
  // ============================================================================

  const loginPageLinkSchema = z.object({
    label: z.string().trim().min(1).max(40),
    url: z.string().trim().min(1).max(300),
  });

  const loginPageConfigSchema = z.object({
    eyebrowText: z.string().max(80),
    mainHeading: z.string().trim().min(1, 'Main heading is required.').max(120),
    heroSubtitle: z.string().max(240),
    heroDescription: z.string().max(240),
    formTitle: z.string().trim().min(1, 'Form title is required.').max(80),
    formSubtitle: z.string().max(240),
    buttonText: z.string().trim().min(1, 'Button text is required.').max(50),
    footnoteText: z.string().max(280),
    statusText: z.string().max(100),

    identifierLabel: z.string().trim().min(1, 'First field label is required.').max(60),
    identifierPlaceholder: z.string().max(100),
    identifierIcon: z.enum(['user', 'mail', 'at_sign', 'badge']),
    passwordLabel: z.string().trim().min(1, 'Password field label is required.').max(60),
    passwordPlaceholder: z.string().max(100),
    passwordIcon: z.enum(['lock', 'key', 'shield']),

    showHeader: z.boolean(),
    headerBrandText: z.string().trim().min(1, 'Header brand label is required.').max(60),
    headerBackLinkText: z.string().max(60),
    headerLinks: z.array(loginPageLinkSchema).max(3),
    showFooter: z.boolean(),
    footerText: z.string().max(180),
    footerLinks: z.array(loginPageLinkSchema).max(4),

    logoUrl: z.string().max(300).optional(),
    logoPlacement: z.enum(['both', 'top_left', 'watermark', 'hidden']),

    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid accent hex color.'),
    buttonColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid button hex color.'),
    leftBgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid left background hex color.'),
    rightBgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid right background hex color.'),
    primaryTextColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid main text hex color.'),
    mutedTextColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid secondary text hex color.'),
    cardTintColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid card tint hex color.'),
  });

  router.get(
    '/super/login-page',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'view'),
    (req: AuthedRequest, res) => {
    if (!hasPermission(req.user!, 'login_page:manage')) {
      res.status(403).json({ error: 'You are not authorized to perform this action.' });
      return;
    }
    const config = normalizeLoginPageConfig(db.state.platformSettings.consoleLoginConfig);
    const logs = db.state.activityLogs
      .filter((l) => l.action.startsWith('LOGIN_PAGE_'))
      .slice(0, 25);
    res.json({ config, logs });
  });

  router.put(
    '/super/login-page',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
    if (!hasPermission(req.user!, 'login_page:manage')) {
      res.status(403).json({ error: 'You are not authorized to perform this action.' });
      return;
    }
    const parsed = loginPageConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login page settings.' });
      return;
    }

    const prevConfig = normalizeLoginPageConfig(db.state.platformSettings.consoleLoginConfig);
    const nextConfig = normalizeLoginPageConfig({
      ...parsed.data,
      // Preserve existing stored logo unless cleared or uploaded via /logo endpoint
      logoUrl: parsed.data.logoUrl !== undefined ? parsed.data.logoUrl : prevConfig.logoUrl,
    });

    const changedSections = diffLoginPageSections(prevConfig, nextConfig);
    nextConfig.updatedAt = new Date().toISOString();
    nextConfig.updatedByName = req.user!.name;

    if (prevConfig.logoUrl && prevConfig.logoUrl !== nextConfig.logoUrl) {
      deleteUploadedFileByUrl(prevConfig.logoUrl);
    }

    db.state.platformSettings.consoleLoginConfig = nextConfig;
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      action: 'LOGIN_PAGE_UPDATED',
      oldValue: changedSections.length ? `Updated: ${changedSections.join(', ')}` : 'No visual changes',
      newValue: `${nextConfig.formTitle} · Accent ${nextConfig.accentColor}`,
      ipAddress: getClientIp(req),
    });

    const logs = db.state.activityLogs
      .filter((l) => l.action.startsWith('LOGIN_PAGE_'))
      .slice(0, 25);
    res.json({ config: nextConfig, logs });
  });

  router.post(
    '/super/login-page/reset',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
    if (!hasPermission(req.user!, 'login_page:manage')) {
      res.status(403).json({ error: 'You are not authorized to perform this action.' });
      return;
    }
    const prevConfig = normalizeLoginPageConfig(db.state.platformSettings.consoleLoginConfig);
    if (prevConfig.logoUrl) {
      deleteUploadedFileByUrl(prevConfig.logoUrl);
    }

    const resetConfig = normalizeLoginPageConfig({
      ...DEFAULT_CONSOLE_LOGIN_CONFIG,
      updatedAt: new Date().toISOString(),
      updatedByName: req.user!.name,
    });
    db.state.platformSettings.consoleLoginConfig = resetConfig;
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      action: 'LOGIN_PAGE_RESET',
      oldValue: prevConfig.formTitle,
      newValue: 'Restored default Console login design',
      ipAddress: getClientIp(req),
    });

    const logs = db.state.activityLogs
      .filter((l) => l.action.startsWith('LOGIN_PAGE_'))
      .slice(0, 25);
    res.json({ config: resetConfig, logs });
  });

  router.post(
    '/super/login-page/logo',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
    if (!hasPermission(req.user!, 'login_page:manage')) {
      res.status(403).json({ error: 'You are not authorized to perform this action.' });
      return;
    }

    const action = req.body?.action === 'remove' ? 'remove' : 'upload';
    const current = normalizeLoginPageConfig(db.state.platformSettings.consoleLoginConfig);

    if (action === 'remove') {
      if (current.logoUrl) {
        deleteUploadedFileByUrl(current.logoUrl);
      }
      current.logoUrl = '';
      current.updatedAt = new Date().toISOString();
      current.updatedByName = req.user!.name;
      db.state.platformSettings.consoleLoginConfig = current;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'LOGIN_PAGE_LOGO_REMOVED',
        newValue: 'Default brand mark restored',
        ipAddress: getClientIp(req),
      });

      const logs = db.state.activityLogs
        .filter((l) => l.action.startsWith('LOGIN_PAGE_'))
        .slice(0, 25);
      res.json({ logoUrl: '', config: current, logs });
      return;
    }

    const schema = z.object({
      filename: z.string().min(1).max(200),
      mimeType: z.string().min(1).max(80),
      dataBase64: z.string().min(10).max(2_200_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a valid PNG, JPG, SVG, or WebP logo file.' });
      return;
    }

    try {
      const saved = saveValidatedLogoUpload({
        filename: parsed.data.filename,
        mimeType: parsed.data.mimeType,
        dataBase64: parsed.data.dataBase64,
      });
      if (current.logoUrl) {
        deleteUploadedFileByUrl(current.logoUrl);
      }
      current.logoUrl = saved.relativeUrl;
      current.updatedAt = new Date().toISOString();
      current.updatedByName = req.user!.name;
      db.state.platformSettings.consoleLoginConfig = current;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'LOGIN_PAGE_LOGO_UPDATED',
        newValue: `${saved.format.toUpperCase()} (${Math.max(1, Math.round(saved.bytes / 1024))} KB)`,
        ipAddress: getClientIp(req),
      });

      const logs = db.state.activityLogs
        .filter((l) => l.action.startsWith('LOGIN_PAGE_'))
        .slice(0, 25);
      res.json({ logoUrl: saved.relativeUrl, bytes: saved.bytes, config: current, logs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Logo upload failed.' });
    }
  });

  // Trigger 30-day billing scheduler manually or check status (Requirement 7)
  router.post(
    '/super/billing/run-scheduler',
    requireAuth(['super_admin']),
    requireSuperPerm('invoices', 'manage'),
    (req: AuthedRequest, res) => {
    const customNow =
      typeof req.body?.asOfDate === 'string' && !Number.isNaN(Date.parse(req.body.asOfDate))
        ? new Date(req.body.asOfDate)
        : new Date();
    const result = runScheduledBillingCycle(customNow);
    res.json({
      generatedCount: result.generatedCount,
      generatedInvoices: result.generatedInvoices,
      lastSchedulerRunAt: db.state.lastSchedulerRunAt,
      message:
        result.generatedCount > 0
          ? `30-day billing cycle check generated ${result.generatedCount} invoice(s).`
          : 'All eligible 30-day billing cycles are already invoiced (duplicate prevention verified).',
    });
  });

  // Generate Monthly Draft Invoices (Manual option alongside 30-day automated scheduler)
  router.post(
    '/super/invoices/generate',
    requireAuth(['super_admin']),
    requireSuperPerm('invoices', 'create'),
    (req: AuthedRequest, res) => {
    const billingMonth =
      typeof req.body?.billingMonth === 'string' && /^\d{4}-\d{2}$/.test(req.body.billingMonth)
        ? req.body.billingMonth
        : new Date().toISOString().slice(0, 7);

    const [y, m] = billingMonth.split('-').map(Number);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const lastDay = new Date(y, m, 0).getDate();
    const periodStart = `${billingMonth}-01`;
    const periodEnd = `${billingMonth}-${String(lastDay).padStart(2, '0')}`;
    const periodLabel = `1 ${monthNames[m - 1]} ${y} – ${lastDay} ${monthNames[m - 1]} ${y}`;

    const createdInvoices: Invoice[] = [];
    const now = new Date();
    const dueDateObj = new Date(now.getTime() + db.state.platformSettings.invoiceDueDays * 86400000);
    const dueDate = dueDateObj.toISOString().slice(0, 10);

    db.transaction((draft) => {
      for (const rest of draft.restaurants) {
        if (rest.archived) continue;
        const exists = draft.invoices.some(
          (i) =>
            i.restaurantId === rest.id &&
            !i.archived &&
            i.status !== 'voided' &&
            (i.billingMonth === billingMonth ||
              (i.periodStart === periodStart && i.periodEnd === periodEnd))
        );
        if (exists) continue;

        const restBranches = draft.branches.filter((b) => b.restaurantId === rest.id);
        const monthOrders = draft.orders.filter(
          (o) => !o.archived && o.restaurantId === rest.id && o.createdAt.startsWith(billingMonth)
        );

        const tenantBilling = resolveTenantBillingConfig(rest, draft.platformSettings);
        const lines: InvoiceBranchLine[] = restBranches.map((br) => {
          const stats = calculateBranchCommission(monthOrders, br, rest);
          return {
            branchId: br.id,
            branchName: br.name,
            isFirstBranch: br.isFirstBranch,
            billingMode: stats.billingMode,
            monthlyFee: stats.fixedBranchFee,
            perOrderFee: stats.perOrderFee,
            orderServiceFee: stats.orderServiceFee,
            commissionEnabled: stats.commissionEnabled,
            commissionRate: stats.commissionRate,
            countedOrdersCount: stats.countedOrdersCount,
            preDiscountSales: stats.preDiscountSales,
            dineInSales: stats.dineInSales,
            webSales: stats.webSales,
            posSales: stats.posSales,
            totalDiscountsGiven: stats.totalDiscountsGiven,
            finalCollectedSales: stats.finalCollectedSales,
            commissionAmount: stats.commissionAmount,
            branchTotal: stats.branchTotal,
          };
        });

        const invoiceNumber = generateNextUniqueInvoiceNumber(draft);
        const invoice: Invoice = {
          id: generateId('inv'),
          invoiceNumber,
          restaurantId: rest.id,
          restaurantName: rest.name,
          billingMonth,
          billingMode: tenantBilling.billingMode,
          perOrderFee: tenantBilling.billingMode === 'PER_ORDER' ? tenantBilling.perOrderFee : 0,
          commissionEnabled: tenantBilling.commissionEnabled,
          periodStart,
          periodEnd,
          periodLabel,
          issueDate: now.toISOString().slice(0, 10),
          generatedBy: 'manual',
          status: 'draft',
          visibleToBoss: false,
          createdAt: now.toISOString(),
          dueDate,
          lines,
          totalFixedFee: lines.reduce((s, l) => s + l.monthlyFee, 0),
          totalOrderServiceFee:
            Math.round(lines.reduce((s, l) => s + (l.orderServiceFee || 0), 0) * 100) / 100,
          totalPreDiscountSales: lines.reduce((s, l) => s + l.preDiscountSales, 0),
          totalDiscountsGiven: lines.reduce((s, l) => s + l.totalDiscountsGiven, 0),
          totalFinalSales: lines.reduce((s, l) => s + l.finalCollectedSales, 0),
          totalCommission: lines.reduce((s, l) => s + l.commissionAmount, 0),
          grandTotal:
            Math.round(lines.reduce((s, l) => s + l.branchTotal, 0) * 100) / 100,
        };

        draft.invoices.unshift(invoice);
        createdInvoices.push(invoice);

        draft.activityLogs.unshift({
          id: generateId('log'),
          at: now.toISOString(),
          userId: req.user!.id,
          userName: req.user!.name,
          userCode: req.user!.userCode,
          role: 'super_admin',
          restaurantId: rest.id,
          restaurantName: rest.name,
          action: 'INVOICE_DRAFT_GENERATED',
          newValue: `${invoice.invoiceNumber} (PKR ${invoice.grandTotal.toLocaleString()}, Hidden Draft)`,
          ipAddress: getClientIp(req),
          protectedRetention: true,
        });
      }
    });
    cacheStore.invalidateAllDataCachesSync();

    res.json({
      createdCount: createdInvoices.length,
      invoices: createdInvoices,
      message:
        createdInvoices.length > 0
          ? `Generated ${createdInvoices.length} hidden draft invoice(s) for ${billingMonth}. Toggle visibility per invoice when ready for the Restaurant Boss.`
          : `Invoices for ${billingMonth} already exist for all active restaurants.`,
    });
  });

  router.patch(
    '/super/invoices/:id/visibility',
    requireAuth(['super_admin']),
    requireSuperPerm('invoices', 'edit'),
    async (req: AuthedRequest, res) => {
      const inv = db.state.invoices.find((i) => i.id === req.params.id && !i.archived);
      if (!inv) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      const nextVisible =
        typeof req.body?.visibleToBoss === 'boolean'
          ? req.body.visibleToBoss
          : !(inv.visibleToBoss === true);
      const prevVisible = inv.visibleToBoss === true;
      inv.visibleToBoss = nextVisible;
      db.save();
      await cacheStore.invalidateAllDataCaches();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: inv.restaurantId,
        restaurantName: inv.restaurantName,
        action: 'INVOICE_VISIBILITY_UPDATED',
        oldValue: prevVisible ? 'Visible to Boss' : 'Hidden Draft',
        newValue: `${inv.invoiceNumber}: ${nextVisible ? 'Visible to Boss' : 'Hidden from Boss'}`,
        ipAddress: getClientIp(req),
      });

      io.to(`restaurant:${inv.restaurantId}`).emit('invoice:updated', inv);
      res.json({ invoice: inv });
    }
  );

  router.post(
    '/super/invoices/:id/send',
    requireAuth(['super_admin']),
    requireSuperPerm('invoices', 'edit'),
    async (req: AuthedRequest, res) => {
    const inv = db.state.invoices.find((i) => i.id === req.params.id && !i.archived);
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const oldStatus = inv.status;
    if (inv.status === 'draft') {
      inv.status = 'unpaid';
    }
    inv.visibleToBoss = true;
    inv.sentAt = new Date().toISOString();
    const channel = typeof req.body?.channel === 'string' ? req.body.channel : 'Email & WhatsApp';
    db.save();
    await cacheStore.invalidateAllDataCaches();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: inv.restaurantId,
      restaurantName: inv.restaurantName,
      action: 'INVOICE_SENT',
      oldValue: oldStatus,
      newValue: `${inv.invoiceNumber} via ${channel}`,
      ipAddress: getClientIp(req),
    });

    io.to(`restaurant:${inv.restaurantId}`).emit('invoice:updated', inv);
    res.json({ invoice: inv });
  });

  const markPaidSchema = z.object({
    paidAt: z.string().min(4),
    paymentMethod: z.string().trim().min(2),
    paymentNote: z.string().max(300).optional(),
  });

  router.post(
    '/super/invoices/:id/mark-paid',
    requireAuth(['super_admin']),
    requireSuperPerm('invoices', 'approve'),
    async (req: AuthedRequest, res) => {
    const inv = db.state.invoices.find((i) => i.id === req.params.id && !i.archived);
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (inv.status === 'paid') {
      res.status(400).json({ error: 'Invoice is already marked paid.' });
      return;
    }
    const parsed = markPaidSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payment date and method are required.' });
      return;
    }
    const oldStatus = inv.status;
    inv.status = 'paid';
    inv.visibleToBoss = true;
    inv.paidAt = parsed.data.paidAt;
    inv.paymentMethod = parsed.data.paymentMethod;
    inv.paymentNote = parsed.data.paymentNote;
    db.save();
    await cacheStore.invalidateAllDataCaches();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: inv.restaurantId,
      restaurantName: inv.restaurantName,
      action: 'INVOICE_MARKED_PAID',
      oldValue: oldStatus,
      newValue: `${inv.invoiceNumber} paid via ${inv.paymentMethod}`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });

    io.to(`restaurant:${inv.restaurantId}`).emit('invoice:updated', inv);
    res.json({ invoice: inv });
  });

  // ============================================================================
  // 3B. CENTRALIZED PAYMENT SETTINGS & PROOF VERIFICATION (Requirement 8)
  // ============================================================================

  router.get(
    '/super/payment-settings',
    requireAuth(['super_admin']),
    requireSuperPerm('payments', 'view'),
    (_req, res) => {
    res.json({ centralizedPayments: db.state.platformSettings.centralizedPayments });
  });

  const centralMetaSchema = z.object({
    raastId: z.string().trim().max(60).optional(),
    tillIdNumber: z.string().trim().max(60).optional(),
    whatsappNumber: z.string().trim().min(5).max(40),
    instructions: z.string().trim().max(500).optional(),
  });

  router.patch(
    '/super/payment-settings',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
    if (
      !hasSuperPermission(req.user, 'payments', 'manage') &&
      !hasSuperPermission(req.user, 'payments', 'edit')
    ) {
      res.status(403).json({ error: 'You are not authorized to perform this action.' });
      return;
    }
    const parsed = centralMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment settings.' });
      return;
    }
    const cp = db.state.platformSettings.centralizedPayments;
    cp.raastId = parsed.data.raastId ?? cp.raastId;
    cp.tillIdNumber = parsed.data.tillIdNumber ?? cp.tillIdNumber;
    cp.whatsappNumber = parsed.data.whatsappNumber;
    cp.instructions = parsed.data.instructions ?? cp.instructions;
    cp.updatedAt = new Date().toISOString();
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      action: 'CENTRAL_PAYMENT_SETTINGS_UPDATED',
      newValue: `WhatsApp ${cp.whatsappNumber}, Raast ${cp.raastId || 'unset'}, Till ${cp.tillIdNumber || 'unset'}`,
      ipAddress: getClientIp(req),
    });

    res.json({ centralizedPayments: cp });
  });

  const bankSchema = z.object({
    bankName: z.string().trim().min(2).max(100),
    accountTitle: z.string().trim().min(2).max(120),
    accountNumber: z.string().trim().min(4).max(60),
    iban: z.string().trim().max(60).default(''),
    branchCode: z.string().trim().max(20).optional(),
    enabled: z.boolean().default(true),
  });

  router.post(
    '/super/payment-settings/banks',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
      if (
        !hasSuperPermission(req.user, 'payments', 'manage') &&
        !hasSuperPermission(req.user, 'payments', 'create')
      ) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const parsed = bankSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bank details.' });
        return;
      }
      const bank: BankAccountSetting = {
        id: generateId('bank'),
        bankName: parsed.data.bankName,
        accountTitle: parsed.data.accountTitle,
        accountNumber: parsed.data.accountNumber,
        iban: parsed.data.iban,
        branchCode: parsed.data.branchCode || undefined,
        enabled: parsed.data.enabled,
        updatedAt: new Date().toISOString(),
      };
      db.state.platformSettings.centralizedPayments.bankAccounts.push(bank);
      db.state.platformSettings.centralizedPayments.updatedAt = bank.updatedAt;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'PAYMENT_BANK_ADDED',
        newValue: `${bank.bankName} (${bank.accountNumber})`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        bank,
        centralizedPayments: db.state.platformSettings.centralizedPayments,
      });
    }
  );

  router.patch(
    '/super/payment-settings/banks/:bankId',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
      if (
        !hasSuperPermission(req.user, 'payments', 'manage') &&
        !hasSuperPermission(req.user, 'payments', 'edit')
      ) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const banks = db.state.platformSettings.centralizedPayments.bankAccounts;
      const bank = banks.find((b) => b.id === req.params.bankId);
      if (!bank) {
        res.status(404).json({ error: 'Bank account not found.' });
        return;
      }
      const parsed = bankSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bank update.' });
        return;
      }
      if (parsed.data.bankName !== undefined) bank.bankName = parsed.data.bankName;
      if (parsed.data.accountTitle !== undefined) bank.accountTitle = parsed.data.accountTitle;
      if (parsed.data.accountNumber !== undefined) bank.accountNumber = parsed.data.accountNumber;
      if (parsed.data.iban !== undefined) bank.iban = parsed.data.iban;
      if (parsed.data.branchCode !== undefined) bank.branchCode = parsed.data.branchCode || undefined;
      if (parsed.data.enabled !== undefined) bank.enabled = parsed.data.enabled;
      bank.updatedAt = new Date().toISOString();
      db.state.platformSettings.centralizedPayments.updatedAt = bank.updatedAt;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'PAYMENT_BANK_UPDATED',
        newValue: `${bank.bankName} (enabled=${bank.enabled})`,
        ipAddress: getClientIp(req),
      });

      res.json({ bank, centralizedPayments: db.state.platformSettings.centralizedPayments });
    }
  );

  router.delete(
    '/super/payment-settings/banks/:bankId',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
      if (
        !hasSuperPermission(req.user, 'payments', 'manage') &&
        !hasSuperPermission(req.user, 'payments', 'delete')
      ) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const banks = db.state.platformSettings.centralizedPayments.bankAccounts;
      const idx = banks.findIndex((b) => b.id === req.params.bankId);
      if (idx === -1) {
        res.status(404).json({ error: 'Bank account not found.' });
        return;
      }
      const [removed] = banks.splice(idx, 1);
      deleteUploadedFileByUrl(removed.qrCodeUrl);
      db.state.platformSettings.centralizedPayments.updatedAt = new Date().toISOString();
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'PAYMENT_BANK_REMOVED',
        oldValue: `${removed.bankName} (${removed.accountNumber})`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, centralizedPayments: db.state.platformSettings.centralizedPayments });
    }
  );

  const qrUploadSchema = z.object({
    targetType: z.enum(['bank', 'raast', 'till']),
    bankId: z.string().optional(),
    action: z.enum(['upload', 'remove']).default('upload'),
    filename: z.string().optional(),
    mimeType: z.string().optional(),
    dataBase64: z.string().optional(),
  });

  router.post(
    '/super/payment-settings/qr',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
      if (
        !hasSuperPermission(req.user, 'payments', 'manage') &&
        !hasSuperPermission(req.user, 'payments', 'edit')
      ) {
        res.status(403).json({ error: 'You are not authorized to perform this action.' });
        return;
      }
      const parsed = qrUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid QR update request.' });
        return;
      }
      const cp = db.state.platformSettings.centralizedPayments;
      const { targetType, bankId, action, filename, mimeType, dataBase64 } = parsed.data;

      let bank: BankAccountSetting | undefined;
      if (targetType === 'bank') {
        bank = cp.bankAccounts.find((b) => b.id === bankId);
        if (!bank) {
          res.status(404).json({ error: 'Selected bank account not found.' });
          return;
        }
      }

      if (action === 'remove') {
        if (targetType === 'bank' && bank) {
          deleteUploadedFileByUrl(bank.qrCodeUrl);
          bank.qrCodeUrl = undefined;
        } else if (targetType === 'raast') {
          deleteUploadedFileByUrl(cp.raastQrUrl);
          cp.raastQrUrl = undefined;
        } else if (targetType === 'till') {
          deleteUploadedFileByUrl(cp.tillQrUrl);
          cp.tillQrUrl = undefined;
        }
        cp.updatedAt = new Date().toISOString();
        db.save();
        res.json({ centralizedPayments: cp });
        return;
      }

      if (!filename || !mimeType || !dataBase64) {
        res.status(400).json({ error: 'Image file is required.' });
        return;
      }

      try {
        const saved = saveValidatedImageUpload({
          scope: 'platform',
          tenantFolder: 'payments',
          filename,
          mimeType,
          dataBase64,
        });

        if (targetType === 'bank' && bank) {
          deleteUploadedFileByUrl(bank.qrCodeUrl);
          bank.qrCodeUrl = saved.relativeUrl;
          bank.updatedAt = new Date().toISOString();
        } else if (targetType === 'raast') {
          deleteUploadedFileByUrl(cp.raastQrUrl);
          cp.raastQrUrl = saved.relativeUrl;
        } else if (targetType === 'till') {
          deleteUploadedFileByUrl(cp.tillQrUrl);
          cp.tillQrUrl = saved.relativeUrl;
        }
        cp.updatedAt = new Date().toISOString();
        db.save();

        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          action: 'PAYMENT_QR_UPDATED',
          newValue: `${targetType.toUpperCase()} QR uploaded`,
          ipAddress: getClientIp(req),
        });

        res.json({ qrUrl: saved.relativeUrl, centralizedPayments: cp });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'QR upload failed.' });
      }
    }
  );

  // Super Admin Payment Proof Queue & Approval / Rejection
  router.get(
    '/super/payment-submissions',
    requireAuth(['super_admin']),
    requireSuperPerm('payments', 'view'),
    (req, res) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
    const restFilter = typeof req.query.restaurantId === 'string' ? req.query.restaurantId : '';
    const submissions = db.state.paymentSubmissions.filter((p) => {
      if (p.archived) return false;
      if (statusFilter && statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (restFilter && p.restaurantId !== restFilter) return false;
      return true;
    });
    res.json({ submissions });
  });

  const verifyProofSchema = z.object({
    decision: z.enum(['approve', 'reject']),
    rejectionRemark: z.string().trim().max(400).optional(),
  });

  router.post(
    '/super/payment-submissions/:id/verify',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
      const parsed = verifyProofSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification decision.' });
        return;
      }
      const allowedVerify =
        parsed.data.decision === 'approve'
          ? hasSuperPermission(req.user, 'payments', 'approve') ||
            hasSuperPermission(req.user, 'payments', 'verify')
          : hasSuperPermission(req.user, 'payments', 'reject') ||
            hasSuperPermission(req.user, 'payments', 'verify');
      if (!allowedVerify) {
        res.status(403).json({
          error: 'You are not authorized to perform this action.',
        });
        return;
      }
      if (
        parsed.data.decision === 'reject' &&
        (!parsed.data.rejectionRemark || parsed.data.rejectionRemark.trim().length < 3)
      ) {
        res.status(400).json({ error: 'Please provide a rejection remark explaining why it was rejected.' });
        return;
      }

      try {
        const result = db.transaction((draft) => {
          const sub = draft.paymentSubmissions.find(
            (p) => p.id === req.params.id && !p.archived
          );
          if (!sub) {
            throw new Error('NOT_FOUND:Payment submission not found.');
          }
          if (sub.status !== 'pending') {
            throw new Error(`CONFLICT:Submission has already been ${sub.status}.`);
          }

          const nowIso = new Date().toISOString();
          sub.reviewedByUserId = req.user!.id;
          sub.reviewedByName = req.user!.name;
          sub.reviewedAt = nowIso;

          if (parsed.data.decision === 'reject') {
            sub.status = 'rejected';
            sub.rejectionRemark = parsed.data.rejectionRemark!.trim();
            draft.activityLogs.unshift({
              id: generateId('log'),
              at: nowIso,
              userId: req.user!.id,
              userName: req.user!.name,
              userCode: req.user!.userCode,
              role: 'super_admin',
              restaurantId: sub.restaurantId,
              restaurantName: sub.restaurantName,
              action: 'PAYMENT_PROOF_REJECTED',
              newValue: `Ref ${sub.transactionRef} (PKR ${sub.amount}) rejected: ${sub.rejectionRemark}`,
              ipAddress: getClientIp(req),
              protectedRetention: true,
            });
            return { submission: sub, invoice: null };
          }

          // Approve payment & mark linked invoice paid atomically
          let updatedInvoice: Invoice | null = null;
          if (sub.invoiceId) {
            const inv = draft.invoices.find((i) => i.id === sub.invoiceId && !i.archived);
            if (!inv) {
              throw new Error('NOT_FOUND:Linked invoice not found.');
            }
            if (inv.status === 'paid') {
              throw new Error('CONFLICT:Linked invoice is already marked paid.');
            }
            if (inv.status === 'voided') {
              throw new Error('CONFLICT:Cannot apply payment to a voided invoice.');
            }
            inv.status = 'paid';
            inv.paidAt = sub.paymentDate || nowIso.slice(0, 10);
            inv.paymentMethod = sub.methodUsed;
            inv.paymentNote = `Verified payment proof (Ref: ${sub.transactionRef})`;
            updatedInvoice = inv;
          }

          sub.status = 'approved';
          draft.activityLogs.unshift({
            id: generateId('log'),
            at: nowIso,
            userId: req.user!.id,
            userName: req.user!.name,
            userCode: req.user!.userCode,
            role: 'super_admin',
            restaurantId: sub.restaurantId,
            restaurantName: sub.restaurantName,
            action: 'PAYMENT_PROOF_APPROVED',
            newValue: `Ref ${sub.transactionRef} (PKR ${sub.amount})${updatedInvoice ? ` -> ${updatedInvoice.invoiceNumber} PAID` : ''}`,
            ipAddress: getClientIp(req),
            protectedRetention: true,
          });

          return { submission: sub, invoice: updatedInvoice };
        });

        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Verification failed.';
        if (msg.startsWith('NOT_FOUND:')) {
          res.status(404).json({ error: msg.replace('NOT_FOUND:', '') });
        } else if (msg.startsWith('CONFLICT:')) {
          res.status(409).json({ error: msg.replace('CONFLICT:', '') });
        } else {
          res.status(400).json({ error: msg });
        }
      }
    }
  );

  // ============================================================================
  // 3C. SUPER ADMIN USER, DOMAIN, SETTINGS, ORDER LOOKUP, SUPER-ADMIN RBAC & DELETE ROUTES
  // ============================================================================

  // Dedicated Primary-Only Super Admin Account Management
  const actionEnum = z.enum(['view', 'create', 'edit', 'delete', 'approve', 'reject', 'verify', 'export', 'manage']);
  const superAdminPermissionsSchema = z.object({
    fullAccess: z.boolean().default(false),
    modules: z
      .object({
        dashboard: z.array(actionEnum).optional(),
        restaurants: z.array(actionEnum).optional(),
        invoices: z.array(actionEnum).optional(),
        payments: z.array(actionEnum).optional(),
        reports: z.array(actionEnum).optional(),
        branding: z.array(actionEnum).optional(),
        users: z.array(actionEnum).optional(),
      })
      .default({}),
  });

  router.get(
    '/super/super-admins',
    requireAuth(['super_admin']),
    requirePrimarySuperAdmin,
    (_req, res) => {
      const superAdmins = db.state.users
        .filter((u) => u.role === 'super_admin' && !u.archived)
        .map(toPublicUser);
      const auditLogs = db.state.activityLogs
        .filter((l) => l.action.startsWith('SUPER_ADMIN_'))
        .slice(0, 50);
      res.json({
        superAdmins,
        modulesSchema: SUPER_ADMIN_MODULES,
        auditLogs,
      });
    }
  );

  router.post(
    '/super/super-admins',
    requireAuth(['super_admin']),
    requirePrimarySuperAdmin,
    (req: AuthedRequest, res) => {
      const schema = z.object({
        name: z.string().trim().min(2).max(80),
        email: z.string().trim().email(),
        username: z.string().trim().min(3).max(40),
        password: z.string().min(8).max(100).optional(),
        permissions: superAdminPermissionsSchema,
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Super Admin details.' });
        return;
      }
      const { name, email, username, password, permissions } = parsed.data;
      if (
        db.state.users.some(
          (u) =>
            !u.archived &&
            (u.username.toLowerCase() === username.toLowerCase() ||
              u.email.toLowerCase() === email.toLowerCase())
        )
      ) {
        res.status(409).json({ error: 'Username or email is already in use.' });
        return;
      }

      const tempPassword = password || generateOneTimePassword(10);
      const normalizedPerms = normalizeSuperAdminPermissions(permissions);
      const newSuper: User = {
        id: generateId('usr_sa'),
        userCode: nextUserCode(),
        name,
        email,
        username,
        role: 'super_admin',
        isPrimarySuperAdmin: false,
        superAdminPermissions: normalizedPerms,
        passwordHash: hashPassword(tempPassword),
        mustChangePassword: true,
        disabled: false,
        tokenVersion: 1,
        createdAt: new Date().toISOString(),
      };
      db.state.users.push(newSuper);
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'SUPER_ADMIN_CREATED',
        newValue: `${newSuper.username} (fullAccess=${Boolean(normalizedPerms.fullAccess)}, modules=${Object.keys(normalizedPerms.modules).join(',') || 'none'})`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });

      res.status(201).json({
        superAdmin: toPublicUser(newSuper),
        temporaryPassword: tempPassword,
      });
    }
  );

  router.patch(
    '/super/super-admins/:id',
    requireAuth(['super_admin']),
    requirePrimarySuperAdmin,
    (req: AuthedRequest, res) => {
      const target = db.state.users.find(
        (u) => !u.archived && u.id === req.params.id && u.role === 'super_admin'
      );
      if (!target) {
        res.status(404).json({ error: 'Super Admin account not found.' });
        return;
      }
      const schema = z.object({
        name: z.string().trim().min(2).max(80).optional(),
        email: z.string().trim().email().optional(),
        disabled: z.boolean().optional(),
        forceLogout: z.boolean().optional(),
        permissions: superAdminPermissionsSchema.optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
        return;
      }

      if (target.isPrimarySuperAdmin && (parsed.data.disabled === true || parsed.data.permissions)) {
        res.status(403).json({
          error: 'Primary Super Admin cannot be disabled or restricted.',
        });
        return;
      }

      if (parsed.data.email) {
        const dup = db.state.users.some(
          (u) => !u.archived && u.id !== target.id && u.email.toLowerCase() === parsed.data.email!.toLowerCase()
        );
        if (dup) {
          res.status(409).json({ error: 'Email already used by another account.' });
          return;
        }
        target.email = parsed.data.email;
      }
      if (parsed.data.name) target.name = parsed.data.name;

      if (typeof parsed.data.disabled === 'boolean' && parsed.data.disabled !== target.disabled) {
        target.disabled = parsed.data.disabled;
        if (target.disabled) target.tokenVersion += 1;
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          action: target.disabled ? 'SUPER_ADMIN_DEACTIVATED' : 'SUPER_ADMIN_ACTIVATED',
          newValue: target.username,
          ipAddress: getClientIp(req),
          protectedRetention: true,
        });
      }

      if (parsed.data.permissions) {
        const oldSummary = JSON.stringify(target.superAdminPermissions || {});
        target.superAdminPermissions = normalizeSuperAdminPermissions(parsed.data.permissions);
        target.tokenVersion += 1;
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          action: 'SUPER_ADMIN_PERMISSIONS_UPDATED',
          oldValue: oldSummary,
          newValue: `${target.username}: ${JSON.stringify(target.superAdminPermissions)}`,
          ipAddress: getClientIp(req),
          protectedRetention: true,
        });
      }

      if (parsed.data.forceLogout) {
        target.tokenVersion += 1;
      }

      db.save();
      res.json({ superAdmin: toPublicUser(target) });
    }
  );

  router.post(
    '/super/super-admins/:id/reset-password',
    requireAuth(['super_admin']),
    requirePrimarySuperAdmin,
    (req: AuthedRequest, res) => {
      const target = db.state.users.find(
        (u) => !u.archived && u.id === req.params.id && u.role === 'super_admin'
      );
      if (!target) {
        res.status(404).json({ error: 'Super Admin account not found.' });
        return;
      }
      if (target.isPrimarySuperAdmin && target.id !== req.user!.id) {
        res.status(403).json({ error: 'Cannot reset another Primary Super Admin password.' });
        return;
      }
      const tempPassword = generateOneTimePassword(10);
      target.passwordHash = hashPassword(tempPassword);
      target.mustChangePassword = true;
      target.tokenVersion += 1;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'SUPER_ADMIN_PASSWORD_RESET',
        newValue: `Temporary password issued for ${target.username}`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });

      res.json({ superAdmin: toPublicUser(target), temporaryPassword: tempPassword });
    }
  );

  router.delete(
    '/super/super-admins/:id',
    requireAuth(['super_admin']),
    requirePrimarySuperAdmin,
    (req: AuthedRequest, res) => {
      const idx = db.state.users.findIndex(
        (u) => !u.archived && u.id === req.params.id && u.role === 'super_admin'
      );
      if (idx === -1) {
        res.status(404).json({ error: 'Super Admin account not found.' });
        return;
      }
      const target = db.state.users[idx];
      if (target.isPrimarySuperAdmin || target.id === req.user!.id) {
        res.status(403).json({ error: 'Primary Super Admin account cannot be deleted.' });
        return;
      }
      db.state.users.splice(idx, 1);
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'SUPER_ADMIN_DELETED',
        oldValue: `${target.username} (${target.email})`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });

      res.json({ ok: true });
    }
  );

  router.post(
    '/super/users/:id/reset-password',
    requireAuth(['super_admin']),
    requireSuperPerm('users', 'edit'),
    (req: AuthedRequest, res) => {
      const target = db.state.users.find((u) => u.id === req.params.id && !u.archived);
      if (!target || target.role === 'super_admin') {
        res.status(404).json({ error: 'Target user not found.' });
        return;
      }
      const tempPassword = generateOneTimePassword(10);
      target.passwordHash = hashPassword(tempPassword);
      target.mustChangePassword = true;
      target.tokenVersion += 1;
      db.save();

      const rest = target.restaurantId
        ? db.state.restaurants.find((r) => r.id === target.restaurantId)
        : undefined;
      const br = target.branchId
        ? db.state.branches.find((b) => b.id === target.branchId)
        : undefined;

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'PASSWORD_RESET',
        newValue: `Reset password for ${target.username} (${target.role}) — forced change at next login`,
        ipAddress: getClientIp(req),
      });

      res.json({
        user: toPublicUser(target),
        temporaryPassword: tempPassword,
      });
    }
  );

  router.patch(
    '/super/users/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('users', 'edit'),
    (req: AuthedRequest, res) => {
    const target = db.state.users.find((u) => u.id === req.params.id && !u.archived);
    if (!target || target.role === 'super_admin') {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }
    const body = req.body as {
      name?: string;
      email?: string;
      disabled?: boolean;
      forceLogout?: boolean;
    };
    const rest = target.restaurantId
      ? db.state.restaurants.find((r) => r.id === target.restaurantId)
      : undefined;
    const br = target.branchId
      ? db.state.branches.find((b) => b.id === target.branchId)
      : undefined;

    if (typeof body.name === 'string' && body.name.trim().length >= 2) {
      target.name = body.name.trim();
    }
    if (typeof body.email === 'string' && body.email.includes('@')) {
      target.email = body.email.trim();
    }
    if (typeof body.disabled === 'boolean' && body.disabled !== target.disabled) {
      target.disabled = body.disabled;
      if (target.disabled) target.tokenVersion += 1;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: target.disabled ? 'USER_DISABLED' : 'USER_ENABLED',
        newValue: target.username,
        ipAddress: getClientIp(req),
      });
    }
    if (body.forceLogout) {
      target.tokenVersion += 1;
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'USER_FORCED_LOGOUT',
        newValue: target.username,
        ipAddress: getClientIp(req),
      });
    }
    db.save();
    res.json({ user: toPublicUser(target) });
  });

  const addDomainSchema = z.object({
    restaurantId: z.string().min(1),
    hostname: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a valid domain name (e.g. order.restaurant.pk).'),
  });

  router.post(
    '/super/domains',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'create'),
    (req: AuthedRequest, res) => {
    const parsed = addDomainSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid domain.' });
      return;
    }
    const rest = db.state.restaurants.find(
      (r) => r.id === parsed.data.restaurantId && !r.archived
    );
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (db.state.domains.some((d) => d.hostname.toLowerCase() === parsed.data.hostname)) {
      res.status(409).json({ error: 'This domain is already assigned to a restaurant.' });
      return;
    }
    const domain: DomainRecord = {
      id: generateId('dom'),
      restaurantId: rest.id,
      hostname: parsed.data.hostname,
      type: 'custom',
      isPrimary: false,
      status: 'pending',
      sslStatus: 'pending',
      dnsTargetIp: db.state.platformSettings.serverIp,
      dnsCnameTarget: `${rest.slug}.${db.state.platformSettings.mainDomain}`,
      createdAt: new Date().toISOString(),
    };
    db.state.domains.push(domain);
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: rest.id,
      restaurantName: rest.name,
      action: 'DOMAIN_ADDED',
      newValue: domain.hostname,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ domain });
  });

  router.post(
    '/super/domains/:id/verify',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
    const dom = db.state.domains.find((d) => d.id === req.params.id);
    if (!dom) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    dom.status = 'active';
    dom.sslStatus = 'issued';
    dom.verifiedAt = new Date().toISOString();
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === dom.restaurantId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: rest?.id,
      restaurantName: rest?.name,
      action: 'DOMAIN_VERIFIED_SSL_ISSUED',
      newValue: dom.hostname,
      ipAddress: getClientIp(req),
    });

    res.json({ domain: dom });
  });

  router.post(
    '/super/domains/:id/primary',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    (req: AuthedRequest, res) => {
    const dom = db.state.domains.find((d) => d.id === req.params.id);
    if (!dom) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    if (dom.status !== 'active') {
      res.status(400).json({ error: 'Only active verified domains can be set as primary.' });
      return;
    }
    db.state.domains
      .filter((d) => d.restaurantId === dom.restaurantId)
      .forEach((d) => {
        d.isPrimary = d.id === dom.id;
      });
    db.save();
    res.json({ domain: dom });
  });

  router.patch(
    '/super/settings',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'manage'),
    (req: AuthedRequest, res) => {
    const prevMaint = db.state.platformSettings.maintenanceMode;
    const allowed = req.body as Partial<typeof db.state.platformSettings>;
    db.state.platformSettings = {
      ...db.state.platformSettings,
      ...allowed,
      centralizedPayments: db.state.platformSettings.centralizedPayments,
      consoleLoginConfig: db.state.platformSettings.consoleLoginConfig,
      consoleThemeConfig: db.state.platformSettings.consoleThemeConfig,
    };
    db.save();

    const maintInfo = getEffectiveMaintenanceState();
    io.emit('platform:maintenance', maintInfo);

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      action:
        prevMaint !== db.state.platformSettings.maintenanceMode
          ? 'MAINTENANCE_MODE_TOGGLED'
          : 'PLATFORM_SETTINGS_UPDATED',
      oldValue: String(prevMaint),
      newValue:
        prevMaint !== db.state.platformSettings.maintenanceMode
          ? String(db.state.platformSettings.maintenanceMode)
          : 'Updated platform configuration',
      ipAddress: getClientIp(req),
    });

    res.json({ platformSettings: db.state.platformSettings, maintenanceInfo: maintInfo });
  });

  // Super Admin: Global Maintenance Mode (Manual toggle + Start/End scheduler)
  router.patch(
    '/super/maintenance',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'manage'),
    (req: AuthedRequest, res) => {
      const schema = z.object({
        maintenanceMode: z.boolean().optional(),
        schedule: z
          .object({
            enabled: z.boolean(),
            startAt: z.string().optional(),
            endAt: z.string().optional(),
            message: z.string().trim().max(300).optional(),
          })
          .optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid maintenance schedule.' });
        return;
      }
      if (typeof parsed.data.maintenanceMode === 'boolean') {
        db.state.platformSettings.maintenanceMode = parsed.data.maintenanceMode;
      }
      if (parsed.data.schedule) {
        const { enabled, startAt, endAt, message } = parsed.data.schedule;
        if (enabled && (!endAt || Number.isNaN(Date.parse(endAt)))) {
          res.status(400).json({ error: 'Scheduled maintenance requires a valid resume date & time.' });
          return;
        }
        if (startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) {
          res.status(400).json({ error: 'Maintenance resume date/time must be after the start date/time.' });
          return;
        }
        const sched: MaintenanceScheduleConfig = {
          enabled,
          startAt: startAt ? new Date(startAt).toISOString() : undefined,
          endAt: endAt ? new Date(endAt).toISOString() : undefined,
          message: message || undefined,
          updatedAt: new Date().toISOString(),
        };
        db.state.platformSettings.maintenanceSchedule = sched;
      }
      db.save();

      const maintInfo = getEffectiveMaintenanceState();
      io.emit('platform:maintenance', maintInfo);

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'MAINTENANCE_SCHEDULE_UPDATED',
        newValue: `Active=${maintInfo.active} (Manual=${maintInfo.manualEnabled}, Scheduled=${maintInfo.scheduledEnabled}${maintInfo.endAt ? `, End=${maintInfo.endAt}` : ''})`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });

      res.json({ platformSettings: db.state.platformSettings, maintenanceInfo: maintInfo });
    }
  );

  // Super Admin: Global & Per-Restaurant Console Dashboard Design & Color Theme Customizer
  const consoleThemeHex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
  const consoleThemePayloadSchema = z.object({
    presetId: z.enum(['reztro_editorial', 'obsidian_slate', 'forest_sage', 'royal_indigo', 'warm_espresso', 'custom']),
    layoutStyle: z.enum(['sidebar', 'compact', 'topbar']),
    accentColor: consoleThemeHex,
    bgColor: consoleThemeHex,
    surfaceColor: consoleThemeHex,
    subSurfaceColor: consoleThemeHex,
    sidebarBgColor: consoleThemeHex,
    textColor: consoleThemeHex,
    cardRadius: z.enum(['rounded', 'soft', 'sharp']),
  });

  router.patch(
    '/super/console-theme',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    async (req: AuthedRequest, res) => {
      const parsed = consoleThemePayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid console theme configuration.' });
        return;
      }
      const cfg: ConsoleThemeConfig = {
        ...parsed.data,
        updatedAt: new Date().toISOString(),
      };
      db.state.platformSettings.consoleThemeConfig = cfg;
      db.save();
      await cacheStore.invalidateAllDataCaches();

      io.emit('console:theme_updated', cfg);

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        action: 'CONSOLE_THEME_UPDATED',
        newValue: `Global: ${cfg.presetId} / ${cfg.layoutStyle} / ${cfg.accentColor}`,
        ipAddress: getClientIp(req),
      });

      res.json({ consoleThemeConfig: cfg });
    }
  );

  router.patch(
    '/super/restaurants/:id/console-theme',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'edit'),
    async (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const parsed = consoleThemePayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid restaurant console theme.' });
        return;
      }
      const cfg: ConsoleThemeConfig = {
        ...parsed.data,
        updatedAt: new Date().toISOString(),
      };
      rest.consoleThemeConfig = cfg;
      db.save();
      await cacheStore.invalidateAllDataCaches();

      io.to(`restaurant:${rest.id}`).emit('console:restaurant_theme_updated', {
        restaurantId: rest.id,
        config: cfg,
      });
      db.state.branches
        .filter((b) => b.restaurantId === rest.id)
        .forEach((b) => {
          io.to(`branch:${b.id}`).emit('console:restaurant_theme_updated', {
            restaurantId: rest.id,
            config: cfg,
          });
        });

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'RESTAURANT_CONSOLE_THEME_UPDATED',
        newValue: `${cfg.presetId} / ${cfg.layoutStyle} / ${cfg.accentColor}`,
        ipAddress: getClientIp(req),
      });

      res.json({
        restaurant: sanitizeRestaurantForClient(rest),
        consoleThemeConfig: cfg,
      });
    }
  );

  router.get(
    '/super/customers',
    requireAuth(['super_admin']),
    requireSuperPerm('reports', 'view'),
    (req: AuthedRequest, res) => {
    const restFilter = String(req.query.restaurantId || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const activeRestaurants = db.state.restaurants.filter((r) => !r.archived);
    const activeRestMap = new Map(activeRestaurants.map((r) => [r.id, r.name]));
    const custMap = new Map<string, SuperCustomerRecord>();

    for (const o of db.state.orders) {
      if (o.archived || !activeRestMap.has(o.restaurantId)) continue;
      if (restFilter !== 'all' && o.restaurantId !== restFilter) continue;
      const key = `${o.restaurantId}::${o.customer.mobile}`;
      const cur = custMap.get(key) || {
        restaurantId: o.restaurantId,
        restaurantName: activeRestMap.get(o.restaurantId) || o.restaurantId,
        mobile: o.customer.mobile,
        name: o.customer.fullName,
        email: o.customer.email,
        lastDeliveryArea: o.customer.deliveryArea,
        lastDeliveryAddress: o.customer.deliveryAddress,
        ordersCount: 0,
        totalSpent: 0,
        lastOrderAt: o.createdAt,
        lastOrderId: o.id,
        lastOrderNumber: o.orderNumber,
        redacted: o.customer.mobile.startsWith('REDACTED-'),
      };
      cur.ordersCount += 1;
      if (o.status !== 'rejected' && o.paymentStatus !== 'refunded') cur.totalSpent += o.finalTotal;
      if (o.createdAt > cur.lastOrderAt) {
        cur.lastOrderAt = o.createdAt;
        cur.lastOrderId = o.id;
        cur.lastOrderNumber = o.orderNumber;
        if (o.customer.email) cur.email = o.customer.email;
        if (o.customer.deliveryArea) cur.lastDeliveryArea = o.customer.deliveryArea;
        if (o.customer.deliveryAddress) cur.lastDeliveryAddress = o.customer.deliveryAddress;
      }
      custMap.set(key, cur);
    }

    let customers = Array.from(custMap.values());
    if (search) {
      customers = customers.filter(
        (c) =>
          c.name.toLowerCase().includes(search) ||
          c.mobile.toLowerCase().includes(search) ||
          (c.email || '').toLowerCase().includes(search) ||
          c.restaurantName.toLowerCase().includes(search) ||
          (c.lastDeliveryArea || '').toLowerCase().includes(search)
      );
    }
    customers.sort((a, b) => b.lastOrderAt.localeCompare(a.lastOrderAt));
    res.json({ customers });
  });

  // Super Admin Cross-Restaurant Live + Past Order Search (Reports & Overview)
  router.get(
    '/super/orders/search',
    requireAuth(['super_admin']),
    requireSuperPerm('reports', 'view'),
    (req, res) => {
    const restaurantId = String(req.query.restaurantId || 'all');
    const q = String(req.query.q || '').trim();
    const statusFilter = String(req.query.status || 'all');
    const fromDate =
      typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)
        ? req.query.from
        : '';
    const toDate =
      typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)
        ? req.query.to
        : '';

    const restMap = new Map(db.state.restaurants.filter((r) => !r.archived).map((r) => [r.id, r.name]));
    const branchMap = new Map(db.state.branches.map((b) => [b.id, b.name]));

    const matches = db.state.orders
      .filter((o) => {
        if (o.archived || !restMap.has(o.restaurantId)) return false;
        if (restaurantId && restaurantId !== 'all' && o.restaurantId !== restaurantId) return false;
        if (statusFilter === 'live') {
          if (['delivered', 'completed', 'rejected'].includes(o.status)) return false;
        } else if (statusFilter === 'past') {
          if (!['delivered', 'completed', 'rejected'].includes(o.status)) return false;
        } else if (statusFilter && statusFilter !== 'all') {
          if (o.status !== statusFilter) return false;
        }
        const day = o.createdAt.slice(0, 10);
        if (fromDate && day < fromDate) return false;
        if (toDate && day > toDate) return false;
        if (q) {
          const ql = q.toLowerCase();
          const numMatch = matchesOrderNumber(o.orderNumber, q);
          const custMatch =
            o.customer.fullName.toLowerCase().includes(ql) ||
            o.customer.mobile.toLowerCase().includes(ql);
          if (!numMatch && !custMatch) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 100)
      .map((o) => ({
        ...o,
        restaurantName: restMap.get(o.restaurantId) || o.restaurantId,
        branchName: branchMap.get(o.branchId) || o.branchId,
      }));

    res.json({ orders: matches });
  });

  // Super Admin Safe Delete & Retention Endpoints (Requirement 9)
  router.delete(
    '/super/restaurants/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('restaurants', 'delete'),
    (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find((r) => r.id === req.params.id && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const hasFinancialRecords =
        db.state.orders.some((o) => o.restaurantId === rest.id) ||
        db.state.invoices.some((i) => i.restaurantId === rest.id);

      if (hasFinancialRecords) {
        // Soft-delete / retention safeguard
        rest.archived = true;
        rest.suspended = true;
        rest.orderingEnabled = false;
        db.state.users
          .filter((u) => u.restaurantId === rest.id)
          .forEach((u) => {
            u.disabled = true;
            u.archived = true;
            u.tokenVersion += 1;
          });
        db.save();
        emitRestaurantStatus(rest);
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          restaurantId: rest.id,
          restaurantName: rest.name,
          action: 'RESTAURANT_ARCHIVED_RETENTION',
          newValue: `${rest.name} archived (financial/order history retained)`,
          ipAddress: getClientIp(req),
          protectedRetention: true,
        });
        res.json({
          archived: true,
          deleted: false,
          message: `${rest.name} has been deactivated and archived while preserving historical financial & order records.`,
        });
        return;
      }

      // Hard delete allowed if zero historical orders/invoices exist
      db.state.menuItems
        .filter((m) => m.restaurantId === rest.id)
        .forEach((m) => deleteUploadedFileByUrl(m.imageUrl));
      db.state.restaurants = db.state.restaurants.filter((r) => r.id !== rest.id);
      db.state.branches = db.state.branches.filter((b) => b.restaurantId !== rest.id);
      db.state.deliveryLocations = db.state.deliveryLocations.filter((l) => l.restaurantId !== rest.id);
      db.state.users = db.state.users.filter((u) => u.restaurantId !== rest.id);
      db.state.categories = db.state.categories.filter((c) => c.restaurantId !== rest.id);
      db.state.addonGroups = db.state.addonGroups.filter((g) => g.restaurantId !== rest.id);
      db.state.menuItems = db.state.menuItems.filter((m) => m.restaurantId !== rest.id);
      db.state.posCategories = db.state.posCategories.filter((c) => c.restaurantId !== rest.id);
      db.state.posMenuItems = db.state.posMenuItems.filter((m) => m.restaurantId !== rest.id);
      db.state.discounts = db.state.discounts.filter((d) => d.restaurantId !== rest.id);
      db.state.domains = db.state.domains.filter((d) => d.restaurantId !== rest.id);
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'RESTAURANT_DELETED',
        oldValue: rest.name,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });
      res.json({ archived: false, deleted: true, message: `${rest.name} permanently deleted.` });
    }
  );

  router.delete(
    '/super/users/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('users', 'delete'),
    (req: AuthedRequest, res) => {
    const idx = db.state.users.findIndex((u) => u.id === req.params.id && !u.archived);
    if (idx === -1) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const target = db.state.users[idx];
    if (target.role === 'super_admin' || target.id === req.user!.id) {
      res.status(403).json({ error: 'Cannot delete a Super Admin account here.' });
      return;
    }
    const rest = target.restaurantId
      ? db.state.restaurants.find((r) => r.id === target.restaurantId)
      : undefined;
    db.state.users.splice(idx, 1);
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: rest?.id,
      restaurantName: rest?.name,
      action: 'USER_DELETED',
      oldValue: `${target.username} (${target.role})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true });
  });

  router.delete(
    '/super/customers/:restaurantId/:mobile',
    requireAuth(['super_admin']),
    requireSuperPerm('reports', 'delete'),
    (req: AuthedRequest, res) => {
      const rest = db.state.restaurants.find((r) => r.id === req.params.restaurantId);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const touched = redactCustomerOrders(rest.id, decodeURIComponent(req.params.mobile));
      if (touched === 0) {
        res.status(404).json({ error: 'Customer records not found.' });
        return;
      }
      db.save();
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'CUSTOMER_PII_DELETED',
        newValue: `Redacted PII across ${touched} order(s) while keeping ledger totals`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });
      res.json({ ok: true, redactedOrders: touched });
    }
  );

  router.delete(
    '/super/orders/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('reports', 'delete'),
    (req: AuthedRequest, res) => {
    const order = db.state.orders.find((o) => o.id === req.params.id && !o.archived);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    order.archived = true;
    order.archivedAt = new Date().toISOString();
    order.archivedBy = req.user!.username;
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === order.restaurantId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: order.restaurantId,
      restaurantName: rest?.name,
      branchId: order.branchId,
      action: 'ORDER_ARCHIVED',
      oldValue: `${order.orderNumber} (PKR ${order.finalTotal})`,
      newValue: 'Soft-archived by Super Admin (ledger retained)',
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true, archived: true });
  });

  router.delete(
    '/super/domains/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('branding', 'delete'),
    (req: AuthedRequest, res) => {
    const idx = db.state.domains.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    const dom = db.state.domains[idx];
    if (dom.isPrimary && dom.type === 'subdomain') {
      res.status(400).json({ error: 'Primary platform subdomain cannot be removed while restaurant is active.' });
      return;
    }
    db.state.domains.splice(idx, 1);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === dom.restaurantId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: dom.restaurantId,
      restaurantName: rest?.name,
      action: 'DOMAIN_DELETED',
      oldValue: dom.hostname,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  router.delete(
    '/super/invoices/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('invoices', 'delete'),
    (req: AuthedRequest, res) => {
    const idx = db.state.invoices.findIndex((i) => i.id === req.params.id && !i.archived);
    if (idx === -1) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const inv = db.state.invoices[idx];
    if (inv.status === 'draft') {
      db.state.invoices.splice(idx, 1);
      db.save();
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: inv.restaurantId,
        restaurantName: inv.restaurantName,
        action: 'DRAFT_INVOICE_DELETED',
        oldValue: inv.invoiceNumber,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });
      res.json({ ok: true, deleted: true });
      return;
    }

    inv.status = 'voided';
    inv.archived = true;
    db.save();
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      restaurantId: inv.restaurantId,
      restaurantName: inv.restaurantName,
      action: 'INVOICE_VOIDED_ARCHIVED',
      oldValue: `${inv.invoiceNumber} (PKR ${inv.grandTotal})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true, archived: true });
  });

  router.delete(
    '/super/payment-submissions/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('payments', 'delete'),
    (req: AuthedRequest, res) => {
      const idx = db.state.paymentSubmissions.findIndex(
        (p) => p.id === req.params.id && !p.archived
      );
      if (idx === -1) {
        res.status(404).json({ error: 'Payment submission not found.' });
        return;
      }
      const sub = db.state.paymentSubmissions[idx];
      if (sub.status === 'approved') {
        sub.archived = true;
        db.save();
        db.appendLog({
          userId: req.user!.id,
          userName: req.user!.name,
          role: 'super_admin',
          restaurantId: sub.restaurantId,
          restaurantName: sub.restaurantName,
          action: 'PAYMENT_PROOF_ARCHIVED',
          oldValue: `${sub.transactionRef} (approved proof retained)`,
          ipAddress: getClientIp(req),
          protectedRetention: true,
        });
        res.json({ ok: true, archived: true });
        return;
      }

      deleteUploadedFileByUrl(sub.proofImageUrl);
      db.state.paymentSubmissions.splice(idx, 1);
      db.save();
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'super_admin',
        restaurantId: sub.restaurantId,
        restaurantName: sub.restaurantName,
        action: 'PAYMENT_PROOF_DELETED',
        oldValue: `${sub.transactionRef} (${sub.status})`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });
      res.json({ ok: true, deleted: true });
    }
  );

  router.delete(
    '/super/logs/:id',
    requireAuth(['super_admin']),
    requireSuperPerm('users', 'delete'),
    (req: AuthedRequest, res) => {
    const idx = db.state.activityLogs.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Log entry not found.' });
      return;
    }
    const target = db.state.activityLogs[idx];
    if (target.protectedRetention) {
      res.status(403).json({
        error: 'Protected retention logs (billing, verification, suspension, audit deletes) cannot be erased.',
      });
      return;
    }
    db.state.activityLogs.splice(idx, 1);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'super_admin',
      action: 'AUDIT_LOG_ENTRY_PRUNED',
      oldValue: `${target.action} (${target.at})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true });
  });

  // ============================================================================
  // 4. BOSS-ONLY PAYMENTS WORKSPACE (Strictly Boss Only — Manager Gets 403)
  // ============================================================================

  router.get('/payments/overview', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'payments:access') || !isFullAccessBoss(user)) {
      res.status(403).json({ error: 'Payments workspace is restricted to full-access Restaurant Boss accounts.' });
      return;
    }
    const restId = user.restaurantId!;
    const restaurant = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    const cp = db.state.platformSettings.centralizedPayments;
    const enabledBanks = cp.bankAccounts.filter((b) => b.enabled);
    const invoices = db.state.invoices.filter(
      (i) =>
        i.restaurantId === restId &&
        !i.archived &&
        i.status !== 'voided' &&
        i.visibleToBoss === true
    );
    const submissions = db.state.paymentSubmissions.filter(
      (p) => p.restaurantId === restId && !p.archived
    );

    res.json({
      paymentSettings: {
        bankAccounts: enabledBanks,
        raastId: cp.raastId,
        raastQrUrl: cp.raastQrUrl,
        tillIdNumber: cp.tillIdNumber,
        tillQrUrl: cp.tillQrUrl,
        whatsappNumber: cp.whatsappNumber,
        instructions: cp.instructions,
      },
      invoices: invoices.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        periodLabel: i.periodLabel,
        dueDate: i.dueDate,
        status: i.status,
        grandTotal: i.grandTotal,
      })),
      submissions,
    });
  });

  const submitProofSchema = z.object({
    invoiceId: z.string().optional(),
    methodUsed: z.string().trim().min(2).max(80),
    bankAccountId: z.string().optional(),
    amount: z.number().positive('Amount must be greater than zero.').max(100_000_000),
    transactionRef: z.string().trim().min(3, 'Transaction reference is required.').max(80),
    paymentDate: z.string().min(4).max(30),
    notes: z.string().trim().max(400).optional(),
    proofImage: z.object({
      filename: z.string().min(1).max(200),
      mimeType: z.string().min(1).max(80),
      dataBase64: z.string().min(10).max(5_500_000),
    }),
  });

  router.post(
    '/payments/submissions',
    requireAuth(['boss']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (
        !hasPermission(user, 'payments:access') ||
        !hasPermission(user, 'payment_proof:submit') ||
        !isFullAccessBoss(user)
      ) {
        res.status(403).json({ error: 'Only full-access Restaurant Boss accounts can submit payment proofs.' });
        return;
      }
      const parsed = submitProofSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid submission.' });
        return;
      }
      const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }

      const refNorm = parsed.data.transactionRef.trim().toLowerCase();
      const dupRef = db.state.paymentSubmissions.some(
        (p) =>
          !p.archived &&
          p.status !== 'rejected' &&
          p.transactionRef.trim().toLowerCase() === refNorm
      );
      if (dupRef) {
        res.status(409).json({ error: 'A payment submission with this transaction reference already exists.' });
        return;
      }

      let linkedInvoiceNumber: string | undefined;
      if (parsed.data.invoiceId) {
        const inv = db.state.invoices.find(
          (i) => i.id === parsed.data.invoiceId && i.restaurantId === rest.id && !i.archived
        );
        if (!inv) {
          res.status(404).json({ error: 'Selected invoice not found for your restaurant.' });
          return;
        }
        if (inv.status === 'paid' || inv.status === 'voided') {
          res.status(409).json({ error: `Invoice ${inv.invoiceNumber} is already ${inv.status}.` });
          return;
        }
        const alreadyPending = db.state.paymentSubmissions.some(
          (p) => !p.archived && p.invoiceId === inv.id && p.status === 'pending'
        );
        if (alreadyPending) {
          res.status(409).json({
            error: `A pending payment proof for ${inv.invoiceNumber} is already awaiting verification.`,
          });
          return;
        }
        linkedInvoiceNumber = inv.invoiceNumber;
      }

      let proofUrl: string;
      try {
        const saved = saveValidatedImageUpload({
          scope: 'proofs',
          tenantFolder: rest.id,
          filename: parsed.data.proofImage.filename,
          mimeType: parsed.data.proofImage.mimeType,
          dataBase64: parsed.data.proofImage.dataBase64,
        });
        proofUrl = saved.relativeUrl;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid proof image.' });
        return;
      }

      const submission: PaymentSubmission = {
        id: generateId('pay'),
        restaurantId: rest.id,
        restaurantName: rest.name,
        invoiceId: parsed.data.invoiceId || undefined,
        invoiceNumber: linkedInvoiceNumber,
        submittedByUserId: user.id,
        submittedByName: user.name,
        submittedByRole: user.role,
        methodUsed: parsed.data.methodUsed,
        bankAccountId: parsed.data.bankAccountId || undefined,
        amount: Math.round(parsed.data.amount),
        transactionRef: parsed.data.transactionRef.trim(),
        paymentDate: parsed.data.paymentDate,
        notes: parsed.data.notes || undefined,
        proofImageUrl: proofUrl,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };

      db.state.paymentSubmissions.unshift(submission);
      db.save();

      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: rest.id,
        restaurantName: rest.name,
        action: 'PAYMENT_PROOF_SUBMITTED',
        newValue: `Ref ${submission.transactionRef} · PKR ${submission.amount}${linkedInvoiceNumber ? ` (${linkedInvoiceNumber})` : ''}`,
        ipAddress: getClientIp(req),
        protectedRetention: true,
      });

      res.status(201).json({ submission });
    }
  );

  // ============================================================================
  // 5. BOSS PANEL ROUTES (STRICTLY OWN RESTAURANT ONLY)
  // ============================================================================

  router.get('/boss/workspace', requireAuth(['boss']), async (req: AuthedRequest, res) => {
    const actor = req.user!;
    const restId = actor.restaurantId!;
    const restaurant = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    const todayStr = getPakistanNow().dateStr;
    const requestedMonth =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : todayStr.slice(0, 7);
    const isFullAccess = isFullAccessBoss(actor);
    const bossCacheKey = `workspace:${actor.id}:${requestedMonth}`;
    const cachedBoss = await cacheStore.getJson<Record<string, unknown>>('boss', bossCacheKey);
    if (cachedBoss) {
      cachedBoss.restaurant = sanitizeRestaurantForClient(restaurant);
      cachedBoss.maintenanceInfo = getEffectiveMaintenanceState();
      cachedBoss.consoleThemeConfig =
        restaurant.consoleThemeConfig || db.state.platformSettings.consoleThemeConfig;
      cachedBoss.invoices = isFullAccess
        ? db.state.invoices.filter(
            (i) =>
              i.restaurantId === restId &&
              !i.archived &&
              i.status !== 'voided' &&
              i.visibleToBoss === true
          )
        : [];
      res.json(cachedBoss);
      return;
    }

    const allRestBranches = db.state.branches.filter((b) => b.restaurantId === restId);
    const allowedBranchIds = getBossAllowedBranchIds(actor, allRestBranches);
    const allowedBranchSet = new Set(allowedBranchIds);
    const branches = allRestBranches.filter((b) => allowedBranchSet.has(b.id));

    const invoices = isFullAccess
      ? db.state.invoices.filter(
          (i) =>
            i.restaurantId === restId &&
            !i.archived &&
            i.status !== 'voided' &&
            i.visibleToBoss === true
        )
      : [];
    const orders = db.state.orders.filter(
      (o) => o.restaurantId === restId && !o.archived && allowedBranchSet.has(o.branchId)
    );
    const categories = db.state.categories
      .filter((c) => c.restaurantId === restId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const addonGroups = db.state.addonGroups.filter((g) => g.restaurantId === restId);
    const menuItems = db.state.menuItems.filter((m) => m.restaurantId === restId);
    const posCategories = db.state.posCategories
      .filter((c) => c.restaurantId === restId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const posMenuItems = db.state.posMenuItems.filter((m) => m.restaurantId === restId);
    const discounts = db.state.discounts.filter((d) => d.restaurantId === restId);
    const managers = db.state.users
      .filter(
        (u) =>
          !u.archived &&
          u.restaurantId === restId &&
          u.role === 'manager' &&
          (!u.branchId || allowedBranchSet.has(u.branchId))
      )
      .map(toPublicUser);
    const employees = db.state.users
      .filter(
        (u) =>
          !u.archived &&
          u.restaurantId === restId &&
          (u.role === 'manager' || u.role === 'staff') &&
          u.branchId &&
          allowedBranchSet.has(u.branchId)
      )
      .map(toPublicUser);
    const bossAccounts = isFullAccess
      ? db.state.users
          .filter((u) => !u.archived && u.restaurantId === restId && u.role === 'boss')
          .map(toPublicUser)
      : [];

    const salesMetrics = computeSalesChannelMetrics(orders);
    const todayMetrics = computeSalesChannelMetrics(
      orders.filter((o) => toPakistanDateStr(o.createdAt) === todayStr)
    );

    const branchReports = branches.map((br) => {
      const stats = calculateBranchCommission(orders, br, restaurant);
      const brOrders = orders.filter((o) => o.branchId === br.id && o.status !== 'rejected');
      const brMetrics = computeSalesChannelMetrics(brOrders);
      // Do NOT expose Super Admin platform commission share on the Boss dashboard
      return {
        branchId: br.id,
        branchName: br.name,
        isFirstBranch: br.isFirstBranch,
        taxName: br.taxName || 'GST',
        taxRate: br.taxRate,
        codTaxRate: br.codTaxRate ?? br.taxRate,
        onlineTaxRate: br.onlineTaxRate ?? br.taxRate,
        deliveryCharge: br.deliveryCharge,
        receiptTemplateId:
          br.receiptTemplateId || db.state.platformSettings.receiptSettings.defaultTemplateId,
        countedOrdersCount: stats.countedOrdersCount,
        preDiscountSales: stats.preDiscountSales,
        totalDiscountsGiven: stats.totalDiscountsGiven,
        finalCollectedSales: stats.finalCollectedSales,
        cashSales: brMetrics.cashSales,
        cashInStoreSales: brMetrics.cashInStoreSales,
        cashOnDeliverySales: brMetrics.cashOnDeliverySales,
        onlineSales: brMetrics.digitalSalesTotal,
        cardSales: brMetrics.cardSales,
        qrSales: brMetrics.qrSales,
        bankTransferSales: brMetrics.bankTransferSales,
        dineInSales: brMetrics.dineInSales,
        pickupSales: brMetrics.pickupSales,
        onlineDeliverySales: brMetrics.onlineDeliverySales,
        posSalesTotal: brMetrics.posSalesTotal,
        websiteSalesTotal: brMetrics.websiteSalesTotal,
        posOrdersCount: brMetrics.posOrdersCount,
        websiteOrdersCount: brMetrics.websiteOrdersCount,
        refundedOrdersCount: brMetrics.refundedOrdersCount,
        refundedAmount: brMetrics.refundedAmount,
      };
    });

    const deliveryLocations = db.state.deliveryLocations.filter(
      (l) => l.restaurantId === restId && allowedBranchSet.has(l.branchId)
    );
    const branchMap = new Map(branches.map((b) => [b.id, b.name]));

    const branchShifts = db.state.branchShifts
      .filter((s) => s.restaurantId === restId && allowedBranchSet.has(s.branchId))
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
      .map((s) => ({ ...s, branchName: branchMap.get(s.branchId) || s.branchId }));

    const cashDeposits = db.state.cashDeposits
      .filter((d) => d.restaurantId === restId && allowedBranchSet.has(d.branchId))
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
      .map((d) => ({ ...d, branchName: branchMap.get(d.branchId) || d.branchId }));

    const designations = db.state.designations.filter((d) => d.restaurantId === restId);
    const payrollEntries = computePayrollForMonth({
      restaurantId: restId,
      month: requestedMonth,
      users: db.state.users,
      attendanceRecords: db.state.attendanceRecords,
      existingEntries: db.state.payrollEntries,
      allowedBranchIds,
    });

    const waRaw = isFullAccess
      ? db.state.whatsappConfigs.find((w) => w.restaurantId === restId)
      : undefined;
    const whatsappConfig = waRaw
      ? {
          restaurantId: waRaw.restaurantId,
          status: waRaw.status,
          gatewayProvider: waRaw.gatewayProvider,
          gatewayBaseUrl: waRaw.gatewayBaseUrl,
          gatewayApiKeyLast4: waRaw.gatewayApiKeyLast4,
          hasApiKey: Boolean(waRaw.gatewayApiKeyEncrypted),
          senderPhoneNumber: waRaw.senderPhoneNumber,
          senderDisplayName: waRaw.senderDisplayName,
          qrDataUrl: waRaw.qrDataUrl,
          qrExpiresAt: waRaw.qrExpiresAt,
          connectedAt: waRaw.connectedAt,
          lastMessageAt: waRaw.lastMessageAt,
        }
      : null;
    const whatsappOutbox = isFullAccess
      ? db.state.whatsappOutbox.filter((m) => m.restaurantId === restId).slice(0, 40)
      : [];

    const loyaltyCampaigns = db.state.loyaltyCampaigns.filter((c) => c.restaurantId === restId);
    const loyaltyProgress = isFullAccess
      ? db.state.loyaltyProgress.filter((p) => p.restaurantId === restId)
      : [];
    const customerRewards = isFullAccess
      ? db.state.customerRewards.filter((r) => r.restaurantId === restId).slice(0, 60)
      : [];

    const bossPayload = {
      restaurant: sanitizeRestaurantForClient(restaurant),
      todayStr,
      payrollMonth: requestedMonth,
      bossScope: {
        isFullAccess,
        branchAccessMode: isFullAccess ? 'all' : 'selected',
        allowedBranchIds,
      },
      bossAccounts,
      platformSettings: isFullAccess
        ? {
            companyName: db.state.platformSettings.companyName,
            companyAddress: db.state.platformSettings.companyAddress,
            companyEmail: db.state.platformSettings.companyEmail,
            companyPhone: db.state.platformSettings.companyPhone,
            bankName: db.state.platformSettings.bankName,
            bankAccountTitle: db.state.platformSettings.bankAccountTitle,
            bankAccountIban: db.state.platformSettings.bankAccountIban,
            invoiceTerms: db.state.platformSettings.invoiceTerms,
            centralizedPayments: {
              ...db.state.platformSettings.centralizedPayments,
              bankAccounts: db.state.platformSettings.centralizedPayments.bankAccounts.filter(
                (b) => b.enabled
              ),
            },
          }
        : null,
      receiptSettings: resolveReceiptSettings(restaurant),
      maintenanceInfo: getEffectiveMaintenanceState(),
      consoleThemeConfig:
        restaurant.consoleThemeConfig || db.state.platformSettings.consoleThemeConfig,
      branches,
      deliveryLocations,
      invoices,
      branchReports,
      salesMetrics,
      todayMetrics,
      branchShifts,
      cashDeposits,
      designations,
      employees,
      payrollEntries,
      whatsappConfig,
      whatsappOutbox,
      loyaltyCampaigns,
      loyaltyProgress,
      customerRewards,
      recentOrders: stripOrdersTransactionUuid(orders.slice(0, 15)).map((o) => ({
        ...o,
        branchName: branchMap.get(o.branchId) || o.branchId,
      })),
      charts: {
        orderStatusSplit: [
          { label: 'Active', value: orders.filter((o) => !['delivered', 'completed', 'rejected'].includes(o.status)).length },
          { label: 'Completed', value: orders.filter((o) => o.status === 'delivered' || o.status === 'completed').length },
          { label: 'Rejected', value: orders.filter((o) => o.status === 'rejected').length },
        ],
        paymentSplit: [
          { label: 'Cash (Total)', value: salesMetrics.cashSales },
          { label: 'Online / Digital', value: salesMetrics.digitalSalesTotal },
        ],
        channelSplit: [
          { label: 'In-Store Cash', value: salesMetrics.cashInStoreSales },
          { label: 'Cash on Delivery', value: salesMetrics.cashOnDeliverySales },
          { label: 'Card', value: salesMetrics.cardSales },
          { label: 'QR Code', value: salesMetrics.qrSales },
          { label: 'Bank Transfer', value: salesMetrics.bankTransferSales },
        ],
        sourceSplit: [
          { label: 'POS In-Store', value: salesMetrics.posSalesTotal },
          { label: 'Website Online', value: salesMetrics.websiteSalesTotal },
        ],
        orderTypeSplit: [
          { label: 'Online Delivery', value: salesMetrics.onlineDeliverySales },
          { label: 'Pickup / Takeaway', value: salesMetrics.pickupSales },
          { label: 'Dine-In', value: salesMetrics.dineInSales },
        ],
      },
      categories,
      addonGroups,
      menuItems,
      posCategories,
      posMenuItems,
      discounts,
      managers,
    };
    await cacheStore.setJson('boss', bossCacheKey, bossPayload, 15);
    res.json(bossPayload);
  });

  // Boss: Multi-Boss Sub-Account Management (Strictly Primary / Full-Access Boss Only)
  router.get('/boss/boss-accounts', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (!isFullAccessBoss(actor)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage Boss accounts.' });
      return;
    }
    const restId = actor.restaurantId!;
    const bossAccounts = db.state.users
      .filter((u) => !u.archived && u.restaurantId === restId && u.role === 'boss')
      .map(toPublicUser);
    res.json({ bossAccounts });
  });

  router.post('/boss/boss-accounts', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (!isFullAccessBoss(actor)) {
      res.status(403).json({ error: 'Only a full-access Boss account can create Boss accounts.' });
      return;
    }
    const restId = actor.restaurantId!;
    const schema = z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email(),
      username: z.string().trim().min(3).max(40),
      password: z.string().min(8).max(100).optional(),
      branchAccessMode: z.enum(['all', 'selected']).default('selected'),
      allowedBranchIds: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Boss account details.' });
      return;
    }
    if (
      db.state.users.some(
        (u) =>
          !u.archived &&
          (u.username.toLowerCase() === parsed.data.username.toLowerCase() ||
            u.email.toLowerCase() === parsed.data.email.toLowerCase())
      )
    ) {
      res.status(409).json({ error: 'Username or email is already in use.' });
      return;
    }
    const restBranchIds = new Set(
      db.state.branches.filter((b) => b.restaurantId === restId).map((b) => b.id)
    );
    const cleanedBranchIds = Array.from(
      new Set(parsed.data.allowedBranchIds.filter((id) => restBranchIds.has(id)))
    );
    if (parsed.data.branchAccessMode === 'selected' && cleanedBranchIds.length === 0) {
      res.status(400).json({ error: 'Select at least one branch for a branch-restricted Boss account.' });
      return;
    }

    const tempPassword = parsed.data.password || generateOneTimePassword(10);
    const newBoss: User = {
      id: generateId('usr_boss'),
      userCode: nextUserCode(),
      name: parsed.data.name,
      email: parsed.data.email,
      username: parsed.data.username,
      role: 'boss',
      restaurantId: restId,
      isPrimaryBoss: false,
      branchAccessMode: parsed.data.branchAccessMode,
      allowedBranchIds: parsed.data.branchAccessMode === 'selected' ? cleanedBranchIds : [],
      createdByUserId: actor.id,
      passwordHash: hashPassword(tempPassword),
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: new Date().toISOString(),
    };
    db.state.users.push(newBoss);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: actor.id,
      userName: actor.name,
      userCode: actor.userCode,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'BOSS_ACCOUNT_CREATED',
      newValue: `${newBoss.username} (${newBoss.branchAccessMode === 'all' ? 'All Branches' : `${cleanedBranchIds.length} branch(es)`})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });

    res.status(201).json({
      bossAccount: toPublicUser(newBoss),
      temporaryPassword: tempPassword,
    });
  });

  router.patch('/boss/boss-accounts/:userId', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (!isFullAccessBoss(actor)) {
      res.status(403).json({ error: 'Only a full-access Boss account can update Boss accounts.' });
      return;
    }
    const restId = actor.restaurantId!;
    const target = db.state.users.find(
      (u) => !u.archived && u.id === req.params.userId && u.restaurantId === restId && u.role === 'boss'
    );
    if (!target) {
      res.status(404).json({ error: 'Boss account not found in your restaurant.' });
      return;
    }
    if ((target.isPrimaryBoss || target.id === actor.id) && (req.body?.disabled === true || req.body?.branchAccessMode === 'selected')) {
      res.status(403).json({ error: 'Primary or current active Boss account cannot be disabled or restricted.' });
      return;
    }
    const schema = z.object({
      name: z.string().trim().min(2).max(80).optional(),
      email: z.string().trim().email().optional(),
      disabled: z.boolean().optional(),
      branchAccessMode: z.enum(['all', 'selected']).optional(),
      allowedBranchIds: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Boss account update.' });
      return;
    }
    if (parsed.data.email) {
      const dup = db.state.users.some(
        (u) => !u.archived && u.id !== target.id && u.email.toLowerCase() === parsed.data.email!.toLowerCase()
      );
      if (dup) {
        res.status(409).json({ error: 'Email already used by another account.' });
        return;
      }
      target.email = parsed.data.email;
    }
    if (parsed.data.name) target.name = parsed.data.name;
    if (typeof parsed.data.disabled === 'boolean' && parsed.data.disabled !== target.disabled) {
      target.disabled = parsed.data.disabled;
      target.tokenVersion += 1;
    }
    if (parsed.data.branchAccessMode !== undefined || parsed.data.allowedBranchIds !== undefined) {
      const mode = parsed.data.branchAccessMode || target.branchAccessMode || 'all';
      const restBranchIds = new Set(
        db.state.branches.filter((b) => b.restaurantId === restId).map((b) => b.id)
      );
      const cleaned = Array.from(
        new Set((parsed.data.allowedBranchIds ?? target.allowedBranchIds ?? []).filter((id) => restBranchIds.has(id)))
      );
      if (mode === 'selected' && cleaned.length === 0) {
        res.status(400).json({ error: 'Select at least one branch for a branch-restricted Boss account.' });
        return;
      }
      target.branchAccessMode = mode;
      target.allowedBranchIds = mode === 'selected' ? cleaned : [];
      target.tokenVersion += 1;
    }
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: actor.id,
      userName: actor.name,
      userCode: actor.userCode,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'BOSS_ACCOUNT_UPDATED',
      newValue: `${target.username} (${target.branchAccessMode || 'all'}, disabled=${target.disabled})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ bossAccount: toPublicUser(target) });
  });

  router.post('/boss/boss-accounts/:userId/reset-password', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (!isFullAccessBoss(actor)) {
      res.status(403).json({ error: 'Only a full-access Boss account can reset Boss passwords.' });
      return;
    }
    const restId = actor.restaurantId!;
    const target = db.state.users.find(
      (u) => !u.archived && u.id === req.params.userId && u.restaurantId === restId && u.role === 'boss'
    );
    if (!target) {
      res.status(404).json({ error: 'Boss account not found in your restaurant.' });
      return;
    }
    if (target.isPrimaryBoss && target.id !== actor.id) {
      res.status(403).json({ error: 'Cannot reset Primary Boss password from another account.' });
      return;
    }
    const tempPassword = generateOneTimePassword(10);
    target.passwordHash = hashPassword(tempPassword);
    target.mustChangePassword = true;
    target.tokenVersion += 1;
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: actor.id,
      userName: actor.name,
      userCode: actor.userCode,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'BOSS_PASSWORD_RESET',
      newValue: `Reset password for Boss ${target.username}`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ bossAccount: toPublicUser(target), temporaryPassword: tempPassword });
  });

  router.delete('/boss/boss-accounts/:userId', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    if (!isFullAccessBoss(actor)) {
      res.status(403).json({ error: 'Only a full-access Boss account can delete Boss accounts.' });
      return;
    }
    const restId = actor.restaurantId!;
    const idx = db.state.users.findIndex(
      (u) => !u.archived && u.id === req.params.userId && u.restaurantId === restId && u.role === 'boss'
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Boss account not found in your restaurant.' });
      return;
    }
    const target = db.state.users[idx];
    if (target.isPrimaryBoss || target.id === actor.id) {
      res.status(403).json({ error: 'Primary or active Boss account cannot be deleted.' });
      return;
    }
    db.state.users.splice(idx, 1);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: actor.id,
      userName: actor.name,
      userCode: actor.userCode,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'BOSS_ACCOUNT_DELETED',
      oldValue: `${target.username} (${target.email})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true });
  });

  // Boss: Per-Branch Operating Hours & Independent Opening Cash Control
  router.patch('/boss/branches/:branchId/controls', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const restId = actor.restaurantId!;
    const rest = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    const branch = db.state.branches.find(
      (b) => b.id === req.params.branchId && b.restaurantId === restId
    );
    if (!branch || !rest) {
      res.status(404).json({ error: 'Branch not found in your restaurant.' });
      return;
    }
    if (!hasBossBranchAccess(actor, branch.id)) {
      res.status(403).json({ error: 'Access denied: you are not assigned to this branch.' });
      return;
    }
    const schema = z.object({
      openingHours: z
        .object({
          openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM 24-hour format.'),
          closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM 24-hour format.'),
        })
        .optional(),
      requireOpeningCash: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid branch control settings.' });
      return;
    }
    const changes: string[] = [];
    if (parsed.data.openingHours) {
      branch.openingHours = {
        ...branch.openingHours,
        openTime: parsed.data.openingHours.openTime,
        closeTime: parsed.data.openingHours.closeTime,
      };
      changes.push(`Hours ${branch.openingHours.openTime}–${branch.openingHours.closeTime}`);
    }
    if (typeof parsed.data.requireOpeningCash === 'boolean') {
      branch.requireOpeningCash = parsed.data.requireOpeningCash;
      changes.push(`RequireOpeningCash=${branch.requireOpeningCash}`);
    }
    db.save();

    if (changes.length > 0) {
      db.appendLog({
        userId: actor.id,
        userName: actor.name,
        userCode: actor.userCode,
        role: 'boss',
        restaurantId: restId,
        restaurantName: rest.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'BRANCH_CONTROLS_UPDATED',
        newValue: changes.join(' · '),
        ipAddress: getClientIp(req),
      });
    }

    io.to(`branch:${branch.id}`).emit('branch:updated', {
      branchId: branch.id,
      openingHours: branch.openingHours,
      requireOpeningCash: branch.requireOpeningCash !== false,
    });
    emitRestaurantStatus(rest);
    res.json({ branch });
  });

  // Boss: Cash Deposit Verification & Discrepancy Reconciliation
  router.patch('/boss/cash-deposits/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const entry = db.state.cashDeposits.find(
      (d) => d.id === req.params.id && d.restaurantId === restId
    );
    if (!entry) {
      res.status(404).json({ error: 'Cash deposit record not found.' });
      return;
    }
    if (!hasBossBranchAccess(req.user!, entry.branchId)) {
      res.status(403).json({ error: 'Access denied: this deposit belongs to an unassigned branch.' });
      return;
    }
    const schema = z.object({
      bossVerifiedStatus: z.enum(['pending', 'matched', 'discrepancy']),
      bossNote: z.string().trim().max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid deposit verification status.' });
      return;
    }
    entry.bossVerifiedStatus = parsed.data.bossVerifiedStatus;
    entry.bossNote = parsed.data.bossNote || undefined;
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      branchId: entry.branchId,
      action: 'CASH_DEPOSIT_REVIEWED',
      newValue: `${entry.businessDate} PKR ${entry.depositedAmount} -> ${entry.bossVerifiedStatus}`,
      ipAddress: getClientIp(req),
    });

    io.to(`restaurant:${restId}`).emit('deposit:updated', entry);
    io.to(`branch:${entry.branchId}`).emit('deposit:updated', entry);
    res.json({ deposit: entry });
  });

  // Boss: Employee Designations, Base Salaries, Payroll Overrides & Finalization
  router.post('/boss/designations', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage company designations.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      name: z.string().trim().min(2).max(60),
      defaultMonthlySalary: z.number().min(0).max(5_000_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid designation.' });
      return;
    }
    const designation: EmployeeDesignation = {
      id: generateId('desig'),
      restaurantId: restId,
      name: parsed.data.name,
      defaultMonthlySalary: Math.round(parsed.data.defaultMonthlySalary),
      createdAt: new Date().toISOString(),
    };
    db.state.designations.push(designation);
    db.save();
    res.status(201).json({ designation });
  });

  router.delete('/boss/designations/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage company designations.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const idx = db.state.designations.findIndex(
      (d) => d.id === req.params.id && d.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Designation not found.' });
      return;
    }
    db.state.designations.splice(idx, 1);
    db.save();
    res.json({ ok: true });
  });

  router.patch('/boss/employees/:userId/salary', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const target = db.state.users.find(
      (u) =>
        !u.archived &&
        u.id === req.params.userId &&
        u.restaurantId === restId &&
        (u.role === 'manager' || u.role === 'staff')
    );
    if (!target) {
      res.status(404).json({ error: 'Employee not found in your restaurant.' });
      return;
    }
    if (!hasBossBranchAccess(req.user!, target.branchId)) {
      res.status(403).json({ error: 'Access denied: this employee belongs to an unassigned branch.' });
      return;
    }
    const schema = z.object({
      designationId: z.string().optional(),
      designationName: z.string().trim().max(60).optional(),
      monthlyBaseSalary: z.number().min(0).max(5_000_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid salary input.' });
      return;
    }
    const oldSalary = target.monthlyBaseSalary ?? 0;
    if (parsed.data.designationId) {
      const des = db.state.designations.find(
        (d) => d.id === parsed.data.designationId && d.restaurantId === restId
      );
      if (des) {
        target.designationId = des.id;
        target.designationName = des.name;
      }
    } else if (parsed.data.designationName) {
      target.designationName = parsed.data.designationName;
    }
    target.monthlyBaseSalary = Math.round(parsed.data.monthlyBaseSalary);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      branchId: target.branchId,
      action: 'EMPLOYEE_SALARY_UPDATED',
      oldValue: `${target.name}: PKR ${oldSalary}`,
      newValue: `${target.name} (${target.designationName || target.role}): PKR ${target.monthlyBaseSalary}`,
      ipAddress: getClientIp(req),
    });
    res.json({ employee: toPublicUser(target) });
  });

  router.get('/boss/payroll', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const todayStr = getPakistanNow().dateStr;
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : todayStr.slice(0, 7);
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    if (branchId && branchId !== 'all' && !hasBossBranchAccess(req.user!, branchId)) {
      res.status(403).json({ error: 'Access denied: you are not assigned to this branch.' });
      return;
    }
    const restBranches = db.state.branches.filter((b) => b.restaurantId === restId);
    const allowedBranchIds = getBossAllowedBranchIds(req.user!, restBranches);
    const payrollEntries = computePayrollForMonth({
      restaurantId: restId,
      month,
      users: db.state.users,
      attendanceRecords: db.state.attendanceRecords,
      existingEntries: db.state.payrollEntries,
      branchFilter: branchId,
      allowedBranchIds,
    });
    res.json({ month, payrollEntries });
  });

  router.patch('/boss/payroll/adjust', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const schema = z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      employeeId: z.string().min(1),
      waivedDeduction: z.number().min(0).max(5_000_000).optional(),
      bonusAmount: z.number().min(0).max(5_000_000).optional(),
      manualOverrideAmount: z.number().min(0).max(5_000_000).nullable().optional(),
      reason: z.string().trim().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payroll adjustment.' });
      return;
    }

    const emp = db.state.users.find(
      (u) => !u.archived && u.id === parsed.data.employeeId && u.restaurantId === restId
    );
    if (!emp) {
      res.status(404).json({ error: 'Employee not found in your restaurant.' });
      return;
    }
    if (!hasBossBranchAccess(user, emp.branchId)) {
      res.status(403).json({ error: 'Access denied: this employee belongs to an unassigned branch.' });
      return;
    }

    const existingIdx = db.state.payrollEntries.findIndex(
      (p) =>
        p.restaurantId === restId &&
        p.month === parsed.data.month &&
        p.employeeId === emp.id
    );
    if (existingIdx !== -1 && db.state.payrollEntries[existingIdx].finalized) {
      res.status(409).json({ error: 'Payroll for this employee and month has already been finalized.' });
      return;
    }

    const computed = computePayrollForMonth({
      restaurantId: restId,
      month: parsed.data.month,
      users: db.state.users,
      attendanceRecords: db.state.attendanceRecords,
      existingEntries: db.state.payrollEntries,
    }).find((p) => p.employeeId === emp.id)!;

    if (parsed.data.waivedDeduction !== undefined) {
      computed.waivedDeduction = Math.min(
        computed.calculatedDeduction,
        Math.round(parsed.data.waivedDeduction)
      );
    }
    if (parsed.data.bonusAmount !== undefined) {
      computed.bonusAmount = Math.round(parsed.data.bonusAmount);
    }
    if (parsed.data.manualOverrideAmount !== undefined) {
      computed.manualOverrideAmount =
        parsed.data.manualOverrideAmount === null
          ? undefined
          : Math.round(parsed.data.manualOverrideAmount);
    }

    const autoNet = Math.max(
      0,
      computed.monthlyBaseSalary -
        Math.max(0, computed.calculatedDeduction - computed.waivedDeduction) +
        computed.bonusAmount
    );
    computed.netPayable =
      computed.manualOverrideAmount !== undefined ? computed.manualOverrideAmount : autoNet;
    computed.adjustments.unshift({
      at: new Date().toISOString(),
      byUserId: user.id,
      byUserName: user.name,
      action: 'PAYROLL_ADJUSTED',
      detail: `${parsed.data.reason ? parsed.data.reason + ' · ' : ''}Waived PKR ${computed.waivedDeduction}, Bonus PKR ${computed.bonusAmount}, Net PKR ${computed.netPayable}`,
    });

    if (existingIdx === -1) db.state.payrollEntries.push(computed);
    else db.state.payrollEntries[existingIdx] = computed;
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      branchId: emp.branchId,
      action: 'PAYROLL_OVERRIDE_APPLIED',
      newValue: `${emp.name} (${parsed.data.month}): Net PKR ${computed.netPayable}`,
      ipAddress: getClientIp(req),
    });
    res.json({ payrollEntry: computed });
  });

  router.post('/boss/payroll/finalize', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const schema = z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      employeeId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid YYYY-MM payroll month is required.' });
      return;
    }
    const { month, employeeId } = parsed.data;
    if (employeeId) {
      const targetEmp = db.state.users.find(
        (u) => !u.archived && u.id === employeeId && u.restaurantId === restId
      );
      if (targetEmp && !hasBossBranchAccess(user, targetEmp.branchId)) {
        res.status(403).json({ error: 'Access denied: this employee belongs to an unassigned branch.' });
        return;
      }
    }
    const restBranches = db.state.branches.filter((b) => b.restaurantId === restId);
    const allowedBranchIds = getBossAllowedBranchIds(user, restBranches);
    const computedList = computePayrollForMonth({
      restaurantId: restId,
      month,
      users: db.state.users,
      attendanceRecords: db.state.attendanceRecords,
      existingEntries: db.state.payrollEntries,
      allowedBranchIds,
    }).filter((p) => !employeeId || p.employeeId === employeeId);

    const nowIso = new Date().toISOString();
    const finalized: typeof computedList = [];
    for (const entry of computedList) {
      entry.finalized = true;
      entry.finalizedAt = nowIso;
      entry.finalizedByName = user.name;
      const idx = db.state.payrollEntries.findIndex(
        (p) => p.restaurantId === restId && p.month === month && p.employeeId === entry.employeeId
      );
      if (idx === -1) db.state.payrollEntries.push(entry);
      else db.state.payrollEntries[idx] = entry;
      finalized.push(entry);

      // Lock attendance records for finalized employee + month
      db.state.attendanceRecords.forEach((att) => {
        if (
          att.restaurantId === restId &&
          att.employeeId === entry.employeeId &&
          att.businessDate.startsWith(month)
        ) {
          att.finalized = true;
        }
      });
    }
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'PAYROLL_FINALIZED',
      newValue: `Month ${month} · ${finalized.length} employee record(s) locked`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true, finalized });
  });

  // Boss: Official Restaurant WhatsApp Sender QR Pairing & Gateway Config (Strict Full-Access Boss Only)
  router.post('/boss/whatsapp/config', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage WhatsApp settings.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      gatewayProvider: z.enum(['openwa_compatible', 'cloud_relay']).default('openwa_compatible'),
      gatewayBaseUrl: z.string().trim().max(240).optional().or(z.literal('')),
      gatewayApiKey: z.string().trim().max(240).optional().or(z.literal('')),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid WhatsApp gateway configuration.' });
      return;
    }
    if (parsed.data.gatewayBaseUrl) {
      const check = validateOpenWaGatewayUrl(parsed.data.gatewayBaseUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }
    let cfg = db.state.whatsappConfigs.find((w) => w.restaurantId === restId);
    if (!cfg) {
      cfg = { restaurantId: restId, status: 'disconnected', gatewayProvider: 'openwa_compatible' };
      db.state.whatsappConfigs.push(cfg);
    }
    cfg.gatewayProvider = parsed.data.gatewayProvider;
    cfg.gatewayBaseUrl = parsed.data.gatewayBaseUrl?.trim() || undefined;
    if (parsed.data.gatewayApiKey && parsed.data.gatewayApiKey.trim()) {
      const enc = encryptSecret(parsed.data.gatewayApiKey.trim());
      cfg.gatewayApiKeyEncrypted = enc.encrypted;
      cfg.gatewayApiKeyLast4 = enc.last4;
    }
    db.save();
    res.json({
      whatsappConfig: {
        ...cfg,
        gatewayApiKeyEncrypted: undefined,
        hasApiKey: Boolean(cfg.gatewayApiKeyEncrypted),
      },
    });
  });

  router.post('/boss/whatsapp/pair/start', requireAuth(['boss']), async (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage WhatsApp settings.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const rest = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    let cfg = db.state.whatsappConfigs.find((w) => w.restaurantId === restId);
    if (!cfg) {
      cfg = { restaurantId: restId, status: 'disconnected', gatewayProvider: 'openwa_compatible' };
      db.state.whatsappConfigs.push(cfg);
    }
    const token = generateId('wa_pair');
    const { qrPayload, qrDataUrl } = await createWhatsAppPairingQr({
      restaurant: rest,
      pairingToken: token,
    });
    cfg.status = 'qr_pending';
    cfg.pairingSessionToken = token;
    cfg.qrPayload = qrPayload;
    cfg.qrDataUrl = qrDataUrl;
    cfg.qrExpiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
    db.save();

    res.json({
      whatsappConfig: {
        ...cfg,
        gatewayApiKeyEncrypted: undefined,
        hasApiKey: Boolean(cfg.gatewayApiKeyEncrypted),
      },
    });
  });

  router.post('/boss/whatsapp/pair/complete', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage WhatsApp settings.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      senderPhoneNumber: z.string().trim().min(7).max(25),
      senderDisplayName: z.string().trim().min(2).max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter the official sender WhatsApp phone number.' });
      return;
    }
    let cfg = db.state.whatsappConfigs.find((w) => w.restaurantId === restId);
    if (!cfg) {
      cfg = { restaurantId: restId, status: 'disconnected', gatewayProvider: 'openwa_compatible' };
      db.state.whatsappConfigs.push(cfg);
    }
    cfg.status = 'connected';
    cfg.senderPhoneNumber = parsed.data.senderPhoneNumber;
    cfg.senderDisplayName = parsed.data.senderDisplayName || 'Official Business WhatsApp';
    cfg.connectedAt = new Date().toISOString();
    cfg.qrDataUrl = undefined;
    cfg.qrPayload = undefined;
    cfg.pairingSessionToken = undefined;
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'WHATSAPP_SENDER_PAIRED',
      newValue: `${cfg.senderDisplayName} (${cfg.senderPhoneNumber})`,
      ipAddress: getClientIp(req),
    });

    res.json({
      whatsappConfig: {
        ...cfg,
        gatewayApiKeyEncrypted: undefined,
        hasApiKey: Boolean(cfg.gatewayApiKeyEncrypted),
      },
    });
  });

  router.post('/boss/whatsapp/disconnect', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage WhatsApp settings.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const cfg = db.state.whatsappConfigs.find((w) => w.restaurantId === restId);
    if (cfg) {
      cfg.status = 'disconnected';
      cfg.qrDataUrl = undefined;
      cfg.qrPayload = undefined;
      cfg.pairingSessionToken = undefined;
      db.save();
    }
    res.json({ ok: true });
  });

  // Boss: Loyalty Campaigns CRUD
  router.post('/boss/loyalty/campaigns', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage loyalty campaigns.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      title: z.string().trim().min(2).max(100),
      description: z.string().trim().max(260).default(''),
      qualifyingItemIds: z.array(z.string()).default([]),
      requiredOrderCount: z.number().int().min(1).max(100),
      rewardType: z.enum(['free_item', 'fixed_discount']),
      rewardItemId: z.string().optional(),
      rewardValue: z.number().min(0).max(100000).default(0),
      active: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid loyalty campaign.' });
      return;
    }
    let rewardItemName: string | undefined;
    if (parsed.data.rewardType === 'free_item') {
      const mItem = db.state.menuItems.find(
        (m) => m.id === parsed.data.rewardItemId && m.restaurantId === restId
      );
      if (!mItem) {
        res.status(400).json({ error: 'Select a valid free menu item for the reward.' });
        return;
      }
      rewardItemName = mItem.name;
    }
    const camp: LoyaltyCampaign = {
      id: generateId('loy'),
      restaurantId: restId,
      title: parsed.data.title,
      description: parsed.data.description,
      qualifyingItemIds: parsed.data.qualifyingItemIds,
      requiredOrderCount: parsed.data.requiredOrderCount,
      rewardType: parsed.data.rewardType,
      rewardItemId: parsed.data.rewardItemId,
      rewardItemName,
      rewardValue: Math.round(parsed.data.rewardValue),
      active: parsed.data.active,
      createdAt: new Date().toISOString(),
    };
    db.state.loyaltyCampaigns.unshift(camp);
    db.save();

    io.to(`restaurant:${restId}`).emit('loyalty:updated', { restaurantId: restId });
    res.status(201).json({ campaign: camp });
  });

  router.patch('/boss/loyalty/campaigns/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage loyalty campaigns.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const camp = db.state.loyaltyCampaigns.find(
      (c) => c.id === req.params.id && c.restaurantId === restId
    );
    if (!camp) {
      res.status(404).json({ error: 'Loyalty campaign not found.' });
      return;
    }
    if (typeof req.body?.active === 'boolean') camp.active = req.body.active;
    db.save();
    io.to(`restaurant:${restId}`).emit('loyalty:updated', { restaurantId: restId });
    res.json({ campaign: camp });
  });

  router.delete('/boss/loyalty/campaigns/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can manage loyalty campaigns.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const idx = db.state.loyaltyCampaigns.findIndex(
      (c) => c.id === req.params.id && c.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Loyalty campaign not found.' });
      return;
    }
    db.state.loyaltyCampaigns.splice(idx, 1);
    db.save();
    io.to(`restaurant:${restId}`).emit('loyalty:updated', { restaurantId: restId });
    res.json({ ok: true });
  });

  router.get('/boss/customers', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const restBranches = db.state.branches.filter((b) => b.restaurantId === restId);
    const allowedSet = new Set(getBossAllowedBranchIds(req.user!, restBranches));
    const custMap = new Map<
      string,
      { mobile: string; fullName: string; email?: string; ordersCount: number; totalSpent: number; lastOrderAt: string; redacted: boolean }
    >();
    for (const o of db.state.orders) {
      if (o.restaurantId !== restId || o.archived || !allowedSet.has(o.branchId)) continue;
      const key = o.customer.mobile;
      const cur = custMap.get(key) || {
        mobile: o.customer.mobile,
        fullName: o.customer.fullName,
        email: o.customer.email,
        ordersCount: 0,
        totalSpent: 0,
        lastOrderAt: o.createdAt,
        redacted: o.customer.mobile.startsWith('REDACTED-'),
      };
      cur.ordersCount += 1;
      if (o.status !== 'rejected') cur.totalSpent += o.finalTotal;
      if (o.createdAt > cur.lastOrderAt) cur.lastOrderAt = o.createdAt;
      custMap.set(key, cur);
    }
    res.json({ customers: Array.from(custMap.values()) });
  });

  router.delete('/boss/customers/:mobile', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'customer:delete') || !isFullAccessBoss(user)) {
      res.status(403).json({ error: 'Only a full-access Boss account can delete customer records.' });
      return;
    }
    const touched = redactCustomerOrders(user.restaurantId!, decodeURIComponent(req.params.mobile));
    if (touched === 0) {
      res.status(404).json({ error: 'Customer record not found in your restaurant.' });
      return;
    }
    db.save();
    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: user.restaurantId,
      restaurantName: rest?.name,
      action: 'CUSTOMER_RECORD_DELETED',
      newValue: `Customer PII removed across ${touched} order(s); historical financials retained`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.json({ ok: true, redactedOrders: touched });
  });

  router.get('/boss/orders/search', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const restBranches = db.state.branches.filter((b) => b.restaurantId === restId);
    const allowedSet = new Set(getBossAllowedBranchIds(req.user!, restBranches));
    const q = String(req.query.q || '');
    const matches = db.state.orders.filter(
      (o) =>
        !o.archived &&
        o.restaurantId === restId &&
        allowedSet.has(o.branchId) &&
        (!q.trim() || matchesOrderNumber(o.orderNumber, q))
    );
    res.json({ orders: stripOrdersTransactionUuid(matches.slice(0, 30)) });
  });

  // Strict RBAC enforcement: Boss & Manager CANNOT delete orders or historical sales (Requirement 9)
  const forbidOrderSalesDelete = (resourceLabel: string) => (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rest = user.restaurantId
      ? db.state.restaurants.find((r) => r.id === user.restaurantId)
      : undefined;
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: user.role,
      restaurantId: user.restaurantId,
      restaurantName: rest?.name,
      branchId: user.branchId,
      action: 'UNAUTHORIZED_DELETE_ATTEMPT',
      newValue: `Blocked ${user.role} attempt to delete ${resourceLabel} (${req.params.id || ''})`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });
    res.status(403).json({
      error: `Forbidden: ${user.role} accounts cannot delete ${resourceLabel}. Historical order and sales data is protected.`,
    });
  };

  router.delete('/boss/orders/:id', requireAuth(['boss']), forbidOrderSalesDelete('orders'));
  router.delete('/boss/sales/:id', requireAuth(['boss']), forbidOrderSalesDelete('sales records'));
  router.delete('/manager/orders/:id', requireAuth(['manager', 'staff']), forbidOrderSalesDelete('orders'));
  router.delete('/manager/sales/:id', requireAuth(['manager', 'staff']), forbidOrderSalesDelete('sales records'));

  router.post('/boss/categories', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      name: z.string().trim().min(2).max(60),
      description: z.string().max(200).default(''),
      bannerArt: z.enum(['bbq', 'karahi', 'biryani', 'burgers', 'sides', 'drinks']).default('bbq'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category.' });
      return;
    }
    const existing = db.state.categories.filter((c) => c.restaurantId === restId);
    const cat = {
      id: generateId('cat'),
      restaurantId: restId,
      name: parsed.data.name,
      description: parsed.data.description,
      bannerArt: parsed.data.bannerArt,
      sortOrder: existing.length + 1,
    };
    db.state.categories.push(cat);
    db.save();
    res.status(201).json({ category: cat });
  });

  router.delete('/boss/categories/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const idx = db.state.categories.findIndex(
      (c) => c.id === req.params.id && c.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Category not found in your restaurant.' });
      return;
    }
    const [cat] = db.state.categories.splice(idx, 1);
    // Clean up menu items belonging solely to this category
    const orphanItems = db.state.menuItems.filter(
      (m) => m.restaurantId === restId && m.categoryId === cat.id
    );
    orphanItems.forEach((m) => deleteUploadedFileByUrl(m.imageUrl));
    const orphanIds = new Set(orphanItems.map((m) => m.id));
    db.state.menuItems = db.state.menuItems.filter((m) => !orphanIds.has(m.id));
    db.state.branchMenuOverrides = db.state.branchMenuOverrides.filter(
      (o) => !orphanIds.has(o.itemId)
    );
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'MENU_CATEGORY_DELETED',
      oldValue: `${cat.name} (${orphanItems.length} item(s))`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, removedItemsCount: orphanItems.length });
  });

  // --- Deals Management Helpers & API (Master Menu + POS Menu) ---
  function isDealActiveOnDate(deal: Deal, dateStr = getPakistanNow().dateStr): boolean {
    if (!deal.active) return false;
    if (deal.startDate && dateStr < deal.startDate.slice(0, 10)) return false;
    if (deal.endDate && dateStr > deal.endDate.slice(0, 10)) return false;
    return true;
  }

  function buildDealDescription(deal: Pick<Deal, 'description' | 'items'>): string {
    const clean = (deal.description || '').trim();
    if (clean) return clean;
    if (deal.items.length === 0) return 'Special bundle deal';
    return deal.items.map((it) => `${it.quantity}× ${it.name}`).join(', ');
  }

  function ensureMasterDealsCategory(restId: string): string {
    const existing = db.state.categories.find(
      (c) => c.restaurantId === restId && c.name.trim().toLowerCase() === 'deals'
    );
    if (existing) return existing.id;
    const count = db.state.categories.filter((c) => c.restaurantId === restId).length;
    const created = {
      id: generateId('cat'),
      restaurantId: restId,
      name: 'Deals',
      description: 'Special combo meals and limited-time value deals.',
      bannerArt: 'bbq' as const,
      sortOrder: count + 1,
    };
    db.state.categories.push(created);
    return created.id;
  }

  function ensurePosDealsCategory(restId: string): string {
    const existing = db.state.posCategories.find(
      (c) => c.restaurantId === restId && c.name.trim().toLowerCase() === 'deals'
    );
    if (existing) {
      if (!existing.active) existing.active = true;
      return existing.id;
    }
    const count = db.state.posCategories.filter((c) => c.restaurantId === restId).length;
    const created: PosCategory = {
      id: generateId('poscat'),
      restaurantId: restId,
      name: 'Deals',
      description: 'In-store combo deals and value bundles.',
      sortOrder: count + 1,
      active: true,
      createdAt: new Date().toISOString(),
    };
    db.state.posCategories.push(created);
    return created.id;
  }

  function removeDealMasterItem(deal: Deal, restId: string): void {
    const targetIds = new Set<string>();
    if (deal.masterItemId) targetIds.add(deal.masterItemId);
    for (const m of db.state.menuItems) {
      if (m.restaurantId === restId && m.dealId === deal.id) targetIds.add(m.id);
    }
    if (targetIds.size > 0) {
      db.state.menuItems = db.state.menuItems.filter((m) => !targetIds.has(m.id));
      db.state.branchMenuOverrides = db.state.branchMenuOverrides.filter(
        (o) => !targetIds.has(o.itemId)
      );
    }
    deal.masterItemId = undefined;
  }

  function removeDealPosItem(deal: Deal, restId: string): void {
    const targetIds = new Set<string>();
    if (deal.posItemId) targetIds.add(deal.posItemId);
    for (const m of db.state.posMenuItems) {
      if (m.restaurantId === restId && m.dealId === deal.id) targetIds.add(m.id);
    }
    if (targetIds.size > 0) {
      db.state.posMenuItems = db.state.posMenuItems.filter((m) => !targetIds.has(m.id));
    }
    deal.posItemId = undefined;
  }

  function safeDeleteDealImageIfUnused(imageUrl: string | undefined, excludeDealId?: string): void {
    if (!imageUrl) return;
    const usedByDeal = db.state.deals.some(
      (d) => d.id !== excludeDealId && d.imageUrl === imageUrl
    );
    const usedByItem = db.state.menuItems.some((m) => m.imageUrl === imageUrl);
    if (!usedByDeal && !usedByItem) {
      deleteUploadedFileByUrl(imageUrl);
    }
  }

  function syncDealLinkedItems(deal: Deal, restId: string): void {
    const target: DealTarget = deal.target || 'both';
    const shouldSyncMaster = target === 'master' || target === 'both';
    const shouldSyncPos = target === 'pos' || target === 'both';
    const desc = buildDealDescription(deal);
    const nowIso = new Date().toISOString();
    const roundedPrice = Math.round(deal.price);
    const isActive = isDealActiveOnDate(deal);

    if (shouldSyncMaster) {
      const validCat = deal.categoryId
        ? db.state.categories.find((c) => c.id === deal.categoryId && c.restaurantId === restId)
        : undefined;
      const catId = validCat ? validCat.id : ensureMasterDealsCategory(restId);
      deal.categoryId = catId;

      let masterItem: MenuItem | undefined = deal.masterItemId
        ? db.state.menuItems.find((m) => m.id === deal.masterItemId && m.restaurantId === restId)
        : undefined;
      if (!masterItem) {
        masterItem = db.state.menuItems.find(
          (m) => m.restaurantId === restId && m.dealId === deal.id
        );
      }

      if (masterItem) {
        masterItem.categoryId = catId;
        masterItem.name = deal.title;
        masterItem.description = desc;
        masterItem.basePrice = roundedPrice;
        masterItem.imageUrl = deal.imageUrl || undefined;
        masterItem.dealId = deal.id;
      } else {
        masterItem = {
          id: generateId('item'),
          restaurantId: restId,
          categoryId: catId,
          name: deal.title,
          description: desc,
          basePrice: roundedPrice,
          variations: [],
          addonGroupIds: [],
          popular: false,
          dealId: deal.id,
          imageUrl: deal.imageUrl || undefined,
          artType: 'smash_burger',
          createdAt: nowIso,
        };
        db.state.menuItems.push(masterItem);
      }
      deal.masterItemId = masterItem.id;

      // Sync branch-level availability overrides so branch-scoped deals stay isolated
      const restBranches = db.state.branches.filter((b) => b.restaurantId === restId);
      for (const br of restBranches) {
        const shouldBeAvailable =
          isActive && (!deal.branchId || deal.branchId === br.id);
        let ov = db.state.branchMenuOverrides.find(
          (o) => o.branchId === br.id && o.itemId === masterItem!.id
        );
        if (shouldBeAvailable) {
          if (ov) {
            ov.availability = 'available';
            ov.offUntilDate = undefined;
          }
        } else {
          if (!ov) {
            ov = {
              branchId: br.id,
              itemId: masterItem.id,
              availability: 'off_indefinite',
            };
            db.state.branchMenuOverrides.push(ov);
          } else {
            ov.availability = 'off_indefinite';
            ov.offUntilDate = undefined;
          }
        }
      }
    } else {
      removeDealMasterItem(deal, restId);
    }

    if (shouldSyncPos) {
      const validPosCat = deal.posCategoryId
        ? db.state.posCategories.find((c) => c.id === deal.posCategoryId && c.restaurantId === restId)
        : undefined;
      const posCatId = validPosCat ? validPosCat.id : ensurePosDealsCategory(restId);
      deal.posCategoryId = posCatId;

      let posItem: PosMenuItem | undefined = deal.posItemId
        ? db.state.posMenuItems.find((m) => m.id === deal.posItemId && m.restaurantId === restId)
        : undefined;
      if (!posItem) {
        posItem = db.state.posMenuItems.find(
          (m) => m.restaurantId === restId && m.dealId === deal.id
        );
      }

      if (posItem) {
        posItem.categoryId = posCatId;
        posItem.name = deal.title;
        posItem.description = desc;
        posItem.basePrice = roundedPrice;
        posItem.active = deal.active;
        posItem.dealId = deal.id;
      } else {
        posItem = {
          id: generateId('positem'),
          restaurantId: restId,
          categoryId: posCatId,
          name: deal.title,
          description: desc,
          basePrice: roundedPrice,
          variations: [],
          dealId: deal.id,
          active: deal.active,
          createdAt: nowIso,
        };
        db.state.posMenuItems.push(posItem);
      }
      deal.posItemId = posItem.id;
    } else {
      removeDealPosItem(deal, restId);
    }
  }

  function removeDealLinkedItems(deal: Deal, restId: string): void {
    removeDealMasterItem(deal, restId);
    removeDealPosItem(deal, restId);
    safeDeleteDealImageIfUnused(deal.imageUrl, deal.id);
  }

  function getEligiblePosMenuItemsForBranch(restId: string, branchId: string): PosMenuItem[] {
    const todayStr = getPakistanNow().dateStr;
    return db.state.posMenuItems.filter((m) => {
      if (m.restaurantId !== restId || !m.active) return false;
      if (!m.dealId) return true;
      const deal = db.state.deals.find((d) => d.id === m.dealId && d.restaurantId === restId);
      if (!deal) return false;
      if (!isDealActiveOnDate(deal, todayStr)) return false;
      if (deal.branchId && deal.branchId !== branchId) return false;
      return true;
    });
  }

  const dealPayloadSchema = z.object({
    id: z.string().optional(),
    branchId: z.string().optional(),
    target: z.enum(['master', 'pos', 'both']).default('both'),
    title: z.string().trim().min(2).max(100),
    description: z.string().max(500).default(''),
    price: z.number().min(0).max(500000),
    originalPrice: z.number().min(0).max(1000000).optional(),
    imageUrl: z.string().max(500).optional(),
    categoryId: z.string().optional(),
    posCategoryId: z.string().optional(),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          name: z.string().trim().min(1).max(120),
          quantity: z.number().int().min(1).max(99),
          unitPrice: z.number().min(0).max(500000),
        })
      )
      .default([]),
    active: z.boolean().default(true),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
  });

  router.get('/boss/deals', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const deals = db.state.deals.filter((d) => d.restaurantId === restId);
    res.json({ deals });
  });

  router.post('/boss/deals', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const parsed = dealPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deal data.' });
      return;
    }
    const data = parsed.data;
    if (data.imageUrl && !isValidTenantMenuImage(restId, data.imageUrl)) {
      res.status(400).json({ error: 'Invalid uploaded image reference for this restaurant.' });
      return;
    }
    const nowIso = new Date().toISOString();
    if (data.id) {
      const existing = db.state.deals.find((d) => d.id === data.id && d.restaurantId === restId);
      if (!existing) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }
      const prevImageUrl = existing.imageUrl;
      existing.target = data.target;
      existing.title = data.title;
      existing.description = data.description;
      existing.price = Math.round(data.price);
      existing.originalPrice =
        data.originalPrice !== undefined ? Math.round(data.originalPrice) : undefined;
      existing.imageUrl = data.imageUrl || undefined;
      existing.categoryId = data.categoryId || undefined;
      existing.posCategoryId = data.posCategoryId || undefined;
      existing.branchId = data.branchId || undefined;
      existing.items = data.items;
      existing.active = data.active;
      existing.startDate = data.startDate || undefined;
      existing.endDate = data.endDate || undefined;
      existing.updatedAt = nowIso;
      syncDealLinkedItems(existing, restId);
      if (prevImageUrl && prevImageUrl !== existing.imageUrl) {
        safeDeleteDealImageIfUnused(prevImageUrl, existing.id);
      }
      db.save();
      io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
      io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
      res.json({ deal: existing });
    } else {
      const newDeal: Deal = {
        id: generateId('deal'),
        restaurantId: restId,
        branchId: data.branchId || undefined,
        target: data.target,
        title: data.title,
        description: data.description,
        price: Math.round(data.price),
        originalPrice:
          data.originalPrice !== undefined ? Math.round(data.originalPrice) : undefined,
        imageUrl: data.imageUrl || undefined,
        categoryId: data.categoryId || undefined,
        posCategoryId: data.posCategoryId || undefined,
        items: data.items,
        active: data.active,
        startDate: data.startDate || undefined,
        endDate: data.endDate || undefined,
        createdByUserId: user.id,
        createdByName: user.name,
        createdByRole: user.role,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.state.deals.push(newDeal);
      syncDealLinkedItems(newDeal, restId);
      db.save();
      io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
      io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
      res.status(201).json({ deal: newDeal });
    }
  });

  router.delete('/boss/deals/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const idx = db.state.deals.findIndex((d) => d.id === req.params.id && d.restaurantId === restId);
    if (idx === -1) {
      res.status(404).json({ error: 'Deal not found.' });
      return;
    }
    const [removed] = db.state.deals.splice(idx, 1);
    removeDealLinkedItems(removed, restId);
    db.save();
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
    res.json({ ok: true });
  });

  // --- Digital Display Screens API ---
  router.get('/boss/display-screens', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const screens = db.state.displayScreens.filter((s) => s.restaurantId === restId);
    res.json({ screens });
  });

  router.post('/boss/display-screens', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const schema = z.object({
      id: z.string().optional(),
      branchId: z.string(),
      name: z.string().trim().min(2).max(100),
      locationDescription: z.string().max(200).optional(),
      active: z.boolean().default(true),
      contentItems: z.array(
        z.object({
          id: z.string(),
          type: z.enum(['video', 'image', 'promo', 'menu_slideshow']),
          title: z.string(),
          subtitle: z.string().optional(),
          mediaUrl: z.string(),
          durationSeconds: z.number().min(3).default(10),
          active: z.boolean().default(true),
        })
      ),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid display screen data.' });
      return;
    }
    const data = parsed.data;
    const nowIso = new Date().toISOString();
    if (data.id) {
      const existing = db.state.displayScreens.find((s) => s.id === data.id && s.restaurantId === restId);
      if (!existing) {
        res.status(404).json({ error: 'Display screen not found.' });
        return;
      }
      existing.branchId = data.branchId;
      existing.name = data.name;
      existing.locationDescription = data.locationDescription;
      existing.active = data.active;
      existing.contentItems = data.contentItems;
      existing.updatedAt = nowIso;
      db.save();
      res.json({ screen: existing });
    } else {
      const screenCode = `SCR-${Math.floor(100 + Math.random() * 900)}`;
      const newScreen = {
        id: generateId('scr'),
        restaurantId: restId,
        branchId: data.branchId,
        name: data.name,
        locationDescription: data.locationDescription,
        screenCode,
        active: data.active,
        contentItems: data.contentItems,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.state.displayScreens.push(newScreen);
      db.save();
      res.status(201).json({ screen: newScreen });
    }
  });

  router.delete('/boss/display-screens/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const idx = db.state.displayScreens.findIndex((s) => s.id === req.params.id && s.restaurantId === restId);
    if (idx === -1) {
      res.status(404).json({ error: 'Display screen not found.' });
      return;
    }
    db.state.displayScreens.splice(idx, 1);
    db.save();
    res.json({ ok: true });
  });

  router.get('/display-screens/code/:screenCode', (req, res) => {
    const code = req.params.screenCode.toUpperCase().trim();
    const screen = db.state.displayScreens.find((s) => s.screenCode.toUpperCase() === code && s.active);
    if (!screen) {
      res.status(404).json({ error: 'Display screen not found or inactive.' });
      return;
    }
    const rest = db.state.restaurants.find((r) => r.id === screen.restaurantId);
    const branch = db.state.branches.find((b) => b.id === screen.branchId);
    res.json({
      screen,
      restaurantName: rest?.name || 'Restaurant',
      branchName: branch?.name || 'Branch',
    });
  });

  router.get('/restaurants/:restaurantId/order-status-board', (req, res) => {
    const restId = req.params.restaurantId;
    const restaurant = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    const orders = db.state.orders.filter(
      (o) =>
        o.restaurantId === restId &&
        !o.archived &&
        (o.status === 'preparing' || o.status === 'ready' || o.status === 'accepted' || o.status === 'received')
    );
    res.json({ restaurantName: restaurant.name, orders });
  });

  router.get('/super-admin/revenue-comparison', requireAuth(['super_admin']), (_req, res) => {
    const restaurants = db.state.restaurants.filter((r) => !r.archived);
    const comparisonData = [
      { month: 'Oct 2026', subscriptionRevenue: 15000, perOrderRevenue: 9200, totalOrders: 1840 },
      { month: 'Nov 2026', subscriptionRevenue: 20000, perOrderRevenue: 13500, totalOrders: 2700 },
      { month: 'Dec 2026', subscriptionRevenue: 25000, perOrderRevenue: 18900, totalOrders: 3780 },
    ];
    res.json({ comparisonData, restaurantsCount: restaurants.length });
  });

  router.post('/boss/addon-groups', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      name: z.string().trim().min(2).max(60),
      minSelect: z.number().int().min(0).max(10).default(0),
      maxSelect: z.number().int().min(1).max(10).default(3),
      items: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(60),
            price: z.number().min(0).max(50000),
          })
        )
        .min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid add-on group.' });
      return;
    }
    const group = {
      id: generateId('ag'),
      restaurantId: restId,
      name: parsed.data.name,
      minSelect: parsed.data.minSelect,
      maxSelect: parsed.data.maxSelect,
      items: parsed.data.items.map((a) => ({
        id: generateId('ad'),
        name: a.name,
        price: Math.round(a.price),
      })),
    };
    db.state.addonGroups.push(group);
    db.save();
    res.status(201).json({ addonGroup: group });
  });

  router.delete('/boss/addon-groups/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const idx = db.state.addonGroups.findIndex(
      (g) => g.id === req.params.id && g.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Add-on group not found.' });
      return;
    }
    const [removed] = db.state.addonGroups.splice(idx, 1);
    db.state.menuItems
      .filter((m) => m.restaurantId === restId)
      .forEach((m) => {
        m.addonGroupIds = m.addonGroupIds.filter((id) => id !== removed.id);
      });
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'ADDON_GROUP_DELETED',
      oldValue: removed.name,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  const menuItemSchema = z.object({
    categoryId: z.string().min(1),
    name: z.string().trim().min(2).max(100),
    description: z.string().max(300).default(''),
    basePrice: z.number().min(0).max(200000),
    popular: z.boolean().default(false),
    imageUrl: z.string().nullable().optional(),
    artType: z
      .enum([
        'seekh_kebab',
        'malai_boti',
        'chicken_karahi',
        'mutton_karahi',
        'sindhi_biryani',
        'tikka_biryani',
        'smash_burger',
        'zinger_burger',
        'garlic_naan',
        'loaded_fries',
        'mango_lassi',
        'mint_margarita',
      ])
      .default('seekh_kebab'),
    variations: z
      .array(
        z.object({
          id: z.string().optional(),
          name: z.string().trim().min(1).max(60),
          price: z.number().min(0).max(200000),
        })
      )
      .default([]),
    addonGroupIds: z.array(z.string()).default([]),
  });

  function isValidTenantMenuImage(restId: string, imageUrl?: string | null): boolean {
    if (!imageUrl) return true;
    return imageUrl.startsWith(`/api/uploads/menu/${restId}/`);
  }

  router.post('/boss/items', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const parsed = menuItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid menu item.' });
      return;
    }
    if (!isValidTenantMenuImage(restId, parsed.data.imageUrl)) {
      res.status(400).json({ error: 'Invalid uploaded image reference for this restaurant.' });
      return;
    }
    const cleanCategoryId = parsed.data.categoryId.trim();
    const cat = db.state.categories.find((c) => c.id === cleanCategoryId);
    if (!cat) {
      res.status(400).json({
        error: 'Selected category was not found or was deleted. Please refresh and select a valid category.',
      });
      return;
    }
    if (cat.restaurantId !== restId) {
      res.status(400).json({ error: 'Category does not belong to your restaurant.' });
      return;
    }
    const validAddonIds = new Set(
      db.state.addonGroups.filter((g) => g.restaurantId === restId).map((g) => g.id)
    );
    const cleanAddonGroupIds = parsed.data.addonGroupIds.filter((id) => validAddonIds.has(id));

    const item = {
      id: generateId('item'),
      restaurantId: restId,
      categoryId: cat.id,
      name: parsed.data.name,
      description: parsed.data.description,
      basePrice: Math.round(parsed.data.basePrice),
      popular: parsed.data.popular,
      imageUrl: parsed.data.imageUrl || undefined,
      artType: parsed.data.artType,
      variations: parsed.data.variations.map((v) => ({
        id: v.id || generateId('var'),
        name: v.name,
        price: Math.round(v.price),
      })),
      addonGroupIds: cleanAddonGroupIds,
      createdAt: new Date().toISOString(),
    };
    db.state.menuItems.push(item);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'MENU_ITEM_CREATED',
      newValue: `${item.name} (PKR ${item.basePrice})`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ item });
  });

  router.patch('/boss/items/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const item = db.state.menuItems.find(
      (m) => m.id === req.params.id && m.restaurantId === restId
    );
    if (!item) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    const parsed = menuItemSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update.' });
      return;
    }
    if (
      parsed.data.imageUrl !== undefined &&
      !isValidTenantMenuImage(restId, parsed.data.imageUrl)
    ) {
      res.status(400).json({ error: 'Invalid uploaded image reference for this restaurant.' });
      return;
    }
    if (parsed.data.categoryId !== undefined) {
      const cleanCategoryId = parsed.data.categoryId.trim();
      const targetCat = db.state.categories.find((c) => c.id === cleanCategoryId);
      if (!targetCat) {
        res.status(400).json({
          error: 'Selected category was not found or was deleted. Please refresh and select a valid category.',
        });
        return;
      }
      if (targetCat.restaurantId !== restId) {
        res.status(400).json({ error: 'Category does not belong to your restaurant.' });
        return;
      }
      item.categoryId = targetCat.id;
    }
    const oldPrice = item.basePrice;
    if (parsed.data.name !== undefined) item.name = parsed.data.name;
    if (parsed.data.description !== undefined) item.description = parsed.data.description;
    if (parsed.data.basePrice !== undefined) item.basePrice = Math.round(parsed.data.basePrice);
    if (parsed.data.popular !== undefined) item.popular = parsed.data.popular;
    if (parsed.data.addonGroupIds !== undefined) {
      const validAddonIds = new Set(
        db.state.addonGroups.filter((g) => g.restaurantId === restId).map((g) => g.id)
      );
      item.addonGroupIds = parsed.data.addonGroupIds.filter((id) => validAddonIds.has(id));
    }
    if (parsed.data.imageUrl !== undefined) {
      if (item.imageUrl && item.imageUrl !== parsed.data.imageUrl) {
        deleteUploadedFileByUrl(item.imageUrl);
      }
      item.imageUrl = parsed.data.imageUrl || undefined;
    }
    if (parsed.data.variations !== undefined) {
      item.variations = parsed.data.variations.map((v) => ({
        id: v.id || generateId('var'),
        name: v.name,
        price: Math.round(v.price),
      }));
    }
    db.save();

    if (oldPrice !== item.basePrice) {
      const rest = db.state.restaurants.find((r) => r.id === restId);
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'boss',
        restaurantId: restId,
        restaurantName: rest?.name,
        action: 'MASTER_PRICE_CHANGED',
        oldValue: `${item.name}: PKR ${oldPrice}`,
        newValue: `${item.name}: PKR ${item.basePrice}`,
        ipAddress: getClientIp(req),
      });
    }

    res.json({ item });
  });

  router.delete('/boss/items/:id/image', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const item = db.state.menuItems.find(
      (m) => m.id === req.params.id && m.restaurantId === restId
    );
    if (!item) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    deleteUploadedFileByUrl(item.imageUrl);
    item.imageUrl = undefined;
    db.save();
    res.json({ item });
  });

  router.delete('/boss/items/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const idx = db.state.menuItems.findIndex(
      (m) => m.id === req.params.id && m.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    const [removed] = db.state.menuItems.splice(idx, 1);
    deleteUploadedFileByUrl(removed.imageUrl);
    db.state.branchMenuOverrides = db.state.branchMenuOverrides.filter(
      (o) => o.itemId !== removed.id
    );
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'MENU_ITEM_DELETED',
      oldValue: removed.name,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Boss: Website Appearance (ONLY permitted when Super Admin delegates permissions.bossCanEditAppearance)
  router.patch('/boss/appearance', requireAuth(['boss']), (req: AuthedRequest, res) => {
    if (!isFullAccessBoss(req.user!)) {
      res.status(403).json({ error: 'Only a full-access Boss account can update storefront appearance.' });
      return;
    }
    const restId = req.user!.restaurantId!;
    const rest = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    if (!rest.permissions?.bossCanEditAppearance) {
      res.status(403).json({
        error: 'Appearance editing is managed by Platform Super Admin for this restaurant.',
      });
      return;
    }
    const schema = z.object({
      preset: z
        .enum(['crimson', 'obsidian_orange', 'emerald', 'saffron', 'slate', 'midnight_gold', 'custom'])
        .optional(),
      primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      surfaceTint: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      cardStyle: z.enum(['elevated', 'bordered', 'minimal']).optional(),
      buttonRadius: z.enum(['rounded', 'sharp', 'soft']).optional(),
      fontFamily: z
        .enum([
          'Plus Jakarta Sans',
          'Outfit',
          'Fraunces',
          'DM Sans',
          'Manrope',
          'Poppins',
          'Playfair Display',
          'Lora',
        ])
        .optional(),
      tagline: z.string().trim().max(160).optional(),
      logoText: z.string().trim().min(1).max(6).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid appearance settings.' });
      return;
    }
    rest.theme = { ...rest.theme, ...parsed.data };
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: rest.id,
      restaurantName: rest.name,
      action: 'BOSS_APPEARANCE_UPDATED',
      newValue: `${rest.theme.preset} / ${rest.theme.primaryColor} / ${rest.theme.fontFamily}`,
      ipAddress: getClientIp(req),
    });

    res.json({ restaurant: sanitizeRestaurantForClient(rest) });
  });

  // Boss: Receipt Template Style Selector (header/footer/logo remain strictly Super Admin controlled)
  router.patch(
    '/boss/branches/:branchId/receipt-template',
    requireAuth(['boss']),
    (req: AuthedRequest, res) => {
      const restId = req.user!.restaurantId!;
      const rest = db.state.restaurants.find((r) => r.id === restId && !r.archived);
      const branch = db.state.branches.find(
        (b) => b.id === req.params.branchId && b.restaurantId === restId
      );
      if (!rest || !branch) {
        res.status(404).json({ error: 'Branch not found in your restaurant.' });
        return;
      }
      if (!hasBossBranchAccess(req.user!, branch.id)) {
        res.status(403).json({ error: 'Access denied: you are not assigned to this branch.' });
        return;
      }
      if (
        req.body &&
        ('headerText' in req.body || 'footerText' in req.body || 'logoUrl' in req.body)
      ) {
        res.status(403).json({
          error: 'Forbidden: Receipt header text, footer text, and logo are controlled by Platform Super Admin.',
        });
        return;
      }
      if (rest.permissions?.bossCanSelectReceiptTemplate === false) {
        res.status(403).json({
          error: 'Receipt template selection is locked by Platform Super Admin.',
        });
        return;
      }
      const schema = z.object({
        receiptTemplateId: z.enum(['classic_thermal', 'modern_orange', 'compact_minimal', 'bold_boxed']),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid receipt template ID.' });
        return;
      }
      const oldTpl = branch.receiptTemplateId || 'classic_thermal';
      branch.receiptTemplateId = parsed.data.receiptTemplateId;
      db.save();

      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'boss',
        restaurantId: rest.id,
        restaurantName: rest.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'RECEIPT_TEMPLATE_SELECTED',
        oldValue: oldTpl,
        newValue: branch.receiptTemplateId,
        ipAddress: getClientIp(req),
      });

      res.json({ branch });
    }
  );

  router.patch('/boss/branches/:branchId/tax', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const rest = db.state.restaurants.find((r) => r.id === restId);
    const branch = db.state.branches.find(
      (b) => b.id === req.params.branchId && b.restaurantId === restId
    );
    if (!branch || !rest) {
      res.status(404).json({ error: 'Branch not found in your restaurant.' });
      return;
    }
    if (!hasBossBranchAccess(req.user!, branch.id)) {
      res.status(403).json({ error: 'Access denied: you are not assigned to this branch.' });
      return;
    }
    if (rest.permissions?.bossCanEditTaxAndDelivery === false) {
      res.status(403).json({
        error: 'Tax and delivery charge controls are locked by Platform Super Admin.',
      });
      return;
    }
    const schema = z.object({
      taxName: z.string().trim().min(1).max(40).optional(),
      taxRate: z.number().min(0).max(50).optional(),
      codTaxRate: z.number().min(0).max(50).optional(),
      onlineTaxRate: z.number().min(0).max(50).optional(),
      deliveryCharge: z.number().min(0).max(10000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tax or delivery value.' });
      return;
    }
    const oldTax = `${branch.taxName || 'GST'} COD ${branch.codTaxRate ?? branch.taxRate}% / Online ${branch.onlineTaxRate ?? branch.taxRate}%`;
    if (parsed.data.taxName !== undefined) branch.taxName = parsed.data.taxName;
    if (parsed.data.taxRate !== undefined) branch.taxRate = parsed.data.taxRate;
    if (parsed.data.codTaxRate !== undefined) branch.codTaxRate = parsed.data.codTaxRate;
    if (parsed.data.onlineTaxRate !== undefined) branch.onlineTaxRate = parsed.data.onlineTaxRate;
    if (parsed.data.deliveryCharge !== undefined) {
      branch.deliveryCharge = Math.round(parsed.data.deliveryCharge);
    }
    db.save();

    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest.name,
      branchId: branch.id,
      branchName: branch.name,
      action: 'BRANCH_TAX_UPDATED',
      oldValue: oldTax,
      newValue: `${branch.taxName} COD ${branch.codTaxRate}% / Online ${branch.onlineTaxRate}% / Delivery PKR ${branch.deliveryCharge}`,
      ipAddress: getClientIp(req),
    });

    res.json({ branch });
  });

  // Boss: Manage area-wise delivery locations & area fees for own branches
  router.post(
    '/boss/branches/:branchId/areas',
    requireAuth(['boss']),
    (req: AuthedRequest, res) => {
      const restId = req.user!.restaurantId!;
      const rest = db.state.restaurants.find((r) => r.id === restId);
      const branch = db.state.branches.find(
        (b) => b.id === req.params.branchId && b.restaurantId === restId
      );
      if (!branch || !rest) {
        res.status(404).json({ error: 'Branch not found in your restaurant.' });
        return;
      }
      if (!hasBossBranchAccess(req.user!, branch.id)) {
        res.status(403).json({ error: 'Access denied: you are not assigned to this branch.' });
        return;
      }
      if (rest.permissions?.bossCanEditTaxAndDelivery === false) {
        res.status(403).json({
          error: 'Area-wise delivery zones and charges are locked by Platform Super Admin.',
        });
        return;
      }
      const schema = z.object({
        areaName: z.string().trim().min(2).max(100),
        city: z.string().trim().min(2).max(60).optional(),
        deliveryCharge: z.number().min(0).max(10000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid area details.' });
        return;
      }
      const loc: DeliveryLocation = {
        id: generateId('loc'),
        restaurantId: restId,
        branchId: branch.id,
        city: parsed.data.city || branch.city,
        areaName: parsed.data.areaName,
        deliveryCharge: Math.round(parsed.data.deliveryCharge),
      };
      db.state.deliveryLocations.push(loc);
      db.save();
      res.status(201).json({ area: loc });
    }
  );

  router.patch('/boss/areas/:areaId', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const rest = db.state.restaurants.find((r) => r.id === restId);
    const loc = db.state.deliveryLocations.find(
      (l) => l.id === req.params.areaId && l.restaurantId === restId
    );
    if (!loc || !rest) {
      res.status(404).json({ error: 'Delivery area not found in your restaurant.' });
      return;
    }
    if (!hasBossBranchAccess(req.user!, loc.branchId)) {
      res.status(403).json({ error: 'Access denied: this delivery area belongs to an unassigned branch.' });
      return;
    }
    if (rest.permissions?.bossCanEditTaxAndDelivery === false) {
      res.status(403).json({
        error: 'Area-wise delivery zones and charges are locked by Platform Super Admin.',
      });
      return;
    }
    const schema = z.object({
      areaName: z.string().trim().min(2).max(100).optional(),
      deliveryCharge: z.number().min(0).max(10000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid area update.' });
      return;
    }
    if (parsed.data.areaName !== undefined) loc.areaName = parsed.data.areaName;
    if (parsed.data.deliveryCharge !== undefined) {
      loc.deliveryCharge = Math.round(parsed.data.deliveryCharge);
    }
    db.save();
    res.json({ area: loc });
  });

  router.delete('/boss/areas/:areaId', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const rest = db.state.restaurants.find((r) => r.id === restId);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    const idx = db.state.deliveryLocations.findIndex(
      (l) => l.id === req.params.areaId && l.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Delivery area not found in your restaurant.' });
      return;
    }
    if (!hasBossBranchAccess(req.user!, db.state.deliveryLocations[idx].branchId)) {
      res.status(403).json({ error: 'Access denied: this delivery area belongs to an unassigned branch.' });
      return;
    }
    if (rest.permissions?.bossCanEditTaxAndDelivery === false) {
      res.status(403).json({
        error: 'Area-wise delivery zones and charges are locked by Platform Super Admin.',
      });
      return;
    }
    db.state.deliveryLocations.splice(idx, 1);
    db.save();
    res.json({ ok: true });
  });

  const discountSchema = z.object({
    name: z.string().trim().min(2).max(100),
    couponCode: z.string().trim().max(30).optional(),
    type: z.enum(['percentage', 'fixed', 'free_delivery']),
    value: z.number().min(0).max(100000),
    maxDiscountAmount: z.number().min(0).max(100000).optional(),
    minOrderAmount: z.number().min(0).max(100000).default(0),
    weekdays: z.array(z.number().int().min(0).max(6)).default([]),
    branchIds: z.array(z.string()).default([]),
    orderTypes: z.array(z.enum(['delivery', 'pickup', 'dine_in'])).default([]),
    applyScope: z.enum(['both', 'website', 'pos']).default('both'),
    usageLimitTotal: z.number().int().positive().optional(),
    usageLimitPerCustomer: z.number().int().positive().optional(),
    active: z.boolean().default(true),
  });

  router.post('/boss/discounts', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const parsed = discountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid discount.' });
      return;
    }
    const rule = {
      id: generateId('disc'),
      restaurantId: restId,
      ...parsed.data,
      couponCode: parsed.data.couponCode?.trim()
        ? parsed.data.couponCode.trim().toUpperCase()
        : undefined,
      usageCount: 0,
      createdAt: new Date().toISOString(),
    };
    db.state.discounts.unshift(rule);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'DISCOUNT_CREATED',
      newValue: `${rule.name}${rule.couponCode ? ` (${rule.couponCode})` : ' (Automatic)'} [${rule.applyScope}]`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ discount: rule });
  });

  router.patch('/boss/discounts/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const rule = db.state.discounts.find(
      (d) => d.id === req.params.id && d.restaurantId === restId
    );
    if (!rule) {
      res.status(404).json({ error: 'Discount not found.' });
      return;
    }
    let changed = false;
    if (typeof req.body?.active === 'boolean') {
      rule.active = req.body.active;
      changed = true;
    }
    if (req.body?.applyScope && ['both', 'website', 'pos'].includes(req.body.applyScope)) {
      rule.applyScope = req.body.applyScope;
      changed = true;
    }
    if (changed) db.save();
    res.json({ discount: rule });
  });

  router.delete('/boss/discounts/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const restId = user.restaurantId!;
    const idx = db.state.discounts.findIndex(
      (d) => d.id === req.params.id && d.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Discount rule not found.' });
      return;
    }
    const [removed] = db.state.discounts.splice(idx, 1);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'DISCOUNT_DELETED',
      oldValue: removed.name,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Boss: Dedicated POS Menu Management (strictly separated from website menu)
  router.post('/boss/pos-categories', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const schema = z.object({
      name: z.string().trim().min(2).max(60),
      description: z.string().trim().max(200).optional(),
      active: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POS category.' });
      return;
    }
    const existing = db.state.posCategories.filter((c) => c.restaurantId === restId);
    const cat: PosCategory = {
      id: generateId('poscat'),
      restaurantId: restId,
      name: parsed.data.name,
      description: parsed.data.description || undefined,
      sortOrder: existing.length + 1,
      active: parsed.data.active,
      createdAt: new Date().toISOString(),
    };
    db.state.posCategories.push(cat);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'POS_CATEGORY_CREATED',
      newValue: cat.name,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    res.status(201).json({ category: cat });
  });

  router.patch('/boss/pos-categories/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const cat = db.state.posCategories.find(
      (c) => c.id === req.params.id && c.restaurantId === restId
    );
    if (!cat) {
      res.status(404).json({ error: 'POS category not found.' });
      return;
    }
    const schema = z.object({
      name: z.string().trim().min(2).max(60).optional(),
      description: z.string().trim().max(200).optional(),
      active: z.boolean().optional(),
      sortOrder: z.number().int().min(1).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update.' });
      return;
    }
    if (parsed.data.name !== undefined) cat.name = parsed.data.name;
    if (parsed.data.description !== undefined) cat.description = parsed.data.description;
    if (parsed.data.active !== undefined) cat.active = parsed.data.active;
    if (parsed.data.sortOrder !== undefined) cat.sortOrder = parsed.data.sortOrder;
    db.save();
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    res.json({ category: cat });
  });

  router.delete('/boss/pos-categories/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const idx = db.state.posCategories.findIndex(
      (c) => c.id === req.params.id && c.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'POS category not found.' });
      return;
    }
    const [removed] = db.state.posCategories.splice(idx, 1);
    const removedItems = db.state.posMenuItems.filter(
      (m) => m.restaurantId === restId && m.categoryId === removed.id
    );
    const removedIds = new Set(removedItems.map((m) => m.id));
    db.state.posMenuItems = db.state.posMenuItems.filter((m) => !removedIds.has(m.id));
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'POS_CATEGORY_DELETED',
      oldValue: `${removed.name} (${removedItems.length} item(s))`,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    res.json({ ok: true, removedItemsCount: removedItems.length });
  });

  const posMenuItemSchema = z.object({
    categoryId: z.string().min(1),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional(),
    basePrice: z.number().min(0).max(500000),
    active: z.boolean().default(true),
    variations: z
      .array(
        z.object({
          id: z.string().optional(),
          name: z.string().trim().min(1).max(60),
          price: z.number().min(0).max(500000),
        })
      )
      .default([]),
  });

  router.post('/boss/pos-items', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const parsed = posMenuItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POS item.' });
      return;
    }
    const cat = db.state.posCategories.find(
      (c) => c.id === parsed.data.categoryId.trim() && c.restaurantId === restId
    );
    if (!cat) {
      res.status(400).json({ error: 'Selected POS category does not belong to your restaurant.' });
      return;
    }
    const item: PosMenuItem = {
      id: generateId('positem'),
      restaurantId: restId,
      categoryId: cat.id,
      name: parsed.data.name,
      description: parsed.data.description || undefined,
      basePrice: Math.round(parsed.data.basePrice),
      variations: parsed.data.variations.map((v) => ({
        id: v.id || generateId('posvar'),
        name: v.name,
        price: Math.round(v.price),
      })),
      active: parsed.data.active,
      createdAt: new Date().toISOString(),
    };
    db.state.posMenuItems.push(item);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'POS_ITEM_CREATED',
      newValue: `${item.name} (PKR ${item.basePrice})`,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    res.status(201).json({ item });
  });

  router.patch('/boss/pos-items/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const item = db.state.posMenuItems.find(
      (m) => m.id === req.params.id && m.restaurantId === restId
    );
    if (!item) {
      res.status(404).json({ error: 'POS menu item not found.' });
      return;
    }
    const parsed = posMenuItemSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POS item update.' });
      return;
    }
    if (parsed.data.categoryId !== undefined) {
      const cat = db.state.posCategories.find(
        (c) => c.id === parsed.data.categoryId!.trim() && c.restaurantId === restId
      );
      if (!cat) {
        res.status(400).json({ error: 'Selected POS category does not belong to your restaurant.' });
        return;
      }
      item.categoryId = cat.id;
    }
    if (parsed.data.name !== undefined) item.name = parsed.data.name;
    if (parsed.data.description !== undefined) item.description = parsed.data.description;
    if (parsed.data.basePrice !== undefined) item.basePrice = Math.round(parsed.data.basePrice);
    if (parsed.data.active !== undefined) item.active = parsed.data.active;
    if (parsed.data.variations !== undefined) {
      item.variations = parsed.data.variations.map((v) => ({
        id: v.id || generateId('posvar'),
        name: v.name,
        price: Math.round(v.price),
      }));
    }
    db.save();
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    res.json({ item });
  });

  router.delete('/boss/pos-items/:id', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const idx = db.state.posMenuItems.findIndex(
      (m) => m.id === req.params.id && m.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'POS menu item not found.' });
      return;
    }
    const [removed] = db.state.posMenuItems.splice(idx, 1);
    db.save();
    const rest = db.state.restaurants.find((r) => r.id === restId);
    db.appendLog({
      userId: req.user!.id,
      userName: req.user!.name,
      role: 'boss',
      restaurantId: restId,
      restaurantName: rest?.name,
      action: 'POS_ITEM_DELETED',
      oldValue: removed.name,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    res.json({ ok: true });
  });

  // Boss: Monthly Attendance Calendar Matrix (across restaurant or filtered by branch)
  router.get('/boss/attendance/monthly', requireAuth(['boss']), (req: AuthedRequest, res) => {
    const restId = req.user!.restaurantId!;
    const todayStr = getPakistanNow().dateStr;
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : todayStr.slice(0, 7);
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : 'all';
    const allRestBranches = db.state.branches.filter((b) => b.restaurantId === restId);
    const allowedBranchIds = getBossAllowedBranchIds(req.user!, allRestBranches);
    const allowedSet = new Set(allowedBranchIds);
    const restBranches = allRestBranches.filter((b) => allowedSet.has(b.id));
    if (branchId && branchId !== 'all' && !allowedSet.has(branchId)) {
      res.status(403).json({ error: 'Access denied: you are not assigned to this branch.' });
      return;
    }
    const grid = buildMonthlyAttendanceGrid({
      restaurantId: restId,
      branchId,
      allowedBranchIds,
      month,
      users: db.state.users,
      attendanceRecords: db.state.attendanceRecords,
    });
    res.json({
      ...grid,
      branches: restBranches.map((b) => ({ id: b.id, name: b.name })),
    });
  });

  router.post(
    '/boss/managers/:userId/reset-password',
    requireAuth(['boss']),
    (req: AuthedRequest, res) => {
      const restId = req.user!.restaurantId!;
      const target = db.state.users.find(
        (u) =>
          !u.archived && u.id === req.params.userId && u.restaurantId === restId && u.role === 'manager'
      );
      if (!target) {
        res.status(404).json({ error: 'Manager not found in your restaurant.' });
        return;
      }
      if (!hasBossBranchAccess(req.user!, target.branchId)) {
        res.status(403).json({ error: 'Access denied: this manager belongs to an unassigned branch.' });
        return;
      }
      const tempPassword = generateOneTimePassword(10);
      target.passwordHash = hashPassword(tempPassword);
      target.mustChangePassword = true;
      target.tokenVersion += 1;
      db.save();

      const rest = db.state.restaurants.find((r) => r.id === restId);
      const br = db.state.branches.find((b) => b.id === target.branchId);
      db.appendLog({
        userId: req.user!.id,
        userName: req.user!.name,
        role: 'boss',
        restaurantId: restId,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'PASSWORD_RESET',
        newValue: `Boss reset password for manager ${target.username}`,
        ipAddress: getClientIp(req),
      });

      res.json({ user: toPublicUser(target), temporaryPassword: tempPassword });
    }
  );

  // ============================================================================
  // 6. MANAGER & STAFF PANEL ROUTES (STRICTLY OWN BRANCH ONLY — NO GROSS SALES)
  // ============================================================================

  function getTodayBranchShift(branchId: string) {
    const todayStr = getPakistanNow().dateStr;
    return {
      todayStr,
      shift: db.state.branchShifts.find(
        (s) => s.branchId === branchId && s.businessDate === todayStr
      ),
    };
  }

  function assertBranchShiftOpenForOps(branchId: string): { ok: true; shift?: BranchShiftSession } | { ok: false; status: number; code: string; error: string } {
    const { shift } = getTodayBranchShift(branchId);
    const branch = db.state.branches.find((b) => b.id === branchId);
    if (shift?.status === 'closed') {
      return {
        ok: false,
        status: 409,
        code: 'SHIFT_CLOSED',
        error: 'This business day has been closed and locked. Operations resume on the next calendar date.',
      };
    }
    if (!shift) {
      if (branch && branch.requireOpeningCash === false) {
        return { ok: true, shift: undefined };
      }
      return {
        ok: false,
        status: 409,
        code: 'SHIFT_NEEDS_OPENING',
        error: 'Daily branch opening cash must be entered before performing branch operations.',
      };
    }
    return { ok: true, shift };
  }

  function serializeOrderForKds(o: Order) {
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      orderType: o.orderType,
      tableNumber: o.tableNumber,
      status: o.status,
      estimatedPrepMinutes: o.estimatedPrepMinutes,
      createdAt: o.createdAt,
      acceptedAt: o.acceptedAt || o.statusHistory.find((h) => h.status === 'accepted' || h.status === 'preparing')?.at || o.createdAt,
      customerNotes: o.customer.notes,
      items: o.items.map((li) => ({
        itemId: li.itemId,
        name: li.name,
        variationName: li.variationName,
        quantity: li.quantity,
        notes: li.notes,
        addons: li.addons.map((a) => ({ name: a.name })),
      })),
    };
  }

  router.get('/manager/workspace', requireAuth(['manager', 'staff']), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const branch = db.state.branches.find(
      (b) => b.id === user.branchId && b.restaurantId === user.restaurantId
    );
    const restaurant = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
    if (!branch || !restaurant) {
      res.status(404).json({ error: 'Assigned branch not found.' });
      return;
    }
    const mgrCacheKey = `workspace:${user.id}:${branch.id}:${typeof req.query.attendanceDate === 'string' ? req.query.attendanceDate : 'today'}`;
    const cachedMgr = await cacheStore.getJson<Record<string, unknown>>('manager', mgrCacheKey);
    if (cachedMgr) {
      const livePkNow = getPakistanNow();
      const liveTodayStr = livePkNow.dateStr;
      const { shift: liveShift } = getTodayBranchShift(branch.id);
      const liveDineIn = isBranchDineInEnabled(restaurant, branch);
      const liveReservations = Boolean(restaurant.permissions?.reservationModuleEnabled);
      cachedMgr.shiftSummary = sanitizeShiftForManager(liveShift, liveTodayStr);
      cachedMgr.todayStr = liveTodayStr;
      cachedMgr.maintenanceInfo = getEffectiveMaintenanceState();
      cachedMgr.consoleThemeConfig =
        restaurant.consoleThemeConfig || db.state.platformSettings.consoleThemeConfig;
      cachedMgr.dineInEnabled = liveDineIn;
      cachedMgr.posEnabled = isBranchPosEnabled(restaurant, branch);
      cachedMgr.webOrderingEnabled = isBranchWebOrderingEnabled(restaurant, branch);
      if (liveDineIn || liveReservations) {
        cachedMgr.tables = db.state.dineInTables.filter((t) => t.branchId === branch.id);
      }
      if (cachedMgr.restaurant && typeof cachedMgr.restaurant === 'object') {
        Object.assign(cachedMgr.restaurant, {
          orderingEnabled: restaurant.orderingEnabled,
          suspended: restaurant.suspended,
          dineInEnabled: liveDineIn,
        });
      }
      res.json(cachedMgr);
      return;
    }

    const branchOrders = db.state.orders.filter(
      (o) => o.branchId === branch.id && !o.archived
    );
    const pkNow = getPakistanNow();
    const todayStr = pkNow.dateStr;
    const monthPrefix = todayStr.slice(0, 7);

    const countedToday = branchOrders.filter(
      (o) => toPakistanDateStr(o.createdAt) === todayStr && o.status !== 'rejected'
    );
    const countedMonth = branchOrders.filter(
      (o) => toPakistanDateStr(o.createdAt).startsWith(monthPrefix) && o.status !== 'rejected'
    );

    // Strip all revenue/gross sales metrics from Manager & Staff panel! Only quantity counts.
    const itemTally = new Map<string, { name: string; qty: number }>();
    for (const ord of countedMonth) {
      for (const line of ord.items) {
        const cur = itemTally.get(line.itemId) || { name: line.name, qty: 0 };
        cur.qty += line.quantity;
        itemTally.set(line.itemId, cur);
      }
    }
    const bestSellers = Array.from(itemTally.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    const categories = db.state.categories
      .filter((c) => c.restaurantId === restaurant.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const menuItems = db.state.menuItems.filter((m) => m.restaurantId === restaurant.id);
    const addonGroups = db.state.addonGroups.filter((g) => g.restaurantId === restaurant.id);
    const overrides = db.state.branchMenuOverrides.filter((o) => o.branchId === branch.id);
    const staff = db.state.users
      .filter((u) => !u.archived && u.branchId === branch.id && u.role === 'staff')
      .map((u) => {
        const pub = toPublicUser(u);
        return { ...pub, monthlyBaseSalary: undefined };
      });

    // Attendance employees list (branch staff + branch manager, excluding salaries!)
    const attendanceDate =
      typeof req.query.attendanceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.attendanceDate)
        ? req.query.attendanceDate
        : todayStr;
    const attendanceEmployees = db.state.users
      .filter(
        (u) =>
          !u.archived &&
          !u.disabled &&
          u.branchId === branch.id &&
          (u.role === 'manager' || u.role === 'staff')
      )
      .map((u) => ({
        id: u.id,
        userCode: u.userCode,
        name: u.name,
        username: u.username,
        role: u.role,
        designationName: u.designationName || (u.role === 'manager' ? 'Branch Manager' : 'Staff'),
      }));
    const attendanceRecords = db.state.attendanceRecords.filter(
      (a) => a.branchId === branch.id && a.businessDate === attendanceDate
    );

    const reservationsEnabled = Boolean(restaurant.permissions?.reservationModuleEnabled);
    if (reservationsEnabled) {
      const nowTimeHHMM = `${String(Math.floor(pkNow.minutesSinceMidnight / 60)).padStart(2, '0')}:${String(
        pkNow.minutesSinceMidnight % 60
      ).padStart(2, '0')}`;
      if (expirePastReservations(db.state.reservations, todayStr, nowTimeHHMM)) {
        db.save();
      }
    }

    const branchDineInEnabled = isBranchDineInEnabled(restaurant, branch);
    const tables =
      branchDineInEnabled || reservationsEnabled
        ? db.state.dineInTables.filter((t) => t.branchId === branch.id)
        : undefined;
    const floors =
      branchDineInEnabled || reservationsEnabled
        ? db.state.floors.filter((f) => f.branchId === branch.id).sort((a, b) => a.sortOrder - b.sortOrder)
        : undefined;
    const reservations = reservationsEnabled
      ? db.state.reservations
          .filter((r) => r.branchId === branch.id)
          .sort((a, b) => `${b.reservationDate}${b.reservationTime}`.localeCompare(`${a.reservationDate}${a.reservationTime}`))
      : undefined;

    const { shift: todayShift } = getTodayBranchShift(branch.id);
    const shiftSummary = sanitizeShiftForManager(todayShift, todayStr);
    const cashDeposits = db.state.cashDeposits
      .filter((d) => d.branchId === branch.id)
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
      .slice(0, 40);

    const kdsOrders = branchOrders
      .filter((o) => o.status === 'preparing' || o.status === 'accepted')
      .map(serializeOrderForKds);

    const loyaltyEnabled = restaurant.permissions?.loyaltyModuleEnabled !== false;
    const loyaltyCampaigns = loyaltyEnabled
      ? db.state.loyaltyCampaigns.filter((c) => c.restaurantId === restaurant.id && c.active)
      : [];

    const posEnabled = isBranchPosEnabled(restaurant, branch);
    const webOrderingEnabled = isBranchWebOrderingEnabled(restaurant, branch);
    const resolvedReceipt = resolveReceiptSettings(restaurant);

    const safeBranch = {
      id: branch.id,
      restaurantId: branch.restaurantId,
      name: branch.name,
      code: branch.code,
      city: branch.city,
      address: branch.address,
      phone: branch.phone,
      orderingEnabled: branch.orderingEnabled,
      posEnabled,
      dineInEnabled: branchDineInEnabled,
      webOrderingEnabled,
      checkoutAuthMode: branch.checkoutAuthMode || 'guest',
      taxName: branch.taxName || 'GST',
      taxRate: branch.taxRate,
      codTaxRate: branch.codTaxRate ?? branch.taxRate,
      onlineTaxRate: branch.onlineTaxRate ?? branch.taxRate,
      deliveryCharge: branch.deliveryCharge,
      receiptTemplateId: branch.receiptTemplateId || resolvedReceipt.defaultTemplateId,
      defaultPrepMinutes: branch.defaultPrepMinutes,
      openingHours: branch.openingHours,
      requireOpeningCash: branch.requireOpeningCash !== false,
      openStatus: isBranchOpenNow(branch, restaurant),
      printers: branch.printers,
    };

    const posCategories = posEnabled
      ? db.state.posCategories
          .filter((c) => c.restaurantId === restaurant.id && c.active)
          .sort((a, b) => a.sortOrder - b.sortOrder)
      : [];
    const posMenuItems = posEnabled
      ? getEligiblePosMenuItemsForBranch(restaurant.id, branch.id)
      : [];
    const visibleDeals = db.state.deals.filter(
      (d) =>
        d.restaurantId === restaurant.id &&
        (!d.branchId || d.branchId === branch.id)
    );
    const posDiscounts = posEnabled
      ? db.state.discounts.filter(
          (d) =>
            d.restaurantId === restaurant.id &&
            d.active &&
            (d.applyScope || 'both') !== 'website' &&
            (d.branchIds.length === 0 || d.branchIds.includes(branch.id))
        )
      : [];
    const riders = db.state.users
      .filter((u) => !u.archived && u.branchId === branch.id && isRiderUser(u))
      .map((u) => ({
        id: u.id,
        userCode: u.userCode,
        name: u.name,
        username: u.username,
        email: u.email,
        designationName: u.designationName || 'Rider',
        disabled: u.disabled,
      }));
    const designations = db.state.designations
      .filter((d) => d.restaurantId === restaurant.id)
      .map((d) => ({ id: d.id, name: d.name }));
    const todayBranchMetrics = computeSalesChannelMetrics(
      branchOrders.filter((o) => toPakistanDateStr(o.createdAt) === todayStr)
    );
    const monthBranchMetrics = computeSalesChannelMetrics(
      branchOrders.filter((o) => toPakistanDateStr(o.createdAt).startsWith(monthPrefix))
    );
    const deliveryLocations = db.state.deliveryLocations.filter(
      (l) => l.restaurantId === restaurant.id && l.branchId === branch.id
    );

    const statusCounts = [
      { label: 'Pending / Active', value: branchOrders.filter((o) => !['delivered', 'completed', 'rejected'].includes(o.status)).length },
      { label: 'Completed', value: branchOrders.filter((o) => o.status === 'delivered' || o.status === 'completed').length },
      { label: 'Rejected', value: branchOrders.filter((o) => o.status === 'rejected').length },
    ];

    const mgrPayload = {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        slug: restaurant.slug,
        orderingEnabled: restaurant.orderingEnabled,
        suspended: restaurant.suspended,
        dineInEnabled: branchDineInEnabled,
        taxInclusive: restaurant.taxInclusive,
        permissions: restaurant.permissions,
        theme: restaurant.theme,
      },
      branch: safeBranch,
      posEnabled,
      dineInEnabled: branchDineInEnabled,
      webOrderingEnabled,
      posCategories,
      posMenuItems,
      posDiscounts,
      deals: visibleDeals,
      deliveryLocations,
      riders,
      designations,
      receiptSettings: resolvedReceipt,
      maintenanceInfo: getEffectiveMaintenanceState(),
      consoleThemeConfig:
        restaurant.consoleThemeConfig || db.state.platformSettings.consoleThemeConfig,
      todayStr,
      shiftSummary,
      cashDeposits,
      branchSalesBreakdown: {
        today: todayBranchMetrics,
        month: monthBranchMetrics,
      },
      summary: {
        dailyOrdersCount: countedToday.length,
        monthlyOrdersCount: countedMonth.length,
        pendingOrdersCount: branchOrders.filter((o) => o.status === 'received').length,
        preparingOrdersCount: branchOrders.filter((o) => o.status === 'preparing' || o.status === 'accepted').length,
        readyOrdersCount: branchOrders.filter((o) => o.status === 'ready' || o.status === 'ready_for_pickup').length,
        completedTodayCount: countedToday.filter((o) => o.status === 'delivered' || o.status === 'completed').length,
        bestSellers,
        statusCounts,
      },
      orders: stripOrdersTransactionUuid(branchOrders),
      kdsOrders,
      attendanceDate,
      attendanceEmployees,
      attendanceRecords,
      categories,
      menuItems,
      addonGroups,
      overrides,
      staff,
      tables,
      floors,
      reservations,
      loyaltyEnabled,
      loyaltyCampaigns,
    };
    await cacheStore.setJson('manager', mgrCacheKey, mgrPayload, 10);
    res.json(mgrPayload);
  });

  // POS Quote (Authoritative Server-Side Pricing & POS Discounts)
  const posQuoteSchema = z.object({
    orderType: z.enum(['dine_in', 'pickup', 'delivery']),
    paymentChannel: z.enum(['cash', 'card', 'qr', 'bank_transfer']).default('cash'),
    deliveryLocationId: z.string().optional(),
    couponCode: z.string().trim().max(30).optional(),
    customerMobile: z.string().trim().max(30).optional(),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          variationId: z.string().optional(),
          quantity: z.number().int().min(1).max(99),
          notes: z.string().trim().max(200).optional(),
        })
      )
      .min(1),
  });

  router.post(
    '/manager/pos/quote',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!hasPermission(user, 'pos:use')) {
        res.status(403).json({ error: 'You do not have permission to access the POS terminal.' });
        return;
      }
      const restaurant = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
      const branch = db.state.branches.find((b) => b.id === user.branchId && b.restaurantId === user.restaurantId);
      if (!restaurant || !branch) {
        res.status(404).json({ error: 'Restaurant or branch not found.' });
        return;
      }
      if (!isBranchPosEnabled(restaurant, branch)) {
        res.status(403).json({ error: 'POS module is currently disabled for this branch.' });
        return;
      }
      const parsed = posQuoteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POS quote request.' });
        return;
      }
      const { orderType, paymentChannel, deliveryLocationId, couponCode, customerMobile, items } = parsed.data;
      const paymentMethod =
        paymentChannel === 'cash'
          ? orderType === 'delivery'
            ? 'cash_on_delivery'
            : 'pay_at_pickup'
          : 'online_payment';
      const deliveryLocation =
        orderType === 'delivery' && deliveryLocationId
          ? db.state.deliveryLocations.find(
              (l) => l.id === deliveryLocationId && l.branchId === branch.id
            )
          : undefined;

      try {
        const totals = calculateOrderTotalsServer({
          restaurant,
          branch,
          orderType,
          orderSource: 'pos',
          paymentMethod,
          deliveryLocation,
          itemsInput: items.map((i) => ({ ...i, addonIds: [] })),
          menuItems: [],
          posMenuItems: getEligiblePosMenuItemsForBranch(restaurant.id, branch.id),
          addonGroups: [],
          branchOverrides: [],
          discounts: db.state.discounts,
          couponCode,
          customerMobile,
          previousOrders: db.state.orders,
        });
        res.json({ quote: totals });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to calculate POS quote.' });
      }
    }
  );

  const posCreateOrderSchema = z.object({
    orderType: z.enum(['dine_in', 'pickup', 'delivery']),
    tableNumber: z.string().trim().max(30).optional(),
    paymentChannel: z.enum(['cash', 'card', 'qr', 'bank_transfer']),
    cashTendered: z.number().min(0).max(10_000_000).optional(),
    deliveryLocationId: z.string().optional(),
    couponCode: z.string().trim().max(30).optional(),
    customer: z
      .object({
        fullName: z.string().trim().max(100).optional(),
        mobile: z.string().trim().max(30).optional(),
        deliveryArea: z.string().trim().max(120).optional(),
        deliveryAddress: z.string().trim().max(250).optional(),
        notes: z.string().trim().max(300).optional(),
      })
      .optional(),
    items: z
      .array(
        z.object({
          itemId: z.string().min(1),
          variationId: z.string().optional(),
          quantity: z.number().int().min(1).max(99),
          notes: z.string().trim().max(200).optional(),
        })
      )
      .min(1),
  });

  router.post(
    '/manager/pos/orders',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!hasPermission(user, 'pos:use')) {
        res.status(403).json({ error: 'You do not have permission to create POS orders.' });
        return;
      }
      const restaurant = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
      const branch = db.state.branches.find((b) => b.id === user.branchId && b.restaurantId === user.restaurantId);
      if (!restaurant || !branch) {
        res.status(404).json({ error: 'Restaurant or branch not found.' });
        return;
      }
      if (!isBranchPosEnabled(restaurant, branch)) {
        res.status(403).json({ error: 'POS module is currently disabled for this branch.' });
        return;
      }
      const gate = assertBranchShiftOpenForOps(branch.id);
      if (!gate.ok) {
        res.status(gate.status).json({ error: gate.error, code: gate.code });
        return;
      }

      const parsed = posCreateOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid POS order details.' });
        return;
      }
      const {
        orderType,
        tableNumber,
        paymentChannel,
        cashTendered,
        deliveryLocationId,
        couponCode,
        customer,
        items,
      } = parsed.data;

      // Payment rules by POS order type
      if (orderType === 'delivery') {
        if (paymentChannel !== 'cash' && paymentChannel !== 'bank_transfer') {
          res.status(400).json({
            error: 'POS Delivery orders support Cash on Delivery or Online Bank Transfer.',
          });
          return;
        }
      } else {
        if (!['cash', 'card', 'qr'].includes(paymentChannel)) {
          res.status(400).json({
            error: 'Dine-in and Takeaway POS orders support Cash, Card, or QR Code payments.',
          });
          return;
        }
      }

      // Customer validation rules by POS order type
      const rawName = (customer?.fullName || '').trim();
      const rawMobile = (customer?.mobile || '').trim();
      const rawAddress = (customer?.deliveryAddress || '').trim();
      if (orderType === 'delivery') {
        if (rawName.length < 2) {
          res.status(400).json({ error: 'Customer name is required for POS delivery orders.' });
          return;
        }
        if (rawMobile.length < 7) {
          res.status(400).json({ error: 'Customer phone number is required for POS delivery orders.' });
          return;
        }
        if (rawAddress.length < 5) {
          res.status(400).json({ error: 'Delivery address is required for POS delivery orders.' });
          return;
        }
      }

      const finalCustomerName = rawName || 'Walk-in customer';
      const finalCustomerMobile = rawMobile || 'Walk-in';

      const deliveryLocation =
        orderType === 'delivery' && deliveryLocationId
          ? db.state.deliveryLocations.find(
              (l) => l.id === deliveryLocationId && l.branchId === branch.id
            )
          : undefined;

      const paymentMethod =
        paymentChannel === 'cash'
          ? orderType === 'delivery'
            ? 'cash_on_delivery'
            : 'pay_at_pickup'
          : 'online_payment';

      let totals;
      try {
        totals = calculateOrderTotalsServer({
          restaurant,
          branch,
          orderType,
          orderSource: 'pos',
          paymentMethod,
          deliveryLocation,
          itemsInput: items.map((i) => ({ ...i, addonIds: [] })),
          menuItems: [],
          posMenuItems: getEligiblePosMenuItemsForBranch(restaurant.id, branch.id),
          addonGroups: [],
          branchOverrides: [],
          discounts: db.state.discounts,
          couponCode,
          customerMobile: rawMobile || undefined,
          previousOrders: db.state.orders,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to compute POS totals.' });
        return;
      }

      let recordedCashTendered: number | undefined;
      let changeDue: number | undefined;
      if (paymentChannel === 'cash' && orderType !== 'delivery') {
        const tendered =
          typeof cashTendered === 'number' && !Number.isNaN(cashTendered)
            ? Math.round(cashTendered)
            : totals.finalTotal;
        if (tendered < totals.finalTotal) {
          res.status(400).json({
            error: `Cash tendered (Rs. ${tendered}) cannot be less than total Rs. ${totals.finalTotal}.`,
          });
          return;
        }
        recordedCashTendered = tendered;
        changeDue = Math.round(tendered - totals.finalTotal);
      }

      let tracker = db.state.orderPrefixTrackers.find((t) => t.restaurantId === restaurant.id);
      if (!tracker) {
        tracker = { restaurantId: restaurant.id, currentPrefix: 'A', usedNumbers: [] };
        db.state.orderPrefixTrackers.push(tracker);
      }
      const existingNums = new Set(tracker.usedNumbers);
      const genNum = generateUniqueOrderNumber(
        existingNums,
        tracker.currentPrefix,
        db.state.platformSettings.orderIdSwitchThresholdPct || 90
      );
      tracker.currentPrefix = genNum.nextPrefix;
      tracker.usedNumbers.push(genNum.orderNumber);

      if (totals.discountId) {
        const usedDisc = db.state.discounts.find((d) => d.id === totals.discountId);
        if (usedDisc) usedDisc.usageCount += 1;
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const prepMinutes = branch.defaultPrepMinutes || 20;
      const nextInternalId =
        db.state.orders.reduce((max, o) => Math.max(max, o.internalId || 0), 0) + 1;

      const order: Order = {
        internalId: nextInternalId,
        id: generateId('ord'),
        transactionUuid: crypto.randomUUID(),
        restaurantId: restaurant.id,
        branchId: branch.id,
        orderNumber: genNum.orderNumber,
        receiptToken: generateReceiptToken(),
        orderType,
        source: 'pos',
        bookedByUserId: user.id,
        bookedByName: user.name,
        bookedByRole: formatPosActorRole(user.role, user.designationName),
        bookedByUserCode: user.userCode,
        tableNumber: orderType === 'dine_in' && tableNumber ? tableNumber : undefined,
        status: 'preparing',
        paymentMethod,
        paymentChannel,
        paymentStatus: orderType === 'delivery' && paymentChannel === 'cash' ? 'pending' : 'paid',
        cashTendered: recordedCashTendered,
        changeDue,
        customer: {
          fullName: finalCustomerName,
          mobile: finalCustomerMobile,
          deliveryArea:
            orderType === 'delivery'
              ? deliveryLocation?.areaName || customer?.deliveryArea || undefined
              : undefined,
          deliveryAddress: orderType === 'delivery' ? rawAddress : undefined,
          notes: customer?.notes?.trim() || undefined,
        },
        items: totals.lines,
        preDiscountTotal: totals.preDiscountTotal,
        discountName: totals.discountName,
        discountCode: totals.discountCode,
        discountAmount: totals.discountAmount,
        deliveryLocationId: deliveryLocation?.id,
        deliveryCharge: totals.deliveryCharge,
        taxName: totals.taxName,
        taxRate: totals.taxRate,
        taxInclusive: totals.taxInclusive,
        taxAmount: totals.taxAmount,
        finalTotal: totals.finalTotal,
        estimatedPrepMinutes: prepMinutes,
        acceptedAt: nowIso,
        estimatedReadyAt: new Date(now.getTime() + prepMinutes * 60000).toISOString(),
        statusHistory: [
          {
            status: 'preparing',
            at: nowIso,
            byUserId: user.id,
            byUserName: user.name,
            note: `Created via POS (${orderType.replace('_', ' ')})`,
          },
        ],
        printedCount: 0,
        createdAt: nowIso,
      };

      db.state.orders.unshift(order);
      db.save();

      db.appendLog({
        userId: user.id,
        userName: user.name,
        userCode: user.userCode,
        role: user.role,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        branchId: branch.id,
        branchName: branch.name,
        relatedOrderId: order.id,
        action: 'POS_ORDER_CREATED',
        newValue: `${order.orderNumber} · ${orderType} · ${paymentChannel.toUpperCase()} · PKR ${order.finalTotal}`,
        ipAddress: getClientIp(req),
      });

      const safeOrder = stripOrderTransactionUuid(order);
      io.to(`branch:${branch.id}`).emit('order:created', safeOrder);
      io.to(`branch:${branch.id}`).emit('kds:updated', {
        branchId: branch.id,
        orderId: order.id,
        status: order.status,
      });
      io.to(`restaurant:${restaurant.id}`).emit('order:created', safeOrder);

      res.status(201).json({ order: safeOrder });
    }
  );

  // Branch Riders Management (Manager only; riders are staff with designation "Rider")
  router.get('/manager/riders', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const branchId = req.user!.branchId!;
    const riders = db.state.users
      .filter((u) => !u.archived && u.branchId === branchId && isRiderUser(u))
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        username: u.username,
        designationName: u.designationName || 'Rider',
        disabled: u.disabled,
        createdAt: u.createdAt,
      }));
    res.json({ riders });
  });

  router.post('/manager/riders', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const schema = z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email(),
      username: z.string().trim().min(3).max(40),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid rider details.' });
      return;
    }
    if (
      db.state.users.some(
        (u) => !u.archived && u.username.toLowerCase() === parsed.data.username.toLowerCase()
      )
    ) {
      res.status(409).json({ error: 'Username already taken.' });
      return;
    }

    let riderDes = db.state.designations.find(
      (d) => d.restaurantId === user.restaurantId && d.name.trim().toLowerCase() === 'rider'
    );
    if (!riderDes) {
      riderDes = {
        id: generateId('des'),
        restaurantId: user.restaurantId!,
        name: 'Rider',
        defaultMonthlySalary: 28000,
        createdAt: new Date().toISOString(),
      };
      db.state.designations.push(riderDes);
    }

    const tempPassword = generateOneTimePassword(10);
    const riderUser: User = {
      id: generateId('usr'),
      userCode: nextUserCode(),
      name: parsed.data.name,
      email: parsed.data.email,
      username: parsed.data.username,
      role: 'staff',
      restaurantId: user.restaurantId,
      branchId: user.branchId,
      designationId: riderDes.id,
      designationName: 'Rider',
      monthlyBaseSalary: riderDes.defaultMonthlySalary,
      passwordHash: hashPassword(tempPassword),
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: new Date().toISOString(),
      staffPermissions: {
        canAcceptOrders: false,
        canUpdateStatus: true,
        canPrintSlips: false,
        canAccessKds: false,
        canViewLoyalty: false,
        canRedeemRewards: false,
        canSubmitCashDeposit: false,
        canOpenBranchShift: false,
        canUsePos: false,
        canRefundPos: false,
      },
    };
    db.state.users.push(riderUser);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId);
    const br = db.state.branches.find((b) => b.id === user.branchId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'manager',
      restaurantId: user.restaurantId,
      restaurantName: rest?.name,
      branchId: user.branchId,
      branchName: br?.name,
      action: 'RIDER_CREATED',
      newValue: `${riderUser.name} (${riderUser.username})`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      rider: { ...toPublicUser(riderUser), monthlyBaseSalary: undefined },
      temporaryPassword: tempPassword,
    });
  });

  // Shift Opening (Single immutable entry per business date)
  router.post('/manager/shift/open', requireAuth(['manager', 'staff']), async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'shift:open')) {
      res.status(403).json({ error: 'You do not have permission to open the daily branch shift.' });
      return;
    }
    const branch = db.state.branches.find((b) => b.id === user.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const restForHours = db.state.restaurants.find((r) => r.id === branch.restaurantId && !r.archived);
    if (restForHours) {
      const hoursCheck = isBranchOpenNow(branch, restForHours);
      if (!hoursCheck.isOpen) {
        res.status(403).json({
          code: 'BRANCH_OUTSIDE_HOURS',
          error: `Branch shift cannot be opened outside operating hours (${formatTime12h(hoursCheck.openTime)} – ${formatTime12h(hoursCheck.closeTime)}).`,
        });
        return;
      }
    }
    const schema = z.object({
      openingCash: z.number().min(0, 'Opening cash cannot be negative.').max(50_000_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid opening cash amount.' });
      return;
    }

    const { todayStr, shift: existing } = getTodayBranchShift(branch.id);
    if (existing) {
      res.status(409).json({
        error: `Opening cash for ${todayStr} was already submitted (${existing.status === 'closed' ? 'day is closed' : 'shift already open'}) and cannot be re-entered.`,
      });
      return;
    }

    const session: BranchShiftSession = {
      id: generateId('shf'),
      restaurantId: branch.restaurantId,
      branchId: branch.id,
      businessDate: todayStr,
      status: 'open',
      openingCash: Math.round(parsed.data.openingCash),
      openedAt: new Date().toISOString(),
      openedByUserId: user.id,
      openedByName: user.name,
    };
    db.state.branchShifts.unshift(session);

    // Auto-generate unique 3-digit PIN for each active dine-in table when opening morning shift
    const usedPins = new Set<string>();
    const branchTables = db.state.dineInTables.filter((t) => t.branchId === branch.id && t.active);
    branchTables.forEach((tbl) => {
      tbl.dailyCode = generateUniqueBranchPin(branch.id, usedPins);
      tbl.pinActive = true;
    });
    db.save();
    await cacheStore.invalidateAllDataCaches();

    const rest = db.state.restaurants.find((r) => r.id === branch.restaurantId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: user.role,
      restaurantId: branch.restaurantId,
      restaurantName: rest?.name,
      branchId: branch.id,
      branchName: branch.name,
      action: 'BRANCH_SHIFT_OPENED',
      newValue: `${todayStr} opening drawer logged (${branchTables.length} table PINs generated)`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });

    const shiftSummary = sanitizeShiftForManager(session, todayStr);
    io.to(`branch:${branch.id}`).emit('shift:updated', shiftSummary);
    io.to(`branch:${branch.id}`).emit('tables:updated', { branchId: branch.id, tables: branchTables });
    io.to(`restaurant:${branch.restaurantId}`).emit('shift:updated', { branchId: branch.id, businessDate: todayStr, status: 'open' });

    res.status(201).json({ ok: true, shiftSummary, tables: branchTables });
  });

  // Blind End-of-Day Closing (Manager only — calculates reconciliation secretly for Boss, leaks ZERO expected numbers)
  router.post('/manager/shift/close', requireAuth(['manager']), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const branch = db.state.branches.find((b) => b.id === user.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const schema = z.object({
      actualPhysicalCash: z.number().min(0, 'Enter physical drawer cash count.').max(100_000_000),
      notes: z.string().trim().max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid closing cash amount.' });
      return;
    }

    const { todayStr, shift } = getTodayBranchShift(branch.id);
    if (!shift) {
      res.status(409).json({ error: 'Open today’s branch shift before closing the business day.' });
      return;
    }
    if (shift.status === 'closed') {
      res.status(409).json({ error: `Business day ${todayStr} is already closed and locked.` });
      return;
    }

    const dayOrders = db.state.orders.filter(
      (o) => !o.archived && o.branchId === branch.id && toPakistanDateStr(o.createdAt) === todayStr
    );
    shift.closing = buildShiftClosingReconciliation({
      shift,
      dayOrders,
      actualPhysicalCash: parsed.data.actualPhysicalCash,
      closedBy: user,
      notes: parsed.data.notes,
    });
    shift.status = 'closed';

    // Auto-reset and invalidate all 3-digit table PINs when closing the branch session at night
    const branchTables = db.state.dineInTables.filter((t) => t.branchId === branch.id);
    branchTables.forEach((tbl) => {
      tbl.dailyCode = '';
      tbl.pinActive = false;
    });
    db.save();
    await cacheStore.invalidateAllDataCaches();

    const rest = db.state.restaurants.find((r) => r.id === branch.restaurantId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: user.role,
      restaurantId: branch.restaurantId,
      restaurantName: rest?.name,
      branchId: branch.id,
      branchName: branch.name,
      action: 'BRANCH_BLIND_CLOSE_SUBMITTED',
      newValue: `${todayStr} physical drawer PKR ${shift.closing.actualPhysicalCash} submitted (${branchTables.length} table PINs reset)`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });

    const shiftSummary = sanitizeShiftForManager(shift, todayStr);
    io.to(`branch:${branch.id}`).emit('shift:updated', shiftSummary);
    io.to(`branch:${branch.id}`).emit('tables:updated', { branchId: branch.id, tables: branchTables });
    io.to(`restaurant:${branch.restaurantId}`).emit('branch:closed', {
      branchId: branch.id,
      businessDate: todayStr,
      shift,
    });

    res.json({ ok: true, shiftSummary, tables: branchTables });
  });

  // Cash Deposit Log (accessible even when day is closed)
  router.get('/manager/cash-deposits', requireAuth(['manager', 'staff']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'cash_deposit:submit')) {
      res.status(403).json({ error: 'You do not have permission to view cash deposit submissions.' });
      return;
    }
    const deposits = db.state.cashDeposits
      .filter((d) => d.branchId === user.branchId)
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
    res.json({ cashDeposits: deposits });
  });

  router.post('/manager/cash-deposits', requireAuth(['manager', 'staff']), async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'cash_deposit:submit')) {
      res.status(403).json({ error: 'You do not have permission to submit cash deposits.' });
      return;
    }
    const branch = db.state.branches.find((b) => b.id === user.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }

    const schema = z.object({
      businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      depositedAmount: z.number().positive('Deposit amount must be positive.').max(100_000_000),
      depositReference: z.string().trim().max(120).optional(),
      notifyWhatsapp: z.boolean().default(false),
      slipImage: z
        .object({
          filename: z.string().min(1).max(200),
          mimeType: z.string().min(1).max(80),
          dataBase64: z.string().min(10).max(5_500_000),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deposit payload.' });
      return;
    }

    let slipImageUrl: string | undefined;
    if (parsed.data.slipImage) {
      try {
        const saved = saveValidatedImageUpload({
          scope: 'deposits',
          tenantFolder: branch.restaurantId,
          filename: parsed.data.slipImage.filename,
          mimeType: parsed.data.slipImage.mimeType,
          dataBase64: parsed.data.slipImage.dataBase64,
        });
        slipImageUrl = saved.relativeUrl;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid slip image.' });
        return;
      }
    }

    const matchedShift = db.state.branchShifts.find(
      (s) => s.branchId === branch.id && s.businessDate === parsed.data.businessDate
    );

    const entry: CashDepositEntry = {
      id: generateId('dep'),
      restaurantId: branch.restaurantId,
      branchId: branch.id,
      shiftId: matchedShift?.id,
      businessDate: parsed.data.businessDate,
      depositedAmount: Math.round(parsed.data.depositedAmount),
      depositReference: parsed.data.depositReference || undefined,
      slipImageUrl,
      submittedAt: new Date().toISOString(),
      submittedByUserId: user.id,
      submittedByName: user.name,
      submittedByRole: user.role,
      bossVerifiedStatus: 'pending',
    };

    if (parsed.data.notifyWhatsapp) {
      const waConfig = db.state.whatsappConfigs.find((w) => w.restaurantId === branch.restaurantId);
      const bossUser = db.state.users.find(
        (u) => !u.archived && u.restaurantId === branch.restaurantId && u.role === 'boss'
      );
      if (waConfig && waConfig.status === 'connected') {
        const sendRes = await dispatchWhatsAppMessage({
          config: waConfig,
          toMobile: waConfig.senderPhoneNumber || bossUser?.email || '+923000000000',
          branchId: branch.id,
          messageType: 'deposit_notice',
          text: `Cash Deposit Logged (${branch.name}, ${entry.businessDate}): PKR ${entry.depositedAmount.toLocaleString()} submitted by ${user.name}${entry.depositReference ? ` (Ref: ${entry.depositReference})` : ''}.`,
          outbox: db.state.whatsappOutbox,
        });
        entry.whatsappSent = sendRes.ok;
      }
    }

    db.state.cashDeposits.unshift(entry);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === branch.restaurantId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: user.role,
      restaurantId: branch.restaurantId,
      restaurantName: rest?.name,
      branchId: branch.id,
      branchName: branch.name,
      action: 'CASH_DEPOSIT_LOGGED',
      newValue: `${entry.businessDate}: PKR ${entry.depositedAmount}`,
      ipAddress: getClientIp(req),
      protectedRetention: true,
    });

    io.to(`branch:${branch.id}`).emit('deposit:created', entry);
    io.to(`restaurant:${branch.restaurantId}`).emit('deposit:created', entry);
    res.status(201).json({ deposit: entry });
  });

  // Daily Attendance (Manager marks all branch employees + self; locked once payroll finalized)
  router.get('/manager/attendance', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const date =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getPakistanNow().dateStr;
    const employees = db.state.users
      .filter(
        (u) =>
          !u.archived &&
          !u.disabled &&
          u.branchId === user.branchId &&
          (u.role === 'manager' || u.role === 'staff')
      )
      .map((u) => ({
        id: u.id,
        name: u.name,
        username: u.username,
        role: u.role,
        designationName: u.designationName || (u.role === 'manager' ? 'Branch Manager' : 'Staff'),
      }));
    const records = db.state.attendanceRecords.filter(
      (a) => a.branchId === user.branchId && a.businessDate === date
    );
    res.json({ date, employees, records });
  });

  router.get('/manager/attendance/monthly', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const todayStr = getPakistanNow().dateStr;
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : todayStr.slice(0, 7);
    const grid = buildMonthlyAttendanceGrid({
      restaurantId: user.restaurantId!,
      branchId: user.branchId!,
      month,
      users: db.state.users,
      attendanceRecords: db.state.attendanceRecords,
    });
    res.json(grid);
  });

  router.post('/manager/attendance', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const branch = db.state.branches.find((b) => b.id === user.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const schema = z.object({
      businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      entries: z
        .array(
          z.object({
            employeeId: z.string().min(1),
            status: z.enum(['present', 'absent', 'excused_leave', 'half_day', 'late']),
            note: z.string().trim().max(160).optional(),
          })
        )
        .min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance submission.' });
      return;
    }

    const { businessDate, entries } = parsed.data;
    const monthPrefix = businessDate.slice(0, 7);
    const updated: typeof db.state.attendanceRecords = [];

    for (const item of entries) {
      const emp = db.state.users.find(
        (u) =>
          !u.archived &&
          u.id === item.employeeId &&
          u.branchId === branch.id &&
          (u.role === 'manager' || u.role === 'staff')
      );
      if (!emp) {
        res.status(403).json({ error: `Employee ${item.employeeId} does not belong to your branch.` });
        return;
      }
      const payrollLocked = db.state.payrollEntries.some(
        (p) => p.restaurantId === branch.restaurantId && p.month === monthPrefix && p.employeeId === emp.id && p.finalized
      );
      if (payrollLocked) {
        res.status(403).json({
          error: `Attendance for ${emp.name} in ${monthPrefix} is locked because monthly payroll is finalized.`,
        });
        return;
      }

      let rec = db.state.attendanceRecords.find(
        (a) => a.branchId === branch.id && a.employeeId === emp.id && a.businessDate === businessDate
      );
      if (!rec) {
        rec = {
          id: generateId('att'),
          restaurantId: branch.restaurantId,
          branchId: branch.id,
          employeeId: emp.id,
          employeeName: emp.name,
          employeeRole: emp.role,
          businessDate,
          status: item.status as AttendanceStatus,
          note: item.note || undefined,
          finalized: false,
          markedByUserId: user.id,
          markedByName: user.name,
          updatedAt: new Date().toISOString(),
        };
        db.state.attendanceRecords.push(rec);
      } else {
        if (rec.finalized) {
          res.status(403).json({ error: `Attendance record for ${emp.name} on ${businessDate} is locked.` });
          return;
        }
        rec.status = item.status as AttendanceStatus;
        rec.note = item.note || undefined;
        rec.markedByUserId = user.id;
        rec.markedByName = user.name;
        rec.updatedAt = new Date().toISOString();
      }
      updated.push(rec);
    }

    db.save();
    io.to(`restaurant:${branch.restaurantId}`).emit('attendance:updated', {
      branchId: branch.id,
      businessDate,
    });
    res.json({ ok: true, businessDate, records: updated });
  });

  // Kitchen Display System (KDS) — Strictly price-free!
  router.get('/manager/kds', requireAuth(['manager', 'staff']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'kds:view')) {
      res.status(403).json({ error: 'Your account does not have KDS access permission.' });
      return;
    }
    const queue = db.state.orders
      .filter(
        (o) =>
          !o.archived &&
          o.branchId === user.branchId &&
          (o.status === 'preparing' || o.status === 'accepted')
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(serializeOrderForKds);
    res.json({ kdsOrders: queue });
  });

  router.post('/manager/kds/:orderId/ready', requireAuth(['manager', 'staff']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'kds:mark_ready')) {
      res.status(403).json({ error: 'Your account does not have permission to mark KDS orders ready.' });
      return;
    }
    const gate = assertBranchShiftOpenForOps(user.branchId!);
    if (!gate.ok) {
      res.status(gate.status).json({ error: gate.error, code: gate.code });
      return;
    }

    let updatedOrder: Order | null = null;
    try {
      updatedOrder = db.transaction((draft) => {
        const order = draft.orders.find(
          (o) => !o.archived && o.id === req.params.orderId && o.branchId === user.branchId
        );
        if (!order) {
          throw Object.assign(new Error('Order not found in your branch.'), { status: 404 });
        }
        if (order.status !== 'preparing' && order.status !== 'accepted') {
          throw Object.assign(
            new Error(`Order ${order.orderNumber} is already "${order.status}" and cannot be marked Ready again.`),
            { status: 409 }
          );
        }
        const nowIso = new Date().toISOString();
        order.status = 'ready';
        order.readyAt = nowIso;
        order.statusHistory.push({
          status: 'ready',
          at: nowIso,
          byUserId: user.id,
          byUserName: user.name,
          note: 'Kitchen marked Ready via KDS',
        });
        return order;
      });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'KDS update failed.' });
      return;
    }

    const rest = db.state.restaurants.find((r) => r.id === updatedOrder!.restaurantId);
    const br = db.state.branches.find((b) => b.id === updatedOrder!.branchId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: user.role,
      restaurantId: rest?.id,
      restaurantName: rest?.name,
      branchId: br?.id,
      branchName: br?.name,
      action: 'KDS_ORDER_MARKED_READY',
      oldValue: 'preparing',
      newValue: `${updatedOrder.orderNumber} -> ready`,
      ipAddress: getClientIp(req),
    });

    const safeUpdated = stripOrderTransactionUuid(updatedOrder);
    io.to(`branch:${updatedOrder.branchId}`).emit('order:updated', safeUpdated);
    io.to(`branch:${updatedOrder.branchId}`).emit('kds:updated', {
      branchId: updatedOrder.branchId,
      orderId: updatedOrder.id,
      status: updatedOrder.status,
    });
    io.to(`receipt:${updatedOrder.receiptToken}`).emit('order:updated', safeUpdated);

    res.json({ order: safeUpdated });
  });

  router.get('/manager/orders/search', requireAuth(['manager', 'staff']), (req: AuthedRequest, res) => {
    const branchId = req.user!.branchId!;
    const q = String(req.query.q || '');
    const matches = db.state.orders.filter(
      (o) => !o.archived && o.branchId === branchId && (!q.trim() || matchesOrderNumber(o.orderNumber, q))
    );
    res.json({ orders: stripOrdersTransactionUuid(matches.slice(0, 40)) });
  });

  router.post(
    '/manager/orders/:orderId/accept',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (user.role === 'staff' && !user.staffPermissions?.canAcceptOrders) {
        res.status(403).json({ error: 'Your staff account does not have permission to accept orders.' });
        return;
      }
      const gate = assertBranchShiftOpenForOps(user.branchId!);
      if (!gate.ok) {
        res.status(gate.status).json({ error: gate.error, code: gate.code });
        return;
      }
      const order = db.state.orders.find(
        (o) => !o.archived && o.id === req.params.orderId && o.branchId === user.branchId
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found in your branch.' });
        return;
      }
      if (order.status !== 'received') {
        res.status(400).json({ error: 'Only received orders can be accepted.' });
        return;
      }
      const prepMinutes = Math.min(
        180,
        Math.max(5, Number(req.body?.prepMinutes) || order.estimatedPrepMinutes || 30)
      );
      const now = new Date();
      order.status = 'preparing';
      order.acceptedAt = now.toISOString();
      order.estimatedPrepMinutes = prepMinutes;
      order.estimatedReadyAt = new Date(now.getTime() + prepMinutes * 60000).toISOString();
      order.statusHistory.push({
        status: 'preparing',
        at: now.toISOString(),
        byUserId: user.id,
        byUserName: user.name,
        note: `Accepted & sent to Kitchen (${prepMinutes} mins)`,
      });
      db.save();

      const rest = db.state.restaurants.find((r) => r.id === order.restaurantId);
      const br = db.state.branches.find((b) => b.id === order.branchId);
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'ORDER_ACCEPTED_TO_KDS',
        oldValue: 'received',
        newValue: `${order.orderNumber} (${prepMinutes}m)`,
        ipAddress: getClientIp(req),
      });

      const safeAccepted = stripOrderTransactionUuid(order);
      io.to(`branch:${order.branchId}`).emit('order:updated', safeAccepted);
      io.to(`branch:${order.branchId}`).emit('kds:updated', {
        branchId: order.branchId,
        orderId: order.id,
        status: order.status,
      });
      io.to(`receipt:${order.receiptToken}`).emit('order:updated', safeAccepted);

      res.json({ order: safeAccepted });
    }
  );

  router.post(
    '/manager/orders/:orderId/reject',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (user.role === 'staff' && !user.staffPermissions?.canAcceptOrders) {
        res.status(403).json({ error: 'Your staff account cannot reject orders.' });
        return;
      }
      const gate = assertBranchShiftOpenForOps(user.branchId!);
      if (!gate.ok) {
        res.status(gate.status).json({ error: gate.error, code: gate.code });
        return;
      }
      const order = db.state.orders.find(
        (o) => !o.archived && o.id === req.params.orderId && o.branchId === user.branchId
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found in your branch.' });
        return;
      }
      if (order.status === 'delivered' || order.status === 'completed' || order.status === 'rejected') {
        res.status(400).json({ error: 'Completed or rejected orders cannot be modified.' });
        return;
      }
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 200)
          : 'Item unavailable at branch';
      const oldStatus = order.status;
      order.status = 'rejected';
      order.rejectionReason = reason;
      order.statusHistory.push({
        status: 'rejected',
        at: new Date().toISOString(),
        byUserId: user.id,
        byUserName: user.name,
        note: reason,
      });
      db.save();

      const rest = db.state.restaurants.find((r) => r.id === order.restaurantId);
      const br = db.state.branches.find((b) => b.id === order.branchId);
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'ORDER_REJECTED',
        oldValue: oldStatus,
        newValue: `${order.orderNumber}: ${reason}`,
        ipAddress: getClientIp(req),
      });

      const safeRejected = stripOrderTransactionUuid(order);
      io.to(`branch:${order.branchId}`).emit('order:updated', safeRejected);
      io.to(`branch:${order.branchId}`).emit('kds:updated', { branchId: order.branchId, orderId: order.id });
      io.to(`receipt:${order.receiptToken}`).emit('order:updated', safeRejected);

      res.json({ order: safeRejected });
    }
  );

  router.post(
    '/manager/orders/:orderId/status',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (user.role === 'staff' && !user.staffPermissions?.canUpdateStatus) {
        res.status(403).json({ error: 'Your staff account cannot update order status.' });
        return;
      }
      const gate = assertBranchShiftOpenForOps(user.branchId!);
      if (!gate.ok) {
        res.status(gate.status).json({ error: gate.error, code: gate.code });
        return;
      }
      const order = db.state.orders.find(
        (o) => !o.archived && o.id === req.params.orderId && o.branchId === user.branchId
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found in your branch.' });
        return;
      }
      const expectedNext = getAllowedNextStatus(order);
      const requested = req.body?.status as OrderStatus;
      if (!expectedNext || requested !== expectedNext) {
        res.status(400).json({
          error: expectedNext
            ? `Statuses move strictly forward. Next valid status is "${expectedNext}".`
            : 'Order is already in a final state.',
        });
        return;
      }

      if (order.orderType === 'delivery' && requested === 'out_for_delivery') {
        const branchRiders = db.state.users.filter(
          (u) => !u.archived && !u.disabled && u.branchId === order.branchId && isRiderUser(u)
        );
        const requestedRiderId =
          typeof req.body?.riderId === 'string' ? req.body.riderId.trim() : '';
        if (requestedRiderId) {
          const rider = branchRiders.find((r) => r.id === requestedRiderId);
          if (!rider) {
            res.status(400).json({ error: 'Selected rider was not found in your branch.' });
            return;
          }
          order.assignedRiderId = rider.id;
          order.assignedRiderName = rider.name;
        } else if (branchRiders.length > 0) {
          res.status(400).json({
            error: 'Please select an active rider before dispatching this delivery order.',
            code: 'RIDER_REQUIRED',
          });
          return;
        }
      }

      const oldStatus = order.status;
      order.status = requested;
      if (requested === 'ready') {
        order.readyAt = new Date().toISOString();
      }
      if (
        typeof req.body?.paymentChannel === 'string' &&
        ['cash', 'card', 'qr', 'bank_transfer'].includes(req.body.paymentChannel)
      ) {
        order.paymentChannel = req.body.paymentChannel as PaymentChannel;
      } else {
        order.paymentChannel = resolveOrderPaymentChannel(order);
      }

      if (
        (requested === 'delivered' || requested === 'completed') &&
        order.paymentMethod !== 'online_payment' &&
        order.paymentStatus !== 'refunded'
      ) {
        order.paymentStatus = 'paid';
      }
      order.statusHistory.push({
        status: requested,
        at: new Date().toISOString(),
        byUserId: user.id,
        byUserName: user.name,
        note:
          requested === 'out_for_delivery' && order.assignedRiderName
            ? `Assigned to Rider: ${order.assignedRiderName}`
            : undefined,
      });

      const rest = db.state.restaurants.find((r) => r.id === order.restaurantId);
      let earnedRewardsCount = 0;
      if ((requested === 'delivered' || requested === 'completed') && rest && order.paymentStatus !== 'refunded') {
        const resLoy = creditLoyaltyForOrder({
          order,
          restaurant: rest,
          campaigns: db.state.loyaltyCampaigns,
          progressList: db.state.loyaltyProgress,
          rewardsList: db.state.customerRewards,
        });
        earnedRewardsCount = resLoy.earnedRewards.length;
      }

      db.save();

      const br = db.state.branches.find((b) => b.id === order.branchId);
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'ORDER_STATUS_CHANGED',
        oldValue: oldStatus,
        newValue: `${order.orderNumber} -> ${requested}${order.assignedRiderName ? ` (Rider: ${order.assignedRiderName})` : ''}`,
        ipAddress: getClientIp(req),
      });

      const safeStatusOrder = stripOrderTransactionUuid(order);
      io.to(`branch:${order.branchId}`).emit('order:updated', safeStatusOrder);
      io.to(`branch:${order.branchId}`).emit('kds:updated', { branchId: order.branchId, orderId: order.id });
      io.to(`restaurant:${order.restaurantId}`).emit('order:updated', safeStatusOrder);
      io.to(`receipt:${order.receiptToken}`).emit('order:updated', safeStatusOrder);
      if (requested === 'delivered' || requested === 'completed') {
        const phoneKey = normalizePhoneKey(order.customer.mobile);
        io.to(`restaurant:${order.restaurantId}`).emit('loyalty:updated', { mobile: phoneKey });
        io.to(`branch:${order.branchId}`).emit('loyalty:updated', { mobile: phoneKey });
        io.to(`loyalty:${phoneKey}`).emit('loyalty:updated', { mobile: phoneKey });
      }

      res.json({ order: safeStatusOrder, earnedRewardsCount });
    }
  );

  router.post(
    '/manager/orders/:orderId/refund',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!hasPermission(user, 'pos:refund')) {
        res.status(403).json({
          error: 'Only the Branch Manager or explicitly authorized staff can process refunds.',
        });
        return;
      }
      const order = db.state.orders.find(
        (o) => !o.archived && o.id === req.params.orderId && o.branchId === user.branchId
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found in your branch.' });
        return;
      }
      if (order.status === 'rejected') {
        res.status(400).json({ error: 'Rejected orders cannot be refunded.' });
        return;
      }
      if (order.paymentStatus === 'refunded') {
        res.status(400).json({ error: 'This order has already been refunded.' });
        return;
      }
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim().length >= 3
          ? req.body.reason.trim().slice(0, 200)
          : '';
      if (!reason) {
        res.status(400).json({ error: 'Please provide a refund reason.' });
        return;
      }
      const nowIso = new Date().toISOString();
      order.paymentStatus = 'refunded';
      order.refundedAt = nowIso;
      order.refundedByUserId = user.id;
      order.refundedByName = user.name;
      order.refundReason = reason;
      order.statusHistory.push({
        status: order.status,
        at: nowIso,
        byUserId: user.id,
        byUserName: user.name,
        note: `Refunded: ${reason}`,
      });
      db.save();

      const rest = db.state.restaurants.find((r) => r.id === order.restaurantId);
      const br = db.state.branches.find((b) => b.id === order.branchId);
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'ORDER_REFUNDED',
        oldValue: `${order.orderNumber} (PKR ${order.finalTotal})`,
        newValue: `REFUNDED: ${reason}`,
        ipAddress: getClientIp(req),
      });

      const safeRefunded = stripOrderTransactionUuid(order);
      io.to(`branch:${order.branchId}`).emit('order:updated', safeRefunded);
      io.to(`restaurant:${order.restaurantId}`).emit('order:updated', safeRefunded);
      io.to(`receipt:${order.receiptToken}`).emit('order:updated', safeRefunded);
      res.json({ order: safeRefunded });
    }
  );

  router.post(
    '/manager/orders/:orderId/print',
    requireAuth(['manager', 'staff']),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const order = db.state.orders.find(
        (o) => !o.archived && o.id === req.params.orderId && o.branchId === user.branchId
      );
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const canPrint =
        hasPermission(user, 'order:print') ||
        (order.source === 'pos' && hasPermission(user, 'pos:use'));
      if (!canPrint) {
        res.status(403).json({ error: 'Your staff account cannot print slips.' });
        return;
      }
      if (order.status === 'received' || order.status === 'rejected') {
        res.status(400).json({ error: 'Accept the order before printing KOT and payment receipt slips.' });
        return;
      }
      const branch = db.state.branches.find((b) => b.id === user.branchId);
      const restaurant = db.state.restaurants.find((r) => r.id === order.restaurantId);
      if (!branch || !restaurant) {
        res.status(404).json({ error: 'Branch or restaurant missing.' });
        return;
      }

      const mode =
        req.body?.mode === 'kot' || req.body?.mode === 'receipt' || req.body?.mode === 'both'
          ? (req.body.mode as 'kot' | 'receipt' | 'both')
          : 'both';
      const requestedPrinterId =
        typeof req.body?.printerId === 'string' ? req.body.printerId : undefined;

      const receiptSettings = resolveReceiptSettings(restaurant);
      const templateId: ReceiptTemplateId =
        branch.receiptTemplateId || receiptSettings.defaultTemplateId;

      const findPrinterForRole = (roleNeeded: 'kitchen' | 'receipt'): PrinterConfig | undefined => {
        if (requestedPrinterId) {
          return branch.printers.find((p) => p.id === requestedPrinterId);
        }
        return (
          branch.printers.find((p) => p.role === roleNeeded && p.status === 'online') ||
          branch.printers.find((p) => p.role === 'both' && p.status === 'online') ||
          branch.printers.find((p) => p.role === roleNeeded || p.role === 'both')
        );
      };

      const dispatchResults: {
        slip: 'kot' | 'receipt';
        printerName: string;
        delivery: 'network' | 'print_bridge' | 'browser_direct';
      }[] = [];

      try {
        if (mode === 'kot' || mode === 'both') {
          const kotPrinter = findPrinterForRole('kitchen');
          if (!kotPrinter) {
            res.status(409).json({
              error: 'No kitchen or combined printer configured for this branch. Configure a printer first.',
            });
            return;
          }
          const kotBytes = buildKotEscPosBuffer({
            order,
            branch,
            paperWidth: kotPrinter.paperWidth,
          });
          const resKot = await dispatchDirectPrint({
            printer: kotPrinter,
            payload: kotBytes,
            jobLabel: `KOT ${order.orderNumber}`,
          });
          dispatchResults.push({
            slip: 'kot',
            printerName: kotPrinter.name,
            delivery: resKot.delivery,
          });
        }

        if (mode === 'receipt' || mode === 'both') {
          const rcpPrinter = findPrinterForRole('receipt');
          if (!rcpPrinter) {
            res.status(409).json({
              error: 'No receipt or combined printer configured for this branch. Configure a printer first.',
            });
            return;
          }
          const rcpBytes = buildReceiptEscPosBuffer({
            order,
            restaurantName: restaurant.name,
            branch,
            receiptSettings,
            templateId,
            paperWidth: rcpPrinter.paperWidth,
          });
          const resRcp = await dispatchDirectPrint({
            printer: rcpPrinter,
            payload: rcpBytes,
            jobLabel: `Receipt ${order.orderNumber}`,
          });
          dispatchResults.push({
            slip: 'receipt',
            printerName: rcpPrinter.name,
            delivery: resRcp.delivery,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Direct printer dispatch failed.';
        res.status(502).json({ error: msg });
        return;
      }

      order.printedCount += 1;
      db.save();

      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'ORDER_SLIP_PRINTED',
        newValue: `${order.orderNumber} (${mode.toUpperCase()} via ${dispatchResults.map((r) => `${r.printerName}:${r.delivery}`).join(', ')})`,
        ipAddress: getClientIp(req),
      });

      io.to(`branch:${order.branchId}`).emit('order:updated', stripOrderTransactionUuid(order));

      res.json({
        ok: true,
        printedCount: order.printedCount,
        mode,
        results: dispatchResults,
        requiresBrowserDirect: dispatchResults.some((r) => r.delivery === 'browser_direct'),
        templateId,
        receiptSettings,
      });
    }
  );

  // Manager: Printer settings & direct connectivity test
  router.patch('/manager/printers', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const printerSchema = z.object({
      id: z.string().optional(),
      name: z.string().trim().min(2).max(80),
      role: z.enum(['kitchen', 'receipt', 'both']),
      connectionType: z.enum(['usb', 'network', 'print_bridge', 'browser_direct']),
      ipAddress: z.string().trim().max(64).optional(),
      port: z.number().int().min(1).max(65535).optional(),
      bridgeUrl: z.string().trim().max(240).optional(),
      paperWidth: z.union([z.literal(80), z.literal(88)]).default(80),
      copies: z.number().int().min(1).max(5).default(1),
      status: z.enum(['online', 'offline']).default('online'),
    });
    const listSchema = z.object({
      printers: z.array(printerSchema).min(1).max(8),
    });
    const parsed = listSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid printer configuration.' });
      return;
    }
    for (const p of parsed.data.printers) {
      if (p.connectionType === 'network' && !p.ipAddress) {
        res.status(400).json({ error: `Network printer "${p.name}" requires an IP address.` });
        return;
      }
      if (p.connectionType === 'print_bridge') {
        if (!p.bridgeUrl) {
          res.status(400).json({ error: `Print bridge printer "${p.name}" requires a bridge URL.` });
          return;
        }
        const check = isAllowedPrintBridgeUrl(p.bridgeUrl);
        if (!check.ok) {
          res.status(400).json({ error: check.error || 'Invalid print bridge URL.' });
          return;
        }
      }
    }
    branch.printers = parsed.data.printers.map((p) => ({
      ...p,
      id: p.id || generateId('prt'),
      port: p.connectionType === 'network' ? p.port || 9100 : undefined,
    }));
    db.save();
    res.json({ printers: branch.printers });
  });

  router.post(
    '/manager/printers/:printerId/test',
    requireAuth(['manager', 'staff']),
    async (req: AuthedRequest, res) => {
      const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
      if (!branch) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }
      const printer = branch.printers.find((p) => p.id === req.params.printerId);
      if (!printer) {
        res.status(404).json({ error: 'Printer not found in your branch.' });
        return;
      }
      try {
        const result = await testPrinterConnectivity(printer);
        res.json(result);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Printer test failed.',
        });
      }
    }
  );

  // Manager: Menu item image update/remove (Requirement 6)
  router.patch('/manager/items/:itemId/image', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const item = db.state.menuItems.find(
      (m) => m.id === req.params.itemId && m.restaurantId === user.restaurantId
    );
    if (!item) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    const imageUrl = req.body?.imageUrl as string | null | undefined;
    if (imageUrl !== null && imageUrl !== undefined && !isValidTenantMenuImage(user.restaurantId!, imageUrl)) {
      res.status(400).json({ error: 'Invalid uploaded image path for this restaurant.' });
      return;
    }
    if (item.imageUrl && item.imageUrl !== imageUrl) {
      deleteUploadedFileByUrl(item.imageUrl);
    }
    item.imageUrl = imageUrl || undefined;
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'manager',
      restaurantId: user.restaurantId,
      restaurantName: rest?.name,
      branchId: user.branchId,
      action: imageUrl ? 'MENU_IMAGE_UPDATED' : 'MENU_IMAGE_REMOVED',
      newValue: item.name,
      ipAddress: getClientIp(req),
    });

    res.json({ item });
  });

  router.delete('/manager/items/:itemId/image', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const item = db.state.menuItems.find(
      (m) => m.id === req.params.itemId && m.restaurantId === user.restaurantId
    );
    if (!item) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    deleteUploadedFileByUrl(item.imageUrl);
    item.imageUrl = undefined;
    db.save();
    res.json({ item });
  });

  router.patch('/manager/menu/:itemId', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const item = db.state.menuItems.find(
      (m) => m.id === req.params.itemId && m.restaurantId === user.restaurantId
    );
    if (!item) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }

    const schema = z.object({
      availability: z.enum(['available', 'off_today', 'off_indefinite']).optional(),
      priceOverride: z.number().min(0).max(200000).nullable().optional(),
      variationPriceOverrides: z.record(z.string(), z.number().min(0).max(200000)).optional(),
      unavailableVariationIds: z.array(z.string()).optional(),
      unavailableAddonIds: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid menu override payload.' });
      return;
    }

    let override = db.state.branchMenuOverrides.find(
      (o) => o.branchId === user.branchId && o.itemId === item.id
    );
    if (!override) {
      override = {
        branchId: user.branchId!,
        itemId: item.id,
        availability: 'available',
      };
      db.state.branchMenuOverrides.push(override);
    }

    const oldAvail = override.availability;
    const oldPrice = override.priceOverride ?? item.basePrice;

    if (parsed.data.availability) {
      override.availability = parsed.data.availability;
      override.offUntilDate =
        parsed.data.availability === 'off_today' ? getPakistanNow().dateStr : undefined;
    }
    if (parsed.data.priceOverride !== undefined) {
      override.priceOverride =
        parsed.data.priceOverride === null ? undefined : Math.round(parsed.data.priceOverride);
    }
    if (parsed.data.variationPriceOverrides !== undefined) {
      override.variationPriceOverrides = parsed.data.variationPriceOverrides;
    }
    if (parsed.data.unavailableVariationIds !== undefined) {
      override.unavailableVariationIds = parsed.data.unavailableVariationIds;
    }
    if (parsed.data.unavailableAddonIds !== undefined) {
      override.unavailableAddonIds = parsed.data.unavailableAddonIds;
    }

    db.save();

    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId);
    const br = db.state.branches.find((b) => b.id === user.branchId);
    if (oldAvail !== override.availability || oldPrice !== (override.priceOverride ?? item.basePrice)) {
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: 'manager',
        restaurantId: rest?.id,
        restaurantName: rest?.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'BRANCH_MENU_UPDATED',
        oldValue: `${item.name}: ${oldAvail}, PKR ${oldPrice}`,
        newValue: `${item.name}: ${override.availability}, PKR ${override.priceOverride ?? item.basePrice}`,
        ipAddress: getClientIp(req),
      });
    }

    res.json({ override });
  });

  // Manager: Branch Deals Management (Master Menu, POS Menu, or Both)
  router.get('/manager/deals', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'deals:manage')) {
      res.status(403).json({ error: 'You do not have permission to manage deals.' });
      return;
    }
    const restId = user.restaurantId!;
    const branchId = user.branchId!;
    const deals = db.state.deals.filter(
      (d) => d.restaurantId === restId && (!d.branchId || d.branchId === branchId)
    );
    res.json({ deals });
  });

  router.post('/manager/deals', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'deals:manage')) {
      res.status(403).json({ error: 'You do not have permission to create deals.' });
      return;
    }
    const restId = user.restaurantId!;
    const branchId = user.branchId!;
    const restaurant = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    const branch = db.state.branches.find((b) => b.id === branchId && b.restaurantId === restId);
    if (!restaurant || !branch) {
      res.status(404).json({ error: 'Restaurant or branch not found.' });
      return;
    }
    const parsed = dealPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deal data.' });
      return;
    }
    const data = parsed.data;
    const posEnabled = isBranchPosEnabled(restaurant, branch);
    if ((data.target === 'pos' || data.target === 'both') && !posEnabled) {
      res.status(403).json({
        error: 'POS module is disabled for this branch. Choose Master Menu only or enable POS first.',
      });
      return;
    }
    if (data.startDate && data.endDate && data.endDate.slice(0, 10) < data.startDate.slice(0, 10)) {
      res.status(400).json({ error: 'End date cannot be earlier than start date.' });
      return;
    }
    if (data.imageUrl && !isValidTenantMenuImage(restId, data.imageUrl)) {
      res.status(400).json({ error: 'Invalid uploaded image reference for this restaurant.' });
      return;
    }
    if (
      data.categoryId &&
      !db.state.categories.some((c) => c.id === data.categoryId && c.restaurantId === restId)
    ) {
      res.status(400).json({ error: 'Selected Master Menu category does not belong to your restaurant.' });
      return;
    }
    if (
      data.posCategoryId &&
      !db.state.posCategories.some((c) => c.id === data.posCategoryId && c.restaurantId === restId)
    ) {
      res.status(400).json({ error: 'Selected POS Menu category does not belong to your restaurant.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (data.id) {
      const existing = db.state.deals.find((d) => d.id === data.id && d.restaurantId === restId);
      if (!existing) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }
      if (!existing.branchId || existing.branchId !== branchId) {
        res.status(403).json({
          error: 'You can only edit deals created for your own branch.',
        });
        return;
      }
      const prevImageUrl = existing.imageUrl;
      existing.target = data.target;
      existing.title = data.title;
      existing.description = data.description;
      existing.price = Math.round(data.price);
      existing.originalPrice =
        data.originalPrice !== undefined ? Math.round(data.originalPrice) : undefined;
      existing.imageUrl = data.imageUrl || undefined;
      existing.categoryId = data.categoryId || undefined;
      existing.posCategoryId = data.posCategoryId || undefined;
      existing.items = data.items;
      existing.active = data.active;
      existing.startDate = data.startDate || undefined;
      existing.endDate = data.endDate || undefined;
      existing.updatedAt = nowIso;
      syncDealLinkedItems(existing, restId);
      if (prevImageUrl && prevImageUrl !== existing.imageUrl) {
        safeDeleteDealImageIfUnused(prevImageUrl, existing.id);
      }
      db.save();
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: 'manager',
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        branchId: branch.id,
        branchName: branch.name,
        action: 'DEAL_UPDATED',
        newValue: `${existing.title} (${existing.target}, PKR ${existing.price}, ${existing.active ? 'active' : 'inactive'})`,
        ipAddress: getClientIp(req),
      });
      io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
      io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
      res.json({ deal: existing });
      return;
    }

    const newDeal: Deal = {
      id: generateId('deal'),
      restaurantId: restId,
      branchId,
      target: data.target,
      title: data.title,
      description: data.description,
      price: Math.round(data.price),
      originalPrice:
        data.originalPrice !== undefined ? Math.round(data.originalPrice) : undefined,
      imageUrl: data.imageUrl || undefined,
      categoryId: data.categoryId || undefined,
      posCategoryId: data.posCategoryId || undefined,
      items: data.items,
      active: data.active,
      startDate: data.startDate || undefined,
      endDate: data.endDate || undefined,
      createdByUserId: user.id,
      createdByName: user.name,
      createdByRole: 'manager',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.state.deals.push(newDeal);
    syncDealLinkedItems(newDeal, restId);
    db.save();
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'manager',
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      branchId: branch.id,
      branchName: branch.name,
      action: 'DEAL_CREATED',
      newValue: `${newDeal.title} (${newDeal.target}, PKR ${newDeal.price})`,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
    res.status(201).json({ deal: newDeal });
  });

  router.patch('/manager/deals/:id', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'deals:manage')) {
      res.status(403).json({ error: 'You do not have permission to update deals.' });
      return;
    }
    const restId = user.restaurantId!;
    const branchId = user.branchId!;
    const existing = db.state.deals.find(
      (d) => d.id === req.params.id && d.restaurantId === restId
    );
    if (!existing) {
      res.status(404).json({ error: 'Deal not found.' });
      return;
    }
    if (!existing.branchId || existing.branchId !== branchId) {
      res.status(403).json({ error: 'You can only update deals created for your own branch.' });
      return;
    }
    const restaurant = db.state.restaurants.find((r) => r.id === restId && !r.archived);
    const branch = db.state.branches.find((b) => b.id === branchId && b.restaurantId === restId);
    if (!restaurant || !branch) {
      res.status(404).json({ error: 'Restaurant or branch not found.' });
      return;
    }
    const parsed = dealPayloadSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deal update.' });
      return;
    }
    const patch = parsed.data;
    const nextTarget = patch.target ?? existing.target ?? 'both';
    if ((nextTarget === 'pos' || nextTarget === 'both') && !isBranchPosEnabled(restaurant, branch)) {
      res.status(403).json({
        error: 'POS module is disabled for this branch. Choose Master Menu only or enable POS first.',
      });
      return;
    }
    const nextStart = patch.startDate !== undefined ? patch.startDate || undefined : existing.startDate;
    const nextEnd = patch.endDate !== undefined ? patch.endDate || undefined : existing.endDate;
    if (nextStart && nextEnd && nextEnd.slice(0, 10) < nextStart.slice(0, 10)) {
      res.status(400).json({ error: 'End date cannot be earlier than start date.' });
      return;
    }
    if (patch.imageUrl && !isValidTenantMenuImage(restId, patch.imageUrl)) {
      res.status(400).json({ error: 'Invalid uploaded image reference for this restaurant.' });
      return;
    }
    const prevImageUrl = existing.imageUrl;
    if (patch.target !== undefined) existing.target = patch.target;
    if (patch.title !== undefined) existing.title = patch.title;
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.price !== undefined) existing.price = Math.round(patch.price);
    if (patch.originalPrice !== undefined) {
      existing.originalPrice = Math.round(patch.originalPrice);
    }
    if (patch.imageUrl !== undefined) existing.imageUrl = patch.imageUrl || undefined;
    if (patch.categoryId !== undefined) existing.categoryId = patch.categoryId || undefined;
    if (patch.posCategoryId !== undefined) existing.posCategoryId = patch.posCategoryId || undefined;
    if (patch.items !== undefined) existing.items = patch.items;
    if (patch.active !== undefined) existing.active = patch.active;
    existing.startDate = nextStart;
    existing.endDate = nextEnd;
    existing.updatedAt = new Date().toISOString();

    syncDealLinkedItems(existing, restId);
    if (prevImageUrl && prevImageUrl !== existing.imageUrl) {
      safeDeleteDealImageIfUnused(prevImageUrl, existing.id);
    }
    db.save();
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'manager',
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      branchId: branch.id,
      branchName: branch.name,
      action: 'DEAL_UPDATED',
      newValue: `${existing.title} (${existing.target || 'both'}, PKR ${existing.price}, ${existing.active ? 'active' : 'inactive'})`,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
    res.json({ deal: existing });
  });

  router.delete('/manager/deals/:id', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'deals:manage')) {
      res.status(403).json({ error: 'You do not have permission to delete deals.' });
      return;
    }
    const restId = user.restaurantId!;
    const branchId = user.branchId!;
    const idx = db.state.deals.findIndex(
      (d) => d.id === req.params.id && d.restaurantId === restId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Deal not found.' });
      return;
    }
    const targetDeal = db.state.deals[idx];
    if (!targetDeal.branchId || targetDeal.branchId !== branchId) {
      res.status(403).json({ error: 'You can only delete deals created for your own branch.' });
      return;
    }
    const [removed] = db.state.deals.splice(idx, 1);
    removeDealLinkedItems(removed, restId);
    db.save();
    const rest = db.state.restaurants.find((r) => r.id === restId);
    const br = db.state.branches.find((b) => b.id === branchId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'manager',
      restaurantId: rest?.id,
      restaurantName: rest?.name,
      branchId: br?.id,
      branchName: br?.name,
      action: 'DEAL_DELETED',
      oldValue: `${removed.title} (${removed.target || 'both'})`,
      ipAddress: getClientIp(req),
    });
    io.to(`restaurant:${restId}`).emit('pos:menu_updated', { restaurantId: restId });
    io.to(`restaurant:${restId}`).emit('deals:updated', { restaurantId: restId });
    res.json({ ok: true });
  });

  router.patch('/manager/branch-controls', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
    if (!branch) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const body = req.body as Partial<Branch>;
    if (typeof body.orderingEnabled === 'boolean') {
      branch.orderingEnabled = body.orderingEnabled;
    }
    if (body.openingHours && typeof body.openingHours.openTime === 'string') {
      branch.openingHours = {
        ...branch.openingHours,
        openTime: body.openingHours.openTime,
        closeTime: body.openingHours.closeTime || branch.openingHours.closeTime,
      };
    }
    if (typeof body.defaultPrepMinutes === 'number' && body.defaultPrepMinutes >= 5) {
      branch.defaultPrepMinutes = Math.round(body.defaultPrepMinutes);
    }
    if (Array.isArray(body.printers)) {
      branch.printers = body.printers;
    }
    db.save();
    res.json({ branch });
  });

  router.post('/manager/staff', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const schema = z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email(),
      username: z.string().trim().min(3).max(40),
      designationName: z.string().trim().max(60).optional(),
      canAcceptOrders: z.boolean().default(true),
      canUpdateStatus: z.boolean().default(true),
      canPrintSlips: z.boolean().default(true),
      canAccessKds: z.boolean().default(true),
      canViewLoyalty: z.boolean().default(true),
      canRedeemRewards: z.boolean().default(false),
      canSubmitCashDeposit: z.boolean().default(false),
      canOpenBranchShift: z.boolean().default(false),
      canUsePos: z.boolean().default(false),
      canRefundPos: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff details.' });
      return;
    }
    if (
      db.state.users.some(
        (u) => !u.archived && u.username.toLowerCase() === parsed.data.username.toLowerCase()
      )
    ) {
      res.status(409).json({ error: 'Username already taken.' });
      return;
    }
    const desLabel = parsed.data.designationName?.trim() || 'Branch Staff';
    const matchingDes = db.state.designations.find(
      (d) => d.restaurantId === user.restaurantId && d.name.trim().toLowerCase() === desLabel.toLowerCase()
    );
    const tempPassword = generateOneTimePassword(10);
    const staffUser: User = {
      id: generateId('usr'),
      userCode: nextUserCode(),
      name: parsed.data.name,
      email: parsed.data.email,
      username: parsed.data.username,
      role: 'staff',
      restaurantId: user.restaurantId,
      branchId: user.branchId,
      designationId: matchingDes?.id,
      designationName: matchingDes?.name || desLabel,
      monthlyBaseSalary: matchingDes?.defaultMonthlySalary ?? 30000,
      passwordHash: hashPassword(tempPassword),
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: new Date().toISOString(),
      staffPermissions: {
        canAcceptOrders: parsed.data.canAcceptOrders,
        canUpdateStatus: parsed.data.canUpdateStatus,
        canPrintSlips: parsed.data.canPrintSlips,
        canAccessKds: parsed.data.canAccessKds,
        canViewLoyalty: parsed.data.canViewLoyalty,
        canRedeemRewards: parsed.data.canRedeemRewards,
        canSubmitCashDeposit: parsed.data.canSubmitCashDeposit,
        canOpenBranchShift: parsed.data.canOpenBranchShift,
        canUsePos: parsed.data.canUsePos,
        canRefundPos: parsed.data.canRefundPos,
      },
    };
    db.state.users.push(staffUser);
    db.save();

    res.status(201).json({
      staff: { ...toPublicUser(staffUser), monthlyBaseSalary: undefined },
      temporaryPassword: tempPassword,
    });
  });

  router.patch('/manager/staff/:userId', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const target = db.state.users.find(
      (u) =>
        !u.archived &&
        u.id === req.params.userId &&
        u.branchId === req.user!.branchId &&
        u.role === 'staff'
    );
    if (!target) {
      res.status(404).json({ error: 'Staff account not found in your branch.' });
      return;
    }
    if (typeof req.body?.disabled === 'boolean') {
      target.disabled = req.body.disabled;
      if (target.disabled) target.tokenVersion += 1;
    }
    if (typeof req.body?.designationName === 'string' && req.body.designationName.trim()) {
      const desLabel = req.body.designationName.trim().slice(0, 60);
      const matchingDes = db.state.designations.find(
        (d) =>
          d.restaurantId === req.user!.restaurantId &&
          d.name.trim().toLowerCase() === desLabel.toLowerCase()
      );
      target.designationId = matchingDes?.id;
      target.designationName = matchingDes?.name || desLabel;
    }
    if (req.body?.staffPermissions && typeof req.body.staffPermissions === 'object') {
      const sp = req.body.staffPermissions as Partial<NonNullable<User['staffPermissions']>>;
      target.staffPermissions = {
        canAcceptOrders: sp.canAcceptOrders ?? target.staffPermissions?.canAcceptOrders ?? true,
        canUpdateStatus: sp.canUpdateStatus ?? target.staffPermissions?.canUpdateStatus ?? true,
        canPrintSlips: sp.canPrintSlips ?? target.staffPermissions?.canPrintSlips ?? true,
        canAccessKds: sp.canAccessKds ?? target.staffPermissions?.canAccessKds ?? true,
        canViewLoyalty: sp.canViewLoyalty ?? target.staffPermissions?.canViewLoyalty ?? true,
        canRedeemRewards: sp.canRedeemRewards ?? target.staffPermissions?.canRedeemRewards ?? false,
        canSubmitCashDeposit:
          sp.canSubmitCashDeposit ?? target.staffPermissions?.canSubmitCashDeposit ?? false,
        canOpenBranchShift:
          sp.canOpenBranchShift ?? target.staffPermissions?.canOpenBranchShift ?? false,
        canUsePos: sp.canUsePos ?? target.staffPermissions?.canUsePos ?? false,
        canRefundPos: sp.canRefundPos ?? target.staffPermissions?.canRefundPos ?? false,
      };
    }
    db.save();
    res.json({ staff: { ...toPublicUser(target), monthlyBaseSalary: undefined } });
  });

  router.delete('/manager/staff/:userId', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const idx = db.state.users.findIndex(
      (u) =>
        !u.archived &&
        u.id === req.params.userId &&
        u.branchId === user.branchId &&
        u.role === 'staff'
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Staff account not found in your branch.' });
      return;
    }
    const [removed] = db.state.users.splice(idx, 1);
    db.save();

    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId);
    const br = db.state.branches.find((b) => b.id === user.branchId);
    db.appendLog({
      userId: user.id,
      userName: user.name,
      role: 'manager',
      restaurantId: user.restaurantId,
      restaurantName: rest?.name,
      branchId: user.branchId,
      branchName: br?.name,
      action: 'STAFF_ACCOUNT_DELETED',
      oldValue: removed.username,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Floors & Tables (accessible when branch Dine-In QR ordering OR Reservation module is enabled)
  router.post('/manager/floors', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.user!.restaurantId && !r.archived);
    const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
    if (!rest || !branch || (!isBranchDineInEnabled(rest, branch) && !rest.permissions?.reservationModuleEnabled)) {
      res.status(403).json({ error: 'Dine-in or Reservation module must be enabled for your branch.' });
      return;
    }
    const schema = z.object({ name: z.string().trim().min(2).max(60) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid floor name is required.' });
      return;
    }
    const existing = db.state.floors.filter((f) => f.branchId === req.user!.branchId);
    const floor: RestaurantFloor = {
      id: generateId('flr'),
      restaurantId: rest.id,
      branchId: req.user!.branchId!,
      name: parsed.data.name,
      sortOrder: existing.length + 1,
    };
    db.state.floors.push(floor);
    db.save();
    res.status(201).json({ floor });
  });

  router.delete('/manager/floors/:id', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.user!.restaurantId && !r.archived);
    const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
    if (!rest || !branch || (!isBranchDineInEnabled(rest, branch) && !rest.permissions?.reservationModuleEnabled)) {
      res.status(403).json({ error: 'Dine-in or Reservation module must be enabled for your branch.' });
      return;
    }
    const idx = db.state.floors.findIndex(
      (f) => f.id === req.params.id && f.branchId === req.user!.branchId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Floor not found in your branch.' });
      return;
    }
    db.state.floors.splice(idx, 1);
    db.save();
    res.json({ ok: true });
  });

  router.post('/manager/tables', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.user!.restaurantId && !r.archived);
    const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
    if (!rest || !branch || (!isBranchDineInEnabled(rest, branch) && !rest.permissions?.reservationModuleEnabled)) {
      res.status(403).json({ error: 'Dine-in or Reservation module must be enabled for tables.' });
      return;
    }
    const schema = z.object({
      tableNumber: z.string().trim().min(1).max(20),
      seats: z.number().int().min(1).max(30).default(4),
      floorId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid table number or seats.' });
      return;
    }
    const branchId = req.user!.branchId!;
    const dupTable = db.state.dineInTables.some(
      (t) =>
        t.branchId === branchId &&
        t.active &&
        t.tableNumber.trim().toLowerCase() === parsed.data.tableNumber.trim().toLowerCase()
    );
    if (dupTable) {
      res.status(409).json({ error: `Table ${parsed.data.tableNumber} already exists in this branch.` });
      return;
    }
    const floor = parsed.data.floorId
      ? db.state.floors.find((f) => f.id === parsed.data.floorId && f.branchId === branchId)
      : db.state.floors.find((f) => f.branchId === branchId);

    const { shift: todayShift } = getTodayBranchShift(branchId);
    const shiftOpen = todayShift?.status === 'open';
    const existingPins = new Set(
      db.state.dineInTables
        .filter((t) => t.branchId === branchId && t.pinActive && /^\d{3}$/.test(t.dailyCode))
        .map((t) => t.dailyCode)
    );

    const table = {
      id: generateId('tbl'),
      restaurantId: rest.id,
      branchId,
      floorId: floor?.id,
      floorName: floor?.name,
      tableNumber: parsed.data.tableNumber,
      seats: parsed.data.seats,
      dailyCode: shiftOpen ? generateUniqueBranchPin(branchId, existingPins) : '',
      pinActive: shiftOpen,
      active: true,
    };
    db.state.dineInTables.push(table);
    db.save();
    res.status(201).json({ table });
  });

  router.delete('/manager/tables/:id', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.user!.restaurantId && !r.archived);
    const branch = db.state.branches.find((b) => b.id === req.user!.branchId);
    if (!rest || !branch || (!isBranchDineInEnabled(rest, branch) && !rest.permissions?.reservationModuleEnabled)) {
      res.status(403).json({ error: 'Dine-in or Reservation module must be enabled for tables.' });
      return;
    }
    const idx = db.state.dineInTables.findIndex(
      (t) => t.id === req.params.id && t.branchId === req.user!.branchId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Table not found in your branch.' });
      return;
    }
    db.state.dineInTables.splice(idx, 1);
    db.save();
    res.json({ ok: true });
  });

  router.get('/manager/reservations', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.user!.restaurantId && !r.archived);
    if (!rest || !rest.permissions?.reservationModuleEnabled) {
      res.status(403).json({ error: 'Reservation module is disabled for this restaurant.' });
      return;
    }
    const pkNow = getPakistanNow();
    const nowTimeHHMM = `${String(Math.floor(pkNow.minutesSinceMidnight / 60)).padStart(2, '0')}:${String(
      pkNow.minutesSinceMidnight % 60
    ).padStart(2, '0')}`;
    if (expirePastReservations(db.state.reservations, pkNow.dateStr, nowTimeHHMM)) {
      db.save();
    }
    const branchId = req.user!.branchId!;
    const reservations = db.state.reservations
      .filter((r) => r.branchId === branchId)
      .sort((a, b) => `${b.reservationDate}${b.reservationTime}`.localeCompare(`${a.reservationDate}${a.reservationTime}`));
    res.json({ reservations });
  });

  router.post('/manager/reservations', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
    if (!rest || !rest.permissions?.reservationModuleEnabled) {
      res.status(403).json({ error: 'Reservation module is disabled by Platform Super Admin.' });
      return;
    }
    const gate = assertBranchShiftOpenForOps(user.branchId!);
    if (!gate.ok) {
      res.status(gate.status).json({ error: gate.error, code: gate.code });
      return;
    }

    const schema = z.object({
      customerName: z.string().trim().min(2).max(100),
      customerPhone: z.string().trim().min(7).max(25),
      reservationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reservationTime: z.string().regex(/^\d{2}:\d{2}$/),
      durationMinutes: z.number().int().min(30).max(240).default(90),
      guestsCount: z.number().int().min(1).max(30),
      tableId: z.string().min(1),
      notes: z.string().trim().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reservation details.' });
      return;
    }

    const table = db.state.dineInTables.find(
      (t) => t.id === parsed.data.tableId && t.branchId === user.branchId && t.active
    );
    if (!table) {
      res.status(404).json({ error: 'Selected table not found in your branch.' });
      return;
    }
    if (parsed.data.guestsCount > table.seats) {
      res.status(400).json({
        error: `Party size (${parsed.data.guestsCount}) exceeds Table ${table.tableNumber} capacity (${table.seats} seats).`,
      });
      return;
    }

    const overlap = findReservationOverlap({
      reservations: db.state.reservations,
      tableId: table.id,
      reservationDate: parsed.data.reservationDate,
      reservationTime: parsed.data.reservationTime,
      durationMinutes: parsed.data.durationMinutes,
    });
    if (overlap) {
      res.status(409).json({
        error: `Table ${table.tableNumber} already has a ${overlap.status} reservation at ${overlap.reservationTime} for ${overlap.customerName}.`,
      });
      return;
    }

    const floor = db.state.floors.find((f) => f.id === table.floorId) || {
      id: table.floorId || 'default',
      name: table.floorName || 'Ground Floor',
    };

    const reservation: TableReservation = {
      id: generateId('resv'),
      restaurantId: rest.id,
      branchId: user.branchId!,
      floorId: floor.id,
      floorName: floor.name,
      tableId: table.id,
      tableNumber: table.tableNumber,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone,
      reservationDate: parsed.data.reservationDate,
      reservationTime: parsed.data.reservationTime,
      durationMinutes: parsed.data.durationMinutes,
      guestsCount: parsed.data.guestsCount,
      notes: parsed.data.notes || undefined,
      status: 'confirmed',
      source: 'manual',
      createdByUserId: user.id,
      createdByName: user.name,
      createdAt: new Date().toISOString(),
    };
    db.state.reservations.unshift(reservation);
    db.save();

    io.to(`branch:${user.branchId}`).emit('reservation:updated', reservation);
    res.status(201).json({ reservation });
  });

  router.patch('/manager/reservations/:id', requireAuth(['manager']), (req: AuthedRequest, res) => {
    const user = req.user!;
    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
    if (!rest || !rest.permissions?.reservationModuleEnabled) {
      res.status(403).json({ error: 'Reservation module is disabled for this restaurant.' });
      return;
    }
    const resv = db.state.reservations.find(
      (r) => r.id === req.params.id && r.branchId === user.branchId
    );
    if (!resv) {
      res.status(404).json({ error: 'Reservation not found in your branch.' });
      return;
    }
    const schema = z.object({
      status: z.enum(['confirmed', 'seated', 'completed', 'cancelled']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reservation status.' });
      return;
    }
    resv.status = parsed.data.status;
    db.save();

    io.to(`branch:${user.branchId}`).emit('reservation:updated', resv);
    res.json({ reservation: resv });
  });

  // Loyalty Lookup & Single-Use Redemption (Manager + Authorized Staff)
  router.get('/manager/loyalty', requireAuth(['manager', 'staff']), (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(user, 'loyalty:view')) {
      res.status(403).json({ error: 'Your staff account cannot view loyalty balances.' });
      return;
    }
    const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
    if (!rest || rest.permissions?.loyaltyModuleEnabled === false) {
      res.status(403).json({ error: 'Loyalty program is disabled for this restaurant.' });
      return;
    }
    const rawMobile = String(req.query.mobile || '').trim();
    const phoneKey = rawMobile ? normalizePhoneKey(rawMobile) : '';

    const campaigns = db.state.loyaltyCampaigns.filter(
      (c) => c.restaurantId === rest.id && c.active
    );
    const progress = db.state.loyaltyProgress.filter(
      (p) =>
        p.restaurantId === rest.id &&
        (!phoneKey || normalizePhoneKey(p.mobile).includes(phoneKey))
    );
    const rewards = db.state.customerRewards.filter(
      (r) =>
        r.restaurantId === rest.id &&
        (!phoneKey || normalizePhoneKey(r.mobile).includes(phoneKey))
    );
    res.json({ campaigns, progress, rewards });
  });

  router.post(
    '/manager/loyalty/rewards/:rewardId/redeem',
    requireAuth(['manager', 'staff']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!hasPermission(user, 'loyalty:redeem')) {
        res.status(403).json({ error: 'Your staff account does not have permission to redeem loyalty rewards.' });
        return;
      }
      const rest = db.state.restaurants.find((r) => r.id === user.restaurantId && !r.archived);
      if (!rest || rest.permissions?.loyaltyModuleEnabled === false) {
        res.status(403).json({ error: 'Loyalty program is disabled for this restaurant.' });
        return;
      }
      const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId : undefined;

      let redeemed;
      try {
        redeemed = db.transaction((draft) => {
          const reward = draft.customerRewards.find(
            (r) => r.id === req.params.rewardId && r.restaurantId === rest.id
          );
          if (!reward) {
            throw Object.assign(new Error('Customer reward not found in this restaurant.'), { status: 404 });
          }
          if (reward.status !== 'available') {
            throw Object.assign(
              new Error(`Reward was already ${reward.status} and can only be redeemed once.`),
              { status: 409 }
            );
          }

          let linkedOrder: Order | undefined;
          if (orderId) {
            linkedOrder = draft.orders.find(
              (o) => !o.archived && o.id === orderId && o.branchId === user.branchId
            );
            if (!linkedOrder) {
              throw Object.assign(new Error('Linked order not found in your branch.'), { status: 404 });
            }
            const discAmt =
              reward.rewardType === 'fixed_discount'
                ? Math.min(linkedOrder.finalTotal, reward.rewardValue)
                : 0;
            linkedOrder.loyaltyRewardApplied = {
              rewardId: reward.id,
              campaignId: reward.campaignId,
              title: reward.campaignTitle,
              discountAmount: discAmt,
            };
            if (discAmt > 0) {
              linkedOrder.finalTotal = Math.max(0, linkedOrder.finalTotal - discAmt);
            }
          }

          reward.status = 'redeemed';
          reward.redeemedAt = new Date().toISOString();
          reward.redeemedByUserId = user.id;
          reward.redeemedByName = user.name;
          reward.redeemedBranchId = user.branchId;
          if (linkedOrder) {
            reward.redeemedOrderId = linkedOrder.id;
            reward.redeemedOrderNumber = linkedOrder.orderNumber;
          }
          return { reward, linkedOrder };
        });
      } catch (err) {
        const status = (err as { status?: number })?.status || 400;
        res.status(status).json({ error: err instanceof Error ? err.message : 'Reward redemption failed.' });
        return;
      }

      const br = db.state.branches.find((b) => b.id === user.branchId);
      db.appendLog({
        userId: user.id,
        userName: user.name,
        role: user.role,
        restaurantId: rest.id,
        restaurantName: rest.name,
        branchId: br?.id,
        branchName: br?.name,
        action: 'LOYALTY_REWARD_REDEEMED',
        newValue: `${redeemed.reward.campaignTitle} (${redeemed.reward.mobile})${redeemed.linkedOrder ? ` on ${redeemed.linkedOrder.orderNumber}` : ''}`,
        ipAddress: getClientIp(req),
      });

      const phoneKey = normalizePhoneKey(redeemed.reward.mobile);
      io.to(`restaurant:${rest.id}`).emit('loyalty:updated', { mobile: phoneKey, reward: redeemed.reward });
      io.to(`branch:${user.branchId}`).emit('loyalty:updated', { mobile: phoneKey, reward: redeemed.reward });
      io.to(`loyalty:${phoneKey}`).emit('loyalty:updated', { mobile: phoneKey, reward: redeemed.reward });
      if (redeemed.linkedOrder) {
        const safeLinked = stripOrderTransactionUuid(redeemed.linkedOrder);
        io.to(`branch:${user.branchId}`).emit('order:updated', safeLinked);
        io.to(`receipt:${redeemed.linkedOrder.receiptToken}`).emit('order:updated', safeLinked);
      }

      res.json({
        ok: true,
        reward: redeemed.reward,
        order: redeemed.linkedOrder ? stripOrderTransactionUuid(redeemed.linkedOrder) : undefined,
      });
    }
  );

  // ============================================================================
  // 7. ONLINE LIVE SUPPORT CHAT (Super Admin <-> Boss / Branch Manager via Socket.IO)
  // ============================================================================

  function canAccessSupportThread(user: User, thread: SupportChatThread): boolean {
    if (user.role === 'super_admin') return true;
    if (user.role === 'boss') return thread.restaurantId === user.restaurantId;
    if (user.role === 'manager') {
      return thread.createdByUserId === user.id || (Boolean(user.branchId) && thread.branchId === user.branchId);
    }
    return false;
  }

  router.get(
    '/support/threads',
    requireAuth(['super_admin', 'boss', 'manager']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const threads = db.state.supportThreads
        .filter((t) => canAccessSupportThread(user, t))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      res.json({ threads });
    }
  );

  router.post(
    '/support/threads',
    requireAuth(['boss', 'manager']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const schema = z.object({
        subject: z.string().trim().min(2, 'Subject is required.').max(140),
        message: z.string().trim().min(1, 'Initial message is required.').max(2000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid support request.' });
        return;
      }
      const rest = db.state.restaurants.find((r) => r.id === user.restaurantId);
      const branch = user.branchId
        ? db.state.branches.find((b) => b.id === user.branchId)
        : undefined;
      const nowIso = new Date().toISOString();
      const firstMsg: SupportChatMessage = {
        id: generateId('msg'),
        senderUserId: user.id,
        senderRole: user.role === 'boss' ? 'boss' : 'manager',
        senderName: user.name,
        text: parsed.data.message,
        createdAt: nowIso,
      };
      const thread: SupportChatThread = {
        id: generateId('sup'),
        restaurantId: user.restaurantId || 'platform',
        restaurantName: rest?.name || 'Restaurant',
        branchId: branch?.id,
        branchName: branch?.name,
        createdByUserId: user.id,
        createdByName: user.name,
        createdByRole: user.role === 'boss' ? 'boss' : 'manager',
        subject: parsed.data.subject,
        status: 'open',
        messages: [firstMsg],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.state.supportThreads.unshift(thread);
      db.save();

      io.to('support:super').emit('support:thread_updated', thread);
      io.to(`support:user:${user.id}`).emit('support:thread_updated', thread);
      if (user.restaurantId) {
        io.to(`support:restaurant:${user.restaurantId}`).emit('support:thread_updated', thread);
      }
      res.status(201).json({ thread });
    }
  );

  router.post(
    '/support/threads/:threadId/join',
    requireAuth(['super_admin']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const thread = db.state.supportThreads.find((t) => t.id === req.params.threadId);
      if (!thread) {
        res.status(404).json({ error: 'Support chat thread not found.' });
        return;
      }
      const schema = z.object({
        agentName: z.string().trim().min(2, 'Please enter your agent name to join this chat.').max(60),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Agent name is required.' });
        return;
      }
      const nowIso = new Date().toISOString();
      thread.assignedAgentUserId = user.id;
      thread.assignedAgentName = parsed.data.agentName;
      if (thread.status === 'open') {
        thread.status = 'active';
      }
      thread.updatedAt = nowIso;
      db.save();

      io.to('support:super').emit('support:thread_updated', thread);
      io.to(`support:thread:${thread.id}`).emit('support:thread_updated', thread);
      io.to(`support:user:${thread.createdByUserId}`).emit('support:thread_updated', thread);
      if (thread.restaurantId) {
        io.to(`support:restaurant:${thread.restaurantId}`).emit('support:thread_updated', thread);
      }
      res.json({ thread });
    }
  );

  router.post(
    '/support/threads/:threadId/messages',
    requireAuth(['super_admin', 'boss', 'manager']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const thread = db.state.supportThreads.find((t) => t.id === req.params.threadId);
      if (!thread) {
        res.status(404).json({ error: 'Support chat thread not found.' });
        return;
      }
      if (!canAccessSupportThread(user, thread)) {
        res.status(403).json({ error: 'Access denied to this support thread.' });
        return;
      }
      if (thread.status === 'closed') {
        res.status(409).json({ error: 'This support ticket is closed.' });
        return;
      }
      const schema = z.object({
        text: z.string().trim().min(1, 'Message text cannot be empty.').max(2000),
        agentName: z.string().trim().min(2).max(60).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message payload.' });
        return;
      }

      let senderName = user.name;
      if (user.role === 'super_admin') {
        const chosenAgent = parsed.data.agentName?.trim() || thread.assignedAgentName?.trim() || '';
        if (chosenAgent.length < 2) {
          res.status(400).json({ error: 'Enter your Agent Name before joining or replying in support chat.' });
          return;
        }
        thread.assignedAgentUserId = user.id;
        thread.assignedAgentName = chosenAgent;
        senderName = chosenAgent;
        if (thread.status === 'open') thread.status = 'active';
      }

      const msg: SupportChatMessage = {
        id: generateId('msg'),
        senderUserId: user.id,
        senderRole:
          user.role === 'super_admin' ? 'super_admin' : user.role === 'boss' ? 'boss' : 'manager',
        senderName,
        text: parsed.data.text,
        createdAt: new Date().toISOString(),
      };
      thread.messages.push(msg);
      thread.updatedAt = msg.createdAt;
      db.save();

      io.to('support:super').emit('support:message', { threadId: thread.id, message: msg, thread });
      io.to(`support:thread:${thread.id}`).emit('support:message', { threadId: thread.id, message: msg, thread });
      io.to(`support:user:${thread.createdByUserId}`).emit('support:message', { threadId: thread.id, message: msg, thread });
      if (thread.restaurantId) {
        io.to(`support:restaurant:${thread.restaurantId}`).emit('support:message', { threadId: thread.id, message: msg, thread });
      }

      res.status(201).json({ message: msg, thread });
    }
  );

  router.post(
    '/support/threads/:threadId/close',
    requireAuth(['super_admin', 'boss', 'manager']),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const thread = db.state.supportThreads.find((t) => t.id === req.params.threadId);
      if (!thread) {
        res.status(404).json({ error: 'Support chat thread not found.' });
        return;
      }
      if (!canAccessSupportThread(user, thread)) {
        res.status(403).json({ error: 'Access denied to this support thread.' });
        return;
      }
      thread.status = 'closed';
      thread.updatedAt = new Date().toISOString();
      db.save();

      io.to('support:super').emit('support:thread_updated', thread);
      io.to(`support:thread:${thread.id}`).emit('support:thread_updated', thread);
      io.to(`support:user:${thread.createdByUserId}`).emit('support:thread_updated', thread);
      if (thread.restaurantId) {
        io.to(`support:restaurant:${thread.restaurantId}`).emit('support:thread_updated', thread);
      }

      res.json({ thread });
    }
  );

  return router;
}
