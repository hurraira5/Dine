import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ActivityLog,
  AddonGroup,
  AttendanceRecord,
  Branch,
  BranchMenuOverride,
  BranchShiftSession,
  CashDepositEntry,
  ConsoleThemeConfig,
  CustomerLoyaltyProgress,
  CustomerReward,
  DeliveryLocation,
  DineInTable,
  DiscountRule,
  DomainRecord,
  EmployeeDesignation,
  Invoice,
  LoyaltyCampaign,
  MenuCategory,
  MenuItem,
  Order,
  OrderPrefixTracker,
  PaymentSubmission,
  PayrollEntry,
  PlatformSettings,
  PosCategory,
  PosMenuItem,
  PublicUser,
  Restaurant,
  RestaurantFloor,
  SupportChatThread,
  TableReservation,
  User,
  WhatsAppDispatchMessage,
  WhatsAppOtpSession,
  WhatsAppSenderConfig,
  Deal,
  DisplayScreen,
} from '../shared/types.ts';
import {
  DEFAULT_CONSOLE_LOGIN_CONFIG,
  normalizeLoginPageConfig,
} from '../shared/loginPageConfig.ts';
import { encryptSecret, generateId, generateReceiptToken, generateUniqueUserCode, hashPassword } from './security.ts';

export interface DatabaseState {
  superAdminClaimed: boolean;
  timingDefaultsApplied?: boolean;
  nextOrderInternalId: number;
  nextInvoiceSeq: number;
  lastSchedulerRunAt?: string;
  platformSettings: PlatformSettings;
  restaurants: Restaurant[];
  branches: Branch[];
  deliveryLocations: DeliveryLocation[];
  users: User[];
  categories: MenuCategory[];
  addonGroups: AddonGroup[];
  menuItems: MenuItem[];
  branchMenuOverrides: BranchMenuOverride[];
  posCategories: PosCategory[];
  posMenuItems: PosMenuItem[];
  discounts: DiscountRule[];
  orders: Order[];
  orderPrefixTrackers: OrderPrefixTracker[];
  invoices: Invoice[];
  paymentSubmissions: PaymentSubmission[];
  domains: DomainRecord[];
  floors: RestaurantFloor[];
  dineInTables: DineInTable[];
  reservations: TableReservation[];
  branchShifts: BranchShiftSession[];
  cashDeposits: CashDepositEntry[];
  designations: EmployeeDesignation[];
  attendanceRecords: AttendanceRecord[];
  payrollEntries: PayrollEntry[];
  whatsappConfigs: WhatsAppSenderConfig[];
  whatsappOutbox: WhatsAppDispatchMessage[];
  whatsappOtpSessions: WhatsAppOtpSession[];
  loyaltyCampaigns: LoyaltyCampaign[];
  loyaltyProgress: CustomerLoyaltyProgress[];
  customerRewards: CustomerReward[];
  supportThreads: SupportChatThread[];
  activityLogs: ActivityLog[];
  deals: Deal[];
  displayScreens: DisplayScreen[];
}

const DATA_FILE = path.resolve('/tmp/dinegrid-platform-db.json');

export function toPublicUser(user: User): PublicUser {
  const { passwordHash: _ignored, ...pub } = user;
  return pub;
}

function createDefaultCentralizedPayments() {
  return {
    bankAccounts: [
      {
        id: 'bank_meezan_1',
        bankName: 'Meezan Bank Limited',
        accountTitle: 'DineGrid Technologies Pvt Ltd',
        accountNumber: '02140104892104',
        iban: 'PK42MEZN0002140104892104',
        branchCode: '0214',
        enabled: true,
        updatedAt: '2026-12-01T09:00:00.000Z',
      },
      {
        id: 'bank_hbl_2',
        bankName: 'Habib Bank Limited (HBL)',
        accountTitle: 'DineGrid Technologies Pvt Ltd',
        accountNumber: '14927901245103',
        iban: 'PK88HABB0014927901245103',
        branchCode: '1492',
        enabled: true,
        updatedAt: '2026-12-01T09:00:00.000Z',
      },
    ],
    raastId: '03000449001',
    tillIdNumber: 'TILL-88492014',
    whatsappNumber: '+92 300 0449001',
    instructions:
      'Transfer invoice amount via Bank IBFT, Raast, or Till ID, then upload your transaction screenshot below or share on WhatsApp for verification.',
    updatedAt: '2026-12-01T09:00:00.000Z',
  };
}

function createDefaultReceiptSettings() {
  return {
    headerText: 'Freshly Prepared · Authentic Taste',
    footerText: 'Thank you for dining with us! Keep this receipt for order inquiries.',
    defaultTemplateId: 'classic_thermal' as const,
    availableTemplateIds: [
      'classic_thermal' as const,
      'modern_orange' as const,
      'compact_minimal' as const,
      'bold_boxed' as const,
    ],
    updatedAt: '2026-12-01T09:00:00.000Z',
  };
}

export function createDefaultConsoleThemeConfig(): ConsoleThemeConfig {
  return {
    presetId: 'reztro_editorial',
    layoutStyle: 'sidebar',
    accentColor: '#FF5E00',
    bgColor: '#F8F7F5',
    surfaceColor: '#FFFFFF',
    subSurfaceColor: '#FAF8F5',
    sidebarBgColor: '#FFFFFF',
    textColor: '#18181B',
    cardRadius: 'rounded',
    updatedAt: '2026-12-01T09:00:00.000Z',
  };
}

export function generateNextUniqueInvoiceNumber(draft: {
  nextInvoiceSeq: number;
  invoices: Pick<Invoice, 'invoiceNumber'>[];
}): string {
  const used = new Set(draft.invoices.map((i) => i.invoiceNumber.toUpperCase()));
  let seq = Math.max(1, Math.floor(Number(draft.nextInvoiceSeq) || 1));
  for (const inv of draft.invoices) {
    const m = /^INV-(\d{6,})$/i.exec(inv.invoiceNumber.trim());
    if (m) {
      const n = Number(m[1]);
      if (!Number.isNaN(n) && n >= seq) {
        seq = n + 1;
      }
    }
  }
  while (true) {
    const candidate = `INV-${String(seq).padStart(6, '0')}`;
    seq += 1;
    if (!used.has(candidate)) {
      draft.nextInvoiceSeq = seq;
      return candidate;
    }
  }
}

