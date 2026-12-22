import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Award,
  Banknote,
  BarChart3,
  CalendarCheck2,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  FileImage,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Palette,
  Pencil,
  Percent,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Trash2,
  Unlink,
  UserCheck,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AddonGroup,
  ApprovedFont,
  Branch,
  BranchShiftSession,
  CashDepositEntry,
  ConsoleThemeConfig,
  CustomerLoyaltyProgress,
  CustomerReward,
  DeliveryLocation,
  DiscountApplyScope,
  DiscountRule,
  EmployeeDesignation,
  Invoice,
  LoyaltyCampaign,
  MaintenanceInfo,
  MenuCategory,
  MenuItem,
  Order,
  PayrollEntry,
  PlatformReceiptSettings,
  PlatformSettings,
  PosCategory,
  PosMenuItem,
  PublicUser,
  ReceiptTemplateId,
  Restaurant,
  ThemePresetId,
  WhatsAppDispatchMessage,
  WhatsAppSenderConfig,
} from '../../shared/types.ts';
import {
  apiRequest,
  createRealtimeSocket,
  fetchProtectedBlobUrl,
  formatDateTime,
  formatOrderStatusLabel,
  formatPKR,
  formatPKRCode,
  type ValidatedImagePayload,
} from '../lib/api.ts';
import { BarSeriesChart, PieDonutChart, type ChartSegment } from '../lib/charts.tsx';
import { applyConsoleThemeToDom, CONSOLE_UI } from '../lib/consoleTheme.ts';
import { APPROVED_FONTS, CURATED_THEMES, RECEIPT_TEMPLATES } from '../lib/themes.ts';
import { MonthlyAttendanceGrid } from './MonthlyAttendanceGrid.tsx';
import { OrderDetailModal, OrderNumberLink } from './OrderDetailModal.tsx';
import { InvoicePdfModal, ReceiptTemplatePreview } from './PrintViews.tsx';
import {
  ConfirmModal,
  MenuImageControl,
  RestaurantPaymentsSection,
} from './SharedUi.tsx';
import { SupportChatWidget } from './SupportChatWidget.tsx';

interface SalesChannelMetrics {
  grossSalesTotal: number;
  countedOrdersCount: number;
  dineInSales: number;
  pickupSales: number;
  onlineDeliverySales: number;
  dineInCount?: number;
  pickupCount?: number;
  deliveryCount?: number;
  cashSales: number;
  cashInStoreSales?: number;
  cashOnDeliverySales?: number;
  cardSales: number;
  qrSales: number;
  bankTransferSales: number;
  digitalSalesTotal: number;
  posSalesTotal?: number;
  websiteSalesTotal?: number;
  posOrdersCount?: number;
  websiteOrdersCount?: number;
  refundedOrdersCount?: number;
  refundedAmount?: number;
}

interface BranchReportRow {
  branchId: string;
  branchName: string;
  isFirstBranch: boolean;
  taxName: string;
  taxRate: number;
  codTaxRate: number;
  onlineTaxRate: number;
  deliveryCharge: number;
  receiptTemplateId: ReceiptTemplateId;
  countedOrdersCount: number;
  preDiscountSales: number;
  totalDiscountsGiven: number;
  finalCollectedSales: number;
  cashSales: number;
  cashInStoreSales?: number;
  cashOnDeliverySales?: number;
  onlineSales: number;
  cardSales?: number;
  qrSales?: number;
  bankTransferSales?: number;
  dineInSales?: number;
  pickupSales?: number;
  onlineDeliverySales?: number;
  posSalesTotal?: number;
  websiteSalesTotal?: number;
  posOrdersCount?: number;
  websiteOrdersCount?: number;
  refundedOrdersCount?: number;
  refundedAmount?: number;
}

interface BossCustomerSummary {
  fullName: string;
  name?: string;
  email?: string;
  mobile: string;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string;
  redacted?: boolean;
}

interface RecentOrderRow extends Order {
  branchName?: string;
}

interface BossShiftRow extends BranchShiftSession {
  branchName?: string;
}

interface BossDepositRow extends CashDepositEntry {
  branchName?: string;
}

interface BossWhatsAppConfig extends Omit<WhatsAppSenderConfig, 'gatewayApiKeyEncrypted' | 'pairingSessionToken' | 'qrPayload'> {
  hasApiKey?: boolean;
}

interface BossWorkspace {
  restaurant: Restaurant;
  todayStr: string;
  payrollMonth: string;
  bossScope?: {
    isFullAccess: boolean;
    branchAccessMode: 'all' | 'selected';
    allowedBranchIds: string[];
  };
  bossAccounts?: PublicUser[];
  platformSettings: Pick<
    PlatformSettings,
    | 'companyName'
    | 'companyAddress'
    | 'companyEmail'
    | 'companyPhone'
    | 'bankName'
    | 'bankAccountTitle'
    | 'bankAccountIban'
    | 'invoiceTerms'
    | 'centralizedPayments'
  > | null;
  receiptSettings: PlatformReceiptSettings;
  branches: Branch[];
  deliveryLocations: DeliveryLocation[];
  invoices: Invoice[];
  branchReports: BranchReportRow[];
  salesMetrics: SalesChannelMetrics;
  todayMetrics: SalesChannelMetrics;
  branchShifts: BossShiftRow[];
  cashDeposits: BossDepositRow[];
  designations: EmployeeDesignation[];
  employees: PublicUser[];
  payrollEntries: PayrollEntry[];
  whatsappConfig: BossWhatsAppConfig | null;
  whatsappOutbox: WhatsAppDispatchMessage[];
  loyaltyCampaigns: LoyaltyCampaign[];
  loyaltyProgress: CustomerLoyaltyProgress[];
  customerRewards: CustomerReward[];
  recentOrders: RecentOrderRow[];
  charts: {
    orderStatusSplit: ChartSegment[];
    paymentSplit: ChartSegment[];
    channelSplit?: ChartSegment[];
    sourceSplit?: ChartSegment[];
    orderTypeSplit?: ChartSegment[];
  };
  categories: MenuCategory[];
  addonGroups: AddonGroup[];
  menuItems: MenuItem[];
  posCategories: PosCategory[];
  posMenuItems: PosMenuItem[];
  discounts: DiscountRule[];
  managers: PublicUser[];
  maintenanceInfo?: MaintenanceInfo;
  consoleThemeConfig?: ConsoleThemeConfig;
}

interface BossPanelProps {
  user: PublicUser;
  onLogout: () => void;
  onTrialExpired?: (message: string) => void;
  onOpenStorefront: (slug: string) => void;
}

