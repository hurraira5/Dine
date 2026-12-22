import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import {
  Award,
  Banknote,
  BellRing,
  Bike,
  Calendar,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Flame,
  LayoutDashboard,
  Lock,
  LogOut,
  Maximize2,
  Menu,
  Minimize2,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AddonGroup,
  AttendanceRecord,
  AttendanceStatus,
  AvailabilityMode,
  BranchMenuOverride,
  CashDepositEntry,
  ConsoleThemeConfig,
  CustomerLoyaltyProgress,
  CustomerReward,
  Deal,
  DeliveryLocation,
  DineInTable,
  DiscountRule,
  LoyaltyCampaign,
  MaintenanceInfo,
  MenuCategory,
  MenuItem,
  Order,
  OrderStatus,
  PlatformReceiptSettings,
  PosCategory,
  PosMenuItem,
  PrinterConfig,
  PublicUser,
  ReceiptTemplateId,
  RestaurantFloor,
  SalesChannelMetrics,
  StaffPermissions,
  TableReservation,
} from '../../shared/types.ts';
import {
  apiRequest,
  createRealtimeSocket,
  fetchProtectedBlobUrl,
  formatDateTime,
  formatOrderStatusLabel,
  formatPKR,
  formatPaymentMethodLabel,
  getAuthToken,
  playNewOrderChime,
  playStatusUpdateTone,
  validateAndReadImageFile,
  type ValidatedImagePayload,
} from '../lib/api.ts';
import { BarSeriesChart, PieDonutChart, type ChartSegment } from '../lib/charts.tsx';
import { applyConsoleThemeToDom, CONSOLE_UI } from '../lib/consoleTheme.ts';
import { DealsManagerSection } from './DealsManagerSection.tsx';
import { MonthlyAttendanceGrid } from './MonthlyAttendanceGrid.tsx';
import { OrderDetailModal, OrderNumberLink } from './OrderDetailModal.tsx';
import { PosTerminal } from './PosTerminal.tsx';
import { DirectPrintFrame, ThermalSlipModal } from './PrintViews.tsx';
import {
  ConfirmModal,
  MenuImageControl,
} from './SharedUi.tsx';
import { SupportChatWidget } from './SupportChatWidget.tsx';

interface KdsOrderItem {
  itemId: string;
  name: string;
  variationName?: string;
  quantity: number;
  notes?: string;
  addons: { name: string }[];
}

interface KdsOrder {
  id: string;
  orderNumber: string;
  orderType: Order['orderType'];
  tableNumber?: string;
  status: OrderStatus;
  estimatedPrepMinutes: number;
  createdAt: string;
  acceptedAt: string;
  customerNotes?: string;
  items: KdsOrderItem[];
}

interface ManagerShiftSummary {
  shiftState: 'needs_opening' | 'open' | 'closed';
  businessDate: string;
  shift: {
    id: string;
    branchId: string;
    businessDate: string;
    status: 'open' | 'closed';
    openedAt: string;
    openedByName: string;
    closedAt?: string;
    closedByName?: string;
    actualPhysicalCash?: number;
    notes?: string;
  } | null;
}

interface AttendanceEmployeeRow {
  id: string;
  userCode?: string;
  name: string;
  username: string;
  role: PublicUser['role'];
  designationName: string;
}

