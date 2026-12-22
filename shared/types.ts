// Shared domain types used by both backend Express server and frontend React client

export type UserRole = 'super_admin' | 'boss' | 'manager' | 'staff';

export type OrderType = 'delivery' | 'pickup' | 'dine_in';

export type PaymentMethod = 'cash_on_delivery' | 'pay_at_pickup' | 'online_payment';

export type PaymentChannel = 'cash' | 'card' | 'qr' | 'bank_transfer';

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export type OrderSource = 'website' | 'pos';

export type DiscountApplyScope = 'both' | 'website' | 'pos';

export type SuperAdminModuleKey =
  | 'dashboard'
  | 'restaurants'
  | 'invoices'
  | 'payments'
  | 'reports'
  | 'branding'
  | 'users';

export type SuperAdminActionKey =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'verify'
  | 'export'
  | 'manage';

export interface SuperAdminPermissions {
  fullAccess?: boolean;
  modules: Partial<Record<SuperAdminModuleKey, SuperAdminActionKey[]>>;
}

export type OrderStatus =
  | 'received'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'out_for_delivery'
  | 'ready_for_pickup'
  | 'delivered'
  | 'completed'
  | 'rejected';

export type InvoiceStatus = 'draft' | 'unpaid' | 'paid' | 'overdue' | 'voided';

export type PaymentProofStatus = 'pending' | 'approved' | 'rejected';

export type DomainStatus = 'pending' | 'dns_verified' | 'active';

export type AvailabilityMode = 'available' | 'off_today' | 'off_indefinite';

export type CheckoutAuthMode = 'guest' | 'whatsapp_otp';

export type ApprovedFont =
  | 'Plus Jakarta Sans'
  | 'Outfit'
  | 'Fraunces'
  | 'DM Sans'
  | 'Manrope'
  | 'Poppins'
  | 'Playfair Display'
  | 'Lora';

export type ThemePresetId =
  | 'crimson'
  | 'obsidian_orange'
  | 'emerald'
  | 'saffron'
  | 'slate'
  | 'midnight_gold'
  | 'custom';

export interface ThemeConfig {
  preset: ThemePresetId;
  primaryColor: string;
  accentColor: string;
  surfaceTint: string;
  backgroundColor?: string;
  cardStyle?: 'elevated' | 'bordered' | 'minimal';
  buttonRadius?: 'rounded' | 'sharp' | 'soft';
  fontFamily: ApprovedFont;
  tagline: string;
  logoText: string;
}

export interface RestaurantPermissions {
  bossCanEditAppearance: boolean;
  bossCanEditTaxAndDelivery: boolean;
  bossCanSelectReceiptTemplate: boolean;
  reservationModuleEnabled?: boolean;
  loyaltyModuleEnabled?: boolean;
  posModuleEnabled?: boolean;
}

export type ReceiptTemplateId =
  | 'classic_thermal'
  | 'modern_orange'
  | 'compact_minimal'
  | 'bold_boxed';

export interface PlatformReceiptSettings {
  headerText: string;
  footerText: string;
  logoUrl?: string;
  reviewQrUrl?: string;
  reviewQrDescription?: string;
  defaultTemplateId: ReceiptTemplateId;
  availableTemplateIds: ReceiptTemplateId[];
  updatedAt: string;
}

export interface RestaurantReceiptSettings {
  logoUrl?: string;
  headerText?: string;
  footerText?: string;
  reviewQrUrl?: string;
  reviewQrDescription?: string;
  defaultTemplateId?: ReceiptTemplateId;
  updatedAt?: string;
}

export interface PromoSlide {
  id: string;
  imageUrl: string;
  title?: string;
  subtitle?: string;
  ctaLabel?: string;
}

export interface StorefrontFooterConfig {
  enabled?: boolean;
  logoUrl?: string;
  aboutText?: string;
  sloganText?: string;
  sloganImageUrl?: string;
  bgColor?: string;
  textColor?: string;
  accentColor?: string;
  contactPhone?: string;
  contactEmail?: string;
  contactAddress?: string;
  facebookUrl?: string;
  instagramUrl?: string;
  linkedinUrl?: string;
  youtubeUrl?: string;
  showAppSection?: boolean;
  appSectionTitle?: string;
  appSectionDescription?: string;
  appPreviewImageUrl?: string;
  appleStoreUrl?: string;
  googlePlayUrl?: string;
  poweredByText?: string;
  privacyPolicyUrl?: string;
  faqsUrl?: string;
}