function createInitialSeedState(): DatabaseState {
  const nowIso = '2026-12-04T10:00:00.000Z';
  const envSuperPass = process.env.SUPER_ADMIN_PASSWORD?.trim();
  const hasEnvPass = Boolean(envSuperPass && envSuperPass.length >= 8);

  const rest1Id = 'rest_karachigrill';
  const rest2Id = 'rest_lahorespice';

  const brGulshan = 'br_gulshan';
  const brJohar = 'br_johar';
  const brKorangi = 'br_korangi';
  const brDha = 'br_dha';
  const brGulberg = 'br_gulberg';

  const platformSettings: PlatformSettings = {
    companyName: 'DineGrid Technologies (Pvt.) Ltd.',
    companyAddress: 'Suite 402, Shahrah-e-Faisal Business Park, Karachi, Pakistan',
    companyEmail: 'billing@dinegrid.pk',
    companyPhone: '+92 21 3454 9001',
    bankName: 'Meezan Bank Limited',
    bankAccountTitle: 'DineGrid Technologies Pvt Ltd',
    bankAccountIban: 'PK42MEZN0002140104892104',
    invoiceNumberPrefix: 'DG-INV',
    invoiceDueDays: 10,
    currency: 'PKR',
    invoiceTerms:
      'Monthly branch platform fee + 1% commission on pre-discount website sales (cash & online, excluding cancelled/rejected orders). Payable within 10 days of invoice date.',
    defaultFirstBranchFee: 5000,
    defaultExtraBranchFee: 2500,
    defaultCommissionRate: 0.01,
    mainDomain: 'dinegrid.pk',
    wildcardSubdomain: '*.dinegrid.pk',
    serverIp: '139.59.224.81',
    reservedSubdomains: ['console', 'admin', 'www', 'api', 'mail', 'billing'],
    smtpHost: 'smtp.postmarkapp.com',
    whatsappSender: '+92 300 0449001',
    reminderDaysBeforeDue: 3,
    minPasswordLength: 8,
    sessionDurationHours: 12,
    orderIdSwitchThresholdPct: 90,
    maintenanceMode: false,
    maintenanceSchedule: {
      enabled: false,
      message: 'Scheduled system upgrade in progress. Ordering will resume shortly.',
    },
    lastBackupAt: '2026-12-04T04:00:00.000Z',
    centralizedPayments: createDefaultCentralizedPayments(),
    receiptSettings: createDefaultReceiptSettings(),
    consoleLoginConfig: structuredClone(DEFAULT_CONSOLE_LOGIN_CONFIG),
    consoleThemeConfig: createDefaultConsoleThemeConfig(),
  };

  const sampleKey = encryptSecret('pf_sandbox_kgh_9921');
  const sampleSec = encryptSecret('pf_sec_kgh_7842');

  const restaurants: Restaurant[] = [
    {
      id: rest1Id,
      name: 'Karachi Grill House',
      slug: 'karachigrill',
      orderingEnabled: true,
      suspended: false,
      dineInEnabled: false,
      bypassOpeningHours: false,
      taxInclusive: true,
      activatedAt: '2026-10-05T00:00:00.000Z',
      billingCycleDays: 30,
      permissions: {
        bossCanEditAppearance: false,
        bossCanEditTaxAndDelivery: true,
        bossCanSelectReceiptTemplate: true,
        reservationModuleEnabled: false,
        loyaltyModuleEnabled: true,
        posModuleEnabled: true,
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
        tagline: 'Charcoal BBQ, Sizzling Karahi & Traditional Biryani',
        logoText: 'KGH',
      },
      paymentGateway: {
        provider: 'payfast',
        mode: 'sandbox',
        merchantId: 'PF-KGH-4402',
        apiKeyEncrypted: sampleKey.encrypted,
        apiSecretEncrypted: sampleSec.encrypted,
        apiKeyLast4: sampleKey.last4,
        apiSecretLast4: sampleSec.last4,
        allowCash: true,
        lastTestedAt: '2026-12-03T16:10:00.000Z',
        lastTestStatus: 'ok',
      },
      createdAt: '2026-10-05T00:00:00.000Z',
    },
    {
      id: rest2Id,
      name: 'Lahore Spice Kitchen',
      slug: 'lahorespice',
      orderingEnabled: true,
      suspended: false,
      dineInEnabled: false,
      bypassOpeningHours: false,
      taxInclusive: false,
      activatedAt: '2026-11-05T00:00:00.000Z',
      billingCycleDays: 30,
      permissions: {
        bossCanEditAppearance: false,
        bossCanEditTaxAndDelivery: true,
        bossCanSelectReceiptTemplate: true,
        reservationModuleEnabled: false,
        loyaltyModuleEnabled: true,
        posModuleEnabled: true,
      },
      theme: {
        preset: 'emerald',
        primaryColor: '#047857',
        accentColor: '#065f46',
        surfaceTint: '#ecfdf5',
        backgroundColor: '#f8fafc',
        cardStyle: 'bordered',
        buttonRadius: 'rounded',
        fontFamily: 'Outfit',
        tagline: 'Authentic Lahori Handi, Tawa Specialties & Craft Burgers',
        logoText: 'LSK',
      },
      paymentGateway: {
        provider: 'none',
        mode: 'sandbox',
        merchantId: '',
        allowCash: true,
      },
      createdAt: '2026-11-05T00:00:00.000Z',
    },
  ];

  const branches: Branch[] = [
    {
      id: brGulshan,
      restaurantId: rest1Id,
      name: 'Gulshan',
      code: 'KGH-GUL',
      city: 'Karachi',
      address: 'Plot 14-C, Main University Road, Block 13-D, Gulshan-e-Iqbal, Karachi',
      phone: '+92 21 3498 1101',
      lat: 24.918,
      lng: 67.0971,
      isFirstBranch: true,
      orderingEnabled: true,
      checkoutAuthMode: 'guest',
      monthlyFee: 5000,
      commissionRate: 0.01,
      posCommissionEnabled: true,
      taxName: 'GST',
      taxRate: 15,
      codTaxRate: 15,
      onlineTaxRate: 5,
      deliveryCharge: 150,
      receiptTemplateId: 'classic_thermal',
      defaultPrepMinutes: 30,
      openingHours: { openTime: '12:00', closeTime: '23:59', timezone: 'Asia/Karachi' },
      requireOpeningCash: true,
      printers: [
        {
          id: 'prt_gul_kot',
          name: 'Kitchen Grill Thermal 80mm',
          role: 'kitchen',
          connectionType: 'browser_direct',
          paperWidth: 80,
          copies: 1,
          status: 'online',
        },
        {
          id: 'prt_gul_rcp',
          name: 'Front Counter Receipt 88mm',
          role: 'receipt',
          connectionType: 'browser_direct',
          paperWidth: 88,
          copies: 1,
          status: 'online',
        },
      ],
      createdAt: '2026-10-05T00:00:00.000Z',
    },
    {
      id: brJohar,
      restaurantId: rest1Id,
      name: 'Johar',
      code: 'KGH-JOH',
      city: 'Karachi',
      address: 'Shop 7, Continental Trade Centre, Block 15, Gulistan-e-Johar, Karachi',
      phone: '+92 21 3461 2204',
      lat: 24.9204,
      lng: 67.1344,
      isFirstBranch: false,
      orderingEnabled: true,
      monthlyFee: 2500,
      commissionRate: 0.01,
      posCommissionEnabled: true,
      taxName: 'GST',
      taxRate: 15,
      codTaxRate: 15,
      onlineTaxRate: 5,
      deliveryCharge: 180,
      receiptTemplateId: 'modern_orange',
      defaultPrepMinutes: 35,
      openingHours: { openTime: '12:00', closeTime: '23:59', timezone: 'Asia/Karachi' },
      requireOpeningCash: true,
      printers: [
        {
          id: 'prt_joh_both',
          name: 'Main Counter Combined Printer',
          role: 'both',
          connectionType: 'browser_direct',
          paperWidth: 80,
          copies: 1,
          status: 'online',
        },
      ],
      createdAt: '2026-10-05T00:05:00.000Z',
    },
    {
      id: brKorangi,
      restaurantId: rest1Id,
      name: 'Korangi',
      code: 'KGH-KOR',
      city: 'Karachi',
      address: 'Commercial Sector 33-B, Main Korangi Road, Karachi',
      phone: '+92 21 3505 8830',
      lat: 24.8359,
      lng: 67.1636,
      isFirstBranch: false,
      orderingEnabled: true,
      monthlyFee: 2500,
      commissionRate: 0.01,
      posCommissionEnabled: true,
      taxName: 'GST',
      taxRate: 15,
      codTaxRate: 15,
      onlineTaxRate: 8,
      deliveryCharge: 120,
      receiptTemplateId: 'classic_thermal',
      defaultPrepMinutes: 25,
      openingHours: { openTime: '12:00', closeTime: '23:30', timezone: 'Asia/Karachi' },
      requireOpeningCash: true,
      printers: [
        {
          id: 'prt_kor_both',
          name: 'Korangi Counter USB 80mm',
          role: 'both',
          connectionType: 'browser_direct',
          paperWidth: 80,
          copies: 1,
          status: 'online',
        },
      ],
      createdAt: '2026-10-05T00:10:00.000Z',
    },
    {
      id: brDha,
      restaurantId: rest2Id,
      name: 'DHA Phase 5',
      code: 'LSK-DHA',
      city: 'Lahore',
      address: '24-CCA, Sector C Commercial, DHA Phase 5, Lahore',
      phone: '+92 42 3718 5510',
      lat: 31.4697,
      lng: 74.4071,
      isFirstBranch: true,
      orderingEnabled: true,
      monthlyFee: 5000,
      commissionRate: 0.01,
      posCommissionEnabled: true,
      taxName: 'PRA GST',
      taxRate: 16,
      codTaxRate: 16,
      onlineTaxRate: 5,
      deliveryCharge: 150,
      receiptTemplateId: 'bold_boxed',
      defaultPrepMinutes: 30,
      openingHours: { openTime: '12:30', closeTime: '23:59', timezone: 'Asia/Karachi' },
      requireOpeningCash: true,
      printers: [
        {
          id: 'prt_dha_both',
          name: 'DHA Counter Thermal 80mm',
          role: 'both',
          connectionType: 'browser_direct',
          paperWidth: 80,
          copies: 1,
          status: 'online',
        },
      ],
      createdAt: '2026-11-05T00:00:00.000Z',
    },
    {
      id: brGulberg,
      restaurantId: rest2Id,
      name: 'Gulberg',
      code: 'LSK-GLB',
      city: 'Lahore',
      address: '19-B MM Alam Road, Block C2, Gulberg III, Lahore',
      phone: '+92 42 3575 9120',
      lat: 31.5112,
      lng: 74.3514,
      isFirstBranch: false,
      orderingEnabled: true,
      monthlyFee: 2500,
      commissionRate: 0.01,
      posCommissionEnabled: true,
      taxName: 'PRA GST',
      taxRate: 16,
      codTaxRate: 16,
      onlineTaxRate: 5,
      deliveryCharge: 150,
      receiptTemplateId: 'classic_thermal',
      defaultPrepMinutes: 25,
      openingHours: { openTime: '12:00', closeTime: '23:59', timezone: 'Asia/Karachi' },
      requireOpeningCash: true,
      printers: [
        {
          id: 'prt_glb_both',
          name: 'Gulberg Counter 80mm',
          role: 'both',
          connectionType: 'browser_direct',
          paperWidth: 80,
          copies: 1,
          status: 'online',
        },
      ],
      createdAt: '2026-11-05T00:05:00.000Z',
    },
  ];

  const deliveryLocations: DeliveryLocation[] = [
    { id: 'loc_1', restaurantId: rest1Id, branchId: brGulshan, city: 'Karachi', areaName: 'Gulshan-e-Iqbal Block 4', deliveryCharge: 120 },
    { id: 'loc_2', restaurantId: rest1Id, branchId: brGulshan, city: 'Karachi', areaName: 'Gulshan-e-Iqbal Block 7', deliveryCharge: 140 },
    { id: 'loc_3', restaurantId: rest1Id, branchId: brGulshan, city: 'Karachi', areaName: 'Gulshan-e-Iqbal Block 13-D', deliveryCharge: 150 },
    { id: 'loc_4', restaurantId: rest1Id, branchId: brGulshan, city: 'Karachi', areaName: 'Bahadurabad', deliveryCharge: 220 },
    { id: 'loc_5', restaurantId: rest1Id, branchId: brJohar, city: 'Karachi', areaName: 'Gulistan-e-Johar Block 1', deliveryCharge: 160 },
    { id: 'loc_6', restaurantId: rest1Id, branchId: brJohar, city: 'Karachi', areaName: 'Gulistan-e-Johar Block 7', deliveryCharge: 180 },
    { id: 'loc_7', restaurantId: rest1Id, branchId: brJohar, city: 'Karachi', areaName: 'Gulistan-e-Johar Block 15', deliveryCharge: 180 },
    { id: 'loc_8', restaurantId: rest1Id, branchId: brKorangi, city: 'Karachi', areaName: 'Korangi 1', deliveryCharge: 100 },
    { id: 'loc_9', restaurantId: rest1Id, branchId: brKorangi, city: 'Karachi', areaName: 'Korangi 2', deliveryCharge: 120 },
    { id: 'loc_10', restaurantId: rest1Id, branchId: brKorangi, city: 'Karachi', areaName: 'Korangi 3', deliveryCharge: 120 },
    { id: 'loc_11', restaurantId: rest1Id, branchId: brKorangi, city: 'Karachi', areaName: 'Korangi 4', deliveryCharge: 140 },
    { id: 'loc_12', restaurantId: rest2Id, branchId: brDha, city: 'Lahore', areaName: 'DHA Phase 4', deliveryCharge: 180 },
    { id: 'loc_13', restaurantId: rest2Id, branchId: brDha, city: 'Lahore', areaName: 'DHA Phase 5', deliveryCharge: 150 },
    { id: 'loc_14', restaurantId: rest2Id, branchId: brDha, city: 'Lahore', areaName: 'DHA Phase 6', deliveryCharge: 200 },
    { id: 'loc_15', restaurantId: rest2Id, branchId: brGulberg, city: 'Lahore', areaName: 'Gulberg II', deliveryCharge: 150 },
    { id: 'loc_16', restaurantId: rest2Id, branchId: brGulberg, city: 'Lahore', areaName: 'Gulberg III', deliveryCharge: 150 },
    { id: 'loc_17', restaurantId: rest2Id, branchId: brGulberg, city: 'Lahore', areaName: 'Model Town', deliveryCharge: 220 },
  ];

  const users: User[] = [
    {
      id: 'usr_super',
      name: 'Platform Owner',
      email: 'owner@dinegrid.pk',
      username: 'superadmin',
      role: 'super_admin',
      isPrimarySuperAdmin: true,
      passwordHash: hasEnvPass ? hashPassword(envSuperPass!) : '',
      mustChangePassword: false,
      disabled: false,
      tokenVersion: 1,
      createdAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 'usr_boss_kgh',
      name: 'Tariq Mahmood',
      email: 'tariq@karachigrill.pk',
      username: 'boss.karachi',
      role: 'boss',
      restaurantId: rest1Id,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      lastLoginAt: '2026-12-03T18:45:00.000Z',
      createdAt: '2026-10-05T08:00:00.000Z',
    },
    {
      id: 'usr_mgr_gulshan',
      name: 'Bilal Ahmed',
      email: 'bilal.gulshan@karachigrill.pk',
      username: 'mgr.gulshan',
      role: 'manager',
      restaurantId: rest1Id,
      branchId: brGulshan,
      designationId: 'des_kgh_mgr',
      designationName: 'Branch Manager',
      monthlyBaseSalary: 65000,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      lastLoginAt: '2026-12-04T09:15:00.000Z',
      createdAt: '2026-10-05T08:00:00.000Z',
    },
    {
      id: 'usr_stf_gul_kitchen',
      name: 'Waqar Ali',
      email: 'waqar.kitchen@karachigrill.pk',
      username: 'stf.gulshan.kitchen',
      role: 'staff',
      restaurantId: rest1Id,
      branchId: brGulshan,
      designationId: 'des_kgh_chef',
      designationName: 'Head Chef',
      monthlyBaseSalary: 45000,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: '2026-10-10T08:00:00.000Z',
      staffPermissions: {
        canAcceptOrders: true,
        canUpdateStatus: true,
        canPrintSlips: true,
        canAccessKds: true,
        canViewLoyalty: true,
        canRedeemRewards: true,
        canSubmitCashDeposit: false,
        canOpenBranchShift: false,
        canUsePos: false,
        canRefundPos: false,
      },
    },
    {
      id: 'usr_stf_gul_cashier',
      name: 'Nadia Hassan',
      email: 'nadia.cashier@karachigrill.pk',
      username: 'stf.gulshan.cashier',
      role: 'staff',
      restaurantId: rest1Id,
      branchId: brGulshan,
      designationId: 'des_kgh_cashier',
      designationName: 'Front Cashier',
      monthlyBaseSalary: 30000,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: '2026-10-12T08:00:00.000Z',
      staffPermissions: {
        canAcceptOrders: true,
        canUpdateStatus: true,
        canPrintSlips: true,
        canAccessKds: true,
        canViewLoyalty: true,
        canRedeemRewards: true,
        canSubmitCashDeposit: true,
        canOpenBranchShift: true,
        canUsePos: true,
        canRefundPos: false,
      },
    },
    {
      id: 'usr_stf_gul_rider',
      name: 'Asif Khan',
      email: 'asif.rider@karachigrill.pk',
      username: 'stf.gulshan.rider',
      role: 'staff',
      restaurantId: rest1Id,
      branchId: brGulshan,
      designationId: 'des_kgh_rider',
      designationName: 'Rider',
      monthlyBaseSalary: 28000,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: '2026-10-14T08:00:00.000Z',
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
    },
    {
      id: 'usr_mgr_johar',
      name: 'Salman Siddiqui',
      email: 'salman.johar@karachigrill.pk',
      username: 'mgr.johar',
      role: 'manager',
      restaurantId: rest1Id,
      branchId: brJohar,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      lastLoginAt: '2026-12-03T20:10:00.000Z',
      createdAt: '2026-10-05T08:05:00.000Z',
    },
    {
      id: 'usr_mgr_korangi',
      name: 'Kamran Qureshi',
      email: 'kamran.korangi@karachigrill.pk',
      username: 'mgr.korangi',
      role: 'manager',
      restaurantId: rest1Id,
      branchId: brKorangi,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      lastLoginAt: '2026-12-03T19:00:00.000Z',
      createdAt: '2026-10-05T08:10:00.000Z',
    },
    {
      id: 'usr_boss_lsk',
      name: 'Zainab Nawaz',
      email: 'zainab@lahorespice.pk',
      username: 'boss.lahore',
      role: 'boss',
      restaurantId: rest2Id,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      lastLoginAt: '2026-12-02T14:20:00.000Z',
      createdAt: '2026-11-05T09:00:00.000Z',
    },
    {
      id: 'usr_mgr_dha',
      name: 'Hamza Tariq',
      email: 'hamza.dha@lahorespice.pk',
      username: 'mgr.dha',
      role: 'manager',
      restaurantId: rest2Id,
      branchId: brDha,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: '2026-11-05T09:00:00.000Z',
    },
    {
      id: 'usr_mgr_gulberg',
      name: 'Usman Raza',
      email: 'usman.gulberg@lahorespice.pk',
      username: 'mgr.gulberg',
      role: 'manager',
      restaurantId: rest2Id,
      branchId: brGulberg,
      passwordHash: '',
      mustChangePassword: true,
      disabled: false,
      tokenVersion: 1,
      createdAt: '2026-11-05T09:05:00.000Z',
    },
  ];

  const categories: MenuCategory[] = [
    {
      id: 'cat_kgh_bbq',
      restaurantId: rest1Id,
      name: 'Charcoal BBQ',
      description: 'Live coal grilled skewers marinated overnight in house spices.',
      bannerArt: 'bbq',
      sortOrder: 1,
    },
    {
      id: 'cat_kgh_karahi',
      restaurantId: rest1Id,
      name: 'Sizzling Karahi',
      description: 'Wok-fired tomato and ginger karahis cooked fresh to order.',
      bannerArt: 'karahi',
      sortOrder: 2,
    },
    {
      id: 'cat_kgh_biryani',
      restaurantId: rest1Id,
      name: 'Signature Biryani',
      description: 'Long-grain sella basmati layered with spiced meat and saffron.',
      bannerArt: 'biryani',
      sortOrder: 3,
    },
    {
      id: 'cat_kgh_burgers',
      restaurantId: rest1Id,
      name: 'Grill Burgers',
      description: 'Toasted brioche buns with flame-seared patties and house sauces.',
      bannerArt: 'burgers',
      sortOrder: 4,
    },
    {
      id: 'cat_kgh_sides',
      restaurantId: rest1Id,
      name: 'Naan & Sides',
      description: 'Tandoor-baked breads and crisp accompaniments.',
      bannerArt: 'sides',
      sortOrder: 5,
    },
    {
      id: 'cat_kgh_drinks',
      restaurantId: rest1Id,
      name: 'Cold Beverages',
      description: 'House-churned lassi and chilled citrus refreshers.',
      bannerArt: 'drinks',
      sortOrder: 6,
    },
    {
      id: 'cat_lsk_karahi',
      restaurantId: rest2Id,
      name: 'Lahori Karahi & Handi',
      description: 'Butter-finished claypot handis and traditional butt karahi.',
      bannerArt: 'karahi',
      sortOrder: 1,
    },
    {
      id: 'cat_lsk_bbq',
      restaurantId: rest2Id,
      name: 'Tawa & Grill',
      description: 'Smoky tawa chicken, seekh kebabs, and reshmi tikka.',
      bannerArt: 'bbq',
      sortOrder: 2,
    },
    {
      id: 'cat_lsk_sides',
      restaurantId: rest2Id,
      name: 'Tandoor & Drinks',
      description: 'Roghni naan, raita, and fresh mint coolers.',
      bannerArt: 'drinks',
      sortOrder: 3,
    },
  ];

  const addonGroups: AddonGroup[] = [
    {
      id: 'ag_kgh_sauces',
      restaurantId: rest1Id,
      name: 'Dipping Sauces',
      minSelect: 0,
      maxSelect: 3,
      items: [
        { id: 'ad_mint_raita', name: 'Mint Chutney & Raita', price: 50 },
        { id: 'ad_garlic_mayo', name: 'Smoked Garlic Mayo', price: 70 },
        { id: 'ad_imli', name: 'Tamarind Imli Dip', price: 50 },
      ],
    },
    {
      id: 'ag_kgh_extras',
      restaurantId: rest1Id,
      name: 'Extra Toppings & Bread',
      minSelect: 0,
      maxSelect: 3,
      items: [
        { id: 'ad_cheese', name: 'Extra Cheddar Slice', price: 120 },
        { id: 'ad_jalapeno', name: 'Pickled Jalapenos', price: 60 },
        { id: 'ad_roghni_naan', name: 'Add 1 Roghni Naan', price: 110 },
      ],
    },
    {
      id: 'ag_lsk_sauces',
      restaurantId: rest2Id,
      name: 'Lahori Accompaniments',
      minSelect: 0,
      maxSelect: 2,
      items: [
        { id: 'ad_lsk_raita', name: 'Zeera Raita', price: 80 },
        { id: 'ad_lsk_salad', name: 'Kachumber Salad', price: 90 },
      ],
    },
  ];

  const menuItems: MenuItem[] = [
    {
      id: 'item_kgh_1',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_bbq',
      name: 'Reshmi Seekh Kebab',
      description: 'Hand-minced beef and chicken skewers finished over glowing coals with fresh coriander.',
      basePrice: 800,
      variations: [
        { id: 'var_kgh_1_half', name: 'Half (4 Skewers)', price: 800 },
        { id: 'var_kgh_1_full', name: 'Full (8 Skewers)', price: 1450 },
      ],
      addonGroupIds: ['ag_kgh_sauces', 'ag_kgh_extras'],
      popular: true,
      artType: 'seekh_kebab',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_2',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_bbq',
      name: 'Chicken Malai Boti',
      description: 'Boneless thigh cubes steeped in cream, green chilli, and white pepper.',
      basePrice: 950,
      variations: [
        { id: 'var_kgh_2_reg', name: 'Regular (8 pcs)', price: 950 },
        { id: 'var_kgh_2_lg', name: 'Family Platter (16 pcs)', price: 1750 },
      ],
      addonGroupIds: ['ag_kgh_sauces'],
      popular: true,
      artType: 'malai_boti',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_3',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_karahi',
      name: 'Highway Chicken Karahi',
      description: 'Vine-ripened tomato reduction, crushed black pepper, and julienned ginger.',
      basePrice: 1200,
      variations: [
        { id: 'var_kgh_3_half', name: 'Half KG', price: 1200 },
        { id: 'var_kgh_3_full', name: 'Full KG', price: 2250 },
      ],
      addonGroupIds: ['ag_kgh_sauces', 'ag_kgh_extras'],
      popular: true,
      artType: 'chicken_karahi',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_4',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_karahi',
      name: 'Peshawari Mutton Karahi',
      description: 'Tender bone-in goat shoulder seared in clarified butter with green chillies.',
      basePrice: 2100,
      variations: [
        { id: 'var_kgh_4_half', name: 'Half KG', price: 2100 },
        { id: 'var_kgh_4_full', name: 'Full KG', price: 3950 },
      ],
      addonGroupIds: ['ag_kgh_sauces', 'ag_kgh_extras'],
      popular: false,
      artType: 'mutton_karahi',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_5',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_biryani',
      name: 'Karachi Double Masala Biryani',
      description: 'Aromatic spiced chicken layered with saffron rice and roasted potatoes.',
      basePrice: 550,
      variations: [
        { id: 'var_kgh_5_single', name: 'Single Plate', price: 550 },
        { id: 'var_kgh_5_double', name: 'Double Serving', price: 980 },
      ],
      addonGroupIds: ['ag_kgh_sauces'],
      popular: true,
      artType: 'sindhi_biryani',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_6',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_biryani',
      name: 'Smoky Chicken Tikka Biryani',
      description: 'Coal-roasted quarter tikka served atop fragrant biryani rice.',
      basePrice: 720,
      variations: [],
      addonGroupIds: ['ag_kgh_sauces'],
      popular: false,
      artType: 'tikka_biryani',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_7',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_burgers',
      name: 'Double Beef Smash Burger',
      description: 'Two seared beef patties, aged cheddar, caramelized onions, and smoky house sauce.',
      basePrice: 1000,
      variations: [
        { id: 'var_kgh_7_single', name: 'Single Patty', price: 780 },
        { id: 'var_kgh_7_double', name: 'Double Patty', price: 1000 },
        { id: 'var_kgh_7_triple', name: 'Triple Patty', price: 1250 },
      ],
      addonGroupIds: ['ag_kgh_sauces', 'ag_kgh_extras'],
      popular: true,
      artType: 'smash_burger',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_8',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_burgers',
      name: 'Crispy Zinger Crunch',
      description: 'Buttermilk-brined chicken fillet with crisp lettuce and spiced mayo.',
      basePrice: 690,
      variations: [],
      addonGroupIds: ['ag_kgh_sauces', 'ag_kgh_extras'],
      popular: false,
      artType: 'zinger_burger',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_9',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_sides',
      name: 'Garlic Butter Naan',
      description: 'Clay-oven flatbread brushed with roasted garlic and salted butter.',
      basePrice: 140,
      variations: [],
      addonGroupIds: [],
      popular: false,
      artType: 'garlic_naan',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_10',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_sides',
      name: 'Masala Loaded Fries',
      description: 'Crispy skin-on fries dusted with chaat spice and drizzled with garlic mayo.',
      basePrice: 420,
      variations: [],
      addonGroupIds: ['ag_kgh_sauces'],
      popular: true,
      artType: 'loaded_fries',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_11',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_drinks',
      name: 'Sindhri Mango Lassi',
      description: 'Thick chilled yogurt blended with sweet Sindhri mango pulp.',
      basePrice: 360,
      variations: [],
      addonGroupIds: [],
      popular: false,
      artType: 'mango_lassi',
      createdAt: nowIso,
    },
    {
      id: 'item_kgh_12',
      restaurantId: rest1Id,
      categoryId: 'cat_kgh_drinks',
      name: 'Fresh Mint Margarita',
      description: 'Crushed ice, garden mint leaves, fresh lime, and black salt.',
      basePrice: 320,
      variations: [],
      addonGroupIds: [],
      popular: false,
      artType: 'mint_margarita',
      createdAt: nowIso,
    },
    {
      id: 'item_lsk_1',
      restaurantId: rest2Id,
      categoryId: 'cat_lsk_karahi',
      name: 'Desi Ghee Chicken Makhni Handi',
      description: 'Boneless chicken simmered in velvety butter-tomato gravy with kasuri methi.',
      basePrice: 1350,
      variations: [
        { id: 'var_lsk_1_half', name: 'Half Handi', price: 1350 },
        { id: 'var_lsk_1_full', name: 'Full Handi', price: 2450 },
      ],
      addonGroupIds: ['ag_lsk_sauces'],
      popular: true,
      artType: 'chicken_karahi',
      createdAt: nowIso,
    },
    {
      id: 'item_lsk_2',
      restaurantId: rest2Id,
      categoryId: 'cat_lsk_bbq',
      name: 'Lahori Tawa Piece',
      description: 'Spiced quarter chicken crisped on a sizzling iron tawa with green chillies.',
      basePrice: 790,
      variations: [],
      addonGroupIds: ['ag_lsk_sauces'],
      popular: true,
      artType: 'seekh_kebab',
      createdAt: nowIso,
    },
    {
      id: 'item_lsk_3',
      restaurantId: rest2Id,
      categoryId: 'cat_lsk_sides',
      name: 'Roghni Naan',
      description: 'Sesame-crusted tandoor bread baked fresh.',
      basePrice: 120,
      variations: [],
      addonGroupIds: [],
      popular: false,
      artType: 'garlic_naan',
      createdAt: nowIso,
    },
    {
      id: 'item_lsk_4',
      restaurantId: rest2Id,
      categoryId: 'cat_lsk_sides',
      name: 'Chilled Mint Cooler',
      description: 'Fresh mint, lime, and crushed ice.',
      basePrice: 290,
      variations: [],
      addonGroupIds: [],
      popular: true,
      artType: 'mint_margarita',
      createdAt: nowIso,
    },
  ];

  const branchMenuOverrides: BranchMenuOverride[] = [
    {
      branchId: brKorangi,
      itemId: 'item_kgh_7',
      availability: 'off_indefinite',
    },
    {
      branchId: brJohar,
      itemId: 'item_kgh_11',
      availability: 'off_today',
      offUntilDate: '2026-12-04',
    },
  ];

  const posCategories: PosCategory[] = [
    { id: 'pcat_kgh_1', restaurantId: rest1Id, name: 'Counter BBQ', description: 'In-store & phone BBQ items', sortOrder: 1, active: true, createdAt: nowIso },
    { id: 'pcat_kgh_2', restaurantId: rest1Id, name: 'Karahi & Rice', description: 'Wok specials & biryani', sortOrder: 2, active: true, createdAt: nowIso },
    { id: 'pcat_kgh_3', restaurantId: rest1Id, name: 'Breads & Drinks', description: 'Naan, raita & beverages', sortOrder: 3, active: true, createdAt: nowIso },
    { id: 'pcat_lsk_1', restaurantId: rest2Id, name: 'Counter Tawa', description: 'Fresh Lahori tawa specials', sortOrder: 1, active: true, createdAt: nowIso },
    { id: 'pcat_lsk_2', restaurantId: rest2Id, name: 'Burgers & Drinks', description: 'Counter burgers & cold drinks', sortOrder: 2, active: true, createdAt: nowIso },
  ];

  const posMenuItems: PosMenuItem[] = [
    {
      id: 'pitem_kgh_1',
      restaurantId: rest1Id,
      categoryId: 'pcat_kgh_1',
      name: 'POS Chicken Tikka',
      description: 'Charcoal quarter tikka with chutney',
      basePrice: 580,
      variations: [
        { id: 'pvar_tikka_leg', name: 'Leg', price: 580 },
        { id: 'pvar_tikka_chest', name: 'Chest', price: 620 },
      ],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_kgh_2',
      restaurantId: rest1Id,
      categoryId: 'pcat_kgh_1',
      name: 'POS Seekh Kebab (4 pcs)',
      description: 'Beef seekh skewers off the grill',
      basePrice: 820,
      variations: [],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_kgh_3',
      restaurantId: rest1Id,
      categoryId: 'pcat_kgh_2',
      name: 'POS Chicken Karahi',
      description: 'Fresh tomato & ginger karahi',
      basePrice: 1350,
      variations: [
        { id: 'pvar_kar_half', name: 'Half Kg', price: 1350 },
        { id: 'pvar_kar_full', name: 'Full Kg', price: 2550 },
      ],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_kgh_4',
      restaurantId: rest1Id,
      categoryId: 'pcat_kgh_2',
      name: 'POS Sindhi Biryani',
      description: 'Served with raita',
      basePrice: 520,
      variations: [
        { id: 'pvar_bir_reg', name: 'Regular', price: 520 },
        { id: 'pvar_bir_jumbo', name: 'Jumbo', price: 780 },
      ],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_kgh_5',
      restaurantId: rest1Id,
      categoryId: 'pcat_kgh_3',
      name: 'POS Garlic Naan',
      description: 'Tandoori butter garlic naan',
      basePrice: 110,
      variations: [],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_kgh_6',
      restaurantId: rest1Id,
      categoryId: 'pcat_kgh_3',
      name: 'POS Fresh Mint Margarita',
      description: 'Chilled counter beverage',
      basePrice: 280,
      variations: [],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_lsk_1',
      restaurantId: rest2Id,
      categoryId: 'pcat_lsk_1',
      name: 'POS Tawa Chicken',
      description: 'Lahori green chilli tawa chicken',
      basePrice: 1450,
      variations: [],
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'pitem_lsk_2',
      restaurantId: rest2Id,
      categoryId: 'pcat_lsk_2',
      name: 'POS Counter Smash Burger',
      description: 'Double patty with fries',
      basePrice: 950,
      variations: [],
      active: true,
      createdAt: nowIso,
    },
  ];

  const discounts: DiscountRule[] = [
    {
      id: 'disc_kgh_mon',
      restaurantId: rest1Id,
      name: 'Monday Grill Feast 25% Off',
      type: 'percentage',
      value: 25,
      maxDiscountAmount: 1000,
      minOrderAmount: 1000,
      weekdays: [1],
      branchIds: [],
      orderTypes: [],
      applyScope: 'both',
      usageCount: 14,
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'disc_kgh_coupon',
      restaurantId: rest1Id,
      name: 'Karachi Welcome 15% Off',
      couponCode: 'KGH15',
      type: 'percentage',
      value: 15,
      maxDiscountAmount: 600,
      minOrderAmount: 800,
      weekdays: [],
      branchIds: [],
      orderTypes: [],
      applyScope: 'both',
      usageLimitTotal: 500,
      usageLimitPerCustomer: 3,
      usageCount: 42,
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'disc_kgh_freedel',
      restaurantId: rest1Id,
      name: 'Free Delivery Over Rs. 2,000',
      couponCode: 'FREEDEL',
      type: 'free_delivery',
      value: 0,
      minOrderAmount: 2000,
      weekdays: [],
      branchIds: [brGulshan, brJohar],
      orderTypes: ['delivery'],
      applyScope: 'website',
      usageCount: 19,
      active: true,
      createdAt: nowIso,
    },
    {
      id: 'disc_lsk_10',
      restaurantId: rest2Id,
      name: 'Lahore Launch 10% Off',
      couponCode: 'LAHORE10',
      type: 'percentage',
      value: 10,
      maxDiscountAmount: 500,
      minOrderAmount: 1000,
      weekdays: [],
      branchIds: [],
      orderTypes: [],
      applyScope: 'both',
      usageCount: 8,
      active: true,
      createdAt: nowIso,
    },
  ];

  const orders: Order[] = [
    {
      internalId: 1001,
      id: 'ord_seed_1',
      restaurantId: rest1Id,
      branchId: brGulshan,
      orderNumber: 'A-000575',
      receiptToken: generateReceiptToken(),
      orderType: 'delivery',
      status: 'preparing',
      paymentMethod: 'cash_on_delivery',
      paymentStatus: 'pending',
      customer: {
        title: 'Mr.',
        fullName: 'Ahsan Raza',
        mobile: '0300-2189441',
        deliveryArea: 'Gulshan-e-Iqbal Block 13-D',
        deliveryAddress: 'House B-42, Street 6, Block 13-D, Gulshan-e-Iqbal',
        notes: 'Extra green chillies on the side please',
        changeRequest: 5000,
      },
      items: [
        {
          itemId: 'item_kgh_3',
          name: 'Highway Chicken Karahi',
          variationId: 'var_kgh_3_full',
          variationName: 'Full KG',
          unitPrice: 2250,
          addons: [{ addonId: 'ad_roghni_naan', name: 'Add 1 Roghni Naan', price: 110 }],
          quantity: 1,
          lineTotal: 2360,
        },
        {
          itemId: 'item_kgh_1',
          name: 'Reshmi Seekh Kebab',
          variationId: 'var_kgh_1_half',
          variationName: 'Half (4 Skewers)',
          unitPrice: 800,
          addons: [{ addonId: 'ad_mint_raita', name: 'Mint Chutney & Raita', price: 50 }],
          quantity: 1,
          lineTotal: 850,
        },
      ],
      preDiscountTotal: 3210,
      discountName: 'Karachi Welcome 15% Off',
      discountCode: 'KGH15',
      discountAmount: 482,
      deliveryCharge: 150,
      taxRate: 15,
      taxInclusive: true,
      taxAmount: 356,
      finalTotal: 2878,
      estimatedPrepMinutes: 30,
      estimatedReadyAt: '2026-12-04T11:10:00.000Z',
      statusHistory: [
        { status: 'received', at: '2026-12-04T10:35:00.000Z', byUserName: 'Customer Website' },
        { status: 'accepted', at: '2026-12-04T10:37:00.000Z', byUserId: 'usr_mgr_gulshan', byUserName: 'Bilal Ahmed' },
        { status: 'preparing', at: '2026-12-04T10:40:00.000Z', byUserId: 'usr_mgr_gulshan', byUserName: 'Bilal Ahmed' },
      ],
      printedCount: 1,
      createdAt: '2026-12-04T10:35:00.000Z',
    },
    {
      internalId: 1002,
      id: 'ord_seed_2',
      restaurantId: rest1Id,
      branchId: brGulshan,
      orderNumber: 'A-482910',
      receiptToken: generateReceiptToken(),
      orderType: 'pickup',
      status: 'received',
      paymentMethod: 'online_payment',
      paymentStatus: 'paid',
      gatewayTransactionId: 'PF-TXN-883401',
      customer: {
        title: 'Ms.',
        fullName: 'Sana Farooq',
        mobile: '0321-8229012',
        email: 'sana.farooq@example.com',
      },
      items: [
        {
          itemId: 'item_kgh_7',
          name: 'Double Beef Smash Burger',
          variationId: 'var_kgh_7_double',
          variationName: 'Double Patty',
          unitPrice: 1000,
          addons: [{ addonId: 'ad_mint_raita', name: 'Mint Chutney & Raita', price: 50 }],
          quantity: 1,
          lineTotal: 1050,
        },
      ],
      preDiscountTotal: 1050,
      discountAmount: 0,
      deliveryCharge: 0,
      taxRate: 15,
      taxInclusive: true,
      taxAmount: 137,
      finalTotal: 1050,
      estimatedPrepMinutes: 25,
      statusHistory: [
        { status: 'received', at: '2026-12-04T10:52:00.000Z', byUserName: 'Customer Website' },
      ],
      printedCount: 0,
      createdAt: '2026-12-04T10:52:00.000Z',
    },
    {
      internalId: 1003,
      id: 'ord_seed_3',
      restaurantId: rest1Id,
      branchId: brJohar,
      orderNumber: 'A-719204',
      receiptToken: generateReceiptToken(),
      orderType: 'delivery',
      status: 'delivered',
      paymentMethod: 'online_payment',
      paymentStatus: 'paid',
      gatewayTransactionId: 'PF-TXN-883109',
      customer: {
        title: 'Mr.',
        fullName: 'Faisal Nadeem',
        mobile: '0333-3109921',
        deliveryArea: 'Gulistan-e-Johar Block 15',
        deliveryAddress: 'Flat 403, Saima Classic, Block 15',
      },
      items: [
        {
          itemId: 'item_kgh_5',
          name: 'Karachi Double Masala Biryani',
          variationId: 'var_kgh_5_double',
          variationName: 'Double Serving',
          unitPrice: 980,
          addons: [],
          quantity: 3,
          lineTotal: 2940,
        },
        {
          itemId: 'item_kgh_2',
          name: 'Chicken Malai Boti',
          variationId: 'var_kgh_2_lg',
          variationName: 'Family Platter (16 pcs)',
          unitPrice: 1750,
          addons: [],
          quantity: 1,
          lineTotal: 1750,
        },
      ],
      preDiscountTotal: 4690,
      discountAmount: 0,
      deliveryCharge: 180,
      taxRate: 15,
      taxInclusive: true,
      taxAmount: 612,
      finalTotal: 4870,
      estimatedPrepMinutes: 35,
      statusHistory: [
        { status: 'received', at: '2026-12-03T18:10:00.000Z', byUserName: 'Customer Website' },
        { status: 'accepted', at: '2026-12-03T18:12:00.000Z', byUserId: 'usr_mgr_johar', byUserName: 'Salman Siddiqui' },
        { status: 'preparing', at: '2026-12-03T18:18:00.000Z', byUserId: 'usr_mgr_johar', byUserName: 'Salman Siddiqui' },
        { status: 'out_for_delivery', at: '2026-12-03T18:45:00.000Z', byUserId: 'usr_mgr_johar', byUserName: 'Salman Siddiqui' },
        { status: 'delivered', at: '2026-12-03T19:08:00.000Z', byUserId: 'usr_mgr_johar', byUserName: 'Salman Siddiqui' },
      ],
      printedCount: 1,
      createdAt: '2026-12-03T18:10:00.000Z',
    },
    {
      internalId: 1004,
      id: 'ord_seed_4',
      restaurantId: rest1Id,
      branchId: brKorangi,
      orderNumber: 'A-193847',
      receiptToken: generateReceiptToken(),
      orderType: 'delivery',
      status: 'delivered',
      paymentMethod: 'cash_on_delivery',
      paymentStatus: 'paid',
      customer: {
        title: 'Mr.',
        fullName: 'Imran Shaikh',
        mobile: '0312-2093481',
        deliveryArea: 'Korangi 3',
        deliveryAddress: 'House R-112, Sector 33-D, Korangi 3',
      },
      items: [
        {
          itemId: 'item_kgh_3',
          name: 'Highway Chicken Karahi',
          variationId: 'var_kgh_3_half',
          variationName: 'Half KG',
          unitPrice: 1200,
          addons: [],
          quantity: 2,
          lineTotal: 2400,
        },
        {
          itemId: 'item_kgh_9',
          name: 'Garlic Butter Naan',
          unitPrice: 140,
          addons: [],
          quantity: 4,
          lineTotal: 560,
        },
      ],
      preDiscountTotal: 2960,
      discountAmount: 0,
      deliveryCharge: 120,
      taxRate: 15,
      taxInclusive: true,
      taxAmount: 386,
      finalTotal: 3080,
      estimatedPrepMinutes: 25,
      statusHistory: [
        { status: 'received', at: '2026-12-03T15:00:00.000Z', byUserName: 'Customer Website' },
        { status: 'accepted', at: '2026-12-03T15:02:00.000Z', byUserId: 'usr_mgr_korangi', byUserName: 'Kamran Qureshi' },
        { status: 'delivered', at: '2026-12-03T15:42:00.000Z', byUserId: 'usr_mgr_korangi', byUserName: 'Kamran Qureshi' },
      ],
      printedCount: 1,
      createdAt: '2026-12-03T15:00:00.000Z',
    },
    {
      internalId: 1005,
      id: 'ord_seed_5',
      restaurantId: rest2Id,
      branchId: brDha,
      orderNumber: 'A-309412',
      receiptToken: generateReceiptToken(),
      orderType: 'delivery',
      status: 'delivered',
      paymentMethod: 'cash_on_delivery',
      paymentStatus: 'paid',
      customer: {
        title: 'Mrs.',
        fullName: 'Hina Malik',
        mobile: '0301-8441200',
        deliveryArea: 'DHA Phase 5',
        deliveryAddress: 'House 88-J, Sector J, DHA Phase 5, Lahore',
      },
      items: [
        {
          itemId: 'item_lsk_1',
          name: 'Desi Ghee Chicken Makhni Handi',
          variationId: 'var_lsk_1_full',
          variationName: 'Full Handi',
          unitPrice: 2450,
          addons: [{ addonId: 'ad_lsk_raita', name: 'Zeera Raita', price: 80 }],
          quantity: 1,
          lineTotal: 2530,
        },
        {
          itemId: 'item_lsk_3',
          name: 'Roghni Naan',
          unitPrice: 120,
          addons: [],
          quantity: 4,
          lineTotal: 480,
        },
      ],
      preDiscountTotal: 3010,
      discountAmount: 0,
      deliveryCharge: 150,
      taxRate: 16,
      taxInclusive: false,
      taxAmount: 482,
      finalTotal: 3642,
      estimatedPrepMinutes: 30,
      statusHistory: [
        { status: 'received', at: '2026-12-03T19:20:00.000Z', byUserName: 'Customer Website' },
        { status: 'delivered', at: '2026-12-03T20:05:00.000Z', byUserId: 'usr_mgr_dha', byUserName: 'Hamza Tariq' },
      ],
      printedCount: 1,
      createdAt: '2026-12-03T19:20:00.000Z',
    },
  ];

  const orderPrefixTrackers: OrderPrefixTracker[] = [
    {
      restaurantId: rest1Id,
      currentPrefix: 'A',
      usedNumbers: ['A-000575', 'A-482910', 'A-719204', 'A-193847'],
    },
    {
      restaurantId: rest2Id,
      currentPrefix: 'A',
      usedNumbers: ['A-309412'],
    },
  ];

  // Historical invoices aligned with 30-day cycles per restaurant onboarding date:
  // Karachi Grill House activated 2026-10-05 -> Cycle 1: 2026-10-05 to 2026-11-04, Cycle 2: 2026-11-04 to 2026-12-04
  // Lahore Spice Kitchen activated 2026-11-05 -> Cycle 1: 2026-11-05 to 2026-12-05
  const invoices: Invoice[] = [
    {
      id: 'inv_kgh_cycle_2',
      invoiceNumber: 'DG-INV-KGH-C002',
      restaurantId: rest1Id,
      restaurantName: 'Karachi Grill House',
      billingMonth: '2026-11',
      cycleNumber: 2,
      periodStart: '2026-11-04',
      periodEnd: '2026-12-04',
      periodLabel: '4 Nov 2026 – 4 Dec 2026 (Cycle #2)',
      issueDate: '2026-12-04',
      generatedBy: 'scheduler',
      status: 'unpaid',
      createdAt: '2026-12-04T00:05:00.000Z',
      dueDate: '2026-12-14',
      sentAt: '2026-12-04T08:15:00.000Z',
      lines: [
        {
          branchId: brGulshan,
          branchName: 'Gulshan',
          isFirstBranch: true,
          monthlyFee: 5000,
          commissionRate: 0.01,
          countedOrdersCount: 184,
          preDiscountSales: 400000,
          totalDiscountsGiven: 28000,
          finalCollectedSales: 372000,
          commissionAmount: 4000,
          branchTotal: 9000,
        },
        {
          branchId: brJohar,
          branchName: 'Johar',
          isFirstBranch: false,
          monthlyFee: 2500,
          commissionRate: 0.01,
          countedOrdersCount: 112,
          preDiscountSales: 250000,
          totalDiscountsGiven: 15000,
          finalCollectedSales: 235000,
          commissionAmount: 2500,
          branchTotal: 5000,
        },
        {
          branchId: brKorangi,
          branchName: 'Korangi',
          isFirstBranch: false,
          monthlyFee: 2500,
          commissionRate: 0.01,
          countedOrdersCount: 74,
          preDiscountSales: 150000,
          totalDiscountsGiven: 6000,
          finalCollectedSales: 144000,
          commissionAmount: 1500,
          branchTotal: 4000,
        },
      ],
      totalFixedFee: 10000,
      totalPreDiscountSales: 800000,
      totalDiscountsGiven: 49000,
      totalFinalSales: 751000,
      totalCommission: 8000,
      grandTotal: 18000,
    },
    {
      id: 'inv_kgh_cycle_1',
      invoiceNumber: 'DG-INV-KGH-C001',
      restaurantId: rest1Id,
      restaurantName: 'Karachi Grill House',
      billingMonth: '2026-10',
      cycleNumber: 1,
      periodStart: '2026-10-05',
      periodEnd: '2026-11-04',
      periodLabel: '5 Oct 2026 – 4 Nov 2026 (Cycle #1)',
      issueDate: '2026-11-04',
      generatedBy: 'scheduler',
      status: 'paid',
      createdAt: '2026-11-04T00:05:00.000Z',
      dueDate: '2026-11-14',
      sentAt: '2026-11-04T09:30:00.000Z',
      paidAt: '2026-11-09',
      paymentMethod: 'Bank Transfer (IBFT)',
      paymentNote: 'Received in Meezan Bank ref #MB-994812',
      lines: [
        {
          branchId: brGulshan,
          branchName: 'Gulshan',
          isFirstBranch: true,
          monthlyFee: 5000,
          commissionRate: 0.01,
          countedOrdersCount: 162,
          preDiscountSales: 350000,
          totalDiscountsGiven: 20000,
          finalCollectedSales: 330000,
          commissionAmount: 3500,
          branchTotal: 8500,
        },
        {
          branchId: brJohar,
          branchName: 'Johar',
          isFirstBranch: false,
          monthlyFee: 2500,
          commissionRate: 0.01,
          countedOrdersCount: 95,
          preDiscountSales: 210000,
          totalDiscountsGiven: 10000,
          finalCollectedSales: 200000,
          commissionAmount: 2100,
          branchTotal: 4600,
        },
        {
          branchId: brKorangi,
          branchName: 'Korangi',
          isFirstBranch: false,
          monthlyFee: 2500,
          commissionRate: 0.01,
          countedOrdersCount: 64,
          preDiscountSales: 130000,
          totalDiscountsGiven: 5000,
          finalCollectedSales: 125000,
          commissionAmount: 1300,
          branchTotal: 3800,
        },
      ],
      totalFixedFee: 10000,
      totalPreDiscountSales: 690000,
      totalDiscountsGiven: 35000,
      totalFinalSales: 655000,
      totalCommission: 6900,
      grandTotal: 16900,
    },
  ];

  const paymentSubmissions: PaymentSubmission[] = [];

  const domains: DomainRecord[] = [
    {
      id: 'dom_kgh_sub',
      restaurantId: rest1Id,
      hostname: 'karachigrill.dinegrid.pk',
      type: 'subdomain',
      isPrimary: false,
      status: 'active',
      sslStatus: 'issued',
      dnsTargetIp: platformSettings.serverIp,
      dnsCnameTarget: 'karachigrill.dinegrid.pk',
      createdAt: '2026-10-05T08:00:00.000Z',
      verifiedAt: '2026-10-05T08:00:00.000Z',
    },
    {
      id: 'dom_kgh_custom',
      restaurantId: rest1Id,
      hostname: 'order.karachigrill.pk',
      type: 'custom',
      isPrimary: true,
      status: 'active',
      sslStatus: 'issued',
      dnsTargetIp: platformSettings.serverIp,
      dnsCnameTarget: 'karachigrill.dinegrid.pk',
      createdAt: '2026-10-08T11:00:00.000Z',
      verifiedAt: '2026-10-08T11:25:00.000Z',
    },
    {
      id: 'dom_lsk_sub',
      restaurantId: rest2Id,
      hostname: 'lahorespice.dinegrid.pk',
      type: 'subdomain',
      isPrimary: true,
      status: 'active',
      sslStatus: 'issued',
      dnsTargetIp: platformSettings.serverIp,
      dnsCnameTarget: 'lahorespice.dinegrid.pk',
      createdAt: '2026-11-05T09:00:00.000Z',
      verifiedAt: '2026-11-05T09:00:00.000Z',
    },
    {
      id: 'dom_lsk_custom',
      restaurantId: rest2Id,
      hostname: 'lahorespicekitchen.pk',
      type: 'custom',
      isPrimary: false,
      status: 'pending',
      sslStatus: 'pending',
      dnsTargetIp: platformSettings.serverIp,
      dnsCnameTarget: 'lahorespice.dinegrid.pk',
      createdAt: '2026-12-01T13:00:00.000Z',
    },
  ];

  const floors: RestaurantFloor[] = [
    { id: 'flr_gul_0', restaurantId: rest1Id, branchId: brGulshan, name: 'Ground Floor', sortOrder: 1 },
    { id: 'flr_gul_1', restaurantId: rest1Id, branchId: brGulshan, name: 'First Floor Terrace', sortOrder: 2 },
    { id: 'flr_gul_vip', restaurantId: rest1Id, branchId: brGulshan, name: 'VIP Lounge', sortOrder: 3 },
    { id: 'flr_joh_0', restaurantId: rest1Id, branchId: brJohar, name: 'Ground Floor', sortOrder: 1 },
    { id: 'flr_dha_0', restaurantId: rest2Id, branchId: brDha, name: 'Ground Floor', sortOrder: 1 },
  ];

  const dineInTables: DineInTable[] = [
    { id: 'tbl_gul_1', restaurantId: rest1Id, branchId: brGulshan, floorId: 'flr_gul_0', floorName: 'Ground Floor', tableNumber: 'T-01', seats: 4, dailyCode: '4821', active: true },
    { id: 'tbl_gul_2', restaurantId: rest1Id, branchId: brGulshan, floorId: 'flr_gul_0', floorName: 'Ground Floor', tableNumber: 'T-02', seats: 4, dailyCode: '4821', active: true },
    { id: 'tbl_gul_3', restaurantId: rest1Id, branchId: brGulshan, floorId: 'flr_gul_vip', floorName: 'VIP Lounge', tableNumber: 'VIP-01', seats: 8, dailyCode: '4821', active: true },
    { id: 'tbl_joh_1', restaurantId: rest1Id, branchId: brJohar, floorId: 'flr_joh_0', floorName: 'Ground Floor', tableNumber: 'T-01', seats: 4, dailyCode: '7194', active: true },
    { id: 'tbl_dha_1', restaurantId: rest2Id, branchId: brDha, floorId: 'flr_dha_0', floorName: 'Ground Floor', tableNumber: 'T-01', seats: 4, dailyCode: '5502', active: true },
  ];

  const reservations: TableReservation[] = [];

  const branchShifts: BranchShiftSession[] = [
    {
      id: 'shf_seed_gul_dec04',
      restaurantId: rest1Id,
      branchId: brGulshan,
      businessDate: '2026-12-04',
      status: 'closed',
      openingCash: 10000,
      openedAt: '2026-12-04T07:00:00.000Z',
      openedByUserId: 'usr_mgr_gulshan',
      openedByName: 'Bilal Ahmed',
      closing: {
        actualPhysicalCash: 12750,
        closedAt: '2026-12-04T19:00:00.000Z',
        closedByUserId: 'usr_mgr_gulshan',
        closedByName: 'Bilal Ahmed',
        notes: 'Closing count verified at end of night shift.',
        openingCash: 10000,
        cashSales: 2878,
        cardSales: 1050,
        qrSales: 0,
        bankTransferSales: 0,
        digitalSalesTotal: 1050,
        grossSalesTotal: 3928,
        dineInSales: 0,
        pickupSales: 1050,
        onlineDeliverySales: 2878,
        expectedClosingCash: 12878,
        cashVariance: -128,
      },
    },
  ];

  const cashDeposits: CashDepositEntry[] = [
    {
      id: 'dep_seed_gul_dec04',
      restaurantId: rest1Id,
      branchId: brGulshan,
      shiftId: 'shf_seed_gul_dec04',
      businessDate: '2026-12-04',
      depositedAmount: 12750,
      depositReference: 'MEEZAN-DEP-44019',
      submittedAt: '2026-12-04T19:20:00.000Z',
      submittedByUserId: 'usr_mgr_gulshan',
      submittedByName: 'Bilal Ahmed',
      submittedByRole: 'manager',
      whatsappSent: true,
      bossVerifiedStatus: 'matched',
      bossNote: 'Matches physical closing drawer cash.',
    },
  ];

  const designations: EmployeeDesignation[] = [
    { id: 'des_kgh_mgr', restaurantId: rest1Id, name: 'Branch Manager', defaultMonthlySalary: 65000, createdAt: '2026-10-05T08:00:00.000Z' },
    { id: 'des_kgh_chef', restaurantId: rest1Id, name: 'Head Chef', defaultMonthlySalary: 45000, createdAt: '2026-10-05T08:00:00.000Z' },
    { id: 'des_kgh_cashier', restaurantId: rest1Id, name: 'Front Cashier', defaultMonthlySalary: 30000, createdAt: '2026-10-05T08:00:00.000Z' },
    { id: 'des_kgh_rider', restaurantId: rest1Id, name: 'Rider', defaultMonthlySalary: 28000, createdAt: '2026-10-05T08:00:00.000Z' },
    { id: 'des_lsk_mgr', restaurantId: rest2Id, name: 'Branch Manager', defaultMonthlySalary: 60000, createdAt: '2026-11-05T09:00:00.000Z' },
    { id: 'des_lsk_rider', restaurantId: rest2Id, name: 'Rider', defaultMonthlySalary: 28000, createdAt: '2026-11-05T09:00:00.000Z' },
  ];

  const attendanceRecords: AttendanceRecord[] = [
    {
      id: 'att_seed_1',
      restaurantId: rest1Id,
      branchId: brGulshan,
      employeeId: 'usr_mgr_gulshan',
      employeeName: 'Bilal Ahmed',
      employeeRole: 'manager',
      businessDate: '2026-12-04',
      status: 'present',
      finalized: false,
      markedByUserId: 'usr_mgr_gulshan',
      markedByName: 'Bilal Ahmed',
      updatedAt: '2026-12-04T07:15:00.000Z',
    },
    {
      id: 'att_seed_2',
      restaurantId: rest1Id,
      branchId: brGulshan,
      employeeId: 'usr_stf_gul_kitchen',
      employeeName: 'Waqar Ali',
      employeeRole: 'staff',
      businessDate: '2026-12-04',
      status: 'present',
      finalized: false,
      markedByUserId: 'usr_mgr_gulshan',
      markedByName: 'Bilal Ahmed',
      updatedAt: '2026-12-04T07:15:00.000Z',
    },
    {
      id: 'att_seed_3',
      restaurantId: rest1Id,
      branchId: brGulshan,
      employeeId: 'usr_stf_gul_cashier',
      employeeName: 'Nadia Hassan',
      employeeRole: 'staff',
      businessDate: '2026-12-04',
      status: 'absent',
      note: 'Unexcused absence',
      finalized: false,
      markedByUserId: 'usr_mgr_gulshan',
      markedByName: 'Bilal Ahmed',
      updatedAt: '2026-12-04T07:15:00.000Z',
    },
  ];

  const payrollEntries: PayrollEntry[] = [];

  const whatsappConfigs: WhatsAppSenderConfig[] = [
    {
      restaurantId: rest1Id,
      status: 'disconnected',
      gatewayProvider: 'openwa_compatible',
    },
    {
      restaurantId: rest2Id,
      status: 'disconnected',
      gatewayProvider: 'openwa_compatible',
    },
  ];

  const whatsappOutbox: WhatsAppDispatchMessage[] = [];
  const whatsappOtpSessions: WhatsAppOtpSession[] = [];

  const loyaltyCampaigns: LoyaltyCampaign[] = [
    {
      id: 'loy_kgh_1',
      restaurantId: rest1Id,
      title: 'Signature Grill Rewards — Order 5 Times, Get Mint Margarita Free',
      description: 'Place 5 qualifying online orders at Karachi Grill House and unlock a complimentary Mint Margarita.',
      qualifyingItemIds: [],
      requiredOrderCount: 5,
      rewardType: 'free_item',
      rewardItemId: 'item_kgh_12',
      rewardItemName: 'Fresh Mint Margarita',
      rewardValue: 320,
      active: true,
      createdAt: '2026-11-01T10:00:00.000Z',
    },
  ];

  const loyaltyProgress: CustomerLoyaltyProgress[] = [
    {
      id: 'lpr_seed_1',
      restaurantId: rest1Id,
      mobile: '0300-4455110',
      customerName: 'Ahmed Raza',
      campaignId: 'loy_kgh_1',
      qualifyingCount: 3,
      updatedAt: '2026-12-04T10:40:00.000Z',
    },
  ];

  const customerRewards: CustomerReward[] = [
    {
      id: 'rew_seed_1',
      restaurantId: rest1Id,
      mobile: '0321-8229012',
      customerName: 'Sana Farooq',
      campaignId: 'loy_kgh_1',
      campaignTitle: 'Signature Grill Rewards — Order 5 Times, Get Mint Margarita Free',
      rewardType: 'free_item',
      rewardItemId: 'item_kgh_12',
      rewardItemName: 'Fresh Mint Margarita',
      rewardValue: 320,
      status: 'available',
      earnedAt: '2026-12-04T10:52:00.000Z',
    },
  ];

  const activityLogs: ActivityLog[] = [
    {
      id: generateId('log'),
      at: '2026-12-04T08:15:00.000Z',
      userId: 'usr_super',
      userName: 'Platform Owner',
      role: 'super_admin',
      restaurantId: rest1Id,
      restaurantName: 'Karachi Grill House',
      action: 'INVOICE_SENT',
      oldValue: 'draft',
      newValue: 'DG-INV-KGH-C002 (PKR 18,000)',
      ipAddress: '103.255.4.18',
      protectedRetention: true,
    },
    {
      id: generateId('log'),
      at: '2026-12-03T16:10:00.000Z',
      userId: 'usr_super',
      userName: 'Platform Owner',
      role: 'super_admin',
      restaurantId: rest1Id,
      restaurantName: 'Karachi Grill House',
      action: 'GATEWAY_CONFIG_UPDATED',
      oldValue: 'none',
      newValue: 'payfast (sandbox) merchant PF-KGH-4402',
      ipAddress: '103.255.4.18',
    },
    {
      id: generateId('log'),
      at: '2026-12-04T10:37:00.000Z',
      userId: 'usr_mgr_gulshan',
      userName: 'Bilal Ahmed',
      role: 'manager',
      restaurantId: rest1Id,
      restaurantName: 'Karachi Grill House',
      branchId: brGulshan,
      branchName: 'Gulshan',
      action: 'ORDER_STATUS_CHANGED',
      oldValue: 'received',
      newValue: 'A-000575 -> accepted',
      ipAddress: '110.39.18.42',
    },
  ];

  return {
    superAdminClaimed: hasEnvPass,
    nextOrderInternalId: 1006,
    nextInvoiceSeq: 3,
    platformSettings,
    restaurants,
    branches,
    deliveryLocations,
    users,
    categories,
    addonGroups,
    menuItems,
    branchMenuOverrides,
    posCategories,
    posMenuItems,
    discounts,
    orders,
    orderPrefixTrackers,
    invoices,
    paymentSubmissions,
    domains,
    floors,
    dineInTables,
    reservations,
    branchShifts,
    cashDeposits,
    designations,
    attendanceRecords,
    payrollEntries,
    whatsappConfigs,
    whatsappOutbox,
    whatsappOtpSessions,
    loyaltyCampaigns,
    loyaltyProgress,
    customerRewards,
    supportThreads: [],
    deals: [],
    displayScreens: [],
    activityLogs,
  };
}