type BossTab =
  | 'reports'
  | 'closings'
  | 'payroll'
  | 'whatsapp_loyalty'
  | 'appearance'
  | 'receipts'
  | 'billing'
  | 'payments'
  | 'menu'
  | 'pos_menu'
  | 'discounts'
  | 'customers'
  | 'managers'
  | 'boss_accounts';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const BossPanel: React.FC<BossPanelProps> = ({
  user,
  onLogout,
  onTrialExpired,
  onOpenStorefront,
}) => {
  const [tab, setTab] = useState<BossTab>('reports');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<BossWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [layoutStyle, setLayoutStyle] = useState<ConsoleThemeConfig['layoutStyle']>('sidebar');

  // Order lookup
  const [orderQuery, setOrderQuery] = useState('');
  const [searchedOrders, setSearchedOrders] = useState<Order[]>([]);
  const [searchRan, setSearchRan] = useState(false);

  // Customers list (PII removal)
  const [customers, setCustomers] = useState<BossCustomerSummary[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);

  // Appearance Studio drafts (only editable when permissions.bossCanEditAppearance === true)
  const [themePreset, setThemePreset] = useState<ThemePresetId>('obsidian_orange');
  const [themePrimary, setThemePrimary] = useState('#ea580c');
  const [themeAccent, setThemeAccent] = useState('#18181b');
  const [themeSurface, setThemeSurface] = useState('#fff7ed');
  const [themeBg, setThemeBg] = useState('#fafaf9');
  const [themeCardStyle, setThemeCardStyle] = useState<'elevated' | 'bordered' | 'minimal'>('bordered');
  const [themeButtonRadius, setThemeButtonRadius] = useState<'rounded' | 'sharp' | 'soft'>('rounded');
  const [themeFont, setThemeFont] = useState<ApprovedFont>('Plus Jakarta Sans');
  const [themeTagline, setThemeTagline] = useState('');
  const [themeLogoText, setThemeLogoText] = useState('');
  const [savingTheme, setSavingTheme] = useState(false);

  // Receipt template selector state
  const [previewTemplateId, setPreviewTemplateId] = useState<ReceiptTemplateId>('classic_thermal');
  const [receiptBranchId, setReceiptBranchId] = useState<string>('');

  // Menu creation forms
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newItemName, setNewItemName] = useState('');
  const [newItemCatId, setNewItemCatId] = useState('');
  const [newItemDesc, setNewItemDesc] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('950');
  const [newItemPopular, setNewItemPopular] = useState(false);
  const [newItemImageUrl, setNewItemImageUrl] = useState<string | undefined>(undefined);
  const [newItemImageBusy, setNewItemImageBusy] = useState(false);
  const [newItemVariations, setNewItemVariations] = useState<{ name: string; price: string }[]>([]);
  const [newItemAddonIds, setNewItemAddonIds] = useState<string[]>([]);

  // Edit Master Item modal
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editCatId, setEditCatId] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editPopular, setEditPopular] = useState(false);
  const [editImageUrl, setEditImageUrl] = useState<string | undefined>(undefined);
  const [editImageRemoved, setEditImageRemoved] = useState(false);
  const [editImageBusy, setEditImageBusy] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

  // Add-on group form
  const [agName, setAgName] = useState('');
  const [agMax, setAgMax] = useState('3');
  const [agOptionsText, setAgOptionsText] = useState('Extra Garlic Sauce:70, Spicy Dip:60');

  // Separate POS Menu Management forms
  const [posCatName, setPosCatName] = useState('');
  const [posCatDesc, setPosCatDesc] = useState('');
  const [posItemName, setPosItemName] = useState('');
  const [posItemCatId, setPosItemCatId] = useState('');
  const [posItemDesc, setPosItemDesc] = useState('');
  const [posItemPrice, setPosItemPrice] = useState('750');
  const [posItemVariations, setPosItemVariations] = useState<{ name: string; price: string }[]>([]);
  const [editingPosItem, setEditingPosItem] = useState<PosMenuItem | null>(null);
  const [editPosName, setEditPosName] = useState('');
  const [editPosCatId, setEditPosCatId] = useState('');
  const [editPosDesc, setEditPosDesc] = useState('');
  const [editPosPrice, setEditPosPrice] = useState('');
  const [editPosVariations, setEditPosVariations] = useState<{ id?: string; name: string; price: string }[]>([]);
  const [editPosSaving, setEditPosSaving] = useState(false);

  // Discount form
  const [discName, setDiscName] = useState('');
  const [discCode, setDiscCode] = useState('');
  const [discType, setDiscType] = useState<'percentage' | 'fixed' | 'free_delivery'>('percentage');
  const [discValue, setDiscValue] = useState('20');
  const [discMax, setDiscMax] = useState('500');
  const [discMin, setDiscMin] = useState('1000');
  const [discApplyScope, setDiscApplyScope] = useState<DiscountApplyScope>('both');
  const [discWeekdays, setDiscWeekdays] = useState<number[]>([]);
  const [discBranches, setDiscBranches] = useState<string[]>([]);
  const [attendanceRefreshKey, setAttendanceRefreshKey] = useState(0);

  // Branch tax & area-wise delivery drafts
  const [taxDrafts, setTaxDrafts] = useState<
    Record<
      string,
      {
        taxName: string;
        codTaxRate: string;
        onlineTaxRate: string;
        deliveryCharge: string;
      }
    >
  >({});
  const [areaFeeDrafts, setAreaFeeDrafts] = useState<
    Record<string, { areaName: string; deliveryCharge: string }>
  >({});
  const [newAreaDrafts, setNewAreaDrafts] = useState<
    Record<string, { areaName: string; deliveryCharge: string }>
  >({});

  // One-time password reveal for branch manager reset
  const [resetResult, setResetResult] = useState<{
    username: string;
    name: string;
    userCode?: string;
    password: string;
  } | null>(null);

  // Per-branch operating hours & independent opening cash controls
  const [branchControlDrafts, setBranchControlDrafts] = useState<
    Record<string, { openTime: string; closeTime: string; requireOpeningCash: boolean }>
  >({});
  const [savingControlBranchId, setSavingControlBranchId] = useState<string | null>(null);

  // Multi-Boss sub-accounts (full-access Boss only)
  const [newBossName, setNewBossName] = useState('');
  const [newBossEmail, setNewBossEmail] = useState('');
  const [newBossUsername, setNewBossUsername] = useState('');
  const [newBossPassword, setNewBossPassword] = useState('');
  const [newBossAccessMode, setNewBossAccessMode] = useState<'all' | 'selected'>('selected');
  const [newBossBranchIds, setNewBossBranchIds] = useState<string[]>([]);
  const [bossBusy, setBossBusy] = useState(false);
  const [bossIssuedCred, setBossIssuedCred] = useState<{
    name: string;
    username: string;
    userCode?: string;
    password: string;
    branchAccessMode: 'all' | 'selected';
  } | null>(null);
  const [editingBoss, setEditingBoss] = useState<PublicUser | null>(null);
  const [editBossName, setEditBossName] = useState('');
  const [editBossEmail, setEditBossEmail] = useState('');
  const [editBossAccessMode, setEditBossAccessMode] = useState<'all' | 'selected'>('selected');
  const [editBossBranchIds, setEditBossBranchIds] = useState<string[]>([]);
  const [editBossDisabled, setEditBossDisabled] = useState(false);
  const [editBossBusy, setEditBossBusy] = useState(false);

  // Closings & Deposits review state
  const [depositNotes, setDepositNotes] = useState<Record<string, string>>({});
  const [depositReviewBusyId, setDepositReviewBusyId] = useState<string | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [slipPreviewBusy, setSlipPreviewBusy] = useState(false);

  // Designations, Salaries & Payroll state
  const [payrollMonth, setPayrollMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [payrollMonthSynced, setPayrollMonthSynced] = useState(false);
  const [payrollList, setPayrollList] = useState<PayrollEntry[]>([]);
  const [desigName, setDesigName] = useState('');
  const [desigSalary, setDesigSalary] = useState('35000');
  const [salaryDrafts, setSalaryDrafts] = useState<
    Record<string, { designationId: string; monthlyBaseSalary: string }>
  >({});
  const [salarySavingId, setSalarySavingId] = useState<string | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<PayrollEntry | null>(null);
  const [adjWaived, setAdjWaived] = useState('0');
  const [adjBonus, setAdjBonus] = useState('0');
  const [adjOverride, setAdjOverride] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjBusy, setAdjBusy] = useState(false);
  const [finalizeBusy, setFinalizeBusy] = useState(false);

  // WhatsApp Sender QR Pairing & Gateway Config
  const [waProvider, setWaProvider] = useState<'openwa_compatible' | 'cloud_relay'>('openwa_compatible');
  const [waGatewayUrl, setWaGatewayUrl] = useState('');
  const [waGatewayKey, setWaGatewayKey] = useState('');
  const [waSenderPhone, setWaSenderPhone] = useState('');
  const [waSenderName, setWaSenderName] = useState('');
  const [waBusy, setWaBusy] = useState(false);

  // Loyalty Campaign Builder
  const [campTitle, setCampTitle] = useState('');
  const [campDesc, setCampDesc] = useState('');
  const [campReqOrders, setCampReqOrders] = useState('5');
  const [campRewardType, setCampRewardType] = useState<'free_item' | 'fixed_discount'>('free_item');
  const [campRewardItemId, setCampRewardItemId] = useState('');
  const [campRewardValue, setCampRewardValue] = useState('400');
  const [campQualifyingIds, setCampQualifyingIds] = useState<string[]>([]);
  const [campBusy, setCampBusy] = useState(false);

  // Confirmation modal for deletes
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const flash = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 4200);
  }, []);

  const loadWorkspace = useCallback(async (opts?: { silent?: boolean; monthOverride?: string }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const targetMonth = opts?.monthOverride || payrollMonth;
      const res = await apiRequest<BossWorkspace>(
        `/api/boss/workspace${targetMonth ? `?month=${encodeURIComponent(targetMonth)}` : ''}`
      );
      setData(res);
      if (res.consoleThemeConfig) {
        applyConsoleThemeToDom(res.consoleThemeConfig);
        setLayoutStyle(res.consoleThemeConfig.layoutStyle || 'sidebar');
      }
      setPayrollList(res.payrollEntries || []);
      if (!payrollMonthSynced && res.payrollMonth) {
        setPayrollMonth(res.payrollMonth);
        setPayrollMonthSynced(true);
      }
      const firstCategoryId = res.categories[0]?.id || '';
      setNewItemCatId((prev) =>
        prev && res.categories.some((c) => c.id === prev) ? prev : firstCategoryId
      );
      const firstPosCategoryId = (res.posCategories || [])[0]?.id || '';
      setPosItemCatId((prev) =>
        prev && (res.posCategories || []).some((c) => c.id === prev) ? prev : firstPosCategoryId
      );
      const firstItemId = res.menuItems[0]?.id || '';
      setCampRewardItemId((prev) =>
        prev && res.menuItems.some((m) => m.id === prev) ? prev : firstItemId
      );

      // Hydrate theme drafts
      setThemePreset(res.restaurant.theme.preset || 'custom');
      setThemePrimary(res.restaurant.theme.primaryColor);
      setThemeAccent(res.restaurant.theme.accentColor || '#18181b');
      setThemeSurface(res.restaurant.theme.surfaceTint || '#fff7ed');
      setThemeBg(res.restaurant.theme.backgroundColor || '#fafaf9');
      setThemeCardStyle(res.restaurant.theme.cardStyle || 'bordered');
      setThemeButtonRadius(res.restaurant.theme.buttonRadius || 'rounded');
      setThemeFont(res.restaurant.theme.fontFamily);
      setThemeTagline(res.restaurant.theme.tagline);
      setThemeLogoText(res.restaurant.theme.logoText);

      // Hydrate branch receipts selector
      const firstBranch = res.branches[0];
      setReceiptBranchId((prev) => {
        if (prev && res.branches.some((b) => b.id === prev)) return prev;
        if (firstBranch) {
          setPreviewTemplateId(
            firstBranch.receiptTemplateId ||
              res.receiptSettings?.defaultTemplateId ||
              'classic_thermal'
          );
          return firstBranch.id;
        }
        return '';
      });

      // Hydrate employee salary & designation drafts
      const empDrafts: Record<string, { designationId: string; monthlyBaseSalary: string }> = {};
      (res.employees || []).forEach((emp) => {
        empDrafts[emp.id] = {
          designationId: emp.designationId || '',
          monthlyBaseSalary: String(emp.monthlyBaseSalary ?? 0),
        };
      });
      setSalaryDrafts(empDrafts);

      // Hydrate WhatsApp drafts
      if (res.whatsappConfig) {
        setWaProvider(res.whatsappConfig.gatewayProvider || 'openwa_compatible');
        setWaGatewayUrl(res.whatsappConfig.gatewayBaseUrl || '');
        setWaSenderPhone(res.whatsappConfig.senderPhoneNumber || '');
        setWaSenderName(res.whatsappConfig.senderDisplayName || res.restaurant.name);
      } else {
        setWaSenderName(res.restaurant.name);
      }

      // Hydrate tax, branch control & area drafts
      const drafts: Record<
        string,
        { taxName: string; codTaxRate: string; onlineTaxRate: string; deliveryCharge: string }
      > = {};
      const ctrlDrafts: Record<
        string,
        { openTime: string; closeTime: string; requireOpeningCash: boolean }
      > = {};
      res.branches.forEach((b) => {
        drafts[b.id] = {
          taxName: b.taxName || 'GST',
          codTaxRate: String(b.codTaxRate ?? b.taxRate),
          onlineTaxRate: String(b.onlineTaxRate ?? b.taxRate),
          deliveryCharge: String(b.deliveryCharge),
        };
        ctrlDrafts[b.id] = {
          openTime: b.openingHours?.openTime || '12:00',
          closeTime: b.openingHours?.closeTime || '23:59',
          requireOpeningCash: b.requireOpeningCash !== false,
        };
      });
      setTaxDrafts(drafts);
      setBranchControlDrafts(ctrlDrafts);

      const locDrafts: Record<string, { areaName: string; deliveryCharge: string }> = {};
      res.deliveryLocations.forEach((loc) => {
        const fallbackFee =
          res.branches.find((b) => b.id === loc.branchId)?.deliveryCharge ?? 150;
        locDrafts[loc.id] = {
          areaName: loc.areaName,
          deliveryCharge: String(loc.deliveryCharge ?? fallbackFee),
        };
      });
      setAreaFeeDrafts(locDrafts);
    } catch (err) {
      const apiErr = err as Error & { code?: string };
      if (apiErr?.code === 'TRIAL_EXPIRED' && onTrialExpired) {
        onTrialExpired(apiErr.message);
        return;
      }
      setFeedback(err instanceof Error ? err.message : 'Unable to load workspace.');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [payrollMonth, payrollMonthSynced, onTrialExpired]);

  const loadCustomers = useCallback(async () => {
    setCustomersLoading(true);
    try {
      const res = await apiRequest<{ customers: BossCustomerSummary[] }>('/api/boss/customers');
      setCustomers(res.customers);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not load customer summary.');
    } finally {
      setCustomersLoading(false);
    }
  }, [flash]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const restaurantId = data?.restaurant.id;
  useEffect(() => {
    if (!restaurantId) return;
    const socket = createRealtimeSocket();
    socket.on('connect', () => {
      socket.emit('join:restaurant', restaurantId);
    });
    const silentReload = () => {
      void loadWorkspace({ silent: true });
    };
    socket.on('order:created', silentReload);
    socket.on('order:updated', silentReload);
    socket.on('shift:updated', silentReload);
    socket.on('branch:closed', silentReload);
    socket.on('branch:updated', silentReload);
    socket.on(
      'restaurant:updated',
      (payload?: { id: string; orderingEnabled: boolean; suspended: boolean; dineInEnabled: boolean }) => {
        if (payload && payload.id === restaurantId) {
          setData((prev) =>
            prev && prev.restaurant.id === payload.id
              ? {
                  ...prev,
                  restaurant: {
                    ...prev.restaurant,
                    orderingEnabled: payload.orderingEnabled,
                    suspended: payload.suspended,
                    dineInEnabled: payload.dineInEnabled,
                  },
                }
              : prev
          );
        }
        silentReload();
      }
    );
    socket.on('invoice:updated', silentReload);
    socket.on('trial:expired', (payload?: { restaurantId?: string; message?: string }) => {
      if (payload?.restaurantId === restaurantId && onTrialExpired) {
        onTrialExpired(
          payload.message ||
            'Your free trial period has expired. Please contact the System Administrator to continue using the system.'
        );
      }
    });
    socket.on('deposit:created', silentReload);
    socket.on('deposit:updated', silentReload);
    socket.on('attendance:updated', () => {
      setAttendanceRefreshKey((k) => k + 1);
      silentReload();
    });
    socket.on('pos:menu_updated', silentReload);
    socket.on('loyalty:updated', silentReload);
    socket.on('whatsapp:outbox', silentReload);
    socket.on(
      'console:restaurant_theme_updated',
      (payload: { restaurantId: string; config: ConsoleThemeConfig }) => {
        if (payload?.config && payload.restaurantId === restaurantId) {
          applyConsoleThemeToDom(payload.config);
          setLayoutStyle(payload.config.layoutStyle || 'sidebar');
        }
      }
    );
    socket.on('platform:maintenance', (info: MaintenanceInfo) => {
      setData((prev) => (prev ? { ...prev, maintenanceInfo: info } : prev));
    });
    return () => {
      socket.disconnect();
    };
  }, [restaurantId, loadWorkspace, onTrialExpired]);

  useEffect(() => {
    if (tab === 'customers') {
      loadCustomers();
    }
  }, [tab, loadCustomers]);

  const handleOrderSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ orders: Order[] }>(
        `/api/boss/orders/search?q=${encodeURIComponent(orderQuery)}`
      );
      setSearchedOrders(res.orders);
      setSearchRan(true);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Order search failed.');
    }
  };

  const handleApplyThemePreset = (presetId: ThemePresetId) => {
    const p = CURATED_THEMES.find((t) => t.id === presetId);
    if (!p) return;
    setThemePreset(p.id);
    setThemePrimary(p.primaryColor);
    setThemeAccent(p.accentColor);
    setThemeSurface(p.surfaceTint);
    setThemeBg(p.backgroundColor);
    setThemeFont(p.fontFamily);
    setThemeCardStyle(p.cardStyle);
    setThemeButtonRadius(p.buttonRadius);
  };

  const handleSaveBossAppearance = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTheme(true);
    try {
      await apiRequest('/api/boss/appearance', {
        method: 'PATCH',
        body: {
          preset: themePreset,
          primaryColor: themePrimary,
          accentColor: themeAccent,
          surfaceTint: themeSurface,
          backgroundColor: themeBg,
          cardStyle: themeCardStyle,
          buttonRadius: themeButtonRadius,
          fontFamily: themeFont,
          tagline: themeTagline,
          logoText: themeLogoText,
        },
      });
      flash('Website branding, theme, colors & Google Font saved.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to save branding.');
    } finally {
      setSavingTheme(false);
    }
  };

  const handleAssignBranchReceiptTemplate = async (branchId: string, tplId: ReceiptTemplateId) => {
    try {
      await apiRequest(`/api/boss/branches/${branchId}/receipt-template`, {
        method: 'PATCH',
        body: { receiptTemplateId: tplId },
      });
      setPreviewTemplateId(tplId);
      flash('Branch thermal receipt style updated.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update receipt template.');
    }
  };

  const handleUploadMenuImage = async (
    payload: ValidatedImagePayload,
    mode: 'new' | 'edit'
  ) => {
    if (mode === 'new') setNewItemImageBusy(true);
    else setEditImageBusy(true);
    try {
      const res = await apiRequest<{ imageUrl: string }>('/api/menu-images/upload', {
        method: 'POST',
        body: {
          filename: payload.filename,
          mimeType: payload.mimeType,
          dataBase64: payload.dataBase64,
        },
      });
      if (mode === 'new') {
        setNewItemImageUrl(res.imageUrl);
      } else {
        setEditImageUrl(res.imageUrl);
        setEditImageRemoved(false);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to upload item image.');
    } finally {
      if (mode === 'new') setNewItemImageBusy(false);
      else setEditImageBusy(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiRequest<{ category: MenuCategory }>('/api/boss/categories', {
        method: 'POST',
        body: { name: newCatName, description: newCatDesc, bannerArt: 'bbq' },
      });
      setNewCatName('');
      setNewCatDesc('');
      if (created?.category?.id) {
        setNewItemCatId(created.category.id);
      }
      flash('Category created.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create category.');
    }
  };

  const handleDeleteCategory = (cat: MenuCategory) => {
    setConfirmState({
      title: `Delete category "${cat.name}"?`,
      description:
        'Deleting a category also removes its items from your live menu. Existing order receipts keep item snapshots intact.',
      confirmLabel: 'Delete Category',
      action: async () => {
        await apiRequest(`/api/boss/categories/${cat.id}`, { method: 'DELETE' });
        setNewItemCatId((prev) => (prev === cat.id ? '' : prev));
        setEditCatId((prev) => (prev === cat.id ? '' : prev));
        flash(`Deleted category "${cat.name}".`);
        await loadWorkspace({ silent: true });
      },
    });
  };

  const handleCreateAddonGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const items = agOptionsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((pair) => {
          const [name, p] = pair.split(':');
          return { name: (name || '').trim(), price: Number(p) || 0 };
        })
        .filter((x) => x.name.length > 0);
      await apiRequest('/api/boss/addon-groups', {
        method: 'POST',
        body: { name: agName, minSelect: 0, maxSelect: Number(agMax) || 3, items },
      });
      setAgName('');
      flash('Add-on group created.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create add-on group.');
    }
  };

  const handleDeleteAddonGroup = (group: AddonGroup) => {
    setConfirmState({
      title: `Delete add-on group "${group.name}"?`,
      description:
        'This removes the add-on group and detaches it from menu items. Historical order records stay unaffected.',
      confirmLabel: 'Delete Add-on Group',
      action: async () => {
        await apiRequest(`/api/boss/addon-groups/${group.id}`, { method: 'DELETE' });
        flash(`Deleted add-on group "${group.name}".`);
        await loadWorkspace();
      },
    });
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCatId =
      data?.categories.some((c) => c.id === newItemCatId)
        ? newItemCatId
        : data?.categories[0]?.id || '';
    if (!resolvedCatId) {
      flash('Please create a menu category first before adding menu items.');
      return;
    }
    try {
      await apiRequest('/api/boss/items', {
        method: 'POST',
        body: {
          categoryId: resolvedCatId,
          name: newItemName,
          description: newItemDesc,
          basePrice: Number(newItemPrice) || 0,
          popular: newItemPopular,
          imageUrl: newItemImageUrl,
          artType: 'seekh_kebab',
          variations: newItemVariations
            .filter((v) => v.name.trim())
            .map((v) => ({ name: v.name.trim(), price: Number(v.price) || 0 })),
          addonGroupIds: newItemAddonIds,
        },
      });
      setNewItemName('');
      setNewItemDesc('');
      setNewItemPrice('950');
      setNewItemPopular(false);
      setNewItemImageUrl(undefined);
      setNewItemVariations([]);
      setNewItemAddonIds([]);
      flash('Master menu item added across all branches.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create item.');
    }
  };

  const openEditItem = (item: MenuItem) => {
    const validCatId = data?.categories.some((c) => c.id === item.categoryId)
      ? item.categoryId
      : data?.categories[0]?.id || '';
    setEditingItem(item);
    setEditName(item.name);
    setEditCatId(validCatId);
    setEditDesc(item.description);
    setEditPrice(String(item.basePrice));
    setEditPopular(item.popular);
    setEditImageUrl(item.imageUrl);
    setEditImageRemoved(false);
  };

  const handleSaveEditItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    const resolvedEditCatId =
      data?.categories.some((c) => c.id === editCatId)
        ? editCatId
        : data?.categories[0]?.id || '';
    if (!resolvedEditCatId) {
      flash('Please create a valid category before saving this item.');
      return;
    }
    setEditSaving(true);
    try {
      await apiRequest(`/api/boss/items/${editingItem.id}`, {
        method: 'PATCH',
        body: {
          name: editName,
          categoryId: resolvedEditCatId,
          description: editDesc,
          basePrice: Number(editPrice) || 0,
          popular: editPopular,
          imageUrl: editImageRemoved ? null : editImageUrl,
        },
      });
      setEditingItem(null);
      flash('Menu item updated across website and branches.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update menu item.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteItem = (item: MenuItem) => {
    setConfirmState({
      title: `Delete "${item.name}"?`,
      description:
        'This deletes the item from the master menu and storefront immediately. Past order records remain intact.',
      confirmLabel: 'Delete Item',
      action: async () => {
        await apiRequest(`/api/boss/items/${item.id}`, { method: 'DELETE' });
        flash(`Deleted menu item "${item.name}".`);
        await loadWorkspace();
      },
    });
  };

  // Dedicated POS Menu Handlers (Strictly separated from customer website menu)
  const handleCreatePosCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ category: PosCategory }>('/api/boss/pos-categories', {
        method: 'POST',
        body: { name: posCatName, description: posCatDesc || undefined, active: true },
      });
      setPosCatName('');
      setPosCatDesc('');
      setPosItemCatId(res.category.id);
      flash(`POS Category "${res.category.name}" created.`);
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create POS category.');
    }
  };

  const handleTogglePosCategory = async (cat: PosCategory) => {
    try {
      await apiRequest(`/api/boss/pos-categories/${cat.id}`, {
        method: 'PATCH',
        body: { active: !cat.active },
      });
      flash(`POS Category "${cat.name}" ${cat.active ? 'paused' : 'activated'}.`);
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update POS category.');
    }
  };

  const handleDeletePosCategory = (cat: PosCategory) => {
    setConfirmState({
      title: `Delete POS category "${cat.name}"?`,
      description:
        'Deletes this POS category and all POS items assigned to it. Your customer website menu is unaffected.',
      confirmLabel: 'Delete POS Category',
      action: async () => {
        await apiRequest(`/api/boss/pos-categories/${cat.id}`, { method: 'DELETE' });
        flash(`Deleted POS category "${cat.name}".`);
        await loadWorkspace({ silent: true });
      },
    });
  };

  const handleCreatePosItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCatId = (data?.posCategories || []).some((c) => c.id === posItemCatId)
      ? posItemCatId
      : data?.posCategories?.[0]?.id || '';
    if (!resolvedCatId) {
      flash('Create a POS category first before adding POS items.');
      return;
    }
    try {
      await apiRequest('/api/boss/pos-items', {
        method: 'POST',
        body: {
          categoryId: resolvedCatId,
          name: posItemName,
          description: posItemDesc || undefined,
          basePrice: Number(posItemPrice) || 0,
          active: true,
          variations: posItemVariations
            .filter((v) => v.name.trim())
            .map((v) => ({ name: v.name.trim(), price: Number(v.price) || 0 })),
        },
      });
      setPosItemName('');
      setPosItemDesc('');
      setPosItemPrice('750');
      setPosItemVariations([]);
      flash('POS menu item added for in-store & counter billing.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create POS item.');
    }
  };

  const openEditPosItem = (item: PosMenuItem) => {
    setEditingPosItem(item);
    setEditPosName(item.name);
    setEditPosCatId(item.categoryId);
    setEditPosDesc(item.description || '');
    setEditPosPrice(String(item.basePrice));
    setEditPosVariations(
      (item.variations || []).map((v) => ({ id: v.id, name: v.name, price: String(v.price) }))
    );
  };

  const handleSaveEditPosItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPosItem) return;
    setEditPosSaving(true);
    try {
      await apiRequest(`/api/boss/pos-items/${editingPosItem.id}`, {
        method: 'PATCH',
        body: {
          categoryId: editPosCatId,
          name: editPosName,
          description: editPosDesc || undefined,
          basePrice: Number(editPosPrice) || 0,
          variations: editPosVariations
            .filter((v) => v.name.trim())
            .map((v) => ({ id: v.id, name: v.name.trim(), price: Number(v.price) || 0 })),
        },
      });
      setEditingPosItem(null);
      flash('POS menu item updated.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update POS item.');
    } finally {
      setEditPosSaving(false);
    }
  };

  const handleTogglePosItemActive = async (item: PosMenuItem) => {
    try {
      await apiRequest(`/api/boss/pos-items/${item.id}`, {
        method: 'PATCH',
        body: { active: !item.active },
      });
      flash(`POS item "${item.name}" ${item.active ? 'disabled' : 'enabled'}.`);
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update POS item.');
    }
  };

  const handleDeletePosItem = (item: PosMenuItem) => {
    setConfirmState({
      title: `Delete POS item "${item.name}"?`,
      description: 'Removes this item from the POS terminal catalog.',
      confirmLabel: 'Delete POS Item',
      action: async () => {
        await apiRequest(`/api/boss/pos-items/${item.id}`, { method: 'DELETE' });
        flash(`Deleted POS item "${item.name}".`);
        await loadWorkspace({ silent: true });
      },
    });
  };

  const handleSaveBranchTax = async (branchId: string) => {
    const draft = taxDrafts[branchId];
    if (!draft) return;
    try {
      await apiRequest(`/api/boss/branches/${branchId}/tax`, {
        method: 'PATCH',
        body: {
          taxName: draft.taxName.trim() || 'GST',
          taxRate: Number(draft.codTaxRate),
          codTaxRate: Number(draft.codTaxRate),
          onlineTaxRate: Number(draft.onlineTaxRate),
          deliveryCharge: Number(draft.deliveryCharge),
        },
      });
      flash('Branch tax profile (COD & Online) and delivery charge updated.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update branch tax.');
    }
  };

  const handleAddBranchArea = async (branch: Branch) => {
    const draft = newAreaDrafts[branch.id];
    if (!draft?.areaName?.trim()) {
      flash('Enter a delivery area name.');
      return;
    }
    try {
      await apiRequest(`/api/boss/branches/${branch.id}/areas`, {
        method: 'POST',
        body: {
          areaName: draft.areaName.trim(),
          city: branch.city,
          deliveryCharge: Number(draft.deliveryCharge ?? branch.deliveryCharge) || 0,
        },
      });
      setNewAreaDrafts((prev) => ({
        ...prev,
        [branch.id]: { areaName: '', deliveryCharge: String(branch.deliveryCharge) },
      }));
      flash(`Added delivery area for ${branch.name}.`);
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to add delivery area.');
    }
  };

  const handleSaveAreaFee = async (areaId: string) => {
    const draft = areaFeeDrafts[areaId];
    if (!draft) return;
    try {
      await apiRequest(`/api/boss/areas/${areaId}`, {
        method: 'PATCH',
        body: {
          areaName: draft.areaName.trim(),
          deliveryCharge: Number(draft.deliveryCharge) || 0,
        },
      });
      flash('Area delivery charge updated.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update area.');
    }
  };

  const handleDeleteArea = (area: DeliveryLocation) => {
    setConfirmState({
      title: `Remove delivery area "${area.areaName}"?`,
      description: 'Customers will no longer see this delivery zone during checkout.',
      confirmLabel: 'Delete Zone',
      action: async () => {
        await apiRequest(`/api/boss/areas/${area.id}`, { method: 'DELETE' });
        flash(`Removed area "${area.areaName}".`);
        await loadWorkspace();
      },
    });
  };

  const handleCreateDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/boss/discounts', {
        method: 'POST',
        body: {
          name: discName,
          couponCode: discCode.trim() || undefined,
          type: discType,
          value: Number(discValue) || 0,
          maxDiscountAmount: discMax ? Number(discMax) : undefined,
          minOrderAmount: Number(discMin) || 0,
          applyScope: discApplyScope,
          weekdays: discWeekdays,
          branchIds: discBranches,
          orderTypes: [],
          active: true,
        },
      });
      setDiscName('');
      setDiscCode('');
      setDiscApplyScope('both');
      setDiscWeekdays([]);
      setDiscBranches([]);
      flash('Discount rule created.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create discount.');
    }
  };

  const handleToggleDiscount = async (id: string, active: boolean) => {
    await apiRequest(`/api/boss/discounts/${id}`, {
      method: 'PATCH',
      body: { active },
    });
    loadWorkspace();
  };

  const handleUpdateDiscountScope = async (id: string, applyScope: DiscountApplyScope) => {
    await apiRequest(`/api/boss/discounts/${id}`, {
      method: 'PATCH',
      body: { applyScope },
    });
    flash('Discount channel scope updated.');
    loadWorkspace();
  };

  const handleDeleteDiscount = (d: DiscountRule) => {
    setConfirmState({
      title: `Delete discount "${d.name}"?`,
      description:
        'Customers will no longer be able to apply this coupon or automatic promotion. Existing orders keep their applied discount snapshots.',
      confirmLabel: 'Delete Discount',
      action: async () => {
        await apiRequest(`/api/boss/discounts/${d.id}`, { method: 'DELETE' });
        flash(`Deleted discount "${d.name}".`);
        await loadWorkspace();
      },
    });
  };

  const handleDeleteCustomerPII = (c: BossCustomerSummary) => {
    const label = c.fullName || c.name || c.mobile;
    setConfirmState({
      title: `Redact customer data for ${label}?`,
      description: `This scrubs name, mobile (${c.mobile}), email, and address from your restaurant records while preserving historical sales totals.`,
      confirmLabel: 'Redact Customer Data',
      action: async () => {
        await apiRequest(`/api/boss/customers/${encodeURIComponent(c.mobile)}`, {
          method: 'DELETE',
        });
        flash(`Redacted personal records for ${c.mobile}.`);
        await loadCustomers();
      },
    });
  };

  const handleResetManagerPassword = async (mgr: PublicUser) => {
    try {
      const res = await apiRequest<{ user: PublicUser; temporaryPassword: string }>(
        `/api/boss/managers/${mgr.id}/reset-password`,
        { method: 'POST' }
      );
      setResetResult({
        username: mgr.username,
        name: mgr.name,
        userCode: mgr.userCode,
        password: res.temporaryPassword,
      });
      flash(`Password reset for ${mgr.name}.`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to reset password.');
    }
  };

  const handleSaveBranchControls = async (branchId: string) => {
    const draft = branchControlDrafts[branchId];
    if (!draft) return;
    setSavingControlBranchId(branchId);
    try {
      await apiRequest(`/api/boss/branches/${branchId}/controls`, {
        method: 'PATCH',
        body: {
          openingHours: { openTime: draft.openTime, closeTime: draft.closeTime },
          requireOpeningCash: draft.requireOpeningCash,
        },
      });
      flash('Branch operating hours & opening cash setting updated.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update branch controls.');
    } finally {
      setSavingControlBranchId(null);
    }
  };

  const handleCreateBossAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newBossAccessMode === 'selected' && newBossBranchIds.length === 0) {
      flash('Select at least one branch for a branch-restricted Boss account.');
      return;
    }
    setBossBusy(true);
    try {
      const res = await apiRequest<{ bossAccount: PublicUser; temporaryPassword: string }>(
        '/api/boss/boss-accounts',
        {
          method: 'POST',
          body: {
            name: newBossName.trim(),
            email: newBossEmail.trim(),
            username: newBossUsername.trim(),
            password: newBossPassword.trim() || undefined,
            branchAccessMode: newBossAccessMode,
            allowedBranchIds: newBossAccessMode === 'selected' ? newBossBranchIds : [],
          },
        }
      );
      setBossIssuedCred({
        name: res.bossAccount.name,
        username: res.bossAccount.username,
        userCode: res.bossAccount.userCode,
        password: res.temporaryPassword,
        branchAccessMode: res.bossAccount.branchAccessMode || newBossAccessMode,
      });
      setNewBossName('');
      setNewBossEmail('');
      setNewBossUsername('');
      setNewBossPassword('');
      setNewBossBranchIds([]);
      flash(`Created Boss account ${res.bossAccount.name} (ID: ${res.bossAccount.userCode || ''}).`);
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create Boss account.');
    } finally {
      setBossBusy(false);
    }
  };

  const openEditBossModal = (b: PublicUser) => {
    setEditingBoss(b);
    setEditBossName(b.name);
    setEditBossEmail(b.email);
    setEditBossAccessMode(b.branchAccessMode === 'selected' ? 'selected' : 'all');
    setEditBossBranchIds(b.allowedBranchIds || []);
    setEditBossDisabled(b.disabled);
  };

  const handleSaveEditBoss = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBoss) return;
    if (editBossAccessMode === 'selected' && editBossBranchIds.length === 0) {
      flash('Select at least one branch for a branch-restricted Boss account.');
      return;
    }
    setEditBossBusy(true);
    try {
      await apiRequest(`/api/boss/boss-accounts/${editingBoss.id}`, {
        method: 'PATCH',
        body: {
          name: editBossName.trim(),
          email: editBossEmail.trim(),
          branchAccessMode: editBossAccessMode,
          allowedBranchIds: editBossAccessMode === 'selected' ? editBossBranchIds : [],
          disabled: editBossDisabled,
        },
      });
      setEditingBoss(null);
      flash('Boss account access & status updated.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update Boss account.');
    } finally {
      setEditBossBusy(false);
    }
  };

  const handleResetBossPassword = async (b: PublicUser) => {
    try {
      const res = await apiRequest<{ bossAccount: PublicUser; temporaryPassword: string }>(
        `/api/boss/boss-accounts/${b.id}/reset-password`,
        { method: 'POST' }
      );
      setBossIssuedCred({
        name: res.bossAccount.name,
        username: res.bossAccount.username,
        userCode: res.bossAccount.userCode,
        password: res.temporaryPassword,
        branchAccessMode: res.bossAccount.branchAccessMode || 'all',
      });
      flash(`Temporary password issued for Boss ${b.name}.`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to reset Boss password.');
    }
  };

  const handleDeleteBossAccount = (b: PublicUser) => {
    setConfirmState({
      title: `Remove Boss account "${b.name}"?`,
      description: `This revokes Console access for ${b.username} (ID: ${b.userCode || '—'}). Historical activity logs remain intact.`,
      confirmLabel: 'Remove Boss Account',
      action: async () => {
        await apiRequest(`/api/boss/boss-accounts/${b.id}`, { method: 'DELETE' });
        flash(`Removed Boss account "${b.name}".`);
        await loadWorkspace({ silent: true });
      },
    });
  };

  const handleLoadPayrollMonth = async (nextMonth: string) => {
    setPayrollMonth(nextMonth);
    try {
      const res = await apiRequest<{ month: string; payrollEntries: PayrollEntry[] }>(
        `/api/boss/payroll?month=${encodeURIComponent(nextMonth)}`
      );
      setPayrollList(res.payrollEntries);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not load payroll for selected month.');
    }
  };

  const handleReviewCashDeposit = async (
    depositId: string,
    status: 'matched' | 'discrepancy'
  ) => {
    setDepositReviewBusyId(depositId);
    try {
      await apiRequest(`/api/boss/cash-deposits/${depositId}`, {
        method: 'PATCH',
        body: {
          bossVerifiedStatus: status,
          bossNote: (depositNotes[depositId] || '').trim() || undefined,
        },
      });
      flash(
        status === 'matched'
          ? 'Cash deposit verified as Matched.'
          : 'Cash deposit flagged as Discrepancy.'
      );
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update cash deposit status.');
    } finally {
      setDepositReviewBusyId(null);
    }
  };

  const handlePreviewProtectedSlip = async (slipUrl: string) => {
    setSlipPreviewBusy(true);
    try {
      const blobUrl = await fetchProtectedBlobUrl(slipUrl);
      setSlipPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to load protected deposit slip.');
    } finally {
      setSlipPreviewBusy(false);
    }
  };

  const handleCreateDesignation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/boss/designations', {
        method: 'POST',
        body: {
          name: desigName.trim(),
          defaultMonthlySalary: Number(desigSalary) || 0,
        },
      });
      setDesigName('');
      flash('Employee designation created.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not create designation.');
    }
  };

  const handleDeleteDesignation = (desig: EmployeeDesignation) => {
    setConfirmState({
      title: `Delete designation "${desig.name}"?`,
      description: 'Existing assigned salaries stay unchanged; future assignments will not list this title.',
      confirmLabel: 'Delete Designation',
      action: async () => {
        await apiRequest(`/api/boss/designations/${desig.id}`, { method: 'DELETE' });
        flash(`Removed designation "${desig.name}".`);
        await loadWorkspace({ silent: true });
      },
    });
  };

  const handleSaveEmployeeSalary = async (emp: PublicUser) => {
    const draft = salaryDrafts[emp.id];
    if (!draft) return;
    setSalarySavingId(emp.id);
    try {
      await apiRequest(`/api/boss/employees/${emp.id}/salary`, {
        method: 'PATCH',
        body: {
          designationId: draft.designationId || undefined,
          monthlyBaseSalary: Number(draft.monthlyBaseSalary) || 0,
        },
      });
      flash(`Updated base salary & designation for ${emp.name}.`);
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update employee salary.');
    } finally {
      setSalarySavingId(null);
    }
  };

  const openPayrollAdjust = (entry: PayrollEntry) => {
    setAdjustTarget(entry);
    setAdjWaived(String(entry.waivedDeduction ?? 0));
    setAdjBonus(String(entry.bonusAmount ?? 0));
    setAdjOverride(entry.manualOverrideAmount !== undefined ? String(entry.manualOverrideAmount) : '');
    setAdjReason('');
  };

  const handleSavePayrollAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjBusy(true);
    try {
      await apiRequest('/api/boss/payroll/adjust', {
        method: 'PATCH',
        body: {
          month: adjustTarget.month,
          employeeId: adjustTarget.employeeId,
          waivedDeduction: Number(adjWaived) || 0,
          bonusAmount: Number(adjBonus) || 0,
          manualOverrideAmount: adjOverride.trim() === '' ? null : Number(adjOverride),
          reason: adjReason.trim() || undefined,
        },
      });
      setAdjustTarget(null);
      flash(`Payroll adjustment logged for ${adjustTarget.employeeName}.`);
      await handleLoadPayrollMonth(adjustTarget.month);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not apply payroll adjustment.');
    } finally {
      setAdjBusy(false);
    }
  };

  const handleFinalizeMonthlyPayroll = () => {
    setConfirmState({
      title: `Finalize payroll for ${payrollMonth}?`,
      description:
        'Finalizing locks all daily attendance records for this month so managers can no longer modify past attendance entries.',
      confirmLabel: 'Finalize Payroll',
      action: async () => {
        setFinalizeBusy(true);
        try {
          await apiRequest('/api/boss/payroll/finalize', {
            method: 'POST',
            body: { month: payrollMonth },
          });
          flash(`Payroll for ${payrollMonth} finalized & attendance locked.`);
          await handleLoadPayrollMonth(payrollMonth);
        } finally {
          setFinalizeBusy(false);
        }
      },
    });
  };

  const handleSaveWhatsAppConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaBusy(true);
    try {
      await apiRequest('/api/boss/whatsapp/config', {
        method: 'POST',
        body: {
          gatewayProvider: waProvider,
          gatewayBaseUrl: waGatewayUrl.trim(),
          gatewayApiKey: waGatewayKey.trim() || undefined,
        },
      });
      setWaGatewayKey('');
      flash('WhatsApp gateway settings saved.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not save WhatsApp configuration.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleStartWhatsAppPairing = async () => {
    setWaBusy(true);
    try {
      await apiRequest('/api/boss/whatsapp/pair/start', { method: 'POST' });
      flash('Pairing QR generated. Scan with your official WhatsApp sender and confirm number below.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not generate WhatsApp pairing QR.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleCompleteWhatsAppPairing = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaBusy(true);
    try {
      await apiRequest('/api/boss/whatsapp/pair/complete', {
        method: 'POST',
        body: {
          senderPhoneNumber: waSenderPhone.trim(),
          senderDisplayName: waSenderName.trim() || data?.restaurant.name,
        },
      });
      flash('Official restaurant WhatsApp sender linked.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not confirm WhatsApp pairing.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleDisconnectWhatsApp = async () => {
    setWaBusy(true);
    try {
      await apiRequest('/api/boss/whatsapp/disconnect', { method: 'POST' });
      flash('WhatsApp sender disconnected.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not disconnect WhatsApp.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleCreateLoyaltyCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setCampBusy(true);
    try {
      await apiRequest('/api/boss/loyalty/campaigns', {
        method: 'POST',
        body: {
          title: campTitle.trim(),
          description: campDesc.trim(),
          qualifyingItemIds: campQualifyingIds,
          requiredOrderCount: Math.max(1, Number(campReqOrders) || 1),
          rewardType: campRewardType,
          rewardItemId: campRewardType === 'free_item' ? campRewardItemId : undefined,
          rewardValue: campRewardType === 'fixed_discount' ? Number(campRewardValue) || 0 : 0,
          active: true,
        },
      });
      setCampTitle('');
      setCampDesc('');
      setCampQualifyingIds([]);
      flash('Loyalty campaign created.');
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not create loyalty campaign.');
    } finally {
      setCampBusy(false);
    }
  };

  const handleToggleLoyaltyCampaign = async (camp: LoyaltyCampaign) => {
    try {
      await apiRequest(`/api/boss/loyalty/campaigns/${camp.id}`, {
        method: 'PATCH',
        body: { active: !camp.active },
      });
      await loadWorkspace({ silent: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to toggle campaign.');
    }
  };

  const handleDeleteLoyaltyCampaign = (camp: LoyaltyCampaign) => {
    setConfirmState({
      title: `Delete loyalty campaign "${camp.title}"?`,
      description: 'New orders will no longer accrue progress for this rule.',
      confirmLabel: 'Delete Campaign',
      action: async () => {
        await apiRequest(`/api/boss/loyalty/campaigns/${camp.id}`, { method: 'DELETE' });
        flash(`Deleted loyalty campaign "${camp.title}".`);
        await loadWorkspace({ silent: true });
      },
    });
  };

  if (loading || !data) {
    return (
      <div className={`${CONSOLE_UI.shell} flex items-center justify-center text-sm text-[var(--console-muted)]`}>
        Loading Owner Console...
      </div>
    );
  }

  const isFullAccess = data.bossScope ? data.bossScope.isFullAccess : true;
  const pendingDepositsCount = (data.cashDeposits || []).filter(
    (d) => !d.bossVerifiedStatus || d.bossVerifiedStatus === 'pending'
  ).length;

  const navItems: { id: BossTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'reports', label: 'Dashboard & Reports', icon: <BarChart3 className="w-4 h-4" /> },
    {
      id: 'closings',
      label: 'Closings & Deposits',
      icon: <Banknote className="w-4 h-4" />,
      badge: pendingDepositsCount > 0 ? pendingDepositsCount : undefined,
    },
    { id: 'payroll', label: 'Payroll & Staff', icon: <CalendarCheck2 className="w-4 h-4" /> },
    ...(isFullAccess
      ? [{ id: 'whatsapp_loyalty' as BossTab, label: 'WhatsApp & Loyalty', icon: <Award className="w-4 h-4" /> }]
      : []),
    ...(isFullAccess
      ? [{ id: 'appearance' as BossTab, label: 'Website Branding', icon: <Palette className="w-4 h-4" /> }]
      : []),
    { id: 'receipts', label: 'Receipt Templates', icon: <Printer className="w-4 h-4" /> },
    { id: 'menu', label: 'Master Menu', icon: <UtensilsCrossed className="w-4 h-4" /> },
    { id: 'pos_menu', label: 'POS Management', icon: <Store className="w-4 h-4" /> },
    { id: 'discounts', label: 'Discounts, Tax & Areas', icon: <Percent className="w-4 h-4" /> },
    ...(isFullAccess
      ? [
          { id: 'billing' as BossTab, label: 'Billing & Invoices', icon: <FileText className="w-4 h-4" /> },
          { id: 'payments' as BossTab, label: 'Payments', icon: <CreditCard className="w-4 h-4" /> },
        ]
      : []),
    { id: 'customers', label: 'Customers', icon: <UserCheck className="w-4 h-4" /> },
    { id: 'managers', label: 'Branch Managers', icon: <Users className="w-4 h-4" /> },
    ...(isFullAccess
      ? [{ id: 'boss_accounts' as BossTab, label: 'Boss Accounts', icon: <ShieldCheck className="w-4 h-4" /> }]
      : []),
  ];

  const effectiveTab: BossTab = navItems.some((n) => n.id === tab) ? tab : 'reports';

  const totalCollectedSales = data.branchReports.reduce((s, r) => s + r.finalCollectedSales, 0);
  const salesMetrics = data.salesMetrics;
  const todayMetrics = data.todayMetrics;

  const canEditAppearance = isFullAccess && Boolean(data.restaurant.permissions?.bossCanEditAppearance);
  const canEditTaxAndDelivery = data.restaurant.permissions?.bossCanEditTaxAndDelivery !== false;
  const canSelectReceiptTpl = data.restaurant.permissions?.bossCanSelectReceiptTemplate !== false;

  const activeReceiptBranch =
    data.branches.find((b) => b.id === receiptBranchId) || data.branches[0];

  const renderSidebarBody = (onNavigate?: () => void) => (
    <>
      <div className="h-16 px-5 border-b border-[var(--console-divider)] flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-[12px] bg-[var(--console-accent)] flex items-center justify-center text-white font-bold text-xs shrink-0 shadow-[0_6px_18px_var(--console-accent-glow)]">
            {data.restaurant.theme.logoText}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--console-text)] truncate">{data.restaurant.name}</div>
            <div className="text-[11px] text-[var(--console-accent)] font-medium">
              {isFullAccess ? 'Owner Console' : 'Branch Owner Scope'}
            </div>
          </div>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={onNavigate}
            className="p-1.5 rounded-[12px] text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)] hover:text-[var(--console-text)] md:hidden transition-colors"
            aria-label="Close sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              if (onNavigate) onNavigate();
            }}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-[12px] text-sm font-medium transition-all ${
              effectiveTab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
            }`}
          >
            {effectiveTab === item.id && <span className={CONSOLE_UI.navIndicator} aria-hidden="true" />}
            <span className="flex items-center gap-2.5 min-w-0">
              {item.icon}
              <span className="whitespace-nowrap truncate">{item.label}</span>
            </span>
            {item.badge !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-[8px] text-[10px] font-mono font-bold ${CONSOLE_UI.badgeAccent}`}
              >
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="p-4 border-t border-[var(--console-divider)] space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => onOpenStorefront(data.restaurant.slug)}
          className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
        >
          <ExternalLink className="w-3.5 h-3.5 text-[var(--console-accent)]" />
          Open Live Website
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-[12px] text-xs font-medium text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)] hover:text-[var(--console-text)] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out ({user.username})
        </button>
      </div>
    </>
  );

  return (
    <div className={`${CONSOLE_UI.shell} flex ${layoutStyle === 'topbar' ? 'flex-col' : ''}`}>
      {layoutStyle !== 'topbar' && (
        <aside
          className={`hidden md:flex ${
            layoutStyle === 'compact' ? 'md:w-20' : 'md:w-64'
          } md:sticky md:top-0 md:h-screen relative z-20 transition-all ${CONSOLE_UI.sidebar}`}
        >
          {layoutStyle === 'compact' ? (
            <>
              <div className="h-16 px-2 border-b border-[var(--console-divider)] flex items-center justify-center shrink-0">
                <div
                  className="w-9 h-9 rounded-[12px] bg-[var(--console-accent)] flex items-center justify-center text-white font-bold text-xs shadow-[0_6px_18px_var(--console-accent-glow)]"
                  title={data.restaurant.name}
                >
                  {data.restaurant.theme.logoText}
                </div>
              </div>
              <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    onClick={() => setTab(item.id)}
                    className={`w-full relative flex items-center justify-center p-2.5 rounded-[12px] text-sm font-medium transition-all ${
                      effectiveTab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
                    }`}
                  >
                    {effectiveTab === item.id && <span className={CONSOLE_UI.navIndicator} aria-hidden="true" />}
                    {item.icon}
                    {item.badge !== undefined && (
                      <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[var(--console-accent)]" />
                    )}
                  </button>
                ))}
              </nav>
              <div className="p-2 border-t border-[var(--console-divider)] space-y-1.5 shrink-0">
                <button
                  type="button"
                  title="Open Live Website"
                  onClick={() => onOpenStorefront(data.restaurant.slug)}
                  className={`w-full flex items-center justify-center p-2 ${CONSOLE_UI.btnSecondary}`}
                >
                  <ExternalLink className="w-4 h-4 text-[var(--console-accent)]" />
                </button>
                <button
                  type="button"
                  title={`Sign Out (${user.username})`}
                  onClick={onLogout}
                  className="w-full flex items-center justify-center p-2 rounded-[12px] text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)]"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </>
          ) : (
            renderSidebarBody()
          )}
        </aside>
      )}

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`${CONSOLE_UI.drawerBackdrop} flex`}
            onClick={() => setMobileMenuOpen(false)}
          >
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className={CONSOLE_UI.drawerPanel}
            >
              {renderSidebarBody(() => setMobileMenuOpen(false))}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        <header className={CONSOLE_UI.topbar}>
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className={`md:hidden p-2 -ml-1 ${CONSOLE_UI.btnSecondary}`}
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[var(--console-muted)] truncate">
              <span className="hidden sm:inline">{data.restaurant.name}</span>
              <span className="hidden sm:inline mx-2 text-[var(--console-glass-border)]">/</span>
              <span className="font-bold text-[var(--console-text)]">
                {navItems.find((n) => n.id === effectiveTab)?.label}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className={`hidden md:inline-flex items-center px-2.5 py-1 rounded-[10px] text-[11px] font-semibold ${CONSOLE_UI.badgeAccent}`}>
              {data.branches.length} {data.branches.length === 1 ? 'branch' : 'branches'}
              {!isFullAccess ? ' · Scoped' : ''}
            </span>
            <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]">
              <div className="w-7 h-7 rounded-[10px] bg-[var(--console-accent)] text-white text-xs font-bold flex items-center justify-center shrink-0">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="leading-tight">
                <div className="text-xs font-semibold text-[var(--console-text)] truncate max-w-[140px]">
                  {user.name}
                </div>
                <div className="text-[10px] font-mono text-[var(--console-muted)]">
                  ID: {user.userCode || '—'}
                </div>
              </div>
            </div>
          </div>
        </header>

        {layoutStyle === 'topbar' && (
          <div className="hidden md:flex items-center justify-between gap-2 px-6 py-2 bg-[var(--console-sidebar)] border-b border-[var(--console-glass-border)] overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5 min-w-0">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-medium whitespace-nowrap transition-all ${
                    effectiveTab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className={`px-1.5 py-0.5 rounded-[6px] text-[10px] font-mono font-bold ${CONSOLE_UI.badgeAccent}`}>
                      {item.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenStorefront(data.restaurant.slug)}
                className={`px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 ${CONSOLE_UI.btnSecondary}`}
              >
                <ExternalLink className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                <span>Website</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                className={`px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1 ${CONSOLE_UI.btnSecondary}`}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        )}

        <main className="p-4 sm:p-6 lg:p-8 max-w-6xl w-full space-y-6">
          {/* Global Maintenance Mode Banner (Support Chat remains open) */}
          <AnimatePresence>
            {data.maintenanceInfo?.active && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className={`${CONSOLE_UI.badgeDanger} rounded-[18px] px-4 py-3.5 flex items-start sm:items-center justify-between gap-3 border-2`}
                role="alert"
              >
                <div className="flex items-start sm:items-center gap-3">
                  <ShieldAlert className="w-5 h-5 text-[var(--console-danger-text)] shrink-0 mt-0.5 sm:mt-0" />
                  <div>
                    <div className="text-sm font-bold tracking-tight">Maintenance Mode On</div>
                    <p className="text-xs mt-0.5">
                      {data.maintenanceInfo.message ||
                        'Platform maintenance is currently active. Storefront ordering and operational edits are temporarily paused.'}
                      {data.maintenanceInfo.resumeAt
                        ? ` Expected resume: ${formatDateTime(data.maintenanceInfo.resumeAt)}.`
                        : ''}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-[8px] bg-[var(--console-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] shrink-0">
                  Support Chat Active
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Prominent Restaurant Suspension / Ordering Paused Alert Banner */}
          <AnimatePresence>
            {(data.restaurant.suspended || !data.restaurant.orderingEnabled) && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className={`${CONSOLE_UI.badgeDanger} rounded-[18px] px-4 py-3.5 flex items-start sm:items-center gap-3`}
                role="alert"
              >
                <ShieldAlert className="w-5 h-5 text-[var(--console-danger-text)] shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <div className="text-sm font-bold tracking-tight">
                    {data.restaurant.suspended
                      ? 'Account Suspended – Ordering Disabled'
                      : 'Restaurant Ordering Paused by Platform Administration'}
                  </div>
                  <p className="text-xs text-[var(--console-danger-text)] mt-0.5">
                    {data.restaurant.suspended
                      ? 'Platform administration has suspended this restaurant account across all branches. Your customer menus remain visible, while new online/POS orders are blocked until reactivation.'
                      : 'Platform administration has disabled ordering across all branches of this restaurant. Customer menus stay visible, while incoming orders are paused until re-enabled.'}
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {feedback && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className={`px-4 py-3 ${CONSOLE_UI.cardSm} border-[var(--console-accent-border)] text-[var(--console-text)] text-xs font-medium`}
              >
                {feedback}
              </motion.div>
            )}
          </AnimatePresence>

          {/* TAB 1: MODERN DASHBOARD & REPORTS */}
          {effectiveTab === 'reports' && (
            <motion.div
              key="boss-reports"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* 4 Primary Financial KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className={`${CONSOLE_UI.cardSm} border-t-4 border-t-[var(--console-accent)] p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">Gross Collected Sales</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center">
                      <Wallet className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold mt-2 tabular-nums text-[var(--console-text)]">
                    {formatPKRCode(totalCollectedSales)}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1 tabular-nums">
                    Today: {formatPKRCode(todayMetrics?.grossSalesTotal ?? 0)} ({todayMetrics?.countedOrdersCount ?? 0} orders)
                  </div>
                </div>

                <div className={`${CONSOLE_UI.cardSm} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">In-Store Cash vs COD</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[#F5F2EE] text-[var(--console-text)] flex items-center justify-center">
                      <Banknote className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-2 tabular-nums">
                    {formatPKRCode(salesMetrics?.cashSales ?? 0)}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1 tabular-nums">
                    In-store {formatPKR(salesMetrics?.cashInStoreSales ?? 0)} · COD {formatPKR(salesMetrics?.cashOnDeliverySales ?? 0)}
                  </div>
                </div>

                <div className={`${CONSOLE_UI.cardSm} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">Website vs Built-in POS</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center">
                      <Store className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold text-[var(--console-accent)] mt-2 tabular-nums">
                    {formatPKRCode(salesMetrics?.posSalesTotal ?? 0)}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1 tabular-nums">
                    POS ({salesMetrics?.posOrdersCount ?? 0}) · Website {formatPKR(salesMetrics?.websiteSalesTotal ?? 0)} ({salesMetrics?.websiteOrdersCount ?? 0})
                  </div>
                </div>

                <div className={`${CONSOLE_UI.cardSm} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">Card / QR / Bank</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center">
                      <QrCode className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-2 tabular-nums">
                    {formatPKRCode(salesMetrics?.digitalSalesTotal ?? 0)}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1 tabular-nums">
                    Card {formatPKR(salesMetrics?.cardSales ?? 0)} · QR {formatPKR(salesMetrics?.qrSales ?? 0)} · Bank {formatPKR(salesMetrics?.bankTransferSales ?? 0)}
                  </div>
                </div>
              </div>

              {/* Multi-Channel Order Type Strip + Refund Notice */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className={`${CONSOLE_UI.cardSm} p-4 flex items-center justify-between`}>
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--console-muted)]">
                      Online Delivery Sales
                    </div>
                    <div className="text-lg font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                      {formatPKRCode(salesMetrics?.onlineDeliverySales ?? 0)}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--console-muted)] text-right tabular-nums">
                    Today: {formatPKR(todayMetrics?.onlineDeliverySales ?? 0)}
                  </div>
                </div>
                <div className={`${CONSOLE_UI.cardSm} p-4 flex items-center justify-between`}>
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--console-muted)]">
                      Pickup / Takeaway Sales
                    </div>
                    <div className="text-lg font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                      {formatPKRCode(salesMetrics?.pickupSales ?? 0)}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--console-muted)] text-right tabular-nums">
                    Today: {formatPKR(todayMetrics?.pickupSales ?? 0)}
                  </div>
                </div>
                <div className={`${CONSOLE_UI.cardSm} p-4 flex items-center justify-between`}>
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--console-muted)]">
                      Dine-In Sales
                    </div>
                    <div className="text-lg font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                      {formatPKRCode(salesMetrics?.dineInSales ?? 0)}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--console-muted)] text-right tabular-nums">
                    Today: {formatPKR(todayMetrics?.dineInSales ?? 0)}
                    {(salesMetrics?.refundedOrdersCount ?? 0) > 0 && (
                      <div className="text-[var(--console-danger-text)]">
                        {salesMetrics?.refundedOrdersCount} refunded ({formatPKR(salesMetrics?.refundedAmount ?? 0)})
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Balanced 2-Column Chart Rows (prevents crowding & legend overlap) */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <PieDonutChart
                  title="Order Lifecycle Mix"
                  subtitle="Active vs Completed vs Rejected"
                  data={data.charts?.orderStatusSplit || []}
                  centerLabel="Orders"
                />
                <PieDonutChart
                  title="POS vs Website Revenue"
                  subtitle="In-store POS vs Website checkout"
                  data={data.charts?.sourceSplit || []}
                  valueFormatter={(v) => formatPKR(v)}
                  centerLabel="Sources"
                />
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <PieDonutChart
                  title="Revenue by Payment Channel"
                  subtitle="In-Store Cash, COD, Card, QR & Bank"
                  data={data.charts?.channelSplit || data.charts?.paymentSplit || []}
                  valueFormatter={(v) => formatPKR(v)}
                  centerLabel="Channels"
                />
                <BarSeriesChart
                  title="Branch Revenue Performance"
                  subtitle="Net collected sales per branch"
                  data={data.branchReports.map((r) => ({
                    label: r.branchName,
                    value: r.finalCollectedSales,
                    subLabel: `(${r.countedOrdersCount})`,
                  }))}
                  valueFormatter={(v) => formatPKR(v)}
                />
              </div>

              {/* Branch-Wise Sales Breakdown Table (NO platform commission columns) */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Branch-Wise Operational Sales</h2>
                    <p className="text-xs text-[var(--console-muted)]">
                      Gross sales, order-type split, payment channels (Cash / Card / QR / Bank), and tax per branch.
                    </p>
                  </div>
                </div>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                        <th className="py-3 px-4 font-semibold">Branch</th>
                        <th className="py-3 px-4 font-semibold text-right">Orders</th>
                        <th className="py-3 px-4 font-semibold text-right">Net Collected</th>
                        <th className="py-3 px-4 font-semibold text-right">Delivery / Pickup / Dine-In</th>
                        <th className="py-3 px-4 font-semibold text-right">Cash</th>
                        <th className="py-3 px-4 font-semibold text-right">Card / QR / Bank</th>
                        <th className="py-3 px-4 font-semibold text-right">Tax (COD / Online)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--console-divider)]">
                      {data.branchReports.map((row) => {
                        const brMeta = data.branches.find((b) => b.id === row.branchId);
                        return (
                          <tr key={row.branchId} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-3 px-4 font-semibold text-[var(--console-text)]">
                              <div>{row.branchName}</div>
                              {brMeta?.openingHours && (
                                <div className="text-[10px] font-mono font-normal text-[var(--console-muted)]">
                                  Hours {brMeta.openingHours.openTime}–{brMeta.openingHours.closeTime} ·{' '}
                                  {brMeta.requireOpeningCash === false ? 'Opening Cash Optional' : 'Opening Cash Required'}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {row.countedOrdersCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[var(--console-accent)]">
                              {formatPKRCode(row.finalCollectedSales)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-muted)]">
                              {formatPKR(row.onlineDeliverySales ?? 0)} / {formatPKR(row.pickupSales ?? 0)} / {formatPKR(row.dineInSales ?? 0)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-text)]">
                              {formatPKR(row.cashSales)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-muted)]">
                              {formatPKR(row.cardSales ?? 0)} / {formatPKR(row.qrSales ?? 0)} / {formatPKR(row.bankTransferSales ?? 0)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-[var(--console-text)]/85">
                              {row.taxName}: {row.codTaxRate}% / {row.onlineTaxRate}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-[var(--console-divider)]">
                  {data.branchReports.map((row) => (
                    <div key={row.branchId} className="p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm text-[var(--console-text)]">{row.branchName}</span>
                        <span className="font-mono font-bold text-[var(--console-accent)] tabular-nums">
                          {formatPKRCode(row.finalCollectedSales)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[var(--console-muted)]">
                        <div>Orders: {row.countedOrdersCount}</div>
                        <div className="text-right font-mono tabular-nums">
                          Gross: {formatPKRCode(row.preDiscountSales)}
                        </div>
                        <div>
                          {row.taxName}: {row.codTaxRate}% / {row.onlineTaxRate}%
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          Delivery: {formatPKR(row.deliveryCharge)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recent Orders with Clickable Order Numbers */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Recent Orders</h2>
                    <p className="text-xs text-[var(--console-muted)]">
                      Click any order number to inspect full customer details and timeline.
                    </p>
                  </div>
                </div>
                {data.recentOrders.length === 0 ? (
                  <p className="p-6 text-xs text-[var(--console-muted)]">No recent orders recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                          <th className="py-2.5 px-4 font-semibold">Order #</th>
                          <th className="py-2.5 px-4 font-semibold">Branch</th>
                          <th className="py-2.5 px-4 font-semibold">Customer</th>
                          <th className="py-2.5 px-4 font-semibold">Status</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Total</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Placed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--console-divider)]">
                        {data.recentOrders.map((ord) => (
                          <tr key={ord.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-2.5 px-4">
                              <OrderNumberLink
                                orderId={ord.id}
                                orderNumber={ord.orderNumber}
                                onSelect={setSelectedOrderId}
                              />
                            </td>
                            <td className="py-2.5 px-4 text-[var(--console-text)]/85 font-medium">
                              {ord.branchName || ord.branchId}
                            </td>
                            <td className="py-2.5 px-4 text-[var(--console-text)]">
                              {ord.customer.fullName} ·{' '}
                              <span className="font-mono text-[var(--console-muted)]">{ord.customer.mobile}</span>
                            </td>
                            <td className="py-2.5 px-4 text-[var(--console-text)]/85 font-medium">
                              {formatOrderStatusLabel(ord.status)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-[var(--console-text)]">
                              {formatPKR(ord.finalTotal)}
                            </td>
                            <td className="py-2.5 px-4 text-right text-[var(--console-muted)]">
                              {formatDateTime(ord.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Order Search across own branches */}
              <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5`}>
                <h2 className="text-sm font-bold text-[var(--console-text)] mb-3">
                  Search Orders Across Your Branches
                </h2>
                <form onSubmit={handleOrderSearch} className="flex flex-col sm:flex-row gap-2 max-w-md">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={orderQuery}
                      onChange={(e) => setOrderQuery(e.target.value)}
                      placeholder="Order # e.g. A-000575, a000575, or 575"
                      className={`w-full h-10 pl-9 pr-3 text-xs font-mono ${CONSOLE_UI.input}`}
                    />
                  </div>
                  <button
                    type="submit"
                    className={`px-4 h-10 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    Search
                  </button>
                </form>

                {searchRan && (
                  <div className="mt-4">
                    {searchedOrders.length === 0 ? (
                      <p className="text-xs text-[var(--console-muted)]">No matching orders found.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--console-glass-border)] text-[var(--console-muted)]">
                              <th className="py-2 pr-3">Order #</th>
                              <th className="py-2 px-3">Branch</th>
                              <th className="py-2 px-3">Customer</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3 text-right">Final Total</th>
                              <th className="py-2 pl-3 text-right">Placed</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--console-divider)]">
                            {searchedOrders.map((ord) => {
                              const br = data.branches.find((b) => b.id === ord.branchId);
                              return (
                                <tr key={ord.id} className="hover:bg-[var(--console-sub-surface)]">
                                  <td className="py-2.5 pr-3">
                                    <OrderNumberLink
                                      orderId={ord.id}
                                      orderNumber={ord.orderNumber}
                                      onSelect={setSelectedOrderId}
                                    />
                                  </td>
                                  <td className="py-2.5 px-3">{br?.name}</td>
                                  <td className="py-2.5 px-3">
                                    {ord.customer.fullName} · {ord.customer.mobile}
                                  </td>
                                  <td className="py-2.5 px-3">{formatOrderStatusLabel(ord.status)}</td>
                                  <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                                    {formatPKR(ord.finalTotal)}
                                  </td>
                                  <td className="py-2.5 pl-3 text-right text-[var(--console-muted)]">
                                    {formatDateTime(ord.createdAt)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 1B: CLOSINGS, OPERATING HOURS & CASH DEPOSIT LOG RECONCILIATION */}
          {effectiveTab === 'closings' && (
            <motion.div
              key="boss-closings"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Per-Branch Operating Hours & Independent Shift Opening Cash Toggle */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Branch Operating Hours &amp; Shift Opening Cash Control
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Configure operating hours per branch (customer ordering locks outside operating hours; Manager shift opening requires active hours). Disabling Opening Cash lets staff operate POS &amp; orders without an opening cash prompt, while operating hours still enforce when the store is open or closed.
                  </p>
                </div>
                <div className="divide-y divide-[var(--console-divider)]">
                  {data.branches.map((br) => {
                    const draft = branchControlDrafts[br.id] || {
                      openTime: br.openingHours?.openTime || '11:00',
                      closeTime: br.openingHours?.closeTime || '23:59',
                      requireOpeningCash: br.requireOpeningCash !== false,
                    };
                    return (
                      <div key={br.id} className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                        <div className="min-w-[180px]">
                          <div className="font-bold text-sm text-[var(--console-text)]">{br.name}</div>
                          <div className="text-[var(--console-muted)]">{br.city} · {br.address}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex items-center gap-1.5">
                            <span className="text-[var(--console-muted)] font-medium">Opens</span>
                            <input
                              type="time"
                              value={draft.openTime}
                              onChange={(e) =>
                                setBranchControlDrafts((prev) => ({
                                  ...prev,
                                  [br.id]: { ...draft, openTime: e.target.value },
                                }))
                              }
                              className={`h-9 px-2.5 font-mono text-xs ${CONSOLE_UI.input}`}
                            />
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-[var(--console-muted)] font-medium">Closes</span>
                            <input
                              type="time"
                              value={draft.closeTime}
                              onChange={(e) =>
                                setBranchControlDrafts((prev) => ({
                                  ...prev,
                                  [br.id]: { ...draft, closeTime: e.target.value },
                                }))
                              }
                              className={`h-9 px-2.5 font-mono text-xs ${CONSOLE_UI.input}`}
                            />
                          </label>
                          <label className="inline-flex items-center gap-2 px-3 h-9 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.requireOpeningCash}
                              onChange={(e) =>
                                setBranchControlDrafts((prev) => ({
                                  ...prev,
                                  [br.id]: { ...draft, requireOpeningCash: e.target.checked },
                                }))
                              }
                            />
                            <span className="font-semibold text-[var(--console-text)]">Require Opening Cash</span>
                          </label>
                          <button
                            type="button"
                            disabled={savingControlBranchId === br.id}
                            onClick={() => handleSaveBranchControls(br.id)}
                            className={`h-9 px-4 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                          >
                            {savingControlBranchId === br.id ? 'Saving...' : 'Save Settings'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Branch Closing Reconciliation Reports */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Branch Daily Opening &amp; Blind Closing Reconciliation
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Managers open shifts with starting drawer cash and submit blind end-of-day physical counts. Expected cash &amp; discrepancies calculate automatically here.
                  </p>
                </div>

                {(!data.branchShifts || data.branchShifts.length === 0) ? (
                  <p className="p-6 text-xs text-[var(--console-muted)]">No branch shifts recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                          <th className="py-3 px-4 font-semibold">Date / Branch</th>
                          <th className="py-3 px-4 font-semibold">State</th>
                          <th className="py-3 px-4 font-semibold text-right">Opening Cash</th>
                          <th className="py-3 px-4 font-semibold text-right">Cash Sales</th>
                          <th className="py-3 px-4 font-semibold text-right">Digital Sales</th>
                          <th className="py-3 px-4 font-semibold text-right">Expected Cash</th>
                          <th className="py-3 px-4 font-semibold text-right">Physical Count</th>
                          <th className="py-3 px-4 font-semibold text-right">Variance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--console-divider)]">
                        {data.branchShifts.map((sh) => {
                          const c = sh.closing;
                          return (
                            <tr key={sh.id} className="hover:bg-[var(--console-sub-surface)]">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[var(--console-text)]">
                                  {sh.branchName || sh.branchId}
                                </div>
                                <div className="font-mono text-[var(--console-muted)] text-[11px]">
                                  {sh.businessDate} · Opened by {sh.openedByName}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                                    sh.status === 'open' ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                                  }`}
                                >
                                  {sh.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {formatPKRCode(sh.openingCash)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {c ? formatPKRCode(c.cashSales) : '—'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-muted)]">
                                {c
                                  ? `${formatPKR(c.digitalSalesTotal)} (C:${formatPKR(c.cardSales)} Q:${formatPKR(c.qrSales)} B:${formatPKR(c.bankTransferSales)})`
                                  : '—'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                                {c ? formatPKRCode(c.expectedClosingCash) : '—'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                                {c ? formatPKRCode(c.actualPhysicalCash) : 'Pending Close'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-bold">
                                {c ? (
                                  <span
                                    className={
                                      c.cashVariance === 0
                                        ? 'text-[var(--console-success-text)]'
                                        : c.cashVariance < 0
                                          ? 'text-[var(--console-danger-text)]'
                                          : 'text-[var(--console-warning-text)]'
                                    }
                                  >
                                    {c.cashVariance > 0 ? '+' : ''}
                                    {formatPKRCode(c.cashVariance)}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Cash Deposit Log Review */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Branch Cash Deposit Log &amp; Verification
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Verify bank deposit slips uploaded by managers/authorized staff and compare against end-of-day cash reconciliations.
                  </p>
                </div>

                {(!data.cashDeposits || data.cashDeposits.length === 0) ? (
                  <p className="p-6 text-xs text-[var(--console-muted)]">No cash deposits submitted yet.</p>
                ) : (
                  <div className="divide-y divide-[var(--console-divider)]">
                    {data.cashDeposits.map((dep) => {
                      const matchingShift = data.branchShifts.find(
                        (s) => s.branchId === dep.branchId && s.businessDate === dep.businessDate
                      );
                      const diffVsPhysical =
                        matchingShift?.closing !== undefined
                          ? dep.depositedAmount - matchingShift.closing.actualPhysicalCash
                          : null;
                      return (
                        <div key={dep.id} className="p-4 sm:p-5 space-y-3 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-sm text-[var(--console-text)]">
                                  {dep.branchName || dep.branchId}
                                </span>
                                <span className="font-mono text-[var(--console-muted)]">{dep.businessDate}</span>
                                <span
                                  className={`px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                                    dep.bossVerifiedStatus === 'matched'
                                      ? CONSOLE_UI.badgeSuccess
                                      : dep.bossVerifiedStatus === 'discrepancy'
                                        ? CONSOLE_UI.badgeDanger
                                        : CONSOLE_UI.badgeWarning
                                  }`}
                                >
                                  {dep.bossVerifiedStatus || 'pending'}
                                </span>
                              </div>
                              <div className="text-[var(--console-muted)] mt-1">
                                Submitted by <span className="font-semibold">{dep.submittedByName}</span> ({dep.submittedByRole}) ·{' '}
                                {formatDateTime(dep.submittedAt)}
                                {dep.depositReference ? ` · Ref: ${dep.depositReference}` : ''}
                                {dep.whatsappSent ? ' · WhatsApp Notice Sent' : ''}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-base font-mono font-bold text-[var(--console-accent)] tabular-nums">
                                {formatPKRCode(dep.depositedAmount)}
                              </div>
                              {diffVsPhysical !== null && (
                                <div
                                  className={`text-[11px] font-mono tabular-nums ${
                                    diffVsPhysical === 0 ? 'text-[var(--console-success-text)]' : 'text-[var(--console-danger-text)]'
                                  }`}
                                >
                                  vs Close Count: {diffVsPhysical > 0 ? '+' : ''}
                                  {formatPKRCode(diffVsPhysical)}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {dep.slipImageUrl && (
                              <button
                                type="button"
                                disabled={slipPreviewBusy}
                                onClick={() => handlePreviewProtectedSlip(dep.slipImageUrl!)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                              >
                                <Eye className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                                View Deposit Slip
                              </button>
                            )}
                            <input
                              type="text"
                              value={depositNotes[dep.id] ?? dep.bossNote ?? ''}
                              onChange={(e) =>
                                setDepositNotes((prev) => ({ ...prev, [dep.id]: e.target.value }))
                              }
                              placeholder="Optional reconciliation note..."
                              className={`flex-1 min-w-[200px] h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                            />
                            <button
                              type="button"
                              disabled={depositReviewBusyId === dep.id}
                              onClick={() => handleReviewCashDeposit(dep.id, 'matched')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[12px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white font-semibold disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Mark Matched
                            </button>
                            <button
                              type="button"
                              disabled={depositReviewBusyId === dep.id}
                              onClick={() => handleReviewCashDeposit(dep.id, 'discrepancy')}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnDanger}`}
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Flag Discrepancy
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 1C: DESIGNATIONS, SALARIES & MONTHLY PAYROLL */}
          {effectiveTab === 'payroll' && (
            <motion.div
              key="boss-payroll"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Designations Builder (Full-access Boss only) */}
              {isFullAccess && (
                <div className={`${CONSOLE_UI.cardLg} p-5 space-y-4`}>
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Employee Designations</h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Define roles such as Branch Manager, Cashier, Grill Chef, or Rider with default monthly salary benchmarks.
                    </p>
                  </div>
                  <form onSubmit={handleCreateDesignation} className="grid sm:grid-cols-3 gap-3 text-xs">
                    <input
                      type="text"
                      required
                      value={desigName}
                      onChange={(e) => setDesigName(e.target.value)}
                      placeholder="Designation Title (e.g. Head Chef)"
                      className={`h-9 px-3 ${CONSOLE_UI.input}`}
                    />
                    <input
                      type="number"
                      required
                      min={0}
                      value={desigSalary}
                      onChange={(e) => setDesigSalary(e.target.value)}
                      placeholder="Default Monthly Salary (PKR)"
                      className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      className={`h-9 px-4 font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      + Add Designation
                    </button>
                  </form>

                  {(data.designations || []).length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--console-glass-border)]">
                      {data.designations.map((des) => (
                        <div
                          key={des.id}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[12px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-xs"
                        >
                          <span className="font-semibold text-[var(--console-text)]">{des.name}</span>
                          <span className="font-mono text-[var(--console-muted)]">{formatPKR(des.defaultMonthlySalary)}</span>
                          <button
                            type="button"
                            onClick={() => handleDeleteDesignation(des)}
                            className="text-[var(--console-danger-text)] hover:opacity-80"
                            title="Delete designation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Employee Monthly Base Salary Assignment */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Employee Base Salaries &amp; Designations ({data.employees?.length || 0})
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Salary amounts are strictly private to the Boss panel and never exposed to branch managers or staff.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                        <th className="py-3 px-4 font-semibold">Employee</th>
                        <th className="py-3 px-4 font-semibold">Branch / Role</th>
                        <th className="py-3 px-4 font-semibold">Designation</th>
                        <th className="py-3 px-4 font-semibold">Monthly Base Salary (PKR)</th>
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--console-divider)]">
                      {(data.employees || []).map((emp) => {
                        const br = data.branches.find((b) => b.id === emp.branchId);
                        const draft = salaryDrafts[emp.id] || {
                          designationId: emp.designationId || '',
                          monthlyBaseSalary: String(emp.monthlyBaseSalary ?? 0),
                        };
                        return (
                          <tr key={emp.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[var(--console-text)]">{emp.name}</div>
                              <div className="font-mono text-[var(--console-muted)] text-[11px]">
                                ID: {emp.userCode || '—'} · {emp.username}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-[var(--console-text)]/85 capitalize">
                              {br?.name || 'All'} · {emp.role}
                            </td>
                            <td className="py-3 px-4">
                              <select
                                value={draft.designationId}
                                onChange={(e) => {
                                  const selected = data.designations.find((d) => d.id === e.target.value);
                                  setSalaryDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: {
                                      designationId: e.target.value,
                                      monthlyBaseSalary: selected
                                        ? String(selected.defaultMonthlySalary)
                                        : draft.monthlyBaseSalary,
                                    },
                                  }));
                                }}
                                className={`h-8 px-2.5 text-xs ${CONSOLE_UI.input}`}
                              >
                                <option value="">{emp.designationName || 'Custom / Unassigned'}</option>
                                {data.designations.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    {d.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3 px-4">
                              <input
                                type="number"
                                min={0}
                                value={draft.monthlyBaseSalary}
                                onChange={(e) =>
                                  setSalaryDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: { ...draft, monthlyBaseSalary: e.target.value },
                                  }))
                                }
                                className={`w-36 h-8 px-2.5 font-mono text-xs ${CONSOLE_UI.input}`}
                              />
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                disabled={salarySavingId === emp.id}
                                onClick={() => handleSaveEmployeeSalary(emp)}
                                className={`px-3 py-1.5 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                              >
                                {salarySavingId === emp.id ? 'Saving...' : 'Save'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Monthly Payroll Calculation & Finalization */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">
                      Monthly Payroll &amp; 30-Day Proportional Attendance Deductions
                    </h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Daily rate = Base Salary ÷ 30. Unexcused Absent = 1 day deduction; Half-Day = 0.5 day; Excused Leave / Late / Present = 0.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="month"
                      value={payrollMonth}
                      onChange={(e) => handleLoadPayrollMonth(e.target.value)}
                      className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="button"
                      disabled={finalizeBusy || payrollList.length === 0 || payrollList.every((p) => p.finalized)}
                      onClick={handleFinalizeMonthlyPayroll}
                      className={`px-3.5 h-9 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                    >
                      {payrollList.length > 0 && payrollList.every((p) => p.finalized)
                        ? 'Month Finalized'
                        : 'Finalize Monthly Payroll'}
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                        <th className="py-3 px-4 font-semibold">Employee</th>
                        <th className="py-3 px-4 font-semibold text-right">Base Salary</th>
                        <th className="py-3 px-4 font-semibold text-right">Daily Rate</th>
                        <th className="py-3 px-4 font-semibold text-right">Pres / Half / Exc / Abs</th>
                        <th className="py-3 px-4 font-semibold text-right">Auto Deduction</th>
                        <th className="py-3 px-4 font-semibold text-right">Waived / Bonus</th>
                        <th className="py-3 px-4 font-semibold text-right">Net Payable</th>
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--console-divider)]">
                      {payrollList.map((p) => {
                        const empMeta = (data.employees || []).find((e) => e.id === p.employeeId);
                        return (
                          <tr key={p.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[var(--console-text)]">{p.employeeName}</div>
                              <div className="text-[var(--console-muted)] text-[11px]">
                                {empMeta?.userCode ? `ID: ${empMeta.userCode} · ` : ''}
                                {p.designationName} ·{' '}
                                {p.finalized ? (
                                  <span className="text-[var(--console-success-text)] font-semibold">Locked</span>
                                ) : (
                                  'Open'
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {formatPKRCode(p.monthlyBaseSalary)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-muted)]">
                              {formatPKR(p.dailyRate)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {p.presentDays} / {p.halfDays} / {p.excusedDays} /{' '}
                              <span className={p.unexcusedAbsences > 0 ? 'text-[var(--console-danger-text)] font-bold' : ''}>
                                {p.unexcusedAbsences}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-danger-text)]">
                              -{formatPKR(p.calculatedDeduction)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--console-text)]/85">
                              +{formatPKR(p.waivedDeduction)} / +{formatPKR(p.bonusAmount)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[var(--console-text)]">
                              {formatPKRCode(p.netPayable)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                disabled={p.finalized}
                                onClick={() => openPayrollAdjust(p)}
                                className={`px-3 py-1 font-semibold disabled:opacity-40 ${CONSOLE_UI.btnSecondary}`}
                              >
                                Override / Bonus
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Monthly Attendance Calendar Grid (All Staff & Riders across Branches) */}
              <MonthlyAttendanceGrid
                endpoint="/api/boss/attendance/monthly"
                defaultMonth={payrollMonth || data.todayStr.slice(0, 7)}
                branches={data.branches.map((b) => ({ id: b.id, name: b.name }))}
                refreshKey={attendanceRefreshKey}
                title="Monthly Attendance Calendar Matrix (All Staff & Riders)"
              />
            </motion.div>
          )}

          {/* TAB 1D: OFFICIAL WHATSAPP QR PAIRING & LOYALTY CAMPAIGNS */}
          {effectiveTab === 'whatsapp_loyalty' && (
            <motion.div
              key="boss-whatsapp-loyalty"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Official WhatsApp Business Sender Pairing */}
              <div className={`${CONSOLE_UI.cardLg} p-5 space-y-5`}>
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--console-glass-border)]">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[var(--console-accent)]" />
                      Official Restaurant WhatsApp Sender (QR Pairing)
                    </h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Pair your restaurant&apos;s official WhatsApp number for customer OTP verification and cash deposit notifications.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-[10px] text-[11px] font-bold uppercase ${
                      data.whatsappConfig?.status === 'connected'
                        ? CONSOLE_UI.badgeSuccess
                        : data.whatsappConfig?.status === 'qr_pending'
                          ? CONSOLE_UI.badgeWarning
                          : CONSOLE_UI.badgeNeutral
                    }`}
                  >
                    {data.whatsappConfig?.status || 'disconnected'}
                  </span>
                </div>

                <div className="grid lg:grid-cols-2 gap-6 items-start">
                  {/* Left: QR Pairing & Sender Confirmation */}
                  <div className="space-y-4">
                    <div className={`p-4 ${CONSOLE_UI.subSurface} flex flex-col sm:flex-row items-center gap-4`}>
                      {data.whatsappConfig?.qrDataUrl ? (
                        <img
                          src={data.whatsappConfig.qrDataUrl}
                          alt="WhatsApp Pairing QR Code"
                          className="w-40 h-40 rounded-[16px] border border-[var(--console-glass-border)] bg-white p-1.5 shrink-0"
                        />
                      ) : (
                        <div className="w-40 h-40 rounded-[16px] border border-dashed border-[var(--console-glass-border)] bg-white flex flex-col items-center justify-center text-center p-3 text-[var(--console-muted)] shrink-0">
                          <QrCode className="w-8 h-8 text-[var(--console-muted)] mb-2" />
                          <span className="text-[11px]">
                            {data.whatsappConfig?.status === 'connected'
                              ? `Paired: ${data.whatsappConfig.senderPhoneNumber}`
                              : 'Click Generate QR Code'}
                          </span>
                        </div>
                      )}

                      <div className="space-y-2.5 text-xs flex-1">
                        {data.whatsappConfig?.status === 'connected' ? (
                          <>
                            <div className="font-bold text-[var(--console-success-text)] text-sm">
                              Connected to {data.whatsappConfig.senderDisplayName || data.restaurant.name}
                            </div>
                            <div className="font-mono text-[var(--console-text)]/85">
                              Number: {data.whatsappConfig.senderPhoneNumber}
                            </div>
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                disabled={waBusy}
                                onClick={handleStartWhatsAppPairing}
                                className={`px-3 py-1.5 font-semibold ${CONSOLE_UI.btnSecondary}`}
                              >
                                Re-Pair QR
                              </button>
                              <button
                                type="button"
                                disabled={waBusy}
                                onClick={handleDisconnectWhatsApp}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                              >
                                <Unlink className="w-3.5 h-3.5" />
                                Disconnect
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="font-semibold text-[var(--console-text)]">
                              Pair Your Official WhatsApp Business Number
                            </div>
                            <p className="text-[var(--console-muted)]">
                              Generate a live pairing QR code, scan from your WhatsApp gateway session, then confirm the active sender number below.
                            </p>
                            <button
                              type="button"
                              disabled={waBusy}
                              onClick={handleStartWhatsAppPairing}
                              className={`px-3.5 py-2 font-semibold ${CONSOLE_UI.btnPrimary}`}
                            >
                              Generate Pairing QR Code
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <form onSubmit={handleCompleteWhatsAppPairing} className="grid sm:grid-cols-3 gap-2 text-xs">
                      <input
                        type="text"
                        required
                        value={waSenderPhone}
                        onChange={(e) => setWaSenderPhone(e.target.value)}
                        placeholder="Sender Phone (+923001234567)"
                        className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                      />
                      <input
                        type="text"
                        value={waSenderName}
                        onChange={(e) => setWaSenderName(e.target.value)}
                        placeholder="Display Name"
                        className={`h-9 px-3 ${CONSOLE_UI.input}`}
                      />
                      <button
                        type="submit"
                        disabled={waBusy}
                        className={`h-9 px-3 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                      >
                        Confirm Linked Sender
                      </button>
                    </form>
                  </div>

                  {/* Right: Gateway Relay Config & Outbox */}
                  <div className="space-y-4">
                    <form onSubmit={handleSaveWhatsAppConfig} className={`space-y-3 text-xs p-4 ${CONSOLE_UI.subSurface}`}>
                      <div className="font-bold text-[var(--console-text)]">External Gateway Relay (Optional OpenWA / Cloud HTTP)</div>
                      <div className="grid sm:grid-cols-2 gap-2">
                        <select
                          value={waProvider}
                          onChange={(e) =>
                            setWaProvider(e.target.value as 'openwa_compatible' | 'cloud_relay')
                          }
                          className={`h-9 px-3 ${CONSOLE_UI.input}`}
                        >
                          <option value="openwa_compatible">OpenWA / WPPConnect HTTP</option>
                          <option value="cloud_relay">Custom Cloud Relay</option>
                        </select>
                        <input
                          type="url"
                          value={waGatewayUrl}
                          onChange={(e) => setWaGatewayUrl(e.target.value)}
                          placeholder="https://wa-gateway.yourdomain.com"
                          className={`h-9 px-3 ${CONSOLE_UI.input}`}
                        />
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={waGatewayKey}
                          onChange={(e) => setWaGatewayKey(e.target.value)}
                          placeholder={
                            data.whatsappConfig?.hasApiKey
                              ? `API Key stored (****${data.whatsappConfig.gatewayApiKeyLast4})`
                              : 'Optional Gateway Bearer Key'
                          }
                          className={`flex-1 h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                        />
                        <button
                          type="submit"
                          disabled={waBusy}
                          className={`px-4 h-9 font-semibold ${CONSOLE_UI.btnPrimary}`}
                        >
                          Save Gateway
                        </button>
                      </div>
                    </form>

                    <div className="border border-[var(--console-glass-border)] rounded-[18px] overflow-hidden bg-white">
                      <div className="px-3.5 py-2.5 bg-[var(--console-sub-surface)] border-b border-[var(--console-glass-border)] text-xs font-bold text-[var(--console-text)]">
                        Recent WhatsApp Dispatch Log ({data.whatsappOutbox?.length || 0})
                      </div>
                      <div className="max-h-48 overflow-y-auto divide-y divide-[var(--console-divider)] text-xs">
                        {(data.whatsappOutbox || []).length === 0 ? (
                          <div className="p-3.5 text-[var(--console-muted)]">No WhatsApp messages dispatched yet.</div>
                        ) : (
                          data.whatsappOutbox.map((msg) => (
                            <div key={msg.id} className="p-3 space-y-0.5">
                              <div className="flex items-center justify-between font-mono text-[11px]">
                                <span className="font-semibold text-[var(--console-text)]">
                                  {msg.toMobile} · {msg.messageType.toUpperCase()}
                                </span>
                                <span className="text-[var(--console-muted)]">{formatDateTime(msg.createdAt)}</span>
                              </div>
                              <div className="text-[var(--console-muted)]">{msg.bodyPreview}</div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Loyalty Program Campaigns & Customer Rewards */}
              <div className="grid lg:grid-cols-12 gap-6 items-start">
                <form
                  onSubmit={handleCreateLoyaltyCampaign}
                  className={`lg:col-span-5 ${CONSOLE_UI.cardLg} p-5 space-y-3 text-xs`}
                >
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Create Loyalty Campaign</h2>
                    <p className="text-[var(--console-muted)] mt-0.5">
                      Rewards earn automatically when orders reach Delivered / Completed status.
                    </p>
                    {data.restaurant.permissions?.loyaltyModuleEnabled === false && (
                      <div className={`mt-2 p-2.5 rounded-[12px] ${CONSOLE_UI.badgeWarning}`}>
                        Note: Loyalty Module is currently disabled by Super Admin for your storefront.
                      </div>
                    )}
                  </div>

                  <input
                    type="text"
                    required
                    value={campTitle}
                    onChange={(e) => setCampTitle(e.target.value)}
                    placeholder="Campaign Title (e.g. Buy 5 Get 1 Free Zinger)"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    value={campDesc}
                    onChange={(e) => setCampDesc(e.target.value)}
                    placeholder="Short customer-facing description"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="block text-[var(--console-muted)] font-semibold mb-1">Required Orders</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        required
                        value={campReqOrders}
                        onChange={(e) => setCampReqOrders(e.target.value)}
                        className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[var(--console-muted)] font-semibold mb-1">Reward Type</span>
                      <select
                        value={campRewardType}
                        onChange={(e) =>
                          setCampRewardType(e.target.value as 'free_item' | 'fixed_discount')
                        }
                        className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                      >
                        <option value="free_item">Free Menu Item</option>
                        <option value="fixed_discount">Fixed PKR Discount</option>
                      </select>
                    </label>
                  </div>

                  {campRewardType === 'free_item' ? (
                    <label className="block">
                      <span className="block text-[var(--console-muted)] font-semibold mb-1">Reward Free Item</span>
                      <select
                        value={campRewardItemId}
                        onChange={(e) => setCampRewardItemId(e.target.value)}
                        className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                      >
                        {data.menuItems.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({formatPKR(m.basePrice)})
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="block">
                      <span className="block text-[var(--console-muted)] font-semibold mb-1">Discount Amount (PKR)</span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={campRewardValue}
                        onChange={(e) => setCampRewardValue(e.target.value)}
                        className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                      />
                    </label>
                  )}

                  <div>
                    <div className="font-semibold text-[var(--console-muted)] mb-1">
                      Qualifying Items (none checked = all orders count):
                    </div>
                    <div className="max-h-28 overflow-y-auto border border-[var(--console-glass-border)] rounded-[12px] p-2 space-y-1 bg-[var(--console-sub-surface)]">
                      {data.menuItems.map((m) => (
                        <label key={m.id} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={campQualifyingIds.includes(m.id)}
                            onChange={() =>
                              setCampQualifyingIds((prev) =>
                                prev.includes(m.id)
                                  ? prev.filter((id) => id !== m.id)
                                  : [...prev, m.id]
                              )
                            }
                          />
                          <span>{m.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={campBusy}
                    className={`w-full h-9 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                  >
                    {campBusy ? 'Saving...' : 'Launch Loyalty Campaign'}
                  </button>
                </form>

                <div className="lg:col-span-7 space-y-5">
                  <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                    <div className="px-4 py-3 border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-sm font-bold text-[var(--console-text)]">
                      Active &amp; Paused Campaigns ({data.loyaltyCampaigns?.length || 0})
                    </div>
                    <div className="divide-y divide-[var(--console-divider)] text-xs">
                      {(data.loyaltyCampaigns || []).length === 0 ? (
                        <div className="p-5 text-[var(--console-muted)]">No loyalty campaigns created yet.</div>
                      ) : (
                        data.loyaltyCampaigns.map((camp) => (
                          <div key={camp.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <div className="font-bold text-[var(--console-text)]">{camp.title}</div>
                              <div className="text-[var(--console-muted)] mt-0.5">
                                Goal: {camp.requiredOrderCount} qualifying order(s) · Reward:{' '}
                                {camp.rewardType === 'free_item'
                                  ? `Free ${camp.rewardItemName || 'Item'}`
                                  : `${formatPKR(camp.rewardValue)} off`}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleToggleLoyaltyCampaign(camp)}
                                className={`px-3 py-1 rounded-[10px] font-semibold ${
                                  camp.active ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                                }`}
                              >
                                {camp.active ? 'Active' : 'Paused'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteLoyaltyCampaign(camp)}
                                className={`p-1.5 ${CONSOLE_UI.btnDangerSoft}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                    <div className="px-4 py-3 border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-sm font-bold text-[var(--console-text)]">
                      Issued &amp; Redeemed Customer Rewards ({data.customerRewards?.length || 0})
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-[var(--console-divider)] text-xs">
                      {(data.customerRewards || []).length === 0 ? (
                        <div className="p-5 text-[var(--console-muted)]">No customer rewards issued yet.</div>
                      ) : (
                        data.customerRewards.map((rw) => (
                          <div key={rw.id} className="p-3.5 flex items-center justify-between gap-3">
                            <div>
                              <div className="font-semibold text-[var(--console-text)]">
                                {rw.customerName} · <span className="font-mono text-[var(--console-muted)]">{rw.mobile}</span>
                              </div>
                              <div className="text-[var(--console-muted)]">
                                {rw.campaignTitle} —{' '}
                                {rw.rewardType === 'free_item'
                                  ? `Free ${rw.rewardItemName}`
                                  : formatPKR(rw.rewardValue)}
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                                rw.status === 'available' ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                              }`}
                            >
                              {rw.status}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 2: WEBSITE BRANDING, THEMES, COLORS & FONTS (Delegated by Super Admin) */}
          {effectiveTab === 'appearance' && (
            <motion.div
              key="boss-appearance"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {!canEditAppearance && (
                <div className={`rounded-[20px] p-4 flex items-start gap-3 text-xs ${CONSOLE_UI.badgeWarning}`}>
                  <Lock className="w-5 h-5 text-[var(--console-warning-text)] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-sm">Website Appearance Managed by Super Admin</div>
                    <p className="mt-0.5 text-[var(--console-warning-text)]">
                      Theme templates, brand colors, and Google Fonts are currently locked by
                      platform administration. Contact Super Admin if you want delegated branding
                      access enabled for your account.
                    </p>
                  </div>
                </div>
              )}

              <form
                onSubmit={handleSaveBossAppearance}
                className={`${CONSOLE_UI.cardLg} p-5 sm:p-6 space-y-6`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                  <div>
                    <h2 className="text-base font-bold text-[var(--console-text)]">
                      Customer Storefront Themes, Colors &amp; Google Fonts
                    </h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Changes apply exclusively to {data.restaurant.name}&apos;s public website.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenStorefront(data.restaurant.slug)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                    Preview Storefront
                  </button>
                </div>

                {/* Curated Themes */}
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[var(--console-text)]/85 mb-3">
                    Pre-Built Storefront Themes
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {CURATED_THEMES.map((preset) => {
                      const active = themePreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={!canEditAppearance}
                          onClick={() => handleApplyThemePreset(preset.id)}
                          className={`text-left p-3.5 rounded-[16px] border transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                            active
                              ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)] ring-1 ring-[var(--console-accent-border)]'
                              : 'border-[var(--console-glass-border)] hover:border-[var(--console-accent-border)] bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[var(--console-text)]">{preset.name}</span>
                            <div className="flex items-center gap-1">
                              <span
                                className="w-4 h-4 rounded-full border border-[var(--console-glass-border)]"
                                style={{ backgroundColor: preset.primaryColor }}
                              />
                              <span
                                className="w-4 h-4 rounded-full border border-[var(--console-glass-border)]"
                                style={{ backgroundColor: preset.accentColor }}
                              />
                            </div>
                          </div>
                          <p className="text-[11px] text-[var(--console-muted)] mt-1 line-clamp-2">
                            {preset.description}
                          </p>
                          <div className="mt-2 text-[10px] font-mono text-[var(--console-muted)]">
                            {preset.fontFamily} · {preset.cardStyle}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Colors + Google Fonts */}
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs pt-2 border-t border-[var(--console-glass-border)]">
                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Primary Color</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        disabled={!canEditAppearance}
                        value={themePrimary}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemePrimary(e.target.value);
                        }}
                        className="w-9 h-9 rounded border border-[var(--console-glass-border)] cursor-pointer disabled:opacity-50"
                      />
                      <input
                        type="text"
                        disabled={!canEditAppearance}
                        value={themePrimary}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemePrimary(e.target.value);
                        }}
                        className={`flex-1 h-9 px-2 font-mono ${CONSOLE_UI.input}`}
                      />
                    </div>
                  </label>

                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Accent Color</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        disabled={!canEditAppearance}
                        value={themeAccent}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemeAccent(e.target.value);
                        }}
                        className="w-9 h-9 rounded border border-[var(--console-glass-border)] cursor-pointer disabled:opacity-50"
                      />
                      <input
                        type="text"
                        disabled={!canEditAppearance}
                        value={themeAccent}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemeAccent(e.target.value);
                        }}
                        className={`flex-1 h-9 px-2 font-mono ${CONSOLE_UI.input}`}
                      />
                    </div>
                  </label>

                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Surface Tint</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        disabled={!canEditAppearance}
                        value={themeSurface}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemeSurface(e.target.value);
                        }}
                        className="w-9 h-9 rounded border border-[var(--console-glass-border)] cursor-pointer disabled:opacity-50"
                      />
                      <input
                        type="text"
                        disabled={!canEditAppearance}
                        value={themeSurface}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemeSurface(e.target.value);
                        }}
                        className={`flex-1 h-9 px-2 font-mono ${CONSOLE_UI.input}`}
                      />
                    </div>
                  </label>

                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Page Background</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        disabled={!canEditAppearance}
                        value={themeBg}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemeBg(e.target.value);
                        }}
                        className="w-9 h-9 rounded border border-[var(--console-glass-border)] cursor-pointer disabled:opacity-50"
                      />
                      <input
                        type="text"
                        disabled={!canEditAppearance}
                        value={themeBg}
                        onChange={(e) => {
                          setThemePreset('custom');
                          setThemeBg(e.target.value);
                        }}
                        className={`flex-1 h-9 px-2 font-mono ${CONSOLE_UI.input}`}
                      />
                    </div>
                  </label>

                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Google Font</span>
                    <select
                      disabled={!canEditAppearance}
                      value={themeFont}
                      onChange={(e) => setThemeFont(e.target.value as ApprovedFont)}
                      className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                    >
                      {APPROVED_FONTS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label} ({f.styleHint})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Layout + Text */}
                <div className="grid sm:grid-cols-4 gap-3 text-xs">
                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Card Surface Style</span>
                    <select
                      disabled={!canEditAppearance}
                      value={themeCardStyle}
                      onChange={(e) =>
                        setThemeCardStyle(e.target.value as 'elevated' | 'bordered' | 'minimal')
                      }
                      className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                    >
                      <option value="bordered">Crisp Bordered</option>
                      <option value="elevated">Elevated Shadow</option>
                      <option value="minimal">Minimal Clean</option>
                    </select>
                  </label>
                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Button Radius</span>
                    <select
                      disabled={!canEditAppearance}
                      value={themeButtonRadius}
                      onChange={(e) =>
                        setThemeButtonRadius(e.target.value as 'rounded' | 'sharp' | 'soft')
                      }
                      className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                    >
                      <option value="rounded">Rounded (8px)</option>
                      <option value="soft">Soft (14px)</option>
                      <option value="sharp">Sharp (4px)</option>
                    </select>
                  </label>
                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Logo Mark (2-4 chars)</span>
                    <input
                      type="text"
                      maxLength={4}
                      disabled={!canEditAppearance}
                      value={themeLogoText}
                      onChange={(e) => setThemeLogoText(e.target.value.toUpperCase())}
                      className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                    />
                  </label>
                  <label>
                    <span className="block text-[var(--console-muted)] mb-1">Hero Tagline</span>
                    <input
                      type="text"
                      disabled={!canEditAppearance}
                      value={themeTagline}
                      onChange={(e) => setThemeTagline(e.target.value)}
                      className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                    />
                  </label>
                </div>

                {/* Live Theme Preview Strip */}
                <div
                  className="rounded-[20px] p-5 border border-[var(--console-glass-border)] flex flex-wrap items-center justify-between gap-4"
                  style={{
                    backgroundColor: themeBg,
                    fontFamily: `'${themeFont}', sans-serif`,
                  }}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center text-[#ffffff] font-bold text-sm shrink-0"
                      style={{ backgroundColor: themePrimary }}
                    >
                      {themeLogoText || data.restaurant.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="text-base font-bold text-[#09090b]">{data.restaurant.name}</div>
                      <div className="text-xs text-[#52525b]">{themeTagline}</div>
                    </div>
                  </div>
                  <div
                    className={`px-4 py-2 text-xs font-bold text-[#ffffff] ${
                      themeButtonRadius === 'soft'
                        ? 'rounded-xl'
                        : themeButtonRadius === 'sharp'
                          ? 'rounded'
                          : 'rounded-lg'
                    }`}
                    style={{ backgroundColor: themePrimary }}
                  >
                    Order Now · {themeFont}
                  </div>
                </div>

                {canEditAppearance && (
                  <button
                    type="submit"
                    disabled={savingTheme}
                    className={`px-5 py-2.5 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                  >
                    {savingTheme ? 'Saving Branding...' : 'Save Website Branding'}
                  </button>
                )}
              </form>
            </motion.div>
          )}

          {/* TAB 3: RECEIPT TEMPLATES & PREVIEW */}
          {effectiveTab === 'receipts' && (
            <motion.div
              key="boss-receipts"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="grid lg:grid-cols-12 gap-6 items-start"
            >
              <div className="lg:col-span-7 space-y-5">
                <div className={`${CONSOLE_UI.cardLg} p-5 space-y-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                    <div>
                      <h2 className="text-sm font-bold text-[var(--console-text)]">
                        Branch Thermal Receipt Style
                      </h2>
                      <p className="text-xs text-[var(--console-muted)] mt-0.5">
                        Preview templates and assign one to each branch counter printer.
                      </p>
                    </div>
                    <select
                      value={activeReceiptBranch?.id || ''}
                      onChange={(e) => {
                        const br = data.branches.find((b) => b.id === e.target.value);
                        setReceiptBranchId(e.target.value);
                        if (br) {
                          setPreviewTemplateId(
                            br.receiptTemplateId ||
                              data.receiptSettings?.defaultTemplateId ||
                              'classic_thermal'
                          );
                        }
                      }}
                      className={`h-9 px-3 text-xs font-semibold ${CONSOLE_UI.input}`}
                    >
                      {data.branches.map((br) => (
                        <option key={br.id} value={br.id}>
                          {br.name} ({br.city})
                        </option>
                      ))}
                    </select>
                  </div>

                  {!canSelectReceiptTpl && (
                    <div className={`p-3 rounded-[14px] text-xs flex items-center gap-2 ${CONSOLE_UI.badgeWarning}`}>
                      <Lock className="w-4 h-4 text-[var(--console-warning-text)] shrink-0" />
                      Receipt template assignment is locked by Super Admin.
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-3">
                    {RECEIPT_TEMPLATES.map((tpl) => {
                      const isBranchActive = activeReceiptBranch?.receiptTemplateId === tpl.id;
                      const isPreviewing = previewTemplateId === tpl.id;
                      return (
                        <div
                          key={tpl.id}
                          onClick={() => setPreviewTemplateId(tpl.id)}
                          className={`p-4 rounded-[16px] border cursor-pointer transition-all ${
                            isPreviewing
                              ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)] ring-1 ring-[var(--console-accent-border)]'
                              : 'border-[var(--console-glass-border)] hover:border-[var(--console-accent-border)] bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[var(--console-text)]">{tpl.name}</span>
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeNeutral}`}>
                              {tpl.badge}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--console-muted)] mt-1.5 leading-relaxed">
                            {tpl.description}
                          </p>
                          <div className="mt-3 flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[var(--console-muted)]">
                              {isBranchActive ? 'Active on branch' : 'Click to preview'}
                            </span>
                            <button
                              type="button"
                              disabled={!canSelectReceiptTpl || !activeReceiptBranch}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (activeReceiptBranch) {
                                  handleAssignBranchReceiptTemplate(activeReceiptBranch.id, tpl.id);
                                }
                              }}
                              className={`px-3 py-1 text-[11px] font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                            >
                              {isBranchActive ? 'Assigned' : 'Assign to Branch'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Read-Only Platform Receipt Content controlled by Super Admin */}
                <div className={`${CONSOLE_UI.cardLg} p-5 space-y-3`}>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--console-accent)]">
                    <Lock className="w-3.5 h-3.5" />
                    Platform-Controlled Receipt Content (Read-Only)
                  </div>
                  <p className="text-xs text-[var(--console-muted)]">
                    Receipt header text, footer text, and platform logo are managed centrally by
                    Super Admin and appear automatically on every printed customer receipt.
                  </p>
                  <div className="grid sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-[var(--console-glass-border)]">
                    <div>
                      <span className="text-[var(--console-muted)] block">Header Text</span>
                      <span className="text-[var(--console-text)] font-medium">
                        {data.receiptSettings?.headerText || 'None set'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--console-muted)] block">Footer Text</span>
                      <span className="text-[var(--console-text)] font-medium">
                        {data.receiptSettings?.footerText || 'Default thank-you message'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--console-muted)]">
                  Live 80mm Receipt Preview ({RECEIPT_TEMPLATES.find((t) => t.id === previewTemplateId)?.name})
                </div>
                <ReceiptTemplatePreview
                  templateId={previewTemplateId}
                  receiptSettings={data.receiptSettings}
                  restaurantName={data.restaurant.name}
                  branch={activeReceiptBranch}
                />
              </div>
            </motion.div>
          )}

          {/* TAB 4: BILLING & INVOICES (Commission appears strictly on Invoices ONLY) */}
          {effectiveTab === 'billing' && (
            <motion.div
              key="boss-billing"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className={`${CONSOLE_UI.cardLg} overflow-hidden`}
            >
              <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Monthly Platform Invoices</h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    30-day cycle invoices generated from your restaurant activation date. Open any
                    invoice to inspect its itemized fee &amp; platform commission breakdown.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('payments')}
                  className={`px-3.5 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                >
                  Submit Payment Proof →
                </button>
              </div>

              {data.invoices.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--console-muted)]">
                  No published invoices yet. Monthly invoices generated by platform administration
                  appear here once marked visible.
                </div>
              ) : (
                <>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                          <th className="py-3 px-4 font-semibold">Invoice #</th>
                          <th className="py-3 px-4 font-semibold">Period</th>
                          <th className="py-3 px-4 font-semibold">Due Date</th>
                          <th className="py-3 px-4 font-semibold">Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Fixed Fees</th>
                          <th className="py-3 px-4 font-semibold text-right">Commission</th>
                          <th className="py-3 px-4 font-semibold text-right">Grand Total</th>
                          <th className="py-3 px-4 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--console-divider)]">
                        {data.invoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-3 px-4 font-mono font-bold text-[var(--console-text)]">
                              {inv.invoiceNumber}
                            </td>
                            <td className="py-3 px-4 text-[var(--console-text)]/85">{inv.periodLabel}</td>
                            <td className="py-3 px-4 font-mono">{inv.dueDate}</td>
                            <td className="py-3 px-4 font-semibold uppercase">
                              <span
                                className={
                                  inv.status === 'paid'
                                    ? 'text-[var(--console-success-text)]'
                                    : inv.status === 'overdue'
                                      ? 'text-[var(--console-danger-text)]'
                                      : 'text-[var(--console-warning-text)]'
                                }
                              >
                                {inv.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {formatPKRCode(inv.totalFixedFee)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {formatPKRCode(inv.totalCommission)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[var(--console-text)]">
                              {formatPKRCode(inv.grandTotal)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedInvoice(inv)}
                                className={`px-3 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                              >
                                View / PDF
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="md:hidden divide-y divide-[var(--console-divider)]">
                    {data.invoices.map((inv) => (
                      <div key={inv.id} className="p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-sm text-[var(--console-text)]">
                            {inv.invoiceNumber}
                          </span>
                          <span
                            className={`font-semibold uppercase ${
                              inv.status === 'paid'
                                ? 'text-[var(--console-success-text)]'
                                : inv.status === 'overdue'
                                  ? 'text-[var(--console-danger-text)]'
                                  : 'text-[var(--console-warning-text)]'
                            }`}
                          >
                            {inv.status}
                          </span>
                        </div>
                        <div className="text-[var(--console-muted)]">{inv.periodLabel} · Due {inv.dueDate}</div>
                        <div className="flex items-center justify-between pt-1">
                          <span className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                            {formatPKRCode(inv.grandTotal)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedInvoice(inv)}
                            className={`px-3 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                          >
                            View / PDF
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </motion.div>
          )}

          {/* TAB 5: PAYMENTS */}
          {effectiveTab === 'payments' && (
            <motion.div
              key="boss-payments"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
            >
              <RestaurantPaymentsSection restaurantName={data.restaurant.name} />
            </motion.div>
          )}

          {/* TAB 6: MASTER MENU */}
          {effectiveTab === 'menu' && (
            <motion.div
              key="boss-menu"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              <div className="grid lg:grid-cols-2 gap-6">
                <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
                  <form onSubmit={handleCreateCategory} className="space-y-3">
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Categories</h2>
                    <input
                      type="text"
                      required
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="Category name (e.g. Desserts)"
                      className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                    <input
                      type="text"
                      value={newCatDesc}
                      onChange={(e) => setNewCatDesc(e.target.value)}
                      placeholder="Short description shown on banner"
                      className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      Create Category
                    </button>
                  </form>

                  <div className="pt-3 border-t border-[var(--console-glass-border)] space-y-1.5">
                    {data.categories.map((cat) => (
                      <div
                        key={cat.id}
                        className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-[10px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)]"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-[var(--console-text)]">{cat.name}</span>
                          {cat.description && (
                            <span className="text-[var(--console-muted)] ml-1.5 truncate">— {cat.description}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat)}
                          className="text-[var(--console-danger-text)] hover:opacity-80 p-1 shrink-0"
                          title={`Delete ${cat.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
                  <form onSubmit={handleCreateAddonGroup} className="space-y-3">
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Reusable Add-on Groups</h2>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={agName}
                        onChange={(e) => setAgName(e.target.value)}
                        placeholder="Group name (e.g. Dips)"
                        className={`col-span-2 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                      <input
                        type="number"
                        min={1}
                        value={agMax}
                        onChange={(e) => setAgMax(e.target.value)}
                        placeholder="Max picks"
                        className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                      />
                    </div>
                    <input
                      type="text"
                      required
                      value={agOptionsText}
                      onChange={(e) => setAgOptionsText(e.target.value)}
                      placeholder="Comma-separated Name:Price"
                      className={`w-full h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      Save Add-on Group
                    </button>
                  </form>

                  <div className="pt-3 border-t border-[var(--console-glass-border)] space-y-1.5">
                    {data.addonGroups.map((ag) => (
                      <div
                        key={ag.id}
                        className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-[10px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)]"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-[var(--console-text)]">{ag.name}</span>
                          <span className="text-[var(--console-muted)] ml-1.5">
                            ({ag.items.map((x) => `${x.name} ${x.price}`).join(', ')})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteAddonGroup(ag)}
                          className="text-[var(--console-danger-text)] hover:opacity-80 p-1 shrink-0"
                          title={`Delete ${ag.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleCreateItem}
                className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Add Master Menu Item</h2>
                  <span className="text-xs text-[var(--console-muted)]">
                    Variations use full prices (no +/- pricing)
                  </span>
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    placeholder="Item name"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <select
                    required
                    value={
                      data.categories.some((c) => c.id === newItemCatId)
                        ? newItemCatId
                        : data.categories[0]?.id || ''
                    }
                    onChange={(e) => setNewItemCatId(e.target.value)}
                    disabled={data.categories.length === 0}
                    className={`h-9 px-3 text-xs disabled:bg-[var(--console-sub-surface)] disabled:text-[var(--console-muted)] ${CONSOLE_UI.input}`}
                  >
                    {data.categories.length === 0 ? (
                      <option value="">Create a category first</option>
                    ) : (
                      data.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))
                    )}
                  </select>
                  <input
                    type="number"
                    required
                    min={0}
                    value={newItemPrice}
                    onChange={(e) => setNewItemPrice(e.target.value)}
                    placeholder="Base price (PKR)"
                    className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
                <input
                  type="text"
                  value={newItemDesc}
                  onChange={(e) => setNewItemDesc(e.target.value)}
                  placeholder="Description shown on customer menu"
                  className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                />

                <MenuImageControl
                  imageUrl={newItemImageUrl}
                  label="Dish Image (Displayed on Storefront)"
                  busy={newItemImageBusy}
                  onUploadFile={(p) => handleUploadMenuImage(p, 'new')}
                  onRemove={() => setNewItemImageUrl(undefined)}
                />

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--console-text)]/85">
                      Variations (Optional — e.g. Small 800, Medium 1000, Large 1200)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setNewItemVariations((prev) => [...prev, { name: '', price: '' }])
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--console-accent)] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Variation
                    </button>
                  </div>
                  {newItemVariations.map((v, idx) => (
                    <div key={idx} className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={v.name}
                        onChange={(e) =>
                          setNewItemVariations((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                          )
                        }
                        placeholder="Variation name (e.g. Large)"
                        className={`flex-1 h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                      />
                      <input
                        type="number"
                        value={v.price}
                        onChange={(e) =>
                          setNewItemVariations((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, price: e.target.value } : row))
                          )
                        }
                        placeholder="Full Price PKR"
                        className={`sm:w-36 h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                      />
                    </div>
                  ))}
                </div>

                {data.addonGroups.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs font-semibold text-[var(--console-text)]/85">Add-on Groups:</span>
                    {data.addonGroups.map((g) => (
                      <label key={g.id} className="inline-flex items-center gap-1.5 text-xs text-[var(--console-text)]/85">
                        <input
                          type="checkbox"
                          checked={newItemAddonIds.includes(g.id)}
                          onChange={() =>
                            setNewItemAddonIds((prev) =>
                              prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                            )
                          }
                        />
                        <span>{g.name}</span>
                      </label>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--console-text)]/85">
                    <input
                      type="checkbox"
                      checked={newItemPopular}
                      onChange={(e) => setNewItemPopular(e.target.checked)}
                    />
                    Feature in Popular Items grid
                  </label>
                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    Add Item to Master Menu
                  </button>
                </div>
              </form>

              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                  Master Menu ({data.menuItems.length} items)
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                        <th className="py-2.5 px-4 font-semibold">Item</th>
                        <th className="py-2.5 px-4 font-semibold">Category</th>
                        <th className="py-2.5 px-4 font-semibold">Variations</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Base Price</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--console-divider)]">
                      {data.menuItems.map((item) => {
                        const cat = data.categories.find((c) => c.id === item.categoryId);
                        return (
                          <tr key={item.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2.5">
                                {item.imageUrl ? (
                                  <img
                                    src={item.imageUrl}
                                    alt={item.name}
                                    className="w-10 h-10 rounded-md object-cover border border-[var(--console-glass-border)] shrink-0"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-md border border-dashed border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] flex items-center justify-center text-[var(--console-muted)] shrink-0">
                                    <FileImage className="w-4 h-4" />
                                  </div>
                                )}
                                <div>
                                  <div className="font-semibold text-[var(--console-text)]">{item.name}</div>
                                  {item.popular && (
                                    <div className="text-[11px] text-[var(--console-accent)] font-medium">Popular</div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-[var(--console-muted)]">{cat?.name}</td>
                            <td className="py-2.5 px-4 text-[var(--console-muted)]">
                              {item.variations.length > 0
                                ? item.variations.map((v) => `${v.name} (${formatPKR(v.price)})`).join(' · ')
                                : 'Single price'}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                              {formatPKR(item.basePrice)}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditItem(item)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold ${CONSOLE_UI.btnSecondary}`}
                                >
                                  <Pencil className="w-3 h-3" /> Edit / Photo
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteItem(item)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                                >
                                  <Trash2 className="w-3 h-3" /> Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-[var(--console-divider)]">
                  {data.menuItems.map((item) => {
                    const cat = data.categories.find((c) => c.id === item.categoryId);
                    return (
                      <div key={item.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                        <div className="flex items-start gap-3 min-w-0">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              className="w-12 h-12 rounded-md object-cover border border-[var(--console-glass-border)] shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-md border border-dashed border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] flex items-center justify-center text-[var(--console-muted)] shrink-0">
                              <FileImage className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-[var(--console-text)]">{item.name}</div>
                            <div className="text-[var(--console-muted)]">
                              {cat?.name} · {formatPKR(item.basePrice)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditItem(item)}
                            className={`p-2 ${CONSOLE_UI.btnSecondary}`}
                            aria-label={`Edit ${item.name}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item)}
                            className={`p-2 ${CONSOLE_UI.btnDangerSoft}`}
                            aria-label={`Delete ${item.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 6B: DEDICATED POS MANAGEMENT (Strictly Isolated from Customer Website Menu) */}
          {effectiveTab === 'pos_menu' && (
            <motion.div
              key="boss-pos-menu"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3`}>
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                    <Store className="w-4 h-4 text-[var(--console-accent)]" />
                    Dedicated POS Menu Catalog
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Changes made here affect only the branch POS terminal and never appear on or modify the customer website menu.
                  </p>
                </div>
                {data.restaurant.permissions?.posModuleEnabled === false && (
                  <span className="text-xs font-semibold text-[var(--console-warning-text)]">
                    POS Module currently disabled by Super Admin
                  </span>
                )}
              </div>

              <div className="grid lg:grid-cols-12 gap-6 items-start">
                {/* POS Categories */}
                <div className={`lg:col-span-5 ${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
                  <form onSubmit={handleCreatePosCategory} className="space-y-3">
                    <h3 className="text-sm font-bold text-[var(--console-text)]">POS Categories</h3>
                    <input
                      type="text"
                      required
                      value={posCatName}
                      onChange={(e) => setPosCatName(e.target.value)}
                      placeholder="POS Category (e.g. Counter Specials)"
                      className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                    <input
                      type="text"
                      value={posCatDesc}
                      onChange={(e) => setPosCatDesc(e.target.value)}
                      placeholder="Short note (optional)"
                      className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      Create POS Category
                    </button>
                  </form>

                  <div className="pt-3 border-t border-[var(--console-glass-border)] space-y-2">
                    {(data.posCategories || []).length === 0 ? (
                      <div className="text-xs text-[var(--console-muted)] py-3">No POS categories added yet.</div>
                    ) : (
                      (data.posCategories || []).map((cat) => (
                        <div
                          key={cat.id}
                          className="flex items-center justify-between gap-2 text-xs py-2 px-3 rounded-[12px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)]"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--console-text)] truncate">{cat.name}</div>
                            {cat.description && (
                              <div className="text-[11px] text-[var(--console-muted)] truncate">{cat.description}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTogglePosCategory(cat)}
                              className={`px-2 py-1 rounded-[10px] text-[11px] font-semibold ${
                                cat.active ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                              }`}
                            >
                              {cat.active ? 'Active' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePosCategory(cat)}
                              className="p-1 text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)] rounded"
                              title={`Delete ${cat.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Add POS Item */}
                <form
                  onSubmit={handleCreatePosItem}
                  className={`lg:col-span-7 ${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[var(--console-text)]">Add POS Menu Item</h3>
                    <span className="text-xs text-[var(--console-muted)]">
                      Full variation prices supported for fast counter taps
                    </span>
                  </div>
                  <div className="grid sm:grid-cols-3 gap-3 text-xs">
                    <input
                      type="text"
                      required
                      value={posItemName}
                      onChange={(e) => setPosItemName(e.target.value)}
                      placeholder="POS Item Name"
                      className={`h-9 px-3 ${CONSOLE_UI.input}`}
                    />
                    <select
                      required
                      value={
                        (data.posCategories || []).some((c) => c.id === posItemCatId)
                          ? posItemCatId
                          : data.posCategories?.[0]?.id || ''
                      }
                      onChange={(e) => setPosItemCatId(e.target.value)}
                      disabled={(data.posCategories || []).length === 0}
                      className={`h-9 px-3 ${CONSOLE_UI.input}`}
                    >
                      {(data.posCategories || []).length === 0 ? (
                        <option value="">Create POS category first</option>
                      ) : (
                        (data.posCategories || []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))
                      )}
                    </select>
                    <input
                      type="number"
                      required
                      min={0}
                      value={posItemPrice}
                      onChange={(e) => setPosItemPrice(e.target.value)}
                      placeholder="Base Price (PKR)"
                      className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                    />
                  </div>
                  <input
                    type="text"
                    value={posItemDesc}
                    onChange={(e) => setPosItemDesc(e.target.value)}
                    placeholder="Cashier note / short description (optional)"
                    className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--console-text)]/85">
                        Size / Option Variations (Optional)
                      </span>
                      <button
                        type="button"
                        onClick={() => setPosItemVariations((prev) => [...prev, { name: '', price: '' }])}
                        className="inline-flex items-center gap-1 font-semibold text-[var(--console-accent)] hover:underline"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Variation
                      </button>
                    </div>
                    {posItemVariations.map((v, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-xs">
                        <input
                          type="text"
                          value={v.name}
                          onChange={(e) =>
                            setPosItemVariations((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                            )
                          }
                          placeholder="e.g. Half / Full / Large"
                          className={`flex-1 h-9 px-3 ${CONSOLE_UI.input}`}
                        />
                        <input
                          type="number"
                          min={0}
                          value={v.price}
                          onChange={(e) =>
                            setPosItemVariations((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, price: e.target.value } : row))
                            )
                          }
                          placeholder="Full Price PKR"
                          className={`w-32 h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setPosItemVariations((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-2 text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)] rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="submit"
                    className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    Add Item to POS Menu
                  </button>
                </form>
              </div>

              {/* POS Items Catalog Table */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--console-glass-border)] flex items-center justify-between">
                  <div className="text-sm font-bold text-[var(--console-text)]">
                    POS Menu Items ({(data.posMenuItems || []).length})
                  </div>
                </div>
                {(data.posMenuItems || []).length === 0 ? (
                  <p className="p-6 text-xs text-[var(--console-muted)]">No POS items added yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                          <th className="py-2.5 px-4 font-semibold">POS Item</th>
                          <th className="py-2.5 px-4 font-semibold">Category</th>
                          <th className="py-2.5 px-4 font-semibold">Variations</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Base Price</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--console-divider)]">
                        {(data.posMenuItems || []).map((item) => {
                          const cat = (data.posCategories || []).find((c) => c.id === item.categoryId);
                          return (
                            <tr key={item.id} className="hover:bg-[var(--console-sub-surface)]">
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-[var(--console-text)]">{item.name}</div>
                                {item.description && (
                                  <div className="text-[11px] text-[var(--console-muted)]">{item.description}</div>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-[var(--console-muted)]">{cat?.name || '—'}</td>
                              <td className="py-2.5 px-4 text-[var(--console-muted)]">
                                {item.variations.length > 0
                                  ? item.variations.map((v) => `${v.name} (${formatPKR(v.price)})`).join(' · ')
                                  : 'Single price'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[var(--console-text)]">
                                {formatPKR(item.basePrice)}
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleTogglePosItemActive(item)}
                                    className={`px-2 py-1 rounded-[10px] text-[11px] font-semibold ${
                                      item.active ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                                    }`}
                                  >
                                    {item.active ? 'Active' : 'Paused'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditPosItem(item)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold ${CONSOLE_UI.btnSecondary}`}
                                  >
                                    <Pencil className="w-3 h-3" /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePosItem(item)}
                                    className={`inline-flex items-center gap-1 px-2 py-1 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Edit POS Item Modal */}
              <AnimatePresence>
                {editingPosItem && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className={CONSOLE_UI.modalOverlay}
                  >
                    <motion.form
                      initial={{ opacity: 0, scale: 0.96, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.96, y: 8 }}
                      onSubmit={handleSaveEditPosItem}
                      className={`${CONSOLE_UI.modalCard} max-w-lg w-full p-5 space-y-4 text-xs`}
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-[var(--console-glass-border)]">
                        <h3 className="text-sm font-bold text-[var(--console-text)]">Edit POS Item</h3>
                        <button
                          type="button"
                          onClick={() => setEditingPosItem(null)}
                          className="text-[var(--console-muted)] hover:text-[var(--console-text)]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="grid sm:grid-cols-2 gap-3">
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Item Name</span>
                          <input
                            type="text"
                            required
                            value={editPosName}
                            onChange={(e) => setEditPosName(e.target.value)}
                            className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                          />
                        </label>
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">POS Category</span>
                          <select
                            required
                            value={editPosCatId}
                            onChange={(e) => setEditPosCatId(e.target.value)}
                            className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                          >
                            {(data.posCategories || []).map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="grid sm:grid-cols-2 gap-3">
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Base Price (PKR)</span>
                          <input
                            type="number"
                            required
                            min={0}
                            value={editPosPrice}
                            onChange={(e) => setEditPosPrice(e.target.value)}
                            className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                          />
                        </label>
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Note</span>
                          <input
                            type="text"
                            value={editPosDesc}
                            onChange={(e) => setEditPosDesc(e.target.value)}
                            className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                          />
                        </label>
                      </div>
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[var(--console-text)]">Variations</span>
                          <button
                            type="button"
                            onClick={() =>
                              setEditPosVariations((prev) => [...prev, { name: '', price: '' }])
                            }
                            className="text-[var(--console-accent)] font-semibold hover:underline"
                          >
                            + Add Variation
                          </button>
                        </div>
                        {editPosVariations.map((v, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <input
                              type="text"
                              value={v.name}
                              onChange={(e) =>
                                setEditPosVariations((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                                )
                              }
                              placeholder="Name"
                              className={`flex-1 h-8 px-2.5 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="number"
                              min={0}
                              value={v.price}
                              onChange={(e) =>
                                setEditPosVariations((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, price: e.target.value } : row))
                                )
                              }
                              placeholder="Price"
                              className={`w-28 h-8 px-2.5 font-mono ${CONSOLE_UI.input}`}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setEditPosVariations((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1.5 text-[var(--console-danger-text)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setEditingPosItem(null)}
                          className={`px-4 py-2 font-semibold ${CONSOLE_UI.btnSecondary}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={editPosSaving}
                          className={`px-4 py-2 font-semibold ${CONSOLE_UI.btnPrimary}`}
                        >
                          {editPosSaving ? 'Saving...' : 'Save Changes'}
                        </button>
                      </div>
                    </motion.form>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {/* TAB 7: DISCOUNTS, BRANCH TAX RATES & AREA-WISE DELIVERY FEES */}
          {effectiveTab === 'discounts' && (
            <motion.div
              key="boss-discounts"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {!canEditTaxAndDelivery && (
                <div className={`rounded-[20px] p-4 flex items-start gap-3 text-xs ${CONSOLE_UI.badgeWarning}`}>
                  <Lock className="w-5 h-5 text-[var(--console-warning-text)] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-sm">Tax &amp; Delivery Settings Locked</div>
                    <p className="mt-0.5 text-[var(--console-warning-text)]">
                      Super Admin has temporarily locked tax and delivery fee modifications for this
                      restaurant.
                    </p>
                  </div>
                </div>
              )}

              {/* Branch Tax Rates (COD vs Online) + Area-Wise Delivery Charges */}
              <div className="space-y-4">
                {data.branches.map((br) => {
                  const brDraft = taxDrafts[br.id] || {
                    taxName: br.taxName || 'GST',
                    codTaxRate: String(br.codTaxRate ?? br.taxRate),
                    onlineTaxRate: String(br.onlineTaxRate ?? br.taxRate),
                    deliveryCharge: String(br.deliveryCharge),
                  };
                  const brAreas = data.deliveryLocations.filter((l) => l.branchId === br.id);
                  const newDraft = newAreaDrafts[br.id] || {
                    areaName: '',
                    deliveryCharge: String(br.deliveryCharge),
                  };
                  return (
                    <div
                      key={br.id}
                      className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--console-glass-border)]">
                        <div>
                          <h2 className="text-sm font-bold text-[var(--console-text)]">
                            {br.name} ({br.city}) — Tax Profile &amp; Delivery Areas
                          </h2>
                          <p className="text-xs text-[var(--console-muted)] mt-0.5">{br.address}</p>
                        </div>
                        <button
                          type="button"
                          disabled={!canEditTaxAndDelivery}
                          onClick={() => handleSaveBranchTax(br.id)}
                          className={`px-4 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                        >
                          Save Tax &amp; Base Delivery
                        </button>
                      </div>

                      <div className="grid sm:grid-cols-4 gap-3 text-xs">
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Tax Label (e.g. GST)</span>
                          <input
                            type="text"
                            disabled={!canEditTaxAndDelivery}
                            value={brDraft.taxName}
                            onChange={(e) =>
                              setTaxDrafts((prev) => ({
                                ...prev,
                                [br.id]: { ...brDraft, taxName: e.target.value },
                              }))
                            }
                            className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                          />
                        </label>
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Cash / Pickup Tax %</span>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={50}
                            disabled={!canEditTaxAndDelivery}
                            value={brDraft.codTaxRate}
                            onChange={(e) =>
                              setTaxDrafts((prev) => ({
                                ...prev,
                                [br.id]: { ...brDraft, codTaxRate: e.target.value },
                              }))
                            }
                            className={`w-full h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                          />
                        </label>
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Online Payment Tax %</span>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={50}
                            disabled={!canEditTaxAndDelivery}
                            value={brDraft.onlineTaxRate}
                            onChange={(e) =>
                              setTaxDrafts((prev) => ({
                                ...prev,
                                [br.id]: { ...brDraft, onlineTaxRate: e.target.value },
                              }))
                            }
                            className={`w-full h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                          />
                        </label>
                        <label>
                          <span className="block text-[var(--console-muted)] mb-1">Default Delivery (PKR)</span>
                          <input
                            type="number"
                            min={0}
                            disabled={!canEditTaxAndDelivery}
                            value={brDraft.deliveryCharge}
                            onChange={(e) =>
                              setTaxDrafts((prev) => ({
                                ...prev,
                                [br.id]: { ...brDraft, deliveryCharge: e.target.value },
                              }))
                            }
                            className={`w-full h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                          />
                        </label>
                      </div>

                      {/* Area-Wise Delivery Charges */}
                      <div className="pt-3 border-t border-[var(--console-glass-border)] space-y-3">
                        <div className="text-xs font-bold text-[var(--console-text)] flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                          Area-Wise Delivery Charges ({brAreas.length} zones)
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2.5">
                          {brAreas.map((loc) => {
                            const ad = areaFeeDrafts[loc.id] || {
                              areaName: loc.areaName,
                              deliveryCharge: String(loc.deliveryCharge ?? br.deliveryCharge),
                            };
                            return (
                              <div
                                key={loc.id}
                                className={`flex items-center gap-2 p-2.5 ${CONSOLE_UI.subSurface} text-xs`}
                              >
                                <input
                                  type="text"
                                  disabled={!canEditTaxAndDelivery}
                                  value={ad.areaName}
                                  onChange={(e) =>
                                    setAreaFeeDrafts((prev) => ({
                                      ...prev,
                                      [loc.id]: { ...ad, areaName: e.target.value },
                                    }))
                                  }
                                  className={`flex-1 min-w-0 h-8 px-2 ${CONSOLE_UI.input}`}
                                />
                                <input
                                  type="number"
                                  min={0}
                                  disabled={!canEditTaxAndDelivery}
                                  value={ad.deliveryCharge}
                                  onChange={(e) =>
                                    setAreaFeeDrafts((prev) => ({
                                      ...prev,
                                      [loc.id]: { ...ad, deliveryCharge: e.target.value },
                                    }))
                                  }
                                  className={`w-20 h-8 px-2 font-mono ${CONSOLE_UI.input}`}
                                  title="Delivery fee PKR"
                                />
                                <button
                                  type="button"
                                  disabled={!canEditTaxAndDelivery}
                                  onClick={() => handleSaveAreaFee(loc.id)}
                                  className={`px-2.5 h-8 font-semibold disabled:opacity-40 ${CONSOLE_UI.btnSecondary}`}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  disabled={!canEditTaxAndDelivery}
                                  onClick={() => handleDeleteArea(loc)}
                                  className="p-1.5 text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)] rounded-[10px] disabled:opacity-40"
                                  title="Remove area"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        {canEditTaxAndDelivery && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={newDraft.areaName}
                              onChange={(e) =>
                                setNewAreaDrafts((prev) => ({
                                  ...prev,
                                  [br.id]: { ...newDraft, areaName: e.target.value },
                                }))
                              }
                              placeholder={`New area in ${br.city} (e.g. DHA Phase 7)`}
                              className={`flex-1 min-w-[180px] h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="number"
                              min={0}
                              value={newDraft.deliveryCharge}
                              onChange={(e) =>
                                setNewAreaDrafts((prev) => ({
                                  ...prev,
                                  [br.id]: { ...newDraft, deliveryCharge: e.target.value },
                                }))
                              }
                              placeholder="Fee PKR"
                              className={`w-28 h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                            />
                            <button
                              type="button"
                              onClick={() => handleAddBranchArea(br)}
                              className={`inline-flex items-center gap-1 px-3.5 h-9 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Delivery Zone
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Discount Creation */}
              <form
                onSubmit={handleCreateDiscount}
                className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}
              >
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Create Weekday Discount or Coupon Code
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Leave Coupon Code blank for an automatic discount applied directly in customer
                    checkout.
                  </p>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={discName}
                    onChange={(e) => setDiscName(e.target.value)}
                    placeholder="Offer Name (e.g. Monday 50% Off)"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    value={discCode}
                    onChange={(e) => setDiscCode(e.target.value.toUpperCase())}
                    placeholder="Coupon Code (optional)"
                    className={`h-9 px-3 text-xs font-mono uppercase ${CONSOLE_UI.input}`}
                  />
                  <select
                    value={discType}
                    onChange={(e) =>
                      setDiscType(e.target.value as 'percentage' | 'fixed' | 'free_delivery')
                    }
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed Amount (PKR)</option>
                    <option value="free_delivery">Free Delivery</option>
                  </select>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="number"
                    value={discValue}
                    onChange={(e) => setDiscValue(e.target.value)}
                    placeholder="Value (% or PKR)"
                    className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="number"
                    value={discMax}
                    onChange={(e) => setDiscMax(e.target.value)}
                    placeholder="Max discount cap (PKR)"
                    className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="number"
                    value={discMin}
                    onChange={(e) => setDiscMin(e.target.value)}
                    placeholder="Min order amount (PKR)"
                    className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                  <select
                    value={discApplyScope}
                    onChange={(e) => setDiscApplyScope(e.target.value as DiscountApplyScope)}
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  >
                    <option value="both">Applies to: POS &amp; Website</option>
                    <option value="website">Applies to: Website Only</option>
                    <option value="pos">Applies to: POS Only</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-[var(--console-text)]/85 mr-1">Weekdays (empty = all):</span>
                  {WEEKDAY_LABELS.map((day, idx) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() =>
                        setDiscWeekdays((prev) =>
                          prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx]
                        )
                      }
                      className={`px-2.5 py-1 rounded-[10px] border text-xs font-medium transition-colors ${
                        discWeekdays.includes(idx)
                          ? 'bg-[var(--console-accent)] text-white border-[var(--console-accent)]'
                          : 'bg-[var(--console-sub-surface)] text-[var(--console-text)]/85 border-[var(--console-glass-border)] hover:bg-[#F5F2EE]'
                      }`}
                    >
                      {day}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold text-[var(--console-text)]/85">Branches (empty = all):</span>
                  {data.branches.map((br) => (
                    <label key={br.id} className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={discBranches.includes(br.id)}
                        onChange={() =>
                          setDiscBranches((prev) =>
                            prev.includes(br.id) ? prev.filter((id) => id !== br.id) : [...prev, br.id]
                          )
                        }
                      />
                      <span>{br.name}</span>
                    </label>
                  ))}
                </div>

                <button
                  type="submit"
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                >
                  Save Discount Rule
                </button>
              </form>

              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                  Configured Discounts ({data.discounts.length})
                </div>
                <div className="divide-y divide-[var(--console-divider)]">
                  {data.discounts.map((d) => (
                    <div
                      key={d.id}
                      className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[var(--console-text)]">
                          {d.name}{' '}
                          <span className="font-mono text-[var(--console-muted)]">
                            {d.couponCode ? `· Code: ${d.couponCode}` : '· Automatic'}
                          </span>
                        </div>
                        <div className="text-[var(--console-muted)] mt-0.5">
                          {d.type === 'percentage'
                            ? `${d.value}% off`
                            : d.type === 'fixed'
                              ? `${formatPKR(d.value)} off`
                              : 'Free Delivery'}
                          {' · '}Min order {formatPKR(d.minOrderAmount)}
                          {' · '}
                          {d.weekdays.length > 0
                            ? d.weekdays.map((w) => WEEKDAY_LABELS[w]).join(', ')
                            : 'Every day'}
                          {' · '}Used {d.usageCount} times
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          value={d.applyScope || 'both'}
                          onChange={(e) =>
                            handleUpdateDiscountScope(d.id, e.target.value as DiscountApplyScope)
                          }
                          className={`h-8 px-2 text-[11px] font-semibold ${CONSOLE_UI.input}`}
                        >
                          <option value="both">POS &amp; Web</option>
                          <option value="website">Website Only</option>
                          <option value="pos">POS Only</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleToggleDiscount(d.id, !d.active)}
                          className={`px-3 py-1.5 rounded-[10px] text-xs font-semibold ${
                            d.active ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                          }`}
                        >
                          {d.active ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDiscount(d)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 8: CUSTOMERS */}
          {effectiveTab === 'customers' && (
            <motion.div
              key="boss-customers"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className={`${CONSOLE_UI.cardLg} overflow-hidden`}
            >
              <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                <h2 className="text-sm font-bold text-[var(--console-text)]">Restaurant Customers</h2>
                <p className="text-xs text-[var(--console-muted)] mt-0.5">
                  Customer directory derived from orders. Removing a customer redacts personal
                  contact details while preserving historical financial totals.
                </p>
              </div>
              {customersLoading ? (
                <div className="p-6 text-xs text-[var(--console-muted)]">Loading customers...</div>
              ) : customers.length === 0 ? (
                <div className="p-6 text-xs text-[var(--console-muted)]">No active customer records found.</div>
              ) : (
                <div className="divide-y divide-[var(--console-divider)]">
                  {customers.map((c) => {
                    const displayName = c.fullName || c.name || 'Customer';
                    return (
                      <div
                        key={c.mobile}
                        className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[var(--console-text)]">
                            {displayName}
                            {c.email ? (
                              <span className="font-normal text-[var(--console-muted)] ml-2">{c.email}</span>
                            ) : null}
                          </div>
                          <div className="text-[var(--console-muted)] font-mono mt-0.5">
                            {c.mobile} · {c.ordersCount} orders ·{' '}
                            <span className="tabular-nums font-semibold text-[var(--console-text)]">
                              {formatPKR(c.totalSpent)}
                            </span>
                            {' · Last order '}
                            {formatDateTime(c.lastOrderAt)}
                          </div>
                        </div>
                        {isFullAccess && !c.redacted && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomerPII(c)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove PII
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 9: BRANCH MANAGERS */}
          {effectiveTab === 'managers' && (
            <motion.div
              key="boss-managers"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              {resetResult && (
                <div className={`p-4 rounded-[18px] text-xs flex flex-wrap items-center justify-between gap-3 ${CONSOLE_UI.badgeWarning}`}>
                  <div>
                    <div className="font-bold">
                      One-time password issued for {resetResult.name} ·{' '}
                      <span className="font-mono">
                        {resetResult.userCode ? `ID: ${resetResult.userCode} · ` : ''}
                        {resetResult.username}
                      </span>
                    </div>
                    <div className="mt-1">
                      Shown once only — share securely. They must change it on their next login:{' '}
                      <code className="px-2 py-0.5 bg-white border border-[var(--console-warning-border)] rounded font-mono font-bold text-[var(--console-text)]">
                        {resetResult.password}
                      </code>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(resetResult.password)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              )}

              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Your Branch Managers</h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Reset passwords for managers of your own branches. Resets force a new password
                    at next login.
                  </p>
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                        <th className="py-3 px-4 font-semibold">Manager</th>
                        <th className="py-3 px-4 font-semibold">Branch</th>
                        <th className="py-3 px-4 font-semibold">Username</th>
                        <th className="py-3 px-4 font-semibold">Last Login</th>
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--console-divider)]">
                      {data.managers.map((mgr) => {
                        const br = data.branches.find((b) => b.id === mgr.branchId);
                        return (
                          <tr key={mgr.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[var(--console-text)]">{mgr.name}</div>
                              <div className="font-mono text-[11px] text-[var(--console-muted)]">
                                ID: {mgr.userCode || '—'} · {mgr.email}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-medium">{br?.name || '—'}</td>
                            <td className="py-3 px-4 font-mono">{mgr.username}</td>
                            <td className="py-3 px-4 text-[var(--console-muted)]">
                              {mgr.lastLoginAt ? formatDateTime(mgr.lastLoginAt) : 'Never'}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => handleResetManagerPassword(mgr)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Reset Password
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-[var(--console-divider)]">
                  {data.managers.map((mgr) => {
                    const br = data.branches.find((b) => b.id === mgr.branchId);
                    return (
                      <div key={mgr.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-[var(--console-text)]">{mgr.name}</div>
                          <div className="text-[var(--console-muted)] font-mono truncate">
                            ID: {mgr.userCode || '—'} · {mgr.username} · {br?.name || '—'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleResetManagerPassword(mgr)}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold shrink-0 ${CONSOLE_UI.btnSecondary}`}
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Reset
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 10: MULTI-BOSS ACCOUNTS & BRANCH SCOPING (Full-Access Boss Only) */}
          {effectiveTab === 'boss_accounts' && isFullAccess && (
            <motion.div
              key="boss-accounts"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {bossIssuedCred && (
                <div className={`p-4 rounded-[18px] text-xs flex flex-wrap items-center justify-between gap-3 ${CONSOLE_UI.badgeWarning}`}>
                  <div>
                    <div className="font-bold">
                      Credentials for {bossIssuedCred.name} ·{' '}
                      <span className="font-mono">
                        ID: {bossIssuedCred.userCode || '—'} · {bossIssuedCred.username}
                      </span>
                    </div>
                    <div className="mt-1">
                      One-time password (must be changed at first sign-in):{' '}
                      <code className="px-2 py-0.5 bg-white border border-[var(--console-warning-border)] rounded font-mono font-bold text-[var(--console-text)]">
                        {bossIssuedCred.password}
                      </code>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(bossIssuedCred.password)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              )}

              <form onSubmit={handleCreateBossAccount} className={`${CONSOLE_UI.cardLg} p-5 space-y-4 text-xs`}>
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-[var(--console-accent)]" />
                    Create Boss Account
                  </h2>
                  <p className="text-[var(--console-muted)] mt-0.5">
                    Add co-owners with full access across all branches, or branch-scoped partners restricted to specific branches (without platform billing, appearance branding, or Boss account administration).
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    value={newBossName}
                    onChange={(e) => setNewBossName(e.target.value)}
                    placeholder="Full Name"
                    className={`h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="email"
                    required
                    value={newBossEmail}
                    onChange={(e) => setNewBossEmail(e.target.value)}
                    placeholder="Email address"
                    className={`h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    required
                    value={newBossUsername}
                    onChange={(e) => setNewBossUsername(e.target.value)}
                    placeholder="Login Username"
                    className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="password"
                    value={newBossPassword}
                    onChange={(e) => setNewBossPassword(e.target.value)}
                    placeholder="Initial Password (auto if blank)"
                    className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </div>

                <div className={`p-3.5 ${CONSOLE_UI.subSurface} space-y-3`}>
                  <div className="font-semibold text-[var(--console-text)]">Branch Access Scope</div>
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="newBossAccessMode"
                        checked={newBossAccessMode === 'all'}
                        onChange={() => setNewBossAccessMode('all')}
                      />
                      <span className="font-medium text-[var(--console-text)]">All Branches (Full Boss Access)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="newBossAccessMode"
                        checked={newBossAccessMode === 'selected'}
                        onChange={() => setNewBossAccessMode('selected')}
                      />
                      <span className="font-medium text-[var(--console-text)]">Selected Branches Only (Scoped Access)</span>
                    </label>
                  </div>

                  {newBossAccessMode === 'selected' && (
                    <div className="flex flex-wrap gap-3 pt-1">
                      {data.branches.map((br) => (
                        <label
                          key={br.id}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-white border border-[var(--console-glass-border)] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={newBossBranchIds.includes(br.id)}
                            onChange={() =>
                              setNewBossBranchIds((prev) =>
                                prev.includes(br.id) ? prev.filter((id) => id !== br.id) : [...prev, br.id]
                              )
                            }
                          />
                          <span className="font-medium text-[var(--console-text)]">{br.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={bossBusy}
                  className={`px-4 py-2 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                >
                  {bossBusy ? 'Creating Boss Account...' : 'Create Boss Account'}
                </button>
              </form>

              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Restaurant Boss Accounts ({data.bossAccounts?.length || 0})
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                        <th className="py-3 px-4 font-semibold">Boss User</th>
                        <th className="py-3 px-4 font-semibold">Username</th>
                        <th className="py-3 px-4 font-semibold">Branch Access</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--console-divider)]">
                      {(data.bossAccounts || []).map((b) => {
                        const isProtected = Boolean(b.isPrimaryBoss || b.id === user.id);
                        const branchNames =
                          b.branchAccessMode === 'selected'
                            ? (b.allowedBranchIds || [])
                                .map((bid) => data.branches.find((br) => br.id === bid)?.name || bid)
                                .join(', ')
                            : 'All Branches';
                        return (
                          <tr key={b.id} className="hover:bg-[var(--console-sub-surface)]">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-[var(--console-text)]">{b.name}</span>
                                {b.isPrimaryBoss && (
                                  <span className={`px-2 py-0.5 rounded-[8px] text-[10px] font-bold uppercase ${CONSOLE_UI.badgeAccent}`}>
                                    Primary
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-[var(--console-muted)]">
                                ID: {b.userCode || '—'} · {b.email}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono">{b.username}</td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-block px-2.5 py-0.5 rounded-[8px] text-[11px] font-semibold ${
                                  b.branchAccessMode === 'selected' ? CONSOLE_UI.badgeNeutral : CONSOLE_UI.badgeAccent
                                }`}
                              >
                                {branchNames || 'No branches'}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-[8px] text-[10px] font-bold uppercase ${
                                  b.disabled ? CONSOLE_UI.badgeDanger : CONSOLE_UI.badgeSuccess
                                }`}
                              >
                                {b.disabled ? 'Disabled' : 'Active'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isProtected}
                                  onClick={() => openEditBossModal(b)}
                                  className={`px-2.5 py-1.5 font-semibold disabled:opacity-40 ${CONSOLE_UI.btnSecondary}`}
                                >
                                  Edit Access
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleResetBossPassword(b)}
                                  className={`px-2.5 py-1.5 font-semibold ${CONSOLE_UI.btnSecondary}`}
                                >
                                  Reset Password
                                </button>
                                {!isProtected && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBossAccount(b)}
                                    className={`p-1.5 ${CONSOLE_UI.btnDangerSoft}`}
                                    title={`Remove ${b.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )}
        </main>
      </div>

      {/* Edit Master Menu Item Modal */}
      <AnimatePresence>
        {editingItem && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={CONSOLE_UI.modalOverlay}
            onClick={() => !editSaving && setEditingItem(null)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveEditItem}
              className={`${CONSOLE_UI.modalCard} max-w-lg w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto`}
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--console-glass-border)]">
                <h3 className="text-base font-bold text-[var(--console-text)]">
                  Edit Item — {editingItem.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[var(--console-muted)] font-semibold mb-1">Item Name</label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </div>
                <div>
                  <label className="block text-[var(--console-muted)] font-semibold mb-1">Category</label>
                  <select
                    value={editCatId}
                    onChange={(e) => setEditCatId(e.target.value)}
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  >
                    {data.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-xs items-center">
                <div>
                  <label className="block text-[var(--console-muted)] font-semibold mb-1">Base Price (PKR)</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-[var(--console-text)]/85 sm:mt-5">
                  <input
                    type="checkbox"
                    checked={editPopular}
                    onChange={(e) => setEditPopular(e.target.checked)}
                  />
                  Feature in Popular Items
                </label>
              </div>

              <div className="text-xs">
                <label className="block text-[var(--console-muted)] font-semibold mb-1">Description</label>
                <input
                  type="text"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                />
              </div>

              <MenuImageControl
                imageUrl={editImageRemoved ? undefined : editImageUrl}
                label="Item Image"
                busy={editImageBusy}
                onUploadFile={(p) => handleUploadMenuImage(p, 'edit')}
                onRemove={() => {
                  setEditImageUrl(undefined);
                  setEditImageRemoved(true);
                }}
              />

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--console-glass-border)]">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving || editImageBusy}
                  className={`px-4 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                >
                  {editSaving ? 'Saving...' : 'Save Item Changes'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Edit Boss Account Access Modal */}
      <AnimatePresence>
        {editingBoss && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={CONSOLE_UI.modalOverlay}
            onClick={() => !editBossBusy && setEditingBoss(null)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveEditBoss}
              className={`${CONSOLE_UI.modalCard} max-w-md w-full p-5 space-y-4 text-xs`}
            >
              <div className="flex items-center justify-between pb-2 border-b border-[var(--console-glass-border)]">
                <div>
                  <h3 className="text-sm font-bold text-[var(--console-text)]">
                    Edit Boss Access — {editingBoss.name}
                  </h3>
                  <div className="font-mono text-[11px] text-[var(--console-muted)]">
                    ID: {editingBoss.userCode || '—'} · {editingBoss.username}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingBoss(null)}
                  className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="block">
                <span className="block font-semibold text-[var(--console-muted)] mb-1">Full Name</span>
                <input
                  type="text"
                  required
                  value={editBossName}
                  onChange={(e) => setEditBossName(e.target.value)}
                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                />
              </label>

              <label className="block">
                <span className="block font-semibold text-[var(--console-muted)] mb-1">Email</span>
                <input
                  type="email"
                  required
                  value={editBossEmail}
                  onChange={(e) => setEditBossEmail(e.target.value)}
                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                />
              </label>

              <div className={`p-3.5 ${CONSOLE_UI.subSurface} space-y-2.5`}>
                <div className="font-semibold text-[var(--console-text)]">Branch Access Mode</div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="editBossAccessMode"
                    checked={editBossAccessMode === 'all'}
                    onChange={() => setEditBossAccessMode('all')}
                  />
                  <span>All Branches (Full Access)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="editBossAccessMode"
                    checked={editBossAccessMode === 'selected'}
                    onChange={() => setEditBossAccessMode('selected')}
                  />
                  <span>Selected Branches Only</span>
                </label>

                {editBossAccessMode === 'selected' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {data.branches.map((br) => (
                      <label
                        key={br.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-white border border-[var(--console-glass-border)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={editBossBranchIds.includes(br.id)}
                          onChange={() =>
                            setEditBossBranchIds((prev) =>
                              prev.includes(br.id) ? prev.filter((id) => id !== br.id) : [...prev, br.id]
                            )
                          }
                        />
                        <span>{br.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editBossDisabled}
                  onChange={(e) => setEditBossDisabled(e.target.checked)}
                />
                <span className="font-semibold text-[var(--console-danger-text)]">Disable this Boss account</span>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--console-glass-border)]">
                <button
                  type="button"
                  onClick={() => setEditingBoss(null)}
                  className={`px-4 py-2 font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editBossBusy}
                  className={`px-4 py-2 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                >
                  {editBossBusy ? 'Saving...' : 'Save Boss Access'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Payroll Adjustment / Override Modal */}
      <AnimatePresence>
        {adjustTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={CONSOLE_UI.modalOverlay}
            onClick={() => !adjBusy && setAdjustTarget(null)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSavePayrollAdjust}
              className={`${CONSOLE_UI.modalCard} max-w-md w-full p-5 space-y-4 text-xs`}
            >
              <div className="flex items-center justify-between pb-2 border-b border-[var(--console-glass-border)]">
                <div>
                  <h3 className="text-sm font-bold text-[var(--console-text)]">
                    Payroll Adjustment — {adjustTarget.employeeName}
                  </h3>
                  <div className="text-[var(--console-muted)]">
                    Month {adjustTarget.month} · Auto Deduction {formatPKR(adjustTarget.calculatedDeduction)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="block">
                <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                  Waive Attendance Deduction (Max {formatPKR(adjustTarget.calculatedDeduction)})
                </span>
                <input
                  type="number"
                  min={0}
                  max={adjustTarget.calculatedDeduction}
                  value={adjWaived}
                  onChange={(e) => setAdjWaived(e.target.value)}
                  className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                />
              </label>

              <label className="block">
                <span className="block font-semibold text-[var(--console-text)]/85 mb-1">Bonus / Incentive (PKR)</span>
                <input
                  type="number"
                  min={0}
                  value={adjBonus}
                  onChange={(e) => setAdjBonus(e.target.value)}
                  className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                />
              </label>

              <label className="block">
                <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                  Manual Final Salary Override (Leave blank for automatic total)
                </span>
                <input
                  type="number"
                  min={0}
                  value={adjOverride}
                  onChange={(e) => setAdjOverride(e.target.value)}
                  placeholder="Optional exact net payout PKR"
                  className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                />
              </label>

              <label className="block">
                <span className="block font-semibold text-[var(--console-text)]/85 mb-1">Audit Reason / Note</span>
                <input
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Approved medical exception or performance bonus"
                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                />
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--console-glass-border)]">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className={`px-4 py-2 font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adjBusy}
                  className={`px-4 py-2 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                >
                  {adjBusy ? 'Saving...' : 'Apply Adjustment'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Protected Deposit Slip Viewer */}
      <AnimatePresence>
        {slipPreviewUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={CONSOLE_UI.modalOverlay}
            onClick={() => {
              URL.revokeObjectURL(slipPreviewUrl);
              setSlipPreviewUrl(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`${CONSOLE_UI.modalCard} p-4 max-w-lg w-full space-y-3`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--console-text)]">Cash Deposit Slip</h3>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(slipPreviewUrl);
                    setSlipPreviewUrl(null);
                  }}
                  className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <img
                src={slipPreviewUrl}
                alt="Cash deposit slip"
                className="w-full max-h-[70vh] object-contain rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {selectedInvoice && data.platformSettings && (
        <InvoicePdfModal
          invoice={selectedInvoice}
          platform={data.platformSettings}
          centralizedPayments={data.platformSettings.centralizedPayments}
          onClose={() => setSelectedInvoice(null)}
        />
      )}

      <OrderDetailModal
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
      />

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        loading={confirmLoading}
        onCancel={() => !confirmLoading && setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmLoading(true);
          try {
            await confirmState.action();
            setConfirmState(null);
          } catch (err) {
            flash(err instanceof Error ? err.message : 'Operation failed.');
          } finally {
            setConfirmLoading(false);
          }
        }}
      />
      <SupportChatWidget mode="tenant" user={user} onFeedback={flash} />
    </div>
  );
};
