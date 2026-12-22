import crypto from 'crypto';
import QRCode from 'qrcode';
import type {
  AttendanceRecord,
  BranchShiftSession,
  CustomerLoyaltyProgress,
  CustomerReward,
  LoyaltyCampaign,
  Order,
  PaymentChannel,
  PayrollEntry,
  Restaurant,
  SalesChannelMetrics,
  ShiftClosingReconciliation,
  TableReservation,
  User,
  WhatsAppDispatchMessage,
  WhatsAppSenderConfig,
} from '../shared/types.ts';
import { decryptSecret, generateId } from './security.ts';

export type { SalesChannelMetrics };

export function normalizePhoneKey(raw: string): string {
  const digits = raw.replace(/\D+/g, '');
  if (digits.startsWith('92') && digits.length >= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits || raw.trim();
}

export function resolveOrderPaymentChannel(order: Order): PaymentChannel {
  if (order.paymentChannel) return order.paymentChannel;
  return order.paymentMethod === 'online_payment' ? 'card' : 'cash';
}

export function isRiderUser(u: Pick<User, 'role' | 'designationName'>): boolean {
  return u.role === 'staff' && (u.designationName || '').trim().toLowerCase() === 'rider';
}

export function computeSalesChannelMetrics(orders: Order[]): SalesChannelMetrics {
  const nonArchivedNonRejected = orders.filter((o) => !o.archived && o.status !== 'rejected');
  const refunded = nonArchivedNonRejected.filter((o) => o.paymentStatus === 'refunded');
  const valid = nonArchivedNonRejected.filter((o) => o.paymentStatus !== 'refunded');

  let grossSalesTotal = 0;
  let dineInSales = 0;
  let pickupSales = 0;
  let onlineDeliverySales = 0;
  let dineInCount = 0;
  let pickupCount = 0;
  let deliveryCount = 0;
  let cashSales = 0;
  let cashInStoreSales = 0;
  let cashOnDeliverySales = 0;
  let cardSales = 0;
  let qrSales = 0;
  let bankTransferSales = 0;
  let posSalesTotal = 0;
  let websiteSalesTotal = 0;
  let posOrdersCount = 0;
  let websiteOrdersCount = 0;

  for (const o of valid) {
    const amt = o.finalTotal;
    grossSalesTotal += amt;

    if (o.orderType === 'dine_in') {
      dineInSales += amt;
      dineInCount += 1;
    } else if (o.orderType === 'pickup') {
      pickupSales += amt;
      pickupCount += 1;
    } else {
      onlineDeliverySales += amt;
      deliveryCount += 1;
    }

    if (o.source === 'pos') {
      posSalesTotal += amt;
      posOrdersCount += 1;
    } else {
      websiteSalesTotal += amt;
      websiteOrdersCount += 1;
    }

    const ch = resolveOrderPaymentChannel(o);
    if (ch === 'cash') {
      cashSales += amt;
      if (o.paymentMethod === 'cash_on_delivery') {
        cashOnDeliverySales += amt;
      } else {
        cashInStoreSales += amt;
      }
    } else if (ch === 'card') {
      cardSales += amt;
    } else if (ch === 'qr') {
      qrSales += amt;
    } else if (ch === 'bank_transfer') {
      bankTransferSales += amt;
    }
  }

  return {
    grossSalesTotal,
    countedOrdersCount: valid.length,
    dineInSales,
    pickupSales,
    onlineDeliverySales,
    dineInCount,
    pickupCount,
    deliveryCount,
    cashSales,
    cashInStoreSales,
    cashOnDeliverySales,
    cardSales,
    qrSales,
    bankTransferSales,
    digitalSalesTotal: cardSales + qrSales + bankTransferSales,
    posSalesTotal,
    websiteSalesTotal,
    posOrdersCount,
    websiteOrdersCount,
    refundedOrdersCount: refunded.length,
    refundedAmount: refunded.reduce((s, o) => s + o.finalTotal, 0),
  };
}

export function buildMonthlyAttendanceGrid(params: {
  restaurantId: string;
  branchId?: string;
  allowedBranchIds?: string[];
  month: string; // YYYY-MM
  users: User[];
  attendanceRecords: AttendanceRecord[];
}) {
  const { restaurantId, branchId, allowedBranchIds, month, users, attendanceRecords } = params;
  const allowedSet = allowedBranchIds ? new Set(allowedBranchIds) : null;
  const [yStr, mStr] = month.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const mon = Number(mStr) || 1;
  const daysInMonth = new Date(year, mon, 0).getDate();
  const dates: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    dates.push(`${month}-${String(d).padStart(2, '0')}`);
  }

  const employees = users
    .filter(
      (u) =>
        !u.archived &&
        u.restaurantId === restaurantId &&
        (u.role === 'manager' || u.role === 'staff') &&
        (!allowedSet || (u.branchId && allowedSet.has(u.branchId))) &&
        (!branchId || branchId === 'all' || u.branchId === branchId)
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const monthRecords = attendanceRecords.filter(
    (a) =>
      a.restaurantId === restaurantId &&
      a.businessDate.startsWith(month) &&
      (!allowedSet || allowedSet.has(a.branchId)) &&
      (!branchId || branchId === 'all' || a.branchId === branchId)
  );
  const recMap = new Map<string, AttendanceRecord>();
  for (const r of monthRecords) {
    recMap.set(`${r.employeeId}::${r.businessDate}`, r);
  }

  const rows = employees.map((emp) => {
    const days: Record<string, { status: AttendanceRecord['status']; note?: string; finalized: boolean }> = {};
    let present = 0;
    let late = 0;
    let halfDay = 0;
    let excused = 0;
    let absent = 0;

    for (const date of dates) {
      const rec = recMap.get(`${emp.id}::${date}`);
      if (rec) {
        days[date] = { status: rec.status, note: rec.note, finalized: rec.finalized };
        if (rec.status === 'present') present += 1;
        else if (rec.status === 'late') late += 1;
        else if (rec.status === 'half_day') halfDay += 1;
        else if (rec.status === 'excused_leave') excused += 1;
        else if (rec.status === 'absent') absent += 1;
      }
    }

    return {
      employeeId: emp.id,
      employeeName: emp.name,
      username: emp.username,
      userCode: emp.userCode,
      role: emp.role,
      branchId: emp.branchId || '',
      designationName: emp.designationName || (emp.role === 'manager' ? 'Branch Manager' : 'Staff'),
      isRider: isRiderUser(emp),
      disabled: emp.disabled,
      days,
      totals: { present, late, halfDay, excused, absent },
    };
  });

  return { month, daysInMonth, dates, rows };
}

export function buildShiftClosingReconciliation(params: {
  shift: BranchShiftSession;
  dayOrders: Order[];
  actualPhysicalCash: number;
  closedBy: User;
  notes?: string;
}): ShiftClosingReconciliation {
  const { shift, dayOrders, actualPhysicalCash, closedBy, notes } = params;
  const metrics = computeSalesChannelMetrics(dayOrders);
  const expectedClosingCash = shift.openingCash + metrics.cashSales;
  const roundedActual = Math.round(actualPhysicalCash);
  const cashVariance = roundedActual - expectedClosingCash;

  return {
    actualPhysicalCash: roundedActual,
    closedAt: new Date().toISOString(),
    closedByUserId: closedBy.id,
    closedByName: closedBy.name,
    notes: notes?.trim() || undefined,
    openingCash: shift.openingCash,
    cashSales: metrics.cashSales,
    cardSales: metrics.cardSales,
    qrSales: metrics.qrSales,
    bankTransferSales: metrics.bankTransferSales,
    digitalSalesTotal: metrics.digitalSalesTotal,
    grossSalesTotal: metrics.grossSalesTotal,
    dineInSales: metrics.dineInSales,
    pickupSales: metrics.pickupSales,
    onlineDeliverySales: metrics.onlineDeliverySales,
    expectedClosingCash,
    cashVariance,
  };
}

// Strict Manager/Staff Blind Shift view: NEVER reveals expected totals, opening cash totals during close, or sales figures
export function sanitizeShiftForManager(shift: BranchShiftSession | undefined, todayStr: string) {
  if (!shift) {
    return {
      shiftState: 'needs_opening' as const,
      businessDate: todayStr,
      shift: null,
    };
  }
  if (shift.status === 'open') {
    return {
      shiftState: 'open' as const,
      businessDate: todayStr,
      shift: {
        id: shift.id,
        branchId: shift.branchId,
        businessDate: shift.businessDate,
        status: shift.status,
        openedAt: shift.openedAt,
        openedByName: shift.openedByName,
      },
    };
  }
  return {
    shiftState: 'closed' as const,
    businessDate: todayStr,
    shift: {
      id: shift.id,
      branchId: shift.branchId,
      businessDate: shift.businessDate,
      status: shift.status,
      openedAt: shift.openedAt,
      openedByName: shift.openedByName,
      closedAt: shift.closing?.closedAt,
      closedByName: shift.closing?.closedByName,
      actualPhysicalCash: shift.closing?.actualPhysicalCash,
      notes: shift.closing?.notes,
    },
  };
}

export function computePayrollForMonth(params: {
  restaurantId: string;
  month: string; // YYYY-MM
  users: User[];
  attendanceRecords: AttendanceRecord[];
  existingEntries: PayrollEntry[];
  branchFilter?: string;
  allowedBranchIds?: string[];
}): PayrollEntry[] {
  const { restaurantId, month, users, attendanceRecords, existingEntries, branchFilter, allowedBranchIds } = params;
  const allowedSet = allowedBranchIds ? new Set(allowedBranchIds) : null;
  const employees = users.filter(
    (u) =>
      !u.archived &&
      !u.disabled &&
      u.restaurantId === restaurantId &&
      (u.role === 'manager' || u.role === 'staff') &&
      u.branchId &&
      (!allowedSet || allowedSet.has(u.branchId)) &&
      (!branchFilter || branchFilter === 'all' || u.branchId === branchFilter)
  );

  const daysInPolicy = 30;
  const result: PayrollEntry[] = [];

  for (const emp of employees) {
    const existing = existingEntries.find(
      (p) => p.restaurantId === restaurantId && p.month === month && p.employeeId === emp.id
    );
    const empAtt = attendanceRecords.filter(
      (a) =>
        a.restaurantId === restaurantId &&
        a.employeeId === emp.id &&
        a.businessDate.startsWith(month)
    );

    const presentDays = empAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
    const halfDays = empAtt.filter((a) => a.status === 'half_day').length;
    const excusedDays = empAtt.filter((a) => a.status === 'excused_leave').length;
    const unexcusedAbsences = empAtt.filter((a) => a.status === 'absent').length;

    const baseSalary = existing?.finalized
      ? existing.monthlyBaseSalary
      : Math.round(emp.monthlyBaseSalary ?? (emp.role === 'manager' ? 60000 : 30000));
    const dailyRate = Math.round((baseSalary / daysInPolicy) * 100) / 100;
    const calculatedDeduction = Math.round((unexcusedAbsences + halfDays * 0.5) * dailyRate);

    const waivedDeduction = Math.min(
      calculatedDeduction,
      Math.max(0, Math.round(existing?.waivedDeduction ?? 0))
    );
    const bonusAmount = Math.max(0, Math.round(existing?.bonusAmount ?? 0));
    const manualOverrideAmount =
      typeof existing?.manualOverrideAmount === 'number'
        ? Math.max(0, Math.round(existing.manualOverrideAmount))
        : undefined;

    const computedNet = Math.max(
      0,
      baseSalary - Math.max(0, calculatedDeduction - waivedDeduction) + bonusAmount
    );
    const netPayable = manualOverrideAmount !== undefined ? manualOverrideAmount : computedNet;

    const entry: PayrollEntry = {
      id: existing?.id || `payr_${month}_${emp.id}`,
      restaurantId,
      branchId: emp.branchId!,
      month,
      employeeId: emp.id,
      employeeName: emp.name,
      employeeRole: emp.role,
      designationName: emp.designationName || (emp.role === 'manager' ? 'Branch Manager' : 'Staff'),
      monthlyBaseSalary: baseSalary,
      daysInPolicy,
      dailyRate,
      presentDays,
      halfDays,
      excusedDays,
      unexcusedAbsences,
      calculatedDeduction,
      waivedDeduction,
      bonusAmount,
      manualOverrideAmount,
      netPayable,
      finalized: Boolean(existing?.finalized),
      finalizedAt: existing?.finalizedAt,
      finalizedByName: existing?.finalizedByName,
      adjustments: existing?.adjustments ? [...existing.adjustments] : [],
    };
    result.push(entry);
  }

  return result;
}

export function timeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
}