class PlatformDatabase {
  public state: DatabaseState;

  constructor() {
    this.state = this.load();
    this.migrateLoadedState();
    const envSuperPass = process.env.SUPER_ADMIN_PASSWORD?.trim();
    if (envSuperPass && envSuperPass.length >= 8) {
      const superUser = this.state.users.find((u) => u.role === 'super_admin');
      if (superUser) {
        superUser.passwordHash = hashPassword(envSuperPass);
        this.state.superAdminClaimed = true;
      }
    }
  }

  private migrateLoadedState(): void {
    if (!this.state.platformSettings.centralizedPayments) {
      this.state.platformSettings.centralizedPayments = createDefaultCentralizedPayments();
    }
    if (!this.state.platformSettings.receiptSettings) {
      this.state.platformSettings.receiptSettings = createDefaultReceiptSettings();
    }
    this.state.platformSettings.consoleLoginConfig = normalizeLoginPageConfig(
      this.state.platformSettings.consoleLoginConfig
    );
    if (!this.state.platformSettings.maintenanceSchedule) {
      this.state.platformSettings.maintenanceSchedule = {
        enabled: false,
        message: 'Scheduled system upgrade in progress. Ordering will resume shortly.',
      };
    }
    if (!this.state.platformSettings.consoleThemeConfig) {
      this.state.platformSettings.consoleThemeConfig = createDefaultConsoleThemeConfig();
    }
    if (!Array.isArray(this.state.posCategories)) this.state.posCategories = [];
    if (!Array.isArray(this.state.posMenuItems)) this.state.posMenuItems = [];
    if (!Array.isArray(this.state.paymentSubmissions)) this.state.paymentSubmissions = [];
    if (!Array.isArray(this.state.floors)) this.state.floors = [];
    if (!Array.isArray(this.state.reservations)) this.state.reservations = [];
    if (!Array.isArray(this.state.branchShifts)) this.state.branchShifts = [];
    if (!Array.isArray(this.state.cashDeposits)) this.state.cashDeposits = [];
    if (!Array.isArray(this.state.designations)) this.state.designations = [];
    if (!Array.isArray(this.state.attendanceRecords)) this.state.attendanceRecords = [];
    if (!Array.isArray(this.state.payrollEntries)) this.state.payrollEntries = [];
    if (!Array.isArray(this.state.whatsappConfigs)) this.state.whatsappConfigs = [];
    if (!Array.isArray(this.state.whatsappOutbox)) this.state.whatsappOutbox = [];
    if (!Array.isArray(this.state.whatsappOtpSessions)) this.state.whatsappOtpSessions = [];
    if (!Array.isArray(this.state.loyaltyCampaigns)) this.state.loyaltyCampaigns = [];
    if (!Array.isArray(this.state.loyaltyProgress)) this.state.loyaltyProgress = [];
    if (!Array.isArray(this.state.customerRewards)) this.state.customerRewards = [];
    if (!Array.isArray(this.state.supportThreads)) this.state.supportThreads = [];
    if (!Array.isArray(this.state.deals)) this.state.deals = [];
    if (!Array.isArray(this.state.displayScreens)) this.state.displayScreens = [];

    const nowIso = new Date().toISOString();

    this.state.restaurants.forEach((r) => {
      if (typeof r.suspended !== 'boolean') r.suspended = false;
      if (!r.activatedAt) r.activatedAt = r.createdAt;
      if (!r.billingCycleDays) r.billingCycleDays = 30;
      if (!r.permissions) {
        r.permissions = {
          bossCanEditAppearance: false,
          bossCanEditTaxAndDelivery: true,
          bossCanSelectReceiptTemplate: true,
          reservationModuleEnabled: false,
          loyaltyModuleEnabled: true,
          posModuleEnabled: true,
        };
      } else {
        if (typeof r.permissions.reservationModuleEnabled !== 'boolean') {
          r.permissions.reservationModuleEnabled = false;
        }
        if (typeof r.permissions.loyaltyModuleEnabled !== 'boolean') {
          r.permissions.loyaltyModuleEnabled = true;
        }
        if (typeof r.permissions.posModuleEnabled !== 'boolean') {
          r.permissions.posModuleEnabled = true;
        }
      }
      if (!r.theme.backgroundColor) r.theme.backgroundColor = '#fafafa';
      if (!r.theme.cardStyle) r.theme.cardStyle = 'bordered';
      if (!r.theme.buttonRadius) r.theme.buttonRadius = 'rounded';
      if (!this.state.whatsappConfigs.some((w) => w.restaurantId === r.id)) {
        this.state.whatsappConfigs.push({
          restaurantId: r.id,
          status: 'disconnected',
          gatewayProvider: 'openwa_compatible',
        });
      }
      if (
        !r.archived &&
        !this.state.designations.some(
          (d) => d.restaurantId === r.id && d.name.trim().toLowerCase() === 'rider'
        )
      ) {
        this.state.designations.push({
          id: generateId('desig'),
          restaurantId: r.id,
          name: 'Rider',
          defaultMonthlySalary: 28000,
          createdAt: nowIso,
        });
      }
    });

    if (!this.state.timingDefaultsApplied) {
      this.state.restaurants.forEach((r) => {
        r.bypassOpeningHours = false;
      });
      this.state.timingDefaultsApplied = true;
    }

    this.state.branches.forEach((b) => {
      const parentRest = this.state.restaurants.find((r) => r.id === b.restaurantId);
      if (typeof b.posEnabled !== 'boolean') {
        b.posEnabled = parentRest?.permissions?.posModuleEnabled !== false;
      }
      if (typeof b.dineInEnabled !== 'boolean') {
        b.dineInEnabled = Boolean(parentRest?.dineInEnabled);
      }
      if (typeof b.webOrderingEnabled !== 'boolean') {
        b.webOrderingEnabled = b.orderingEnabled !== false;
      }
      if (!b.taxName) b.taxName = 'GST';
      if (typeof b.codTaxRate !== 'number') b.codTaxRate = b.taxRate;
      if (typeof b.onlineTaxRate !== 'number') b.onlineTaxRate = b.taxRate;
      if (typeof b.posCommissionEnabled !== 'boolean') b.posCommissionEnabled = true;
      if (typeof b.requireOpeningCash !== 'boolean') b.requireOpeningCash = true;
      if (!b.openingHours) {
        b.openingHours = { openTime: '12:00', closeTime: '23:59', timezone: 'Asia/Karachi' };
      }
      if (!b.receiptTemplateId) b.receiptTemplateId = 'classic_thermal';
      if (!b.checkoutAuthMode) b.checkoutAuthMode = 'guest';
      b.printers.forEach((p) => {
        if (p.connectionType === 'usb') p.connectionType = 'browser_direct';
      });
      if (!this.state.floors.some((f) => f.branchId === b.id)) {
        this.state.floors.push({
          id: `flr_${b.id}_ground`,
          restaurantId: b.restaurantId,
          branchId: b.id,
          name: 'Ground Floor',
          sortOrder: 1,
        });
      }
    });

    this.state.restaurants.forEach((r) => {
      if (typeof r.showStorefrontName !== 'boolean') r.showStorefrontName = true;
      if (r.menuLayout !== 'list' && r.menuLayout !== 'grid') r.menuLayout = 'grid';
      if (!r.consoleThemeConfig) {
        r.consoleThemeConfig = structuredClone(
          this.state.platformSettings.consoleThemeConfig || createDefaultConsoleThemeConfig()
        );
      }
      if (!Array.isArray(r.promoSlides)) r.promoSlides = [];
    });

    this.state.invoices.forEach((inv) => {
      if (typeof inv.visibleToBoss !== 'boolean') {
        inv.visibleToBoss = inv.status !== 'draft';
      }
    });
    if (typeof this.state.nextInvoiceSeq !== 'number' || this.state.nextInvoiceSeq < 1) {
      this.state.nextInvoiceSeq = 1;
    }

    this.state.dineInTables.forEach((t) => {
      if (!t.floorId) {
        const fl = this.state.floors.find((f) => f.branchId === t.branchId);
        if (fl) {
          t.floorId = fl.id;
          t.floorName = fl.name;
        }
      }
      if (typeof t.pinActive !== 'boolean') {
        t.pinActive = Boolean(t.dailyCode && /^\d{3}$/.test(t.dailyCode));
      }
    });

    // Guarantee at least one Primary Super Admin account exists on upgraded DBs
    const activeSupers = this.state.users.filter((u) => u.role === 'super_admin' && !u.archived);
    if (activeSupers.length > 0 && !activeSupers.some((u) => u.isPrimarySuperAdmin)) {
      const ownerAccount = activeSupers.find((u) => u.id === 'usr_super') || activeSupers[0];
      ownerAccount.isPrimarySuperAdmin = true;
    }

    // Backfill unique 6-digit numeric User IDs (100000-999999) cleanly once without overwriting existing valid codes
    const existingCodes = new Set<string>();
    this.state.users.forEach((u) => {
      if (u.userCode && /^\d{6}$/.test(u.userCode) && !existingCodes.has(u.userCode)) {
        existingCodes.add(u.userCode);
      } else {
        u.userCode = undefined;
      }
    });
    this.state.users.forEach((u) => {
      if (!u.userCode) {
        u.userCode = generateUniqueUserCode(existingCodes);
      }
      if (u.role === 'manager' && typeof u.monthlyBaseSalary !== 'number') {
        u.monthlyBaseSalary = 60000;
        u.designationName = u.designationName || 'Branch Manager';
      }
      if (u.role === 'staff') {
        if (typeof u.monthlyBaseSalary !== 'number') u.monthlyBaseSalary = 30000;
        u.designationName = u.designationName || 'Branch Staff';
        if (u.staffPermissions) {
          if (typeof u.staffPermissions.canAccessKds !== 'boolean') u.staffPermissions.canAccessKds = true;
          if (typeof u.staffPermissions.canViewLoyalty !== 'boolean') u.staffPermissions.canViewLoyalty = true;
          if (typeof u.staffPermissions.canRedeemRewards !== 'boolean') u.staffPermissions.canRedeemRewards = false;
          if (typeof u.staffPermissions.canSubmitCashDeposit !== 'boolean') u.staffPermissions.canSubmitCashDeposit = false;
          if (typeof u.staffPermissions.canOpenBranchShift !== 'boolean') u.staffPermissions.canOpenBranchShift = false;
          if (typeof u.staffPermissions.canUsePos !== 'boolean') {
            u.staffPermissions.canUsePos = u.id === 'usr_stf_gul_cashier';
          }
          if (typeof u.staffPermissions.canRefundPos !== 'boolean') u.staffPermissions.canRefundPos = false;
        }
      }
    });

    // Guarantee primary/full-access Boss metadata on all restaurants
    for (const rest of this.state.restaurants) {
      const restBosses = this.state.users.filter(
        (u) => !u.archived && u.restaurantId === rest.id && u.role === 'boss'
      );
      if (restBosses.length > 0) {
        if (!restBosses.some((b) => b.isPrimaryBoss)) {
          restBosses[0].isPrimaryBoss = true;
        }
        restBosses.forEach((b) => {
          if (!b.branchAccessMode) b.branchAccessMode = 'all';
          if (!Array.isArray(b.allowedBranchIds)) b.allowedBranchIds = [];
        });
      }
    }

    const userCodeMap = new Map(this.state.users.map((u) => [u.id, u.userCode]));
    this.state.activityLogs.forEach((l) => {
      if (!l.userCode && l.userId) {
        l.userCode = userCodeMap.get(l.userId);
      }
    });

    this.state.discounts.forEach((d) => {
      if (!d.applyScope) d.applyScope = 'both';
    });

    this.state.orders.forEach((o) => {
      if (!o.paymentChannel) {
        o.paymentChannel = o.paymentMethod === 'online_payment' ? 'card' : 'cash';
      }
      if (!o.source) {
        o.source = 'website';
      }
      if (!o.transactionUuid || o.transactionUuid.length !== 36) {
        o.transactionUuid = crypto.randomUUID();
      }
    });

    this.save();
  }