export interface MaintenanceScheduleConfig {
  enabled: boolean;
  startAt?: string;
  endAt?: string;
  message?: string;
  updatedAt?: string;
}

export interface MaintenanceInfo {
  active: boolean;
  manualEnabled: boolean;
  scheduledEnabled: boolean;
  startAt?: string;
  endAt?: string;
  resumeAt?: string;
  message?: string;
}

export type ConsoleLayoutStyle = 'sidebar' | 'compact' | 'topbar';

export type ConsoleThemePresetId =
  | 'reztro_editorial'
  | 'obsidian_slate'
  | 'forest_sage'
  | 'royal_indigo'
  | 'warm_espresso'
  | 'custom';

export interface ConsoleThemeConfig {
  presetId: ConsoleThemePresetId;
  layoutStyle: ConsoleLayoutStyle;
  accentColor: string;
  bgColor: string;
  surfaceColor: string;
  subSurfaceColor: string;
  sidebarBgColor: string;
  textColor: string;
  cardRadius: 'rounded' | 'soft' | 'sharp';
  updatedAt?: string;
}

export interface SupportChatMessage {
  id: string;
  senderUserId: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  createdAt: string;
}

export interface SupportChatThread {
  id: string;
  restaurantId: string;
  restaurantName: string;
  branchId?: string;
  branchName?: string;
  createdByUserId: string;
  createdByName: string;
  createdByRole: 'boss' | 'manager';
  subject: string;
  status: 'open' | 'active' | 'closed';
  assignedAgentUserId?: string;
  assignedAgentName?: string;
  createdAt: string;
  updatedAt: string;
  messages: SupportChatMessage[];
}

export interface PaymentGatewayConfig {
  provider: 'none' | 'payfast' | 'jazzcash' | 'easypaisa';
  mode: 'sandbox' | 'live';
  merchantId: string;
  apiKeyEncrypted?: string;
  apiSecretEncrypted?: string;
  apiKeyLast4?: string;
  apiSecretLast4?: string;
  allowCash: boolean;
  lastTestedAt?: string;
  lastTestStatus?: 'ok' | 'failed';
}

export type RestaurantTrialStatus = 'none' | 'active' | 'expired';

