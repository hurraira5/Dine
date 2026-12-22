import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Contact2,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Globe,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Menu,
  MessageCircle,
  Paintbrush,
  Palette,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Store,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ActivityLog,
  ApprovedFont,
  BillingMode,
  Branch,
  ConsoleLayoutStyle,
  ConsoleThemeConfig,
  ConsoleThemePresetId,
  DeliveryLocation,
  DomainRecord,
  Invoice,
  InvoiceStatus,
  MaintenanceInfo,
  Order,
  OrderStatus,
  PaymentProofStatus,
  PaymentSubmission,
  PlatformReceiptSettings,
  PlatformSettings,
  PromoSlide,
  PublicUser,
  ReceiptTemplateId,
  Restaurant,
  RestaurantDetailedReport,
  RestaurantReceiptSettings,
  RestaurantTrialInfo,
  StorefrontFooterConfig,
  SuperAdminActionKey,
  SuperAdminModuleKey,
  SuperCustomerRecord,
  ThemePresetId,
} from '../../shared/types.ts';
import {
  apiRequest,
  createRealtimeSocket,
  formatDateOnly,
  formatDateTime,
  formatOrderStatusLabel,
  formatPKR,
  formatPKRCode,
  validateAndCompressLogoFile,
  validateAndReadImageFile,
} from '../lib/api.ts';
import { BarSeriesChart, PieDonutChart } from '../lib/charts.tsx';
import {
  applyConsoleThemeToDom,
  CONSOLE_THEME_PRESETS,
  CONSOLE_UI,
  DEFAULT_CONSOLE_THEME_CONFIG,
} from '../lib/consoleTheme.ts';
import { exportCustomersToExcel, exportCustomersToPdf } from '../lib/exportUtils.ts';
import { APPROVED_FONTS, CURATED_THEMES, RECEIPT_TEMPLATES } from '../lib/themes.ts';
import { OrderDetailModal, OrderNumberLink } from './OrderDetailModal.tsx';
import { InvoicePdfModal, ReceiptTemplatePreview } from './PrintViews.tsx';
import { LoginPageEditor } from './LoginPageEditor.tsx';
import { SuperAdminAccountsTab } from './SuperAdminAccountsTab.tsx';
import { ConfirmModal, ProtectedProofImage } from './SharedUi.tsx';
import { SupportChatWidget } from './SupportChatWidget.tsx';
import { TrialManagementTab } from './TrialManagementTab.tsx';

interface SuperOverview {
  kpis: {
    totalRestaurants: number;
    totalBranches: number;
    thisMonthSales: number;
    thisMonthCommission: number;
    thisMonthSubscriptionFees?: number;
    thisMonthOrderServiceFee?: number;
    thisMonthPlatformRevenue?: number;
    subscriptionRestaurantsCount?: number;
    perOrderRestaurantsCount?: number;
    billedSubscriptionRevenue?: number;
    billedPerOrderRevenue?: number;
    dineInSalesTotal?: number;
    posSalesTotal?: number;
    websiteSalesTotal?: number;
    totalOrdersAllTime?: number;
    liveOrdersCount?: number;
    unpaidInvoicesCount: number;
    unpaidAmount: number;
    overdueInvoicesCount: number;
    overdueAmount: number;
    suspendedAccountsCount: number;
    paidAmountTotal: number;
    pendingProofsCount?: number;
  };
  charts?: {
    restaurantSalesBreakdown: {
      restaurantId: string;
      name: string;
      ordersCount: number;
      revenue: number;
    }[];
    orderStatusBreakdown: { label: string; value: number }[];
    paymentMethodSplit: { label: string; value: number }[];
    sourceSplit?: { label: string; value: number }[];
  };
  recentOrders?: (Order & { restaurantName?: string; branchName?: string })[];
  lastSchedulerRunAt?: string;
  restaurants: (Restaurant & {
    trialInfo?: RestaurantTrialInfo;
    paymentGateway: Restaurant['paymentGateway'] & { hasKeys?: boolean };
  })[];
  branches: Branch[];
  deliveryLocations: DeliveryLocation[];
  users: PublicUser[];
  invoices: Invoice[];
  paymentSubmissions: PaymentSubmission[];
  domains: DomainRecord[];
  customers: SuperCustomerRecord[];
  activityLogs: ActivityLog[];
  platformSettings: PlatformSettings;
  maintenanceInfo?: MaintenanceInfo;
  consoleThemeConfig?: ConsoleThemeConfig;
}

type SearchOrderRow = Order & { restaurantName?: string; branchName?: string };

function toLocalDateTimeInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface SuperAdminPanelProps {
  user: PublicUser;
  onLogout: () => void;
  onOpenStorefront: (slug: string) => void;
  onDataChanged: () => void;
}

type SuperTab =
  | 'dashboard'
  | 'reports'
  | 'transactions'
  | 'restaurants'
  | 'trials'
  | 'customers'
  | 'billing'
  | 'users'
  | 'features'
  | 'domains'
  | 'support'
  | 'logs'
  | 'login_page'
  | 'settings'
  | 'super_admins';

function hasUiSuperPerm(
  user: PublicUser,
  module: SuperAdminModuleKey,
  action: SuperAdminActionKey
): boolean {
  if (user.role !== 'super_admin') return false;
  if (user.isPrimarySuperAdmin) return true;
  if (user.superAdminPermissions?.fullAccess) return true;
  const list = user.superAdminPermissions?.modules?.[module];
  if (!Array.isArray(list)) return false;
  return list.includes(action);
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'warning' | 'neutral';
  onConfirm: () => Promise<void>;
}