  private load(): DatabaseState {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as DatabaseState;
        if (parsed && Array.isArray(parsed.restaurants) && Array.isArray(parsed.users)) {
          return parsed;
        }
      }
    } catch {
      // Fallback to fresh seed
    }
    const fresh = createInitialSeedState();
    this.persistState(fresh);
    return fresh;
  }

  public save(): void {
    this.persistState(this.state);
  }

  private persistState(data: DatabaseState): void {
    try {
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch {
      // Continue in memory if disk write fails
    }
  }

  public transaction<T>(fn: (draft: DatabaseState) => T): T {
    const snapshot = structuredClone(this.state);
    try {
      const result = fn(snapshot);
      this.state = snapshot;
      this.save();
      return result;
    } catch (err) {
      throw err;
    }
  }

  public appendLog(entry: Omit<ActivityLog, 'id' | 'at'>): void {
    const resolvedUserCode =
      entry.userCode ||
      (entry.userId ? this.state.users.find((u) => u.id === entry.userId)?.userCode : undefined);
    this.state.activityLogs.unshift({
      id: generateId('log'),
      at: new Date().toISOString(),
      ...entry,
      userCode: resolvedUserCode,
    });
    if (this.state.activityLogs.length > 2000) {
      this.state.activityLogs.length = 2000;
    }
    this.save();
  }
}

export const db = new PlatformDatabase();