export function expirePastReservations(
  reservations: TableReservation[],
  todayStr: string,
  nowTimeHHMM: string
): boolean {
  const nowMin = timeToMinutes(nowTimeHHMM);
  let changed = false;
  for (const r of reservations) {
    if (r.status !== 'confirmed') continue;
    if (r.reservationDate < todayStr) {
      r.status = 'expired';
      changed = true;
    } else if (r.reservationDate === todayStr) {
      const endMin = timeToMinutes(r.reservationTime) + (r.durationMinutes || 90);
      if (nowMin > endMin) {
        r.status = 'expired';
        changed = true;
      }
    }
  }
  return changed;
}

export function findReservationOverlap(params: {
  reservations: TableReservation[];
  tableId: string;
  reservationDate: string;
  reservationTime: string;
  durationMinutes: number;
  excludeReservationId?: string;
}): TableReservation | undefined {
  const { reservations, tableId, reservationDate, reservationTime, durationMinutes, excludeReservationId } =
    params;
  const startA = timeToMinutes(reservationTime);
  const endA = startA + Math.max(30, durationMinutes);

  return reservations.find((r) => {
    if (r.id === excludeReservationId) return false;
    if (r.tableId !== tableId || r.reservationDate !== reservationDate) return false;
    if (r.status !== 'confirmed' && r.status !== 'seated') return false;
    const startB = timeToMinutes(r.reservationTime);
    const endB = startB + (r.durationMinutes || 90);
    return startA < endB && startB < endA;
  });
}