interface ManagerWorkspace {
  restaurant: {
    id: string;
    name: string;
    slug: string;
    orderingEnabled: boolean;
    suspended: boolean;
    dineInEnabled: boolean;
    taxInclusive?: boolean;
    permissions?: {
      reservationModuleEnabled?: boolean;
      loyaltyModuleEnabled?: boolean;
      posModuleEnabled?: boolean;
    };
    theme: { primaryColor: string; logoText: string };
  };
  branch: {
    id: string;
    restaurantId: string;
    name: string;
    code: string;
    city: string;
    address: string;
    phone: string;
    orderingEnabled: boolean;
    checkoutAuthMode?: 'guest' | 'whatsapp_otp';
    taxName?: string;
    taxRate: number;
    codTaxRate?: number;
    onlineTaxRate?: number;
    deliveryCharge: number;
    receiptTemplateId?: ReceiptTemplateId;
    defaultPrepMinutes: number;
    openingHours: { openTime: string; closeTime: string; timezone: string };
    requireOpeningCash?: boolean;
    openStatus?: {
      isOpen: boolean;
      reason?: string;
      openTime: string;
      closeTime: string;
      nextOpeningText?: string;
    };
    printers: PrinterConfig[];
  };
  posEnabled?: boolean;
  posCategories?: PosCategory[];
  posMenuItems?: PosMenuItem[];
  posDiscounts?: DiscountRule[];
  deals?: Deal[];
  deliveryLocations?: DeliveryLocation[];
  riders?: {
    id: string;
    userCode?: string;
    name: string;
    username: string;
    email: string;
    designationName: string;
    disabled: boolean;
  }[];
  designations?: { id: string; name: string }[];
  branchSalesBreakdown?: {
    today: SalesChannelMetrics;
    month: SalesChannelMetrics;
  };
  receiptSettings?: PlatformReceiptSettings;
  todayStr: string;
  shiftSummary: ManagerShiftSummary;
  cashDeposits: CashDepositEntry[];
  summary: {
    dailyOrdersCount: number;
    monthlyOrdersCount: number;
    pendingOrdersCount: number;
    preparingOrdersCount: number;
    readyOrdersCount: number;
    completedTodayCount: number;
    bestSellers: { name: string; qty: number }[];
    statusCounts?: ChartSegment[];
  };
  orders: Order[];
  kdsOrders: KdsOrder[];
  attendanceDate: string;
  attendanceEmployees: AttendanceEmployeeRow[];
  attendanceRecords: AttendanceRecord[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  addonGroups: AddonGroup[];
  overrides: BranchMenuOverride[];
  staff: PublicUser[];
  tables?: DineInTable[];
  floors?: RestaurantFloor[];
  reservations?: TableReservation[];
  loyaltyEnabled?: boolean;
  loyaltyCampaigns?: LoyaltyCampaign[];
  dineInEnabled?: boolean;
  webOrderingEnabled?: boolean;
  maintenanceInfo?: MaintenanceInfo;
  consoleThemeConfig?: ConsoleThemeConfig;
}

interface PrintDispatchResult {
  ok: boolean;
  printedCount: number;
  mode: 'kot' | 'receipt' | 'both';
  results: {
    slip: 'kot' | 'receipt';
    printerName: string;
    delivery: 'network' | 'print_bridge' | 'browser_direct';
  }[];
  requiresBrowserDirect: boolean;
  templateId: ReceiptTemplateId;
  receiptSettings: PlatformReceiptSettings;
}

interface ManagerPanelProps {
  user: PublicUser;
  onLogout: () => void;
  onTrialExpired?: (message: string) => void;
  onOpenStorefront: (slug: string) => void;
}

type ManagerTab =
  | 'dashboard'
  | 'pos'
  | 'orders'
  | 'kds'
  | 'shift_deposits'
  | 'attendance'
  | 'reservations'
  | 'loyalty'
  | 'menu'
  | 'riders'
  | 'staff'
  | 'tables';

function formatElapsedTimer(sinceIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(sinceIso).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getNextStatus(order: Order): { status: OrderStatus; label: string } | null {
  if (order.status === 'accepted' || order.status === 'preparing') {
    return { status: 'ready', label: 'Mark Ready' };
  }
  if (order.status === 'ready' || order.status === 'ready_for_pickup') {
    if (order.orderType === 'delivery') {
      return { status: 'out_for_delivery', label: 'Out for Delivery' };
    }
    return { status: 'completed', label: 'Mark Completed' };
  }
  if (order.status === 'out_for_delivery') {
    return { status: 'delivered', label: 'Mark Delivered' };
  }
  return null;
}

export const ManagerPanel: React.FC<ManagerPanelProps> = ({
  user,
  onLogout,
  onTrialExpired,
  onOpenStorefront,
}) => {
  const [tab, setTab] = useState<ManagerTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<ManagerWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [layoutStyle, setLayoutStyle] = useState<ConsoleThemeConfig['layoutStyle']>('sidebar');
  const [tableQrUrls, setTableQrUrls] = useState<Record<string, string>>({});
  const restaurantIdRef = useRef<string | null>(null);

  useEffect(() => {
    restaurantIdRef.current = data?.restaurant.id || null;
  }, [data?.restaurant.id]);

  // Orders filtering & search
  const [orderSearch, setOrderSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'completed'>('active');
  const [prepOverrides, setPrepOverrides] = useState<Record<string, number>>({});
  const [rejectingOrderId, setRejectingOrderId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('Item unavailable at branch');

  // Direct silent browser print job + optional manual slip preview
  const [directPrintJob, setDirectPrintJob] = useState<{
    order: Order;
    restaurantName: string;
    branch: ManagerWorkspace['branch'];
    mode: 'kot' | 'receipt' | 'both';
    receiptSettings?: PlatformReceiptSettings;
  } | null>(null);
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null);
  const [printPreview, setPrintPreview] = useState<{
    order: Order;
    mode: 'kot' | 'receipt' | 'both';
  } | null>(null);

  // Branch inline controls & Printer config on Dashboard
  const [openTime, setOpenTime] = useState('12:00');
  const [closeTime, setCloseTime] = useState('23:59');
  const [defaultPrep, setDefaultPrep] = useState('30');
  const [printerDrafts, setPrinterDrafts] = useState<PrinterConfig[]>([]);
  const [savingPrinters, setSavingPrinters] = useState(false);
  const [testingPrinterId, setTestingPrinterId] = useState<string | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [imageBusyId, setImageBusyId] = useState<string | null>(null);
  const [menuSubTab, setMenuSubTab] = useState<'items' | 'deals'>('items');

  // Staff creation, deletion & granular permissions
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffUsername, setStaffUsername] = useState('');
  const [staffDesignationName, setStaffDesignationName] = useState('Branch Staff');
  const [staffPermsDraft, setStaffPermsDraft] = useState<StaffPermissions>({
    canAcceptOrders: true,
    canUpdateStatus: true,
    canPrintSlips: true,
    canAccessKds: true,
    canViewLoyalty: true,
    canRedeemRewards: false,
    canSubmitCashDeposit: false,
    canOpenBranchShift: false,
    canUsePos: false,
    canRefundPos: false,
  });
  const [issuedStaffCred, setIssuedStaffCred] = useState<{
    username: string;
    password: string;
  } | null>(null);

  // Branch Riders & Order Refund / Rider Dispatch Modals
  const [riderName, setRiderName] = useState('');
  const [riderEmail, setRiderEmail] = useState('');
  const [riderUsername, setRiderUsername] = useState('');
  const [riderBusy, setRiderBusy] = useState(false);
  const [issuedRiderCred, setIssuedRiderCred] = useState<{
    username: string;
    password: string;
  } | null>(null);
  const [assignRiderOrder, setAssignRiderOrder] = useState<Order | null>(null);
  const [selectedRiderId, setSelectedRiderId] = useState('');
  const [assignRiderBusy, setAssignRiderBusy] = useState(false);
  const [refundTargetOrder, setRefundTargetOrder] = useState<Order | null>(null);
  const [refundReasonInput, setRefundReasonInput] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const [attendanceRefreshKey, setAttendanceRefreshKey] = useState(0);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  // Dine-in tables & optional Reservations
  const [newTableNumber, setNewTableNumber] = useState('');
  const [newTableSeats, setNewTableSeats] = useState('4');
  const [newTableFloorId, setNewTableFloorId] = useState('');
  const [newFloorName, setNewFloorName] = useState('');
  const [resCustName, setResCustName] = useState('');
  const [resCustPhone, setResCustPhone] = useState('');
  const [resDate, setResDate] = useState('');
  const [resTime, setResTime] = useState('19:30');
  const [resDuration, setResDuration] = useState('90');
  const [resGuests, setResGuests] = useState('4');
  const [resTableId, setResTableId] = useState('');
  const [resNotes, setResNotes] = useState('');
  const [resBusy, setResBusy] = useState(false);

  // Shift Opening, Blind Closing & Cash Deposits
  const [openingCashInput, setOpeningCashInput] = useState('10000');
  const [shiftBusy, setShiftBusy] = useState(false);
  const [closingCashInput, setClosingCashInput] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [depDate, setDepDate] = useState('');
  const [depAmount, setDepAmount] = useState('');
  const [depRef, setDepRef] = useState('');
  const [depWhatsapp, setDepWhatsapp] = useState(true);
  const [depSlipPayload, setDepSlipPayload] = useState<ValidatedImagePayload | null>(null);
  const [depBusy, setDepBusy] = useState(false);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);

  // KDS + Fullscreen LCD timer
  const [kdsFullscreen, setKdsFullscreen] = useState(false);
  const [kdsReadyBusyId, setKdsReadyBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Attendance
  const [attendanceDate, setAttendanceDate] = useState('');
  const [attendanceDrafts, setAttendanceDrafts] = useState<
    Record<string, { status: AttendanceStatus; note: string }>
  >({});
  const [attendanceLocked, setAttendanceLocked] = useState(false);
  const [attendanceBusy, setAttendanceBusy] = useState(false);

  // Loyalty Lookup & Redemption
  const [loyaltySearchMobile, setLoyaltySearchMobile] = useState('');
  const [loyaltyCampaigns, setLoyaltyCampaigns] = useState<LoyaltyCampaign[]>([]);
  const [loyaltyProgress, setLoyaltyProgress] = useState<CustomerLoyaltyProgress[]>([]);
  const [loyaltyRewards, setLoyaltyRewards] = useState<CustomerReward[]>([]);
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [redeemOrderId, setRedeemOrderId] = useState('');
  const [redeemBusyId, setRedeemBusyId] = useState<string | null>(null);

  const isStaff = user.role === 'staff';
  const sp = user.staffPermissions;
  const canAcceptOrders = !isStaff || sp?.canAcceptOrders !== false;
  const canUpdateStatus = !isStaff || sp?.canUpdateStatus !== false;
  const canPrintSlips = !isStaff || sp?.canPrintSlips !== false;
  const canAccessKds = !isStaff || sp?.canAccessKds !== false;
  const canViewLoyalty = !isStaff || sp?.canViewLoyalty !== false;
  const canRedeemRewards = !isStaff || Boolean(sp?.canRedeemRewards);
  const canSubmitCashDeposit = !isStaff || Boolean(sp?.canSubmitCashDeposit);
  const canOpenBranchShift = !isStaff || Boolean(sp?.canOpenBranchShift);
  const canUsePos = !isStaff || Boolean(sp?.canUsePos);
  const canRefundPos = !isStaff || Boolean(sp?.canRefundPos);

  const flash = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setFeedback({ text, tone });
    setTimeout(() => {
      setFeedback((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  const hydrateAttendanceState = useCallback(
    (employees: AttendanceEmployeeRow[], records: AttendanceRecord[]) => {
      const next: Record<string, { status: AttendanceStatus; note: string }> = {};
      let anyLocked = false;
      employees.forEach((emp) => {
        const rec = records.find((r) => r.employeeId === emp.id);
        if (rec?.finalized) anyLocked = true;
        next[emp.id] = {
          status: rec?.status || 'present',
          note: rec?.note || '',
        };
      });
      setAttendanceDrafts(next);
      setAttendanceLocked(anyLocked);
    },
    []
  );

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await apiRequest<ManagerWorkspace>('/api/manager/workspace');
      setData(res);
      if (res.consoleThemeConfig) {
        applyConsoleThemeToDom(res.consoleThemeConfig);
        setLayoutStyle(res.consoleThemeConfig.layoutStyle || 'sidebar');
      }
      setOpenTime(res.branch.openingHours.openTime);
      setCloseTime(res.branch.openingHours.closeTime);
      setDefaultPrep(String(res.branch.defaultPrepMinutes));
      setPrinterDrafts(res.branch.printers || []);
      setDepDate((prev) => prev || res.todayStr);
      setResDate((prev) => prev || res.todayStr);
      setAttendanceDate((prev) => prev || res.attendanceDate || res.todayStr);
      if (res.tables?.[0] && !resTableId) setResTableId(res.tables[0].id);
      if (res.floors?.[0] && !newTableFloorId) setNewTableFloorId(res.floors[0].id);

      const drafts: Record<string, string> = {};
      res.menuItems.forEach((m) => {
        const ov = res.overrides.find((o) => o.itemId === m.id);
        drafts[m.id] = String(ov?.priceOverride ?? m.basePrice);
      });
      setPriceDrafts(drafts);

      if (user.role === 'manager') {
        hydrateAttendanceState(res.attendanceEmployees || [], res.attendanceRecords || []);
      }
    } catch (err) {
      const apiErr = err as Error & { code?: string };
      if (apiErr?.code === 'TRIAL_EXPIRED' && onTrialExpired) {
        onTrialExpired(apiErr.message);
        return;
      }
      flash(err instanceof Error ? err.message : 'Unable to load branch workspace.', 'error');
    } finally {
      setLoading(false);
    }
  }, [flash, user.role, hydrateAttendanceState, resTableId, newTableFloorId, onTrialExpired]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Live KDS timer tick every second while KDS tab or Fullscreen LCD is active
  useEffect(() => {
    if (tab !== 'kds' && !kdsFullscreen) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [tab, kdsFullscreen]);

  // Real-time Socket.IO room subscription for this branch
  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;
    const socket = createRealtimeSocket();
    socket.on('connect', () => {
      socket.emit('join:branch', token);
    });
    socket.on('branch:joined', () => {
      setLiveConnected(true);
    });
    socket.on('disconnect', () => {
      setLiveConnected(false);
    });
    socket.on('order:created', (newOrder: Order) => {
      // Dedicated incoming order tone ONLY
      if (!soundMuted) playNewOrderChime();
      flash(`New order arrived: ${newOrder.orderNumber} (${formatPKR(newOrder.finalTotal)})`);
      void loadWorkspace();
    });
    socket.on('order:updated', () => {
      void loadWorkspace();
    });
    socket.on('kds:updated', () => {
      // Distinct, softer tone for kitchen status / ready updates
      if (!soundMuted) playStatusUpdateTone();
      void loadWorkspace();
    });
    socket.on('shift:updated', (payload?: Partial<ManagerShiftSummary>) => {
      if (payload && typeof payload.shiftState === 'string') {
        setData((prev) =>
          prev
            ? {
                ...prev,
                shiftSummary: payload as ManagerShiftSummary,
              }
            : prev
        );
      }
      void loadWorkspace();
    });
    socket.on('tables:updated', () => void loadWorkspace());
    socket.on('branch:updated', () => void loadWorkspace());
    socket.on('deposit:created', () => void loadWorkspace());
    socket.on('deposit:updated', () => void loadWorkspace());
    socket.on('reservation:updated', () => void loadWorkspace());
    socket.on('pos:menu_updated', () => void loadWorkspace());
    socket.on('deals:updated', () => void loadWorkspace());
    socket.on('attendance:updated', () => {
      setAttendanceRefreshKey((k) => k + 1);
      void loadWorkspace();
    });
    socket.on(
      'console:restaurant_theme_updated',
      (payload: { restaurantId: string; config: ConsoleThemeConfig }) => {
        if (payload?.config && payload.restaurantId === restaurantIdRef.current) {
          applyConsoleThemeToDom(payload.config);
          setLayoutStyle(payload.config.layoutStyle || 'sidebar');
        }
      }
    );
    socket.on('platform:maintenance', (info: MaintenanceInfo) => {
      setData((prev) => (prev ? { ...prev, maintenanceInfo: info } : prev));
    });
    socket.on(
      'restaurant:updated',
      (payload: { id: string; orderingEnabled: boolean; suspended: boolean; dineInEnabled: boolean }) => {
        setData((prev) => {
          if (!prev || prev.restaurant.id !== payload.id) return prev;
          return {
            ...prev,
            restaurant: {
              ...prev.restaurant,
              orderingEnabled: payload.orderingEnabled,
              suspended: payload.suspended,
              dineInEnabled: payload.dineInEnabled,
            },
          };
        });
      }
    );

    socket.on('trial:expired', (payload?: { restaurantId?: string; message?: string }) => {
      if (payload?.restaurantId === restaurantIdRef.current && onTrialExpired) {
        onTrialExpired(
          payload.message ||
            'Your free trial period has expired. Please contact the System Administrator to continue using the system.'
        );
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [soundMuted, flash, loadWorkspace, onTrialExpired]);

  // Pre-generate real scannable PNG QR codes for every Dine-In table in this branch
  useEffect(() => {
    const tablesList = data?.tables || [];
    const restSlug = data?.restaurant.slug;
    const brId = data?.branch.id;
    if (!restSlug || !brId || tablesList.length === 0) {
      setTableQrUrls({});
      return;
    }
    let cancelled = false;
    (async () => {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const next: Record<string, string> = {};
      for (const tbl of tablesList) {
        const deepUrl = `${origin}/store/${encodeURIComponent(restSlug)}?branch=${encodeURIComponent(brId)}&table=${encodeURIComponent(tbl.tableNumber)}&orderType=dine_in`;
        try {
          next[tbl.id] = await QRCode.toDataURL(deepUrl, { width: 220, margin: 1 });
        } catch {
          // skip failed generation
        }
      }
      if (!cancelled) setTableQrUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [data?.tables, data?.restaurant.slug, data?.branch.id]);

  const dispatchDirectPrint = async (
    order: Order,
    mode: 'kot' | 'receipt' | 'both'
  ) => {
    if (!data) return;
    setPrintingOrderId(order.id);
    try {
      const res = await apiRequest<PrintDispatchResult>(
        `/api/manager/orders/${order.id}/print`,
        {
          method: 'POST',
          body: { mode },
        }
      );

      if (res.requiresBrowserDirect) {
        setDirectPrintJob({
          order,
          restaurantName: data.restaurant.name,
          branch: {
            ...data.branch,
            receiptTemplateId: res.templateId || data.branch.receiptTemplateId,
          },
          mode,
          receiptSettings: res.receiptSettings || data.receiptSettings,
        });
        requestAnimationFrame(() => {
          setTimeout(() => {
            window.print();
          }, 80);
        });
      }

      const routeSummary = res.results
        .map((r) => `${r.slip.toUpperCase()} → ${r.printerName} (${r.delivery})`)
        .join(' · ');
      flash(`Direct print dispatched for ${order.orderNumber}: ${routeSummary}`);
      loadWorkspace();
    } catch (err) {
      flash(
        err instanceof Error
          ? err.message
          : 'Direct print failed — check printer online status or network connection.',
        'error'
      );
    } finally {
      setPrintingOrderId(null);
    }
  };

  const handleAcceptOrder = async (order: Order) => {
    const prepMinutes = prepOverrides[order.id] ?? data?.branch.defaultPrepMinutes ?? 30;
    try {
      const res = await apiRequest<{ order: Order }>(`/api/manager/orders/${order.id}/accept`, {
        method: 'POST',
        body: { prepMinutes },
      });
      await dispatchDirectPrint(res.order, 'both');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not accept order.', 'error');
    }
  };

  const handleRejectOrder = async (orderId: string) => {
    try {
      await apiRequest(`/api/manager/orders/${orderId}/reject`, {
        method: 'POST',
        body: { reason: rejectReason },
      });
      setRejectingOrderId(null);
      flash('Order rejected and customer notified.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not reject order.', 'error');
    }
  };

  const handleAdvanceStatus = async (order: Order, nextStatus: OrderStatus, riderId?: string) => {
    const activeRiders = (data?.riders || []).filter((r) => !r.disabled);
    if (
      order.orderType === 'delivery' &&
      nextStatus === 'out_for_delivery' &&
      !riderId &&
      activeRiders.length > 0
    ) {
      setAssignRiderOrder(order);
      setSelectedRiderId(order.assignedRiderId || activeRiders[0].id);
      return;
    }
    try {
      await apiRequest(`/api/manager/orders/${order.id}/status`, {
        method: 'POST',
        body: { status: nextStatus, ...(riderId ? { riderId } : {}) },
      });
      flash(`${order.orderNumber} updated to ${formatOrderStatusLabel(nextStatus)}.`);
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Status update failed.', 'error');
    }
  };

  const handleConfirmAssignRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignRiderOrder || !selectedRiderId) return;
    setAssignRiderBusy(true);
    try {
      await handleAdvanceStatus(assignRiderOrder, 'out_for_delivery', selectedRiderId);
      setAssignRiderOrder(null);
      setSelectedRiderId('');
    } finally {
      setAssignRiderBusy(false);
    }
  };

  const handleConfirmRefundOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTargetOrder || refundReasonInput.trim().length < 3) {
      flash('Enter a brief refund reason (at least 3 characters).', 'error');
      return;
    }
    setRefundBusy(true);
    try {
      await apiRequest(`/api/manager/orders/${refundTargetOrder.id}/refund`, {
        method: 'POST',
        body: { reason: refundReasonInput.trim() },
      });
      flash(`Order ${refundTargetOrder.orderNumber} marked as REFUNDED.`);
      setRefundTargetOrder(null);
      setRefundReasonInput('');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not refund order.', 'error');
    } finally {
      setRefundBusy(false);
    }
  };

  const handleCreateRider = async (e: React.FormEvent) => {
    e.preventDefault();
    setRiderBusy(true);
    try {
      const res = await apiRequest<{
        rider: { id: string; name: string; username: string };
        temporaryPassword: string;
      }>('/api/manager/riders', {
        method: 'POST',
        body: {
          name: riderName.trim(),
          email: riderEmail.trim(),
          username: riderUsername.trim(),
        },
      });
      setIssuedRiderCred({ username: res.rider.username, password: res.temporaryPassword });
      setRiderName('');
      setRiderEmail('');
      setRiderUsername('');
      flash(`Rider ${res.rider.name} added to branch.`);
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not add rider.', 'error');
    } finally {
      setRiderBusy(false);
    }
  };

  const handleSavePrinters = async () => {
    if (printerDrafts.length === 0) {
      flash('At least one branch printer must be configured.', 'error');
      return;
    }
    setSavingPrinters(true);
    try {
      await apiRequest('/api/manager/printers', {
        method: 'PATCH',
        body: { printers: printerDrafts },
      });
      flash('Branch thermal printer configuration saved.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not save printer configuration.', 'error');
    } finally {
      setSavingPrinters(false);
    }
  };

  const handleTestPrinter = async (printer: PrinterConfig) => {
    setTestingPrinterId(printer.id);
    try {
      const res = await apiRequest<{ ok: boolean; mode: string; message: string }>(
        `/api/manager/printers/${printer.id}/test`,
        { method: 'POST' }
      );
      flash(res.message || `${printer.name} responded successfully.`);
    } catch (err) {
      flash(err instanceof Error ? err.message : `Printer ${printer.name} test failed.`, 'error');
    } finally {
      setTestingPrinterId(null);
    }
  };

  const handleUpdateAvailability = async (itemId: string, availability: AvailabilityMode) => {
    try {
      await apiRequest(`/api/manager/menu/${itemId}`, {
        method: 'PATCH',
        body: { availability },
      });
      flash(
        availability === 'available'
          ? 'Item marked available.'
          : availability === 'off_today'
            ? 'Item switched off for today (auto-restores tomorrow).'
            : 'Item switched off until turned back on.'
      );
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update availability.', 'error');
    }
  };

  const handleUpdateBranchPrice = async (itemId: string) => {
    const val = Number(priceDrafts[itemId]);
    if (Number.isNaN(val) || val < 0) return;
    try {
      await apiRequest(`/api/manager/menu/${itemId}`, {
        method: 'PATCH',
        body: { priceOverride: val },
      });
      flash('Branch item price updated.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update price.', 'error');
    }
  };

  const handleUploadItemImage = async (itemId: string, payload: ValidatedImagePayload) => {
    setImageBusyId(itemId);
    try {
      await apiRequest(`/api/manager/items/${itemId}/image`, {
        method: 'PATCH',
        body: {
          filename: payload.filename,
          mimeType: payload.mimeType,
          dataBase64: payload.dataBase64,
        },
      });
      flash('Menu item image saved and live on customer website.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to upload item image.', 'error');
    } finally {
      setImageBusyId(null);
    }
  };

  const handleRemoveItemImage = async (itemId: string) => {
    setImageBusyId(itemId);
    try {
      await apiRequest(`/api/manager/items/${itemId}/image`, { method: 'DELETE' });
      flash('Menu item image removed.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to remove item image.', 'error');
    } finally {
      setImageBusyId(null);
    }
  };

  const handleSaveBranchControls = async (nextOrderingEnabled?: boolean) => {
    if (!data) return;
    try {
      await apiRequest('/api/manager/branch-controls', {
        method: 'PATCH',
        body: {
          orderingEnabled:
            nextOrderingEnabled !== undefined ? nextOrderingEnabled : data.branch.orderingEnabled,
          openingHours: { openTime, closeTime, timezone: 'Asia/Karachi' },
          defaultPrepMinutes: Number(defaultPrep) || 30,
        },
      });
      flash('Branch settings saved.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ staff: PublicUser; temporaryPassword: string }>(
        '/api/manager/staff',
        {
          method: 'POST',
          body: {
            name: staffName,
            email: staffEmail,
            username: staffUsername,
            designationName: staffDesignationName || 'Branch Staff',
            ...staffPermsDraft,
          },
        }
      );
      setIssuedStaffCred({ username: res.staff.username, password: res.temporaryPassword });
      setStaffName('');
      setStaffEmail('');
      setStaffUsername('');
      setStaffDesignationName('Branch Staff');
      flash('Branch staff account created with granular permissions.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to create staff.', 'error');
    }
  };

  const handleToggleStaff = async (staffId: string, disabled: boolean) => {
    try {
      await apiRequest(`/api/manager/staff/${staffId}`, {
        method: 'PATCH',
        body: { disabled },
      });
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to update staff account.', 'error');
    }
  };

  const handleUpdateStaffPermission = async (
    st: PublicUser,
    key: keyof StaffPermissions,
    value: boolean
  ) => {
    try {
      await apiRequest(`/api/manager/staff/${st.id}`, {
        method: 'PATCH',
        body: {
          staffPermissions: {
            ...(st.staffPermissions || {}),
            [key]: value,
          },
        },
      });
      flash(`Updated permission for ${st.name}.`);
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update staff permission.', 'error');
    }
  };

  const handleDeleteStaff = (st: PublicUser) => {
    setConfirmState({
      title: `Remove ${st.name}?`,
      description: `This removes branch staff account "${st.username}" from this branch. Past order history remains untouched for retention.`,
      confirmLabel: 'Delete Staff Account',
      action: async () => {
        await apiRequest(`/api/manager/staff/${st.id}`, { method: 'DELETE' });
        flash(`Removed staff account ${st.username}.`);
        await loadWorkspace();
      },
    });
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setShiftBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        shiftSummary?: ManagerShiftSummary;
        tables?: DineInTable[];
      }>('/api/manager/shift/open', {
        method: 'POST',
        body: { openingCash: Number(openingCashInput) || 0 },
      });
      if (res.shiftSummary) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                shiftSummary: res.shiftSummary!,
                ...(res.tables ? { tables: res.tables } : {}),
              }
            : prev
        );
      }
      setOpeningCashInput('');
      flash('Daily branch shift opened. Operations are now unlocked.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not open daily shift.', 'error');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleConfirmBlindClose = () => {
    const physical = Number(closingCashInput);
    if (closingCashInput.trim() === '' || Number.isNaN(physical) || physical < 0) {
      flash('Enter the actual counted physical cash in the drawer.', 'error');
      return;
    }
    setConfirmState({
      title: 'Submit Blind End-of-Day Closing?',
      description:
        'Once submitted, today’s business shift will close and operational actions will pause until tomorrow opens. Expected figures are sent confidentially to Owner Console.',
      confirmLabel: 'Close Business Day',
      action: async () => {
        setShiftBusy(true);
        try {
          await apiRequest('/api/manager/shift/close', {
            method: 'POST',
            body: { actualPhysicalCash: physical, notes: closingNotes.trim() || undefined },
          });
          setClosingCashInput('');
          setClosingNotes('');
          flash('End-of-day blind closing submitted. Cash Deposit Log remains open.');
          await loadWorkspace();
        } finally {
          setShiftBusy(false);
        }
      },
    });
  };

  const handleSelectDepositSlip = async (file: File | undefined) => {
    if (!file) return;
    try {
      const payload = await validateAndReadImageFile(file);
      setDepSlipPayload(payload);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Invalid slip image.', 'error');
    }
  };

  const handleSubmitCashDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDepBusy(true);
    try {
      await apiRequest('/api/manager/cash-deposits', {
        method: 'POST',
        body: {
          businessDate: depDate || data?.todayStr,
          depositedAmount: Number(depAmount) || 0,
          depositReference: depRef.trim() || undefined,
          notifyWhatsapp: depWhatsapp,
          slipImage: depSlipPayload
            ? {
                filename: depSlipPayload.filename,
                mimeType: depSlipPayload.mimeType,
                dataBase64: depSlipPayload.dataBase64,
              }
            : undefined,
        },
      });
      setDepAmount('');
      setDepRef('');
      setDepSlipPayload(null);
      flash('Cash deposit recorded cleanly.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to log cash deposit.', 'error');
    } finally {
      setDepBusy(false);
    }
  };

  const handlePreviewDepositSlip = async (slipUrl: string) => {
    try {
      const blobUrl = await fetchProtectedBlobUrl(slipUrl);
      setSlipPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not load deposit slip.', 'error');
    }
  };

  const handleMarkKdsReady = async (kdsOrder: KdsOrder) => {
    setKdsReadyBusyId(kdsOrder.id);
    try {
      await apiRequest(`/api/manager/kds/${kdsOrder.id}/ready`, { method: 'POST' });
      if (!soundMuted) playStatusUpdateTone();
      flash(`Kitchen marked ${kdsOrder.orderNumber} READY.`);
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not mark KDS order ready.', 'error');
    } finally {
      setKdsReadyBusyId(null);
    }
  };

  const handleLoadAttendanceDate = async (dateStr: string) => {
    setAttendanceDate(dateStr);
    try {
      const res = await apiRequest<{
        date: string;
        employees: AttendanceEmployeeRow[];
        records: AttendanceRecord[];
      }>(`/api/manager/attendance?date=${encodeURIComponent(dateStr)}`);
      hydrateAttendanceState(res.employees, res.records);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not load attendance.', 'error');
    }
  };

  const handleSaveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setAttendanceBusy(true);
    try {
      const entries = (data.attendanceEmployees || []).map((emp) => ({
        employeeId: emp.id,
        status: attendanceDrafts[emp.id]?.status || 'present',
        note: attendanceDrafts[emp.id]?.note?.trim() || undefined,
      }));
      await apiRequest('/api/manager/attendance', {
        method: 'POST',
        body: {
          businessDate: attendanceDate || data.todayStr,
          entries,
        },
      });
      flash(`Daily attendance saved for ${attendanceDate || data.todayStr}.`);
      await handleLoadAttendanceDate(attendanceDate || data.todayStr);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not save attendance.', 'error');
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleCreateFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/manager/floors', {
        method: 'POST',
        body: { name: newFloorName.trim() },
      });
      setNewFloorName('');
      flash('Floor added.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not add floor.', 'error');
    }
  };

  const handleDeleteFloor = async (floorId: string) => {
    try {
      await apiRequest(`/api/manager/floors/${floorId}`, { method: 'DELETE' });
      flash('Floor removed.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not delete floor.', 'error');
    }
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/manager/tables', {
        method: 'POST',
        body: {
          tableNumber: newTableNumber,
          seats: Number(newTableSeats) || 4,
          floorId: newTableFloorId || undefined,
        },
      });
      setNewTableNumber('');
      flash('Table added with scannable QR code.');
      loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not add table.', 'error');
    }
  };

  const handleDeleteTable = async (tableId: string, tableNumber: string) => {
    try {
      await apiRequest(`/api/manager/tables/${tableId}`, { method: 'DELETE' });
      flash(`Removed table ${tableNumber}.`);
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not delete table.', 'error');
    }
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setResBusy(true);
    try {
      await apiRequest('/api/manager/reservations', {
        method: 'POST',
        body: {
          customerName: resCustName.trim(),
          customerPhone: resCustPhone.trim(),
          reservationDate: resDate || data?.todayStr,
          reservationTime: resTime,
          durationMinutes: Number(resDuration) || 90,
          guestsCount: Number(resGuests) || 2,
          tableId: resTableId,
          notes: resNotes.trim() || undefined,
        },
      });
      setResCustName('');
      setResCustPhone('');
      setResNotes('');
      flash('Manual table reservation confirmed.');
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not create reservation.', 'error');
    } finally {
      setResBusy(false);
    }
  };

  const handleUpdateReservationStatus = async (
    id: string,
    status: TableReservation['status']
  ) => {
    try {
      await apiRequest(`/api/manager/reservations/${id}`, {
        method: 'PATCH',
        body: { status },
      });
      flash(`Reservation marked ${status}.`);
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not update reservation.', 'error');
    }
  };

  const handleLookupLoyalty = async (mobileQuery?: string) => {
    setLoyaltyLoading(true);
    try {
      const m = mobileQuery !== undefined ? mobileQuery : loyaltySearchMobile;
      const res = await apiRequest<{
        campaigns: LoyaltyCampaign[];
        progress: CustomerLoyaltyProgress[];
        rewards: CustomerReward[];
      }>(`/api/manager/loyalty${m.trim() ? `?mobile=${encodeURIComponent(m.trim())}` : ''}`);
      setLoyaltyCampaigns(res.campaigns);
      setLoyaltyProgress(res.progress);
      setLoyaltyRewards(res.rewards);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not load loyalty records.', 'error');
    } finally {
      setLoyaltyLoading(false);
    }
  };

  const handleRedeemLoyaltyReward = async (rewardId: string) => {
    setRedeemBusyId(rewardId);
    try {
      await apiRequest(`/api/manager/loyalty/rewards/${rewardId}/redeem`, {
        method: 'POST',
        body: { orderId: redeemOrderId || undefined },
      });
      flash('Customer loyalty reward redeemed.');
      await handleLookupLoyalty();
      await loadWorkspace();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not redeem reward.', 'error');
    } finally {
      setRedeemBusyId(null);
    }
  };

  useEffect(() => {
    if (tab === 'loyalty' && canViewLoyalty && data?.loyaltyEnabled) {
      void handleLookupLoyalty('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  if (loading || !data) {
    return (
      <div className={`${CONSOLE_UI.shell} flex items-center justify-center text-sm text-[var(--console-muted)]`}>
        Loading Branch Manager Panel...
      </div>
    );
  }

  const reservationsEnabled = Boolean(data.restaurant.permissions?.reservationModuleEnabled);
  const branchDineInEnabled = data.dineInEnabled ?? data.restaurant.dineInEnabled;
  const shiftState = data.shiftSummary?.shiftState || 'needs_opening';
  const requireOpeningCash = data.branch.requireOpeningCash !== false;
  const shiftOpsBlocked = shiftState === 'closed' || (requireOpeningCash && shiftState !== 'open');
  const branchHoursOpen = data.branch.openStatus ? data.branch.openStatus.isOpen : true;

  const navItems: { id: ManagerTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    ...(data.posEnabled && canUsePos
      ? [{ id: 'pos' as ManagerTab, label: 'POS Terminal', icon: <Store className="w-4 h-4" /> }]
      : []),
    { id: 'orders', label: 'Orders', icon: <ShoppingBag className="w-4 h-4" /> },
    ...(canAccessKds
      ? [
          {
            id: 'kds' as ManagerTab,
            label: 'Kitchen Display (KDS)',
            icon: <Flame className="w-4 h-4" />,
            badge: (data.kdsOrders || []).length > 0 ? data.kdsOrders.length : undefined,
          },
        ]
      : []),
    ...(!isStaff || canSubmitCashDeposit || canOpenBranchShift
      ? [{ id: 'shift_deposits' as ManagerTab, label: 'Shift & Deposits', icon: <Banknote className="w-4 h-4" /> }]
      : []),
    ...(data.loyaltyEnabled && canViewLoyalty
      ? [{ id: 'loyalty' as ManagerTab, label: 'Loyalty', icon: <Award className="w-4 h-4" /> }]
      : []),
    ...(!isStaff
      ? [
          { id: 'attendance' as ManagerTab, label: 'Attendance', icon: <CalendarCheck2 className="w-4 h-4" /> },
          ...(reservationsEnabled
            ? [{ id: 'reservations' as ManagerTab, label: 'Reservations', icon: <Calendar className="w-4 h-4" /> }]
            : []),
          { id: 'menu' as ManagerTab, label: 'Menu', icon: <UtensilsCrossed className="w-4 h-4" /> },
          { id: 'riders' as ManagerTab, label: 'Riders', icon: <Bike className="w-4 h-4" /> },
          { id: 'staff' as ManagerTab, label: 'Staff', icon: <Users className="w-4 h-4" /> },
        ]
      : []),
    ...(branchDineInEnabled || reservationsEnabled
      ? [{ id: 'tables' as ManagerTab, label: 'Tables', icon: <QrCode className="w-4 h-4" /> }]
      : []),
  ];

  const cleanSearch = orderSearch.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const visibleOrders = data.orders.filter((o) => {
    if (cleanSearch) {
      const cleanNum = o.orderNumber.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const digits = o.orderNumber.split('-')[1] || '';
      if (!cleanNum.includes(cleanSearch) && !digits.endsWith(cleanSearch)) {
        return false;
      }
    }
    if (statusFilter === 'active') {
      return o.status !== 'delivered' && o.status !== 'completed' && o.status !== 'rejected';
    }
    if (statusFilter === 'completed') {
      return o.status === 'delivered' || o.status === 'completed' || o.status === 'rejected';
    }
    return true;
  });

  const receivedCount = data.orders.filter((o) => o.status === 'received').length;

  const computedStatusCounts: ChartSegment[] =
    data.summary.statusCounts || [
      {
        label: 'Pending / Active',
        value: data.orders.filter((o) => !['delivered', 'completed', 'rejected'].includes(o.status))
          .length,
      },
      {
        label: 'Completed',
        value: data.orders.filter((o) => o.status === 'delivered' || o.status === 'completed')
          .length,
      },
      {
        label: 'Rejected',
        value: data.orders.filter((o) => o.status === 'rejected').length,
      },
    ];

  const renderSidebarBody = (onNavigate?: () => void) => (
    <>
      <div className="h-16 px-5 border-b border-[var(--console-divider)] flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[12px] bg-[var(--console-accent)] flex items-center justify-center text-white font-bold text-xs shrink-0 shadow-[0_6px_18px_var(--console-accent-glow)]">
            {data.restaurant.theme.logoText}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--console-text)] truncate">{data.branch.name}</div>
            <div className="text-[11px] text-[var(--console-accent)] truncate font-medium">
              {data.restaurant.name}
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
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-[14px] text-sm font-medium transition-all ${
              tab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
            }`}
          >
            {tab === item.id && <span className={CONSOLE_UI.navIndicator} aria-hidden="true" />}
            <span className="flex items-center gap-2.5">
              {item.icon}
              <span className="whitespace-nowrap">{item.label}</span>
            </span>
            {item.id === 'orders' && receivedCount > 0 ? (
              <span className={`font-mono tabular-nums text-xs font-bold px-1.5 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeDanger}`}>
                {receivedCount}
              </span>
            ) : item.badge !== undefined ? (
              <span className={`font-mono tabular-nums text-xs font-bold px-1.5 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeAccent}`}>
                {item.badge}
              </span>
            ) : null}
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
          View Storefront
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
      {/* Glass Sidebar */}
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
                  title={`${data.branch.name} · ${data.restaurant.name}`}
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
                      tab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
                    }`}
                  >
                    {tab === item.id && <span className={CONSOLE_UI.navIndicator} aria-hidden="true" />}
                    {item.icon}
                    {((item.id === 'orders' && receivedCount > 0) || item.badge !== undefined) && (
                      <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[var(--console-accent)]" />
                    )}
                  </button>
                ))}
              </nav>
              <div className="p-2 border-t border-[var(--console-divider)] space-y-1.5 shrink-0">
                <button
                  type="button"
                  title="View Storefront"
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

      {/* Mobile Slide-Over Drawer */}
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
              <span className="hidden sm:inline">{data.branch.name} Branch</span>
              <span className="hidden sm:inline mx-2 text-[var(--console-glass-border)]">/</span>
              <span className="font-bold text-[var(--console-text)]">
                {navItems.find((n) => n.id === tab)?.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 text-xs shrink-0">
            <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-[12px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)]">
              <span className="font-semibold text-[var(--console-text)]">{user.name}</span>
              <span className="font-mono text-[11px] text-[var(--console-muted)]">
                ID: {user.userCode || '—'}
              </span>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[var(--console-muted)]">
              <span
                className={`w-2 h-2 rounded-full ${
                  liveConnected ? 'bg-[var(--console-success-text)]' : 'bg-[var(--console-warning-text)]'
                }`}
              />
              <span className="hidden sm:inline font-medium">
                {liveConnected ? 'Live Orders Active' : 'Connecting...'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSoundMuted((m) => !m)}
              className={`inline-flex items-center gap-1 px-2 py-1.5 ${CONSOLE_UI.btnSecondary} text-[var(--console-muted)]`}
              title={soundMuted ? 'Unmute order bell' : 'Mute order bell'}
            >
              {soundMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={playNewOrderChime}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${CONSOLE_UI.btnSecondary} hover:border-[var(--console-accent-border)] hover:text-[var(--console-accent)]`}
              title="Test incoming order chime"
            >
              <BellRing className="w-3.5 h-3.5" />
              <span className="hidden sm:inline font-medium">Test Sound</span>
            </button>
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
                    tab === item.id ? CONSOLE_UI.navItemActive : CONSOLE_UI.navItemInactive
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.id === 'orders' && receivedCount > 0 ? (
                    <span className={`px-1.5 py-0.5 rounded-[6px] text-[10px] font-mono font-bold ${CONSOLE_UI.badgeDanger}`}>
                      {receivedCount}
                    </span>
                  ) : item.badge !== undefined ? (
                    <span className={`px-1.5 py-0.5 rounded-[6px] text-[10px] font-mono font-bold ${CONSOLE_UI.badgeAccent}`}>
                      {item.badge}
                    </span>
                  ) : null}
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
                <span>Storefront</span>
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

        <main className="p-4 sm:p-6 lg:p-8 max-w-6xl w-full space-y-5">
          {/* Global Maintenance Mode Banner (Support Chat stays open) */}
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
                        'Platform maintenance is currently active. Branch mutations and new online orders are paused.'}
                      {data.maintenanceInfo.resumeAt
                        ? ` Scheduled resume: ${formatDateTime(data.maintenanceInfo.resumeAt)}.`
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

          {/* Prominent Suspension / Ordering Disabled Banner at the TOP of Manager Dashboard & Workspace */}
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
                      ? 'Platform administration has suspended this restaurant account. Your customer menu remains visible, while new orders are blocked until reactivation.'
                      : 'Platform administration has disabled ordering for this restaurant. Your customer menu remains visible, while incoming orders are paused until re-enabled.'}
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
                className={`px-4 py-3 ${CONSOLE_UI.cardSm} text-[var(--console-text)] text-xs font-medium border-l-4 ${
                  feedback.tone === 'error'
                    ? 'border-[var(--console-danger-border)] bg-[var(--console-danger-soft)] text-[var(--console-danger-text)]'
                    : 'border-[var(--console-accent)]'
                }`}
              >
                {feedback.text}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Mandatory Daily Branch Opening Gate (only enforced when requireOpeningCash is true) / Closed Business Day Banner */}
          {shiftState === 'needs_opening' && requireOpeningCash && (
            <div className={`${CONSOLE_UI.cardLg} border-2 border-[var(--console-accent-border)] p-5`}>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--console-accent)]">
                    <Lock className="w-4 h-4" />
                    Mandatory Daily Branch Opening ({data.todayStr})
                  </div>
                  <h2 className="text-base font-bold text-[var(--console-text)]">
                    Enter Starting Drawer Cash to Unlock Branch Operations
                  </h2>
                  <p className="text-xs text-[var(--console-muted)]">
                    Order acceptance, kitchen ready completion, POS, and table reservations stay locked until starting cash is logged once for {data.todayStr}.
                  </p>
                  {!branchHoursOpen && (
                    <p className="text-xs font-semibold text-[var(--console-danger-text)] mt-1">
                      Branch operating hours ({data.branch.openingHours.openTime}–{data.branch.openingHours.closeTime}) are currently closed.
                      {data.branch.openStatus?.nextOpeningText ? ` ${data.branch.openStatus.nextOpeningText}` : ''}
                    </p>
                  )}
                </div>

                {canOpenBranchShift ? (
                  <form onSubmit={handleOpenShift} className="flex flex-wrap items-center gap-2 shrink-0">
                    <input
                      type="number"
                      min={0}
                      required
                      disabled={!branchHoursOpen}
                      value={openingCashInput}
                      onChange={(e) => setOpeningCashInput(e.target.value)}
                      placeholder="Opening Cash (PKR)"
                      className={`w-40 h-10 px-3 text-xs font-mono disabled:opacity-50 ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      disabled={shiftBusy || !branchHoursOpen}
                      className={`h-10 px-4 text-xs font-bold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                    >
                      {shiftBusy ? 'Opening...' : 'Open Branch Shift'}
                    </button>
                  </form>
                ) : (
                  <div className="text-xs text-[var(--console-warning-text)] font-semibold">
                    Ask your Branch Manager or an authorized shift opener to enter today&apos;s opening drawer cash.
                  </div>
                )}
              </div>
            </div>
          )}

          {shiftState === 'closed' && (
            <div className={`${CONSOLE_UI.cardSm} px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[var(--console-accent)] shrink-0" />
                <span>
                  <strong className="text-[var(--console-accent)]">Business Day Closed ({data.todayStr})</strong> — Order acceptance, KDS, and reservations are locked until tomorrow opens. You may still log your Cash Deposit slip.
                </span>
              </div>
              {(!isStaff || canSubmitCashDeposit) && (
                <button
                  type="button"
                  onClick={() => setTab('shift_deposits')}
                  className={`px-3 py-1.5 font-semibold ${CONSOLE_UI.btnPrimary}`}
                >
                  Open Cash Deposit Log →
                </button>
              )}
            </div>
          )}

          {/* TAB 1: OPERATIONAL DASHBOARD (Strictly ZERO gross/monthly/cash sales exposed) */}
          {tab === 'dashboard' && (
            <motion.div
              key="mgr-dashboard"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* 4 Operational Order Flow KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className={`${CONSOLE_UI.cardLg} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">Today&apos;s Orders</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center">
                      <ShoppingBag className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold mt-2 tabular-nums text-[var(--console-text)]">
                    {data.summary.dailyOrdersCount}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1">
                    {receivedCount} awaiting accept · Month total: {data.summary.monthlyOrdersCount}
                  </div>
                </div>

                <div className={`${CONSOLE_UI.cardLg} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">In Kitchen (KDS)</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-accent-soft)] text-[var(--console-accent)] flex items-center justify-center">
                      <Flame className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-2 tabular-nums">
                    {data.summary.preparingOrdersCount}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1">Active tickets being prepared</div>
                </div>

                <div className={`${CONSOLE_UI.cardLg} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">Ready for Dispatch</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-success-soft)] text-[var(--console-success-text)] flex items-center justify-center">
                      <CheckCircle2 className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-2 tabular-nums">
                    {data.summary.readyOrdersCount}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1">Ready from kitchen / counter</div>
                </div>

                <div className={`${CONSOLE_UI.cardLg} p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--console-muted)] font-medium">Shift Status</span>
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] flex items-center justify-center">
                      <Clock className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-xl font-bold text-[var(--console-text)] mt-2 capitalize">
                    {shiftState === 'needs_opening' && !requireOpeningCash
                      ? 'Active (Cash Optional)'
                      : shiftState.replace('_', ' ')}
                  </div>
                  <div className="text-[11px] text-[var(--console-muted)] mt-1">
                    {data.summary.completedTodayCount} completed today ({data.todayStr})
                  </div>
                </div>
              </div>

              {/* Charts Row (Strictly item counts & status counts; NO revenue metrics) */}
              <div className="grid lg:grid-cols-2 gap-6">
                <PieDonutChart
                  title="Branch Order Status Mix"
                  subtitle="Pending / Active vs Completed vs Rejected"
                  data={computedStatusCounts}
                  centerLabel="Branch Orders"
                />
                <BarSeriesChart
                  title="Top Moving Items (This Month)"
                  subtitle="By units ordered"
                  data={data.summary.bestSellers.map((bs) => ({
                    label: bs.name,
                    value: bs.qty,
                    subLabel: `units`,
                  }))}
                  valueFormatter={(v) => `${v} sold`}
                />
              </div>

              {/* Branch Channel & Order Type Sales Summary (Strictly NO platform commissions or employee salaries) */}
              {data.branchSalesBreakdown && (
                <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[var(--console-text)]">
                        Branch Sales Channels &amp; Order Flow (Today vs Month)
                      </h2>
                      <p className="text-xs text-[var(--console-muted)]">
                        Separated In-Store Cash, Cash on Delivery, Card, QR, Bank Transfer, and POS vs Website order totals (refunds excluded).
                      </p>
                    </div>
                  </div>
                  <div className="grid md:grid-cols-2 gap-4 text-xs">
                    {(
                      [
                        ['Today', data.branchSalesBreakdown.today],
                        ['This Month', data.branchSalesBreakdown.month],
                      ] as const
                    ).map(([periodLabel, m]) => (
                      <div
                        key={periodLabel}
                        className={`p-4 ${CONSOLE_UI.subSurface} space-y-3`}
                      >
                        <div className="flex items-center justify-between border-b border-[var(--console-glass-border)] pb-2">
                          <span className="font-bold text-[var(--console-text)]">{periodLabel}</span>
                          <span className="font-mono font-bold text-[var(--console-accent)] tabular-nums">
                            {formatPKR(m.grossSalesTotal)} · {m.countedOrdersCount} orders
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          <div>
                            <div className="text-[11px] text-[var(--console-muted)]">In-Store Cash</div>
                            <div className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                              {formatPKR(m.cashInStoreSales)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-[var(--console-muted)]">Cash on Delivery</div>
                            <div className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                              {formatPKR(m.cashOnDeliverySales)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-[var(--console-muted)]">Card</div>
                            <div className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                              {formatPKR(m.cardSales)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-[var(--console-muted)]">QR Code</div>
                            <div className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                              {formatPKR(m.qrSales)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-[var(--console-muted)]">Bank Transfer</div>
                            <div className="font-mono font-bold text-[var(--console-text)] tabular-nums">
                              {formatPKR(m.bankTransferSales)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-[var(--console-muted)]">Refunded</div>
                            <div className="font-mono font-bold text-[var(--console-danger-text)] tabular-nums">
                              {m.refundedOrdersCount} ({formatPKR(m.refundedAmount)})
                            </div>
                          </div>
                        </div>
                        <div className="pt-2 border-t border-[var(--console-glass-border)] flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--console-muted)] font-mono tabular-nums">
                          <span>POS: {m.posOrdersCount} ({formatPKR(m.posSalesTotal)})</span>
                          <span>Website: {m.websiteOrdersCount} ({formatPKR(m.websiteSalesTotal)})</span>
                          <span>Dine-In: {m.dineInCount}</span>
                          <span>Takeaway: {m.pickupCount}</span>
                          <span>Delivery: {m.deliveryCount}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Branch Orders with Clickable Order Numbers */}
              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Recent Branch Orders</h2>
                    <p className="text-xs text-[var(--console-muted)]">
                      Click an order number to open full customer details.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('orders')}
                    className="text-xs font-semibold text-[var(--console-accent)] hover:underline"
                  >
                    Manage All Orders →
                  </button>
                </div>
                {data.orders.length === 0 ? (
                  <p className="p-6 text-xs text-[var(--console-muted)]">No orders placed at this branch yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                          <th className="py-2.5 px-4 font-semibold">Order #</th>
                          <th className="py-2.5 px-4 font-semibold">Customer</th>
                          <th className="py-2.5 px-4 font-semibold">Type</th>
                          <th className="py-2.5 px-4 font-semibold">Status</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Total</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Direct Print</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--console-divider)]">
                        {data.orders.slice(0, 8).map((ord) => {
                          const canPrint = ord.status !== 'received' && ord.status !== 'rejected';
                          return (
                            <tr key={ord.id} className="hover:bg-[var(--console-glass-hover)]/60">
                              <td className="py-2.5 px-4">
                                <OrderNumberLink
                                  orderId={ord.id}
                                  orderNumber={ord.orderNumber}
                                  onSelect={setSelectedOrderId}
                                />
                              </td>
                              <td className="py-2.5 px-4 text-[var(--console-text)]">
                                {ord.customer.fullName} ·{' '}
                                <span className="font-mono text-[var(--console-muted)]">{ord.customer.mobile}</span>
                              </td>
                              <td className="py-2.5 px-4 uppercase text-[var(--console-muted)] font-medium">
                                {ord.orderType.replace('_', ' ')}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-[var(--console-text)]">
                                {formatOrderStatusLabel(ord.status)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">
                                {formatPKR(ord.finalTotal)}
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <button
                                  type="button"
                                  disabled={!canPrint || !canPrintSlips || printingOrderId === ord.id}
                                  onClick={() => dispatchDirectPrint(ord, 'both')}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 ${CONSOLE_UI.btnPrimary} text-[11px] font-semibold disabled:opacity-35`}
                                >
                                  <Printer className="w-3 h-3" />
                                  Print Both
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Branch Operations + Thermal Printers Config (Manager Only) */}
              {!isStaff && (
                <div className="grid lg:grid-cols-12 gap-6 items-start">
                  <div className={`lg:col-span-5 ${CONSOLE_UI.cardLg} p-5 space-y-4`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                      <div>
                        <h2 className="text-sm font-bold text-[var(--console-text)]">Branch Operations</h2>
                        <p className="text-xs text-[var(--console-muted)]">Pause ordering or adjust hours</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-2.5 py-1 rounded-[10px] text-[11px] font-semibold border ${
                            branchHoursOpen ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeDanger
                          }`}
                        >
                          {branchHoursOpen ? 'Hours Open' : 'Hours Closed'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSaveBranchControls(!data.branch.orderingEnabled)}
                          className={`px-3 py-1 rounded-[10px] text-xs font-semibold border ${
                            data.branch.orderingEnabled
                              ? CONSOLE_UI.badgeSuccess
                              : CONSOLE_UI.badgeDanger
                          }`}
                        >
                          {data.branch.orderingEnabled ? 'Accepting Orders' : 'Ordering Paused'}
                        </button>
                      </div>
                    </div>

                    {!branchHoursOpen && data.branch.openStatus?.nextOpeningText && (
                      <div className={`px-3 py-2 rounded-[12px] text-[11px] font-semibold ${CONSOLE_UI.badgeDanger}`}>
                        {data.branch.openStatus.nextOpeningText}
                      </div>
                    )}

                    <div className="text-[11px] text-[var(--console-muted)] flex flex-wrap items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-[8px] font-semibold ${CONSOLE_UI.badgeNeutral}`}>
                        {requireOpeningCash ? 'Opening Cash Required' : 'Opening Cash Optional'}
                      </span>
                      <span className="font-mono">
                        Hours: {data.branch.openingHours.openTime} – {data.branch.openingHours.closeTime}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <label>
                        <span className="block text-[var(--console-muted)] mb-1">Open Time</span>
                        <input
                          type="time"
                          value={openTime}
                          onChange={(e) => setOpenTime(e.target.value)}
                          className={`w-full h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                        />
                      </label>
                      <label>
                        <span className="block text-[var(--console-muted)] mb-1">Close Time</span>
                        <input
                          type="time"
                          value={closeTime}
                          onChange={(e) => setCloseTime(e.target.value)}
                          className={`w-full h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                        />
                      </label>
                      <label>
                        <span className="block text-[var(--console-muted)] mb-1">Default Prep (m)</span>
                        <input
                          type="number"
                          min={5}
                          value={defaultPrep}
                          onChange={(e) => setDefaultPrep(e.target.value)}
                          className={`w-full h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSaveBranchControls()}
                      className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      Save Hours &amp; Prep Time
                    </button>
                  </div>

                  {/* Thermal Printers Direct Setup & Connectivity Test */}
                  <div className={`lg:col-span-7 ${CONSOLE_UI.cardLg} p-5 space-y-4`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                      <div>
                        <h2 className="text-sm font-bold text-[var(--console-text)]">
                          Thermal Printers (Direct ESC/POS &amp; Browser Print)
                        </h2>
                        <p className="text-xs text-[var(--console-muted)]">
                          Configure raw TCP 9100, Print Bridge URL, or Direct Browser 80mm thermal routing.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPrinterDrafts((prev) => [
                            ...prev,
                            {
                              id: `prt_${Date.now()}`,
                              name: `Printer ${prev.length + 1}`,
                              role: 'both',
                              connectionType: 'browser_direct',
                              paperWidth: 80,
                              copies: 1,
                              status: 'online',
                            },
                          ])
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Printer
                      </button>
                    </div>

                    <div className="space-y-3">
                      {printerDrafts.map((p, idx) => (
                        <div
                          key={p.id}
                          className={`p-3 ${CONSOLE_UI.subSurface} space-y-2.5 text-xs`}
                        >
                          <div className="grid sm:grid-cols-4 gap-2">
                            <input
                              type="text"
                              value={p.name}
                              onChange={(e) =>
                                setPrinterDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, name: e.target.value } : row
                                  )
                                )
                              }
                              placeholder="Printer Name"
                              className={`h-8 px-2.5 font-semibold ${CONSOLE_UI.input}`}
                            />
                            <select
                              value={p.role}
                              onChange={(e) =>
                                setPrinterDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, role: e.target.value as PrinterConfig['role'] }
                                      : row
                                  )
                                )
                              }
                              className={`h-8 px-2 ${CONSOLE_UI.input}`}
                            >
                              <option value="both">KOT + Receipt</option>
                              <option value="kitchen">Kitchen (KOT)</option>
                              <option value="receipt">Counter (Receipt)</option>
                            </select>
                            <select
                              value={p.connectionType}
                              onChange={(e) =>
                                setPrinterDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? {
                                          ...row,
                                          connectionType: e.target.value as PrinterConfig['connectionType'],
                                        }
                                      : row
                                  )
                                )
                              }
                              className={`h-8 px-2 ${CONSOLE_UI.input}`}
                            >
                              <option value="browser_direct">Direct Browser Print</option>
                              <option value="network">Network ESC/POS (TCP)</option>
                              <option value="print_bridge">Local Print Bridge (HTTP)</option>
                              <option value="usb">USB (Browser Direct)</option>
                            </select>
                            <select
                              value={p.status}
                              onChange={(e) =>
                                setPrinterDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, status: e.target.value as 'online' | 'offline' }
                                      : row
                                  )
                                )
                              }
                              className={`h-8 px-2 rounded-[10px] border font-semibold ${
                                p.status === 'online'
                                  ? CONSOLE_UI.badgeSuccess
                                  : CONSOLE_UI.badgeDanger
                              }`}
                            >
                              <option value="online">Online</option>
                              <option value="offline">Offline</option>
                            </select>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {p.connectionType === 'network' && (
                                <>
                                  <input
                                    type="text"
                                    value={p.ipAddress || ''}
                                    onChange={(e) =>
                                      setPrinterDrafts((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, ipAddress: e.target.value } : row
                                        )
                                      )
                                    }
                                    placeholder="IP e.g. 192.168.1.50"
                                    className={`w-36 h-8 px-2 font-mono ${CONSOLE_UI.input}`}
                                  />
                                  <input
                                    type="number"
                                    value={p.port || 9100}
                                    onChange={(e) =>
                                      setPrinterDrafts((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, port: Number(e.target.value) } : row
                                        )
                                      )
                                    }
                                    className={`w-20 h-8 px-2 font-mono ${CONSOLE_UI.input}`}
                                  />
                                </>
                              )}
                              {p.connectionType === 'print_bridge' && (
                                <input
                                  type="url"
                                  value={p.bridgeUrl || ''}
                                  onChange={(e) =>
                                    setPrinterDrafts((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, bridgeUrl: e.target.value } : row
                                      )
                                    )
                                  }
                                  placeholder="http://localhost:9101/print"
                                  className={`w-60 h-8 px-2 font-mono ${CONSOLE_UI.input}`}
                                />
                              )}
                              <select
                                value={p.paperWidth}
                                onChange={(e) =>
                                  setPrinterDrafts((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? { ...row, paperWidth: Number(e.target.value) as 80 | 88 }
                                        : row
                                    )
                                  )
                                }
                                className={`h-8 px-2 font-mono ${CONSOLE_UI.input}`}
                              >
                                <option value={80}>80mm</option>
                                <option value={88}>88mm</option>
                              </select>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {data.branch.printers.some((orig) => orig.id === p.id) && (
                                <button
                                  type="button"
                                  disabled={testingPrinterId === p.id}
                                  onClick={() => handleTestPrinter(p)}
                                  className={`px-2.5 h-8 font-semibold ${CONSOLE_UI.btnSecondary} disabled:opacity-50`}
                                >
                                  {testingPrinterId === p.id ? 'Testing...' : 'Test'}
                                </button>
                              )}
                              {printerDrafts.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPrinterDrafts((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="p-1.5 text-[var(--console-danger-text)] hover:bg-[var(--console-danger-soft)] rounded-[10px]"
                                  title="Remove printer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={savingPrinters}
                      onClick={handleSavePrinters}
                      className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                    >
                      {savingPrinters ? 'Saving Printers...' : 'Save Printer Configuration'}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 1B: BUILT-IN POS BILLING TERMINAL */}
          {tab === 'pos' && data.posEnabled && canUsePos && (
            <motion.div
              key="mgr-pos"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
            >
              <PosTerminal
                restaurantName={data.restaurant.name}
                branchName={data.branch.name}
                branchDeliveryCharge={data.branch.deliveryCharge}
                taxName={data.branch.taxName || 'GST'}
                taxRate={data.branch.taxRate}
                codTaxRate={data.branch.codTaxRate ?? data.branch.taxRate}
                onlineTaxRate={data.branch.onlineTaxRate ?? data.branch.taxRate}
                taxInclusive={Boolean(data.restaurant.taxInclusive)}
                shiftOpen={shiftState === 'open'}
                shiftClosed={shiftState === 'closed'}
                requireOpeningCash={requireOpeningCash}
                posCategories={data.posCategories || []}
                posMenuItems={data.posMenuItems || []}
                posDiscounts={data.posDiscounts || []}
                deliveryLocations={data.deliveryLocations || []}
                tables={data.tables || []}
                onOrderCreatedAndPrint={async (createdOrder) => {
                  await dispatchDirectPrint(createdOrder, 'both');
                  await loadWorkspace();
                }}
                onFlash={flash}
              />
            </motion.div>
          )}

          {/* TAB 2: ORDERS (Clickable Order Numbers + 1-Click Direct Print) */}
          {tab === 'orders' && (
            <motion.div
              key="mgr-orders"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className={`flex items-center gap-1 p-1 ${CONSOLE_UI.cardSm}`}>
                  {(['active', 'completed', 'all'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStatusFilter(f)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-[10px] capitalize ${
                        statusFilter === f
                          ? 'bg-[var(--console-accent)] text-white shadow-[0_6px_16px_var(--console-accent-glow)]'
                          : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Search A-000575, a000575, or 575"
                    className={`w-full h-9 pl-9 pr-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
              </div>

              {visibleOrders.length === 0 ? (
                <div className={`${CONSOLE_UI.cardLg} p-10 text-center text-sm text-[var(--console-muted)]`}>
                  No orders match this filter. New orders will appear here automatically with a
                  sound alert.
                </div>
              ) : (
                <div className="space-y-4">
                  {visibleOrders.map((order) => {
                    const nextStep = getNextStatus(order);
                    const canPrint = order.status !== 'received' && order.status !== 'rejected';
                    const isPrinting = printingOrderId === order.id;
                    return (
                      <motion.div
                        key={order.id}
                        layout
                        className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--console-glass-border)]">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <OrderNumberLink
                                orderId={order.id}
                                orderNumber={order.orderNumber}
                                onSelect={setSelectedOrderId}
                                className="text-lg"
                              />
                              <span className="text-xs font-semibold uppercase text-[var(--console-muted)]">
                                {order.source === 'pos' ? 'POS · ' : 'Website · '}
                                {order.orderType === 'pickup' ? 'Takeaway' : order.orderType.replace('_', ' ')}
                                {order.tableNumber ? ` · Table ${order.tableNumber}` : ''}
                              </span>
                              <span className="text-[var(--console-muted)]">·</span>
                              <span
                                className={`text-xs font-semibold ${
                                  order.paymentStatus === 'refunded'
                                    ? 'text-[var(--console-danger-text)]'
                                    : order.status === 'received'
                                      ? 'text-[var(--console-danger-text)]'
                                      : order.status === 'rejected'
                                        ? 'text-[var(--console-muted)]'
                                        : order.status === 'delivered' || order.status === 'completed'
                                          ? 'text-[var(--console-success-text)]'
                                          : 'text-[var(--console-accent)]'
                                }`}
                              >
                                {formatOrderStatusLabel(order.status)}
                                {order.paymentStatus === 'refunded' ? ' · REFUNDED' : ''}
                              </span>
                            </div>
                            <div className="text-xs text-[var(--console-muted)] mt-1">
                              {order.customer.fullName} · {order.customer.mobile} ·{' '}
                              {formatDateTime(order.createdAt)}
                            </div>
                            {order.orderType === 'delivery' && (
                              <div className="text-xs text-[var(--console-muted)] mt-0.5">
                                Deliver to: {order.customer.deliveryAddress} (
                                {order.customer.deliveryArea})
                                {order.assignedRiderName ? ` · Rider: ${order.assignedRiderName}` : ''}
                              </div>
                            )}
                            {order.paymentStatus === 'refunded' && order.refundReason && (
                              <div className="text-xs text-[var(--console-danger-text)] mt-0.5 font-medium">
                                Refunded{order.refundedByName ? ` by ${order.refundedByName}` : ''}: {order.refundReason}
                              </div>
                            )}
                          </div>

                          <div className="sm:text-right">
                            <div className="text-lg font-mono font-bold text-[var(--console-text)] tabular-nums">
                              {formatPKR(order.finalTotal)}
                            </div>
                            <div className="text-xs text-[var(--console-muted)]">
                              {formatPaymentMethodLabel(order.paymentMethod)}
                              {order.paymentChannel ? ` · ${order.paymentChannel.replace('_', ' ').toUpperCase()}` : ''} (
                              {order.paymentStatus.toUpperCase()})
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1.5 text-xs">
                          {order.items.map((line, i) => (
                            <div key={i} className="flex justify-between gap-4">
                              <div className="text-[var(--console-text)]">
                                <strong className="font-mono">{line.quantity}×</strong> {line.name}
                                {line.variationName ? ` (${line.variationName})` : ''}
                                {line.addons.length > 0 && (
                                  <span className="text-[var(--console-muted)]">
                                    {' '}
                                    + {line.addons.map((a) => a.name).join(', ')}
                                  </span>
                                )}
                                {line.notes && (
                                  <span className="text-[var(--console-warning-text)] italic"> — {line.notes}</span>
                                )}
                              </div>
                              <span className="font-mono tabular-nums text-[var(--console-text)]/85 shrink-0">
                                {formatPKR(line.lineTotal)}
                              </span>
                            </div>
                          ))}
                          {order.customer.notes && (
                            <div className="pt-1 text-[var(--console-warning-text)] font-medium">
                              Customer Note: {order.customer.notes}
                            </div>
                          )}
                        </div>

                        <div className="pt-3 border-t border-[var(--console-glass-border)] flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {order.status === 'received' && canAcceptOrders && (
                              <>
                                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--console-muted)]">
                                  <span>Prep mins:</span>
                                  <input
                                    type="number"
                                    min={5}
                                    max={120}
                                    value={
                                      prepOverrides[order.id] ?? data.branch.defaultPrepMinutes
                                    }
                                    onChange={(e) =>
                                      setPrepOverrides((prev) => ({
                                        ...prev,
                                        [order.id]: Number(e.target.value),
                                      }))
                                    }
                                    className={`w-16 h-8 px-2 font-mono text-xs ${CONSOLE_UI.input}`}
                                  />
                                </label>
                                <button
                                  type="button"
                                  disabled={isPrinting || shiftOpsBlocked}
                                  onClick={() => handleAcceptOrder(order)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[12px] bg-[var(--console-success-solid)] text-white text-xs font-semibold hover:bg-[var(--console-success-solid-hover)] disabled:opacity-45 transition-colors"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Accept &amp; Send to KDS
                                </button>
                                <button
                                  type="button"
                                  disabled={shiftOpsBlocked}
                                  onClick={() => setRejectingOrderId(order.id)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnDangerSoft} disabled:opacity-45`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </>
                            )}

                            {nextStep && canUpdateStatus && (
                              <button
                                type="button"
                                disabled={shiftOpsBlocked}
                                onClick={() => handleAdvanceStatus(order, nextStep.status)}
                                className={`px-3.5 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-45`}
                              >
                                {nextStep.label} →
                              </button>
                            )}

                            {canRefundPos &&
                              order.status !== 'rejected' &&
                              order.paymentStatus !== 'refunded' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRefundTargetOrder(order);
                                    setRefundReasonInput('');
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Refund
                                </button>
                              )}
                          </div>

                          {/* One-Click Direct Printing Buttons */}
                          {canPrintSlips && (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={!canPrint || isPrinting}
                                onClick={() => dispatchDirectPrint(order, 'kot')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary} disabled:opacity-40 disabled:cursor-not-allowed`}
                              >
                                <Printer className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                                Direct KOT
                              </button>
                              <button
                                type="button"
                                disabled={!canPrint || isPrinting}
                                onClick={() => dispatchDirectPrint(order, 'receipt')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary} disabled:opacity-40 disabled:cursor-not-allowed`}
                              >
                                <Printer className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                                Direct Receipt
                              </button>
                              <button
                                type="button"
                                disabled={!canPrint || isPrinting}
                                onClick={() => dispatchDirectPrint(order, 'both')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-40 disabled:cursor-not-allowed`}
                              >
                                <Printer className="w-3.5 h-3.5" />
                                Print Both
                              </button>
                            {canPrint && (
                              <button
                                type="button"
                                onClick={() => setPrintPreview({ order, mode: 'both' })}
                                className={`p-1.5 ${CONSOLE_UI.btnSecondary} text-[var(--console-muted)] hover:text-[var(--console-text)]`}
                                title="Inspect thermal slip layout"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {order.printedCount > 0 && (
                              <span className="text-[11px] font-mono text-[var(--console-muted)]">
                                Printed {order.printedCount}×
                              </span>
                            )}
                          </div>
                          )}
                        </div>

                        {rejectingOrderId === order.id && (
                          <div className={`p-3 rounded-[14px] ${CONSOLE_UI.badgeDanger} flex flex-wrap items-center gap-2`}>
                            <input
                              type="text"
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder="Reason for rejecting order"
                              className={`flex-1 min-w-[200px] h-9 px-2.5 text-xs ${CONSOLE_UI.input}`}
                            />
                            <button
                              type="button"
                              onClick={() => handleRejectOrder(order.id)}
                              className={`px-3 h-9 text-xs font-semibold ${CONSOLE_UI.btnDanger}`}
                            >
                              Confirm Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectingOrderId(null)}
                              className="px-2.5 h-9 text-xs text-[var(--console-muted)]"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 2B: KITCHEN DISPLAY SYSTEM (Full-Width Vertically Expanding List, Strictly ZERO Prices) */}
          {tab === 'kds' && canAccessKds && (
            <motion.div
              key="mgr-kds"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3`}>
                <div>
                  <h2 className="text-base font-bold flex items-center gap-2 text-[var(--console-text)]">
                    <Flame className="w-4 h-4 text-[var(--console-accent)]" />
                    Kitchen Display System ({(data.kdsOrders || []).length} Preparing)
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Price-free kitchen preparation queue. Full-width expandable tickets with live elapsed timers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKdsFullscreen(true)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold ${CONSOLE_UI.btnPrimary}`}
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Fullscreen Kitchen LCD
                </button>
              </div>

              {(data.kdsOrders || []).length === 0 ? (
                <div className={`${CONSOLE_UI.cardLg} p-10 text-center text-sm text-[var(--console-muted)]`}>
                  Kitchen queue is clear. Accepted orders appear here automatically.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.kdsOrders.map((kOrder) => {
                    const elapsed = formatElapsedTimer(kOrder.acceptedAt || kOrder.createdAt, nowMs);
                    return (
                      <div
                        key={kOrder.id}
                        className={`w-full ${CONSOLE_UI.cardLg} border-2 p-4 sm:p-5 space-y-3`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--console-glass-border)]">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="text-xl font-mono font-black text-[var(--console-text)]">
                              {kOrder.orderNumber}
                            </span>
                            <span className={`px-2.5 py-1 rounded-[10px] text-xs font-bold uppercase ${CONSOLE_UI.badgeNeutral}`}>
                              {kOrder.orderType.replace('_', ' ')}
                              {kOrder.tableNumber ? ` · Table ${kOrder.tableNumber}` : ''}
                            </span>
                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[10px] text-xs font-mono font-bold tabular-nums ${CONSOLE_UI.badgeAccent}`}>
                              <Clock className="w-3.5 h-3.5" />
                              {elapsed}
                            </span>
                          </div>

                          <button
                            type="button"
                            disabled={shiftOpsBlocked || kdsReadyBusyId === kOrder.id}
                            onClick={() => handleMarkKdsReady(kOrder)}
                            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-[12px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white text-sm font-bold disabled:opacity-45 transition-colors"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {kdsReadyBusyId === kOrder.id ? 'Marking Ready...' : 'Mark Ready'}
                          </button>
                        </div>

                        <div className="divide-y divide-[var(--console-divider)]">
                          {kOrder.items.map((item, idx) => (
                            <div key={idx} className="py-2 flex flex-wrap items-baseline gap-2 text-sm">
                              <span className="font-mono font-black text-base text-[var(--console-accent)] min-w-[2.5rem]">
                                {item.quantity}×
                              </span>
                              <span className="font-bold text-[var(--console-text)]">{item.name}</span>
                              {item.variationName && (
                                <span className={`text-xs font-semibold px-2 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeNeutral}`}>
                                  {item.variationName}
                                </span>
                              )}
                              {item.addons.length > 0 && (
                                <span className="text-xs text-[var(--console-muted)]">
                                  + {item.addons.map((a) => a.name).join(', ')}
                                </span>
                              )}
                              {item.notes && (
                                <span className={`text-xs font-semibold px-2 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeWarning}`}>
                                  Note: {item.notes}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>

                        {kOrder.customerNotes && (
                          <div className={`p-2.5 rounded-[12px] text-xs font-semibold ${CONSOLE_UI.badgeWarning}`}>
                            Kitchen / Customer Instruction: {kOrder.customerNotes}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 2C: SHIFT CLOSING (BLIND) & CASH DEPOSIT LOG */}
          {tab === 'shift_deposits' && (!isStaff || canSubmitCashDeposit || canOpenBranchShift) && (
            <motion.div
              key="mgr-shift-deposits"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Blind End-of-Day Closing Card (Manager only) */}
              {!isStaff && (
                <div className={`${CONSOLE_UI.cardLg} p-5 space-y-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--console-glass-border)]">
                    <div>
                      <h2 className="text-sm font-bold text-[var(--console-text)]">
                        Blind End-of-Day Branch Closing ({data.todayStr})
                      </h2>
                      <p className="text-xs text-[var(--console-muted)] mt-0.5">
                        Count the physical drawer cash at end of day and submit blindly. Expected cash and system sales totals remain confidential to the Owner Console.
                      </p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-[10px] text-[11px] font-bold uppercase ${CONSOLE_UI.badgeNeutral}`}>
                      {shiftState.replace('_', ' ')}
                    </span>
                  </div>

                  {shiftState === 'open' ? (
                    <div className="space-y-3 text-xs">
                      <div className="grid sm:grid-cols-2 gap-3">
                        <label className="block">
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                            Counted Physical Drawer Cash (PKR)
                          </span>
                          <input
                            type="number"
                            min={0}
                            required
                            value={closingCashInput}
                            onChange={(e) => setClosingCashInput(e.target.value)}
                            placeholder="Enter exact cash counted in drawer"
                            className={`w-full h-10 px-3 font-mono ${CONSOLE_UI.input}`}
                          />
                        </label>
                        <label className="block">
                          <span className="block font-semibold text-[var(--console-text)]/85 mb-1">Closing Notes</span>
                          <input
                            type="text"
                            value={closingNotes}
                            onChange={(e) => setClosingNotes(e.target.value)}
                            placeholder="Optional shift handover note"
                            className={`w-full h-10 px-3 ${CONSOLE_UI.input}`}
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={shiftBusy}
                        onClick={handleConfirmBlindClose}
                        className={`px-5 py-2.5 font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                      >
                        Submit Blind Closing &amp; Lock Shift
                      </button>
                    </div>
                  ) : shiftState === 'closed' && data.shiftSummary?.shift ? (
                    <div className={`p-4 ${CONSOLE_UI.subSurface} text-xs space-y-1`}>
                      <div className="font-bold text-[var(--console-text)]">
                        Closed on {data.shiftSummary.shift.closedAt ? formatDateTime(data.shiftSummary.shift.closedAt) : data.todayStr}
                      </div>
                      <div className="text-[var(--console-muted)] font-mono">
                        Submitted physical drawer count: {formatPKR(data.shiftSummary.shift.actualPhysicalCash || 0)}
                      </div>
                      {data.shiftSummary.shift.notes && (
                        <div className="text-[var(--console-muted)]">Note: {data.shiftSummary.shift.notes}</div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 text-xs">
                      <p className="text-[var(--console-muted)]">
                        {requireOpeningCash
                          ? "Open today's branch shift first before submitting end-of-day closing."
                          : "Opening cash is currently optional for this branch. You may still open today's shift drawer anytime during operating hours."}
                      </p>
                      {!requireOpeningCash && canOpenBranchShift && (
                        <form onSubmit={handleOpenShift} className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            required
                            disabled={!branchHoursOpen}
                            value={openingCashInput}
                            onChange={(e) => setOpeningCashInput(e.target.value)}
                            placeholder="Opening Cash (PKR)"
                            className={`w-40 h-9 px-3 font-mono disabled:opacity-50 ${CONSOLE_UI.input}`}
                          />
                          <button
                            type="submit"
                            disabled={shiftBusy || !branchHoursOpen}
                            className={`h-9 px-4 font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                          >
                            {shiftBusy ? 'Opening...' : 'Open Branch Shift'}
                          </button>
                          {!branchHoursOpen && (
                            <span className="text-[11px] font-semibold text-[var(--console-danger-text)]">
                              Blocked outside operating hours ({data.branch.openingHours.openTime}–{data.branch.openingHours.closeTime})
                            </span>
                          )}
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Cash Deposit Log Submission (Accessible even when shift is closed!) */}
              {(!isStaff || canSubmitCashDeposit) && (
                <div className="grid lg:grid-cols-12 gap-6 items-start">
                  <form
                    onSubmit={handleSubmitCashDeposit}
                    className={`lg:col-span-5 ${CONSOLE_UI.cardLg} p-5 space-y-3 text-xs`}
                  >
                    <div>
                      <h2 className="text-sm font-bold text-[var(--console-text)]">Log Bank Cash Deposit</h2>
                      <p className="text-[var(--console-muted)] mt-0.5">
                        Upload your bank deposit slip and deposited cash figure for Owner verification (accessible after closing).
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="block font-semibold text-[var(--console-text)]/85 mb-1">Business Date</span>
                        <input
                          type="date"
                          required
                          value={depDate}
                          onChange={(e) => setDepDate(e.target.value)}
                          className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                        />
                      </label>
                      <label className="block">
                        <span className="block font-semibold text-[var(--console-text)]/85 mb-1">Deposited Amount (PKR)</span>
                        <input
                          type="number"
                          min={1}
                          required
                          value={depAmount}
                          onChange={(e) => setDepAmount(e.target.value)}
                          placeholder="e.g. 45000"
                          className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                        />
                      </label>
                    </div>

                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">Bank Slip / Deposit Reference</span>
                      <input
                        type="text"
                        value={depRef}
                        onChange={(e) => setDepRef(e.target.value)}
                        placeholder="Slip # or Bank Transaction ID"
                        className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                      />
                    </label>

                    <label className="block">
                      <span className="block font-semibold text-[var(--console-text)]/85 mb-1">
                        Upload Deposit Slip Photo (JPG / PNG / WEBP)
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleSelectDepositSlip(e.target.files?.[0])}
                        className="block w-full text-xs text-[var(--console-muted)] file:mr-3 file:py-1.5 file:px-3 file:rounded-[10px] file:border file:border-[var(--console-glass-border)] file:bg-[var(--console-sub-surface)] file:text-[var(--console-text)] file:font-semibold"
                      />
                    </label>

                    <label className="inline-flex items-center gap-2 text-[var(--console-text)]/85">
                      <input
                        type="checkbox"
                        checked={depWhatsapp}
                        onChange={(e) => setDepWhatsapp(e.target.checked)}
                      />
                      <span>Send WhatsApp notice to Boss / Owner</span>
                    </label>

                    <button
                      type="submit"
                      disabled={depBusy}
                      className={`w-full h-9 font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                    >
                      {depBusy ? 'Submitting...' : 'Submit Cash Deposit Entry'}
                    </button>
                  </form>

                  <div className={`lg:col-span-7 ${CONSOLE_UI.cardLg} overflow-hidden`}>
                    <div className="px-4 py-3 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                      Branch Deposit Submissions ({(data.cashDeposits || []).length})
                    </div>
                    {(data.cashDeposits || []).length === 0 ? (
                      <p className="p-5 text-xs text-[var(--console-muted)]">No cash deposits logged yet.</p>
                    ) : (
                      <div className="divide-y divide-[var(--console-divider)] text-xs">
                        {data.cashDeposits.map((dep) => (
                          <div key={dep.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-[var(--console-text)]">
                                  {formatPKR(dep.depositedAmount)}
                                </span>
                                <span className="font-mono text-[var(--console-muted)]">{dep.businessDate}</span>
                                <span
                                  className={`px-2 py-0.5 rounded-[8px] font-semibold uppercase text-[10px] border ${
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
                              <div className="text-[var(--console-muted)] mt-0.5">
                                By {dep.submittedByName} · {formatDateTime(dep.submittedAt)}
                                {dep.depositReference ? ` · Ref: ${dep.depositReference}` : ''}
                                {dep.bossNote ? ` · Owner Note: ${dep.bossNote}` : ''}
                              </div>
                            </div>
                            {dep.slipImageUrl && (
                              <button
                                type="button"
                                onClick={() => handlePreviewDepositSlip(dep.slipImageUrl!)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold ${CONSOLE_UI.btnSecondary}`}
                              >
                                <Eye className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                                View Slip
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 2D: DAILY ATTENDANCE (Manager marks all branch employees + self; no salaries visible) */}
          {tab === 'attendance' && !isStaff && (
            <motion.div
              key="mgr-attendance"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className={`${CONSOLE_UI.cardLg} overflow-hidden`}
            >
              <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Daily Branch Attendance ({data.branch.name})
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Record daily attendance for every branch staff member including yourself. Salaries are managed privately by the Boss.
                  </p>
                </div>
                <input
                  type="date"
                  value={attendanceDate || data.todayStr}
                  onChange={(e) => handleLoadAttendanceDate(e.target.value)}
                  className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                />
              </div>

              {attendanceLocked && (
                <div className={`m-4 p-3 rounded-[14px] ${CONSOLE_UI.badgeWarning} text-xs flex items-center gap-2`}>
                  <Lock className="w-4 h-4 text-[var(--console-warning-text)] shrink-0" />
                  Payroll for this month has been finalized by the Boss — attendance records for this month are locked.
                </div>
              )}

              <form onSubmit={handleSaveAttendance} className="p-4 sm:p-5 space-y-4">
                <div className="divide-y divide-[var(--console-divider)] border border-[var(--console-glass-border)] rounded-[16px] overflow-hidden text-xs">
                  {(data.attendanceEmployees || []).map((emp) => {
                    const draft = attendanceDrafts[emp.id] || { status: 'present' as AttendanceStatus, note: '' };
                    return (
                      <div
                        key={emp.id}
                        className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--console-surface)]"
                      >
                        <div className="min-w-[180px]">
                          <div className="font-bold text-[var(--console-text)]">
                            {emp.name}{' '}
                            {emp.id === user.id && (
                              <span className="text-[var(--console-accent)] font-semibold">(You)</span>
                            )}
                          </div>
                          <div className="text-[var(--console-muted)] font-mono text-[11px]">
                            {emp.designationName} · @{emp.username} · ID: {emp.userCode || '—'}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
                          <select
                            disabled={attendanceLocked}
                            value={draft.status}
                            onChange={(e) =>
                              setAttendanceDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...draft, status: e.target.value as AttendanceStatus },
                              }))
                            }
                            className={`h-9 px-3 font-semibold disabled:opacity-60 ${CONSOLE_UI.input}`}
                          >
                            <option value="present">Present (Full Pay)</option>
                            <option value="late">Late (Full Pay)</option>
                            <option value="excused_leave">Excused Leave (No Deduction)</option>
                            <option value="half_day">Half-Day (0.5d Deduction)</option>
                            <option value="absent">Unexcused Absent (1d Deduction)</option>
                          </select>
                          <input
                            type="text"
                            disabled={attendanceLocked}
                            value={draft.note}
                            onChange={(e) =>
                              setAttendanceDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...draft, note: e.target.value },
                              }))
                            }
                            placeholder="Optional note..."
                            className={`h-9 px-3 min-w-[160px] disabled:opacity-60 ${CONSOLE_UI.input}`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {!attendanceLocked && (
                  <button
                    type="submit"
                    disabled={attendanceBusy}
                    className={`px-5 py-2.5 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                  >
                    {attendanceBusy ? 'Saving...' : `Save Attendance (${attendanceDate || data.todayStr})`}
                  </button>
                )}
              </form>

              <div className="p-4 sm:p-5 border-t border-[var(--console-glass-border)]">
                <MonthlyAttendanceGrid
                  endpoint="/api/manager/attendance/monthly"
                  defaultMonth={data.todayStr.slice(0, 7)}
                  refreshKey={attendanceRefreshKey}
                  title="Monthly Attendance Calendar Matrix (Staff & Riders)"
                />
              </div>
            </motion.div>
          )}

          {/* TAB 2E: MANUAL TABLE RESERVATIONS (Only when Super Admin enabled Reservation Module) */}
          {tab === 'reservations' && !isStaff && reservationsEnabled && (
            <motion.div
              key="mgr-reservations"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Floors Management */}
              <div className={`${CONSOLE_UI.cardLg} p-5 space-y-3 text-xs`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">Restaurant Floors / Zones</h2>
                    <p className="text-[var(--console-muted)]">Group tables across floors (e.g. Ground Floor, Rooftop).</p>
                  </div>
                  <form onSubmit={handleCreateFloor} className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={newFloorName}
                      onChange={(e) => setNewFloorName(e.target.value)}
                      placeholder="Floor Name (e.g. Rooftop)"
                      className={`h-9 px-3 ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      className={`px-3.5 h-9 font-semibold ${CONSOLE_UI.btnPrimary}`}
                    >
                      + Add Floor
                    </button>
                  </form>
                </div>
                {(data.floors || []).length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--console-glass-border)]">
                    {data.floors!.map((fl) => (
                      <span
                        key={fl.id}
                        className={`inline-flex items-center gap-2 px-3 py-1 rounded-[10px] font-semibold ${CONSOLE_UI.badgeNeutral}`}
                      >
                        {fl.name}
                        <button
                          type="button"
                          onClick={() => handleDeleteFloor(fl.id)}
                          className="text-[var(--console-danger-text)] hover:opacity-80"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid lg:grid-cols-12 gap-6 items-start">
                <form
                  onSubmit={handleCreateReservation}
                  className={`lg:col-span-5 ${CONSOLE_UI.cardLg} p-5 space-y-3 text-xs`}
                >
                  <h2 className="text-sm font-bold text-[var(--console-text)]">Create Manual Table Reservation</h2>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={resCustName}
                      onChange={(e) => setResCustName(e.target.value)}
                      placeholder="Customer Name"
                      className={`h-9 px-3 ${CONSOLE_UI.input}`}
                    />
                    <input
                      type="text"
                      required
                      value={resCustPhone}
                      onChange={(e) => setResCustPhone(e.target.value)}
                      placeholder="Mobile (0300...)"
                      className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="date"
                      required
                      value={resDate}
                      onChange={(e) => setResDate(e.target.value)}
                      className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                    />
                    <input
                      type="time"
                      required
                      value={resTime}
                      onChange={(e) => setResTime(e.target.value)}
                      className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="block text-[var(--console-muted)] mb-1">Party Size</span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        required
                        value={resGuests}
                        onChange={(e) => setResGuests(e.target.value)}
                        className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[var(--console-muted)] mb-1">Duration (mins)</span>
                      <input
                        type="number"
                        min={30}
                        max={240}
                        required
                        value={resDuration}
                        onChange={(e) => setResDuration(e.target.value)}
                        className={`w-full h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="block text-[var(--console-muted)] mb-1">Select Table</span>
                    <select
                      required
                      value={resTableId}
                      onChange={(e) => setResTableId(e.target.value)}
                      className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                    >
                      <option value="">Choose table...</option>
                      {(data.tables || []).map((t) => (
                        <option key={t.id} value={t.id}>
                          Table {t.tableNumber} ({t.floorName || 'Main'} · {t.seats} seats)
                        </option>
                      ))}
                    </select>
                  </label>

                  <input
                    type="text"
                    value={resNotes}
                    onChange={(e) => setResNotes(e.target.value)}
                    placeholder="Optional notes (e.g. Birthday setup)"
                    className={`w-full h-9 px-3 ${CONSOLE_UI.input}`}
                  />

                  <button
                    type="submit"
                    disabled={resBusy || shiftOpsBlocked}
                    className={`w-full h-9 font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-45`}
                  >
                    {resBusy ? 'Booking...' : 'Confirm Reservation'}
                  </button>
                </form>

                <div className={`lg:col-span-7 ${CONSOLE_UI.cardLg} overflow-hidden`}>
                  <div className="px-4 py-3 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                    Branch Reservations ({(data.reservations || []).length})
                  </div>
                  {(data.reservations || []).length === 0 ? (
                    <p className="p-5 text-xs text-[var(--console-muted)]">No table reservations booked yet.</p>
                  ) : (
                    <div className="divide-y divide-[var(--console-divider)] text-xs">
                      {data.reservations!.map((rv) => (
                        <div key={rv.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-[var(--console-text)]">
                                {rv.customerName} ({rv.guestsCount} guests)
                              </span>
                              <span className="font-mono text-[var(--console-muted)]">
                                Table {rv.tableNumber} · {rv.floorName}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-[8px] font-semibold uppercase text-[10px] border ${
                                  rv.status === 'confirmed'
                                    ? CONSOLE_UI.badgeAccent
                                    : rv.status === 'seated'
                                      ? CONSOLE_UI.badgeSuccess
                                      : CONSOLE_UI.badgeNeutral
                                }`}
                              >
                                {rv.status}
                              </span>
                            </div>
                            <div className="text-[var(--console-muted)] font-mono mt-0.5">
                              {rv.reservationDate} at {rv.reservationTime} ({rv.durationMinutes}m) · {rv.customerPhone}
                            </div>
                          </div>
                          {rv.status === 'confirmed' && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleUpdateReservationStatus(rv.id, 'seated')}
                                className="px-2.5 py-1 rounded-[10px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white font-semibold"
                              >
                                Seated
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUpdateReservationStatus(rv.id, 'cancelled')}
                                className={`px-2.5 py-1 font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                          {rv.status === 'seated' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateReservationStatus(rv.id, 'completed')}
                              className={`px-2.5 py-1 font-semibold ${CONSOLE_UI.btnPrimary}`}
                            >
                              Complete
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 2F: LOYALTY REWARD VIEW & REDEMPTION */}
          {tab === 'loyalty' && data.loyaltyEnabled && canViewLoyalty && (
            <motion.div
              key="mgr-loyalty"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              <div className={`${CONSOLE_UI.cardLg} p-5 flex flex-wrap items-center justify-between gap-3`}>
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Customer Loyalty Lookup &amp; Single-Use Reward Redemption
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Search by customer mobile number to check active reward progress and redeem available perks once.
                  </p>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleLookupLoyalty();
                  }}
                  className="flex flex-wrap items-center gap-2 text-xs"
                >
                  <input
                    type="text"
                    value={loyaltySearchMobile}
                    onChange={(e) => setLoyaltySearchMobile(e.target.value)}
                    placeholder="Customer Mobile (e.g. 0300...)"
                    className={`h-9 px-3 font-mono ${CONSOLE_UI.input}`}
                  />
                  <button
                    type="submit"
                    className={`px-4 h-9 font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    Search
                  </button>
                </form>
              </div>

              {canRedeemRewards && (
                <div className={`${CONSOLE_UI.cardSm} px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs`}>
                  <span className="font-semibold text-[var(--console-text)]/85">
                    Optional Active Order Link (for Fixed PKR Discount deduction):
                  </span>
                  <select
                    value={redeemOrderId}
                    onChange={(e) => setRedeemOrderId(e.target.value)}
                    className={`h-8 px-3 font-mono ${CONSOLE_UI.input}`}
                  >
                    <option value="">Standalone Redemption (No order linked)</option>
                    {data.orders
                      .filter((o) => !['delivered', 'completed', 'rejected'].includes(o.status))
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.orderNumber} — {o.customer.fullName}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="grid lg:grid-cols-2 gap-5">
                <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                  <div className="px-4 py-3 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                    Earned Customer Rewards ({loyaltyRewards.length})
                  </div>
                  {loyaltyLoading ? (
                    <p className="p-5 text-xs text-[var(--console-muted)]">Searching...</p>
                  ) : loyaltyRewards.length === 0 ? (
                    <p className="p-5 text-xs text-[var(--console-muted)]">No rewards found for this filter.</p>
                  ) : (
                    <div className="divide-y divide-[var(--console-divider)] text-xs">
                      {loyaltyRewards.map((rw) => (
                        <div key={rw.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="font-bold text-[var(--console-text)]">
                              {rw.customerName} · <span className="font-mono text-[var(--console-muted)]">{rw.mobile}</span>
                            </div>
                            <div className="text-[var(--console-muted)] mt-0.5">
                              {rw.campaignTitle} —{' '}
                              {rw.rewardType === 'free_item'
                                ? `Free ${rw.rewardItemName}`
                                : `${formatPKR(rw.rewardValue)} discount`}
                            </div>
                            {rw.redeemedOrderNumber && (
                              <div className="text-[var(--console-muted)] font-mono text-[11px]">
                                Redeemed on {rw.redeemedOrderNumber}
                              </div>
                            )}
                          </div>
                          {rw.status === 'available' && canRedeemRewards ? (
                            <button
                              type="button"
                              disabled={redeemBusyId === rw.id}
                              onClick={() => handleRedeemLoyaltyReward(rw.id)}
                              className="px-3.5 py-1.5 rounded-[12px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white font-semibold disabled:opacity-50"
                            >
                              {redeemBusyId === rw.id ? 'Redeeming...' : 'Redeem Reward'}
                            </button>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-[8px] font-semibold uppercase text-[10px] border ${
                                rw.status === 'available'
                                  ? CONSOLE_UI.badgeSuccess
                                  : CONSOLE_UI.badgeNeutral
                              }`}
                            >
                              {rw.status}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                  <div className="px-4 py-3 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                    Customer Campaign Progress ({loyaltyProgress.length})
                  </div>
                  {loyaltyProgress.length === 0 ? (
                    <p className="p-5 text-xs text-[var(--console-muted)]">No active customer loyalty progress yet.</p>
                  ) : (
                    <div className="divide-y divide-[var(--console-divider)] text-xs">
                      {loyaltyProgress.map((pg) => {
                        const camp = loyaltyCampaigns.find((c) => c.id === pg.campaignId);
                        return (
                          <div key={pg.id} className="p-4 flex items-center justify-between gap-3">
                            <div>
                              <div className="font-semibold text-[var(--console-text)]">
                                {pg.customerName} · <span className="font-mono text-[var(--console-muted)]">{pg.mobile}</span>
                              </div>
                              <div className="text-[var(--console-muted)]">{camp?.title || 'Campaign'}</div>
                            </div>
                            <span className="font-mono font-bold text-[var(--console-accent)]">
                              {pg.qualifyingCount} / {camp?.requiredOrderCount ?? '?'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 3: BRANCH MENU & DEALS */}
          {tab === 'menu' && !isStaff && (
            <motion.div
              key="mgr-menu"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] rounded-[14px]">
                  <button
                    type="button"
                    onClick={() => setMenuSubTab('items')}
                    className={`px-3.5 py-2 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      menuSubTab === 'items'
                        ? 'bg-[var(--console-accent)] text-white shadow-sm'
                        : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                    }`}
                  >
                    <UtensilsCrossed className="w-3.5 h-3.5" />
                    Branch Menu ({data.menuItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuSubTab('deals')}
                    className={`px-3.5 py-2 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      menuSubTab === 'deals'
                        ? 'bg-[var(--console-accent)] text-white shadow-sm'
                        : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Deals — Master &amp; POS ({(data.deals || []).length})
                  </button>
                </div>
              </div>

              {menuSubTab === 'deals' ? (
                <DealsManagerSection
                  branchId={data.branch.id}
                  branchName={data.branch.name}
                  posEnabled={Boolean(data.posEnabled)}
                  deals={data.deals || []}
                  categories={data.categories}
                  menuItems={data.menuItems}
                  posCategories={data.posCategories || []}
                  posMenuItems={data.posMenuItems || []}
                  onChanged={loadWorkspace}
                  onFlash={flash}
                />
              ) : (
                <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                  <div className="px-4 sm:px-5 py-4 border-b border-[var(--console-glass-border)]">
                    <h2 className="text-sm font-bold text-[var(--console-text)]">
                      {data.branch.name} Branch Menu Availability, Photos &amp; Pricing
                    </h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Upload item photos (JPG, JPEG, PNG, WEBP up to 3 MB), update branch pricing, or
                      switch availability.
                    </p>
                  </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-muted)]">
                      <th className="py-3 px-4 font-semibold">Item</th>
                      <th className="py-3 px-4 font-semibold">Photo</th>
                      <th className="py-3 px-4 font-semibold">Branch Price (PKR)</th>
                      <th className="py-3 px-4 font-semibold">Availability</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--console-divider)]">
                    {data.menuItems.map((item) => {
                      const ov = data.overrides.find((o) => o.itemId === item.id);
                      const avail: AvailabilityMode = ov?.availability || 'available';
                      return (
                        <tr key={item.id}>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-[var(--console-text)]">{item.name}</div>
                            <div className="text-[var(--console-muted)]">
                              Master: {formatPKR(item.basePrice)}
                              {item.variations.length > 0
                                ? ` · ${item.variations.length} variations`
                                : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <MenuImageControl
                              compact
                              imageUrl={item.imageUrl}
                              label={item.name}
                              busy={imageBusyId === item.id}
                              onUploadFile={(p) => handleUploadItemImage(item.id, p)}
                              onRemove={() => handleRemoveItemImage(item.id)}
                            />
                          </td>
                          <td className="py-3 px-4">
                            {item.variations.length === 0 ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  value={priceDrafts[item.id] ?? String(item.basePrice)}
                                  onChange={(e) =>
                                    setPriceDrafts((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.value,
                                    }))
                                  }
                                  className={`w-24 h-8 px-2 font-mono ${CONSOLE_UI.input}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => handleUpdateBranchPrice(item.id)}
                                  className={`px-2.5 h-8 font-semibold ${CONSOLE_UI.btnPrimary}`}
                                >
                                  Save
                                </button>
                              </div>
                            ) : (
                              <span className="text-[var(--console-muted)] font-mono">
                                {item.variations.map((v) => `${v.name}: ${v.price}`).join(' / ')}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="inline-flex items-center gap-1 p-1 bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] rounded-[12px]">
                              {(
                                [
                                  { id: 'available', label: 'Available' },
                                  { id: 'off_today', label: 'Off for today' },
                                  { id: 'off_indefinite', label: 'Off until switched on' },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => handleUpdateAvailability(item.id, opt.id)}
                                  className={`px-2.5 py-1 rounded-[9px] text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                    avail === opt.id
                                      ? opt.id === 'available'
                                        ? 'bg-[var(--console-success-solid)] text-white'
                                        : 'bg-[var(--console-danger-solid)] text-white'
                                      : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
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
                  const ov = data.overrides.find((o) => o.itemId === item.id);
                  const avail: AvailabilityMode = ov?.availability || 'available';
                  return (
                    <div key={item.id} className="p-4 space-y-3 text-xs">
                      <div>
                        <div className="font-bold text-sm text-[var(--console-text)]">{item.name}</div>
                        <div className="text-[var(--console-muted)] mt-0.5">
                          Master: {formatPKR(item.basePrice)}
                        </div>
                      </div>

                      <MenuImageControl
                        compact
                        imageUrl={item.imageUrl}
                        label={item.name}
                        busy={imageBusyId === item.id}
                        onUploadFile={(p) => handleUploadItemImage(item.id, p)}
                        onRemove={() => handleRemoveItemImage(item.id)}
                      />

                      {item.variations.length === 0 && (
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            value={priceDrafts[item.id] ?? String(item.basePrice)}
                            onChange={(e) =>
                              setPriceDrafts((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            className={`flex-1 h-9 px-2.5 font-mono ${CONSOLE_UI.input}`}
                          />
                          <button
                            type="button"
                            onClick={() => handleUpdateBranchPrice(item.id)}
                            className={`px-3.5 h-9 font-semibold ${CONSOLE_UI.btnPrimary}`}
                          >
                            Save Price
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'available', label: 'Available' },
                            { id: 'off_today', label: 'Off for today' },
                            { id: 'off_indefinite', label: 'Off until switched on' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleUpdateAvailability(item.id, opt.id)}
                            className={`px-2.5 py-1.5 rounded-[10px] text-[11px] font-semibold border ${
                              avail === opt.id
                                ? opt.id === 'available'
                                  ? 'bg-[var(--console-success-solid)] border-[var(--console-success-solid)] text-white'
                                  : 'bg-[var(--console-danger-solid)] border-[var(--console-danger-solid)] text-white'
                                : CONSOLE_UI.btnSecondary
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 4B: BRANCH RIDERS */}
          {tab === 'riders' && !isStaff && (
            <motion.div
              key="mgr-riders"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              {issuedRiderCred && (
                <div className={`p-4 rounded-[16px] ${CONSOLE_UI.badgeWarning} text-xs flex flex-wrap items-center justify-between gap-3`}>
                  <div>
                    <strong>Rider account created:</strong>{' '}
                    <span className="font-mono">{issuedRiderCred.username}</span> · Temp password
                    (shown once):{' '}
                    <code className="px-2 py-0.5 bg-[var(--console-surface)] border border-[var(--console-warning-border)] rounded font-mono font-bold text-[var(--console-text)]">
                      {issuedRiderCred.password}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(issuedRiderCred.password)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              )}

              <form
                onSubmit={handleCreateRider}
                className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-3`}
              >
                <div>
                  <h2 className="text-sm font-bold text-[var(--console-text)]">
                    Add Delivery Rider ({data.branch.name})
                  </h2>
                  <p className="text-xs text-[var(--console-muted)] mt-0.5">
                    Riders appear in monthly attendance matrices and delivery dispatch assignments for this branch only.
                  </p>
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={riderName}
                    onChange={(e) => setRiderName(e.target.value)}
                    placeholder="Rider Full Name"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="email"
                    required
                    value={riderEmail}
                    onChange={(e) => setRiderEmail(e.target.value)}
                    placeholder="Rider Email"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    required
                    value={riderUsername}
                    onChange={(e) => setRiderUsername(e.target.value)}
                    placeholder="Username (e.g. rider.gulshan1)"
                    className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                </div>
                <button
                  type="submit"
                  disabled={riderBusy}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {riderBusy ? 'Adding Rider...' : 'Add Branch Rider'}
                </button>
              </form>

              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                  Branch Riders ({(data.riders || []).length})
                </div>
                {(data.riders || []).length === 0 ? (
                  <p className="p-5 text-xs text-[var(--console-muted)]">
                    No delivery riders registered for this branch yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--console-divider)]">
                    {(data.riders || []).map((r) => (
                      <div
                        key={r.id}
                        className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[var(--console-text)]">
                            {r.name}{' '}
                            <span className="text-[11px] font-semibold text-[var(--console-accent)]">
                              · {r.designationName}
                            </span>
                          </div>
                          <div className="text-[var(--console-muted)] font-mono">
                            @{r.username} · ID: {r.userCode || '—'} · {r.email}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[11px] font-semibold ${
                              r.disabled
                                ? 'text-[var(--console-muted)]'
                                : 'text-[var(--console-success-text)]'
                            }`}
                          >
                            {r.disabled ? 'Disabled' : 'Active'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleStaff(r.id, !r.disabled)}
                            className={`px-3 py-1.5 font-semibold ${CONSOLE_UI.btnSecondary}`}
                          >
                            {r.disabled ? 'Enable' : 'Disable'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 5: STAFF */}
          {tab === 'staff' && !isStaff && (
            <motion.div
              key="mgr-staff"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              {issuedStaffCred && (
                <div className={`p-4 rounded-[16px] ${CONSOLE_UI.badgeWarning} text-xs flex flex-wrap items-center justify-between gap-3`}>
                  <div>
                    <strong>Staff account created:</strong>{' '}
                    <span className="font-mono">{issuedStaffCred.username}</span> · Temp password
                    (shown once):{' '}
                    <code className="px-2 py-0.5 bg-[var(--console-surface)] border border-[var(--console-warning-border)] rounded font-mono font-bold text-[var(--console-text)]">
                      {issuedStaffCred.password}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(issuedStaffCred.password)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              )}

              <form
                onSubmit={handleCreateStaff}
                className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-3`}
              >
                <h2 className="text-sm font-bold text-[var(--console-text)]">
                  Add Branch Staff Account ({data.branch.name})
                </h2>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder="Full Name"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="email"
                    required
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    placeholder="Email"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    required
                    value={staffUsername}
                    onChange={(e) => setStaffUsername(e.target.value)}
                    placeholder="Username (e.g. staff.gulshan1)"
                    className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  />
                  <select
                    value={staffDesignationName}
                    onChange={(e) => setStaffDesignationName(e.target.value)}
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  >
                    <option value="Branch Staff">Branch Staff</option>
                    <option value="Cashier">Cashier</option>
                    <option value="Chef">Chef</option>
                    <option value="Waiter">Waiter</option>
                    <option value="Rider">Rider</option>
                    {(data.designations || [])
                      .filter(
                        (d) =>
                          !['branch staff', 'cashier', 'chef', 'waiter', 'rider'].includes(
                            d.name.trim().toLowerCase()
                          )
                      )
                      .map((d) => (
                        <option key={d.id} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="pt-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--console-muted)] mb-2">
                    Granular Staff Permissions
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                    {(
                      [
                        ['canAcceptOrders', 'Accept Orders'],
                        ['canUpdateStatus', 'Update Order Status'],
                        ['canPrintSlips', 'Direct Print Slips'],
                        ['canAccessKds', 'Access Kitchen (KDS)'],
                        ['canViewLoyalty', 'View Loyalty'],
                        ['canRedeemRewards', 'Redeem Rewards'],
                        ['canSubmitCashDeposit', 'Submit Cash Deposit'],
                        ['canOpenBranchShift', 'Open Daily Shift'],
                        ['canUsePos', 'POS Billing Terminal'],
                        ['canRefundPos', 'Refund POS Orders'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="inline-flex items-center gap-1.5 text-[var(--console-text)]/85">
                        <input
                          type="checkbox"
                          checked={Boolean(staffPermsDraft[key])}
                          onChange={(e) =>
                            setStaffPermsDraft((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <button
                  type="submit"
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                >
                  Create Staff Account
                </button>
              </form>

              <div className={`${CONSOLE_UI.cardLg} overflow-hidden`}>
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--console-glass-border)] text-sm font-bold text-[var(--console-text)]">
                  Branch Staff ({data.staff.length})
                </div>
                {data.staff.length === 0 ? (
                  <p className="p-5 text-xs text-[var(--console-muted)]">No branch staff accounts added yet.</p>
                ) : (
                  <div className="divide-y divide-[var(--console-divider)]">
                    {data.staff.map((st) => (
                      <div
                        key={st.id}
                        className="px-4 sm:px-5 py-3.5 space-y-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--console-text)]">
                              {st.name}{' '}
                              {st.designationName && (
                                <span className="text-[11px] font-semibold text-[var(--console-accent)]">
                                  · {st.designationName}
                                </span>
                              )}
                            </div>
                            <div className="text-[var(--console-muted)] font-mono truncate">
                              {st.username} · ID: {st.userCode || '—'} · {st.email}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleStaff(st.id, !st.disabled)}
                              className={`px-3 py-1.5 rounded-[12px] border text-xs font-semibold ${
                                st.disabled
                                  ? CONSOLE_UI.btnSecondary
                                  : CONSOLE_UI.badgeWarning
                              }`}
                            >
                              {st.disabled ? 'Enable' : 'Disable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteStaff(st)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnDangerSoft}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-[var(--console-muted)]">
                          {(
                            [
                              ['canAcceptOrders', 'Accept'],
                              ['canUpdateStatus', 'Status'],
                              ['canPrintSlips', 'Print'],
                              ['canAccessKds', 'KDS'],
                              ['canViewLoyalty', 'Loyalty View'],
                              ['canRedeemRewards', 'Redeem'],
                              ['canSubmitCashDeposit', 'Cash Deposit'],
                              ['canOpenBranchShift', 'Open Shift'],
                              ['canUsePos', 'POS Terminal'],
                              ['canRefundPos', 'Refund POS'],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key} className="inline-flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={Boolean(st.staffPermissions?.[key])}
                                onChange={(e) =>
                                  handleUpdateStaffPermission(st, key, e.target.checked)
                                }
                              />
                              <span>{label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 6: DINE-IN TABLES & FLOORS */}
          {tab === 'tables' && (branchDineInEnabled || reservationsEnabled) && (
            <motion.div
              key="mgr-tables"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              {/* Floors Management */}
              <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-[var(--console-text)]">
                      Branch Floors &amp; Seating Zones
                    </h2>
                    <p className="text-xs text-[var(--console-muted)] mt-0.5">
                      Organize tables by floor (e.g. Ground Floor, First Floor, Rooftop) and generate table-specific QR ordering links.
                    </p>
                  </div>
                </div>

                {!isStaff && (
                  <form onSubmit={handleCreateFloor} className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      required
                      value={newFloorName}
                      onChange={(e) => setNewFloorName(e.target.value)}
                      placeholder="New Floor Name (e.g. Ground Floor)"
                      className={`h-9 px-3 text-xs w-64 ${CONSOLE_UI.input}`}
                    />
                    <button
                      type="submit"
                      className={`px-4 h-9 text-xs font-semibold inline-flex items-center gap-1 ${CONSOLE_UI.btnPrimary}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Floor</span>
                    </button>
                  </form>
                )}

                {(data.floors || []).length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {data.floors!.map((fl) => (
                      <div
                        key={fl.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-xs font-semibold text-[var(--console-text)]"
                      >
                        <span>{fl.name}</span>
                        {!isStaff && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteFloor(fl.id)}
                            className="text-[var(--console-muted)] hover:text-[var(--console-danger-text)]"
                            title={`Delete ${fl.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add Table Form */}
              {!isStaff && (
                <form
                  onSubmit={handleCreateTable}
                  className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 flex flex-wrap items-end gap-3`}
                >
                  <div>
                    <label className="block text-xs font-semibold text-[var(--console-text)]/85 mb-1">
                      Table Number / Label
                    </label>
                    <input
                      type="text"
                      required
                      value={newTableNumber}
                      onChange={(e) => setNewTableNumber(e.target.value)}
                      placeholder="e.g. Table 1"
                      className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--console-text)]/85 mb-1">
                      Guest Capacity
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={newTableSeats}
                      onChange={(e) => setNewTableSeats(e.target.value)}
                      className={`w-24 h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                    />
                  </div>
                  {(data.floors || []).length > 0 && (
                    <div>
                      <label className="block text-xs font-semibold text-[var(--console-text)]/85 mb-1">
                        Floor
                      </label>
                      <select
                        value={newTableFloorId}
                        onChange={(e) => setNewTableFloorId(e.target.value)}
                        className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                      >
                        <option value="">Main / Unassigned</option>
                        {data.floors!.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button
                    type="submit"
                    className={`px-4 h-9 text-xs font-semibold ${CONSOLE_UI.btnPrimary}`}
                  >
                    Add Table &amp; Generate QR
                  </button>
                </form>
              )}

              {/* Shift PIN Rule Info Banner */}
              <div className={`${CONSOLE_UI.subSurface} px-4 py-3 text-xs text-[var(--console-text)] flex flex-wrap items-center justify-between gap-2`}>
                <span>
                  Each table receives an auto-generated unique <strong>3-digit PIN</strong> when you open the branch shift and automatically resets/invalidates when the shift closes at night.
                </span>
                <span className={`px-2.5 py-1 rounded-[8px] font-semibold ${shiftState === 'open' ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeWarning}`}>
                  Shift: {shiftState === 'open' ? 'OPEN (PINs Active)' : shiftState === 'closed' ? 'CLOSED (PINs Invalidated)' : 'NOT OPENED YET'}
                </span>
              </div>

              {(data.tables || []).length === 0 ? (
                <div className={`${CONSOLE_UI.cardLg} p-8 text-center text-xs text-[var(--console-muted)]`}>
                  No tables configured for {data.branch.name} yet. Add your first table above.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {(data.tables || []).map((tbl) => {
                    const pinValid = Boolean(tbl.pinActive && /^\d{3}$/.test(tbl.dailyCode || ''));
                    const deepUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/store/${encodeURIComponent(data.restaurant.slug)}?branch=${encodeURIComponent(data.branch.id)}&table=${encodeURIComponent(tbl.tableNumber)}&orderType=dine_in`;
                    const qrSrc = tableQrUrls[tbl.id];
                    return (
                      <div
                        key={tbl.id}
                        className={`${CONSOLE_UI.cardLg} p-5 flex flex-col justify-between gap-4`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-lg font-mono font-bold text-[var(--console-text)]">
                                {tbl.tableNumber}
                              </span>
                              <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${CONSOLE_UI.badgeNeutral}`}>
                                {tbl.seats} Seats
                              </span>
                            </div>
                            {tbl.floorName && (
                              <div className="text-xs text-[var(--console-muted)] font-medium mt-0.5">
                                {tbl.floorName}
                              </div>
                            )}
                          </div>
                          {!isStaff && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteTable(tbl.id, tbl.tableNumber)}
                              className={`p-1.5 rounded-[10px] ${CONSOLE_UI.btnDangerSoft}`}
                              title={`Remove ${tbl.tableNumber}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-3.5 p-3 rounded-[14px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]">
                          <div className="w-20 h-20 rounded-[10px] bg-white border border-[var(--console-glass-border)] flex items-center justify-center shrink-0 overflow-hidden">
                            {qrSrc ? (
                              <img
                                src={qrSrc}
                                alt={`QR Code for ${tbl.tableNumber}`}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <QrCode className="w-8 h-8 text-[var(--console-accent)]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="text-[11px] font-semibold text-[var(--console-muted)] uppercase tracking-wide">
                              3-Digit Table PIN
                            </div>
                            {pinValid ? (
                              <div className="flex items-center gap-2">
                                <span className="px-2.5 py-1 rounded-[10px] font-mono text-base font-black tracking-widest bg-emerald-600 text-white">
                                  {tbl.dailyCode}
                                </span>
                                <span className="text-[11px] font-semibold text-emerald-700">
                                  Active
                                </span>
                              </div>
                            ) : (
                              <div className="text-[11px] font-semibold text-[var(--console-warning-text)]">
                                Invalidated / Open shift to generate
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="text-[11px] font-mono text-[var(--console-muted)] truncate" title={deepUrl}>
                            /store/{data.restaurant.slug}?branch={data.branch.code}&amp;table={tbl.tableNumber}&amp;orderType=dine_in
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(deepUrl);
                                flash(`Copied QR ordering link for ${tbl.tableNumber}.`);
                              }}
                              className={`flex-1 py-1.5 px-2.5 text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${CONSOLE_UI.btnSecondary}`}
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Link</span>
                            </button>
                            {qrSrc && (
                              <a
                                href={qrSrc}
                                download={`${data.restaurant.slug}-${data.branch.code}-${tbl.tableNumber}-qr.png`}
                                className={`flex-1 py-1.5 px-2.5 text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${CONSOLE_UI.btnPrimary}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download QR</span>
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
        </main>
      </div>

      {/* Fullscreen High-Contrast Kitchen Display LCD Mode (Strictly ZERO Prices) */}
      <AnimatePresence>
        {kdsFullscreen && canAccessKds && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[var(--console-bg)] text-[var(--console-text)] overflow-y-auto p-4 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-[18px] border border-[var(--console-glass-border)] bg-[var(--console-surface)] sticky top-0 z-10 shadow-[0_2px_10px_rgba(24,24,27,0.05)]">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2 text-[var(--console-text)]">
                  <Flame className="w-5 h-5 text-[var(--console-accent)]" />
                  {data.branch.name} — KITCHEN MONITOR ({(data.kdsOrders || []).length} Active)
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSoundMuted((m) => !m)}
                  className={`px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  {soundMuted ? 'Sound Muted' : 'Sound Active'}
                </button>
                <button
                  type="button"
                  onClick={() => setKdsFullscreen(false)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold ${CONSOLE_UI.btnSecondary}`}
                >
                  <Minimize2 className="w-4 h-4" />
                  Exit Fullscreen
                </button>
              </div>
            </div>

            {(data.kdsOrders || []).length === 0 ? (
              <div className={`${CONSOLE_UI.cardLg} py-20 text-center text-[var(--console-muted)] text-base`}>
                Kitchen Queue Clear — Waiting for accepted orders...
              </div>
            ) : (
              <div className="space-y-4">
                {data.kdsOrders.map((kOrder) => {
                  const elapsed = formatElapsedTimer(kOrder.acceptedAt || kOrder.createdAt, nowMs);
                  return (
                    <div
                      key={kOrder.id}
                      className={`w-full ${CONSOLE_UI.cardLg} border-2 p-5 space-y-3`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--console-glass-border)]">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="text-2xl font-mono font-black text-[var(--console-text)]">
                            {kOrder.orderNumber}
                          </span>
                          <span className={`px-3 py-1 rounded-[10px] text-xs font-bold uppercase ${CONSOLE_UI.badgeNeutral}`}>
                            {kOrder.orderType.replace('_', ' ')}
                            {kOrder.tableNumber ? ` · Table ${kOrder.tableNumber}` : ''}
                          </span>
                          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] font-mono font-bold text-sm tabular-nums ${CONSOLE_UI.badgeAccent}`}>
                            <Clock className="w-4 h-4" />
                            {elapsed}
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={shiftOpsBlocked || kdsReadyBusyId === kOrder.id}
                          onClick={() => handleMarkKdsReady(kOrder)}
                          className="inline-flex items-center gap-2 px-6 py-3 rounded-[12px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white text-sm font-bold disabled:opacity-45"
                        >
                          <CheckCircle2 className="w-5 h-5" />
                          {kdsReadyBusyId === kOrder.id ? 'Marking Ready...' : 'MARK READY'}
                        </button>
                      </div>

                      <div className="divide-y divide-[var(--console-divider)]">
                        {kOrder.items.map((item, idx) => (
                          <div key={idx} className="py-2.5 flex flex-wrap items-baseline gap-3 text-base">
                            <span className="font-mono font-black text-lg text-[var(--console-accent)] min-w-[3rem]">
                              {item.quantity}×
                            </span>
                            <span className="font-bold text-[var(--console-text)]">{item.name}</span>
                            {item.variationName && (
                              <span className={`text-xs font-semibold px-2 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeNeutral}`}>
                                {item.variationName}
                              </span>
                            )}
                            {item.addons.length > 0 && (
                              <span className="text-sm text-[var(--console-muted)]">
                                + {item.addons.map((a) => a.name).join(', ')}
                              </span>
                            )}
                            {item.notes && (
                              <span className={`text-xs font-semibold px-2 py-0.5 rounded-[8px] ${CONSOLE_UI.badgeWarning}`}>
                                Note: {item.notes}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>

                      {kOrder.customerNotes && (
                        <div className={`p-3 rounded-[12px] text-xs font-semibold ${CONSOLE_UI.badgeWarning}`}>
                          Kitchen Note: {kOrder.customerNotes}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Protected Deposit Slip Preview */}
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
              className={`${CONSOLE_UI.modalCard} p-5 max-w-lg w-full space-y-3`}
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
                alt="Deposit slip"
                className="w-full max-h-[70vh] object-contain rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)]"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Silent Direct Thermal Print Frame (Triggered via 1-Click Direct Print) */}
      <DirectPrintFrame job={directPrintJob} />

      {/* Optional Slip Inspector Modal (Manual Eye Button only) */}
      {printPreview && (
        <ThermalSlipModal
          order={printPreview.order}
          restaurantName={data.restaurant.name}
          branch={data.branch}
          receiptSettings={data.receiptSettings}
          mode={printPreview.mode}
          onClose={() => setPrintPreview(null)}
          onTriggerPrint={() => {
            const target = printPreview;
            setPrintPreview(null);
            dispatchDirectPrint(target.order, target.mode);
          }}
        />
      )}

      {/* Mandatory Rider Assignment Modal before Delivery Dispatch */}
      <AnimatePresence>
        {assignRiderOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={CONSOLE_UI.modalOverlay}
            onClick={() => !assignRiderBusy && setAssignRiderOrder(null)}
          >
            <form
              onSubmit={handleConfirmAssignRider}
              onClick={(e) => e.stopPropagation()}
              className={`${CONSOLE_UI.modalCard} p-5 max-w-md w-full space-y-4`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                  <Bike className="w-4 h-4 text-[var(--console-accent)]" />
                  Assign Delivery Rider ({assignRiderOrder.orderNumber})
                </h3>
                <button
                  type="button"
                  disabled={assignRiderBusy}
                  onClick={() => setAssignRiderOrder(null)}
                  className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-[var(--console-muted)]">
                Select an active branch rider before dispatching this delivery order to{' '}
                <span className="text-[var(--console-text)] font-medium">
                  {assignRiderOrder.customer.deliveryAddress || assignRiderOrder.customer.fullName}
                </span>
                .
              </p>
              <select
                required
                value={selectedRiderId}
                onChange={(e) => setSelectedRiderId(e.target.value)}
                className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
              >
                {(data.riders || [])
                  .filter((r) => !r.disabled)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} (@{r.username})
                    </option>
                  ))}
              </select>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={assignRiderBusy}
                  onClick={() => setAssignRiderOrder(null)}
                  className={`px-3.5 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignRiderBusy || !selectedRiderId}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
                >
                  {assignRiderBusy ? 'Dispatching...' : 'Assign & Dispatch'}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Order Refund Modal (Strictly restricted to Manager or authorized Refund Staff) */}
      <AnimatePresence>
        {refundTargetOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={CONSOLE_UI.modalOverlay}
            onClick={() => !refundBusy && setRefundTargetOrder(null)}
          >
            <form
              onSubmit={handleConfirmRefundOrder}
              onClick={(e) => e.stopPropagation()}
              className={`${CONSOLE_UI.modalCard} p-5 max-w-md w-full space-y-4`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--console-text)] flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-[var(--console-danger-text)]" />
                  Refund Order ({refundTargetOrder.orderNumber})
                </h3>
                <button
                  type="button"
                  disabled={refundBusy}
                  onClick={() => setRefundTargetOrder(null)}
                  className="p-1 text-[var(--console-muted)] hover:text-[var(--console-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-[var(--console-muted)]">
                Refunding <strong className="font-mono text-[var(--console-text)]">{formatPKR(refundTargetOrder.finalTotal)}</strong> will permanently exclude this order from revenue, shift cash expectations, and commissions while preserving the audit record.
              </p>
              <input
                type="text"
                required
                minLength={3}
                value={refundReasonInput}
                onChange={(e) => setRefundReasonInput(e.target.value)}
                placeholder="Reason for refund (e.g. Customer cancelled / wrong item)"
                className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={refundBusy}
                  onClick={() => setRefundTargetOrder(null)}
                  className={`px-3.5 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={refundBusy}
                  className={`px-4 py-2 text-xs font-semibold ${CONSOLE_UI.btnDanger} disabled:opacity-50`}
                >
                  {refundBusy ? 'Processing Refund...' : 'Confirm Refund'}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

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
            flash(err instanceof Error ? err.message : 'Operation failed.', 'error');
          } finally {
            setConfirmLoading(false);
          }
        }}
      />
      <SupportChatWidget mode="tenant" user={user} onFeedback={(msg) => flash(msg)} />
    </div>
  );
};