export const SuperAdminPanel: React.FC<SuperAdminPanelProps> = ({
  user,
  onLogout,
  onOpenStorefront,
  onDataChanged,
}) => {
  const [tab, setTab] = useState<SuperTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<SuperOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [loginEditorDirty, setLoginEditorDirty] = useState(false);

  const runWithLoginGuard = (action: () => void, closeDrawer = false) => {
    if (tab === 'login_page' && loginEditorDirty) {
      if (closeDrawer) setMobileMenuOpen(false);
      setConfirmState({
        title: 'Unsaved Login Page Changes',
        description:
          'You have unpublished changes in the Console Login Page Editor. Do you want to discard them and leave this page?',
        confirmLabel: 'Discard Changes',
        tone: 'warning',
        onConfirm: async () => {
          setLoginEditorDirty(false);
          action();
        },
      });
      return;
    }
    if (closeDrawer) setMobileMenuOpen(false);
    action();
  };

  const navigateTab = (nextTab: SuperTab, afterSwitch?: () => void) => {
    if (nextTab === tab) {
      setMobileMenuOpen(false);
      afterSwitch?.();
      return;
    }
    runWithLoginGuard(() => {
      setTab(nextTab);
      afterSwitch?.();
    }, true);
  };

  // Dashboard Order Search
  const [searchRestId, setSearchRestId] = useState('all');
  const [searchOrderNum, setSearchOrderNum] = useState('');
  const [searchResults, setSearchResults] = useState<SearchOrderRow[]>([]);

  // Reports Tab State — Cross-restaurant Order Search + Individual Restaurant Report
  const [repSearchRestId, setRepSearchRestId] = useState('all');
  const [repSearchQuery, setRepSearchQuery] = useState('');
  const [repSearchStatus, setRepSearchStatus] = useState<'all' | 'live' | 'past' | OrderStatus>('all');
  const [repSearchFrom, setRepSearchFrom] = useState('');
  const [repSearchTo, setRepSearchTo] = useState('');
  const [repOrderResults, setRepOrderResults] = useState<SearchOrderRow[]>([]);
  const [repOrderLoading, setRepOrderLoading] = useState(false);

  const [reportRestSearch, setReportRestSearch] = useState('');
  const [reportRestId, setReportRestId] = useState('');
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reportData, setReportData] = useState<RestaurantDetailedReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Customers Tab State
  const [customerRestFilter, setCustomerRestFilter] = useState('all');
  const [customerSearch, setCustomerSearch] = useState('');

  // Restaurants tab state
  const [selectedRestId, setSelectedRestId] = useState<string>('');
  const [restActivatedDraft, setRestActivatedDraft] = useState<string>('');
  const [showNewRestModal, setShowNewRestModal] = useState(false);
  const [showAddBranchModal, setShowAddBranchModal] = useState(false);
  const [addingBranch, setAddingBranch] = useState(false);
  const [abName, setAbName] = useState('');
  const [abCode, setAbCode] = useState('');
  const [abCity, setAbCity] = useState('Karachi');
  const [abAddress, setAbAddress] = useState('');
  const [abPhone, setAbPhone] = useState('');
  const [abAreas, setAbAreas] = useState('');
  const [abPosCommission, setAbPosCommission] = useState(true);
  const [abRequireOpeningCash, setAbRequireOpeningCash] = useState(true);
  const [abOpenTime, setAbOpenTime] = useState('12:00');
  const [abCloseTime, setAbCloseTime] = useState('23:59');
  const [abMgrName, setAbMgrName] = useState('');
  const [abMgrEmail, setAbMgrEmail] = useState('');
  const [abMgrUsername, setAbMgrUsername] = useState('');
  const [issuedCreds, setIssuedCreds] = useState<
    { role: string; branch?: string; name: string; username: string; password: string; userCode?: string }[]
  >([]);

  // New Restaurant atomic form
  const [nrName, setNrName] = useState('');
  const [nrSlug, setNrSlug] = useState('');
  const [nrActivatedAt, setNrActivatedAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [nrBossName, setNrBossName] = useState('');
  const [nrBossEmail, setNrBossEmail] = useState('');
  const [nrBossUsername, setNrBossUsername] = useState('');
  const [nrPosModuleEnabled, setNrPosModuleEnabled] = useState(true);
  const [nrBillingMode, setNrBillingMode] = useState<BillingMode>('SUBSCRIPTION_MONTHLY');
  const [nrFirstBranchFee, setNrFirstBranchFee] = useState('5000');
  const [nrAdditionalBranchFee, setNrAdditionalBranchFee] = useState('2500');
  const [nrPerOrderFee, setNrPerOrderFee] = useState('0');
  const [nrCommissionEnabled, setNrCommissionEnabled] = useState(true);
  const [nrCommissionRatePct, setNrCommissionRatePct] = useState('1');

  // Selected Restaurant Billing Configuration drafts
  const [billingModeDraft, setBillingModeDraft] = useState<BillingMode>('SUBSCRIPTION_MONTHLY');
  const [firstBranchFeeDraft, setFirstBranchFeeDraft] = useState('5000');
  const [extraBranchFeeDraft, setExtraBranchFeeDraft] = useState('2500');
  const [perOrderFeeDraft, setPerOrderFeeDraft] = useState('0');
  const [commissionEnabledDraft, setCommissionEnabledDraft] = useState(true);
  const [commissionRatePctDraft, setCommissionRatePctDraft] = useState('1');
  const [savingBillingCfg, setSavingBillingCfg] = useState(false);
  const [nrBranches, setNrBranches] = useState([
    {
      name: 'Main Branch',
      code: 'BR-01',
      city: 'Karachi',
      address: 'Plot 12, Clifton Block 4, Karachi',
      phone: '+92 21 3583 1100',
      areas: 'Clifton Block 2, Clifton Block 4, DHA Phase 2',
      posCommissionEnabled: true,
      mgrName: '',
      mgrEmail: '',
      mgrUsername: '',
    },
  ]);

  // Configuration tab drafts (Payment Gateway + Theme + Branding)
  const [gwProvider, setGwProvider] = useState<'none' | 'payfast' | 'jazzcash' | 'easypaisa'>('none');
  const [gwMode, setGwMode] = useState<'sandbox' | 'live'>('sandbox');
  const [gwMerchantId, setGwMerchantId] = useState('');
  const [gwApiKey, setGwApiKey] = useState('');
  const [gwApiSecret, setGwApiSecret] = useState('');
  const [gwAllowCash, setGwAllowCash] = useState(true);

  const [themePreset, setThemePreset] = useState<ThemePresetId>('obsidian_orange');
  const [themePrimary, setThemePrimary] = useState('#ea580c');
  const [themeAccent, setThemeAccent] = useState('#c2410c');
  const [themeSurface, setThemeSurface] = useState('#fff7ed');
  const [themeBg, setThemeBg] = useState('#f8fafc');
  const [themeCardStyle, setThemeCardStyle] = useState<'elevated' | 'bordered' | 'minimal'>('bordered');
  const [themeButtonRadius, setThemeButtonRadius] = useState<'rounded' | 'sharp' | 'soft'>('rounded');
  const [themeFont, setThemeFont] = useState<ApprovedFont>('Plus Jakarta Sans');
  const [themeTagline, setThemeTagline] = useState('');
  const [themeLogoText, setThemeLogoText] = useState('');

  // Branch rate, tax, template & delivery drafts
  const [branchFeeDrafts, setBranchFeeDrafts] = useState<
    Record<
      string,
      {
        fee: string;
        pct: string;
        taxName: string;
        codTaxRate: string;
        onlineTaxRate: string;
        deliveryCharge: string;
        receiptTemplateId: ReceiptTemplateId;
      }
    >
  >({});
  const [areaFeeDrafts, setAreaFeeDrafts] = useState<Record<string, string>>({});
  const [newAreaDrafts, setNewAreaDrafts] = useState<
    Record<string, { areaName: string; city: string; deliveryCharge: string }>
  >({});

  // Billing & Payment Verification tab state
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | InvoiceStatus>('all');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [togglingInvoiceVisId, setTogglingInvoiceVisId] = useState<string | null>(null);
  const [billingMonth, setBillingMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [schedulerRunning, setSchedulerRunning] = useState(false);
  const [viewingInvoice, setViewingInvoice] = useState<Invoice | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payMethod, setPayMethod] = useState('Bank Transfer (IBFT)');
  const [payNote, setPayNote] = useState('');

  const [proofFilter, setProofFilter] = useState<'all' | PaymentProofStatus>('all');
  const [rejectingProof, setRejectingProof] = useState<PaymentSubmission | null>(null);
  const [rejectionRemark, setRejectionRemark] = useState('');
  const [verifyingProofId, setVerifyingProofId] = useState<string | null>(null);

  // Users tab
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'boss' | 'manager' | 'staff'>('all');

  // Domains tab
  const [newDomRestId, setNewDomRestId] = useState('');
  const [newDomHost, setNewDomHost] = useState('');

  // Logs tab
  const [logRestFilter, setLogRestFilter] = useState('');
  const [logActionFilter, setLogActionFilter] = useState('');

  // Settings, Receipt Content & Centralized Payments tab
  const [settingsDraft, setSettingsDraft] = useState<PlatformSettings | null>(null);
  const [receiptDraft, setReceiptDraft] = useState<PlatformReceiptSettings>({
    headerText: '',
    footerText: '',
    defaultTemplateId: 'classic_thermal',
    availableTemplateIds: ['classic_thermal', 'modern_orange', 'compact_minimal', 'bold_boxed'],
    updatedAt: '',
  });
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [uploadingReceiptLogo, setUploadingReceiptLogo] = useState(false);

  const [cpWhatsapp, setCpWhatsapp] = useState('');
  const [cpRaastId, setCpRaastId] = useState('');
  const [cpTillId, setCpTillId] = useState('');
  const [cpInstructions, setCpInstructions] = useState('');
  const [savingCentralMeta, setSavingCentralMeta] = useState(false);

  const [newBankName, setNewBankName] = useState('');
  const [newBankTitle, setNewBankTitle] = useState('');
  const [newBankNumber, setNewBankNumber] = useState('');
  const [newBankIban, setNewBankIban] = useState('');
  const [newBankBranchCode, setNewBankBranchCode] = useState('');
  const [newBankEnabled, setNewBankEnabled] = useState(true);
  const [addingBank, setAddingBank] = useState(false);
  const [qrBusyKey, setQrBusyKey] = useState<string | null>(null);

  // Transaction UUIDs tab (Super Admin Only)
  const [txQuery, setTxQuery] = useState('');
  const [txRestFilter, setTxRestFilter] = useState('all');
  const [txOrderTypeFilter, setTxOrderTypeFilter] = useState('all');
  const [txSourceFilter, setTxSourceFilter] = useState('all');
  const [txFrom, setTxFrom] = useState('');
  const [txTo, setTxTo] = useState('');
  const [txRows, setTxRows] = useState<SearchOrderRow[]>([]);
  const [txTotalMatched, setTxTotalMatched] = useState(0);
  const [txLoading, setTxLoading] = useState(false);
  const [copiedTxUuid, setCopiedTxUuid] = useState<string | null>(null);

  // Per-Restaurant Receipt Customization
  const [restReceiptDraft, setRestReceiptDraft] = useState<RestaurantReceiptSettings>({});
  const [savingRestReceipt, setSavingRestReceipt] = useState(false);
  const [uploadingRestReceiptKey, setUploadingRestReceiptKey] = useState<string | null>(null);

  // Per-Restaurant Storefront Branding, Promo Sliders & Editorial Footer
  const [storeLogoUrl, setStoreLogoUrl] = useState<string>('');
  const [showStorefrontName, setShowStorefrontName] = useState<boolean>(true);
  const [storeMenuLayout, setStoreMenuLayout] = useState<'grid' | 'list'>('grid');
  const [promoSlides, setPromoSlides] = useState<PromoSlide[]>([]);
  const [newSlideTitle, setNewSlideTitle] = useState('');
  const [newSlideSubtitle, setNewSlideSubtitle] = useState('');
  const [newSlideCta, setNewSlideCta] = useState('');
  const [footerDraft, setFooterDraft] = useState<StorefrontFooterConfig>({
    enabled: true,
    showAppSection: true,
  });
  const [savingRestBranding, setSavingRestBranding] = useState(false);
  const [uploadingBrandAssetKey, setUploadingBrandAssetKey] = useState<string | null>(null);

  // Global Maintenance Scheduler & Console Dashboard Theme Studio
  const [maintManualEnabled, setMaintManualEnabled] = useState(false);
  const [maintSchedEnabled, setMaintSchedEnabled] = useState(false);
  const [maintStartAt, setMaintStartAt] = useState('');
  const [maintEndAt, setMaintEndAt] = useState('');
  const [maintMessage, setMaintMessage] = useState('');
  const [savingMaint, setSavingMaint] = useState(false);

  const [consoleThemeScope, setConsoleThemeScope] = useState<string>('global');
  const consoleThemeScopeRef = useRef<string>('global');
  useEffect(() => {
    consoleThemeScopeRef.current = consoleThemeScope;
  }, [consoleThemeScope]);
  const [consoleThemeDraft, setConsoleThemeDraft] = useState<ConsoleThemeConfig>({
    ...DEFAULT_CONSOLE_THEME_CONFIG,
  });
  const [savingConsoleTheme, setSavingConsoleTheme] = useState(false);

  const flash = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 5000);
  }, []);

  const runConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setConfirmBusy(false);
    }
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiRequest<SuperOverview>('/api/super/overview');
      setData(res);
      setSettingsDraft(res.platformSettings);
      setReceiptDraft(
        res.platformSettings.receiptSettings || {
          headerText: '',
          footerText: 'Thank you for dining with us!',
          defaultTemplateId: 'classic_thermal',
        }
      );
      setCpWhatsapp(res.platformSettings.centralizedPayments?.whatsappNumber || '');
      setCpRaastId(res.platformSettings.centralizedPayments?.raastId || '');
      setCpTillId(res.platformSettings.centralizedPayments?.tillIdNumber || '');
      setCpInstructions(res.platformSettings.centralizedPayments?.instructions || '');

      if (!selectedRestId && res.restaurants[0]) {
        setSelectedRestId(res.restaurants[0].id);
      } else if (selectedRestId && !res.restaurants.some((r) => r.id === selectedRestId)) {
        setSelectedRestId(res.restaurants[0]?.id || '');
      }
      if (!newDomRestId && res.restaurants[0]) {
        setNewDomRestId(res.restaurants[0].id);
      }
      if (!reportRestId && res.restaurants[0]) {
        setReportRestId(res.restaurants[0].id);
      }

      const drafts: typeof branchFeeDrafts = {};
      res.branches.forEach((b) => {
        drafts[b.id] = {
          fee: String(b.monthlyFee),
          pct: String((b.commissionRate * 100).toFixed(2)),
          taxName: b.taxName || 'GST',
          codTaxRate: String(b.codTaxRate ?? b.taxRate),
          onlineTaxRate: String(b.onlineTaxRate ?? b.taxRate),
          deliveryCharge: String(b.deliveryCharge),
          receiptTemplateId:
            b.receiptTemplateId ||
            res.platformSettings.receiptSettings?.defaultTemplateId ||
            'classic_thermal',
        };
      });
      setBranchFeeDrafts(drafts);

      const locDrafts: Record<string, string> = {};
      (res.deliveryLocations || []).forEach((loc) => {
        locDrafts[loc.id] = String(loc.deliveryCharge);
      });
      setAreaFeeDrafts(locDrafts);

      // Hydrate Maintenance Mode & Console Theme
      setMaintManualEnabled(Boolean(res.platformSettings.maintenanceMode));
      setMaintSchedEnabled(Boolean(res.platformSettings.maintenanceSchedule?.enabled));
      setMaintStartAt(toLocalDateTimeInput(res.platformSettings.maintenanceSchedule?.startAt));
      setMaintEndAt(toLocalDateTimeInput(res.platformSettings.maintenanceSchedule?.endAt));
      setMaintMessage(res.platformSettings.maintenanceSchedule?.message || '');

      const activeTheme =
        res.consoleThemeConfig || res.platformSettings.consoleThemeConfig || DEFAULT_CONSOLE_THEME_CONFIG;
      if (consoleThemeScopeRef.current === 'global') {
        setConsoleThemeDraft({ ...DEFAULT_CONSOLE_THEME_CONFIG, ...activeTheme });
      }
      applyConsoleThemeToDom(activeTheme);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to load Super Admin console.');
    } finally {
      setLoading(false);
    }
  }, [selectedRestId, newDomRestId, reportRestId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const socket = createRealtimeSocket();
    socket.on('console:theme_updated', (themeCfg: ConsoleThemeConfig) => {
      if (themeCfg) {
        if (consoleThemeScopeRef.current === 'global') {
          setConsoleThemeDraft({ ...DEFAULT_CONSOLE_THEME_CONFIG, ...themeCfg });
        }
        applyConsoleThemeToDom(themeCfg);
      }
    });
    socket.on('platform:maintenance', (maintInfo: MaintenanceInfo) => {
      setData((prev) => (prev ? { ...prev, maintenanceInfo: maintInfo } : prev));
    });
    return () => {
      socket.disconnect();
    };
  }, []);

  // Sync Configuration form when selected restaurant changes
  useEffect(() => {
    if (!data || !selectedRestId) return;
    const rest = data.restaurants.find((r) => r.id === selectedRestId);
    if (!rest) return;
    setRestActivatedDraft((rest.activatedAt || rest.createdAt).slice(0, 10));
    setBillingModeDraft(rest.billingMode === 'PER_ORDER' ? 'PER_ORDER' : 'SUBSCRIPTION_MONTHLY');
    setFirstBranchFeeDraft(
      String(
        typeof rest.firstBranchFee === 'number'
          ? rest.firstBranchFee
          : data.platformSettings.defaultFirstBranchFee ?? 5000
      )
    );
    setExtraBranchFeeDraft(
      String(
        typeof rest.additionalBranchFee === 'number'
          ? rest.additionalBranchFee
          : data.platformSettings.defaultExtraBranchFee ?? 2500
      )
    );
    setPerOrderFeeDraft(String(typeof rest.perOrderFee === 'number' ? rest.perOrderFee : 0));
    setCommissionEnabledDraft(rest.commissionEnabled !== false);
    setCommissionRatePctDraft(
      String(
        ((typeof rest.commissionRate === 'number'
          ? rest.commissionRate
          : data.platformSettings.defaultCommissionRate ?? 0.01) *
          100
        ).toFixed(2).replace(/\.00$/, '')
      )
    );
    setGwProvider(rest.paymentGateway.provider);
    setGwMode(rest.paymentGateway.mode);
    setGwMerchantId(rest.paymentGateway.merchantId || '');
    setGwApiKey('');
    setGwApiSecret('');
    setGwAllowCash(rest.paymentGateway.allowCash);
    setThemePreset(rest.theme.preset || 'custom');
    setThemePrimary(rest.theme.primaryColor);
    setThemeAccent(rest.theme.accentColor || rest.theme.primaryColor);
    setThemeSurface(rest.theme.surfaceTint || '#fff7ed');
    setThemeBg(rest.theme.backgroundColor || '#f8fafc');
    setThemeCardStyle(rest.theme.cardStyle || 'bordered');
    setThemeButtonRadius(rest.theme.buttonRadius || 'rounded');
    setThemeFont(rest.theme.fontFamily);
    setThemeTagline(rest.theme.tagline);
    setThemeLogoText(rest.theme.logoText);

    setRestReceiptDraft({
      logoUrl: rest.receiptSettings?.logoUrl || '',
      headerText: rest.receiptSettings?.headerText || '',
      footerText: rest.receiptSettings?.footerText || '',
      reviewQrUrl: rest.receiptSettings?.reviewQrUrl || '',
      reviewQrDescription: rest.receiptSettings?.reviewQrDescription || '',
      defaultTemplateId: rest.receiptSettings?.defaultTemplateId,
    });
    setStoreLogoUrl(rest.storefrontLogoUrl || '');
    setShowStorefrontName(rest.showStorefrontName !== false);
    setStoreMenuLayout(rest.menuLayout === 'list' ? 'list' : 'grid');
    setPromoSlides(rest.promoSlides || []);
    setFooterDraft({
      enabled: rest.footerConfig?.enabled !== false,
      showAppSection: rest.footerConfig?.showAppSection !== false,
      ...(rest.footerConfig || {}),
    });
  }, [data, selectedRestId]);

  // Cross-restaurant order search inside Reports tab
  const loadCrossRestaurantOrders = useCallback(async () => {
    setRepOrderLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('restaurantId', repSearchRestId || 'all');
      if (repSearchQuery.trim()) params.set('q', repSearchQuery.trim());
      if (repSearchStatus !== 'all') params.set('status', repSearchStatus);
      if (repSearchFrom) params.set('from', repSearchFrom);
      if (repSearchTo) params.set('to', repSearchTo);
      const res = await apiRequest<{ orders: SearchOrderRow[] }>(
        `/api/super/orders/search?${params.toString()}`
      );
      setRepOrderResults(res.orders);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to search orders.');
    } finally {
      setRepOrderLoading(false);
    }
  }, [repSearchRestId, repSearchQuery, repSearchStatus, repSearchFrom, repSearchTo]);

  // Fetch per-restaurant detailed report
  const loadRestaurantReport = useCallback(
    async (targetRestId: string, from: string, to: string) => {
      if (!targetRestId) return;
      setReportLoading(true);
      setReportError(null);
      try {
        const params = new URLSearchParams();
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const qs = params.toString() ? `?${params.toString()}` : '';
        const res = await apiRequest<{ report: RestaurantDetailedReport }>(
          `/api/super/reports/restaurant/${encodeURIComponent(targetRestId)}${qs}`
        );
        setReportData(res.report);
      } catch (err) {
        setReportError(err instanceof Error ? err.message : 'Unable to load restaurant report.');
      } finally {
        setReportLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (tab === 'reports') {
      loadCrossRestaurantOrders();
      if (reportRestId) {
        loadRestaurantReport(reportRestId, reportFrom, reportTo);
      }
    }
  }, [tab, reportRestId, reportFrom, reportTo, loadRestaurantReport, loadCrossRestaurantOrders]);

  const loadTransactions = useCallback(async () => {
    setTxLoading(true);
    try {
      const params = new URLSearchParams();
      if (txQuery.trim()) params.set('q', txQuery.trim());
      if (txRestFilter !== 'all') params.set('restaurantId', txRestFilter);
      if (txOrderTypeFilter !== 'all') params.set('orderType', txOrderTypeFilter);
      if (txSourceFilter !== 'all') params.set('source', txSourceFilter);
      if (txFrom) params.set('from', txFrom);
      if (txTo) params.set('to', txTo);
      const res = await apiRequest<{ totalMatched: number; transactions: SearchOrderRow[] }>(
        `/api/super/transactions?${params.toString()}`
      );
      setTxTotalMatched(res.totalMatched);
      setTxRows(res.transactions);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to load transaction IDs.');
    } finally {
      setTxLoading(false);
    }
  }, [txQuery, txRestFilter, txOrderTypeFilter, txSourceFilter, txFrom, txTo]);

  useEffect(() => {
    if (tab === 'transactions') {
      void loadTransactions();
    }
  }, [tab, loadTransactions]);

  const handleOrderLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ orders: SearchOrderRow[] }>(
        `/api/super/orders/search?restaurantId=${encodeURIComponent(searchRestId || 'all')}&q=${encodeURIComponent(searchOrderNum)}`
      );
      setSearchResults(res.orders);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Order search failed.');
    }
  };

  const handleCreateRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{
        restaurant: Restaurant;
        liveSubdomain: string;
        issuedCredentials: {
          role: string;
          branch?: string;
          name: string;
          username: string;
          password: string;
        }[];
      }>('/api/super/restaurants', {
        method: 'POST',
        body: {
          name: nrName,
          slug: nrSlug.toLowerCase().trim(),
          activatedAt: nrActivatedAt || undefined,
          posModuleEnabled: nrPosModuleEnabled,
          billingMode: nrBillingMode,
          firstBranchFee: Math.max(0, Number(nrFirstBranchFee) || 0),
          additionalBranchFee: Math.max(0, Number(nrAdditionalBranchFee) || 0),
          perOrderFee: Math.max(0, Number(nrPerOrderFee) || 0),
          commissionEnabled: nrCommissionEnabled,
          commissionRate: Math.max(0, Math.min(50, Number(nrCommissionRatePct) || 0)) / 100,
          permissions: {
            posModuleEnabled: nrPosModuleEnabled,
          },
          boss: {
            name: nrBossName,
            email: nrBossEmail,
            username: nrBossUsername,
          },
          branches: nrBranches.map((b) => ({
            name: b.name,
            code: b.code,
            city: b.city,
            address: b.address,
            phone: b.phone,
            posCommissionEnabled: b.posCommissionEnabled,
            deliveryAreas: b.areas
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            manager: {
              name: b.mgrName,
              email: b.mgrEmail,
              username: b.mgrUsername,
            },
          })),
        },
      });
      setIssuedCreds(res.issuedCredentials);
      setShowNewRestModal(false);
      setSelectedRestId(res.restaurant.id);
      setNrName('');
      setNrSlug('');
      setNrBossName('');
      setNrBossEmail('');
      setNrBossUsername('');
      flash(`Created ${res.restaurant.name} atomically! Live immediately at ${res.liveSubdomain}.`);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Restaurant creation failed.');
    }
  };

  const handleOpenAddBranchModal = () => {
    if (!selectedRest) return;
    if (!canRestEdit) {
      flash('You are not authorized to perform this action.');
      return;
    }
    const nextIdx = selectedRestBranches.length + 1;
    setAbName(`Branch ${nextIdx}`);
    setAbCode(`BR-${String(nextIdx).padStart(2, '0')}`);
    setAbCity(selectedRestBranches[0]?.city || 'Karachi');
    setAbAddress('');
    setAbPhone('');
    setAbAreas('');
    setAbPosCommission(true);
    setAbRequireOpeningCash(true);
    setAbOpenTime('12:00');
    setAbCloseTime('23:59');
    setAbMgrName('');
    setAbMgrEmail('');
    setAbMgrUsername('');
    setShowAddBranchModal(true);
  };

  const handleAddBranchToRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRest) return;
    if (!canRestEdit) {
      flash('You are not authorized to perform this action.');
      return;
    }
    setAddingBranch(true);
    try {
      const res = await apiRequest<{
        branch: Branch;
        issuedCredential: {
          role: string;
          branch?: string;
          name: string;
          username: string;
          password: string;
          userCode?: string;
        };
      }>(`/api/super/restaurants/${selectedRest.id}/branches`, {
        method: 'POST',
        body: {
          name: abName.trim(),
          code: abCode.trim(),
          city: abCity.trim(),
          address: abAddress.trim(),
          phone: abPhone.trim(),
          posCommissionEnabled: abPosCommission,
          requireOpeningCash: abRequireOpeningCash,
          openingHours: {
            openTime: abOpenTime,
            closeTime: abCloseTime,
          },
          deliveryAreas: abAreas
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          manager: {
            name: abMgrName.trim(),
            email: abMgrEmail.trim(),
            username: abMgrUsername.trim(),
          },
        },
      });
      setIssuedCreds([res.issuedCredential]);
      setShowAddBranchModal(false);
      flash(`Added branch "${res.branch.name}" to ${selectedRest.name}.`);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to add branch.');
    } finally {
      setAddingBranch(false);
    }
  };

  const handleToggleRestaurant = async (
    restId: string,
    patch: Record<string, unknown>,
    msg: string
  ) => {
    try {
      await apiRequest(`/api/super/restaurants/${restId}`, { method: 'PATCH', body: patch });
      flash(msg);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRestId) return;
    await handleToggleRestaurant(
      selectedRestId,
      {
        paymentGateway: {
          provider: gwProvider,
          mode: gwMode,
          merchantId: gwMerchantId,
          apiKey: gwApiKey || undefined,
          apiSecret: gwApiSecret || undefined,
          allowCash: gwAllowCash,
        },
      },
      'Encrypted payment gateway configuration saved.'
    );
    setGwApiKey('');
    setGwApiSecret('');
  };

  const handleTestGateway = async () => {
    if (!selectedRestId) return;
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/api/super/restaurants/${selectedRestId}/test-gateway`,
        { method: 'POST' }
      );
      flash(res.message);
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Gateway test failed.');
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

  const handleSaveTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRestId) return;
    await handleToggleRestaurant(
      selectedRestId,
      {
        theme: {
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
      },
      'Storefront theme, colors & Google Font updated.'
    );
  };

  const handleSaveBranch = async (branchId: string, patch: Record<string, unknown>, msg: string) => {
    try {
      await apiRequest(`/api/super/branches/${branchId}`, { method: 'PATCH', body: patch });
      flash(msg);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Branch update failed.');
    }
  };

  const handleAddBranchArea = async (branch: Branch) => {
    const draft = newAreaDrafts[branch.id];
    if (!draft?.areaName?.trim()) {
      flash('Enter an area name.');
      return;
    }
    try {
      await apiRequest(`/api/super/branches/${branch.id}/areas`, {
        method: 'POST',
        body: {
          areaName: draft.areaName.trim(),
          city: draft.city?.trim() || branch.city,
          deliveryCharge: Number(draft.deliveryCharge ?? branch.deliveryCharge) || 0,
        },
      });
      setNewAreaDrafts((prev) => ({
        ...prev,
        [branch.id]: { areaName: '', city: branch.city, deliveryCharge: String(branch.deliveryCharge) },
      }));
      flash(`Delivery area "${draft.areaName.trim()}" added to ${branch.name}.`);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to add delivery area.');
    }
  };

  const handleUpdateAreaFee = async (loc: DeliveryLocation) => {
    const charge = Number(areaFeeDrafts[loc.id] ?? loc.deliveryCharge);
    if (Number.isNaN(charge) || charge < 0) {
      flash('Enter a valid non-negative delivery fee.');
      return;
    }
    try {
      await apiRequest(`/api/super/areas/${loc.id}`, {
        method: 'PATCH',
        body: { deliveryCharge: charge },
      });
      flash(`Updated ${loc.areaName} delivery fee to ${formatPKR(charge)}.`);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update area charge.');
    }
  };

  const handleDeleteArea = async (loc: DeliveryLocation) => {
    try {
      await apiRequest(`/api/super/areas/${loc.id}`, { method: 'DELETE' });
      flash(`Removed delivery area "${loc.areaName}".`);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to remove delivery area.');
    }
  };

  const handleSaveReceiptSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingReceipt(true);
    try {
      await apiRequest('/api/super/receipt-settings', {
        method: 'PATCH',
        body: {
          headerText: receiptDraft.headerText,
          footerText: receiptDraft.footerText,
          defaultTemplateId: receiptDraft.defaultTemplateId,
        },
      });
      flash('Receipt header, footer & default template updated platform-wide.');
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to save receipt settings.');
    } finally {
      setSavingReceipt(false);
    }
  };

  const handleReceiptLogoUpload = async (action: 'upload' | 'remove', file?: File) => {
    setUploadingReceiptLogo(true);
    try {
      if (action === 'remove') {
        await apiRequest('/api/super/receipt-settings/logo', {
          method: 'POST',
          body: { action: 'remove' },
        });
        flash('Receipt logo removed.');
      } else if (file) {
        const payload = await validateAndReadImageFile(file);
        await apiRequest('/api/super/receipt-settings/logo', {
          method: 'POST',
          body: { action: 'upload', ...payload },
        });
        flash('Receipt logo uploaded.');
      }
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Receipt logo update failed.');
    } finally {
      setUploadingReceiptLogo(false);
    }
  };

  const handleRunBillingScheduler = async () => {
    setSchedulerRunning(true);
    try {
      const res = await apiRequest<{ generatedCount: number; message: string }>(
        '/api/super/billing/run-scheduler',
        { method: 'POST', body: {} }
      );
      flash(res.message);
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : '30-day cycle check failed.');
    } finally {
      setSchedulerRunning(false);
    }
  };

  const handleGenerateInvoices = async () => {
    try {
      const res = await apiRequest<{ message: string }>('/api/super/invoices/generate', {
        method: 'POST',
        body: { billingMonth },
      });
      flash(res.message);
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Invoice generation failed.');
    }
  };

  const handleToggleInvoiceVisibility = async (inv: Invoice) => {
    const currentVisible = inv.visibleToBoss ?? inv.status !== 'draft';
    const nextVisible = !currentVisible;
    setTogglingInvoiceVisId(inv.id);
    try {
      await apiRequest(`/api/super/invoices/${inv.id}/visibility`, {
        method: 'PATCH',
        body: { visibleToBoss: nextVisible },
      });
      flash(
        nextVisible
          ? `Invoice ${inv.invoiceNumber} is now visible to ${inv.restaurantName}.`
          : `Invoice ${inv.invoiceNumber} hidden from Boss Portal.`
      );
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to toggle invoice visibility.');
    } finally {
      setTogglingInvoiceVisId(null);
    }
  };

  const handleSendInvoice = async (inv: Invoice, channel: 'Email' | 'WhatsApp') => {
    try {
      await apiRequest(`/api/super/invoices/${inv.id}/send`, {
        method: 'POST',
        body: { channel },
      });
      flash(`Invoice ${inv.invoiceNumber} dispatched to ${inv.restaurantName} via ${channel}.`);
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to dispatch invoice.');
    }
  };

  const handleMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoice) return;
    try {
      await apiRequest(`/api/super/invoices/${payingInvoice.id}/mark-paid`, {
        method: 'POST',
        body: { paidAt: payDate, paymentMethod: payMethod, paymentNote: payNote },
      });
      flash(`Invoice ${payingInvoice.invoiceNumber} marked as Paid.`);
      setPayingInvoice(null);
      setPayNote('');
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to mark invoice paid.');
    }
  };

  const handleApproveProof = async (sub: PaymentSubmission) => {
    setVerifyingProofId(sub.id);
    try {
      await apiRequest(`/api/super/payment-submissions/${sub.id}/verify`, {
        method: 'POST',
        body: { decision: 'approve' },
      });
      flash(
        `Approved payment proof ${sub.transactionRef}${
          sub.invoiceNumber ? ` and marked ${sub.invoiceNumber} as Paid` : ''
        }.`
      );
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to approve payment proof.');
    } finally {
      setVerifyingProofId(null);
    }
  };

  const handleRejectProofSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingProof) return;
    const remark = rejectionRemark.trim();
    if (remark.length < 3) {
      flash('Please provide a clear rejection remark (at least 3 characters).');
      return;
    }
    setVerifyingProofId(rejectingProof.id);
    try {
      await apiRequest(`/api/super/payment-submissions/${rejectingProof.id}/verify`, {
        method: 'POST',
        body: { decision: 'reject', rejectionRemark: remark },
      });
      flash(`Rejected payment proof ${rejectingProof.transactionRef} with remark.`);
      setRejectingProof(null);
      setRejectionRemark('');
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to reject payment proof.');
    } finally {
      setVerifyingProofId(null);
    }
  };

  const handleResetUserPassword = async (u: PublicUser) => {
    try {
      const res = await apiRequest<{ user: PublicUser; temporaryPassword: string }>(
        `/api/super/users/${u.id}/reset-password`,
        { method: 'POST' }
      );
      setIssuedCreds([
        {
          role: u.role,
          name: u.name,
          username: u.username,
          password: res.temporaryPassword,
        },
      ]);
      flash(`Password reset for ${u.username}. Forced change on next login.`);
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Password reset failed.');
    }
  };

  const handleUpdateUser = async (
    u: PublicUser,
    patch: { disabled?: boolean; forceLogout?: boolean },
    msg: string
  ) => {
    try {
      await apiRequest(`/api/super/users/${u.id}`, { method: 'PATCH', body: patch });
      flash(msg);
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to update user.');
    }
  };

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/super/domains', {
        method: 'POST',
        body: { restaurantId: newDomRestId, hostname: newDomHost },
      });
      setNewDomHost('');
      flash('Custom domain added. Configure DNS records then click Verify DNS.');
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to add domain.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsDraft) return;
    try {
      await apiRequest('/api/super/settings', { method: 'PATCH', body: settingsDraft });
      flash('Platform settings saved.');
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to save platform settings.');
    }
  };

  const handleSaveCentralMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cpWhatsapp.trim()) {
      flash('WhatsApp billing support number is required.');
      return;
    }
    setSavingCentralMeta(true);
    try {
      await apiRequest('/api/super/payment-settings', {
        method: 'PATCH',
        body: {
          whatsappNumber: cpWhatsapp.trim(),
          raastId: cpRaastId.trim() || undefined,
          tillIdNumber: cpTillId.trim() || undefined,
          instructions: cpInstructions.trim() || undefined,
        },
      });
      flash('Centralized Raast / Till / WhatsApp payment settings updated.');
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update centralized payment channels.');
    } finally {
      setSavingCentralMeta(false);
    }
  };

  const handleAddBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingBank(true);
    try {
      await apiRequest('/api/super/payment-settings/banks', {
        method: 'POST',
        body: {
          bankName: newBankName.trim(),
          accountTitle: newBankTitle.trim(),
          accountNumber: newBankNumber.trim(),
          iban: newBankIban.trim(),
          branchCode: newBankBranchCode.trim() || undefined,
          enabled: newBankEnabled,
        },
      });
      setNewBankName('');
      setNewBankTitle('');
      setNewBankNumber('');
      setNewBankIban('');
      setNewBankBranchCode('');
      setNewBankEnabled(true);
      flash('Centralized bank account added and published to restaurants.');
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to add bank account.');
    } finally {
      setAddingBank(false);
    }
  };

  const handleQrAction = async (
    targetType: 'bank' | 'raast' | 'till',
    action: 'upload' | 'remove',
    bankId?: string,
    file?: File
  ) => {
    const busyKey = `${targetType}_${bankId || 'global'}`;
    setQrBusyKey(busyKey);
    try {
      if (action === 'remove') {
        await apiRequest('/api/super/payment-settings/qr', {
          method: 'POST',
          body: { targetType, bankId, action: 'remove' },
        });
        flash(`${targetType.toUpperCase()} QR removed.`);
      } else if (file) {
        const payload = await validateAndReadImageFile(file);
        await apiRequest('/api/super/payment-settings/qr', {
          method: 'POST',
          body: {
            targetType,
            bankId,
            action: 'upload',
            ...payload,
          },
        });
        flash(`${targetType.toUpperCase()} QR code uploaded.`);
      }
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'QR update failed.');
    } finally {
      setQrBusyKey(null);
    }
  };

  const handleToggleBranchModule = async (
    branch: Branch,
    patch: { posEnabled?: boolean; dineInEnabled?: boolean; webOrderingEnabled?: boolean },
    label: string
  ) => {
    try {
      await apiRequest(`/api/super/branches/${branch.id}/modules`, {
        method: 'PATCH',
        body: patch,
      });
      flash(`${branch.name}: ${label}`);
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update branch module.');
    }
  };

  const handleUploadRestaurantAsset = async (
    assetType:
      | 'logo'
      | 'slider'
      | 'receipt_logo'
      | 'receipt_qr'
      | 'footer_logo'
      | 'footer_slogan'
      | 'footer_app',
    file: File
  ): Promise<string | null> => {
    if (!selectedRestId) return null;
    const allowSvg = ['logo', 'receipt_logo', 'footer_logo', 'footer_slogan'].includes(assetType);
    const payload = allowSvg
      ? await validateAndCompressLogoFile(file)
      : await validateAndReadImageFile(file);
    const res = await apiRequest<{ imageUrl: string }>('/api/super/branding/upload', {
      method: 'POST',
      body: {
        restaurantId: selectedRestId,
        assetType,
        filename: payload.filename,
        mimeType: payload.mimeType,
        dataBase64: payload.dataBase64,
      },
    });
    return res.imageUrl;
  };

  const handleSaveRestReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRestId) return;
    setSavingRestReceipt(true);
    try {
      await apiRequest(`/api/super/restaurants/${selectedRestId}/receipt-settings`, {
        method: 'PATCH',
        body: {
          logoUrl: restReceiptDraft.logoUrl || null,
          headerText: restReceiptDraft.headerText ?? '',
          footerText: restReceiptDraft.footerText ?? '',
          reviewQrUrl: restReceiptDraft.reviewQrUrl || null,
          reviewQrDescription: restReceiptDraft.reviewQrDescription ?? '',
          defaultTemplateId: restReceiptDraft.defaultTemplateId || undefined,
        },
      });
      flash('Restaurant-specific receipt customization & QR saved.');
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not save restaurant receipt settings.');
    } finally {
      setSavingRestReceipt(false);
    }
  };

  const handleSaveRestBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRestId) return;
    setSavingRestBranding(true);
    try {
      await apiRequest(`/api/super/restaurants/${selectedRestId}/branding`, {
        method: 'PATCH',
        body: {
          storefrontLogoUrl: storeLogoUrl || null,
          showStorefrontName,
          menuLayout: storeMenuLayout,
          promoSlides,
          footerConfig: footerDraft,
        },
      });
      flash('Storefront logo, menu layout, hero sliders, and custom footer saved.');
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not save restaurant storefront branding.');
    } finally {
      setSavingRestBranding(false);
    }
  };

  const handleSaveMaintenance = async (manualOverride?: boolean) => {
    setSavingMaint(true);
    try {
      const nextManual =
        typeof manualOverride === 'boolean' ? manualOverride : maintManualEnabled;
      const startIso = maintStartAt ? new Date(maintStartAt).toISOString() : undefined;
      const endIso = maintEndAt ? new Date(maintEndAt).toISOString() : undefined;
      const res = await apiRequest<{ platformSettings: PlatformSettings; maintenanceInfo: MaintenanceInfo }>(
        '/api/super/maintenance',
        {
          method: 'PATCH',
          body: {
            maintenanceMode: nextManual,
            schedule: {
              enabled: maintSchedEnabled,
              startAt: startIso,
              endAt: endIso,
              message: maintMessage.trim() || undefined,
            },
          },
        }
      );
      setMaintManualEnabled(res.platformSettings.maintenanceMode);
      flash(
        res.maintenanceInfo.active
          ? 'Global Maintenance Mode is now ACTIVE across consoles and storefronts.'
          : 'Maintenance settings saved.'
      );
      await loadOverview();
      onDataChanged();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update maintenance settings.');
    } finally {
      setSavingMaint(false);
    }
  };

  const handleSelectConsoleThemeScope = (nextScope: string) => {
    setConsoleThemeScope(nextScope);
    if (!data) return;
    if (nextScope === 'global') {
      const globalCfg =
        data.consoleThemeConfig || data.platformSettings.consoleThemeConfig || DEFAULT_CONSOLE_THEME_CONFIG;
      setConsoleThemeDraft({ ...DEFAULT_CONSOLE_THEME_CONFIG, ...globalCfg });
      return;
    }
    const targetRest = data.restaurants.find((r) => r.id === nextScope);
    const restCfg = targetRest?.consoleThemeConfig || DEFAULT_CONSOLE_THEME_CONFIG;
    setConsoleThemeDraft({ ...DEFAULT_CONSOLE_THEME_CONFIG, ...restCfg });
  };

  const handleSaveConsoleTheme = async (cfgToSave?: ConsoleThemeConfig) => {
    const target = cfgToSave || consoleThemeDraft;
    setSavingConsoleTheme(true);
    try {
      const payload = {
        presetId: target.presetId,
        layoutStyle: target.layoutStyle,
        accentColor: target.accentColor,
        bgColor: target.bgColor,
        surfaceColor: target.surfaceColor,
        subSurfaceColor: target.subSurfaceColor,
        sidebarBgColor: target.sidebarBgColor,
        textColor: target.textColor,
        cardRadius: target.cardRadius,
      };
      if (consoleThemeScope === 'global') {
        const res = await apiRequest<{ consoleThemeConfig: ConsoleThemeConfig }>(
          '/api/super/console-theme',
          { method: 'PATCH', body: payload }
        );
        setConsoleThemeDraft({ ...DEFAULT_CONSOLE_THEME_CONFIG, ...res.consoleThemeConfig });
        applyConsoleThemeToDom(res.consoleThemeConfig);
        flash('Console dashboard design & palette applied globally.');
      } else {
        const restName = data?.restaurants.find((r) => r.id === consoleThemeScope)?.name || 'Restaurant';
        const res = await apiRequest<{ consoleThemeConfig: ConsoleThemeConfig }>(
          `/api/super/restaurants/${consoleThemeScope}/console-theme`,
          { method: 'PATCH', body: payload }
        );
        setConsoleThemeDraft({ ...DEFAULT_CONSOLE_THEME_CONFIG, ...res.consoleThemeConfig });
        flash(`Saved dedicated console theme for ${restName} (Owner & Branches).`);
      }
      await loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to save console theme.');
    } finally {
      setSavingConsoleTheme(false);
    }
  };

  if (loading || !data) {
    return (
      <div className={`${CONSOLE_UI.shell} flex items-center justify-center gap-2 text-sm text-[var(--console-muted)]`}>
        <Loader2 className="w-4 h-4 animate-spin text-[var(--console-accent)]" />
        Loading Super Admin Console...
      </div>
    );
  }

  const canRestCreate = hasUiSuperPerm(user, 'restaurants', 'create');
  const canRestEdit = hasUiSuperPerm(user, 'restaurants', 'edit');
  const canRestDelete = hasUiSuperPerm(user, 'restaurants', 'delete');
  const canInvoicesCreate = hasUiSuperPerm(user, 'invoices', 'create');
  const canInvoicesManage = hasUiSuperPerm(user, 'invoices', 'edit') || hasUiSuperPerm(user, 'invoices', 'manage');
  const canInvoicesDelete = hasUiSuperPerm(user, 'invoices', 'delete');
  const canPaymentsVerify = hasUiSuperPerm(user, 'payments', 'verify') || hasUiSuperPerm(user, 'payments', 'approve');
  const canPaymentsDelete = hasUiSuperPerm(user, 'payments', 'delete');
  const canUsersEdit = hasUiSuperPerm(user, 'users', 'edit') || hasUiSuperPerm(user, 'users', 'manage');
  const canUsersDelete = hasUiSuperPerm(user, 'users', 'delete');
  const canBrandingEdit = hasUiSuperPerm(user, 'branding', 'edit') || hasUiSuperPerm(user, 'branding', 'manage');

  const allNavItems: {
    id: SuperTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    visible: boolean;
  }[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'dashboard', 'view'),
    },
    {
      id: 'reports',
      label: 'Reports & Orders',
      icon: <BarChart3 className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'reports', 'view'),
    },
    {
      id: 'transactions',
      label: 'Transaction IDs',
      icon: <KeyRound className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'reports', 'view') || hasUiSuperPerm(user, 'dashboard', 'view'),
    },
    {
      id: 'restaurants',
      label: 'Restaurants',
      icon: <Building2 className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'restaurants', 'view'),
    },
    {
      id: 'trials',
      label: 'Trial Management',
      icon: <Clock className="w-4 h-4" />,
      badge: data.restaurants.filter((r) => r.trialInfo?.status === 'expired').length,
      visible: hasUiSuperPerm(user, 'restaurants', 'view') || hasUiSuperPerm(user, 'dashboard', 'view'),
    },
    {
      id: 'customers',
      label: 'Customers',
      icon: <Contact2 className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'reports', 'view') || hasUiSuperPerm(user, 'dashboard', 'view'),
    },
    {
      id: 'billing',
      label: 'Billing & Proofs',
      icon: <FileText className="w-4 h-4" />,
      badge: data.kpis.pendingProofsCount || 0,
      visible: hasUiSuperPerm(user, 'invoices', 'view') || hasUiSuperPerm(user, 'payments', 'view'),
    },
    {
      id: 'users',
      label: 'User Accounts',
      icon: <Users className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'users', 'view'),
    },
    {
      id: 'features',
      label: 'Modules',
      icon: <Sliders className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'restaurants', 'edit') || hasUiSuperPerm(user, 'branding', 'manage'),
    },
    {
      id: 'domains',
      label: 'Domains',
      icon: <Globe className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'restaurants', 'view') || hasUiSuperPerm(user, 'branding', 'edit'),
    },
    {
      id: 'support',
      label: 'Live Support Chat',
      icon: <MessageCircle className="w-4 h-4" />,
      visible: true,
    },
    {
      id: 'logs',
      label: 'Activity Logs',
      icon: <Activity className="w-4 h-4" />,
      visible: hasUiSuperPerm(user, 'users', 'view') || hasUiSuperPerm(user, 'reports', 'view'),
    },
    {
      id: 'login_page',
      label: 'Login Page',
      icon: <Paintbrush className="w-4 h-4" />,
      visible: canBrandingEdit,
    },
    {
      id: 'settings',
      label: 'Settings & Theme',
      icon: <Settings className="w-4 h-4" />,
      visible: canBrandingEdit || hasUiSuperPerm(user, 'payments', 'manage'),
    },
    {
      id: 'super_admins',
      label: 'Super Admins',
      icon: <Shield className="w-4 h-4" />,
      visible: Boolean(user.isPrimarySuperAdmin),
    },
  ];
  const navItems = allNavItems.filter((item) => item.visible);
  const activeTabAllowed = navItems.some((item) => item.id === tab);
  const effectiveTab: SuperTab = activeTabAllowed ? tab : navItems[0]?.id || 'dashboard';

  const selectedRest = data.restaurants.find((r) => r.id === selectedRestId);
  const selectedRestBranches = data.branches.filter((b) => b.restaurantId === selectedRestId);

  const filteredReportRestaurants = data.restaurants.filter((r) => {
    if (!reportRestSearch.trim()) return true;
    const q = reportRestSearch.toLowerCase();
    return r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q);
  });

  const filteredInvoices = data.invoices.filter((i) => {
    if (invoiceFilter !== 'all' && i.status !== invoiceFilter) return false;
    if (invoiceSearch.trim()) {
      const q = invoiceSearch.trim().toLowerCase();
      return (
        i.invoiceNumber.toLowerCase().includes(q) ||
        i.restaurantName.toLowerCase().includes(q) ||
        i.periodLabel.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredProofs =
    proofFilter === 'all'
      ? data.paymentSubmissions
      : data.paymentSubmissions.filter((p) => p.status === proofFilter);

  const filteredUsers = data.users.filter((u) => {
    if (u.role === 'super_admin') return false;
    if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
    if (userSearch.trim()) {
      const q = userSearch.toLowerCase();
      return (
        u.name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.userCode || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredCustomers = (data.customers || []).filter((c) => {
    if (customerRestFilter !== 'all' && c.restaurantId !== customerRestFilter) return false;
    if (!customerSearch.trim()) return true;
    const q = customerSearch.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.mobile.toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      c.restaurantName.toLowerCase().includes(q) ||
      (c.lastDeliveryArea || '').toLowerCase().includes(q)
    );
  });

  const filteredLogs = data.activityLogs.filter((l) => {
    if (logRestFilter && l.restaurantId !== logRestFilter) return false;
    if (logActionFilter.trim()) {
      const q = logActionFilter.trim().toLowerCase();
      return (
        l.action.toLowerCase().includes(q) ||
        l.userName.toLowerCase().includes(q) ||
        (l.userCode || '').toLowerCase().includes(q) ||
        (l.newValue || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const cp = data.platformSettings.centralizedPayments;

  const renderSidebarBody = () => (
    <>
      <div className="h-16 px-5 border-b border-[var(--console-divider)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-[12px] bg-[var(--console-accent)] text-white font-bold text-xs flex items-center justify-center shadow-[0_6px_18px_var(--console-accent-glow)]">
            DG
          </div>
          <div>
            <div className="text-sm font-bold text-[var(--console-text)] tracking-tight">DineGrid</div>
            <div className="text-[11px] text-[var(--console-accent)] font-medium">Super Admin Console</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="md:hidden p-1.5 rounded-[12px] text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)] transition-colors"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => navigateTab(item.id)}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-[14px] text-sm font-medium transition-all ${
              tab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
            }`}
          >
            {tab === item.id && <span className={CONSOLE_UI.navIndicator} aria-hidden="true" />}
            <span className="flex items-center gap-2.5 min-w-0">
              {item.icon}
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge ? (
              <span className={`px-1.5 py-0.5 rounded-[8px] text-[10px] font-bold font-mono tabular-nums ${CONSOLE_UI.badgeAccent}`}>
                {item.badge}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      <div className="p-4 border-t border-[var(--console-divider)] space-y-2 shrink-0">
        <button
          type="button"
          onClick={() =>
            runWithLoginGuard(
              () => onOpenStorefront(data.restaurants[0]?.slug || 'karachigrill'),
              true
            )
          }
          className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
        >
          <ExternalLink className="w-3.5 h-3.5 text-[var(--console-accent)]" />
          View Live Storefront
        </button>
        <button
          type="button"
          onClick={() => runWithLoginGuard(() => onLogout(), true)}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-[14px] text-xs font-medium text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out ({user.username})
        </button>
      </div>
    </>
  );

  const activeLayoutStyle: ConsoleLayoutStyle = consoleThemeDraft.layoutStyle || 'sidebar';
  const sidebarCompact = activeLayoutStyle === 'compact';

  return (
    <div className={`${CONSOLE_UI.shell} flex flex-col md:flex-row`}>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-36 -right-36 w-[560px] h-[560px] rounded-full console-ambient-corner blur-3xl z-0"
      />
      {/* Desktop Sticky Sidebar (hidden when Topbar navigation layout is selected) */}
      {activeLayoutStyle !== 'topbar' && (
        <aside
          className={`hidden md:flex ${
            sidebarCompact ? 'md:w-52' : 'md:w-64'
          } md:sticky md:top-0 md:h-screen relative z-20 ${CONSOLE_UI.sidebar}`}
        >
          {renderSidebarBody()}
        </aside>
      )}

      {/* Mobile Drawer Navigation */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setMobileMenuOpen(false)}
            className={CONSOLE_UI.drawerBackdrop}
          >
            <motion.aside
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className={CONSOLE_UI.drawerPanel}
            >
              {renderSidebarBody()}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        <header className={CONSOLE_UI.topbar}>
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className={`${activeLayoutStyle === 'topbar' ? 'inline-flex' : 'md:hidden'} p-2 -ml-1 ${CONSOLE_UI.btnSecondary}`}
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[var(--console-muted)] truncate">
              <span className="hidden sm:inline">Platform Control</span>
              <span className="hidden sm:inline mx-2 text-[var(--console-glass-border)]">/</span>
              <span className="font-semibold text-[var(--console-text)]">
                {navItems.find((n) => n.id === effectiveTab)?.label}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {(data.maintenanceInfo?.active || data.platformSettings.maintenanceMode) && (
              <span className={`hidden sm:inline px-2.5 py-1 rounded-[10px] text-xs font-semibold ${CONSOLE_UI.badgeDanger}`}>
                Maintenance Mode Active
              </span>
            )}
            <div className="hidden sm:flex items-center gap-2.5 px-3 py-1.5 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]">
              <div className="w-7 h-7 rounded-[10px] bg-[var(--console-accent)] text-white text-xs font-bold flex items-center justify-center shrink-0">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="leading-tight">
                <div className="text-xs font-semibold text-[var(--console-text)]">{user.name}</div>
                <div className="text-[10px] font-mono text-[var(--console-muted)]">
                  ID: {user.userCode}
                </div>
              </div>
            </div>
            {canRestCreate && (
              <button
                type="button"
                onClick={() => navigateTab('restaurants', () => setShowNewRestModal(true))}
                className={`inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${CONSOLE_UI.btnPrimary}`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New Restaurant</span>
                <span className="sm:hidden">New</span>
              </button>
            )}
          </div>
        </header>

        {activeLayoutStyle === 'topbar' && (
          <nav className="hidden md:flex items-center gap-1 px-4 sm:px-6 lg:px-8 py-2 bg-[var(--console-surface)] border-b border-[var(--console-glass-border)] overflow-x-auto no-scrollbar">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  tab === item.id
                    ? 'bg-[var(--console-accent)] text-white'
                    : 'text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)] hover:text-[var(--console-text)]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        )}

        <main className={`p-4 sm:p-6 lg:p-8 ${tab === 'login_page' ? 'max-w-7xl' : 'max-w-6xl'} w-full space-y-6`}>
          <AnimatePresence>
            {feedback && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className={`px-4 py-3 ${CONSOLE_UI.cardSm} border-[var(--console-accent-border)] text-[var(--console-text)] text-xs font-medium flex items-center justify-between gap-3`}
              >
                <span>{feedback}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="text-[var(--console-muted)] hover:text-[var(--console-text)] shrink-0"
                  aria-label="Dismiss message"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* One-Time Password Reveal Banner */}
          {issuedCreds.length > 0 && (
            <div className="bg-[var(--console-warning-soft)] border border-[var(--console-warning-border)] rounded-[20px] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[var(--console-warning-text)]">
                    One-Time Credentials (Shown Once Only)
                  </h3>
                  <p className="text-xs text-[var(--console-warning-text)]">
                    Copy and share with the restaurant. Users must enter this temporary password and
                    set a new one on their first login.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIssuedCreds([])}
                  className="text-xs font-semibold text-[var(--console-warning-text)] underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
              <div className="divide-y divide-[var(--console-warning-border)] bg-[var(--console-glass)] backdrop-blur-[24px] rounded-lg border border-[var(--console-warning-border)]">
                {issuedCreds.map((c, idx) => (
                  <div
                    key={idx}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <strong className="text-[var(--console-text)]">{c.role}</strong>
                      {c.branch ? ` (${c.branch})` : ''} — {c.name} · Username:{' '}
                      <code className="font-mono font-bold text-[var(--console-text)]">{c.username}</code>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="px-2 py-0.5 rounded bg-[var(--console-warning-soft)] font-mono font-bold text-[var(--console-text)]">
                        {c.password}
                      </code>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard?.writeText(c.password)}
                        className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                        title="Copy password"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={effectiveTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-6"
            >
              {/* TAB 1: MODERN ORANGE & BLACK DASHBOARD */}
              {effectiveTab === 'dashboard' && (
                <div className="space-y-6">
                  {/* Top Banner Summary */}
                  <div className={`${CONSOLE_UI.cardLg} text-[var(--console-text)] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
                    <div>
                      <div className="text-xs font-semibold text-[var(--console-accent)] uppercase tracking-wider">
                        Executive Platform Overview
                      </div>
                      <h1 className="text-xl sm:text-2xl font-bold tracking-tight mt-1">
                        Multi-Tenant Operations &amp; Revenue
                      </h1>
                      <p className="text-xs text-[var(--console-muted)] mt-1">
                        {data.kpis.totalRestaurants} restaurants · {data.kpis.totalBranches} branches ·{' '}
                        {data.kpis.liveOrdersCount ?? 0} live orders in progress
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTab('reports')}
                        className={`px-3.5 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                      >
                        Search All Orders
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('customers')}
                        className={`px-3.5 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                      >
                        Customer Exports
                      </button>
                    </div>
                  </div>

                  {/* KPI Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className={`${CONSOLE_UI.cardSm} border-t-4 border-t-[var(--console-accent)] p-5`}>
                      <div className="text-xs font-medium text-[var(--console-muted)]">Restaurants &amp; Branches</div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-1.5 tabular-nums">
                        {data.kpis.totalRestaurants} / {data.kpis.totalBranches}
                      </div>
                      <div className="text-xs text-[var(--console-muted)] mt-1">
                        {data.kpis.suspendedAccountsCount} suspended account(s)
                      </div>
                    </div>
                    <div className={`${CONSOLE_UI.cardSm} border-t-4 border-t-[var(--console-text)] p-5`}>
                      <div className="text-xs font-medium text-[var(--console-muted)]">This Month&apos;s Sales (All Channels)</div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-1.5 tabular-nums">
                        {formatPKRCode(data.kpis.thisMonthSales)}
                      </div>
                      <div className="text-xs text-[var(--console-muted)] mt-1 font-mono tabular-nums">
                        Dine-in {formatPKR(data.kpis.dineInSalesTotal ?? 0)} · Web {formatPKR(data.kpis.websiteSalesTotal ?? 0)} · POS {formatPKR(data.kpis.posSalesTotal ?? 0)}
                      </div>
                    </div>
                    <div className={`${CONSOLE_UI.cardSm} border-t-4 border-t-[var(--console-accent)] p-5`}>
                      <div className="text-xs font-medium text-[var(--console-muted)]">
                        Platform Revenue (Sub + Per-Order + Comm.)
                      </div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-accent)] mt-1.5 tabular-nums">
                        {formatPKRCode(data.kpis.thisMonthPlatformRevenue ?? data.kpis.thisMonthCommission)}
                      </div>
                      <div className="text-xs text-[var(--console-muted)] mt-1 font-mono tabular-nums">
                        Sub {formatPKR(data.kpis.thisMonthSubscriptionFees ?? 0)} · Per-Order {formatPKR(data.kpis.thisMonthOrderServiceFee ?? 0)} · Comm {formatPKR(data.kpis.thisMonthCommission)}
                      </div>
                    </div>
                    <div className={`${CONSOLE_UI.cardSm} border-t-4 border-t-[#D4D4D8] p-5`}>
                      <div className="text-xs font-medium text-[var(--console-muted)]">Unpaid / Overdue Invoices</div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-danger-text)] mt-1.5 tabular-nums">
                        {data.kpis.unpaidInvoicesCount} / {data.kpis.overdueInvoicesCount}
                      </div>
                      <div className="text-xs text-[var(--console-muted)] mt-1 font-mono tabular-nums">
                        {formatPKRCode(data.kpis.unpaidAmount + data.kpis.overdueAmount)} pending
                      </div>
                    </div>
                  </div>

                  {/* Analytical Charts Grid (Balanced non-overlapping cards) */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                    <div className={`xl:col-span-7 ${CONSOLE_UI.cardSm} p-5 min-w-0`}>
                      <BarSeriesChart
                        title="Restaurant Revenue Comparison"
                        subtitle="Collected non-rejected order volume by tenant"
                        data={(data.charts?.restaurantSalesBreakdown || []).map((r) => ({
                          label: r.name,
                          value: r.revenue,
                          subLabel: `(${r.ordersCount} orders)`,
                        }))}
                        valueFormatter={(v) => formatPKRCode(v)}
                      />
                    </div>
                    <div className={`xl:col-span-5 ${CONSOLE_UI.cardSm} p-5 min-w-0`}>
                      <PieDonutChart
                        title="Order Status Mix"
                        subtitle="Live active vs fulfilled vs rejected orders"
                        centerLabel="Orders"
                        data={(data.charts?.orderStatusBreakdown || []).map((s) => ({
                          label: s.label,
                          value: s.value,
                        }))}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {(data.charts?.sourceSplit || []).length > 0 && (
                      <div className={`${CONSOLE_UI.cardSm} p-5 min-w-0`}>
                        <PieDonutChart
                          title="Website vs Built-in POS"
                          subtitle="Revenue contribution by ordering channel"
                          data={(data.charts?.sourceSplit || []).map((s) => ({
                            label: s.label,
                            value: s.value,
                          }))}
                          valueFormatter={(v) => formatPKR(v)}
                        />
                      </div>
                    )}
                    <div className={`${CONSOLE_UI.cardSm} p-5 min-w-0 ${(data.charts?.sourceSplit || []).length === 0 ? 'md:col-span-2' : ''}`}>
                      <PieDonutChart
                        title="Payment Collection Split"
                        subtitle="PKR revenue across payment channels"
                        data={(data.charts?.paymentMethodSplit || []).map((s) => ({
                          label: s.label,
                          value: s.value,
                        }))}
                        valueFormatter={(v) => formatPKR(v)}
                      />
                    </div>
                  </div>

                  {/* Recent Platform Orders (Clickable Order #s) */}
                  {(data.recentOrders || []).length > 0 && (
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-bold text-[var(--console-text)]">Recent Platform Orders</h2>
                          <p className="text-xs text-[var(--console-muted)]">
                            Click any order number to inspect full customer details, delivery area,
                            and item breakdown.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTab('reports')}
                          className="text-xs font-semibold text-[var(--console-accent)] hover:underline"
                        >
                          Advanced Order Search →
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--console-glass-border)] text-[var(--console-muted)]">
                              <th className="py-2 pr-3 font-semibold">Order #</th>
                              <th className="py-2 px-3 font-semibold">Restaurant / Branch</th>
                              <th className="py-2 px-3 font-semibold">Customer</th>
                              <th className="py-2 px-3 font-semibold">Status</th>
                              <th className="py-2 pl-3 font-semibold text-right">Final Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--console-divider)]">
                            {(data.recentOrders || []).slice(0, 8).map((o) => (
                              <tr key={o.id} className="hover:bg-[var(--console-accent-soft)]/40">
                                <td className="py-2.5 pr-3">
                                  <OrderNumberLink
                                    orderId={o.id}
                                    orderNumber={o.orderNumber}
                                    onSelect={setSelectedOrderId}
                                  />
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className="font-semibold text-[var(--console-text)]">{o.restaurantName}</span>{' '}
                                  <span className="text-[var(--console-muted)]">· {o.branchName}</span>
                                </td>
                                <td className="py-2.5 px-3">
                                  {o.customer.fullName}{' '}
                                  <span className="font-mono text-[var(--console-muted)]">({o.customer.mobile})</span>
                                </td>
                                <td className="py-2.5 px-3 font-medium text-[var(--console-text)]/85">
                                  {formatOrderStatusLabel(o.status)}
                                </td>
                                <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums text-[var(--console-text)]">
                                  {formatPKR(o.finalTotal)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Quick Order Number Lookup */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5">
                    <h2 className="text-sm font-bold text-[var(--console-text)] mb-3">
                      Quick Order Number Lookup
                    </h2>
                    <form onSubmit={handleOrderLookup} className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={searchRestId}
                        onChange={(e) => setSearchRestId(e.target.value)}
                        className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] text-xs bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                      >
                        <option value="all">All Restaurants</option>
                        {data.restaurants.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <div className="relative flex-1 min-w-0">
                        <Search className="w-4 h-4 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchOrderNum}
                          onChange={(e) => setSearchOrderNum(e.target.value)}
                          placeholder="Order # e.g. A-000575, customer name, or mobile..."
                          className="w-full h-9 pl-9 pr-3 rounded-[16px] border border-[var(--console-glass-border)] text-xs font-mono placeholder:text-[var(--console-muted)]"
                        />
                      </div>
                      <button
                        type="submit"
                        className={`px-4 h-9 text-xs font-semibold shrink-0 ${CONSOLE_UI.btnPrimary}`}
                      >
                        Find Order
                      </button>
                    </form>

                    {searchResults.length > 0 && (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--console-glass-border)] text-[var(--console-muted)]">
                              <th className="py-2 pr-3">Order #</th>
                              <th className="py-2 px-3">Restaurant / Branch</th>
                              <th className="py-2 px-3">Customer</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3 text-right">Final</th>
                              <th className="py-2 pl-3 text-right">Manage</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--console-divider)]">
                            {searchResults.map((o) => (
                              <tr key={o.id}>
                                <td className="py-2.5 pr-3">
                                  <OrderNumberLink
                                    orderId={o.id}
                                    orderNumber={o.orderNumber}
                                    onSelect={setSelectedOrderId}
                                  />
                                </td>
                                <td className="py-2.5 px-3">
                                  {o.restaurantName || ''} · {o.branchName || ''}
                                </td>
                                <td className="py-2.5 px-3">
                                  {o.customer.fullName} ({o.customer.mobile})
                                </td>
                                <td className="py-2.5 px-3">{formatOrderStatusLabel(o.status)}</td>
                                <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                                  {formatPKR(o.finalTotal)}
                                </td>
                                <td className="py-2.5 pl-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        title: `Archive order ${o.orderNumber}?`,
                                        description:
                                          'Super Admin soft-archive removes this order from active operational feeds while retaining ledger audit logs.',
                                        confirmLabel: 'Archive Order',
                                        tone: 'danger',
                                        onConfirm: async () => {
                                          await apiRequest(`/api/super/orders/${o.id}`, {
                                            method: 'DELETE',
                                          });
                                          setSearchResults((prev) =>
                                            prev.filter((row) => row.id !== o.id)
                                          );
                                          flash(`Order ${o.orderNumber} archived.`);
                                          await loadOverview();
                                        },
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--console-danger-border)] text-[var(--console-danger-text)] font-semibold hover:bg-[var(--console-danger-soft)]"
                                  >
                                    <Trash2 className="w-3 h-3" /> Archive
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: REPORTS + CROSS-RESTAURANT LIVE/PAST ORDER SEARCH */}
              {effectiveTab === 'reports' && (
                <div className="space-y-6">
                  {/* Cross-Restaurant Order Search (Live & Historical) */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-[var(--console-text)]">
                          Cross-Restaurant Live &amp; Historical Order Search
                        </h2>
                        <p className="text-xs text-[var(--console-muted)]">
                          Search orders across all restaurants or a specific restaurant by order #,
                          customer name/phone, live vs completed status, and date range.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={loadCrossRestaurantOrders}
                        disabled={repOrderLoading}
                        className={`self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${repOrderLoading ? 'animate-spin' : ''}`} />
                        Search Orders
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                      <select
                        value={repSearchRestId}
                        onChange={(e) => setRepSearchRestId(e.target.value)}
                        className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-semibold placeholder:text-[var(--console-muted)]"
                      >
                        <option value="all">All Restaurants</option>
                        {data.restaurants.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={repSearchQuery}
                          onChange={(e) => setRepSearchQuery(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && loadCrossRestaurantOrders()}
                          placeholder="Order #, customer name or phone..."
                          className="w-full h-9 pl-8 pr-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                        />
                      </div>

                      <select
                        value={repSearchStatus}
                        onChange={(e) =>
                          setRepSearchStatus(e.target.value as 'all' | 'live' | 'past' | OrderStatus)
                        }
                        className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                      >
                        <option value="all">All Statuses</option>
                        <option value="live">Live / In Progress</option>
                        <option value="past">Past / Completed / Rejected</option>
                        <option value="received">Received</option>
                        <option value="accepted">Accepted</option>
                        <option value="preparing">Preparation (KDS)</option>
                        <option value="ready">Ready</option>
                        <option value="out_for_delivery">Out for Delivery</option>
                        <option value="delivered">Delivered</option>
                        <option value="completed">Completed</option>
                        <option value="rejected">Rejected</option>
                      </select>

                      <input
                        type="date"
                        value={repSearchFrom}
                        onChange={(e) => setRepSearchFrom(e.target.value)}
                        aria-label="Order search from date"
                        className="h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                      />
                      <input
                        type="date"
                        value={repSearchTo}
                        onChange={(e) => setRepSearchTo(e.target.value)}
                        aria-label="Order search to date"
                        className="h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                      />
                    </div>

                    {repOrderResults.length === 0 ? (
                      <div className="text-xs text-[var(--console-muted)] py-5 text-center border border-dashed border-[var(--console-glass-border)] rounded-lg">
                        No matching orders found for the current filters.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-glass)] text-[var(--console-muted)]">
                              <th className="py-2.5 px-3 font-semibold">Order #</th>
                              <th className="py-2.5 px-3 font-semibold">Restaurant / Branch</th>
                              <th className="py-2.5 px-3 font-semibold">Customer</th>
                              <th className="py-2.5 px-3 font-semibold">Date &amp; Time</th>
                              <th className="py-2.5 px-3 font-semibold">Status</th>
                              <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--console-divider)]">
                            {repOrderResults.map((o) => {
                              const isLive = !['delivered', 'completed', 'rejected'].includes(o.status);
                              return (
                                <tr key={o.id} className="hover:bg-[var(--console-accent-soft)]/40">
                                  <td className="py-2.5 px-3">
                                    <OrderNumberLink
                                      orderId={o.id}
                                      orderNumber={o.orderNumber}
                                      onSelect={setSelectedOrderId}
                                    />
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <span className="font-semibold text-[var(--console-text)]">
                                      {o.restaurantName}
                                    </span>{' '}
                                    <span className="text-[var(--console-muted)]">/ {o.branchName}</span>
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div>{o.customer.fullName}</div>
                                    <div className="font-mono text-[11px] text-[var(--console-muted)]">
                                      {o.customer.mobile}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-[var(--console-muted)]">
                                    {formatDateTime(o.createdAt)}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <span
                                      className={`inline-flex px-2 py-0.5 rounded font-semibold ${
                                        o.status === 'rejected'
                                          ? 'bg-[var(--console-danger-soft)] text-[var(--console-danger-text)]'
                                          : isLive
                                            ? 'bg-[var(--console-accent-soft)] text-[var(--console-accent)]'
                                            : 'bg-[var(--console-success-soft)] text-[var(--console-success-text)]'
                                      }`}
                                    >
                                      {formatOrderStatusLabel(o.status)}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                                    {formatPKR(o.finalTotal)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Per-Restaurant Performance Report */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-[var(--console-text)]">
                          Individual Restaurant Performance Report
                        </h2>
                        <p className="text-xs text-[var(--console-muted)]">
                          Select any registered restaurant to inspect isolated sales, best-selling
                          items, customer behavior, and billing breakdown.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!reportRestId || reportLoading}
                        onClick={() => loadRestaurantReport(reportRestId, reportFrom, reportTo)}
                        className="self-start inline-flex items-center gap-1.5 px-3 py-2 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] text-xs font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)] disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${reportLoading ? 'animate-spin' : ''}`} />
                        Refresh Report
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={reportRestSearch}
                          onChange={(e) => setReportRestSearch(e.target.value)}
                          placeholder="Filter restaurant dropdown..."
                          className="w-full h-9 pl-8 pr-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                        />
                      </div>
                      <select
                        value={reportRestId}
                        onChange={(e) => setReportRestId(e.target.value)}
                        className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-semibold text-[var(--console-text)] placeholder:text-[var(--console-muted)]"
                      >
                        {filteredReportRestaurants.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.slug})
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[var(--console-muted)] shrink-0" />
                        <input
                          type="date"
                          value={reportFrom}
                          onChange={(e) => setReportFrom(e.target.value)}
                          aria-label="From date"
                          className="flex-1 h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="date"
                          value={reportTo}
                          onChange={(e) => setReportTo(e.target.value)}
                          aria-label="To date"
                          className="flex-1 h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                        />
                        {(reportFrom || reportTo) && (
                          <button
                            type="button"
                            onClick={() => {
                              setReportFrom('');
                              setReportTo('');
                            }}
                            className="px-2.5 h-9 rounded-[16px] border border-[var(--console-glass-border)] text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)] shrink-0"
                          >
                            All
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {reportError && (
                    <div className="rounded-[20px] border border-[var(--console-danger-border)] bg-[var(--console-danger-soft)] p-4 text-xs text-[var(--console-danger-text)]">
                      {reportError}
                    </div>
                  )}

                  {reportLoading && !reportData ? (
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-10 flex items-center justify-center gap-2 text-sm text-[var(--console-muted)]">
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--console-accent)]" />
                      Generating restaurant report...
                    </div>
                  ) : reportData ? (
                    <div className="space-y-6">
                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-bold text-[var(--console-text)]">
                              {reportData.restaurantName}
                            </h3>
                            <span className="font-mono text-xs text-[var(--console-muted)]">
                              /{reportData.slug}
                            </span>
                            {reportData.suspended ? (
                              <span className="px-2 py-0.5 rounded bg-[var(--console-danger-soft)] text-[var(--console-danger-text)] text-[11px] font-semibold">
                                Account Suspended
                              </span>
                            ) : reportData.orderingEnabled ? (
                              <span className="px-2 py-0.5 rounded bg-[var(--console-success-soft)] text-[var(--console-success-text)] text-[11px] font-semibold">
                                Ordering Active
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-[var(--console-warning-soft)] text-[var(--console-warning-text)] text-[11px] font-semibold">
                                Ordering Disabled
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[var(--console-muted)] mt-1">
                            Onboarded {formatDateOnly(reportData.activatedAt)} · Window:{' '}
                            <span className="font-mono font-medium text-[var(--console-text)]/85">
                              {reportData.fromDate} → {reportData.toDate}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4">
                          <div className="text-xs text-[var(--console-muted)]">Total Sales Revenue</div>
                          <div className="text-xl font-mono font-bold text-[var(--console-text)] mt-1 tabular-nums">
                            {formatPKRCode(reportData.totalSalesRevenue)}
                          </div>
                          <div className="text-[11px] text-[var(--console-muted)] mt-1 font-mono tabular-nums">
                            Pre-discount: {formatPKR(reportData.preDiscountRevenue)}
                          </div>
                        </div>
                        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4">
                          <div className="text-xs text-[var(--console-muted)]">Total Orders</div>
                          <div className="text-xl font-mono font-bold text-[var(--console-text)] mt-1 tabular-nums">
                            {reportData.totalOrders}
                          </div>
                          <div className="text-[11px] text-[var(--console-muted)] mt-1 tabular-nums">
                            {reportData.completedOrders} completed · {reportData.pendingOrders}{' '}
                            active · {reportData.cancelledOrders} cancelled
                          </div>
                        </div>
                        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4">
                          <div className="text-xs text-[var(--console-muted)]">Average Order Value</div>
                          <div className="text-xl font-mono font-bold text-[var(--console-accent)] mt-1 tabular-nums">
                            {formatPKRCode(reportData.averageOrderValue)}
                          </div>
                          <div className="text-[11px] text-[var(--console-muted)] mt-1">
                            Excluding rejected orders
                          </div>
                        </div>
                        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4">
                          <div className="text-xs text-[var(--console-muted)]">Customer Reach</div>
                          <div className="text-xl font-mono font-bold text-[var(--console-text)] mt-1 tabular-nums">
                            {reportData.customerStats.uniqueCustomers} Unique
                          </div>
                          <div className="text-[11px] text-[var(--console-muted)] mt-1 tabular-nums">
                            {reportData.customerStats.repeatCustomers} repeat customer(s)
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-3">
                          <h4 className="text-sm font-bold text-[var(--console-text)]">Best-Selling Items</h4>
                          {reportData.bestSellingItems.length === 0 ? (
                            <p className="text-xs text-[var(--console-muted)] py-4">
                              No item sales recorded in this date range.
                            </p>
                          ) : (
                            <div className="divide-y divide-[var(--console-divider)] text-xs">
                              {reportData.bestSellingItems.map((item, idx) => (
                                <div
                                  key={`${item.itemId}-${idx}`}
                                  className="py-2.5 flex items-center justify-between gap-3"
                                >
                                  <div className="min-w-0">
                                    <span className="font-mono text-[var(--console-accent)] font-bold mr-2">
                                      #{idx + 1}
                                    </span>
                                    <span className="font-semibold text-[var(--console-text)]">{item.name}</span>
                                  </div>
                                  <div className="text-right shrink-0 font-mono tabular-nums">
                                    <span className="font-bold text-[var(--console-text)]">
                                      {item.quantity} sold
                                    </span>
                                    <span className="text-[var(--console-muted)] ml-2">
                                      ({formatPKR(item.revenue)})
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-3">
                          <h4 className="text-sm font-bold text-[var(--console-text)]">
                            Channel Split, Payment Mix &amp; Subscription Billing
                          </h4>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                            <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                              <div className="text-[var(--console-muted)]">Website Orders</div>
                              <div className="font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.websiteSalesTotal ?? 0)}
                              </div>
                              <div className="text-[11px] text-[var(--console-muted)] font-mono">
                                {reportData.websiteOrdersCount ?? 0} order(s)
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                              <div className="text-[var(--console-muted)]">Built-in POS</div>
                              <div className="font-mono font-bold text-[var(--console-accent)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.posSalesTotal ?? 0)}
                              </div>
                              <div className="text-[11px] text-[var(--console-muted)] font-mono">
                                {reportData.posOrdersCount ?? 0} order(s)
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                              <div className="text-[var(--console-muted)]">Refunded Orders</div>
                              <div className="font-mono font-bold text-[var(--console-danger-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.refundedAmount ?? 0)}
                              </div>
                              <div className="text-[11px] text-[var(--console-muted)] font-mono">
                                {reportData.refundedOrdersCount ?? 0} refunded
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                              <div className="text-[var(--console-muted)]">In-Store Cash</div>
                              <div className="font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.paymentInfo.cashInStoreAmount ?? 0)}
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                              <div className="text-[var(--console-muted)]">Cash on Delivery</div>
                              <div className="font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.paymentInfo.cashOnDeliveryAmount)}
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                              <div className="text-[var(--console-muted)]">Card / QR / Bank</div>
                              <div className="font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(
                                  (reportData.paymentInfo.cardAmount ?? 0) +
                                    (reportData.paymentInfo.qrAmount ?? 0) +
                                    (reportData.paymentInfo.bankTransferAmount ?? 0) +
                                    reportData.paymentInfo.onlinePaymentAmount
                                )}
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-success-soft)]/70 border border-[var(--console-success-border)]">
                              <div className="text-[var(--console-success-text)]">Platform Invoices Paid</div>
                              <div className="font-mono font-bold text-[var(--console-success-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.paymentInfo.paidInvoicesTotal)}
                              </div>
                            </div>
                            <div className="p-3 rounded-lg bg-[var(--console-warning-soft)]/70 border border-[var(--console-warning-border)]">
                              <div className="text-[var(--console-warning-text)]">Unpaid / Overdue Invoices</div>
                              <div className="font-mono font-bold text-[var(--console-warning-text)] mt-0.5 tabular-nums">
                                {formatPKRCode(reportData.paymentInfo.unpaidInvoicesTotal)}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {/* TAB: ORDER TRANSACTION UUIDs (SUPER ADMIN ONLY) */}
              {effectiveTab === 'transactions' && (
                <div className="space-y-5">
                  <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-6 space-y-4`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-[var(--console-text)] flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-[var(--console-accent)]" />
                          <span>Order Transaction UUIDs (Super Admin Exclusive)</span>
                        </h2>
                        <p className="text-xs text-[var(--console-muted)] mt-0.5">
                          Search every Website, POS, and Dine-In order by its 36-character UUID, order
                          number, or customer phone. Hidden from tenant roles and customers.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadTransactions()}
                        className={`px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 ${CONSOLE_UI.btnSecondary}`}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${txLoading ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
                      <div className="sm:col-span-2 relative">
                        <Search className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={txQuery}
                          onChange={(e) => setTxQuery(e.target.value)}
                          placeholder="Search 36-char UUID, order #, mobile..."
                          className={`w-full h-9 pl-8 pr-3 ${CONSOLE_UI.input}`}
                        />
                      </div>
                      <select
                        value={txRestFilter}
                        onChange={(e) => setTxRestFilter(e.target.value)}
                        className={`h-9 px-2.5 ${CONSOLE_UI.input}`}
                      >
                        <option value="all">All Restaurants</option>
                        {data.restaurants.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={txOrderTypeFilter}
                        onChange={(e) => setTxOrderTypeFilter(e.target.value)}
                        className={`h-9 px-2.5 ${CONSOLE_UI.input}`}
                      >
                        <option value="all">All Order Types</option>
                        <option value="delivery">Delivery</option>
                        <option value="pickup">Pickup</option>
                        <option value="dine_in">Dine-In</option>
                        <option value="takeaway">Takeaway</option>
                      </select>
                      <select
                        value={txSourceFilter}
                        onChange={(e) => setTxSourceFilter(e.target.value)}
                        className={`h-9 px-2.5 ${CONSOLE_UI.input}`}
                      >
                        <option value="all">All Channels</option>
                        <option value="website">Customer Website</option>
                        <option value="pos">POS Counter</option>
                      </select>
                      <div className="flex gap-1.5">
                        <input
                          type="date"
                          value={txFrom}
                          onChange={(e) => setTxFrom(e.target.value)}
                          className={`w-1/2 h-9 px-2 ${CONSOLE_UI.input}`}
                          title="From Date"
                        />
                        <input
                          type="date"
                          value={txTo}
                          onChange={(e) => setTxTo(e.target.value)}
                          className={`w-1/2 h-9 px-2 ${CONSOLE_UI.input}`}
                          title="To Date"
                        />
                      </div>
                    </div>

                    <div className="text-xs text-[var(--console-muted)]">
                      Showing <span className="font-mono font-semibold text-[var(--console-text)]">{txRows.length}</span> of{' '}
                      <span className="font-mono font-semibold text-[var(--console-text)]">{txTotalMatched}</span> matched records
                    </div>

                    <div className="overflow-x-auto border border-[var(--console-glass-border)] rounded-[16px]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[var(--console-sub-surface)] text-[var(--console-muted)] border-b border-[var(--console-glass-border)]">
                          <tr>
                            <th className="py-2.5 px-3 font-semibold">Transaction UUID</th>
                            <th className="py-2.5 px-3 font-semibold">Order</th>
                            <th className="py-2.5 px-3 font-semibold">Restaurant / Branch</th>
                            <th className="py-2.5 px-3 font-semibold">Channel / Type</th>
                            <th className="py-2.5 px-3 font-semibold">Customer</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                            <th className="py-2.5 px-3 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--console-divider)] bg-[var(--console-surface)]">
                          {txRows.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-8 text-center text-[var(--console-muted)]">
                                {txLoading ? 'Loading transaction ledger...' : 'No matching transactions found.'}
                              </td>
                            </tr>
                          ) : (
                            txRows.map((row) => (
                              <tr key={row.id} className="hover:bg-[var(--console-sub-surface)]/60">
                                <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-semibold text-[var(--console-text)]">
                                      {row.transactionUuid || 'Pending UUID'}
                                    </span>
                                    {row.transactionUuid && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          navigator.clipboard?.writeText(row.transactionUuid || '');
                                          setCopiedTxUuid(row.id);
                                          setTimeout(() => setCopiedTxUuid((c) => (c === row.id ? null : c)), 1500);
                                        }}
                                        className="p-1 rounded hover:bg-[var(--console-glass-hover)] text-[var(--console-muted)] hover:text-[var(--console-text)]"
                                        title="Copy Transaction UUID"
                                      >
                                        {copiedTxUuid === row.id ? (
                                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <OrderNumberLink
                                    orderId={row.id}
                                    orderNumber={row.orderNumber}
                                    onSelect={setSelectedOrderId}
                                  />
                                  <div className="text-[11px] text-[var(--console-muted)]">
                                    {formatDateTime(row.createdAt)}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-medium text-[var(--console-text)]">
                                    {row.restaurantName || row.restaurantId}
                                  </div>
                                  <div className="text-[11px] text-[var(--console-muted)]">
                                    {row.branchName || row.branchId}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span className="font-semibold text-[var(--console-text)] uppercase text-[11px]">
                                    {row.source || 'website'}
                                  </span>
                                  <div className="text-[11px] text-[var(--console-muted)] capitalize">
                                    {row.orderType.replace('_', ' ')}
                                    {row.tableNumber ? ` · T${row.tableNumber}` : ''}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="text-[var(--console-text)]">{row.customer.fullName}</div>
                                  <div className="text-[11px] font-mono text-[var(--console-muted)]">
                                    {row.customer.mobile}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                                  {formatPKR(row.finalTotal)}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-medium ${CONSOLE_UI.badgeNeutral}`}>
                                    {formatOrderStatusLabel(row.status)}
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: RESTAURANTS + APPEARANCE STUDIO + PERMISSIONS + TAXES & AREA FEES */}
              {effectiveTab === 'restaurants' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Restaurant List */}
                  <div className="lg:col-span-4 bg-[var(--console-surface)] border border-[var(--console-glass-border)] rounded-[20px] overflow-hidden shadow-[0_2px_10px_rgba(24,24,27,0.04)]">
                    <div className="px-4 py-3.5 border-b border-[var(--console-glass-border)] flex items-center justify-between bg-[var(--console-sub-surface)] text-[var(--console-text)]">
                      <span className="text-xs font-bold">
                        Tenants ({data.restaurants.length})
                      </span>
                      {canRestCreate && (
                        <button
                          type="button"
                          onClick={() => setShowNewRestModal(true)}
                          className="text-xs font-semibold text-[var(--console-accent)] hover:underline"
                        >
                          + Add New
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-[var(--console-divider)]">
                      {data.restaurants.map((r) => {
                        const count = data.branches.filter((b) => b.restaurantId === r.id).length;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setSelectedRestId(r.id)}
                            className={`w-full text-left px-4 py-3.5 transition-colors border-l-4 ${
                              selectedRestId === r.id
                                ? 'bg-[var(--console-accent-soft)]/70 border-l-[var(--console-accent)]'
                                : 'border-l-transparent hover:bg-[var(--console-glass-hover)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-[var(--console-text)]">{r.name}</span>
                              {r.suspended ? (
                                <span className="text-[11px] font-semibold text-[var(--console-danger-text)]">
                                  Suspended
                                </span>
                              ) : r.orderingEnabled ? (
                                <span className="text-[11px] font-semibold text-[var(--console-success-text)]">
                                  Active
                                </span>
                              ) : (
                                <span className="text-[11px] font-semibold text-[var(--console-warning-text)]">
                                  Ordering Off
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[var(--console-muted)] mt-0.5 font-mono">
                              {r.slug}.{data.platformSettings.mainDomain} · {count} branch(es)
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Selected Restaurant Controls */}
                  {selectedRest && (
                    <div className="lg:col-span-8 space-y-6">
                      {/* Account Status & Core Flags */}
                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-lg font-bold text-[var(--console-text)]">
                                {selectedRest.name}
                              </h2>
                              {selectedRest.suspended && (
                                <span className="px-2 py-0.5 rounded bg-[var(--console-danger-soft)] text-[var(--console-danger-text)] text-[11px] font-bold">
                                  Account Suspended
                                </span>
                              )}
                              {!selectedRest.orderingEnabled && (
                                <span className="px-2 py-0.5 rounded bg-[var(--console-warning-soft)] text-[var(--console-warning-text)] text-[11px] font-semibold">
                                  Online Ordering Paused
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[var(--console-muted)] font-mono mt-0.5">
                              https://{selectedRest.slug}.{data.platformSettings.mainDomain}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenStorefront(selectedRest.slug)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[16px] border border-[var(--console-glass-border)] text-xs font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)]"
                            >
                              <ExternalLink className="w-3.5 h-3.5" /> Open Site
                            </button>
                            <button
                              type="button"
                              disabled={!canRestEdit}
                              onClick={() =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  { orderingEnabled: !selectedRest.orderingEnabled },
                                  selectedRest.orderingEnabled
                                    ? `Online ordering disabled for ${selectedRest.name} (website stays browseable).`
                                    : `Online ordering enabled for ${selectedRest.name}.`
                                )
                              }
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border disabled:opacity-50 ${
                                selectedRest.orderingEnabled
                                  ? 'border-[var(--console-warning-border)] bg-[var(--console-warning-soft)] text-[var(--console-warning-text)]'
                                  : 'border-[var(--console-success-border)] bg-[var(--console-success-soft)] text-[var(--console-success-text)]'
                              }`}
                            >
                              {selectedRest.orderingEnabled ? (
                                <>
                                  <PauseCircle className="w-3.5 h-3.5" /> Disable Ordering
                                </>
                              ) : (
                                <>
                                  <PlayCircle className="w-3.5 h-3.5" /> Enable Ordering
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={!canRestEdit}
                              onClick={() =>
                                setConfirmState({
                                  title: selectedRest.suspended
                                    ? `Reactivate ${selectedRest.name}?`
                                    : `Suspend ${selectedRest.name}?`,
                                  description: selectedRest.suspended
                                    ? 'Reactivating clears the suspension banner on the Manager Dashboard and restores access.'
                                    : 'Suspending shows "Account Suspended – Ordering Disabled" on the Manager Dashboard and blocks order submission while keeping the site isolated.',
                                  confirmLabel: selectedRest.suspended
                                    ? 'Reactivate Account'
                                    : 'Suspend Account',
                                  tone: selectedRest.suspended ? 'neutral' : 'danger',
                                  onConfirm: async () => {
                                    await handleToggleRestaurant(
                                      selectedRest.id,
                                      { suspended: !selectedRest.suspended },
                                      selectedRest.suspended
                                        ? `${selectedRest.name} reactivated.`
                                        : `${selectedRest.name} suspended (ordering disabled).`
                                    );
                                  },
                                })
                              }
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                                selectedRest.suspended
                                  ? 'bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)]'
                                  : 'bg-[var(--console-danger-solid)] hover:bg-[var(--console-danger-solid-hover)]'
                              }`}
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              {selectedRest.suspended ? 'Reactivate Account' : 'Suspend Account'}
                            </button>
                            <button
                              type="button"
                              disabled={!canRestDelete}
                              onClick={() =>
                                setConfirmState({
                                  title: `Delete or Archive ${selectedRest.name}?`,
                                  description:
                                    'If this restaurant has existing orders or invoices, it will be soft-archived to retain financial ledgers. Otherwise it will be permanently deleted.',
                                  confirmLabel: 'Proceed',
                                  tone: 'danger',
                                  onConfirm: async () => {
                                    const res = await apiRequest<{ message: string }>(
                                      `/api/super/restaurants/${selectedRest.id}`,
                                      { method: 'DELETE' }
                                    );
                                    flash(res.message);
                                    await loadOverview();
                                    onDataChanged();
                                  },
                                })
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--console-danger-border)] text-[var(--console-danger-text)] text-xs font-semibold hover:bg-[var(--console-danger-soft)] disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete
                            </button>
                          </div>
                        </div>

                        <div className="pt-4 border-t border-[var(--console-glass-border)] flex flex-wrap items-center gap-6 text-xs">
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedRest.bypassOpeningHours}
                              onChange={(e) =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  { bypassOpeningHours: e.target.checked },
                                  'Opening hours test bypass updated.'
                                )
                              }
                            />
                            <span>Bypass Opening Hours (Testing)</span>
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedRest.taxInclusive}
                              onChange={(e) =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  { taxInclusive: e.target.checked },
                                  'Tax display mode updated.'
                                )
                              }
                            />
                            <span>Menu Prices Tax-Inclusive</span>
                          </label>
                          <div className="flex items-center gap-2">
                            <span className="text-[var(--console-muted)]">Billing Cycle Anchor:</span>
                            <input
                              type="date"
                              value={restActivatedDraft}
                              onChange={(e) => setRestActivatedDraft(e.target.value)}
                              className="h-8 px-2 rounded border border-[var(--console-glass-border)] font-mono text-xs placeholder:text-[var(--console-muted)]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  { activatedAt: restActivatedDraft },
                                  `Onboarding activation date updated to ${restActivatedDraft}.`
                                )
                              }
                              className="px-2.5 h-8 rounded-[16px] border border-[var(--console-glass-border)] text-xs font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)]"
                            >
                              Update Date
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Billing Mode & Dynamic Pricing Card */}
                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CreditCard className="w-4 h-4 text-[var(--console-accent)]" />
                            <h3 className="text-sm font-bold text-[var(--console-text)]">
                              Billing Mode &amp; Dynamic Pricing
                            </h3>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--console-accent-soft)] text-[var(--console-accent)] border border-[var(--console-accent-border)]">
                            {billingModeDraft === 'PER_ORDER' ? 'PER_ORDER' : 'SUBSCRIPTION_MONTHLY'}
                          </span>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3 text-xs">
                          <button
                            type="button"
                            disabled={!canRestEdit}
                            onClick={() => setBillingModeDraft('SUBSCRIPTION_MONTHLY')}
                            className={`text-left p-3.5 rounded-xl border transition-colors ${
                              billingModeDraft === 'SUBSCRIPTION_MONTHLY'
                                ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)]'
                                : 'border-[var(--console-glass-border)] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)]'
                            }`}
                          >
                            <div className="font-bold text-[var(--console-text)]">Monthly Subscription</div>
                            <div className="text-[11px] text-[var(--console-muted)] mt-0.5">
                              Custom first branch &amp; additional branch fees + optional Platform Commission (All Orders)
                            </div>
                          </button>

                          <button
                            type="button"
                            disabled={!canRestEdit}
                            onClick={() => setBillingModeDraft('PER_ORDER')}
                            className={`text-left p-3.5 rounded-xl border transition-colors ${
                              billingModeDraft === 'PER_ORDER'
                                ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)]'
                                : 'border-[var(--console-glass-border)] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)]'
                            }`}
                          >
                            <div className="font-bold text-[var(--console-text)]">Per-Order Billing</div>
                            <div className="text-[11px] text-[var(--console-muted)] mt-0.5">
                              Total Orders × Per-Order Fee + optional Sales Commission (Dine-in, Web &amp; POS)
                            </div>
                          </button>
                        </div>

                        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                          {billingModeDraft === 'SUBSCRIPTION_MONTHLY' ? (
                            <>
                              <label>
                                <span className="block font-semibold text-[var(--console-text)] mb-1">
                                  First Branch Fee (PKR/mo)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  disabled={!canRestEdit}
                                  value={firstBranchFeeDraft}
                                  onChange={(e) => setFirstBranchFeeDraft(e.target.value)}
                                  className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                                />
                              </label>
                              <label>
                                <span className="block font-semibold text-[var(--console-text)] mb-1">
                                  Additional Branch Fee (PKR/mo)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  disabled={!canRestEdit}
                                  value={extraBranchFeeDraft}
                                  onChange={(e) => setExtraBranchFeeDraft(e.target.value)}
                                  className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                                />
                              </label>
                            </>
                          ) : (
                            <label className="sm:col-span-2">
                              <span className="block font-semibold text-[var(--console-text)] mb-1">
                                Per-Order Service Fee (PKR / order)
                              </span>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                disabled={!canRestEdit}
                                value={perOrderFeeDraft}
                                onChange={(e) => setPerOrderFeeDraft(e.target.value)}
                                placeholder="e.g. 15 or 12.50"
                                className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                              />
                            </label>
                          )}

                          <label>
                            <span className="block font-semibold text-[var(--console-text)] mb-1">
                              Commission Rate (%)
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={50}
                              step="0.01"
                              disabled={!canRestEdit || !commissionEnabledDraft}
                              value={commissionRatePctDraft}
                              onChange={(e) => setCommissionRatePctDraft(e.target.value)}
                              className={`w-full h-9 px-3 font-mono disabled:opacity-50 ${CONSOLE_UI.input}`}
                            />
                          </label>

                          <label className="flex items-center gap-2 pt-5 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canRestEdit}
                              checked={commissionEnabledDraft}
                              onChange={(e) => setCommissionEnabledDraft(e.target.checked)}
                            />
                            <span className="font-semibold text-[var(--console-text)]">
                              Apply Sales Commission (Dine-in, Web &amp; POS)
                            </span>
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--console-divider)] text-xs">
                          <div className="text-[var(--console-muted)]">
                            {billingModeDraft === 'PER_ORDER' ? (
                              <>
                                Formula: <strong className="text-[var(--console-text)]">Total Orders × PKR {Number(perOrderFeeDraft) || 0}</strong>
                                {commissionEnabledDraft ? (
                                  <> + <strong className="text-[var(--console-text)]">{Number(commissionRatePctDraft) || 0}%</strong> of all sales (Dine-in, Web &amp; POS)</>
                                ) : (
                                  <> (Commission disabled)</>
                                )}
                              </>
                            ) : (
                              <>
                                Formula: <strong className="text-[var(--console-text)]">PKR {Number(firstBranchFeeDraft) || 0}</strong> first branch + <strong className="text-[var(--console-text)]">PKR {Number(extraBranchFeeDraft) || 0}</strong>/extra branch
                                {commissionEnabledDraft ? (
                                  <> + <strong className="text-[var(--console-text)]">{Number(commissionRatePctDraft) || 0}%</strong> of all sales (Dine-in, Web &amp; POS)</>
                                ) : (
                                  <> (Commission disabled)</>
                                )}
                              </>
                            )}
                          </div>
                          {canRestEdit && (
                            <button
                              type="button"
                              disabled={savingBillingCfg}
                              onClick={async () => {
                                setSavingBillingCfg(true);
                                try {
                                  await handleToggleRestaurant(
                                    selectedRest.id,
                                    {
                                      billingMode: billingModeDraft,
                                      firstBranchFee: Math.max(0, Number(firstBranchFeeDraft) || 0),
                                      additionalBranchFee: Math.max(0, Number(extraBranchFeeDraft) || 0),
                                      perOrderFee: Math.max(0, Number(perOrderFeeDraft) || 0),
                                      commissionEnabled: commissionEnabledDraft,
                                      commissionRate:
                                        Math.max(0, Math.min(50, Number(commissionRatePctDraft) || 0)) / 100,
                                    },
                                    `Saved billing configuration (${billingModeDraft}) for ${selectedRest.name}.`
                                  );
                                } finally {
                                  setSavingBillingCfg(false);
                                }
                              }}
                              className={`px-4 h-9 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                            >
                              {savingBillingCfg ? 'Saving...' : 'Save Billing Settings'}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Delegated Boss Permissions Card */}
                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-3">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-[var(--console-accent)]" />
                          <h3 className="text-sm font-bold text-[var(--console-text)]">
                            Restaurant Owner (Boss) Delegated Permissions
                          </h3>
                        </div>
                        <p className="text-xs text-[var(--console-muted)]">
                          Control whether this restaurant&apos;s Boss can modify storefront
                          branding, taxes/area delivery fees, and branch receipt template styles.
                          Super Admin always retains full override control.
                        </p>
                        <div className="grid sm:grid-cols-3 gap-3 text-xs pt-1">
                          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(selectedRest.permissions?.bossCanEditAppearance)}
                              onChange={(e) =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  {
                                    permissions: {
                                      bossCanEditAppearance: e.target.checked,
                                    },
                                  },
                                  `Boss storefront branding permission ${
                                    e.target.checked ? 'granted' : 'revoked'
                                  }.`
                                )
                              }
                            />
                            <div>
                              <div className="font-semibold text-[var(--console-text)]">Edit Website Branding</div>
                              <div className="text-[11px] text-[var(--console-muted)]">
                                Themes, colors &amp; Google Fonts
                              </div>
                            </div>
                          </label>

                          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(selectedRest.permissions?.bossCanEditTaxAndDelivery)}
                              onChange={(e) =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  {
                                    permissions: {
                                      bossCanEditTaxAndDelivery: e.target.checked,
                                    },
                                  },
                                  `Boss tax & delivery charge permission ${
                                    e.target.checked ? 'granted' : 'revoked'
                                  }.`
                                )
                              }
                            />
                            <div>
                              <div className="font-semibold text-[var(--console-text)]">Edit Taxes &amp; Areas</div>
                              <div className="text-[11px] text-[var(--console-muted)]">
                                COD/Online tax % &amp; zone fees
                              </div>
                            </div>
                          </label>

                          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(
                                selectedRest.permissions?.bossCanSelectReceiptTemplate
                              )}
                              onChange={(e) =>
                                handleToggleRestaurant(
                                  selectedRest.id,
                                  {
                                    permissions: {
                                      bossCanSelectReceiptTemplate: e.target.checked,
                                    },
                                  },
                                  `Boss receipt template selector ${
                                    e.target.checked ? 'enabled' : 'locked'
                                  }.`
                                )
                              }
                            />
                            <div>
                              <div className="font-semibold text-[var(--console-text)]">Select Receipt Layout</div>
                              <div className="text-[11px] text-[var(--console-muted)]">
                                Layout only (header/logo locked)
                              </div>
                            </div>
                          </label>
                        </div>

                        {/* Optional Platform Modules (Controlled Strictly by Super Admin) */}
                        <div className="pt-3 border-t border-[var(--console-glass-border)]">
                          <div className="text-xs font-semibold text-[var(--console-text)] mb-2">
                            Optional Feature Modules (Off / Enabled per Restaurant)
                          </div>
                          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                            <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                disabled={!canRestEdit}
                                checked={selectedRest.permissions?.posModuleEnabled !== false}
                                onChange={(e) =>
                                  handleToggleRestaurant(
                                    selectedRest.id,
                                    {
                                      permissions: {
                                        posModuleEnabled: e.target.checked,
                                      },
                                    },
                                    `Built-in POS Module ${
                                      e.target.checked ? 'enabled' : 'disabled'
                                    } for ${selectedRest.name}.`
                                  )
                                }
                              />
                              <div>
                                <div className="font-semibold text-[var(--console-text)]">Built-in POS System</div>
                                <div className="text-[11px] text-[var(--console-muted)]">
                                  POS Terminal, separate POS menu &amp; cashier billing
                                </div>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                disabled={!canRestEdit}
                                checked={Boolean(selectedRest.dineInEnabled)}
                                onChange={(e) =>
                                  handleToggleRestaurant(
                                    selectedRest.id,
                                    { dineInEnabled: e.target.checked },
                                    `Dine-In ordering ${e.target.checked ? 'enabled' : 'disabled'}.`
                                  )
                                }
                              />
                              <div>
                                <div className="font-semibold text-[var(--console-text)]">Dine-In Table Ordering</div>
                                <div className="text-[11px] text-[var(--console-muted)]">QR table menu & dine-in orders</div>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                disabled={!canRestEdit}
                                checked={Boolean(selectedRest.permissions?.reservationModuleEnabled)}
                                onChange={(e) =>
                                  handleToggleRestaurant(
                                    selectedRest.id,
                                    {
                                      permissions: {
                                        reservationModuleEnabled: e.target.checked,
                                      },
                                    },
                                    `Reservation Module ${
                                      e.target.checked ? 'enabled' : 'disabled'
                                    } for ${selectedRest.name}.`
                                  )
                                }
                              />
                              <div>
                                <div className="font-semibold text-[var(--console-text)]">Table Reservation Module</div>
                                <div className="text-[11px] text-[var(--console-muted)]">
                                  Floors, table bookings & conflict blocking
                                </div>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] cursor-pointer">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                disabled={!canRestEdit}
                                checked={selectedRest.permissions?.loyaltyModuleEnabled !== false}
                                onChange={(e) =>
                                  handleToggleRestaurant(
                                    selectedRest.id,
                                    {
                                      permissions: {
                                        loyaltyModuleEnabled: e.target.checked,
                                      },
                                    },
                                    `Loyalty Program Module ${
                                      e.target.checked ? 'enabled' : 'disabled'
                                    } for ${selectedRest.name}.`
                                  )
                                }
                              />
                              <div>
                                <div className="font-semibold text-[var(--console-text)]">Loyalty Program Module</div>
                                <div className="text-[11px] text-[var(--console-muted)]">
                                  Campaign rewards & single-use redemption
                                </div>
                              </div>
                            </label>
                          </div>
                        </div>
                      </div>

                      {/* Branches: Rates + Differential Taxes + Area-Wise Delivery Charges */}
                      <div className={`${CONSOLE_UI.cardSm} overflow-hidden`}>
                        <div className="px-5 py-3.5 border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] flex items-center justify-between gap-3">
                          <span className="text-sm font-bold text-[var(--console-text)]">
                            Branches, Taxes (COD vs Online) &amp; Area-Wise Delivery Zones (
                            {selectedRestBranches.length})
                          </span>
                          {canRestEdit && (
                            <button
                              type="button"
                              onClick={handleOpenAddBranchModal}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${CONSOLE_UI.btnPrimary}`}
                            >
                              <Plus className="w-3.5 h-3.5" /> Add Branch
                            </button>
                          )}
                        </div>
                        <div className="divide-y divide-[var(--console-divider)]">
                          {selectedRestBranches.map((br) => {
                            const brDraft = branchFeeDrafts[br.id] || {
                              fee: String(br.monthlyFee),
                              pct: String((br.commissionRate * 100).toFixed(2)),
                              taxName: br.taxName || 'GST',
                              codTaxRate: String(br.codTaxRate ?? br.taxRate),
                              onlineTaxRate: String(br.onlineTaxRate ?? br.taxRate),
                              deliveryCharge: String(br.deliveryCharge),
                              receiptTemplateId: br.receiptTemplateId || 'classic_thermal',
                            };
                            const brAreas = (data.deliveryLocations || []).filter(
                              (l) => l.branchId === br.id
                            );
                            const newArea = newAreaDrafts[br.id] || {
                              areaName: '',
                              city: br.city,
                              deliveryCharge: String(br.deliveryCharge),
                            };

                            return (
                              <div key={br.id} className="p-4 sm:p-5 space-y-4 text-xs">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                  <div>
                                    <div className="font-bold text-sm text-[var(--console-text)]">
                                      {br.name} ({br.code})
                                      {br.isFirstBranch ? (
                                        <span className="text-[var(--console-muted)] font-normal text-xs">
                                          {' '}
                                          · First Branch
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="text-[var(--console-muted)] mt-0.5">
                                      {br.city} · {br.phone} · Tax: {br.taxName || 'GST'} (COD{' '}
                                      {br.codTaxRate ?? br.taxRate}% / Online{' '}
                                      {br.onlineTaxRate ?? br.taxRate}%) · Default Delivery{' '}
                                      {formatPKR(br.deliveryCharge)} ·{' '}
                                      <span className={selectedRest.commissionEnabled !== false ? 'text-[var(--console-accent)]' : 'text-[var(--console-muted)]'}>
                                        Platform Comm (All Orders):{' '}
                                        {selectedRest.commissionEnabled !== false
                                          ? `${(((selectedRest.commissionRate ?? br.commissionRate ?? 0.01) * 100)).toFixed(2).replace(/\.00$/, '')}%`
                                          : 'OFF'}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 self-start">
                                    <span
                                      className={`px-2.5 py-1 rounded-[16px] border text-[11px] font-semibold ${
                                        selectedRest.commissionEnabled !== false
                                          ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-soft)] text-[var(--console-accent)]'
                                          : 'border-[var(--console-glass-border)] bg-[var(--console-glass)] text-[var(--console-muted)]'
                                      }`}
                                      title="Commission applies to Dine-in, Web / Online Storefront, and POS orders per restaurant billing settings"
                                    >
                                      {selectedRest.billingMode === 'PER_ORDER'
                                        ? `Per-Order: PKR ${selectedRest.perOrderFee ?? 0}/order`
                                        : `Monthly: ${formatPKR(br.monthlyFee)}`}
                                    </span>
                                    <div className="inline-flex rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] p-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleSaveBranch(
                                            br.id,
                                            { checkoutAuthMode: 'guest' },
                                            `${br.name}: Guest Checkout enabled.`
                                          )
                                        }
                                        className={`px-2.5 py-1 rounded-[12px] text-[11px] font-semibold transition-colors ${
                                          (br.checkoutAuthMode || 'guest') === 'guest'
                                            ? 'bg-[var(--console-accent-soft)] text-[var(--console-accent)]'
                                            : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                                        }`}
                                      >
                                        Guest Checkout
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleSaveBranch(
                                            br.id,
                                            { checkoutAuthMode: 'whatsapp_otp' },
                                            `${br.name}: Mandatory WhatsApp OTP enabled.`
                                          )
                                        }
                                        className={`px-2.5 py-1 rounded-[12px] text-[11px] font-semibold transition-colors ${
                                          br.checkoutAuthMode === 'whatsapp_otp'
                                            ? 'bg-[var(--console-accent)] text-white'
                                            : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                                        }`}
                                      >
                                        WhatsApp OTP
                                      </button>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleSaveBranch(
                                          br.id,
                                          { orderingEnabled: !br.orderingEnabled },
                                          `${br.name} ordering ${br.orderingEnabled ? 'paused' : 'enabled'}.`
                                        )
                                      }
                                      className={`px-3 py-1.5 rounded-[16px] border font-semibold ${
                                        br.orderingEnabled
                                          ? 'border-[var(--console-success-border)] bg-[var(--console-success-soft)] text-[var(--console-success-text)]'
                                          : 'border-[var(--console-danger-border)] bg-[var(--console-danger-soft)] text-[var(--console-danger-text)]'
                                      }`}
                                    >
                                      {br.orderingEnabled ? 'Branch Open' : 'Branch Paused'}
                                    </button>
                                  </div>
                                </div>

                                {/* Platform Fee, Tax & Receipt Template Form */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 items-end bg-[var(--console-glass)] p-3 rounded-lg border border-[var(--console-glass-border)]">
                                  <label>
                                    <span className="block text-[11px] text-[var(--console-muted)] mb-1">Fee PKR</span>
                                    <input
                                      type="number"
                                      value={brDraft.fee}
                                      onChange={(e) =>
                                        setBranchFeeDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...brDraft, fee: e.target.value },
                                        }))
                                      }
                                      className="w-full h-8 px-2 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                                    />
                                  </label>
                                  <label>
                                    <span className="block text-[11px] text-[var(--console-muted)] mb-1">Comm %</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      value={brDraft.pct}
                                      onChange={(e) =>
                                        setBranchFeeDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...brDraft, pct: e.target.value },
                                        }))
                                      }
                                      className="w-full h-8 px-2 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                                    />
                                  </label>
                                  <label>
                                    <span className="block text-[11px] text-[var(--console-muted)] mb-1">Tax Name</span>
                                    <input
                                      type="text"
                                      value={brDraft.taxName}
                                      onChange={(e) =>
                                        setBranchFeeDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...brDraft, taxName: e.target.value },
                                        }))
                                      }
                                      placeholder="GST / PRA"
                                      className="w-full h-8 px-2 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                                    />
                                  </label>
                                  <label>
                                    <span className="block text-[11px] text-[var(--console-muted)] mb-1">COD Tax %</span>
                                    <input
                                      type="number"
                                      step="0.5"
                                      value={brDraft.codTaxRate}
                                      onChange={(e) =>
                                        setBranchFeeDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...brDraft, codTaxRate: e.target.value },
                                        }))
                                      }
                                      className="w-full h-8 px-2 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                                    />
                                  </label>
                                  <label>
                                    <span className="block text-[11px] text-[var(--console-muted)] mb-1">
                                      Online Tax %
                                    </span>
                                    <input
                                      type="number"
                                      step="0.5"
                                      value={brDraft.onlineTaxRate}
                                      onChange={(e) =>
                                        setBranchFeeDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...brDraft, onlineTaxRate: e.target.value },
                                        }))
                                      }
                                      className="w-full h-8 px-2 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                                    />
                                  </label>
                                  <label>
                                    <span className="block text-[11px] text-[var(--console-muted)] mb-1">
                                      Base Deliv. PKR
                                    </span>
                                    <input
                                      type="number"
                                      value={brDraft.deliveryCharge}
                                      onChange={(e) =>
                                        setBranchFeeDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...brDraft, deliveryCharge: e.target.value },
                                        }))
                                      }
                                      className="w-full h-8 px-2 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    disabled={!canRestEdit}
                                    onClick={() =>
                                      handleSaveBranch(
                                        br.id,
                                        {
                                          monthlyFee: Number(brDraft.fee) || 0,
                                          commissionRate: (Number(brDraft.pct) || 1) / 100,
                                          taxName: brDraft.taxName.trim() || 'GST',
                                          codTaxRate: Number(brDraft.codTaxRate) || 0,
                                          onlineTaxRate: Number(brDraft.onlineTaxRate) || 0,
                                          taxRate: Number(brDraft.codTaxRate) || 0,
                                          deliveryCharge: Number(brDraft.deliveryCharge) || 0,
                                        },
                                        `Updated rates, taxes & delivery base fee for ${br.name}.`
                                      )
                                    }
                                    className={`h-8 px-3 rounded-[10px] font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                                  >
                                    Save Branch
                                  </button>
                                </div>

                                {/* Area-Wise Delivery Charges Manager */}
                                <div className="space-y-2 pt-1">
                                  <div className="font-semibold text-[var(--console-text)] flex items-center gap-1.5">
                                    <MapPin className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                                    Area-Wise Delivery Charges ({brAreas.length} zones)
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {brAreas.map((loc) => (
                                      <div
                                        key={loc.id}
                                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px]"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-semibold text-[var(--console-text)] truncate">
                                            {loc.areaName}
                                          </div>
                                          <div className="text-[11px] text-[var(--console-muted)]">{loc.city}</div>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <input
                                            type="number"
                                            value={areaFeeDrafts[loc.id] ?? String(loc.deliveryCharge)}
                                            onChange={(e) =>
                                              setAreaFeeDrafts((prev) => ({
                                                ...prev,
                                                [loc.id]: e.target.value,
                                              }))
                                            }
                                            className="w-20 h-7 px-2 rounded border border-[var(--console-glass-border)] font-mono text-right placeholder:text-[var(--console-muted)]"
                                            title="Area delivery fee (PKR)"
                                          />
                                          <button
                                            type="button"
                                            onClick={() => handleUpdateAreaFee(loc)}
                                            className={`px-2.5 h-7 rounded-[10px] font-semibold ${CONSOLE_UI.btnSecondary}`}
                                          >
                                            Set
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteArea(loc)}
                                            className="p-1 text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)] rounded-[16px]"
                                            title="Delete delivery area"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                    ))}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <input
                                      type="text"
                                      value={newArea.areaName}
                                      onChange={(e) =>
                                        setNewAreaDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...newArea, areaName: e.target.value },
                                        }))
                                      }
                                      placeholder="New Delivery Area (e.g. DHA Phase 6)"
                                      className="h-8 px-2.5 rounded border border-[var(--console-glass-border)] flex-1 min-w-[170px] placeholder:text-[var(--console-muted)]"
                                    />
                                    <input
                                      type="text"
                                      value={newArea.city}
                                      onChange={(e) =>
                                        setNewAreaDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...newArea, city: e.target.value },
                                        }))
                                      }
                                      placeholder="City"
                                      className="h-8 px-2.5 rounded border border-[var(--console-glass-border)] w-28 placeholder:text-[var(--console-muted)]"
                                    />
                                    <input
                                      type="number"
                                      value={newArea.deliveryCharge}
                                      onChange={(e) =>
                                        setNewAreaDrafts((prev) => ({
                                          ...prev,
                                          [br.id]: { ...newArea, deliveryCharge: e.target.value },
                                        }))
                                      }
                                      placeholder="Fee PKR"
                                      className="h-8 px-2.5 rounded border border-[var(--console-glass-border)] w-24 font-mono placeholder:text-[var(--console-muted)]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleAddBranchArea(br)}
                                      className="h-8 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-semibold text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]"
                                    >
                                      + Add Zone
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Storefront Theme Gallery, Colors & Google Fonts */}
                      <form
                        onSubmit={handleSaveTheme}
                        className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4"
                      >
                        <div className="flex items-center gap-2">
                          <Palette className="w-4 h-4 text-[var(--console-accent)]" />
                          <h3 className="text-sm font-bold text-[var(--console-text)]">
                            Customer Website Branding, Pre-Built Themes &amp; Google Fonts
                          </h3>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {CURATED_THEMES.map((t) => {
                            const selected = themePreset === t.id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => handleApplyThemePreset(t.id)}
                                className={`text-left p-3 rounded-[20px] border transition-all ${
                                  selected
                                    ? 'border-[var(--console-accent-border)] ring-2 ring-[var(--console-accent-border)] bg-[var(--console-accent-soft)]/40'
                                    : 'border-[var(--console-glass-border)] hover:border-[var(--console-accent-border)] bg-[var(--console-glass)]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-[var(--console-text)]">{t.name}</span>
                                  <span className="flex items-center gap-1">
                                    <span
                                      className="w-3.5 h-3.5 rounded-full border border-[var(--console-glass-border)]"
                                      style={{ backgroundColor: t.primaryColor }}
                                    />
                                    <span
                                      className="w-3.5 h-3.5 rounded-full border border-[var(--console-glass-border)]"
                                      style={{ backgroundColor: t.accentColor }}
                                    />
                                  </span>
                                </div>
                                <div className="text-[11px] text-[var(--console-muted)] mt-1">{t.description}</div>
                                <div className="text-[10px] font-mono text-[var(--console-muted)] mt-1">
                                  Font: {t.fontFamily}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        <div className="grid sm:grid-cols-4 gap-3 text-xs pt-2">
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Primary Color</span>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themePrimary}
                                onChange={(e) => {
                                  setThemePreset('custom');
                                  setThemePrimary(e.target.value);
                                }}
                                className="h-9 w-11 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                              />
                              <input
                                type="text"
                                value={themePrimary}
                                onChange={(e) => {
                                  setThemePreset('custom');
                                  setThemePrimary(e.target.value);
                                }}
                                className="flex-1 h-9 px-2 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                              />
                            </div>
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Accent Color</span>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themeAccent}
                                onChange={(e) => {
                                  setThemePreset('custom');
                                  setThemeAccent(e.target.value);
                                }}
                                className="h-9 w-11 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                              />
                              <input
                                type="text"
                                value={themeAccent}
                                onChange={(e) => {
                                  setThemePreset('custom');
                                  setThemeAccent(e.target.value);
                                }}
                                className="flex-1 h-9 px-2 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                              />
                            </div>
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Page Background</span>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themeBg}
                                onChange={(e) => setThemeBg(e.target.value)}
                                className="h-9 w-11 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                              />
                              <input
                                type="text"
                                value={themeBg}
                                onChange={(e) => setThemeBg(e.target.value)}
                                className="flex-1 h-9 px-2 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                              />
                            </div>
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Google Font</span>
                            <select
                              value={themeFont}
                              onChange={(e) => setThemeFont(e.target.value as ApprovedFont)}
                              className="w-full h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                            >
                              {APPROVED_FONTS.map((f) => (
                                <option key={f.value} value={f.value}>
                                  {f.label} ({f.styleHint})
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        <div className="grid sm:grid-cols-4 gap-3 text-xs">
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Card Surface Style</span>
                            <select
                              value={themeCardStyle}
                              onChange={(e) =>
                                setThemeCardStyle(e.target.value as 'elevated' | 'bordered' | 'minimal')
                              }
                              className="w-full h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                            >
                              <option value="bordered">Crisp Bordered</option>
                              <option value="elevated">Elevated Shadow</option>
                              <option value="minimal">Minimal Clean</option>
                            </select>
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Button Radius</span>
                            <select
                              value={themeButtonRadius}
                              onChange={(e) =>
                                setThemeButtonRadius(e.target.value as 'rounded' | 'sharp' | 'soft')
                              }
                              className="w-full h-9 px-2.5 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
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
                              value={themeLogoText}
                              onChange={(e) => setThemeLogoText(e.target.value.toUpperCase())}
                              className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                            />
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Hero Tagline</span>
                            <input
                              type="text"
                              value={themeTagline}
                              onChange={(e) => setThemeTagline(e.target.value)}
                              placeholder="Hero tagline"
                              className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                            />
                          </label>
                        </div>

                        <div
                          className="rounded-xl p-4 text-[#ffffff] flex items-center justify-between gap-3 border border-[#000000]/10"
                          style={{
                            backgroundColor: themePrimary,
                            fontFamily: `'${themeFont}', sans-serif`,
                          }}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className="w-10 h-10 rounded-lg font-bold text-xs flex items-center justify-center bg-[#ffffff] text-[#09090b] shrink-0"
                            >
                              {themeLogoText || selectedRest.name.slice(0, 2).toUpperCase()}
                            </span>
                            <div>
                              <div className="text-base font-bold">{selectedRest.name}</div>
                              <div className="text-xs opacity-90">{themeTagline}</div>
                            </div>
                          </div>
                          <span
                            className={`px-3.5 py-1.5 text-xs font-bold shrink-0 bg-[#ffffff] text-[#09090b] ${
                              themeButtonRadius === 'soft'
                                ? 'rounded-xl'
                                : themeButtonRadius === 'sharp'
                                  ? 'rounded'
                                  : 'rounded-lg'
                            }`}
                          >
                            Storefront Preview
                          </span>
                        </div>

                        <button
                          type="submit"
                          disabled={!canBrandingEdit && !canRestEdit}
                          className={`px-4 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                        >
                          Apply Branding to {selectedRest.name}
                        </button>
                      </form>

                      {/* Payment Gateway Configuration */}
                      <form
                        onSubmit={handleSaveGateway}
                        className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-[var(--console-text)]">
                              Payment Gateway Configuration (Direct to Restaurant)
                            </h3>
                            <p className="text-xs text-[var(--console-muted)]">
                              Secrets are AES-256-GCM encrypted at rest; only last 4 characters are
                              ever shown.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleTestGateway}
                            className="px-3 py-1.5 rounded-[16px] border border-[var(--console-glass-border)] text-xs font-semibold text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]"
                          >
                            Test Connection
                          </button>
                        </div>

                        <div className="grid sm:grid-cols-3 gap-3 text-xs">
                          <select
                            value={gwProvider}
                            onChange={(e) =>
                              setGwProvider(
                                e.target.value as 'none' | 'payfast' | 'jazzcash' | 'easypaisa'
                              )
                            }
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                          >
                            <option value="none">Cash Only (No Gateway)</option>
                            <option value="payfast">PayFast Pakistan</option>
                            <option value="jazzcash">JazzCash</option>
                            <option value="easypaisa">EasyPaisa</option>
                          </select>
                          <select
                            value={gwMode}
                            onChange={(e) => setGwMode(e.target.value as 'sandbox' | 'live')}
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                          >
                            <option value="sandbox">Sandbox Mode</option>
                            <option value="live">Live Production</option>
                          </select>
                          <input
                            type="text"
                            value={gwMerchantId}
                            onChange={(e) => setGwMerchantId(e.target.value)}
                            placeholder="Merchant ID"
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3 text-xs">
                          <input
                            type="password"
                            value={gwApiKey}
                            onChange={(e) => setGwApiKey(e.target.value)}
                            placeholder={
                              selectedRest.paymentGateway.apiKeyLast4
                                ? `Saved API Key: ****${selectedRest.paymentGateway.apiKeyLast4}`
                                : 'Enter API Key'
                            }
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                          <input
                            type="password"
                            value={gwApiSecret}
                            onChange={(e) => setGwApiSecret(e.target.value)}
                            placeholder={
                              selectedRest.paymentGateway.apiSecretLast4
                                ? `Saved API Secret: ****${selectedRest.paymentGateway.apiSecretLast4}`
                                : 'Enter API Secret'
                            }
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs text-[var(--console-text)]/85">
                            <input
                              type="checkbox"
                              checked={gwAllowCash}
                              onChange={(e) => setGwAllowCash(e.target.checked)}
                            />
                            Allow Cash on Delivery / Pay at Pickup
                          </label>
                          <button
                            type="submit"
                            disabled={!canRestEdit}
                            className={`px-4 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                          >
                            Save Encrypted Keys
                          </button>
                        </div>
                      </form>

                      {/* Per-Restaurant Receipt Customization (Logo, Header/Footer, Custom QR Code + Description) */}
                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                        <div>
                          <h3 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                            <Receipt className="w-4 h-4 text-[var(--console-accent)]" />
                            Receipt Customization &amp; Custom QR Code — {selectedRest.name}
                          </h3>
                          <p className="text-xs text-[var(--console-muted)] mt-0.5">
                            Override receipt logo, header/footer text, and upload a restaurant-specific QR code (e.g. Google Review, Feedback, Menu QR) with an editable caption printed on thermal &amp; digital receipts.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                          <form onSubmit={handleSaveRestReceipt} className="lg:col-span-7 space-y-3 text-xs">
                            <div className="grid sm:grid-cols-2 gap-3">
                              <div className="p-3 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] space-y-2">
                                <div className="font-semibold text-[var(--console-text)]">Restaurant Receipt Logo</div>
                                <div className="flex items-center gap-2.5">
                                  {restReceiptDraft.logoUrl ? (
                                    <img
                                      src={restReceiptDraft.logoUrl}
                                      alt="Restaurant receipt logo"
                                      className="h-12 w-20 rounded border border-[var(--console-glass-border)] bg-[var(--console-surface)] object-contain p-1"
                                    />
                                  ) : (
                                    <div className="h-12 w-20 rounded border border-dashed border-[var(--console-glass-border)] flex items-center justify-center text-[10px] text-[var(--console-muted)]">
                                      Platform Default
                                    </div>
                                  )}
                                  <div className="flex flex-wrap gap-1.5">
                                    <label className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnSecondary}`}>
                                      <Upload className="w-3 h-3" />
                                      {uploadingRestReceiptKey === 'receipt_logo' ? 'Uploading...' : 'Upload'}
                                      <input
                                        type="file"
                                        accept=".jpg,.jpeg,.png,.webp,.svg"
                                        className="hidden"
                                        onChange={async (e) => {
                                          const f = e.target.files?.[0];
                                          e.target.value = '';
                                          if (!f) return;
                                          setUploadingRestReceiptKey('receipt_logo');
                                          try {
                                            const url = await handleUploadRestaurantAsset('receipt_logo', f);
                                            if (url) setRestReceiptDraft((p) => ({ ...p, logoUrl: url }));
                                          } catch (err) {
                                            flash(err instanceof Error ? err.message : 'Upload failed.');
                                          } finally {
                                            setUploadingRestReceiptKey(null);
                                          }
                                        }}
                                      />
                                    </label>
                                    {restReceiptDraft.logoUrl && (
                                      <button
                                        type="button"
                                        onClick={() => setRestReceiptDraft((p) => ({ ...p, logoUrl: '' }))}
                                        className={`px-2 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="p-3 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] space-y-2">
                                <div className="font-semibold text-[var(--console-text)]">Custom Receipt QR Image</div>
                                <div className="flex items-center gap-2.5">
                                  {restReceiptDraft.reviewQrUrl ? (
                                    <img
                                      src={restReceiptDraft.reviewQrUrl}
                                      alt="Receipt custom QR"
                                      className="h-12 w-12 rounded border border-[var(--console-glass-border)] bg-white object-contain p-1"
                                    />
                                  ) : (
                                    <div className="h-12 w-12 rounded border border-dashed border-[var(--console-glass-border)] flex items-center justify-center text-[var(--console-muted)]">
                                      <QrCode className="w-5 h-5" />
                                    </div>
                                  )}
                                  <div className="flex flex-wrap gap-1.5">
                                    <label className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnSecondary}`}>
                                      <Upload className="w-3 h-3" />
                                      {uploadingRestReceiptKey === 'receipt_qr' ? 'Uploading...' : 'Upload QR'}
                                      <input
                                        type="file"
                                        accept=".jpg,.jpeg,.png,.webp"
                                        className="hidden"
                                        onChange={async (e) => {
                                          const f = e.target.files?.[0];
                                          e.target.value = '';
                                          if (!f) return;
                                          setUploadingRestReceiptKey('receipt_qr');
                                          try {
                                            const url = await handleUploadRestaurantAsset('receipt_qr', f);
                                            if (url) setRestReceiptDraft((p) => ({ ...p, reviewQrUrl: url }));
                                          } catch (err) {
                                            flash(err instanceof Error ? err.message : 'QR upload failed.');
                                          } finally {
                                            setUploadingRestReceiptKey(null);
                                          }
                                        }}
                                      />
                                    </label>
                                    {restReceiptDraft.reviewQrUrl && (
                                      <button
                                        type="button"
                                        onClick={() => setRestReceiptDraft((p) => ({ ...p, reviewQrUrl: '' }))}
                                        className={`px-2 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <label className="block">
                              <span className="block text-[var(--console-muted)] mb-1">QR Code Caption / Description</span>
                              <input
                                type="text"
                                maxLength={220}
                                value={restReceiptDraft.reviewQrDescription || ''}
                                onChange={(e) =>
                                  setRestReceiptDraft((p) => ({ ...p, reviewQrDescription: e.target.value }))
                                }
                                placeholder="e.g. Scan to leave a Google Review & get 10% off next visit!"
                                className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                              />
                            </label>

                            <div className="grid sm:grid-cols-2 gap-3">
                              <label className="block">
                                <span className="block text-[var(--console-muted)] mb-1">Receipt Header Override</span>
                                <input
                                  type="text"
                                  maxLength={180}
                                  value={restReceiptDraft.headerText || ''}
                                  onChange={(e) =>
                                    setRestReceiptDraft((p) => ({ ...p, headerText: e.target.value }))
                                  }
                                  placeholder="Optional custom header text"
                                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                                />
                              </label>
                              <label className="block">
                                <span className="block text-[var(--console-muted)] mb-1">Receipt Template Override</span>
                                <select
                                  value={restReceiptDraft.defaultTemplateId || ''}
                                  onChange={(e) =>
                                    setRestReceiptDraft((p) => ({
                                      ...p,
                                      defaultTemplateId: (e.target.value || undefined) as ReceiptTemplateId | undefined,
                                    }))
                                  }
                                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                                >
                                  <option value="">Use Branch / Platform Default</option>
                                  {RECEIPT_TEMPLATES.map((tpl) => (
                                    <option key={tpl.id} value={tpl.id}>
                                      {tpl.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>

                            <label className="block">
                              <span className="block text-[var(--console-muted)] mb-1">Receipt Footer Override</span>
                              <textarea
                                rows={2}
                                maxLength={260}
                                value={restReceiptDraft.footerText || ''}
                                onChange={(e) =>
                                  setRestReceiptDraft((p) => ({ ...p, footerText: e.target.value }))
                                }
                                placeholder="Optional footer note printed at receipt bottom"
                                className={`w-full p-2.5 ${CONSOLE_UI.input}`}
                              />
                            </label>

                            <button
                              type="submit"
                              disabled={savingRestReceipt || (!canBrandingEdit && !canRestEdit)}
                              className={`px-4 py-2 font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                            >
                              {savingRestReceipt ? 'Saving Receipt Settings...' : 'Save Restaurant Receipt Settings'}
                            </button>
                          </form>

                          <div className="lg:col-span-5">
                            <ReceiptTemplatePreview
                              templateId={
                                restReceiptDraft.defaultTemplateId ||
                                receiptDraft.defaultTemplateId ||
                                'classic_thermal'
                              }
                              receiptSettings={{
                                ...receiptDraft,
                                logoUrl: restReceiptDraft.logoUrl || receiptDraft.logoUrl,
                                headerText: restReceiptDraft.headerText || receiptDraft.headerText,
                                footerText: restReceiptDraft.footerText || receiptDraft.footerText,
                                reviewQrUrl: restReceiptDraft.reviewQrUrl || receiptDraft.reviewQrUrl,
                                reviewQrDescription:
                                  restReceiptDraft.reviewQrDescription || receiptDraft.reviewQrDescription,
                              }}
                              restaurantName={selectedRest.name}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Storefront Logo, Hero Promo Image Sliders & Custom Editorial Footer */}
                      <form
                        onSubmit={handleSaveRestBranding}
                        className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-5 text-xs"
                      >
                        <div>
                          <h3 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                            <ImageIcon className="w-4 h-4 text-[var(--console-accent)]" />
                            Storefront Logo, Hero Promo Sliders &amp; Editorial Footer — {selectedRest.name}
                          </h3>
                          <p className="text-xs text-[var(--console-muted)] mt-0.5">
                            Customize the header logo, optional restaurant name visibility, hero carousel promo banners, and multi-column storefront footer.
                          </p>
                        </div>

                        {/* Storefront Header Logo & Name Visibility */}
                        <div className="grid sm:grid-cols-2 gap-4 p-3.5 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]">
                          <div className="flex items-center gap-3">
                            {storeLogoUrl ? (
                              <img
                                src={storeLogoUrl}
                                alt="Storefront logo"
                                className="h-12 w-24 rounded-lg border border-[var(--console-glass-border)] bg-white object-contain p-1 shrink-0"
                              />
                            ) : (
                              <div className="h-12 w-24 rounded-lg border border-dashed border-[var(--console-glass-border)] flex items-center justify-center text-[11px] text-[var(--console-muted)] shrink-0">
                                Logo Mark
                              </div>
                            )}
                            <div className="space-y-1.5">
                              <div className="font-semibold text-[var(--console-text)]">Storefront Header Logo</div>
                              <div className="flex flex-wrap gap-1.5">
                                <label className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnSecondary}`}>
                                  <Upload className="w-3 h-3" />
                                  {uploadingBrandAssetKey === 'logo' ? 'Uploading...' : 'Upload Logo'}
                                  <input
                                    type="file"
                                    accept=".jpg,.jpeg,.png,.webp,.svg"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!f) return;
                                      setUploadingBrandAssetKey('logo');
                                      try {
                                        const url = await handleUploadRestaurantAsset('logo', f);
                                        if (url) setStoreLogoUrl(url);
                                      } catch (err) {
                                        flash(err instanceof Error ? err.message : 'Logo upload failed.');
                                      } finally {
                                        setUploadingBrandAssetKey(null);
                                      }
                                    }}
                                  />
                                </label>
                                {storeLogoUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setStoreLogoUrl('')}
                                    className={`px-2 py-1.5 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-3">
                            <label className="flex items-center gap-2.5 p-2 rounded-lg cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showStorefrontName}
                                onChange={(e) => setShowStorefrontName(e.target.checked)}
                              />
                              <div>
                                <div className="font-semibold text-[var(--console-text)]">
                                  Display Restaurant Name Beside Logo
                                </div>
                                <div className="text-[11px] text-[var(--console-muted)]">
                                  Turn off when your uploaded storefront logo already includes the brand wordmark.
                                </div>
                              </div>
                            </label>

                            <div className="px-2">
                              <label className="block font-semibold text-[var(--console-text)] mb-1">
                                Storefront Menu Display Layout
                              </label>
                              <select
                                value={storeMenuLayout}
                                onChange={(e) =>
                                  setStoreMenuLayout(e.target.value === 'list' ? 'list' : 'grid')
                                }
                                className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                              >
                                <option value="grid">Grid View (Cards with Full Dish Photo)</option>
                                <option value="list">List View (Single-Column Rows)</option>
                              </select>
                            </div>
                          </div>
                        </div>

                        {/* Hero Promo Sliders */}
                        <div className="space-y-3 p-3.5 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-bold text-[var(--console-text)]">
                                Hero Promo Image Sliders ({promoSlides.length}/12)
                              </div>
                              <div className="text-[11px] text-[var(--console-muted)]">
                                Replaces the static hero banner with an interactive image carousel.
                              </div>
                            </div>
                            <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnPrimary}`}>
                              <Plus className="w-3.5 h-3.5" />
                              {uploadingBrandAssetKey === 'slider' ? 'Uploading Slide...' : 'Upload Promo Slide'}
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp"
                                className="hidden"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!f) return;
                                  setUploadingBrandAssetKey('slider');
                                  try {
                                    const url = await handleUploadRestaurantAsset('slider', f);
                                    if (url) {
                                      setPromoSlides((prev) => [
                                        ...prev,
                                        {
                                          id: `slide_${Date.now()}`,
                                          imageUrl: url,
                                          title: newSlideTitle.trim() || undefined,
                                          subtitle: newSlideSubtitle.trim() || undefined,
                                          ctaLabel: newSlideCta.trim() || undefined,
                                        },
                                      ]);
                                      setNewSlideTitle('');
                                      setNewSlideSubtitle('');
                                      setNewSlideCta('');
                                    }
                                  } catch (err) {
                                    flash(err instanceof Error ? err.message : 'Slide upload failed.');
                                  } finally {
                                    setUploadingBrandAssetKey(null);
                                  }
                                }}
                              />
                            </label>
                          </div>

                          <div className="grid sm:grid-cols-3 gap-2">
                            <input
                              type="text"
                              value={newSlideTitle}
                              onChange={(e) => setNewSlideTitle(e.target.value)}
                              placeholder="Optional Slide Title (before upload)"
                              className={`h-8 px-2.5 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={newSlideSubtitle}
                              onChange={(e) => setNewSlideSubtitle(e.target.value)}
                              placeholder="Optional Slide Subtitle"
                              className={`h-8 px-2.5 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={newSlideCta}
                              onChange={(e) => setNewSlideCta(e.target.value)}
                              placeholder="Optional CTA Button Text"
                              className={`h-8 px-2.5 ${CONSOLE_UI.input}`}
                            />
                          </div>

                          {promoSlides.length > 0 && (
                            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                              {promoSlides.map((sl, idx) => (
                                <div
                                  key={sl.id}
                                  className="rounded-xl border border-[var(--console-glass-border)] bg-[var(--console-surface)] overflow-hidden flex flex-col"
                                >
                                  <img
                                    src={sl.imageUrl}
                                    alt={sl.title || `Promo slide ${idx + 1}`}
                                    className="h-28 w-full object-cover"
                                  />
                                  <div className="p-2.5 space-y-1.5 flex-1">
                                    <input
                                      type="text"
                                      value={sl.title || ''}
                                      onChange={(e) =>
                                        setPromoSlides((prev) =>
                                          prev.map((row) =>
                                            row.id === sl.id ? { ...row, title: e.target.value } : row
                                          )
                                        )
                                      }
                                      placeholder="Slide Headline"
                                      className={`w-full h-7 px-2 text-[11px] ${CONSOLE_UI.input}`}
                                    />
                                    <input
                                      type="text"
                                      value={sl.subtitle || ''}
                                      onChange={(e) =>
                                        setPromoSlides((prev) =>
                                          prev.map((row) =>
                                            row.id === sl.id ? { ...row, subtitle: e.target.value } : row
                                          )
                                        )
                                      }
                                      placeholder="Slide Subtitle"
                                      className={`w-full h-7 px-2 text-[11px] ${CONSOLE_UI.input}`}
                                    />
                                    <div className="flex items-center justify-between gap-2 pt-1">
                                      <input
                                        type="text"
                                        value={sl.ctaLabel || ''}
                                        onChange={(e) =>
                                          setPromoSlides((prev) =>
                                            prev.map((row) =>
                                              row.id === sl.id ? { ...row, ctaLabel: e.target.value } : row
                                            )
                                          )
                                        }
                                        placeholder="CTA (e.g. Order Now)"
                                        className={`flex-1 h-7 px-2 text-[11px] ${CONSOLE_UI.input}`}
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPromoSlides((prev) => prev.filter((row) => row.id !== sl.id))
                                        }
                                        className={`p-1.5 ${CONSOLE_UI.btnDangerSoft}`}
                                        title="Remove slide"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Customizable Editorial Multi-Column Storefront Footer */}
                        <div className="space-y-3 p-3.5 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-bold text-[var(--console-text)]">
                              Custom Storefront Editorial Footer
                            </div>
                            <label className="inline-flex items-center gap-2 font-semibold text-[var(--console-text)]">
                              <input
                                type="checkbox"
                                checked={footerDraft.enabled !== false}
                                onChange={(e) =>
                                  setFooterDraft((p) => ({ ...p, enabled: e.target.checked }))
                                }
                              />
                              Footer Enabled
                            </label>
                          </div>

                          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            <div className="space-y-1.5">
                              <span className="block text-[var(--console-muted)]">Footer Left Brand Logo</span>
                              <div className="flex items-center gap-2">
                                {footerDraft.logoUrl && (
                                  <img
                                    src={footerDraft.logoUrl}
                                    alt="Footer brand logo"
                                    className="h-9 w-16 rounded border border-[var(--console-glass-border)] bg-white object-contain p-0.5"
                                  />
                                )}
                                <label className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnSecondary}`}>
                                  <Upload className="w-3 h-3" />
                                  {uploadingBrandAssetKey === 'footer_logo' ? 'Uploading...' : 'Upload Logo'}
                                  <input
                                    type="file"
                                    accept=".jpg,.jpeg,.png,.webp,.svg"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!f) return;
                                      setUploadingBrandAssetKey('footer_logo');
                                      try {
                                        const url = await handleUploadRestaurantAsset('footer_logo', f);
                                        if (url) setFooterDraft((p) => ({ ...p, logoUrl: url }));
                                      } catch (err) {
                                        flash(err instanceof Error ? err.message : 'Footer logo upload failed.');
                                      } finally {
                                        setUploadingBrandAssetKey(null);
                                      }
                                    }}
                                  />
                                </label>
                                {footerDraft.logoUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setFooterDraft((p) => ({ ...p, logoUrl: '' }))}
                                    className={`px-2 py-1 ${CONSOLE_UI.btnDangerSoft}`}
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <span className="block text-[var(--console-muted)]">Right Slogan Artwork (Optional)</span>
                              <div className="flex items-center gap-2">
                                {footerDraft.sloganImageUrl && (
                                  <img
                                    src={footerDraft.sloganImageUrl}
                                    alt="Footer slogan artwork"
                                    className="h-9 w-16 rounded border border-[var(--console-glass-border)] bg-white object-contain p-0.5"
                                  />
                                )}
                                <label className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnSecondary}`}>
                                  <Upload className="w-3 h-3" />
                                  {uploadingBrandAssetKey === 'footer_slogan' ? 'Uploading...' : 'Upload Art'}
                                  <input
                                    type="file"
                                    accept=".jpg,.jpeg,.png,.webp,.svg"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!f) return;
                                      setUploadingBrandAssetKey('footer_slogan');
                                      try {
                                        const url = await handleUploadRestaurantAsset('footer_slogan', f);
                                        if (url) setFooterDraft((p) => ({ ...p, sloganImageUrl: url }));
                                      } catch (err) {
                                        flash(err instanceof Error ? err.message : 'Slogan image upload failed.');
                                      } finally {
                                        setUploadingBrandAssetKey(null);
                                      }
                                    }}
                                  />
                                </label>
                                {footerDraft.sloganImageUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setFooterDraft((p) => ({ ...p, sloganImageUrl: '' }))}
                                    className={`px-2 py-1 ${CONSOLE_UI.btnDangerSoft}`}
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <span className="block text-[var(--console-muted)]">Mobile App Mockup Image</span>
                              <div className="flex items-center gap-2">
                                {footerDraft.appPreviewImageUrl && (
                                  <img
                                    src={footerDraft.appPreviewImageUrl}
                                    alt="App preview"
                                    className="h-9 w-10 rounded border border-[var(--console-glass-border)] bg-white object-cover"
                                  />
                                )}
                                <label className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer font-semibold ${CONSOLE_UI.btnSecondary}`}>
                                  <Upload className="w-3 h-3" />
                                  {uploadingBrandAssetKey === 'footer_app' ? 'Uploading...' : 'Upload Phone'}
                                  <input
                                    type="file"
                                    accept=".jpg,.jpeg,.png,.webp"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!f) return;
                                      setUploadingBrandAssetKey('footer_app');
                                      try {
                                        const url = await handleUploadRestaurantAsset('footer_app', f);
                                        if (url) setFooterDraft((p) => ({ ...p, appPreviewImageUrl: url }));
                                      } catch (err) {
                                        flash(err instanceof Error ? err.message : 'App preview upload failed.');
                                      } finally {
                                        setUploadingBrandAssetKey(null);
                                      }
                                    }}
                                  />
                                </label>
                                {footerDraft.appPreviewImageUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setFooterDraft((p) => ({ ...p, appPreviewImageUrl: '' }))}
                                    className={`px-2 py-1 ${CONSOLE_UI.btnDangerSoft}`}
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="grid sm:grid-cols-2 gap-3">
                            <label className="block">
                              <span className="block text-[var(--console-muted)] mb-1">Brand Story / About Paragraph</span>
                              <textarea
                                rows={3}
                                maxLength={600}
                                value={footerDraft.aboutText || ''}
                                onChange={(e) =>
                                  setFooterDraft((p) => ({ ...p, aboutText: e.target.value }))
                                }
                                placeholder="Describe your kitchen, freshly prepared ingredients, and hospitality story..."
                                className={`w-full p-2.5 ${CONSOLE_UI.input}`}
                              />
                            </label>
                            <div className="space-y-2.5">
                              <label className="block">
                                <span className="block text-[var(--console-muted)] mb-1">Editorial Slogan Text (Right Side)</span>
                                <input
                                  type="text"
                                  maxLength={180}
                                  value={footerDraft.sloganText || ''}
                                  onChange={(e) =>
                                    setFooterDraft((p) => ({ ...p, sloganText: e.target.value }))
                                  }
                                  placeholder="e.g. cravings deliciously answered."
                                  className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                                />
                              </label>
                              <div className="grid grid-cols-3 gap-2">
                                <label>
                                  <span className="block text-[var(--console-muted)] mb-1">Footer Bg</span>
                                  <input
                                    type="color"
                                    value={footerDraft.bgColor || '#FAF8F3'}
                                    onChange={(e) =>
                                      setFooterDraft((p) => ({ ...p, bgColor: e.target.value }))
                                    }
                                    className="w-full h-8 rounded border border-[var(--console-glass-border)]"
                                  />
                                </label>
                                <label>
                                  <span className="block text-[var(--console-muted)] mb-1">Text Color</span>
                                  <input
                                    type="color"
                                    value={footerDraft.textColor || '#262626'}
                                    onChange={(e) =>
                                      setFooterDraft((p) => ({ ...p, textColor: e.target.value }))
                                    }
                                    className="w-full h-8 rounded border border-[var(--console-glass-border)]"
                                  />
                                </label>
                                <label>
                                  <span className="block text-[var(--console-muted)] mb-1">Accent Color</span>
                                  <input
                                    type="color"
                                    value={footerDraft.accentColor || themePrimary}
                                    onChange={(e) =>
                                      setFooterDraft((p) => ({ ...p, accentColor: e.target.value }))
                                    }
                                    className="w-full h-8 rounded border border-[var(--console-glass-border)]"
                                  />
                                </label>
                              </div>
                            </div>
                          </div>

                          <div className="grid sm:grid-cols-3 gap-2.5">
                            <input
                              type="text"
                              value={footerDraft.contactPhone || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, contactPhone: e.target.value }))
                              }
                              placeholder="Contact Phone"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="email"
                              value={footerDraft.contactEmail || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, contactEmail: e.target.value }))
                              }
                              placeholder="Contact Email"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.contactAddress || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, contactAddress: e.target.value }))
                              }
                              placeholder="Flagship Street Address"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                          </div>

                          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                            <input
                              type="text"
                              value={footerDraft.facebookUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, facebookUrl: e.target.value }))
                              }
                              placeholder="Facebook URL"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.instagramUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, instagramUrl: e.target.value }))
                              }
                              placeholder="Instagram URL"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.linkedinUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, linkedinUrl: e.target.value }))
                              }
                              placeholder="LinkedIn URL"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.youtubeUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, youtubeUrl: e.target.value }))
                              }
                              placeholder="YouTube URL"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                          </div>

                          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-center">
                            <label className="inline-flex items-center gap-2 font-semibold text-[var(--console-text)]">
                              <input
                                type="checkbox"
                                checked={footerDraft.showAppSection !== false}
                                onChange={(e) =>
                                  setFooterDraft((p) => ({ ...p, showAppSection: e.target.checked }))
                                }
                              />
                              Show Get The App Section
                            </label>
                            <input
                              type="text"
                              value={footerDraft.appSectionTitle || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, appSectionTitle: e.target.value }))
                              }
                              placeholder="Get The App!"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.appleStoreUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, appleStoreUrl: e.target.value }))
                              }
                              placeholder="App Store URL"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.googlePlayUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, googlePlayUrl: e.target.value }))
                              }
                              placeholder="Google Play URL"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                          </div>

                          <div className="grid sm:grid-cols-3 gap-2.5">
                            <input
                              type="text"
                              value={footerDraft.poweredByText || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, poweredByText: e.target.value }))
                              }
                              placeholder="Powered by DineGrid"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.privacyPolicyUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, privacyPolicyUrl: e.target.value }))
                              }
                              placeholder="Privacy Policy URL (optional)"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                            <input
                              type="text"
                              value={footerDraft.faqsUrl || ''}
                              onChange={(e) =>
                                setFooterDraft((p) => ({ ...p, faqsUrl: e.target.value }))
                              }
                              placeholder="FAQs URL (optional)"
                              className={`h-9 px-3 ${CONSOLE_UI.input}`}
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={savingRestBranding || (!canBrandingEdit && !canRestEdit)}
                          className={`px-4 py-2 font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                        >
                          {savingRestBranding
                            ? 'Saving Storefront Branding...'
                            : `Save Logo, Sliders & Footer for ${selectedRest.name}`}
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: DEDICATED CUSTOMERS DIRECTORY & EXPORT (EXCEL + PDF) */}
              {effectiveTab === 'customers' && (
                <div className="space-y-6">
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-[var(--console-text)]">
                          Platform Customer Directory
                        </h2>
                        <p className="text-xs text-[var(--console-muted)]">
                          View customer activity linked to each restaurant, search records, redact
                          PII when requested, and export filtered reports to Excel or PDF.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const restLabel =
                              customerRestFilter === 'all'
                                ? 'All Restaurants'
                                : data.restaurants.find((r) => r.id === customerRestFilter)?.name ||
                                  'Restaurant';
                            exportCustomersToExcel(filteredCustomers, restLabel);
                            flash(`Exported ${filteredCustomers.length} customer record(s) to Excel.`);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] text-xs font-semibold text-[var(--console-text)] hover:bg-[var(--console-glass)]"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--console-success-text)]" />
                          Export Excel (.xlsx)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const restLabel =
                              customerRestFilter === 'all'
                                ? 'All Restaurants'
                                : data.restaurants.find((r) => r.id === customerRestFilter)?.name ||
                                  'Restaurant';
                            exportCustomersToPdf(
                              filteredCustomers,
                              data.platformSettings?.companyName || 'DineGrid',
                              restLabel
                            );
                            flash(`Exported ${filteredCustomers.length} customer record(s) to PDF.`);
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                          Export PDF
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 text-xs">
                      <select
                        value={customerRestFilter}
                        onChange={(e) => setCustomerRestFilter(e.target.value)}
                        className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-semibold placeholder:text-[var(--console-muted)]"
                      >
                        <option value="all">All Restaurants</option>
                        {data.restaurants.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={customerSearch}
                          onChange={(e) => setCustomerSearch(e.target.value)}
                          placeholder="Search customer name, phone, email, area, or restaurant..."
                          className="w-full h-9 pl-8 pr-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                        <div className="text-[var(--console-muted)]">Matched Customers</div>
                        <div className="text-lg font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                          {filteredCustomers.length}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[var(--console-glass)] border border-[var(--console-glass-border)]">
                        <div className="text-[var(--console-muted)]">Combined Orders</div>
                        <div className="text-lg font-mono font-bold text-[var(--console-text)] mt-0.5 tabular-nums">
                          {filteredCustomers.reduce((s, c) => s + c.ordersCount, 0)}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[var(--console-accent-soft)]/60 border border-[var(--console-accent-border)]">
                        <div className="text-[var(--console-accent)]">Combined Spend</div>
                        <div className="text-lg font-mono font-bold text-[var(--console-accent)] mt-0.5 tabular-nums">
                          {formatPKRCode(
                            filteredCustomers.reduce((s, c) => s + c.totalSpent, 0)
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {filteredCustomers.length === 0 ? (
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-10 text-center text-xs text-[var(--console-muted)]">
                      No matching customer records found.
                    </div>
                  ) : (
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-glass)] text-[var(--console-muted)]">
                              <th className="py-3 px-4 font-semibold">Customer</th>
                              <th className="py-3 px-4 font-semibold">Restaurant</th>
                              <th className="py-3 px-4 font-semibold">Last Area</th>
                              <th className="py-3 px-4 font-semibold text-right">Orders</th>
                              <th className="py-3 px-4 font-semibold text-right">Total Spent</th>
                              <th className="py-3 px-4 font-semibold">Last Order</th>
                              <th className="py-3 px-4 font-semibold text-right">Privacy</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--console-divider)]">
                            {filteredCustomers.map((c) => (
                              <tr key={`${c.restaurantId}_${c.mobile}`} className="hover:bg-[var(--console-glass)]">
                                <td className="py-3 px-4">
                                  <div className="font-semibold text-[var(--console-text)]">{c.name}</div>
                                  <div className="font-mono text-[11px] text-[var(--console-muted)]">
                                    {c.mobile}
                                    {c.email ? ` · ${c.email}` : ''}
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-medium text-[var(--console-text)]">
                                  {c.restaurantName}
                                </td>
                                <td className="py-3 px-4 text-[var(--console-muted)]">
                                  {c.lastDeliveryArea || 'Pickup / Dine-In'}
                                </td>
                                <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                                  {c.ordersCount}
                                </td>
                                <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[var(--console-text)]">
                                  {formatPKRCode(c.totalSpent)}
                                </td>
                                <td className="py-3 px-4">
                                  <OrderNumberLink
                                    orderId={c.lastOrderId || c.lastOrderNumber}
                                    orderNumber={c.lastOrderNumber}
                                    onSelect={setSelectedOrderId}
                                  />
                                  <div className="text-[11px] text-[var(--console-muted)] font-mono">
                                    {formatDateOnly(c.lastOrderAt)}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  {c.redacted ? (
                                    <span className="px-2 py-0.5 rounded bg-[var(--console-glass)] text-[var(--console-muted)] font-semibold">
                                      PII Redacted
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmState({
                                          title: `Delete customer PII for ${c.name}?`,
                                          description: `Redacts name, phone, address, and email across ${c.ordersCount} order(s) for ${c.restaurantName}. Financial totals remain intact.`,
                                          confirmLabel: 'Redact Customer Data',
                                          tone: 'danger',
                                          onConfirm: async () => {
                                            await apiRequest(
                                              `/api/super/customers/${c.restaurantId}/${encodeURIComponent(c.mobile)}`,
                                              { method: 'DELETE' }
                                            );
                                            flash(`Customer PII redacted for ${c.name}.`);
                                            await loadOverview();
                                          },
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--console-danger-border)] text-[var(--console-danger-text)] font-semibold hover:bg-[var(--console-danger-soft)]"
                                    >
                                      <Trash2 className="w-3 h-3" /> Redact PII
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB: CUSTOM FREE TRIAL MANAGEMENT */}
              {effectiveTab === 'trials' && (
                <TrialManagementTab
                  canEdit={canRestEdit}
                  onChanged={async () => {
                    await loadOverview();
                    onDataChanged();
                  }}
                  onFlash={flash}
                />
              )}

              {/* TAB 5: BILLING, 30-DAY SCHEDULER & PAYMENT PROOFS */}
              {effectiveTab === 'billing' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
                      <div className="text-xs text-[var(--console-muted)]">Total Received (Paid)</div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-success-text)] mt-1 tabular-nums">
                        {formatPKRCode(data.kpis.paidAmountTotal)}
                      </div>
                    </div>
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
                      <div className="text-xs text-[var(--console-muted)]">Unpaid Invoices</div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-warning-text)] mt-1 tabular-nums">
                        {formatPKRCode(data.kpis.unpaidAmount)}
                      </div>
                    </div>
                    <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
                      <div className="text-xs text-[var(--console-muted)]">Overdue Invoices</div>
                      <div className="text-2xl font-mono font-bold text-[var(--console-danger-text)] mt-1 tabular-nums">
                        {formatPKRCode(data.kpis.overdueAmount)}
                      </div>
                    </div>
                  </div>

                  {/* Automated 30-Day Cycle Billing Bar */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] text-[var(--console-text)] rounded-[20px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-bold flex items-center gap-2">
                        <RefreshCw className="w-4 h-4 text-[var(--console-accent)]" />
                        Automated 30-Day Billing Scheduler
                      </div>
                      <p className="text-xs text-[var(--console-muted)] mt-0.5">
                        Invoices are auto-generated server-side every 30 days from each
                        restaurant&apos;s onboarding activation date with duplicate prevention.{' '}
                        {data.lastSchedulerRunAt
                          ? `Last run: ${formatDateTime(data.lastSchedulerRunAt)}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={schedulerRunning || !canInvoicesCreate}
                      onClick={handleRunBillingScheduler}
                      className={`self-start sm:self-center inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold shrink-0 disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                    >
                      {schedulerRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      Run 30-Day Cycle Check
                    </button>
                  </div>

                  {/* Invoice Filters, Search & Manual Monthly Run */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#FFFFFF] border border-[var(--console-glass-border)] rounded-[14px]">
                        {(['all', 'draft', 'unpaid', 'paid', 'overdue'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setInvoiceFilter(st)}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-[10px] capitalize transition-colors ${
                              invoiceFilter === st
                                ? 'bg-[var(--console-accent)] text-white'
                                : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={invoiceSearch}
                          onChange={(e) => setInvoiceSearch(e.target.value)}
                          placeholder="Search invoice # (e.g. INV-000001) or restaurant..."
                          className={`h-9 pl-8 pr-3 w-64 max-w-full text-xs ${CONSOLE_UI.input}`}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="month"
                        value={billingMonth}
                        onChange={(e) => setBillingMonth(e.target.value)}
                        className="h-9 px-3 rounded-[12px] border border-[var(--console-glass-border)] bg-[#FFFFFF] text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={!canInvoicesCreate}
                        onClick={handleGenerateInvoices}
                        className={`px-4 h-9 text-xs font-semibold whitespace-nowrap disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                      >
                        Generate Monthly Invoices
                      </button>
                    </div>
                  </div>

                  {/* Desktop Invoice Table */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-glass)] text-[var(--console-muted)]">
                            <th className="py-3 px-4 font-semibold">Invoice #</th>
                            <th className="py-3 px-4 font-semibold">Restaurant</th>
                            <th className="py-3 px-4 font-semibold">Period / Due</th>
                            <th className="py-3 px-4 font-semibold">Status &amp; Boss Visibility</th>
                            <th className="py-3 px-4 font-semibold text-right">Fixed + Comm.</th>
                            <th className="py-3 px-4 font-semibold text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--console-divider)]">
                          {filteredInvoices.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 px-4 text-center text-xs text-[var(--console-muted)]">
                                No invoices match your selected status filter or search query.
                              </td>
                            </tr>
                          ) : filteredInvoices.map((inv) => {
                            const rest = data.restaurants.find((r) => r.id === inv.restaurantId);
                            const isVisibleToBoss = inv.visibleToBoss ?? inv.status !== 'draft';
                            return (
                              <tr key={inv.id} className="hover:bg-[var(--console-glass)]">
                                <td className="py-3 px-4 font-mono font-bold text-[var(--console-text)]">
                                  {inv.invoiceNumber}
                                  {inv.cycleNumber ? (
                                    <div className="text-[10px] font-sans font-normal text-[var(--console-muted)]">
                                      30d Cycle #{inv.cycleNumber}
                                    </div>
                                  ) : null}
                                </td>
                                <td className="py-3 px-4 font-semibold text-[var(--console-text)]">
                                  {inv.restaurantName}
                                  <div className="text-[11px] font-normal text-[var(--console-muted)] flex flex-wrap items-center gap-1.5 mt-0.5">
                                    <span className="px-1.5 py-0.5 rounded bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[10px] font-semibold">
                                      {inv.billingMode === 'PER_ORDER' ? 'Per-Order' : 'Monthly Sub'}
                                    </span>
                                    <span>
                                      {inv.lines.length} branches · Sales{' '}
                                      {formatPKRCode(inv.totalPreDiscountSales)}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-[var(--console-muted)]">
                                  <div>{inv.periodLabel}</div>
                                  <div className="font-mono text-[11px]">Due {inv.dueDate}</div>
                                </td>
                                <td className="py-3 px-4 font-semibold uppercase">
                                  <span
                                    className={
                                      inv.status === 'paid'
                                        ? 'text-[var(--console-success-text)]'
                                        : inv.status === 'overdue'
                                          ? 'text-[var(--console-danger-text)]'
                                          : inv.status === 'draft'
                                            ? 'text-[var(--console-muted)]'
                                            : 'text-[var(--console-warning-text)]'
                                    }
                                  >
                                    {inv.status}
                                  </span>
                                  <div className="mt-1 normal-case">
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] text-[10px] font-semibold ${
                                        isVisibleToBoss ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                                      }`}
                                    >
                                      {isVisibleToBoss ? (
                                        <>
                                          <Eye className="w-3 h-3" />
                                          Visible to Boss
                                        </>
                                      ) : (
                                        <>
                                          <EyeOff className="w-3 h-3" />
                                          Hidden Draft
                                        </>
                                      )}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums">
                                  <div className="font-bold text-[var(--console-text)]">
                                    {formatPKRCode(inv.grandTotal)}
                                  </div>
                                  <div className="text-[11px] text-[var(--console-muted)]">
                                    {inv.billingMode === 'PER_ORDER'
                                      ? `Orders ${formatPKR(inv.totalOrderServiceFee || 0)} + Comm ${formatPKR(inv.totalCommission)}`
                                      : `${formatPKR(inv.totalFixedFee)} + Comm ${formatPKR(inv.totalCommission)}`}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="inline-flex flex-wrap justify-end gap-1.5">
                                    <button
                                      type="button"
                                      disabled={!canInvoicesManage || togglingInvoiceVisId === inv.id}
                                      onClick={() => void handleToggleInvoiceVisibility(inv)}
                                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[12px] text-xs font-semibold transition-colors disabled:opacity-50 ${
                                        isVisibleToBoss
                                          ? 'border border-[var(--console-glass-border)] text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]'
                                          : 'bg-[var(--console-accent)] text-white hover:bg-[var(--console-accent-hover)]'
                                      }`}
                                    >
                                      {isVisibleToBoss ? (
                                        <>
                                          <EyeOff className="w-3 h-3" />
                                          Hide from Boss
                                        </>
                                      ) : (
                                        <>
                                          <Eye className="w-3 h-3" />
                                          Make Visible
                                        </>
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setViewingInvoice(inv)}
                                      className="px-2.5 py-1 rounded-[16px] border border-[var(--console-glass-border)] font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)]"
                                    >
                                      PDF
                                    </button>
                                    {inv.status !== 'paid' && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => handleSendInvoice(inv, 'WhatsApp')}
                                          className="px-2.5 py-1 rounded-[16px] border border-[var(--console-glass-border)] font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)]"
                                        >
                                          Send
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!canInvoicesManage}
                                          onClick={() => setPayingInvoice(inv)}
                                          className="px-2.5 py-1 rounded-[12px] bg-[var(--console-success-solid)] text-white font-semibold hover:bg-[var(--console-success-solid-hover)] disabled:opacity-50"
                                        >
                                          Mark Paid
                                        </button>
                                      </>
                                    )}
                                    {inv.status === 'overdue' && rest && !rest.suspended && (
                                      <button
                                        type="button"
                                        disabled={!canRestEdit}
                                        onClick={() =>
                                          handleToggleRestaurant(
                                            rest.id,
                                            { suspended: true },
                                            `${rest.name} manually suspended for overdue invoice.`
                                          )
                                        }
                                        className="px-2.5 py-1 rounded-[12px] bg-[var(--console-danger-solid)] text-white font-semibold hover:bg-[var(--console-danger-solid-hover)] disabled:opacity-50"
                                      >
                                        Suspend
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmState({
                                          title: `Void / Delete ${inv.invoiceNumber}?`,
                                          description:
                                            inv.status === 'draft'
                                              ? 'Draft invoice will be permanently deleted.'
                                              : 'Issued invoice will be marked voided & archived for financial audit integrity.',
                                          confirmLabel:
                                            inv.status === 'draft' ? 'Delete' : 'Void & Archive',
                                          tone: 'danger',
                                          onConfirm: async () => {
                                            await apiRequest(`/api/super/invoices/${inv.id}`, {
                                              method: 'DELETE',
                                            });
                                            flash(`Invoice ${inv.invoiceNumber} voided/deleted.`);
                                            await loadOverview();
                                          },
                                        })
                                      }
                                      className="px-2 py-1 rounded border border-[var(--console-danger-border)] text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)]"
                                      title="Void or delete invoice"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* PAYMENT PROOF VERIFICATION QUEUE */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-[var(--console-text)]">
                          Restaurant Payment Proof Verification Queue
                        </h3>
                        <p className="text-xs text-[var(--console-muted)]">
                          Review submitted screenshots. Approving marks the linked invoice Paid
                          atomically; rejecting requires an explanation visible to the restaurant.
                        </p>
                      </div>
                      <div className="flex items-center gap-1 p-1 bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] rounded-[14px] self-start">
                        {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setProofFilter(st)}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-[10px] capitalize ${
                              proofFilter === st
                                ? 'bg-[var(--console-accent)] text-white'
                                : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredProofs.length === 0 ? (
                      <div className="text-xs text-[var(--console-muted)] py-6 text-center">
                        No payment submissions matching the selected filter.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredProofs.map((sub) => (
                          <div
                            key={sub.id}
                            className="rounded-[20px] border border-[var(--console-glass-border)] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <ProtectedProofImage
                                src={sub.proofImageUrl}
                                alt={`Proof ${sub.transactionRef}`}
                                className="h-20 w-24 shrink-0"
                              />
                              <div className="space-y-1 min-w-0 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-bold text-[var(--console-text)]">
                                    {sub.restaurantName}
                                  </span>
                                  <span className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                                    {formatPKRCode(sub.amount)}
                                  </span>
                                  <span className="font-mono text-[var(--console-muted)]">
                                    Ref: {sub.transactionRef}
                                  </span>
                                  {sub.invoiceNumber && (
                                    <span className="px-2 py-0.5 rounded bg-[var(--console-glass)] font-mono text-[var(--console-text)]/85">
                                      {sub.invoiceNumber}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[var(--console-muted)]">
                                  {sub.methodUsed} · Paid {formatDateOnly(sub.paymentDate)} ·
                                  Submitted {formatDateTime(sub.createdAt)} by {sub.submittedByName}{' '}
                                  ({sub.submittedByRole})
                                </div>
                                {sub.notes && (
                                  <div className="text-[var(--console-muted)]">Note: {sub.notes}</div>
                                )}
                                {sub.status === 'rejected' && sub.rejectionRemark && (
                                  <div className="text-[var(--console-danger-text)] bg-[var(--console-danger-soft)] border border-[var(--console-danger-border)] rounded px-2.5 py-1">
                                    Rejected by {sub.reviewedByName}: {sub.rejectionRemark}
                                  </div>
                                )}
                                {sub.status === 'approved' && sub.reviewedAt && (
                                  <div className="text-[var(--console-success-text)]">
                                    Approved {formatDateTime(sub.reviewedAt)} by{' '}
                                    {sub.reviewedByName}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <span
                                className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold uppercase ${
                                  sub.status === 'approved'
                                    ? 'bg-[var(--console-success-soft)] border-[var(--console-success-border)] text-[var(--console-success-text)]'
                                    : sub.status === 'rejected'
                                      ? 'bg-[var(--console-danger-soft)] border-[var(--console-danger-border)] text-[var(--console-danger-text)]'
                                      : 'bg-[var(--console-warning-soft)] border-[var(--console-warning-border)] text-[var(--console-warning-text)]'
                                }`}
                              >
                                {sub.status}
                              </span>

                              {sub.status === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={verifyingProofId === sub.id || !canPaymentsVerify}
                                    onClick={() => handleApproveProof(sub)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[12px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white text-xs font-semibold disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={verifyingProofId === sub.id || !canPaymentsVerify}
                                    onClick={() => {
                                      setRejectingProof(sub);
                                      setRejectionRemark('');
                                    }}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[12px] bg-[var(--console-danger-solid)] hover:bg-[var(--console-danger-solid-hover)] text-white text-xs font-semibold disabled:opacity-50"
                                  >
                                    <XCircle className="w-3.5 h-3.5" /> Reject
                                  </button>
                                </>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    title: `Remove payment submission ${sub.transactionRef}?`,
                                    description:
                                      sub.status === 'approved'
                                        ? 'Approved payment proofs are archived so financial audit history stays intact.'
                                        : 'This pending or rejected proof record and its uploaded screenshot will be deleted.',
                                    confirmLabel:
                                      sub.status === 'approved' ? 'Archive Proof' : 'Delete Proof',
                                    tone: 'danger',
                                    onConfirm: async () => {
                                      await apiRequest(`/api/super/payment-submissions/${sub.id}`, {
                                        method: 'DELETE',
                                      });
                                      flash('Payment proof submission removed/archived.');
                                      await loadOverview();
                                    },
                                  })
                                }
                                className="p-1.5 rounded-lg border border-[var(--console-danger-border)] text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)]"
                                title="Delete or archive proof"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 6: USER ACCOUNTS */}
              {effectiveTab === 'users' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1 p-1 bg-[#FFFFFF] border border-[var(--console-glass-border)] rounded-[14px]">
                      {(['all', 'boss', 'manager', 'staff'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setUserRoleFilter(r)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-[10px] capitalize transition-colors ${
                            userRoleFilter === r
                              ? 'bg-[var(--console-accent)] text-white'
                              : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search name, 6-digit ID, username, or email..."
                      className={`h-9 px-3 text-xs w-full sm:w-72 ${CONSOLE_UI.input}`}
                    />
                  </div>

                  <div className={`${CONSOLE_UI.cardSm} overflow-hidden`}>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                            <th className="py-3 px-4 font-semibold">User</th>
                            <th className="py-3 px-4 font-semibold">Role</th>
                            <th className="py-3 px-4 font-semibold">Restaurant / Branch</th>
                            <th className="py-3 px-4 font-semibold">Status</th>
                            <th className="py-3 px-4 font-semibold text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--console-divider)]">
                          {filteredUsers.map((u) => {
                            const rest = data.restaurants.find((r) => r.id === u.restaurantId);
                            const br = data.branches.find((b) => b.id === u.branchId);
                            return (
                              <tr key={u.id}>
                                <td className="py-3 px-4">
                                  <div className="font-semibold text-[var(--console-text)]">{u.name}</div>
                                  <div className="font-mono text-[11px] text-[var(--console-muted)]">
                                    ID: {u.userCode}
                                  </div>
                                  <div className="font-mono text-[11px] text-[var(--console-muted)]">
                                    {u.username} · {u.email}
                                  </div>
                                </td>
                                <td className="py-3 px-4 capitalize font-medium">{u.role}</td>
                                <td className="py-3 px-4 text-[var(--console-muted)]">
                                  {rest?.name || '—'}
                                  {br ? ` / ${br.name}` : ''}
                                </td>
                                <td className="py-3 px-4">
                                  <span
                                    className={`font-semibold ${
                                      u.disabled ? 'text-[var(--console-danger-text)]' : 'text-[var(--console-success-text)]'
                                    }`}
                                  >
                                    {u.disabled ? 'Disabled' : 'Active'}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleResetUserPassword(u)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[16px] border border-[var(--console-glass-border)] font-semibold text-[var(--console-text)] hover:bg-[var(--console-glass-hover)]"
                                    >
                                      <KeyRound className="w-3 h-3" /> Reset Pass
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateUser(
                                          u,
                                          { forceLogout: true },
                                          `Forced logout for ${u.username}.`
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-[16px] border border-[var(--console-glass-border)] text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)]"
                                    >
                                      Force Logout
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateUser(
                                          u,
                                          { disabled: !u.disabled },
                                          `${u.username} ${u.disabled ? 'enabled' : 'disabled'}.`
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-[16px] border border-[var(--console-glass-border)] text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)]"
                                    >
                                      {u.disabled ? 'Enable' : 'Disable'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmState({
                                          title: `Delete user ${u.username}?`,
                                          description: `Permanently delete ${u.name}'s (${u.role}) account.`,
                                          confirmLabel: 'Delete User',
                                          tone: 'danger',
                                          onConfirm: async () => {
                                            await apiRequest(`/api/super/users/${u.id}`, {
                                              method: 'DELETE',
                                            });
                                            flash(`Deleted user ${u.username}.`);
                                            await loadOverview();
                                          },
                                        })
                                      }
                                      className="p-1 rounded border border-[var(--console-danger-border)] text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)]"
                                      title="Delete user"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 7: MODULES / FEATURES (Restaurant + Branch-Wise Controls) */}
              {effectiveTab === 'features' && (
                <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] overflow-hidden">
                  <div className="px-5 py-4 border-b border-[var(--console-glass-border)]">
                    <h2 className="text-sm font-bold text-[var(--console-text)]">
                      Branch-Wise Module Controls — Built-in POS, Dine-In QR &amp; Web Ordering
                    </h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Toggle POS Terminal, Dine-In QR Table Ordering, and Customer Web Ordering independently per branch, alongside restaurant-wide defaults.
                    </p>
                  </div>
                  <div className="divide-y divide-[var(--console-divider)]">
                    {data.restaurants.map((r) => {
                      const posEnabled = r.permissions?.posModuleEnabled !== false;
                      const restBranches = data.branches.filter((b) => b.restaurantId === r.id);
                      return (
                        <div key={r.id} className="px-5 py-4 space-y-4 text-xs">
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            <div>
                              <div className="text-sm font-semibold text-[var(--console-text)] flex items-center gap-2">
                                <Store className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                                {r.name}
                              </div>
                              <div className="text-[var(--console-muted)] mt-1 flex flex-wrap gap-x-3 gap-y-1">
                                <span>
                                  Restaurant POS:{' '}
                                  <strong className={posEnabled ? 'text-[var(--console-success-text)]' : 'text-[var(--console-danger-text)]'}>
                                    {posEnabled ? 'Enabled' : 'Disabled'}
                                  </strong>
                                </span>
                                <span>·</span>
                                <span>
                                  Restaurant Dine-In:{' '}
                                  <strong className={r.dineInEnabled ? 'text-[var(--console-success-text)]' : 'text-[var(--console-text)]/85'}>
                                    {r.dineInEnabled ? 'Enabled' : 'Disabled'}
                                  </strong>
                                </span>
                                <span>·</span>
                                <span>
                                  Web Storefront:{' '}
                                  <strong className={r.orderingEnabled ? 'text-[var(--console-success-text)]' : 'text-[var(--console-danger-text)]'}>
                                    {r.orderingEnabled ? 'Enabled' : 'Paused'}
                                  </strong>
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={!canRestEdit}
                                onClick={() =>
                                  handleToggleRestaurant(
                                    r.id,
                                    { permissions: { posModuleEnabled: !posEnabled } },
                                    `POS module ${posEnabled ? 'disabled' : 'enabled'} for ${r.name}.`
                                  )
                                }
                                className={`px-3.5 py-2 rounded-[14px] font-semibold disabled:opacity-50 whitespace-nowrap ${
                                  posEnabled
                                    ? 'bg-[var(--console-accent)] text-white'
                                    : CONSOLE_UI.btnSecondary
                                }`}
                              >
                                {posEnabled ? 'Disable All POS' : 'Enable POS'}
                              </button>
                              <button
                                type="button"
                                disabled={!canRestEdit}
                                onClick={() =>
                                  handleToggleRestaurant(
                                    r.id,
                                    { dineInEnabled: !r.dineInEnabled },
                                    `Dine-in module ${r.dineInEnabled ? 'disabled' : 'enabled'} for ${r.name}.`
                                  )
                                }
                                className={`px-3.5 py-2 rounded-[14px] font-semibold disabled:opacity-50 whitespace-nowrap ${
                                  r.dineInEnabled
                                    ? 'bg-[var(--console-success-solid)] text-white hover:bg-[var(--console-success-solid-hover)]'
                                    : CONSOLE_UI.btnSecondary
                                }`}
                              >
                                {r.dineInEnabled ? 'Disable All Dine-In' : 'Enable Dine-In'}
                              </button>
                            </div>
                          </div>

                          {/* Branch-Wise Module Matrix */}
                          {restBranches.length > 0 && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                              {restBranches.map((br) => {
                                const brPos = br.posEnabled !== undefined ? br.posEnabled : posEnabled;
                                const brDine = br.dineInEnabled !== undefined ? br.dineInEnabled : r.dineInEnabled;
                                const brWeb = br.webOrderingEnabled !== false;
                                return (
                                  <div
                                    key={br.id}
                                    className="p-3 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-semibold text-[var(--console-text)] truncate">
                                        {br.name} ({br.code})
                                      </div>
                                      <div className="text-[11px] text-[var(--console-muted)] truncate">
                                        {br.city}
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        disabled={!canRestEdit}
                                        onClick={() =>
                                          handleToggleBranchModule(
                                            br,
                                            { posEnabled: !brPos },
                                            `POS ${brPos ? 'disabled' : 'enabled'}.`
                                          )
                                        }
                                        className={`px-2.5 py-1.5 rounded-[10px] text-[11px] font-semibold whitespace-nowrap ${
                                          brPos ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeNeutral
                                        }`}
                                      >
                                        POS: {brPos ? 'ON' : 'OFF'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!canRestEdit}
                                        onClick={() =>
                                          handleToggleBranchModule(
                                            br,
                                            { dineInEnabled: !brDine },
                                            `Dine-In QR ${brDine ? 'disabled' : 'enabled'}.`
                                          )
                                        }
                                        className={`px-2.5 py-1.5 rounded-[10px] text-[11px] font-semibold whitespace-nowrap ${
                                          brDine ? CONSOLE_UI.badgeAccent : CONSOLE_UI.badgeNeutral
                                        }`}
                                      >
                                        Dine-In QR: {brDine ? 'ON' : 'OFF'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!canRestEdit}
                                        onClick={() =>
                                          handleToggleBranchModule(
                                            br,
                                            { webOrderingEnabled: !brWeb },
                                            `Customer Web Ordering ${brWeb ? 'disabled' : 'enabled'}.`
                                          )
                                        }
                                        className={`px-2.5 py-1.5 rounded-[10px] text-[11px] font-semibold whitespace-nowrap ${
                                          brWeb ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeDanger
                                        }`}
                                      >
                                        Web Order: {brWeb ? 'ON' : 'OFF'}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 8: DOMAINS */}
              {effectiveTab === 'domains' && (
                <div className="space-y-6">
                  <form
                    onSubmit={handleAddDomain}
                    className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-3"
                  >
                    <h2 className="text-sm font-bold text-[var(--console-text)]">
                      Add Custom Restaurant Domain
                    </h2>
                    <p className="text-xs text-[var(--console-muted)]">
                      Instruct the restaurant to add an <code className="font-mono">A</code> record
                      pointing to{' '}
                      <strong className="font-mono text-[var(--console-text)]">
                        {data.platformSettings.serverIp}
                      </strong>{' '}
                      or a <code className="font-mono">CNAME</code> to their subdomain. One domain
                      can belong to only one restaurant.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={newDomRestId}
                        onChange={(e) => setNewDomRestId(e.target.value)}
                        className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] text-xs bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                      >
                        {data.restaurants.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        required
                        value={newDomHost}
                        onChange={(e) => setNewDomHost(e.target.value)}
                        placeholder="e.g. order.myrestaurant.pk"
                        className="flex-1 h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] text-xs font-mono placeholder:text-[var(--console-muted)]"
                      />
                      <button
                        type="submit"
                        disabled={!canRestEdit && !canBrandingEdit}
                        className={`px-4 h-9 text-xs font-semibold shrink-0 disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                      >
                        Add Domain
                      </button>
                    </div>
                  </form>

                  <div className={`${CONSOLE_UI.cardSm} overflow-hidden`}>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                          <th className="py-3 px-4 font-semibold">Hostname</th>
                          <th className="py-3 px-4 font-semibold">Restaurant</th>
                          <th className="py-3 px-4 font-semibold">DNS / Status</th>
                          <th className="py-3 px-4 font-semibold">SSL</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--console-divider)]">
                        {data.domains.map((dom) => {
                          const rest = data.restaurants.find((r) => r.id === dom.restaurantId);
                          return (
                            <tr key={dom.id}>
                              <td className="py-3 px-4 font-mono font-semibold text-[var(--console-text)]">
                                {dom.hostname}
                                {dom.isPrimary ? (
                                  <span className="font-sans text-[11px] text-[var(--console-success-text)] ml-2">
                                    Primary
                                  </span>
                                ) : null}
                              </td>
                              <td className="py-3 px-4">{rest?.name}</td>
                              <td className="py-3 px-4">
                                <span
                                  className={`font-semibold uppercase ${
                                    dom.status === 'active' ? 'text-[var(--console-success-text)]' : 'text-[var(--console-warning-text)]'
                                  }`}
                                >
                                  {dom.status}
                                </span>
                                {dom.status === 'pending' && (
                                  <div className="text-[11px] font-mono text-[var(--console-muted)]">
                                    A → {dom.dnsTargetIp} or CNAME → {dom.dnsCnameTarget}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 font-semibold uppercase text-[var(--console-text)]/85">
                                {dom.sslStatus === 'issued' ? (
                                  <span className="inline-flex items-center gap-1 text-[var(--console-success-text)]">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Issued
                                  </span>
                                ) : (
                                  'Pending'
                                )}
                              </td>
                              <td className="py-3 px-4 text-right space-x-2">
                                {dom.status !== 'active' && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/super/domains/${dom.id}/verify`, {
                                        method: 'POST',
                                      });
                                      flash(`Verified DNS & issued SSL for ${dom.hostname}.`);
                                      loadOverview();
                                    }}
                                    className={`px-3 py-1 rounded-[10px] font-semibold ${CONSOLE_UI.btnPrimary}`}
                                  >
                                    Verify DNS
                                  </button>
                                )}
                                {dom.status === 'active' && !dom.isPrimary && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/super/domains/${dom.id}/primary`, {
                                        method: 'POST',
                                      });
                                      flash(`Set ${dom.hostname} as primary domain.`);
                                      loadOverview();
                                    }}
                                    className="px-3 py-1 rounded-[16px] border border-[var(--console-glass-border)] font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass-hover)]"
                                  >
                                    Make Primary
                                  </button>
                                )}
                                {!(dom.isPrimary && dom.type === 'subdomain') && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        title: `Delete domain ${dom.hostname}?`,
                                        description:
                                          'Removes this custom domain record from the restaurant.',
                                        confirmLabel: 'Remove Domain',
                                        tone: 'danger',
                                        onConfirm: async () => {
                                          await apiRequest(`/api/super/domains/${dom.id}`, {
                                            method: 'DELETE',
                                          });
                                          flash(`Removed domain ${dom.hostname}.`);
                                          await loadOverview();
                                        },
                                      })
                                    }
                                    className="p-1 rounded border border-[var(--console-danger-border)] text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)] align-middle"
                                    title="Delete domain"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB: LIVE SUPPORT CHAT INBOX */}
              {effectiveTab === 'support' && (
                <SupportChatWidget mode="super_admin" user={user} onFeedback={flash} />
              )}

              {/* TAB 9: ACTIVITY LOGS */}
              {effectiveTab === 'logs' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      value={logRestFilter}
                      onChange={(e) => setLogRestFilter(e.target.value)}
                      className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] text-xs placeholder:text-[var(--console-muted)]"
                    >
                      <option value="">All Restaurants</option>
                      {data.restaurants.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={logActionFilter}
                      onChange={(e) => setLogActionFilter(e.target.value)}
                      placeholder="Filter by 6-digit User ID, actor name, or action..."
                      className={`h-9 px-3 text-xs w-full sm:w-80 ${CONSOLE_UI.input}`}
                    />
                    <span className="text-xs text-[var(--console-muted)] ml-auto">
                      Immutable audit retention on billing, verification &amp; security events
                    </span>
                  </div>

                  <div className={`${CONSOLE_UI.cardSm} overflow-hidden`}>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                            <th className="py-2.5 px-4 font-semibold">Time</th>
                            <th className="py-2.5 px-4 font-semibold">Actor</th>
                            <th className="py-2.5 px-4 font-semibold">Tenant / Branch</th>
                            <th className="py-2.5 px-4 font-semibold">Action</th>
                            <th className="py-2.5 px-4 font-semibold">Change</th>
                            <th className="py-2.5 px-4 font-semibold text-right">IP / Retention</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--console-divider)]">
                          {filteredLogs.map((log) => (
                            <tr key={log.id}>
                              <td className="py-2.5 px-4 font-mono text-[var(--console-muted)] whitespace-nowrap">
                                {formatDateTime(log.at)}
                              </td>
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-[var(--console-text)]">{log.userName}</div>
                                <div className="text-[11px] font-mono text-[var(--console-muted)]">
                                  {log.userCode ? `ID: ${log.userCode} · ` : ''}
                                  <span className="font-sans capitalize">{log.role.replace('_', ' ')}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-[var(--console-muted)]">
                                {log.restaurantName || 'Platform'}
                                {log.branchName ? ` / ${log.branchName}` : ''}
                              </td>
                              <td className="py-2.5 px-4 font-mono font-semibold text-[var(--console-text)]">
                                {log.action}
                              </td>
                              <td className="py-2.5 px-4 text-[var(--console-muted)]">
                                {log.oldValue ? `${log.oldValue} → ` : ''}
                                {log.newValue || '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono text-[var(--console-muted)]">
                                <div className="inline-flex items-center gap-2">
                                  <span>{log.ipAddress}</span>
                                  {log.protectedRetention ? (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--console-glass)] text-[var(--console-muted)] font-sans text-[10px]"
                                      title="Protected financial / audit retention log"
                                    >
                                      <Lock className="w-2.5 h-2.5" /> Protected
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmState({
                                          title: 'Prune non-financial log entry?',
                                          description: `Deletes log "${log.action}". Protected financial logs remain locked.`,
                                          confirmLabel: 'Delete Log',
                                          tone: 'warning',
                                          onConfirm: async () => {
                                            await apiRequest(`/api/super/logs/${log.id}`, {
                                              method: 'DELETE',
                                            });
                                            flash('Activity log entry pruned.');
                                            await loadOverview();
                                          },
                                        })
                                      }
                                      className="p-1 rounded border border-[var(--console-danger-border)] text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)]"
                                      title="Prune log entry"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 10: PLATFORM SETTINGS + RECEIPT BRANDING + CENTRALIZED PAYMENTS */}
              {effectiveTab === 'settings' && settingsDraft && (
                <div className="space-y-6">
                  {/* Super Admin Receipt Header, Footer, Logo & Live Preview */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-6 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                      <div>
                        <h2 className="text-base font-bold text-[var(--console-text)] flex items-center gap-2">
                          <Receipt className="w-4 h-4 text-[var(--console-accent)]" />
                          Platform Receipt Branding, Header/Footer Text &amp; Live Preview
                        </h2>
                        <p className="text-xs text-[var(--console-muted)] mt-0.5">
                          Header text, footer text, and receipt logo are strictly controlled by Super
                          Admin across all restaurant receipts. Restaurant owners can only preview
                          and pick layout styles.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                      <form
                        onSubmit={handleSaveReceiptSettings}
                        className="lg:col-span-7 space-y-4 text-xs"
                      >
                        {/* Logo upload row */}
                        <div className="rounded-[20px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] p-4 flex flex-wrap items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            {receiptDraft.logoUrl ? (
                              <img
                                src={receiptDraft.logoUrl}
                                alt="Platform receipt logo"
                                className="h-12 w-24 rounded border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] object-contain p-1"
                              />
                            ) : (
                              <div className="h-12 w-24 rounded border border-dashed border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] flex items-center justify-center text-[11px] text-[var(--console-muted)]">
                                No Logo
                              </div>
                            )}
                            <div>
                              <div className="font-bold text-[var(--console-text)]">Receipt Header Logo</div>
                              <div className="text-[11px] text-[var(--console-muted)]">
                                Displayed at the top of 80mm/88mm thermal receipts
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              id="receipt-logo-upload"
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) handleReceiptLogoUpload('upload', file);
                              }}
                            />
                            <label
                              htmlFor="receipt-logo-upload"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] font-semibold text-[var(--console-text)] hover:bg-[var(--console-glass)] cursor-pointer"
                            >
                              {uploadingReceiptLogo ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              {receiptDraft.logoUrl ? 'Replace Logo' : 'Upload Logo'}
                            </label>
                            {receiptDraft.logoUrl && (
                              <button
                                type="button"
                                onClick={() => handleReceiptLogoUpload('remove')}
                                className="px-2.5 py-1.5 rounded-[16px] border border-[var(--console-danger-border)] bg-[var(--console-danger-soft)] text-[var(--console-danger-text)] font-semibold"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>

                        <label className="block">
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                            Receipt Header Text
                          </span>
                          <input
                            type="text"
                            value={receiptDraft.headerText}
                            onChange={(e) =>
                              setReceiptDraft({ ...receiptDraft, headerText: e.target.value })
                            }
                            placeholder="e.g. OFFICIAL TAX INVOICE · DINEGRID POS"
                            className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                          />
                        </label>

                        <label className="block">
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                            Receipt Footer Text
                          </span>
                          <textarea
                            rows={2}
                            value={receiptDraft.footerText}
                            onChange={(e) =>
                              setReceiptDraft({ ...receiptDraft, footerText: e.target.value })
                            }
                            placeholder="e.g. Thank you for dining with us! Powered by DineGrid POS"
                            className="w-full p-2.5 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                          />
                        </label>

                        <div>
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1.5">
                            Default Receipt Template (Preview Right)
                          </span>
                          <div className="grid grid-cols-2 gap-2">
                            {RECEIPT_TEMPLATES.map((tpl) => (
                              <button
                                key={tpl.id}
                                type="button"
                                onClick={() =>
                                  setReceiptDraft({ ...receiptDraft, defaultTemplateId: tpl.id })
                                }
                                className={`text-left p-2.5 rounded-[20px] border transition-colors ${
                                  receiptDraft.defaultTemplateId === tpl.id
                                    ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-soft)]/70'
                                    : 'border-[var(--console-glass-border)] hover:border-[var(--console-accent-border)]'
                                }`}
                              >
                                <div className="font-bold text-[var(--console-text)]">{tpl.name}</div>
                                <div className="text-[11px] text-[var(--console-muted)] mt-0.5">
                                  {tpl.description}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={savingReceipt || !canBrandingEdit}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                        >
                          {savingReceipt && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Save Receipt Branding &amp; Text
                        </button>
                      </form>

                      <div className="lg:col-span-5 space-y-2">
                        <div className="text-xs font-bold text-[var(--console-text)]/85">
                          Live 80mm Thermal Receipt Preview
                        </div>
                        <ReceiptTemplatePreview
                          templateId={receiptDraft.defaultTemplateId}
                          receiptSettings={receiptDraft}
                          restaurantName={data.restaurants[0]?.name || 'Karachi Grill House'}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Centralized Platform Payment Settings */}
                  <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-6 space-y-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                      <div>
                        <h2 className="text-base font-bold text-[var(--console-text)] flex items-center gap-2">
                          <CreditCard className="w-4 h-4 text-[var(--console-accent)]" />
                          Centralized Payment Settings (Visible to Restaurant Boss &amp; Managers)
                        </h2>
                        <p className="text-xs text-[var(--console-muted)] mt-0.5">
                          Manage official platform bank accounts, Raast ID, Till ID, QR codes, and
                          WhatsApp payment instructions.
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-[var(--console-muted)]">
                        Updated {cp?.updatedAt ? formatDateTime(cp.updatedAt) : 'now'}
                      </span>
                    </div>

                    <form onSubmit={handleSaveCentralMeta} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <label>
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                            Billing WhatsApp Number *
                          </span>
                          <input
                            type="text"
                            required
                            value={cpWhatsapp}
                            onChange={(e) => setCpWhatsapp(e.target.value)}
                            placeholder="+92 300 0000000"
                            className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                        </label>
                        <label>
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                            Raast ID / Phone
                          </span>
                          <input
                            type="text"
                            value={cpRaastId}
                            onChange={(e) => setCpRaastId(e.target.value)}
                            placeholder="e.g. 03001234567"
                            className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                        </label>
                        <label>
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                            Merchant Till ID Number
                          </span>
                          <input
                            type="text"
                            value={cpTillId}
                            onChange={(e) => setCpTillId(e.target.value)}
                            placeholder="e.g. 9944110022"
                            className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                        </label>
                      </div>

                      <div className="text-xs">
                        <label className="block font-semibold text-[var(--console-text)]/85 mb-1">
                          Payment Instructions for Restaurants
                        </label>
                        <textarea
                          rows={2}
                          value={cpInstructions}
                          onChange={(e) => setCpInstructions(e.target.value)}
                          placeholder="Transfer invoice amount and upload screenshot with IBFT/Raast reference ID..."
                          className="w-full p-2.5 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                        />
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={savingCentralMeta}
                          className={`px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                        >
                          {savingCentralMeta && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Save Payment Channels &amp; Instructions
                        </button>
                      </div>
                    </form>

                    {/* Raast QR & Till QR Upload Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--console-glass-border)]">
                      {(
                        [
                          { key: 'raast', label: 'Raast QR Code', url: cp?.raastQrUrl },
                          { key: 'till', label: 'Merchant Till QR Code', url: cp?.tillQrUrl },
                        ] as const
                      ).map((qr) => (
                        <div
                          key={qr.key}
                          className="rounded-[20px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] p-4 flex items-center justify-between gap-4"
                        >
                          <div className="flex items-center gap-3">
                            {qr.url ? (
                              <img
                                src={qr.url}
                                alt={qr.label}
                                className="w-16 h-16 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] object-contain p-1 shrink-0"
                              />
                            ) : (
                              <div className="w-16 h-16 rounded-lg border border-dashed border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] flex items-center justify-center text-[var(--console-muted)] shrink-0">
                                <QrCode className="w-6 h-6" />
                              </div>
                            )}
                            <div>
                              <div className="text-xs font-bold text-[var(--console-text)]">{qr.label}</div>
                              <div className="text-[11px] text-[var(--console-muted)]">
                                {qr.url ? 'Active on Payments tab' : 'No QR uploaded'}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              id={`qr-upload-${qr.key}`}
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) handleQrAction(qr.key, 'upload', undefined, file);
                              }}
                            />
                            <label
                              htmlFor={`qr-upload-${qr.key}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] text-xs font-semibold text-[var(--console-text)] hover:bg-[var(--console-glass)] cursor-pointer"
                            >
                              {qrBusyKey === `${qr.key}_global` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              {qr.url ? 'Replace' : 'Upload QR'}
                            </label>
                            {qr.url && (
                              <button
                                type="button"
                                onClick={() => handleQrAction(qr.key, 'remove')}
                                className="px-2.5 py-1.5 rounded-[16px] border border-[var(--console-danger-border)] bg-[var(--console-danger-soft)] text-[var(--console-danger-text)] text-xs font-semibold"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Bank Accounts */}
                    <div className="space-y-3 pt-2 border-t border-[var(--console-glass-border)]">
                      <h3 className="text-sm font-bold text-[var(--console-text)]">
                        Configured Bank Accounts ({cp?.bankAccounts.length || 0})
                      </h3>

                      <div className="space-y-3">
                        {(cp?.bankAccounts || []).map((bank) => (
                          <div
                            key={bank.id}
                            className="rounded-[20px] border border-[var(--console-glass-border)] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                          >
                            <div className="flex items-start gap-3">
                              {bank.qrCodeUrl ? (
                                <img
                                  src={bank.qrCodeUrl}
                                  alt={`${bank.bankName} QR`}
                                  className="w-16 h-16 rounded-lg border border-[var(--console-glass-border)] bg-[#ffffff] object-contain p-1 shrink-0"
                                />
                              ) : (
                                <div className="w-16 h-16 rounded-lg border border-dashed border-[var(--console-glass-border)] bg-[var(--console-glass)] flex items-center justify-center text-[var(--console-muted)] shrink-0">
                                  <QrCode className="w-5 h-5" />
                                </div>
                              )}
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-bold text-[var(--console-text)]">
                                    {bank.bankName}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                      bank.enabled
                                        ? 'bg-[var(--console-success-soft)] text-[var(--console-success-text)]'
                                        : 'bg-[var(--console-glass-hover)] text-[var(--console-muted)]'
                                    }`}
                                  >
                                    {bank.enabled ? 'Enabled' : 'Disabled'}
                                  </span>
                                </div>
                                <div className="text-[var(--console-muted)]">Title: {bank.accountTitle}</div>
                                <div className="font-mono text-[var(--console-text)]">
                                  Acc: {bank.accountNumber}{' '}
                                  {bank.iban ? `· IBAN: ${bank.iban}` : ''}
                                  {bank.branchCode ? ` · Branch: ${bank.branchCode}` : ''}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <input
                                id={`bank-qr-${bank.id}`}
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (file) handleQrAction('bank', 'upload', bank.id, file);
                                }}
                              />
                              <label
                                htmlFor={`bank-qr-${bank.id}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--console-glass-border)] bg-[var(--console-glass)] backdrop-blur-[24px] font-semibold text-[var(--console-text)]/85 hover:bg-[var(--console-glass)] cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                {bank.qrCodeUrl ? 'Replace QR' : 'Add QR'}
                              </label>
                              {bank.qrCodeUrl && (
                                <button
                                  type="button"
                                  onClick={() => handleQrAction('bank', 'remove', bank.id)}
                                  className="px-2.5 py-1.5 rounded-[16px] border border-[var(--console-glass-border)] text-[var(--console-muted)] hover:bg-[var(--console-glass-hover)]"
                                >
                                  Clear QR
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiRequest(`/api/super/payment-settings/banks/${bank.id}`, {
                                    method: 'PATCH',
                                    body: { enabled: !bank.enabled },
                                  });
                                  flash(`${bank.bankName} ${bank.enabled ? 'disabled' : 'enabled'}.`);
                                  await loadOverview();
                                }}
                                className={`px-3 py-1.5 rounded-[16px] font-semibold ${
                                  bank.enabled
                                    ? 'border border-[var(--console-warning-border)] bg-[var(--console-warning-soft)] text-[var(--console-warning-text)]'
                                    : 'border border-[var(--console-success-border)] bg-[var(--console-success-soft)] text-[var(--console-success-text)]'
                                }`}
                              >
                                {bank.enabled ? 'Disable' : 'Enable'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    title: `Remove ${bank.bankName}?`,
                                    description:
                                      'This bank account will no longer appear in restaurant payment options.',
                                    confirmLabel: 'Remove Bank',
                                    tone: 'danger',
                                    onConfirm: async () => {
                                      await apiRequest(
                                        `/api/super/payment-settings/banks/${bank.id}`,
                                        { method: 'DELETE' }
                                      );
                                      flash(`Removed ${bank.bankName}.`);
                                      await loadOverview();
                                    },
                                  })
                                }
                                className="p-1.5 rounded-lg border border-[var(--console-danger-border)] text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)]"
                                title="Remove bank account"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <form
                        onSubmit={handleAddBankAccount}
                        className="rounded-[20px] border border-dashed border-[var(--console-glass-border)] bg-[var(--console-glass)] p-4 space-y-3 text-xs"
                      >
                        <div className="font-bold text-[var(--console-text)]">Add New Bank Account</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          <input
                            type="text"
                            required
                            value={newBankName}
                            onChange={(e) => setNewBankName(e.target.value)}
                            placeholder="Bank Name (e.g. Meezan Bank)"
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                          />
                          <input
                            type="text"
                            required
                            value={newBankTitle}
                            onChange={(e) => setNewBankTitle(e.target.value)}
                            placeholder="Account Title"
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                          />
                          <input
                            type="text"
                            required
                            value={newBankNumber}
                            onChange={(e) => setNewBankNumber(e.target.value)}
                            placeholder="Account Number"
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                          <input
                            type="text"
                            value={newBankIban}
                            onChange={(e) => setNewBankIban(e.target.value)}
                            placeholder="IBAN (optional)"
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                          <input
                            type="text"
                            value={newBankBranchCode}
                            onChange={(e) => setNewBankBranchCode(e.target.value)}
                            placeholder="Branch Code (optional)"
                            className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 text-[var(--console-text)]/85">
                              <input
                                type="checkbox"
                                checked={newBankEnabled}
                                onChange={(e) => setNewBankEnabled(e.target.checked)}
                              />
                              Enabled
                            </label>
                            <button
                              type="submit"
                              disabled={addingBank}
                              className={`inline-flex items-center gap-1 px-3.5 h-9 font-semibold disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                            >
                              <Plus className="w-3.5 h-3.5" /> Add Bank
                            </button>
                          </div>
                        </div>
                      </form>
                    </div>
                  </div>

                  {/* Console Dashboard Design & Theme Studio */}
                  <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-6 space-y-5`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                          <Palette className="w-4 h-4 text-[var(--console-accent)]" />
                          <span>Console Dashboard Design &amp; Theme Studio</span>
                        </h2>
                        <p className="text-xs text-[var(--console-muted)] mt-0.5">
                          Customize the global platform theme or configure a dedicated console palette and layout per restaurant.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={consoleThemeScope}
                          onChange={(e) => handleSelectConsoleThemeScope(e.target.value)}
                          className={`h-9 px-3 text-xs font-semibold ${CONSOLE_UI.input}`}
                          aria-label="Console theme target scope"
                        >
                          <option value="global">Global Platform Default (Super Admin &amp; Login)</option>
                          {data.restaurants.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} (Boss &amp; Branches)
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const reset = { ...DEFAULT_CONSOLE_THEME_CONFIG };
                            setConsoleThemeDraft(reset);
                            if (consoleThemeScope === 'global') {
                              applyConsoleThemeToDom(reset);
                            }
                            void handleSaveConsoleTheme(reset);
                          }}
                          disabled={savingConsoleTheme}
                          className={`px-3 py-1.5 text-xs font-medium ${CONSOLE_UI.btnSecondary}`}
                        >
                          Reset Default
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveConsoleTheme()}
                          disabled={savingConsoleTheme}
                          className={`px-4 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                        >
                          {savingConsoleTheme
                            ? 'Saving...'
                            : consoleThemeScope === 'global'
                              ? 'Apply Theme Globally'
                              : `Save Theme for ${
                                  data.restaurants.find((r) => r.id === consoleThemeScope)?.name ||
                                  'Restaurant'
                                }`}
                        </button>
                      </div>
                    </div>

                    {consoleThemeScope !== 'global' && (
                      <div
                        className="rounded-[16px] border p-4 flex flex-wrap items-center justify-between gap-4"
                        style={{
                          backgroundColor: consoleThemeDraft.bgColor,
                          borderColor: consoleThemeDraft.accentColor,
                          color: consoleThemeDraft.textColor,
                        }}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-xs shrink-0"
                            style={{ backgroundColor: consoleThemeDraft.accentColor }}
                          >
                            {data.restaurants
                              .find((r) => r.id === consoleThemeScope)
                              ?.name.slice(0, 2)
                              .toUpperCase() || 'RS'}
                          </div>
                          <div>
                            <div className="text-xs font-bold">
                              Live Preview:{' '}
                              {data.restaurants.find((r) => r.id === consoleThemeScope)?.name} Console
                            </div>
                            <div className="text-[11px] opacity-75">
                              Layout: {consoleThemeDraft.layoutStyle} · Corners: {consoleThemeDraft.cardRadius}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border"
                            style={{
                              backgroundColor: consoleThemeDraft.surfaceColor,
                              borderColor: consoleThemeDraft.subSurfaceColor,
                              color: consoleThemeDraft.textColor,
                            }}
                          >
                            Surface Card
                          </span>
                          <span
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white"
                            style={{ backgroundColor: consoleThemeDraft.accentColor }}
                          >
                            Primary Button
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                      {CONSOLE_THEME_PRESETS.map((preset) => {
                        const selected = consoleThemeDraft.presetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              const next: ConsoleThemeConfig = {
                                ...preset.config,
                                layoutStyle: consoleThemeDraft.layoutStyle,
                                cardRadius: consoleThemeDraft.cardRadius,
                              };
                              setConsoleThemeDraft(next);
                              if (consoleThemeScope === 'global') {
                                applyConsoleThemeToDom(next);
                              }
                            }}
                            className={`p-3 rounded-[14px] border text-left transition-all ${
                              selected
                                ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)]'
                                : 'border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] hover:border-[var(--console-accent)]/50'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 mb-2">
                              <span
                                className="w-4 h-4 rounded-full border border-black/10"
                                style={{ backgroundColor: preset.config.bgColor }}
                              />
                              <span
                                className="w-4 h-4 rounded-full border border-black/10"
                                style={{ backgroundColor: preset.config.surfaceColor }}
                              />
                              <span
                                className="w-4 h-4 rounded-full border border-black/10"
                                style={{ backgroundColor: preset.config.accentColor }}
                              />
                            </div>
                            <div className="text-xs font-bold text-[var(--console-text)]">{preset.name}</div>
                            <div className="text-[11px] text-[var(--console-muted)] mt-0.5 line-clamp-2">
                              {preset.description}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2 border-t border-[var(--console-divider)]">
                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--console-muted)] mb-1">
                          Navigation Layout
                        </label>
                        <select
                          value={consoleThemeDraft.layoutStyle}
                          onChange={(e) => {
                            const next: ConsoleThemeConfig = {
                              ...consoleThemeDraft,
                              layoutStyle: e.target.value as ConsoleLayoutStyle,
                            };
                            setConsoleThemeDraft(next);
                            if (consoleThemeScope === 'global') {
                              applyConsoleThemeToDom(next);
                            }
                          }}
                          className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                        >
                          <option value="sidebar">Full Sidebar</option>
                          <option value="compact">Compact Narrow Sidebar</option>
                          <option value="topbar">Horizontal Top Navigation</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--console-muted)] mb-1">
                          Card Corner Style
                        </label>
                        <select
                          value={consoleThemeDraft.cardRadius}
                          onChange={(e) => {
                            const next: ConsoleThemeConfig = {
                              ...consoleThemeDraft,
                              cardRadius: e.target.value as ConsoleThemeConfig['cardRadius'],
                            };
                            setConsoleThemeDraft(next);
                            if (consoleThemeScope === 'global') {
                              applyConsoleThemeToDom(next);
                            }
                          }}
                          className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                        >
                          <option value="rounded">Editorial Rounded</option>
                          <option value="soft">Soft Structured</option>
                          <option value="sharp">Crisp Minimal</option>
                        </select>
                      </div>

                      {(
                        [
                          { key: 'accentColor', label: 'Accent Color' },
                          { key: 'bgColor', label: 'Canvas Background' },
                          { key: 'surfaceColor', label: 'Card Surface' },
                          { key: 'subSurfaceColor', label: 'Sub-Surface Tint' },
                          { key: 'sidebarBgColor', label: 'Navigation Background' },
                          { key: 'textColor', label: 'Primary Ink Text' },
                        ] as const
                      ).map((field) => (
                        <div key={field.key}>
                          <label className="block text-[11px] font-semibold text-[var(--console-muted)] mb-1">
                            {field.label}
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={consoleThemeDraft[field.key]}
                              onChange={(e) => {
                                const next: ConsoleThemeConfig = {
                                  ...consoleThemeDraft,
                                  presetId: 'custom' as ConsoleThemePresetId,
                                  [field.key]: e.target.value,
                                };
                                setConsoleThemeDraft(next);
                                if (consoleThemeScope === 'global') {
                                  applyConsoleThemeToDom(next);
                                }
                              }}
                              className="w-9 h-9 rounded-[10px] border border-[var(--console-glass-border)] cursor-pointer bg-transparent p-0.5"
                            />
                            <input
                              type="text"
                              value={consoleThemeDraft[field.key]}
                              onChange={(e) => {
                                const next: ConsoleThemeConfig = {
                                  ...consoleThemeDraft,
                                  presetId: 'custom' as ConsoleThemePresetId,
                                  [field.key]: e.target.value,
                                };
                                setConsoleThemeDraft(next);
                                if (
                                  consoleThemeScope === 'global' &&
                                  /^#[0-9a-fA-F]{6}$/.test(e.target.value)
                                ) {
                                  applyConsoleThemeToDom(next);
                                }
                              }}
                              className={`flex-1 h-9 px-2.5 font-mono text-xs ${CONSOLE_UI.input}`}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* General Platform Settings Form */}
                  <form onSubmit={handleSaveSettings} className="space-y-6">
                    {/* Scheduled Global Maintenance Mode */}
                    <div className={`${CONSOLE_UI.cardSm} p-4 sm:p-5 space-y-4`}>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <h2 className="text-sm font-bold text-[var(--console-text)]">
                              Global Maintenance Mode &amp; Scheduler
                            </h2>
                            {data.maintenanceInfo?.active && (
                              <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${CONSOLE_UI.badgeDanger}`}>
                                ACTIVE NOW
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[var(--console-muted)] mt-0.5">
                            Displays &ldquo;Maintenance Mode On&rdquo; across Boss and Manager portals, locks operational mutations, and shows the scheduled resume date &amp; time on customer storefronts. Live Support Chat remains open.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={savingMaint}
                          onClick={() => {
                            const nextVal = !maintManualEnabled;
                            setMaintManualEnabled(nextVal);
                            setSettingsDraft({
                              ...settingsDraft,
                              maintenanceMode: nextVal,
                            });
                            void handleSaveMaintenance(nextVal);
                          }}
                          className={`self-start sm:self-center px-4 py-2 rounded-[12px] text-xs font-semibold shrink-0 ${
                            maintManualEnabled
                              ? 'bg-[var(--console-danger-solid)] text-white'
                              : 'border border-[var(--console-glass-border)] text-[var(--console-text)] bg-[var(--console-sub-surface)]'
                          }`}
                        >
                          {maintManualEnabled ? 'Manual Maintenance: ON' : 'Manual Maintenance: OFF'}
                        </button>
                      </div>

                      <div className="pt-3 border-t border-[var(--console-divider)] grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs items-end">
                        <label className="flex items-center gap-2 h-9 px-3 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={maintSchedEnabled}
                            onChange={(e) => setMaintSchedEnabled(e.target.checked)}
                            className="accent-[var(--console-accent)]"
                          />
                          <span className="font-semibold text-[var(--console-text)]">Enable Schedule Window</span>
                        </label>

                        <div>
                          <label className="block text-[11px] text-[var(--console-muted)] mb-1">
                            Start Date &amp; Time
                          </label>
                          <input
                            type="datetime-local"
                            value={maintStartAt}
                            onChange={(e) => setMaintStartAt(e.target.value)}
                            className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[var(--console-muted)] mb-1">
                            End / Resume Date &amp; Time
                          </label>
                          <input
                            type="datetime-local"
                            value={maintEndAt}
                            onChange={(e) => setMaintEndAt(e.target.value)}
                            className={`w-full h-9 px-2.5 ${CONSOLE_UI.input}`}
                          />
                        </div>

                        <button
                          type="button"
                          disabled={savingMaint}
                          onClick={() => void handleSaveMaintenance()}
                          className={`h-9 px-4 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                        >
                          {savingMaint ? 'Saving...' : 'Save Maintenance Schedule'}
                        </button>

                        <div className="sm:col-span-2 lg:col-span-4">
                          <label className="block text-[11px] text-[var(--console-muted)] mb-1">
                            Public Maintenance Notice (shown to restaurants and customers)
                          </label>
                          <input
                            type="text"
                            value={maintMessage}
                            onChange={(e) => setMaintMessage(e.target.value)}
                            placeholder="e.g. Scheduled platform upgrade in progress. Ordering will resume shortly."
                            className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid lg:grid-cols-2 gap-6">
                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-3 text-xs">
                        <h3 className="text-sm font-bold text-[var(--console-text)]">
                          Invoice Footer &amp; Company Details
                        </h3>
                        <input
                          type="text"
                          value={settingsDraft.companyName}
                          onChange={(e) =>
                            setSettingsDraft({ ...settingsDraft, companyName: e.target.value })
                          }
                          placeholder="Company Name"
                          className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                        />
                        <input
                          type="text"
                          value={settingsDraft.bankName}
                          onChange={(e) =>
                            setSettingsDraft({ ...settingsDraft, bankName: e.target.value })
                          }
                          placeholder="Primary Bank Name"
                          className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                        />
                        <input
                          type="text"
                          value={settingsDraft.bankAccountIban}
                          onChange={(e) =>
                            setSettingsDraft({ ...settingsDraft, bankAccountIban: e.target.value })
                          }
                          placeholder="IBAN"
                          className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                        />
                      </div>

                      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 sm:p-5 space-y-3 text-xs">
                        <h3 className="text-sm font-bold text-[var(--console-text)]">
                          Default Pricing &amp; Invoice Rules
                        </h3>
                        <div className="grid grid-cols-3 gap-2">
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">1st Branch PKR</span>
                            <input
                              type="number"
                              value={settingsDraft.defaultFirstBranchFee}
                              onChange={(e) =>
                                setSettingsDraft({
                                  ...settingsDraft,
                                  defaultFirstBranchFee: Number(e.target.value),
                                })
                              }
                              className="w-full h-9 px-2 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                            />
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Extra Branch</span>
                            <input
                              type="number"
                              value={settingsDraft.defaultExtraBranchFee}
                              onChange={(e) =>
                                setSettingsDraft({
                                  ...settingsDraft,
                                  defaultExtraBranchFee: Number(e.target.value),
                                })
                              }
                              className="w-full h-9 px-2 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                            />
                          </label>
                          <label>
                            <span className="block text-[var(--console-muted)] mb-1">Due Days</span>
                            <input
                              type="number"
                              value={settingsDraft.invoiceDueDays}
                              onChange={(e) =>
                                setSettingsDraft({
                                  ...settingsDraft,
                                  invoiceDueDays: Number(e.target.value),
                                })
                              }
                              className="w-full h-9 px-2 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                            />
                          </label>
                        </div>
                        <div className="text-[var(--console-muted)]">
                          Main domain:{' '}
                          <span className="font-mono text-[var(--console-text)]">{settingsDraft.mainDomain}</span>{' '}
                          · Server IP:{' '}
                          <span className="font-mono text-[var(--console-text)]">{settingsDraft.serverIp}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className={`px-5 py-2.5 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      Save Platform Settings
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 11: CONSOLE LOGIN PAGE EDITOR */}
              {effectiveTab === 'login_page' && (
                <LoginPageEditor
                  onFeedback={flash}
                  onDirtyChange={setLoginEditorDirty}
                />
              )}

              {/* TAB 12: PRIMARY SUPER ADMIN ACCOUNTS & PERMISSIONS */}
              {effectiveTab === 'super_admins' && Boolean(user.isPrimarySuperAdmin) && (
                <SuperAdminAccountsTab
                  currentUserId={user.id}
                  onFlash={flash}
                  onRefreshOverview={loadOverview}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* ADD BRANCH TO EXISTING RESTAURANT MODAL (SOLID #FFFFFF) */}
      <AnimatePresence>
        {showAddBranchModal && selectedRest && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--console-overlay)] backdrop-blur-sm p-4 overflow-y-auto"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onSubmit={handleAddBranchToRestaurant}
              className={`${CONSOLE_UI.modalCard} max-w-xl w-full p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto`}
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--console-divider)]">
                <div>
                  <h2 className="text-base font-bold text-[var(--console-text)]">
                    Add New Branch — {selectedRest.name}
                  </h2>
                  <p className="text-xs text-[var(--console-muted)]">
                    Creates a live branch, delivery areas, and a new Branch Manager account.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddBranchModal(false)}
                  className="text-xs font-semibold text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  Close
                </button>
              </div>

              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Branch Name *</span>
                  <input
                    type="text"
                    required
                    value={abName}
                    onChange={(e) => setAbName(e.target.value)}
                    placeholder="e.g. DHA Phase 6"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </label>
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Branch Code *</span>
                  <input
                    type="text"
                    required
                    value={abCode}
                    onChange={(e) => setAbCode(e.target.value)}
                    placeholder="BR-02"
                    className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </label>
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">City *</span>
                  <input
                    type="text"
                    required
                    value={abCity}
                    onChange={(e) => setAbCity(e.target.value)}
                    placeholder="Karachi"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </label>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Address *</span>
                  <input
                    type="text"
                    required
                    value={abAddress}
                    onChange={(e) => setAbAddress(e.target.value)}
                    placeholder="Street / Commercial Area"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </label>
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Phone *</span>
                  <input
                    type="text"
                    required
                    value={abPhone}
                    onChange={(e) => setAbPhone(e.target.value)}
                    placeholder="+92 300 0000000"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </label>
              </div>

              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Open Time</span>
                  <input
                    type="time"
                    value={abOpenTime}
                    onChange={(e) => setAbOpenTime(e.target.value)}
                    className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </label>
                <label>
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Close Time</span>
                  <input
                    type="time"
                    value={abCloseTime}
                    onChange={(e) => setAbCloseTime(e.target.value)}
                    className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </label>
                <label className="sm:col-span-1">
                  <span className="block font-semibold text-[var(--console-text)] mb-1">Delivery Areas</span>
                  <input
                    type="text"
                    value={abAreas}
                    onChange={(e) => setAbAreas(e.target.value)}
                    placeholder="Phase 6, Phase 7"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-4 text-xs pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={abPosCommission}
                    onChange={(e) => setAbPosCommission(e.target.checked)}
                  />
                  <span>Include Platform Commission (Dine-in, Web &amp; POS)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={abRequireOpeningCash}
                    onChange={(e) => setAbRequireOpeningCash(e.target.checked)}
                  />
                  <span>Require Opening Cash for Shift</span>
                </label>
              </div>

              <div className="p-4 rounded-[14px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] space-y-3 text-xs">
                <div className="font-bold text-[var(--console-text)]">Branch Manager Credentials *</div>
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={abMgrName}
                    onChange={(e) => setAbMgrName(e.target.value)}
                    placeholder="Manager Name *"
                    className={`h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="email"
                    required
                    value={abMgrEmail}
                    onChange={(e) => setAbMgrEmail(e.target.value)}
                    placeholder="Manager Email *"
                    className={`h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    required
                    value={abMgrUsername}
                    onChange={(e) => setAbMgrUsername(e.target.value)}
                    placeholder="Manager Username *"
                    className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--console-divider)]">
                <button
                  type="button"
                  onClick={() => setShowAddBranchModal(false)}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingBranch}
                  className={`px-5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
                >
                  {addingBranch && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Create Branch
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ATOMIC NEW RESTAURANT MODAL */}
      <AnimatePresence>
        {showNewRestModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--console-overlay)] backdrop-blur-sm p-4 overflow-y-auto"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onSubmit={handleCreateRestaurant}
              className={`${CONSOLE_UI.modalCard} max-w-2xl w-full p-5 sm:p-6 space-y-5 max-h-[90vh] overflow-y-auto`}
            >
              <div className="flex items-center justify-between pb-3 border-b border-[var(--console-glass-border)]">
                <div>
                  <h2 className="text-base font-bold text-[var(--console-text)]">
                    Onboard New Restaurant (Atomic Transaction)
                  </h2>
                  <p className="text-xs text-[var(--console-muted)]">
                    Creates restaurant, branches, boss &amp; manager accounts, subdomain, and live
                    storefront in one step.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewRestModal(false)}
                  className="text-xs font-semibold text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  Close
                </button>
              </div>

              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-[var(--console-text)]/85 mb-1">Restaurant Name</label>
                  <input
                    type="text"
                    required
                    value={nrName}
                    onChange={(e) => {
                      setNrName(e.target.value);
                      if (!nrSlug) {
                        setNrSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20));
                      }
                    }}
                    placeholder="e.g. Clifton Kebab Co"
                    className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Subdomain (.{data.platformSettings.mainDomain})
                  </label>
                  <input
                    type="text"
                    required
                    value={nrSlug}
                    onChange={(e) => setNrSlug(e.target.value.toLowerCase())}
                    placeholder="cliftonkebab"
                    className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--console-text)]/85 mb-1">
                    Activation Date (30d Cycle)
                  </label>
                  <input
                    type="date"
                    value={nrActivatedAt}
                    onChange={(e) => setNrActivatedAt(e.target.value)}
                    className="w-full h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                  />
                </div>
              </div>

              <div className="p-4 rounded-[20px] bg-[var(--console-glass)] border border-[var(--console-glass-border)] space-y-3 text-xs">
                <div className="font-bold text-[var(--console-text)]">Boss (Restaurant Owner) Account</div>
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={nrBossName}
                    onChange={(e) => setNrBossName(e.target.value)}
                    placeholder="Full Name"
                    className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                  />
                  <input
                    type="email"
                    required
                    value={nrBossEmail}
                    onChange={(e) => setNrBossEmail(e.target.value)}
                    placeholder="Email"
                    className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] placeholder:text-[var(--console-muted)]"
                  />
                  <input
                    type="text"
                    required
                    value={nrBossUsername}
                    onChange={(e) => setNrBossUsername(e.target.value)}
                    placeholder="Username"
                    className="h-9 px-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] font-mono placeholder:text-[var(--console-muted)]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={nrPosModuleEnabled}
                  onChange={(e) => setNrPosModuleEnabled(e.target.checked)}
                />
                <span>
                  <strong className="text-[var(--console-text)]">Enable Built-in POS Module</strong>{' '}
                  <span className="text-[var(--console-muted)]">
                    (Provides separate POS menu, cashier terminal &amp; print dispatch)
                  </span>
                </span>
              </label>

              {/* Billing Mode & Pricing Selection during Onboarding */}
              <div className="p-4 rounded-[20px] bg-[var(--console-glass)] border border-[var(--console-glass-border)] space-y-3 text-xs">
                <div className="font-bold text-[var(--console-text)]">Billing Mode &amp; Pricing</div>
                <div className="grid sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNrBillingMode('SUBSCRIPTION_MONTHLY')}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      nrBillingMode === 'SUBSCRIPTION_MONTHLY'
                        ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)]'
                        : 'border-[var(--console-glass-border)] bg-[var(--console-glass)]'
                    }`}
                  >
                    <div className="font-bold text-[var(--console-text)]">Monthly Subscription</div>
                    <div className="text-[11px] text-[var(--console-muted)]">
                      Editable monthly branch fees + Platform Commission (All Orders)
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNrBillingMode('PER_ORDER')}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      nrBillingMode === 'PER_ORDER'
                        ? 'border-[var(--console-accent)] bg-[var(--console-accent-soft)]'
                        : 'border-[var(--console-glass-border)] bg-[var(--console-glass)]'
                    }`}
                  >
                    <div className="font-bold text-[var(--console-text)]">Per-Order Billing</div>
                    <div className="text-[11px] text-[var(--console-muted)]">
                      Custom fee per order + optional Sales Commission (All Orders)
                    </div>
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {nrBillingMode === 'SUBSCRIPTION_MONTHLY' ? (
                    <>
                      <label>
                        <span className="block text-[11px] font-semibold mb-1">First Branch (PKR/mo)</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={nrFirstBranchFee}
                          onChange={(e) => setNrFirstBranchFee(e.target.value)}
                          className="w-full h-9 px-2.5 rounded border border-[var(--console-glass-border)] font-mono"
                        />
                      </label>
                      <label>
                        <span className="block text-[11px] font-semibold mb-1">Extra Branch (PKR/mo)</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={nrAdditionalBranchFee}
                          onChange={(e) => setNrAdditionalBranchFee(e.target.value)}
                          className="w-full h-9 px-2.5 rounded border border-[var(--console-glass-border)] font-mono"
                        />
                      </label>
                    </>
                  ) : (
                    <label className="sm:col-span-2">
                      <span className="block text-[11px] font-semibold mb-1">Per-Order Fee (PKR/order)</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={nrPerOrderFee}
                        onChange={(e) => setNrPerOrderFee(e.target.value)}
                        placeholder="e.g. 15 or 12.50"
                        className="w-full h-9 px-2.5 rounded border border-[var(--console-glass-border)] font-mono"
                      />
                    </label>
                  )}
                  <label>
                    <span className="block text-[11px] font-semibold mb-1">Commission Rate (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step="0.01"
                      disabled={!nrCommissionEnabled}
                      value={nrCommissionRatePct}
                      onChange={(e) => setNrCommissionRatePct(e.target.value)}
                      className="w-full h-9 px-2.5 rounded border border-[var(--console-glass-border)] font-mono disabled:opacity-50"
                    />
                  </label>
                  <label className="flex items-center gap-2 pt-4 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={nrCommissionEnabled}
                      onChange={(e) => setNrCommissionEnabled(e.target.checked)}
                    />
                    <span className="text-[11px] font-semibold">Apply Commission (All Orders)</span>
                  </label>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--console-text)]">
                    {nrBillingMode === 'PER_ORDER'
                      ? `Branches (${nrBranches.length}) — Per-Order: PKR ${Number(nrPerOrderFee) || 0}/order`
                      : `Branches (${nrBranches.length}) — First: PKR ${Number(nrFirstBranchFee) || 0}/mo · Extra: PKR ${Number(nrAdditionalBranchFee) || 0}/mo`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setNrBranches((prev) => [
                        ...prev,
                        {
                          name: `Branch ${prev.length + 1}`,
                          code: `BR-0${prev.length + 1}`,
                          city: 'Karachi',
                          address: '',
                          phone: '',
                          areas: '',
                          posCommissionEnabled: true,
                          mgrName: '',
                          mgrEmail: '',
                          mgrUsername: '',
                        },
                      ])
                    }
                    className="font-semibold text-[var(--console-accent)] hover:underline"
                  >
                    + Add Branch
                  </button>
                </div>

                {nrBranches.map((br, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-[20px] border border-[var(--console-glass-border)] space-y-2.5 bg-[var(--console-glass)] backdrop-blur-[24px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-[var(--console-text)]">
                        Branch #{idx + 1} (
                        {nrBillingMode === 'PER_ORDER'
                          ? `PKR ${Number(nrPerOrderFee) || 0}/order`
                          : idx === 0
                            ? `PKR ${Number(nrFirstBranchFee) || 0}/mo`
                            : `PKR ${Number(nrAdditionalBranchFee) || 0}/mo`}
                        )
                      </div>
                      <span className="text-[11px] text-[var(--console-muted)]">
                        {nrCommissionEnabled
                          ? `Sales Commission: ${Number(nrCommissionRatePct) || 0}% (Dine-in, Web & POS)`
                          : 'Sales Commission: OFF'}
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={br.name}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                          )
                        }
                        placeholder="Branch Name"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                      />
                      <input
                        type="text"
                        required
                        value={br.code}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, code: e.target.value } : row))
                          )
                        }
                        placeholder="Code"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                      />
                      <input
                        type="text"
                        required
                        value={br.city}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, city: e.target.value } : row))
                          )
                        }
                        placeholder="City"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                      />
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={br.address}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, address: e.target.value } : row
                            )
                          )
                        }
                        placeholder="Full Address"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                      />
                      <input
                        type="text"
                        required
                        value={br.phone}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, phone: e.target.value } : row))
                          )
                        }
                        placeholder="Branch Phone"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                      />
                    </div>
                    <input
                      type="text"
                      value={br.areas}
                      onChange={(e) =>
                        setNrBranches((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, areas: e.target.value } : row))
                        )
                      }
                      placeholder="Delivery Areas (comma-separated, e.g. Clifton 2, Clifton 4)"
                      className="w-full h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                    />
                    <div className="grid sm:grid-cols-3 gap-2 pt-1">
                      <input
                        type="text"
                        required
                        value={br.mgrName}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, mgrName: e.target.value } : row
                            )
                          )
                        }
                        placeholder="Manager Name"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                      />
                      <input
                        type="email"
                        required
                        value={br.mgrEmail}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, mgrEmail: e.target.value } : row
                            )
                          )
                        }
                        placeholder="Manager Email"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] placeholder:text-[var(--console-muted)]"
                      />
                      <input
                        type="text"
                        required
                        value={br.mgrUsername}
                        onChange={(e) =>
                          setNrBranches((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, mgrUsername: e.target.value } : row
                            )
                          )
                        }
                        placeholder="Manager Username"
                        className="h-9 px-2.5 rounded border border-[var(--console-glass-border)] font-mono placeholder:text-[var(--console-muted)]"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--console-glass-border)]">
                <button
                  type="button"
                  onClick={() => setShowNewRestModal(false)}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`px-5 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                >
                  Create Restaurant &amp; Launch Live Site
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MARK INVOICE PAID MODAL */}
      <AnimatePresence>
        {payingInvoice && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--console-overlay)] backdrop-blur-sm p-4"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onSubmit={handleMarkPaid}
              className={`${CONSOLE_UI.modalCard} max-w-md w-full p-6 space-y-4`}
            >
              <h3 className="text-base font-bold text-[var(--console-text)]">
                Mark Paid — {payingInvoice.invoiceNumber}
              </h3>
              <div className="text-xs text-[var(--console-muted)]">
                {payingInvoice.restaurantName} ·{' '}
                <strong className="font-mono text-[var(--console-text)]">
                  {formatPKRCode(payingInvoice.grandTotal)}
                </strong>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-[var(--console-text)]/85 mb-1">Payment Date</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--console-text)]/85 mb-1">Payment Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  >
                    <option value="Bank Transfer (IBFT)">Bank Transfer (IBFT)</option>
                    <option value="Raast ID / QR">Raast ID / QR</option>
                    <option value="Till ID">Till ID</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--console-text)]/85 mb-1">Reference Note</label>
                  <input
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder="Bank reference # or receipt note"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingInvoice(null)}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-[14px] bg-[var(--console-success-solid)] text-white text-xs font-semibold hover:bg-[var(--console-success-solid-hover)]"
                >
                  Confirm Payment
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* REJECT PAYMENT PROOF MODAL */}
      <AnimatePresence>
        {rejectingProof && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--console-overlay)] backdrop-blur-sm p-4"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onSubmit={handleRejectProofSubmit}
              className={`${CONSOLE_UI.modalCard} max-w-md w-full p-6 space-y-4`}
            >
              <h3 className="text-base font-bold text-[var(--console-text)]">
                Reject Payment Proof ({rejectingProof.transactionRef})
              </h3>
              <p className="text-xs text-[var(--console-muted)]">
                Explain why this submission from <strong>{rejectingProof.restaurantName}</strong>{' '}
                for <strong>{formatPKRCode(rejectingProof.amount)}</strong> is rejected. This remark
                appears on their Payments dashboard.
              </p>
              <textarea
                rows={3}
                required
                minLength={3}
                value={rejectionRemark}
                onChange={(e) => setRejectionRemark(e.target.value)}
                placeholder="e.g. Amount mismatch or unreadable IBFT reference screenshot..."
                className={`w-full p-3 text-xs ${CONSOLE_UI.input}`}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectingProof(null)}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={verifyingProofId === rejectingProof.id}
                  className={`px-4 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnDanger}`}
                >
                  Confirm Rejection
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {viewingInvoice && (
        <InvoicePdfModal
          invoice={viewingInvoice}
          platform={data.platformSettings}
          centralizedPayments={data.platformSettings.centralizedPayments}
          onClose={() => setViewingInvoice(null)}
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
        tone={confirmState?.tone || 'danger'}
        loading={confirmBusy}
        onConfirm={runConfirm}
        onCancel={() => !confirmBusy && setConfirmState(null)}
      />
    </div>
  );
};