export interface RestaurantTrialConfig {
  enabled: boolean;
  durationDays: number;
  startedAt: string;
  expiresAt: string;
  status: RestaurantTrialStatus;
  expiredAt?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface RestaurantTrialInfo {
  enabled: boolean;
  status: RestaurantTrialStatus;
  durationDays: number | null;
  startedAt: string | null;
  expiresAt: string | null;
  remainingDays: number | null;
  expiredDaysAgo: number | null;
  expiredAt: string | null;
  disabledBossCount: number;
  disabledManagerCount: number;
}

export interface DealItemRef {
  itemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export type DealTarget = 'master' | 'pos' | 'both';

export interface Deal {
  id: string;
  restaurantId: string;
  branchId?: string;
  target?: DealTarget;
  title: string;
  description: string;
  price: number;
  originalPrice?: number;
  imageUrl?: string;
  categoryId?: string;
  posCategoryId?: string;
  masterItemId?: string;
  posItemId?: string;
  items: DealItemRef[];
  active: boolean;
  startDate?: string;
  endDate?: string;
  createdByUserId?: string;
  createdByName?: string;
  createdByRole?: UserRole;
  createdAt: string;
  updatedAt: string;
}

export type DisplayContentType = 'video' | 'image' | 'promo' | 'menu_slideshow';

export interface DisplayContentItem {
  id: string;
  type: DisplayContentType;
  title: string;
  subtitle?: string;
  mediaUrl: string;
  durationSeconds: number;
  active: boolean;
}

export interface DisplayScreen {
  id: string;
  restaurantId: string;
  branchId: string;
  name: string;
  locationDescription?: string;
  screenCode: string;
  active: boolean;
  contentItems: DisplayContentItem[];
  createdAt: string;
  updatedAt: string;
}

export const TRIAL_EXPIRED_MESSAGE =
  'Your free trial period has expired. Please contact the System Administrator to continue using the system.';

export type BillingMode = 'SUBSCRIPTION_MONTHLY' | 'PER_ORDER';

export interface Restaurant {
  id: string;
  name: string;
  slug: string; // e.g., "karachigrill" -> karachigrill.dinegrid.pk
  orderingEnabled: boolean; // separate from suspension & website visibility
  suspended: boolean; // Super Admin account suspension flag
  archived?: boolean; // soft-delete retention flag
  dineInEnabled: boolean; // optional module — off by default
  bypassOpeningHours: boolean; // super admin testing switch
  taxInclusive: boolean; // whether menu prices include tax
  activatedAt: string; // official onboarding/activation ISO date for 30-day billing cycle
  billingCycleDays: number; // default 30
  billingMode?: BillingMode; // default 'SUBSCRIPTION_MONTHLY'
  firstBranchFee?: number; // default 5000 (configurable per restaurant)
  additionalBranchFee?: number; // default 2500 (configurable per restaurant)
  perOrderFee?: number; // decimal/float fee per order for PER_ORDER billing mode
  commissionEnabled?: boolean; // default true (applies to Dine-in, Web & POS)
  commissionRate?: number; // decimal, e.g., 0.01 = 1% (configurable per restaurant)
  permissions: RestaurantPermissions;
  theme: ThemeConfig;
  storefrontLogoUrl?: string;
  showStorefrontName?: boolean;
  menuLayout?: 'grid' | 'list';
  promoSlides?: PromoSlide[];
  footerConfig?: StorefrontFooterConfig;
  receiptSettings?: RestaurantReceiptSettings;
  consoleThemeConfig?: ConsoleThemeConfig;
  trial?: RestaurantTrialConfig;
  paymentGateway: PaymentGatewayConfig;
  createdAt: string;
}

export interface OpeningHours {
  openTime: string; // "12:00"
  closeTime: string; // "23:59"
  timezone: string; // "Asia/Karachi"
}

export interface PrinterConfig {
  id: string;
  name: string;
  role: 'kitchen' | 'receipt' | 'both';
  connectionType: 'usb' | 'network' | 'print_bridge' | 'browser_direct';
  ipAddress?: string;
  port?: number;
  bridgeUrl?: string;
  paperWidth: 80 | 88;
  copies: number;
  status: 'online' | 'offline';
}

export interface Branch {
  id: string;
  restaurantId: string;
  name: string;
  code: string;
  city: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  isFirstBranch: boolean;
  orderingEnabled: boolean;
  posEnabled?: boolean;
  dineInEnabled?: boolean;
  webOrderingEnabled?: boolean;
  checkoutAuthMode?: CheckoutAuthMode; // per-branch checkout authentication controlled by Super Admin
  monthlyFee: number; // default 5000 for first branch, 2500 for additional
  commissionRate: number; // default 0.01 (1%)
  posCommissionEnabled?: boolean; // when false, 1% commission charges on website sales only
  taxName: string; // e.g. "GST", "Sales Tax"
  taxRate: number; // fallback / pickup tax rate percentage e.g. 15
  codTaxRate: number; // Cash on Delivery / Pay at Pickup tax percentage
  onlineTaxRate: number; // Online Payment tax percentage
  deliveryCharge: number; // default branch delivery charge PKR
  receiptTemplateId?: ReceiptTemplateId;
  defaultPrepMinutes: number;
  openingHours: OpeningHours;
  requireOpeningCash?: boolean; // when false, POS/shift ops do not require opening cash entry (operating hours still apply)
  printers: PrinterConfig[];
  createdAt: string;
}

export interface DeliveryLocation {
  id: string;
  restaurantId: string;
  branchId: string;
  city: string;
  areaName: string;
  deliveryCharge?: number; // area-specific delivery fee override (PKR); falls back to branch.deliveryCharge
}

export interface StaffPermissions {
  canAcceptOrders: boolean;
  canUpdateStatus: boolean;
  canPrintSlips: boolean;
  canAccessKds?: boolean;
  canViewLoyalty?: boolean;
  canRedeemRewards?: boolean;
  canSubmitCashDeposit?: boolean;
  canOpenBranchShift?: boolean;
  canUsePos?: boolean;
  canRefundPos?: boolean;
}

export interface User {
  id: string;
  userCode?: string; // Permanent unique 6-digit numeric User ID (100000-999999)
  name: string;
  email: string;
  username: string;
  role: UserRole;
  isPrimarySuperAdmin?: boolean;
  superAdminPermissions?: SuperAdminPermissions;
  isPrimaryBoss?: boolean;
  branchAccessMode?: 'all' | 'selected';
  allowedBranchIds?: string[];
  createdByUserId?: string;
  restaurantId?: string;
  branchId?: string;
  designationId?: string;
  designationName?: string;
  monthlyBaseSalary?: number;
  passwordHash: string;
  mustChangePassword: boolean;
  disabled: boolean;
  disabledByTrialExpiry?: boolean;
  archived?: boolean;
  tokenVersion: number;
  lastLoginAt?: string;
  createdAt: string;
  staffPermissions?: StaffPermissions;
}

export type PublicUser = Omit<User, 'passwordHash'>;

export interface MenuCategory {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  bannerArt: 'bbq' | 'karahi' | 'biryani' | 'burgers' | 'sides' | 'drinks';
  sortOrder: number;
}

export interface ItemVariation {
  id: string;
  name: string; // e.g., Small, Medium, Large
  price: number; // full price (no +/- pricing)
}

export interface AddonItem {
  id: string;
  name: string;
  price: number;
}

export interface AddonGroup {
  id: string;
  restaurantId: string;
  name: string; // e.g., "Sauces", "Extra Toppings"
  minSelect: number;
  maxSelect: number;
  items: AddonItem[];
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string;
  basePrice: number; // used when variations is empty
  variations: ItemVariation[];
  addonGroupIds: string[];
  popular: boolean;
  dealId?: string;
  imageUrl?: string; // uploaded JPG/JPEG/PNG/WEBP stored on server
  artType:
    | 'seekh_kebab'
    | 'malai_boti'
    | 'chicken_karahi'
    | 'mutton_karahi'
    | 'sindhi_biryani'
    | 'tikka_biryani'
    | 'smash_burger'
    | 'zinger_burger'
    | 'garlic_naan'
    | 'loaded_fries'
    | 'mango_lassi'
    | 'mint_margarita';
  createdAt: string;
}

export interface BranchMenuOverride {
  branchId: string;
  itemId: string;
  availability: AvailabilityMode;
  offUntilDate?: string; // YYYY-MM-DD in Asia/Karachi for 'off_today'
  priceOverride?: number; // overrides basePrice if no variations
  variationPriceOverrides?: Record<string, number>;
  unavailableVariationIds?: string[];
  unavailableAddonIds?: string[];
}

export interface PosCategory {
  id: string;
  restaurantId: string;
  name: string;
  description?: string;
  sortOrder: number;
  active: boolean;
  createdAt: string;
}

export interface PosMenuItem {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description?: string;
  basePrice: number;
  variations: ItemVariation[];
  dealId?: string;
  active: boolean;
  createdAt: string;
}

export interface DiscountRule {
  id: string;
  restaurantId: string;
  name: string;
  couponCode?: string; // undefined = automatic discount
  type: 'percentage' | 'fixed' | 'free_delivery';
  value: number; // e.g. 50 for 50%, or 200 for PKR 200
  maxDiscountAmount?: number;
  minOrderAmount: number;
  weekdays: number[]; // 0=Sun..6=Sat (empty = all days)
  branchIds: string[]; // empty = all branches
  orderTypes: OrderType[]; // empty = all types
  applyScope?: DiscountApplyScope; // 'both' | 'website' | 'pos' (default 'both')
  usageLimitTotal?: number;
  usageLimitPerCustomer?: number;
  usageCount: number;
  active: boolean;
  createdAt: string;
}

export interface OrderLineAddon {
  addonId: string;
  name: string;
  price: number;
}

export interface OrderLineItem {
  itemId: string;
  name: string;
  variationId?: string;
  variationName?: string;
  unitPrice: number; // snapshotted item or variation price
  addons: OrderLineAddon[];
  quantity: number;
  lineTotal: number;
  notes?: string;
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  at: string;
  byUserId?: string;
  byUserName: string;
  note?: string;
}

export interface Order {
  internalId: number;
  id: string;
  transactionUuid?: string; // 36-char UUID visible ONLY to Super Admin
  restaurantId: string;
  branchId: string;
  orderNumber: string; // e.g. "A-000575"
  receiptToken: string; // unguessable token for customer live receipt page
  orderType: OrderType;
  source?: OrderSource; // 'website' | 'pos' (defaults to 'website')
  tableNumber?: string; // reserved from day 1 for optional dine-in module
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentChannel?: PaymentChannel;
  paymentStatus: PaymentStatus;
  cashTendered?: number;
  changeDue?: number;
  refundedAt?: string;
  refundedByUserId?: string;
  refundedByName?: string;
  refundReason?: string;
  assignedRiderId?: string;
  assignedRiderName?: string;
  gatewayTransactionId?: string;
  customer: {
    title?: string;
    fullName: string;
    mobile: string;
    altMobile?: string;
    email?: string;
    notes?: string;
    deliveryArea?: string;
    deliveryAddress?: string;
    changeRequest?: number;
  };
  items: OrderLineItem[];
  preDiscountTotal: number; // FULL item subtotal before any discount (basis for 1% commission!)
  discountName?: string;
  discountCode?: string;
  discountAmount: number;
  loyaltyRewardApplied?: {
    rewardId: string;
    campaignId: string;
    title: string;
    discountAmount: number;
  };
  deliveryLocationId?: string;
  deliveryCharge: number;
  taxName?: string;
  taxRate: number;
  taxInclusive: boolean;
  taxAmount: number;
  finalTotal: number;
  estimatedPrepMinutes: number;
  estimatedReadyAt?: string;
  acceptedAt?: string;
  readyAt?: string;
  rejectionReason?: string;
  statusHistory: OrderStatusHistoryEntry[];
  printedCount: number;
  bookedByUserId?: string;
  bookedByName?: string;
  bookedByRole?: string;
  bookedByUserCode?: string;
  archived?: boolean; // soft-delete retention flag (Super Admin only)
  archivedAt?: string;
  archivedBy?: string;
  createdAt: string;
}

export interface InvoiceBranchLine {
  branchId: string;
  branchName: string;
  isFirstBranch: boolean;
  billingMode?: BillingMode; // snapshotted at invoice generation
  monthlyFee: number; // snapshotted at invoice generation (0 for PER_ORDER)
  perOrderFee?: number; // snapshotted at invoice generation
  orderServiceFee?: number; // countedOrdersCount * perOrderFee for PER_ORDER
  commissionEnabled?: boolean; // snapshotted at invoice generation
  commissionRate: number; // snapshotted at invoice generation (decimal e.g. 0.01)
  countedOrdersCount: number;
  preDiscountSales: number; // platform commission calculated across Dine-in, Web & POS
  dineInSales?: number;
  webSales?: number;
  posSales?: number;
  totalDiscountsGiven: number;
  finalCollectedSales: number;
  commissionAmount: number;
  branchTotal: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  restaurantId: string;
  restaurantName: string;
  billingMonth: string; // e.g. "2026-11" or cycle tag
  billingMode?: BillingMode; // 'SUBSCRIPTION_MONTHLY' | 'PER_ORDER'
  perOrderFee?: number;
  commissionEnabled?: boolean;
  cycleNumber?: number; // 1, 2, 3... per restaurant 30-day cycle
  periodStart?: string; // ISO date YYYY-MM-DD
  periodEnd?: string; // ISO date YYYY-MM-DD
  periodLabel: string; // "1 Nov 2026 – 30 Nov 2026"
  issueDate?: string; // YYYY-MM-DD
  generatedBy?: 'scheduler' | 'manual';
  status: InvoiceStatus;
  visibleToBoss?: boolean;
  createdAt: string;
  dueDate: string;
  sentAt?: string;
  paidAt?: string;
  paymentMethod?: string;
  paymentNote?: string;
  archived?: boolean;
  lines: InvoiceBranchLine[];
  totalFixedFee: number;
  totalOrderServiceFee?: number;
  totalPreDiscountSales: number;
  totalDiscountsGiven: number;
  totalFinalSales: number;
  totalCommission: number;
  grandTotal: number;
}

export interface BankAccountSetting {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  iban: string;
  branchCode?: string;
  qrCodeUrl?: string;
  enabled: boolean;
  updatedAt: string;
}

export interface CentralizedPaymentSettings {
  bankAccounts: BankAccountSetting[];
  raastId?: string;
  raastQrUrl?: string;
  tillIdNumber?: string;
  tillQrUrl?: string;
  whatsappNumber: string;
  instructions?: string;
  updatedAt: string;
}

export interface PaymentSubmission {
  id: string;
  restaurantId: string;
  restaurantName: string;
  invoiceId?: string;
  invoiceNumber?: string;
  submittedByUserId: string;
  submittedByName: string;
  submittedByRole: UserRole;
  methodUsed: string; // e.g. "Bank Transfer", "Raast QR", "Till ID", "WhatsApp"
  bankAccountId?: string;
  amount: number;
  transactionRef: string;
  paymentDate: string;
  notes?: string;
  proofImageUrl: string;
  status: PaymentProofStatus;
  rejectionRemark?: string;
  reviewedByUserId?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  archived?: boolean;
  createdAt: string;
}

export interface DomainRecord {
  id: string;
  restaurantId: string;
  hostname: string;
  type: 'subdomain' | 'custom';
  isPrimary: boolean;
  status: DomainStatus;
  sslStatus: 'pending' | 'issued';
  dnsTargetIp: string;
  dnsCnameTarget: string;
  createdAt: string;
  verifiedAt?: string;
}

export interface RestaurantFloor {
  id: string;
  restaurantId: string;
  branchId: string;
  name: string;
  sortOrder: number;
}

export interface DineInTable {
  id: string;
  restaurantId: string;
  branchId: string;
  floorId?: string;
  floorName?: string;
  tableNumber: string;
  seats: number;
  dailyCode: string;
  pinActive?: boolean;
  active: boolean;
}

export type ReservationStatus = 'confirmed' | 'seated' | 'completed' | 'cancelled' | 'expired';

export interface TableReservation {
  id: string;
  restaurantId: string;
  branchId: string;
  floorId: string;
  floorName: string;
  tableId: string;
  tableNumber: string;
  customerName: string;
  customerPhone: string;
  reservationDate: string; // YYYY-MM-DD
  reservationTime: string; // HH:MM
  durationMinutes: number;
  guestsCount: number;
  notes?: string;
  status: ReservationStatus;
  source: 'manual' | 'public_link';
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
}

export interface ShiftClosingReconciliation {
  actualPhysicalCash: number;
  closedAt: string;
  closedByUserId: string;
  closedByName: string;
  notes?: string;
  openingCash: number;
  cashSales: number;
  cardSales: number;
  qrSales: number;
  bankTransferSales: number;
  digitalSalesTotal: number;
  grossSalesTotal: number;
  dineInSales: number;
  pickupSales: number;
  onlineDeliverySales: number;
  expectedClosingCash: number;
  cashVariance: number; // actualPhysicalCash - expectedClosingCash
}

export interface BranchShiftSession {
  id: string;
  restaurantId: string;
  branchId: string;
  businessDate: string; // YYYY-MM-DD (server Asia/Karachi date)
  status: 'open' | 'closed';
  openingCash: number;
  openedAt: string;
  openedByUserId: string;
  openedByName: string;
  closing?: ShiftClosingReconciliation;
}

export interface CashDepositEntry {
  id: string;
  restaurantId: string;
  branchId: string;
  shiftId?: string;
  businessDate: string;
  depositedAmount: number;
  depositReference?: string;
  slipImageUrl?: string;
  submittedAt: string;
  submittedByUserId: string;
  submittedByName: string;
  submittedByRole: UserRole;
  whatsappSent?: boolean;
  bossVerifiedStatus?: 'pending' | 'matched' | 'discrepancy';
  bossNote?: string;
}

export interface EmployeeDesignation {
  id: string;
  restaurantId: string;
  name: string;
  defaultMonthlySalary: number;
  createdAt: string;
}

export type AttendanceStatus = 'present' | 'absent' | 'excused_leave' | 'half_day' | 'late';

export interface AttendanceRecord {
  id: string;
  restaurantId: string;
  branchId: string;
  employeeId: string;
  employeeName: string;
  employeeRole: UserRole;
  businessDate: string; // YYYY-MM-DD
  status: AttendanceStatus;
  note?: string;
  finalized: boolean;
  markedByUserId: string;
  markedByName: string;
  updatedAt: string;
}

export interface PayrollAdjustmentLog {
  at: string;
  byUserId: string;
  byUserName: string;
  action: string;
  detail: string;
}

export interface PayrollEntry {
  id: string;
  restaurantId: string;
  branchId: string;
  month: string; // YYYY-MM
  employeeId: string;
  employeeName: string;
  employeeRole: UserRole;
  designationName: string;
  monthlyBaseSalary: number;
  daysInPolicy: number;
  dailyRate: number;
  presentDays: number;
  halfDays: number;
  excusedDays: number;
  unexcusedAbsences: number;
  calculatedDeduction: number;
  waivedDeduction: number;
  bonusAmount: number;
  manualOverrideAmount?: number;
  netPayable: number;
  finalized: boolean;
  finalizedAt?: string;
  finalizedByName?: string;
  adjustments: PayrollAdjustmentLog[];
}

export interface WhatsAppSenderConfig {
  restaurantId: string;
  status: 'disconnected' | 'qr_pending' | 'connected';
  gatewayProvider: 'openwa_compatible' | 'cloud_relay';
  gatewayBaseUrl?: string;
  gatewayApiKeyEncrypted?: string;
  gatewayApiKeyLast4?: string;
  senderPhoneNumber?: string;
  senderDisplayName?: string;
  pairingSessionToken?: string;
  qrPayload?: string;
  qrDataUrl?: string;
  qrExpiresAt?: string;
  connectedAt?: string;
  lastMessageAt?: string;
}

export interface WhatsAppDispatchMessage {
  id: string;
  restaurantId: string;
  branchId?: string;
  toMobile: string;
  messageType: 'otp' | 'deposit_notice' | 'loyalty';
  bodyPreview: string;
  status: 'sent' | 'failed';
  provider: string;
  createdAt: string;
}

export interface WhatsAppOtpSession {
  id: string;
  restaurantId: string;
  branchId: string;
  mobile: string;
  otpHash: string;
  attempts: number;
  used: boolean;
  verified: boolean;
  verificationToken?: string;
  expiresAt: string;
  lastSentAt: string;
  createdAt: string;
}

export interface LoyaltyCampaign {
  id: string;
  restaurantId: string;
  title: string;
  description: string;
  qualifyingItemIds: string[]; // empty = all items / orders qualify
  requiredOrderCount: number;
  rewardType: 'free_item' | 'fixed_discount';
  rewardItemId?: string;
  rewardItemName?: string;
  rewardValue: number;
  active: boolean;
  createdAt: string;
}

export interface CustomerLoyaltyProgress {
  id: string;
  restaurantId: string;
  mobile: string;
  customerName: string;
  campaignId: string;
  qualifyingCount: number;
  updatedAt: string;
}

export interface CustomerReward {
  id: string;
  restaurantId: string;
  mobile: string;
  customerName: string;
  campaignId: string;
  campaignTitle: string;
  rewardType: 'free_item' | 'fixed_discount';
  rewardItemId?: string;
  rewardItemName?: string;
  rewardValue: number;
  status: 'available' | 'redeemed' | 'expired';
  earnedAt: string;
  redeemedAt?: string;
  redeemedOrderId?: string;
  redeemedOrderNumber?: string;
  redeemedByUserId?: string;
  redeemedByName?: string;
  redeemedBranchId?: string;
}

export interface ActivityLog {
  id: string;
  at: string;
  userId?: string;
  userCode?: string;
  userName: string;
  role: UserRole | 'system' | 'customer';
  restaurantId?: string;
  restaurantName?: string;
  branchId?: string;
  branchName?: string;
  action: string;
  oldValue?: string;
  newValue?: string;
  relatedOrderId?: string;
  relatedRecordId?: string;
  ipAddress: string;
  protectedRetention?: boolean;
}

import type { ConsoleLoginPageConfig } from './loginPageConfig.ts';

export type { ConsoleLoginPageConfig };

export interface PlatformSettings {
  companyName: string;
  companyAddress: string;
  companyEmail: string;
  companyPhone: string;
  bankName: string;
  bankAccountTitle: string;
  bankAccountIban: string;
  invoiceNumberPrefix: string;
  invoiceDueDays: number;
  currency: string;
  invoiceTerms: string;
  defaultFirstBranchFee: number;
  defaultExtraBranchFee: number;
  defaultCommissionRate: number; // 0.01
  mainDomain: string;
  wildcardSubdomain: string;
  serverIp: string;
  reservedSubdomains: string[];
  smtpHost: string;
  whatsappSender: string;
  reminderDaysBeforeDue: number;
  minPasswordLength: number;
  sessionDurationHours: number;
  orderIdSwitchThresholdPct: number;
  maintenanceMode: boolean;
  maintenanceSchedule?: MaintenanceScheduleConfig;
  lastBackupAt: string;
  centralizedPayments: CentralizedPaymentSettings;
  receiptSettings: PlatformReceiptSettings;
  consoleLoginConfig?: ConsoleLoginPageConfig;
  consoleThemeConfig?: ConsoleThemeConfig;
}

export interface OrderPrefixTracker {
  restaurantId: string;
  currentPrefix: string;
  usedNumbers: string[]; // stored in DB per restaurant so never reused
}

export interface SuperCustomerRecord {
  restaurantId: string;
  restaurantName: string;
  mobile: string;
  name: string;
  email?: string;
  lastDeliveryArea?: string;
  lastDeliveryAddress?: string;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string;
  lastOrderId?: string;
  lastOrderNumber: string;
  redacted: boolean;
}

export interface OrderDetailPayload {
  order: Order;
  restaurantName: string;
  branchName: string;
  branchPhone: string;
  branchAddress: string;
  receiptSettings?: PlatformReceiptSettings;
  receiptTemplateId?: ReceiptTemplateId;
}

export interface SalesChannelMetrics {
  grossSalesTotal: number;
  countedOrdersCount: number;
  dineInSales: number;
  pickupSales: number;
  onlineDeliverySales: number;
  dineInCount: number;
  pickupCount: number;
  deliveryCount: number;
  cashSales: number;
  cashInStoreSales: number;
  cashOnDeliverySales: number;
  cardSales: number;
  qrSales: number;
  bankTransferSales: number;
  digitalSalesTotal: number;
  posSalesTotal: number;
  websiteSalesTotal: number;
  posOrdersCount: number;
  websiteOrdersCount: number;
  refundedOrdersCount: number;
  refundedAmount: number;
}

export interface RestaurantDetailedReport {
  restaurantId: string;
  restaurantName: string;
  slug: string;
  activatedAt: string;
  suspended: boolean;
  orderingEnabled: boolean;
  fromDate: string;
  toDate: string;
  totalOrders: number;
  posOrdersCount?: number;
  websiteOrdersCount?: number;
  totalSalesRevenue: number;
  preDiscountRevenue: number;
  posSalesTotal?: number;
  websiteSalesTotal?: number;
  refundedOrdersCount?: number;
  refundedAmount?: number;
  pendingOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  averageOrderValue: number;
  bestSellingItems: { itemId: string; name: string; quantity: number; revenue: number }[];
  customerStats: {
    uniqueCustomers: number;
    repeatCustomers: number;
    topCustomers: { name: string; mobile: string; ordersCount: number; totalSpent: number }[];
  };
  paymentInfo: {
    cashOnDeliveryAmount: number;
    payAtPickupAmount: number;
    onlinePaymentAmount: number;
    cashInStoreAmount?: number;
    cardAmount?: number;
    qrAmount?: number;
    bankTransferAmount?: number;
    paidOrdersCount: number;
    unpaidOrdersCount: number;
    invoicedTotal: number;
    paidInvoicesTotal: number;
    unpaidInvoicesTotal: number;
    approvedProofsCount: number;
    pendingProofsCount: number;
  };
  branchBreakdown: {
    branchId: string;
    branchName: string;
    ordersCount: number;
    revenue: number;
    posSalesTotal?: number;
    websiteSalesTotal?: number;
  }[];
}