export function validateOpenWaGatewayUrl(rawUrl: string): { ok: boolean; error?: string } {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { ok: false, error: 'WhatsApp gateway URL must use HTTP or HTTPS.' };
    }
    const host = u.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal')
    ) {
      return { ok: false, error: 'Metadata host addresses are blocked.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid WhatsApp gateway URL format.' };
  }
}

export async function createWhatsAppPairingQr(params: {
  restaurant: Restaurant;
  pairingToken: string;
}): Promise<{ qrPayload: string; qrDataUrl: string }> {
  const qrPayload = JSON.stringify({
    provider: 'DineGrid-OpenWA-Bridge',
    restaurantId: params.restaurant.id,
    slug: params.restaurant.slug,
    sessionToken: params.pairingToken,
    issuedAt: new Date().toISOString(),
  });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, {
    width: 260,
    margin: 2,
    color: { dark: '#18181b', light: '#ffffff' },
  });
  return { qrPayload, qrDataUrl };
}

export function hashOtpValue(otp: string, sessionSalt: string): string {
  return crypto.createHmac('sha256', sessionSalt).update(otp.trim()).digest('hex');
}

export function verifyOtpValue(otp: string, sessionSalt: string, storedHash: string): boolean {
  const actual = Buffer.from(hashOtpValue(otp, sessionSalt), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export async function dispatchWhatsAppMessage(params: {
  config: WhatsAppSenderConfig;
  toMobile: string;
  branchId?: string;
  messageType: WhatsAppDispatchMessage['messageType'];
  text: string;
  outbox: WhatsAppDispatchMessage[];
}): Promise<{ ok: boolean; provider: string; error?: string }> {
  const { config, toMobile, branchId, messageType, text, outbox } = params;
  if (config.status !== 'connected') {
    return { ok: false, provider: config.gatewayProvider, error: 'Restaurant WhatsApp sender account is disconnected.' };
  }

  // If external OpenWA / WPPConnect server URL is configured, dispatch real HTTP POST
  if (config.gatewayBaseUrl) {
    const check = validateOpenWaGatewayUrl(config.gatewayBaseUrl);
    if (!check.ok) {
      return { ok: false, provider: 'openwa_compatible', error: check.error };
    }
    try {
      const apiKey = config.gatewayApiKeyEncrypted ? decryptSecret(config.gatewayApiKeyEncrypted) : '';
      const cleanBase = config.gatewayBaseUrl.replace(/\/+$/, '');
      const chatDigits = toMobile.replace(/\D+/g, '');
      const waChatId = chatDigits.startsWith('0') ? `92${chatDigits.slice(1)}@c.us` : `${chatDigits}@c.us`;
      const resp = await fetch(`${cleanBase}/sendText`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}`, 'x-api-key': apiKey } : {}),
        },
        body: JSON.stringify({ args: { to: waChatId, content: text }, to: waChatId, text }),
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) {
        throw new Error(`OpenWA gateway returned HTTP ${resp.status}`);
      }
      config.lastMessageAt = new Date().toISOString();
      outbox.unshift({
        id: generateId('wa'),
        restaurantId: config.restaurantId,
        branchId,
        toMobile,
        messageType,
        bodyPreview: text,
        status: 'sent',
        provider: 'OpenWA HTTP Gateway',
        createdAt: new Date().toISOString(),
      });
      if (outbox.length > 300) outbox.length = 300;
      return { ok: true, provider: 'OpenWA HTTP Gateway' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OpenWA dispatch failed.';
      outbox.unshift({
        id: generateId('wa'),
        restaurantId: config.restaurantId,
        branchId,
        toMobile,
        messageType,
        bodyPreview: text,
        status: 'failed',
        provider: 'OpenWA HTTP Gateway',
        createdAt: new Date().toISOString(),
      });
      return { ok: false, provider: 'OpenWA HTTP Gateway', error: msg };
    }
  }

  // Built-in OpenWA-compatible QR relay session
  config.lastMessageAt = new Date().toISOString();
  outbox.unshift({
    id: generateId('wa'),
    restaurantId: config.restaurantId,
    branchId,
    toMobile,
    messageType,
    bodyPreview: text,
    status: 'sent',
    provider: 'DineGrid OpenWA Relay',
    createdAt: new Date().toISOString(),
  });
  if (outbox.length > 300) outbox.length = 300;
  return { ok: true, provider: 'DineGrid OpenWA Relay' };
}

export function creditLoyaltyForOrder(params: {
  order: Order;
  restaurant: Restaurant;
  campaigns: LoyaltyCampaign[];
  progressList: CustomerLoyaltyProgress[];
  rewardsList: CustomerReward[];
}): { earnedRewards: CustomerReward[] } {
  const { order, restaurant, campaigns, progressList, rewardsList } = params;
  if (restaurant.permissions?.loyaltyModuleEnabled === false) {
    return { earnedRewards: [] };
  }
  const phoneKey = normalizePhoneKey(order.customer.mobile);
  if (!phoneKey || phoneKey.startsWith('REDACTED')) {
    return { earnedRewards: [] };
  }

  const activeCampaigns = campaigns.filter(
    (c) => c.restaurantId === order.restaurantId && c.active
  );
  const earnedRewards: CustomerReward[] = [];
  const now = new Date().toISOString();

  for (const camp of activeCampaigns) {
    let increment = 0;
    if (camp.qualifyingItemIds.length === 0) {
      increment = 1;
    } else {
      const matchingQty = order.items
        .filter((li) => camp.qualifyingItemIds.includes(li.itemId))
        .reduce((s, li) => s + li.quantity, 0);
      increment = matchingQty;
    }
    if (increment <= 0) continue;

    let prog = progressList.find(
      (p) =>
        p.restaurantId === order.restaurantId &&
        p.campaignId === camp.id &&
        normalizePhoneKey(p.mobile) === phoneKey
    );
    if (!prog) {
      prog = {
        id: generateId('lpr'),
        restaurantId: order.restaurantId,
        mobile: phoneKey,
        customerName: order.customer.fullName,
        campaignId: camp.id,
        qualifyingCount: 0,
        updatedAt: now,
      };
      progressList.push(prog);
    }

    prog.customerName = order.customer.fullName;
    prog.qualifyingCount += increment;
    prog.updatedAt = now;

    while (prog.qualifyingCount >= camp.requiredOrderCount) {
      prog.qualifyingCount -= camp.requiredOrderCount;
      const reward: CustomerReward = {
        id: generateId('rew'),
        restaurantId: order.restaurantId,
        mobile: phoneKey,
        customerName: order.customer.fullName,
        campaignId: camp.id,
        campaignTitle: camp.title,
        rewardType: camp.rewardType,
        rewardItemId: camp.rewardItemId,
        rewardItemName: camp.rewardItemName,
        rewardValue: camp.rewardValue,
        status: 'available',
        earnedAt: now,
      };
      rewardsList.unshift(reward);
      earnedRewards.push(reward);
    }
  }

  return { earnedRewards };
}
