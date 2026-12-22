import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUp,
  Award,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  ExternalLink,
  Gift,
  KeyRound,
  Mail,
  MapPin,
  MessageSquare,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
  Tag,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  AddonGroup,
  BranchMenuOverride,
  CheckoutAuthMode,
  CustomerLoyaltyProgress,
  CustomerReward,
  Deal,
  DeliveryLocation,
  DineInTable,
  LoyaltyCampaign,
  MaintenanceInfo,
  MenuCategory,
  MenuItem,
  Order,
  OrderType,
  PaymentChannel,
  PaymentMethod,
  Restaurant,
  RestaurantFloor,
  StorefrontFooterConfig,
} from '../../shared/types.ts';
import {
  apiRequest,
  createRealtimeSocket,
  formatDateTime,
  formatPKR,
  formatPaymentChannelLabel,
} from '../lib/api.ts';
import { CategoryBanner, DishArt } from './FoodArt.tsx';

function safeExternalUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

interface PublicBranch {
  id: string;
  restaurantId: string;
  name: string;
  code: string;
  city: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  orderingEnabled: boolean;
  posEnabled?: boolean;
  dineInEnabled?: boolean;
  webOrderingEnabled?: boolean;
  checkoutAuthMode?: CheckoutAuthMode;
  taxName?: string;
  taxRate: number;
  codTaxRate?: number;
  onlineTaxRate?: number;
  deliveryCharge: number;
  defaultPrepMinutes: number;
  openingHours: { openTime: string; closeTime: string; timezone: string };
  openStatus: {
    isOpen: boolean;
    openTime?: string;
    closeTime?: string;
    nextOpeningText?: string;
    message?: string;
  };
}

interface ActivePromo {
  id: string;
  name: string;
  couponCode?: string;
  type: 'percentage' | 'fixed' | 'free_delivery';
  value: number;
  minOrderAmount: number;
  maxDiscountAmount?: number;
  branchIds: string[];
  orderTypes: OrderType[];
  isAutomatic: boolean;
}

interface StorefrontResponse {
  maintenanceMode: boolean;
  maintenanceInfo?: MaintenanceInfo;
  restaurant: Restaurant & {
    paymentGateway: Restaurant['paymentGateway'] & { hasKeys?: boolean };
  };
  whatsappConnected?: boolean;
  primaryDomain: string;
  todayStr: string;
  branches: PublicBranch[];
  deliveryLocations: DeliveryLocation[];
  categories: MenuCategory[];
  addonGroups: AddonGroup[];
  menuItems: MenuItem[];
  branchMenuOverrides: BranchMenuOverride[];
  activePromos: ActivePromo[];
  deals?: Deal[];
}

interface DineInFeedResponse {
  restaurantId: string;
  orderingEnabled: boolean;
  enabledBranchIds: string[];
  floors: RestaurantFloor[];
  tables: Omit<DineInTable, 'dailyCode'>[];
}

interface LoyaltyPublicResponse {
  enabled: boolean;
  campaigns: LoyaltyCampaign[];
  progress: CustomerLoyaltyProgress[];
  rewards: CustomerReward[];
}

interface CartItem {
  key: string;
  itemId: string;
  name: string;
  artType: MenuItem['artType'];
  variationId?: string;
  variationName?: string;
  addonIds: string[];
  addonNames: string[];
  unitPriceWithAddons: number;
  quantity: number;
  notes?: string;
}

interface ServerQuote {
  preDiscountTotal: number;
  discountName?: string;
  discountCode?: string;
  discountAmount: number;
  deliveryCharge: number;
  taxName?: string;
  taxRate: number;
  taxInclusive: boolean;
  taxAmount: number;
  finalTotal: number;
  couponError?: string;
}

interface CustomerStorefrontProps {
  slug: string;
  initialBranchId?: string;
  initialTableNumber?: string;
  initialOrderType?: 'delivery' | 'pickup' | 'dine_in';
  onOpenConsole: () => void;
  onOrderCreated: (receiptToken: string) => void;
}

const ItemVisual: React.FC<{
  item: MenuItem;
  primaryColor: string;
  naturalFit?: boolean;
}> = ({ item, primaryColor, naturalFit = false }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [item.imageUrl]);

  if (item.imageUrl && !imgFailed) {
    return (
      <img
        src={item.imageUrl}
        alt={item.name}
        onError={() => setImgFailed(true)}
        className={
          naturalFit
            ? 'w-full h-auto max-h-80 object-contain block mx-auto'
            : 'w-full h-full object-contain'
        }
        loading="lazy"
      />
    );
  }
  return <DishArt artType={item.artType} primaryColor={primaryColor} />;
};

export const CustomerStorefront: React.FC<CustomerStorefrontProps> = ({
  slug,
  initialBranchId,
  initialTableNumber,
  initialOrderType,
  onOpenConsole,
  onOrderCreated,
}) => {
  const [store, setStore] = useState<StorefrontResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Entry popup & Dine-in QR state
  const [showLocationModal, setShowLocationModal] = useState(true);
  const [orderType, setOrderType] = useState<'delivery' | 'pickup' | 'dine_in'>(
    initialOrderType || (initialTableNumber ? 'dine_in' : 'delivery')
  );
  const [selectedCity, setSelectedCity] = useState<string>('');
  const [selectedLocationId, setSelectedLocationId] = useState<string>('');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [dineInFloors, setDineInFloors] = useState<RestaurantFloor[]>([]);
  const [dineInTables, setDineInTables] = useState<Omit<DineInTable, 'dailyCode'>[]>([]);
  const [selectedTableNumber, setSelectedTableNumber] = useState<string>(initialTableNumber || '');
  const [tablePinInput, setTablePinInput] = useState<string>('');
  const [heroSlideIndex, setHeroSlideIndex] = useState(0);

  // Menu & search
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState<string>('');
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [addedToast, setAddedToast] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Customization modal
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [chosenVariationId, setChosenVariationId] = useState<string>('');
  const [chosenAddonIds, setChosenAddonIds] = useState<string[]>([]);
  const [itemNotes, setItemNotes] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  // Cart & Server Quote
  const [cart, setCart] = useState<CartItem[]>([]);
  const [showCartDrawer, setShowCartDrawer] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState('');
  const [quote, setQuote] = useState<ServerQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  // Guest Checkout state
  const [viewMode, setViewMode] = useState<'menu' | 'checkout'>('menu');
  const [title, setTitle] = useState('Mr.');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [altMobile, setAltMobile] = useState('');
  const [email, setEmail] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash_on_delivery');
  const [paymentChannel, setPaymentChannel] = useState<Exclude<PaymentChannel, 'cash'>>('card');
  const [changeRequest, setChangeRequest] = useState('');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // WhatsApp OTP Checkout Auth state (for branches with checkoutAuthMode === 'whatsapp_otp')
  const [otpSessionId, setOtpSessionId] = useState('');
  const [otpMaskedMobile, setOtpMaskedMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpVerificationToken, setOtpVerificationToken] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpStatusMsg, setOtpStatusMsg] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);

  // Customer Loyalty Drawer state
  const [showLoyaltyModal, setShowLoyaltyModal] = useState(false);
  const [loyaltyMobileInput, setLoyaltyMobileInput] = useState('');
  const [loyaltyActiveMobile, setLoyaltyActiveMobile] = useState('');
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltyError, setLoyaltyError] = useState<string | null>(null);
  const [loyaltyData, setLoyaltyData] = useState<LoyaltyPublicResponse | null>(null);

  // Sandbox Gateway Hosted Sheet
  const [pendingGatewayOrder, setPendingGatewayOrder] = useState<{
    order: Order;
    provider: string;
    mode: string;
    merchantId: string;
  } | null>(null);
  const [gatewayProcessing, setGatewayProcessing] = useState(false);

  const loadStore = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiRequest<StorefrontResponse>(
        `/api/public/store/${encodeURIComponent(slug)}`
      );
      setStore(res);
      setCart([]);
      setViewMode('menu');
      setHeroSlideIndex(0);

      const targetBranch =
        (initialBranchId ? res.branches.find((b) => b.id === initialBranchId) : undefined) ||
        res.branches[0];

      const cities = Array.from(new Set(res.branches.map((b) => b.city)));
      const firstCity = targetBranch?.city || cities[0] || '';
      setSelectedCity(firstCity);

      const matchingLoc = targetBranch
        ? res.deliveryLocations.find((l) => l.branchId === targetBranch.id)
        : res.deliveryLocations.find((l) => l.city === firstCity);
      if (matchingLoc) {
        setSelectedLocationId(matchingLoc.id);
      }
      if (targetBranch) {
        setSelectedBranchId(targetBranch.id);
      }

      const branchAllowsDineIn = targetBranch ? targetBranch.dineInEnabled !== false : false;
      const wantsDineIn =
        (initialOrderType === 'dine_in' || Boolean(initialTableNumber)) && branchAllowsDineIn;

      if (wantsDineIn) {
        setOrderType('dine_in');
        setSelectedTableNumber(initialTableNumber || '');
        setShowLocationModal(false);
      } else if (initialOrderType && (initialOrderType !== 'dine_in' || branchAllowsDineIn)) {
        setOrderType(initialOrderType);
        setShowLocationModal(!initialBranchId);
      } else if (targetBranch && targetBranch.webOrderingEnabled === false && branchAllowsDineIn) {
        setOrderType('dine_in');
        setShowLocationModal(false);
      } else {
        setOrderType('delivery');
        setShowLocationModal(true);
      }

      if (res.categories[0]) {
        setActiveCategoryId(res.categories[0].id);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load storefront.');
    } finally {
      setLoading(false);
    }
  }, [slug, initialBranchId, initialTableNumber, initialOrderType]);

  useEffect(() => {
    loadStore();
  }, [loadStore]);

  const refreshStoreSilent = useCallback(async () => {
    try {
      const res = await apiRequest<StorefrontResponse>(
        `/api/public/store/${encodeURIComponent(slug)}`
      );
      setStore(res);
    } catch {
      // ignore transient silent poll failures
    }
  }, [slug]);

  useEffect(() => {
    const timer = setInterval(() => {
      refreshStoreSilent();
    }, 25000);
    return () => clearInterval(timer);
  }, [refreshStoreSilent]);

  // Listen to live status updates (suspension / online ordering toggle / branch hours) for THIS tenant only
  useEffect(() => {
    const restId = store?.restaurant?.id;
    if (!restId) return;
    const socket = createRealtimeSocket();
    socket.on('connect', () => {
      socket.emit('join:restaurant', restId);
    });
    socket.on(
      'restaurant:updated',
      (payload: { id: string; orderingEnabled: boolean; suspended: boolean; dineInEnabled: boolean }) => {
        if (payload.id !== restId) return;
        refreshStoreSilent();
        if (payload.suspended || !payload.orderingEnabled) {
          setShowCartDrawer(false);
          setViewMode('menu');
        }
      }
    );
    socket.on('branch:updated', () => {
      refreshStoreSilent();
    });
    socket.on('platform:maintenance', () => {
      refreshStoreSilent();
      setShowCartDrawer(false);
      setViewMode('menu');
    });
    return () => {
      socket.disconnect();
    };
  }, [store?.restaurant?.id, refreshStoreSilent]);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 420);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const currentBranch = useMemo(() => {
    if (!store) return null;
    if (orderType === 'delivery') {
      const loc = store.deliveryLocations.find((l) => l.id === selectedLocationId);
      if (loc) return store.branches.find((b) => b.id === loc.branchId) || null;
    }
    return store.branches.find((b) => b.id === selectedBranchId) || store.branches[0] || null;
  }, [store, orderType, selectedLocationId, selectedBranchId]);

  const currentLocationObj = useMemo(
    () => store?.deliveryLocations.find((l) => l.id === selectedLocationId) || null,
    [store, selectedLocationId]
  );

  // Auto-fetch branch tables for Dine-In when enabled on the selected branch
  useEffect(() => {
    if (!store || !currentBranch || currentBranch.dineInEnabled === false) {
      setDineInTables([]);
      setDineInFloors([]);
      return;
    }
    let cancelled = false;
    apiRequest<DineInFeedResponse>(
      `/api/public/store/${encodeURIComponent(slug)}/dinein?branchId=${encodeURIComponent(currentBranch.id)}`
    )
      .then((res) => {
        if (cancelled) return;
        setDineInTables(res.tables || []);
        setDineInFloors(res.floors || []);
        setSelectedTableNumber((prev) => {
          if (prev && res.tables.some((t) => t.tableNumber === prev)) return prev;
          if (initialTableNumber && res.tables.some((t) => t.tableNumber === initialTableNumber)) {
            return initialTableNumber;
          }
          return res.tables[0]?.tableNumber || '';
        });
      })
      .catch(() => {
        if (!cancelled) {
          setDineInTables([]);
          setDineInFloors([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [store, slug, currentBranch, initialTableNumber]);

  // Auto-advance Hero Promo Slider
  const activeHeroSlidesCount = useMemo(
    () => (store?.restaurant.promoSlides || []).filter((s) => Boolean(s.imageUrl)).length,
    [store?.restaurant.promoSlides]
  );
  useEffect(() => {
    if (activeHeroSlidesCount <= 1) return;
    const t = setInterval(() => {
      setHeroSlideIndex((idx) => (idx + 1) % activeHeroSlidesCount);
    }, 5500);
    return () => clearInterval(t);
  }, [activeHeroSlidesCount]);

  // OTP cooldown timer & automatic reset when mobile/branch changes
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  useEffect(() => {
    setOtpSessionId('');
    setOtpMaskedMobile('');
    setOtpCode('');
    setOtpVerificationToken('');
    setOtpStatusMsg(null);
    setOtpError(null);
  }, [mobile, currentBranch?.id]);

  // Customer Loyalty fetch & live updates
  const fetchLoyaltyData = useCallback(
    async (targetMobile?: string) => {
      setLoyaltyLoading(true);
      setLoyaltyError(null);
      try {
        const cleanMob = (targetMobile ?? loyaltyActiveMobile).trim();
        const qs = cleanMob ? `?mobile=${encodeURIComponent(cleanMob)}` : '';
        const res = await apiRequest<LoyaltyPublicResponse>(
          `/api/public/store/${encodeURIComponent(slug)}/loyalty${qs}`
        );
        setLoyaltyData(res);
      } catch (err) {
        setLoyaltyError(err instanceof Error ? err.message : 'Unable to load loyalty rewards.');
      } finally {
        setLoyaltyLoading(false);
      }
    },
    [slug, loyaltyActiveMobile]
  );

  useEffect(() => {
    if (!showLoyaltyModal) return;
    fetchLoyaltyData(loyaltyActiveMobile);
  }, [showLoyaltyModal, loyaltyActiveMobile, fetchLoyaltyData]);

  useEffect(() => {
    if (!showLoyaltyModal || loyaltyActiveMobile.trim().length < 7) return;
    const socket = createRealtimeSocket();
    socket.on('connect', () => {
      socket.emit('join:loyalty', loyaltyActiveMobile.trim());
    });
    socket.on('loyalty:updated', () => {
      fetchLoyaltyData(loyaltyActiveMobile);
    });
    return () => {
      socket.disconnect();
    };
  }, [showLoyaltyModal, loyaltyActiveMobile, fetchLoyaltyData]);

  const branchClosed = Boolean(currentBranch && !currentBranch.openStatus.isOpen);
  const branchPaused = Boolean(currentBranch && !currentBranch.orderingEnabled);
  const branchDineInEnabled = Boolean(currentBranch ? currentBranch.dineInEnabled !== false : store?.restaurant.dineInEnabled);
  const branchWebOrderingEnabled = Boolean(currentBranch ? currentBranch.webOrderingEnabled !== false : true);
  const maintenanceActive = Boolean(store?.maintenanceMode || store?.maintenanceInfo?.active);
  const maintenanceResumeLabel = store?.maintenanceInfo?.resumeAt
    ? formatDateTime(store.maintenanceInfo.resumeAt)
    : '';

  // Ordering eligibility check (separate from public website/menu accessibility!)
  const orderingUnavailableReason = useMemo(() => {
    if (!store) return null;
    if (maintenanceActive) {
      const msg =
        store.maintenanceInfo?.message ||
        'Online ordering is temporarily paused for scheduled maintenance. You can still browse our full menu.';
      return maintenanceResumeLabel ? `${msg} Service resumes: ${maintenanceResumeLabel}.` : msg;
    }
    if (store.restaurant.suspended) {
      return 'Account Suspended – Ordering Disabled. Online ordering is currently unavailable for this restaurant.';
    }
    if (!store.restaurant.orderingEnabled) {
      return 'Online ordering is currently unavailable. Feel free to browse our full menu and prices below.';
    }
    if (orderType === 'dine_in' && !branchDineInEnabled) {
      return `Dine-in QR ordering is disabled at ${currentBranch?.name || 'this'} branch.`;
    }
    if (orderType !== 'dine_in' && !branchWebOrderingEnabled) {
      return `Delivery and pickup web ordering is currently disabled at ${currentBranch?.name || 'this'} branch.`;
    }
    if (branchPaused) {
      return `${currentBranch?.name || 'This branch'} has temporarily paused online ordering. You can still browse our full menu.`;
    }
    if (branchClosed) {
      return "Restaurant is currently closed. Ordering will be available during the branch's operating hours.";
    }
    return null;
  }, [
    store,
    maintenanceActive,
    maintenanceResumeLabel,
    orderType,
    branchDineInEnabled,
    branchWebOrderingEnabled,
    branchPaused,
    branchClosed,
    currentBranch?.name,
  ]);

  const orderingBlocked = Boolean(orderingUnavailableReason);

  // Sync valid payment method when orderType or store changes
  useEffect(() => {
    if (!store) return;
    const allowCash = store.restaurant.paymentGateway.allowCash;
    const hasGateway =
      store.restaurant.paymentGateway.provider !== 'none' &&
      Boolean(store.restaurant.paymentGateway.hasKeys);

    if (orderType === 'delivery') {
      if (paymentMethod === 'pay_at_pickup') {
        setPaymentMethod(allowCash ? 'cash_on_delivery' : 'online_payment');
      } else if (!allowCash && hasGateway) {
        setPaymentMethod('online_payment');
      }
    } else {
      if (paymentMethod === 'cash_on_delivery') {
        setPaymentMethod(allowCash ? 'pay_at_pickup' : 'online_payment');
      } else if (!allowCash && hasGateway) {
        setPaymentMethod('online_payment');
      }
    }
  }, [orderType, store, paymentMethod]);

  // Fetch authoritative server quote whenever cart / branch / area / paymentMethod / coupon changes (skipped if ordering disabled)
  useEffect(() => {
    if (!store || !currentBranch || cart.length === 0 || orderingBlocked) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    apiRequest<ServerQuote>(`/api/public/store/${encodeURIComponent(slug)}/quote`, {
      method: 'POST',
      body: {
        branchId: currentBranch.id,
        orderType,
        deliveryLocationId: orderType === 'delivery' ? selectedLocationId || undefined : undefined,
        paymentMethod,
        couponCode: appliedCoupon || undefined,
        customerMobile: mobile || undefined,
        items: cart.map((c) => ({
          itemId: c.itemId,
          variationId: c.variationId,
          addonIds: c.addonIds,
          quantity: c.quantity,
          notes: c.notes,
        })),
      },
    })
      .then((res) => {
        if (!cancelled) setQuote(res);
      })
      .catch(() => {
        if (!cancelled) setQuote(null);
      })
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    store,
    slug,
    currentBranch,
    orderType,
    selectedLocationId,
    paymentMethod,
    cart,
    appliedCoupon,
    mobile,
    orderingBlocked,
  ]);

  const getOverride = useCallback(
    (itemId: string) => {
      if (!store || !currentBranch) return undefined;
      return store.branchMenuOverrides.find(
        (o) => o.branchId === currentBranch.id && o.itemId === itemId
      );
    },
    [store, currentBranch]
  );

  const isItemSoldOut = useCallback(
    (item: MenuItem): boolean => {
      const ov = getOverride(item.id);
      if (!ov) return false;
      if (ov.availability === 'off_indefinite') return true;
      if (ov.availability === 'off_today' && store && ov.offUntilDate === store.todayStr) {
        return true;
      }
      return false;
    },
    [getOverride, store]
  );

  const getDisplayPrice = useCallback(
    (item: MenuItem): { price: number; isFrom: boolean } => {
      const ov = getOverride(item.id);
      if (item.variations.length > 0) {
        const prices = item.variations
          .filter((v) => !ov?.unavailableVariationIds?.includes(v.id))
          .map((v) => ov?.variationPriceOverrides?.[v.id] ?? v.price);
        const min = prices.length > 0 ? Math.min(...prices) : item.basePrice;
        return { price: min, isFrom: true };
      }
      return { price: ov?.priceOverride ?? item.basePrice, isFrom: false };
    },
    [getOverride]
  );

  const showAddedFeedback = (label: string) => {
    setAddedToast(label);
    setTimeout(() => {
      setAddedToast((cur) => (cur === label ? null : cur));
    }, 2200);
  };

  const openCustomizeModal = (item: MenuItem) => {
    if (isItemSoldOut(item)) return;
    const ov = getOverride(item.id);
    const firstAvailVar = item.variations.find(
      (v) => !ov?.unavailableVariationIds?.includes(v.id)
    );
    setCustomizingItem(item);
    setChosenVariationId(firstAvailVar?.id || '');
    setChosenAddonIds([]);
    setItemNotes('');
    setCustomError(null);
  };

  const addSimpleItem = (item: MenuItem) => {
    if (orderingBlocked) return;
    if (isItemSoldOut(item)) return;
    if (item.variations.length > 0 || item.addonGroupIds.length > 0) {
      openCustomizeModal(item);
      return;
    }
    const { price } = getDisplayPrice(item);
    const key = `${item.id}::`;
    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        return prev.map((c) => (c.key === key ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key,
          itemId: item.id,
          name: item.name,
          artType: item.artType,
          addonIds: [],
          addonNames: [],
          unitPriceWithAddons: price,
          quantity: 1,
        },
      ];
    });
    showAddedFeedback('Item added to cart');
  };

  const updateSimpleQty = (itemId: string, delta: number) => {
    if (orderingBlocked && delta > 0) return;
    const key = `${itemId}::`;
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const updateCartKeyQty = (key: string, delta: number) => {
    if (orderingBlocked && delta > 0) return;
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const confirmCustomizedItem = () => {
    if (!customizingItem || !store) return;
    if (orderingBlocked) {
      setCustomError('Online ordering is currently unavailable.');
      return;
    }
    const ov = getOverride(customizingItem.id);
    let unitPrice = ov?.priceOverride ?? customizingItem.basePrice;
    let variationName: string | undefined;

    if (customizingItem.variations.length > 0) {
      const v = customizingItem.variations.find((x) => x.id === chosenVariationId);
      if (!v) {
        setCustomError('Please select a required option.');
        return;
      }
      unitPrice = ov?.variationPriceOverrides?.[v.id] ?? v.price;
      variationName = v.name;
    }

    const groups = store.addonGroups.filter((g) =>
      customizingItem.addonGroupIds.includes(g.id)
    );
    const selectedAddonNames: string[] = [];
    let addonsPrice = 0;

    for (const g of groups) {
      const picked = g.items.filter((a) => chosenAddonIds.includes(a.id));
      if (picked.length < g.minSelect) {
        setCustomError(`Select at least ${g.minSelect} option(s) from ${g.name}.`);
        return;
      }
      if (g.maxSelect > 0 && picked.length > g.maxSelect) {
        setCustomError(`Select at most ${g.maxSelect} option(s) from ${g.name}.`);
        return;
      }
      for (const a of picked) {
        selectedAddonNames.push(a.name);
        addonsPrice += a.price;
      }
    }

    const sortedAddons = [...chosenAddonIds].sort();
    const key = `${customizingItem.id}:${chosenVariationId}:${sortedAddons.join(',')}:${itemNotes.trim()}`;

    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        return prev.map((c) => (c.key === key ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key,
          itemId: customizingItem.id,
          name: customizingItem.name,
          artType: customizingItem.artType,
          variationId: chosenVariationId || undefined,
          variationName,
          addonIds: sortedAddons,
          addonNames: selectedAddonNames,
          unitPriceWithAddons: unitPrice + addonsPrice,
          quantity: 1,
          notes: itemNotes.trim() || undefined,
        },
      ];
    });

    setCustomizingItem(null);
    showAddedFeedback('Item added to cart');
  };

  const handleSendWhatsappOtp = async () => {
    if (!currentBranch) return;
    if (mobile.trim().length < 7) {
      setOtpError('Please enter a valid mobile number first.');
      return;
    }
    setOtpSending(true);
    setOtpError(null);
    setOtpStatusMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sessionId: string;
        maskedMobile: string;
        expiresInSeconds: number;
        resendCooldownSeconds: number;
      }>(`/api/public/store/${encodeURIComponent(slug)}/otp/request`, {
        method: 'POST',
        body: {
          branchId: currentBranch.id,
          mobile: mobile.trim(),
        },
      });
      setOtpSessionId(res.sessionId);
      setOtpMaskedMobile(res.maskedMobile);
      setOtpCooldown(res.resendCooldownSeconds || 30);
      setOtpCode('');
      setOtpVerificationToken('');
      setOtpStatusMsg(`OTP sent via WhatsApp to ${res.maskedMobile}. Valid for 5 minutes.`);
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Unable to send WhatsApp OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyWhatsappOtp = async () => {
    if (!otpSessionId) {
      setOtpError('Request an OTP code first.');
      return;
    }
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setOtpError('Enter the 6-digit OTP code received on WhatsApp.');
      return;
    }
    setOtpVerifying(true);
    setOtpError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        verificationToken: string;
        expiresAt: string;
      }>(`/api/public/store/${encodeURIComponent(slug)}/otp/verify`, {
        method: 'POST',
        body: {
          sessionId: otpSessionId,
          mobile: mobile.trim(),
          otp: otpCode.trim(),
        },
      });
      setOtpVerificationToken(res.verificationToken);
      setOtpStatusMsg('WhatsApp number verified for this checkout.');
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Invalid OTP code.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!store || !currentBranch) return;
    if (orderingBlocked) {
      setCheckoutError(orderingUnavailableReason || 'Online ordering is currently unavailable.');
      return;
    }
    const requiresOtp = currentBranch.checkoutAuthMode === 'whatsapp_otp';
    if (requiresOtp && !otpVerificationToken) {
      setCheckoutError('Please complete WhatsApp OTP verification before placing your order.');
      return;
    }
    if (orderType === 'dine_in') {
      if (!selectedTableNumber.trim()) {
        setCheckoutError('Please select your dine-in table number.');
        return;
      }
      if (!/^\d{3}$/.test(tablePinInput.trim())) {
        setCheckoutError('Please enter the 3-digit verification PIN displayed at your table.');
        return;
      }
    }
    setCheckoutError(null);
    setSubmittingOrder(true);

    try {
      const res = await apiRequest<{
        order: Order;
        requiresGatewayPayment: boolean;
        gatewayProvider: string;
        gatewayMode: string;
        gatewayMerchantId: string;
      }>(`/api/public/store/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        body: {
          branchId: currentBranch.id,
          orderType,
          tableNumber: orderType === 'dine_in' ? selectedTableNumber.trim() : undefined,
          dailyTableCode: orderType === 'dine_in' ? tablePinInput.trim() : undefined,
          deliveryLocationId: orderType === 'delivery' ? selectedLocationId : undefined,
          paymentMethod,
          paymentChannel: paymentMethod === 'online_payment' ? paymentChannel : 'cash',
          otpVerificationToken: requiresOtp ? otpVerificationToken : undefined,
          couponCode: appliedCoupon || undefined,
          customer: {
            title,
            fullName,
            mobile,
            altMobile: altMobile || undefined,
            email: email || undefined,
            notes: orderNotes || undefined,
            deliveryAddress: orderType === 'delivery' ? deliveryAddress : undefined,
            changeRequest:
              paymentMethod !== 'online_payment' && changeRequest
                ? Number(changeRequest)
                : undefined,
          },
          items: cart.map((c) => ({
            itemId: c.itemId,
            variationId: c.variationId,
            addonIds: c.addonIds,
            quantity: c.quantity,
            notes: c.notes,
          })),
        },
      });

      if (res.requiresGatewayPayment) {
        setPendingGatewayOrder({
          order: res.order,
          provider: res.gatewayProvider,
          mode: res.gatewayMode,
          merchantId: res.gatewayMerchantId,
        });
      } else {
        setCart([]);
        setOtpVerificationToken('');
        setOtpSessionId('');
        setOtpCode('');
        onOrderCreated(res.order.receiptToken);
      }
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to place order.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleCompleteSandboxGateway = async () => {
    if (!pendingGatewayOrder) return;
    setGatewayProcessing(true);
    try {
      await apiRequest(
        `/api/public/orders/${encodeURIComponent(pendingGatewayOrder.order.receiptToken)}/complete-sandbox-payment`,
        { method: 'POST' }
      );
      const token = pendingGatewayOrder.order.receiptToken;
      setPendingGatewayOrder(null);
      setCart([]);
      onOrderCreated(token);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Payment gateway callback failed.');
    } finally {
      setGatewayProcessing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white p-6 sm:p-8">
        <div className="max-w-6xl mx-auto space-y-6 animate-pulse">
          <div className="h-12 bg-slate-100 rounded-lg" />
          <div className="h-56 bg-slate-100 rounded-xl" />
          <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
            <div className="h-64 bg-slate-100 rounded-xl" />
            <div className="h-64 bg-slate-100 rounded-xl" />
            <div className="h-64 bg-slate-100 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !store) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full text-center"
        >
          <Store className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-slate-900">Storefront not found</h1>
          <p className="text-sm text-slate-600 mt-1">{loadError}</p>
          <button
            type="button"
            onClick={onOpenConsole}
            className="mt-5 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg"
          >
            Open Staff Console
          </button>
        </motion.div>
      </div>
    );
  }

  const {
    restaurant,
    branches,
    deliveryLocations,
    categories,
    addonGroups,
    menuItems,
    activePromos,
    deals: rawDeals = [],
  } = store;
  const dealById = new Map<string, Deal>(rawDeals.map((d) => [d.id, d]));
  const visibleMenuItems = menuItems.filter((m) => {
    if (!m.dealId) return true;
    const d = dealById.get(m.dealId);
    if (!d || !d.active) return false;
    if (d.branchId && currentBranch && d.branchId !== currentBranch.id) return false;
    return true;
  });
  const menuLayout: 'grid' | 'list' = restaurant.menuLayout === 'list' ? 'list' : 'grid';
  const primaryColor = restaurant.theme.primaryColor || '#b91c1c';
  const accentColor = restaurant.theme.accentColor || '#18181b';
  const surfaceTint = restaurant.theme.surfaceTint || '#fff7ed';
  const backgroundColor = restaurant.theme.backgroundColor || '#ffffff';
  const cardSurfaceClass =
    restaurant.theme.cardStyle === 'elevated'
      ? 'border border-slate-200/80 bg-white shadow-sm hover:shadow-lg'
      : restaurant.theme.cardStyle === 'minimal'
        ? 'border border-transparent bg-white/90 hover:border-slate-200'
        : 'border border-slate-200 bg-white hover:shadow-md';
  const btnRadiusClass =
    restaurant.theme.buttonRadius === 'soft'
      ? 'rounded-xl'
      : restaurant.theme.buttonRadius === 'sharp'
        ? 'rounded'
        : 'rounded-lg';
  const fontStack = `'${restaurant.theme.fontFamily}', 'DM Sans', system-ui, sans-serif`;

  const cities = Array.from(new Set(branches.map((b) => b.city)));
  const cityLocations = deliveryLocations.filter((l) => l.city === selectedCity);
  const cityBranches = branches.filter((b) => b.city === selectedCity);

  const cartCount = cart.reduce((s, c) => s + c.quantity, 0);
  const localCartSubtotal = cart.reduce((s, c) => s + c.unitPriceWithAddons * c.quantity, 0);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredItems = normalizedSearch
    ? visibleMenuItems.filter(
        (m) =>
          m.name.toLowerCase().includes(normalizedSearch) ||
          m.description.toLowerCase().includes(normalizedSearch)
      )
    : visibleMenuItems;
  const visibleCategories = categories.filter((cat) =>
    visibleMenuItems.some((m) => m.categoryId === cat.id)
  );

  const popularItems = filteredItems.filter((m) => m.popular);
  const upsellItems = visibleMenuItems
    .filter((m) => !isItemSoldOut(m) && m.variations.length === 0 && !cart.some((c) => c.itemId === m.id))
    .slice(0, 6);

  const selectedPlaceLabel =
    orderType === 'delivery'
      ? currentLocationObj
        ? `Deliver to ${currentLocationObj.areaName}`
        : 'Select Delivery Area'
      : orderType === 'dine_in'
        ? currentBranch
          ? `Dine-In · ${currentBranch.name}${selectedTableNumber ? ` · ${selectedTableNumber}` : ''}`
          : 'Dine-In Table'
        : currentBranch
          ? `Pickup · ${currentBranch.name}`
          : 'Select Pickup Branch';

  const activePromoSlides = (restaurant.promoSlides || []).filter((s) => Boolean(s.imageUrl));
  const currentHeroSlide = activePromoSlides[heroSlideIndex % Math.max(1, activePromoSlides.length)];
  const footerCfg: StorefrontFooterConfig = restaurant.footerConfig || {};
  const socialLinks = [
    { id: 'fb', label: 'Facebook', url: safeExternalUrl(footerCfg.facebookUrl) },
    { id: 'ig', label: 'Instagram', url: safeExternalUrl(footerCfg.instagramUrl) },
    { id: 'li', label: 'LinkedIn', url: safeExternalUrl(footerCfg.linkedinUrl) },
    { id: 'yt', label: 'YouTube', url: safeExternalUrl(footerCfg.youtubeUrl) },
  ].filter((item) => Boolean(item.url));

  const hasGateway =
    restaurant.paymentGateway.provider !== 'none' && Boolean(restaurant.paymentGateway.hasKeys);

  const activeDeliveryFee =
    quote?.deliveryCharge ??
    (orderType === 'delivery'
      ? currentLocationObj?.deliveryCharge ?? currentBranch?.deliveryCharge ?? 0
      : 0);
  const activeTaxLabel = quote?.taxName || currentBranch?.taxName || 'Tax';
  const activeTaxRate =
    quote?.taxRate ??
    (paymentMethod === 'online_payment'
      ? currentBranch?.onlineTaxRate ?? currentBranch?.taxRate
      : currentBranch?.codTaxRate ?? currentBranch?.taxRate) ??
    15;

  return (
    <div
      className="min-h-screen text-slate-900 pb-24"
      style={{ fontFamily: fontStack, backgroundColor }}
    >
      {/* Header: Branch selector, Restaurant Logo (100% tenant-isolated), Mode Switcher & Cart */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowLocationModal(true)}
            className="flex items-center gap-2 text-left px-3 py-1.5 rounded-lg border border-slate-200 hover:border-slate-300 transition-colors min-w-0 max-w-[190px] sm:max-w-xs"
            style={{ backgroundColor: surfaceTint }}
          >
            <MapPin className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 leading-none">
                Change Location
              </div>
              <div className="text-xs sm:text-sm font-semibold text-slate-900 truncate mt-0.5">
                {selectedPlaceLabel}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setViewMode('menu')}
            className="flex items-center gap-2.5 shrink-0"
          >
            {restaurant.storefrontLogoUrl ? (
              <img
                src={restaurant.storefrontLogoUrl}
                alt={restaurant.name}
                className="h-9 max-w-[140px] object-contain rounded-lg"
              />
            ) : (
              <span
                className={`w-9 h-9 ${btnRadiusClass} flex items-center justify-center text-white font-bold text-xs tracking-tight`}
                style={{ backgroundColor: primaryColor }}
              >
                {restaurant.theme.logoText}
              </span>
            )}
            {restaurant.showStorefrontName !== false && (
              <span className="hidden sm:inline text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
                {restaurant.name}
              </span>
            )}
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {branchDineInEnabled && (
              <button
                type="button"
                onClick={() => {
                  setOrderType((prev) => (prev === 'dine_in' ? 'delivery' : 'dine_in'));
                  setShowLocationModal(false);
                }}
                className={`hidden md:inline-flex items-center gap-1.5 px-3 py-2 ${btnRadiusClass} border text-xs font-semibold whitespace-nowrap ${
                  orderType === 'dine_in'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
                }`}
              >
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>{orderType === 'dine_in' ? 'Dine-In Active' : 'Dine-In'}</span>
              </button>
            )}

            {restaurant.permissions?.loyaltyModuleEnabled !== false && (
              <button
                type="button"
                onClick={() => {
                  if (!loyaltyMobileInput && mobile) setLoyaltyMobileInput(mobile);
                  if (!loyaltyActiveMobile && mobile.trim().length >= 7) {
                    setLoyaltyActiveMobile(mobile.trim());
                  }
                  setShowLoyaltyModal(true);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 ${btnRadiusClass} border border-slate-200 bg-white text-slate-800 hover:border-slate-300 text-xs sm:text-sm font-semibold whitespace-nowrap`}
                title="View Loyalty Progress & Rewards"
              >
                <Award className="w-4 h-4" style={{ color: primaryColor }} />
                <span className="hidden sm:inline">Rewards</span>
              </button>
            )}

            <button
              type="button"
              disabled={orderingBlocked}
              onClick={() => !orderingBlocked && setShowCartDrawer(true)}
              title={orderingBlocked ? 'Online ordering is currently unavailable' : 'Open cart'}
              className={`inline-flex items-center gap-2 px-3.5 py-2 ${btnRadiusClass} text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-opacity ${
                orderingBlocked
                  ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  : 'text-white hover:opacity-95'
              }`}
              style={orderingBlocked ? undefined : { backgroundColor: primaryColor }}
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="hidden xs:inline">
                {maintenanceActive
                  ? 'Maintenance'
                  : branchClosed
                    ? 'Closed'
                    : orderingBlocked
                      ? 'Ordering Paused'
                      : 'Cart'}
              </span>
              {!orderingBlocked && (
                <span className="font-mono tabular-nums bg-black/20 px-1.5 py-0.5 rounded text-xs">
                  {cartCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Ordering Disabled / Maintenance / Branch Closed / Account Suspended Banner (Menu stays 100% accessible!) */}
      <AnimatePresence>
        {orderingBlocked && orderingUnavailableReason && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={
              maintenanceActive || branchClosed || restaurant.suspended
                ? 'bg-red-50 border-b-2 border-red-300'
                : 'bg-amber-50 border-b border-amber-200'
            }
          >
            <div
              className={`max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-start sm:items-center justify-between gap-3 text-xs sm:text-sm font-semibold ${
                maintenanceActive || branchClosed || restaurant.suspended
                  ? 'text-red-900'
                  : 'text-amber-950 font-medium'
              }`}
            >
              <div className="flex items-start sm:items-center gap-2.5">
                {restaurant.suspended || maintenanceActive ? (
                  <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5 sm:mt-0" />
                ) : branchClosed ? (
                  <Clock className="w-4 h-4 text-red-600 shrink-0 mt-0.5 sm:mt-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
                )}
                <span>{orderingUnavailableReason}</span>
              </div>
              {maintenanceActive && maintenanceResumeLabel ? (
                <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-100 border border-red-200 text-red-800 text-xs font-mono">
                  <Clock className="w-3.5 h-3.5" />
                  Resumes: {maintenanceResumeLabel}
                </span>
              ) : (
                branchClosed &&
                currentBranch && (
                  <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-100 border border-red-200 text-red-800 text-xs font-mono">
                    {currentBranch.openStatus.nextOpeningText ||
                      `Opens at ${currentBranch.openingHours.openTime}`}
                    {' · '}
                    ({currentBranch.openingHours.openTime} – {currentBranch.openingHours.closeTime})
                  </span>
                )
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Green 'Item added to cart' toast */}
      <AnimatePresence>
        {addedToast && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            className="fixed top-20 right-4 z-50 flex items-center gap-2 bg-emerald-700 text-white px-4 py-2.5 rounded-lg shadow-lg text-sm font-medium"
          >
            <Check className="w-4 h-4" />
            <span>{addedToast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {viewMode === 'checkout' && !orderingBlocked ? (
        /* GUEST CHECKOUT */
        <motion.main
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-5xl mx-auto px-4 sm:px-6 py-8"
        >
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <button
                type="button"
                onClick={() => setViewMode('menu')}
                className="text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                ← Back to Menu
              </button>
              <h1 className="text-2xl font-bold text-slate-900 mt-1">
                {currentBranch?.checkoutAuthMode === 'whatsapp_otp'
                  ? 'Verified Checkout'
                  : 'Guest Checkout'}
              </h1>
              <p className="text-sm text-slate-500">
                {currentBranch?.checkoutAuthMode === 'whatsapp_otp'
                  ? `${currentBranch.name} requires a quick one-time WhatsApp OTP verification.`
                  : 'No account needed — complete your order below.'}
              </p>
            </div>
          </div>

          {branchClosed || branchPaused ? (
            <div
              className={
                branchClosed
                  ? 'bg-red-50 border border-red-300 rounded-xl p-6 text-red-900'
                  : 'bg-amber-50 border border-amber-200 rounded-xl p-6 text-amber-950'
              }
            >
              <div className="flex items-center gap-2 font-semibold text-base">
                <Clock className={`w-5 h-5 ${branchClosed ? 'text-red-600' : 'text-amber-700'}`} />
                <span>
                  {branchPaused
                    ? `${currentBranch?.name} branch has temporarily paused online ordering.`
                    : "Restaurant is currently closed. Ordering will be available during the branch's operating hours."}
                </span>
              </div>
              <p className={`text-sm mt-2 ${branchClosed ? 'text-red-800' : 'text-amber-800'}`}>
                {currentBranch?.openStatus.nextOpeningText
                  ? `${currentBranch.openStatus.nextOpeningText} · `
                  : ''}
                Operating hours: {currentBranch?.openingHours.openTime} –{' '}
                {currentBranch?.openingHours.closeTime}.
              </p>
            </div>
          ) : (
            <form onSubmit={handlePlaceOrder} className="grid lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 space-y-6">
                {orderType === 'pickup' && currentBranch && (
                  <div className="p-5 rounded-xl border border-slate-200 bg-slate-50">
                    <div className="text-xs font-semibold text-slate-500">Pickup Branch</div>
                    <div className="text-base font-bold text-slate-900 mt-1">
                      {restaurant.name} — {currentBranch.name}
                    </div>
                    <p className="text-sm text-slate-600 mt-1">{currentBranch.address}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-4 text-xs font-medium">
                      <span className="inline-flex items-center gap-1.5 text-slate-700">
                        <Phone className="w-3.5 h-3.5" />
                        {currentBranch.phone}
                      </span>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${currentBranch.lat},${currentBranch.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-slate-900 underline"
                      >
                        Get Directions
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                )}

                {orderType === 'dine_in' && currentBranch && (
                  <section className="p-5 sm:p-6 rounded-xl border border-slate-200 bg-white space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                          <UtensilsCrossed className="w-4 h-4" style={{ color: primaryColor }} />
                          <span>Dine-In Table &amp; Verification PIN</span>
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {currentBranch.name} Branch · Select your table and enter the active 3-digit PIN displayed at the table.
                        </p>
                      </div>
                    </div>

                    {dineInTables.length === 0 ? (
                      <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        No active dine-in tables found for {currentBranch.name} branch.
                      </div>
                    ) : (
                      <div className="grid sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Select Table <span className="text-red-600">*</span>
                          </label>
                          <select
                            required
                            value={selectedTableNumber}
                            onChange={(e) => setSelectedTableNumber(e.target.value)}
                            className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white font-medium"
                          >
                            {dineInTables.map((t) => {
                              const fl = dineInFloors.find((f) => f.id === t.floorId);
                              return (
                                <option key={t.id} value={t.tableNumber}>
                                  {t.tableNumber} ({t.seats} seats{fl ? ` · ${fl.name}` : ''})
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            3-Digit Table PIN <span className="text-red-600">*</span>
                          </label>
                          <div className="relative">
                            <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              required
                              inputMode="numeric"
                              maxLength={3}
                              value={tablePinInput}
                              onChange={(e) =>
                                setTablePinInput(e.target.value.replace(/\D+/g, '').slice(0, 3))
                              }
                              placeholder="e.g. 482"
                              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-300 text-sm font-mono font-bold tracking-widest"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                <section className="p-5 sm:p-6 rounded-xl border border-slate-200 bg-white space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Your Details</h2>
                  <div className="grid sm:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                      <select
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        <option value="Mr.">Mr.</option>
                        <option value="Ms.">Ms.</option>
                        <option value="Mrs.">Mrs.</option>
                        <option value="Dr.">Dr.</option>
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Full Name <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Saad Ahmed"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Mobile Number <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="tel"
                        required
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value)}
                        placeholder="0300-1234567"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Alternate Mobile
                      </label>
                      <input
                        type="tel"
                        value={altMobile}
                        onChange={(e) => setAltMobile(e.target.value)}
                        placeholder="Optional"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Email Address (optional)
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  {orderType === 'delivery' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Complete Delivery Address ({currentLocationObj?.areaName}, {selectedCity}){' '}
                        <span className="text-red-600">*</span>
                      </label>
                      <textarea
                        required
                        rows={2}
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="House / Flat number, street, nearest landmark"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Special Instructions / Notes
                    </label>
                    <input
                      type="text"
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      placeholder="Spice level, cutlery, doorbell instructions..."
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                </section>

                {currentBranch?.checkoutAuthMode === 'whatsapp_otp' && (
                  <section className="p-5 sm:p-6 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MessageSquare className="w-4 h-4 text-emerald-700" />
                        <h2 className="text-base font-bold text-slate-900">
                          WhatsApp OTP Verification Required
                        </h2>
                      </div>
                      {otpVerificationToken ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-amber-800">
                          {currentBranch.name} Branch Security
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600">
                      Enter your mobile number above, request a 6-digit OTP code on WhatsApp, and
                      verify before placing your order.
                    </p>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={otpSending || otpCooldown > 0 || mobile.trim().length < 7}
                        onClick={handleSendWhatsappOtp}
                        className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                      >
                        {otpSending
                          ? 'Sending...'
                          : otpCooldown > 0
                            ? `Resend in ${otpCooldown}s`
                            : otpSessionId
                              ? 'Resend OTP on WhatsApp'
                              : 'Send OTP on WhatsApp'}
                      </button>

                      {otpSessionId && !otpVerificationToken && (
                        <>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpCode}
                            onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                            placeholder="6-digit OTP"
                            className="w-32 h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tracking-widest text-center"
                          />
                          <button
                            type="button"
                            disabled={otpVerifying || otpCode.length !== 6}
                            onClick={handleVerifyWhatsappOtp}
                            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
                          >
                            {otpVerifying ? 'Verifying...' : 'Verify OTP'}
                          </button>
                        </>
                      )}
                    </div>

                    {otpStatusMsg && (
                      <div className="text-xs font-medium text-emerald-800">
                        {otpStatusMsg}
                        {otpMaskedMobile && !otpVerificationToken ? ` (${otpMaskedMobile})` : ''}
                      </div>
                    )}
                    {otpError && <div className="text-xs font-medium text-red-700">{otpError}</div>}
                  </section>
                )}

                <section className="p-5 sm:p-6 rounded-xl border border-slate-200 bg-white space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Payment Method</h2>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {restaurant.paymentGateway.allowCash && orderType === 'delivery' && (
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('cash_on_delivery')}
                        className={`p-4 rounded-xl border text-left transition-colors ${
                          paymentMethod === 'cash_on_delivery'
                            ? 'border-slate-900 bg-slate-50'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900">Cash on Delivery</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Pay cash to the rider upon delivery
                        </div>
                      </button>
                    )}

                    {restaurant.paymentGateway.allowCash &&
                      (orderType === 'pickup' || orderType === 'dine_in') && (
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('pay_at_pickup')}
                          className={`p-4 rounded-xl border text-left transition-colors ${
                            paymentMethod === 'pay_at_pickup'
                              ? 'border-slate-900 bg-slate-50'
                              : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="text-sm font-semibold text-slate-900">
                            {orderType === 'dine_in' ? 'Pay at Table / Counter' : 'Pay at Pickup'}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {orderType === 'dine_in'
                              ? 'Settle bill with your waiter or at the counter'
                              : 'Pay at the branch counter on collection'}
                          </div>
                        </button>
                      )}

                    {hasGateway && (
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('online_payment')}
                        className={`p-4 rounded-xl border text-left transition-colors ${
                          paymentMethod === 'online_payment'
                            ? 'border-slate-900 bg-slate-50'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                          <CreditCard className="w-4 h-4" />
                          <span>Online Payment ({restaurant.paymentGateway.provider.toUpperCase()})</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Processed directly on the restaurant&apos;s gateway page
                        </div>
                      </button>
                    )}
                  </div>

                  {paymentMethod !== 'online_payment' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Change Request (Optional — bank note you will hand over, e.g. 5000)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={changeRequest}
                        onChange={(e) => setChangeRequest(e.target.value)}
                        placeholder="e.g. 5000"
                        className="w-full sm:w-64 h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono"
                      />
                    </div>
                  )}

                  {paymentMethod === 'online_payment' && (
                    <div className="space-y-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-700 mb-2">
                          Preferred Digital Payment Channel
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {(['card', 'qr', 'bank_transfer'] as const).map((ch) => (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => setPaymentChannel(ch)}
                              className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors ${
                                paymentChannel === ch
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                              }`}
                            >
                              {formatPaymentChannelLabel(ch)}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        <span>
                          Card numbers are never entered on this checkout page. Clicking Place Order
                          redirects you to {restaurant.name}&apos;s own{' '}
                          {restaurant.paymentGateway.provider.toUpperCase()} payment page.
                        </span>
                      </div>
                    </div>
                  )}
                </section>

                {checkoutError && (
                  <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                    {checkoutError}
                  </div>
                )}
              </div>

              <aside className="lg:col-span-5 p-6 rounded-xl border border-slate-200 bg-white sticky top-24">
                <h2 className="text-base font-bold text-slate-900 pb-3 border-b border-slate-200">
                  Order Summary
                </h2>
                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto my-3">
                  {cart.map((c) => (
                    <div key={c.key} className="py-2.5 flex justify-between gap-3 text-sm">
                      <div>
                        <div className="font-medium text-slate-900">
                          <span className="font-mono">{c.quantity}×</span> {c.name}
                          {c.variationName ? ` (${c.variationName})` : ''}
                        </div>
                        {c.addonNames.length > 0 && (
                          <div className="text-xs text-slate-500">+ {c.addonNames.join(', ')}</div>
                        )}
                      </div>
                      <div className="font-mono tabular-nums text-slate-800 shrink-0">
                        {formatPKR(c.unitPriceWithAddons * c.quantity)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="border-t border-slate-200 pt-3 space-y-2 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">
                      {formatPKR(quote?.preDiscountTotal ?? localCartSubtotal)}
                    </span>
                  </div>
                  {quote && quote.discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700 font-medium">
                      <span>Discount ({quote.discountCode || quote.discountName})</span>
                      <span className="font-mono tabular-nums">-{formatPKR(quote.discountAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>
                      {activeTaxLabel} ({activeTaxRate}%
                      {restaurant.taxInclusive ? ' incl.' : ''})
                    </span>
                    <span className="font-mono tabular-nums">{formatPKR(quote?.taxAmount ?? 0)}</span>
                  </div>
                  {orderType === 'delivery' && (
                    <div className="flex justify-between text-slate-600">
                      <span>
                        Delivery Charge
                        {currentLocationObj ? ` (${currentLocationObj.areaName})` : ''}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatPKR(activeDeliveryFee)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">
                      {formatPKR(quote?.finalTotal ?? localCartSubtotal)}
                    </span>
                  </div>
                </div>

                {quote && quote.discountAmount > 0 && (
                  <div className="mt-3 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                    You saved {formatPKR(quote.discountAmount)} on this order!
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    submittingOrder ||
                    cart.length === 0 ||
                    orderingBlocked ||
                    (currentBranch?.checkoutAuthMode === 'whatsapp_otp' && !otpVerificationToken)
                  }
                  className={`mt-5 w-full py-3 px-4 ${btnRadiusClass} text-white font-semibold text-sm transition-opacity hover:opacity-95 disabled:opacity-50`}
                  style={{ backgroundColor: primaryColor }}
                >
                  {submittingOrder
                    ? 'Verifying & Placing Order...'
                    : currentBranch?.checkoutAuthMode === 'whatsapp_otp' && !otpVerificationToken
                      ? 'Verify WhatsApp OTP First'
                      : `Place Order · ${formatPKR(quote?.finalTotal ?? localCartSubtotal)}`}
                </button>
              </aside>
            </form>
          )}
        </motion.main>
      ) : (
        /* STOREFRONT HOME & MENU (Always accessible even if ordering disabled or suspended) */
        <>
          <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
            {activePromoSlides.length > 0 && currentHeroSlide ? (
              <div className="relative overflow-hidden rounded-2xl bg-slate-950 text-white aspect-[16/8] sm:aspect-[21/7] min-h-[220px] max-h-[380px] shadow-sm">
                <img
                  key={currentHeroSlide.id}
                  src={currentHeroSlide.imageUrl}
                  alt={currentHeroSlide.title || restaurant.name}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/40 to-transparent" />
                <div className="absolute inset-0 p-6 sm:p-10 flex flex-col justify-between">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-black/45 backdrop-blur-xs text-xs font-medium text-white/95">
                      {currentBranch ? `${currentBranch.name} Branch · ${currentBranch.city}` : restaurant.name}
                      {' · '}Est. {currentBranch?.defaultPrepMinutes || 30} mins
                    </span>
                    {orderType === 'dine_in' && selectedTableNumber && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                        <UtensilsCrossed className="w-3.5 h-3.5" />
                        Table {selectedTableNumber}
                      </span>
                    )}
                  </div>

                  <div className="max-w-xl">
                    {currentHeroSlide.title && (
                      <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-balance">
                        {currentHeroSlide.title}
                      </h1>
                    )}
                    {currentHeroSlide.subtitle && (
                      <p className="mt-1.5 text-xs sm:text-base text-white/90 line-clamp-2">
                        {currentHeroSlide.subtitle}
                      </p>
                    )}
                    {currentHeroSlide.ctaLabel && (
                      <button
                        type="button"
                        onClick={() => {
                          searchInputRef.current?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className={`mt-4 inline-flex items-center gap-1.5 px-4 py-2 ${btnRadiusClass} text-xs sm:text-sm font-semibold text-white`}
                        style={{ backgroundColor: primaryColor }}
                      >
                        <span>{currentHeroSlide.ctaLabel}</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {activePromoSlides.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setHeroSlideIndex(
                          (idx) => (idx - 1 + activePromoSlides.length) % activePromoSlides.length
                        )
                      }
                      aria-label="Previous slide"
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center backdrop-blur-xs"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setHeroSlideIndex((idx) => (idx + 1) % activePromoSlides.length)
                      }
                      aria-label="Next slide"
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center backdrop-blur-xs"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                    <div className="absolute bottom-3 right-4 flex items-center gap-1.5">
                      {activePromoSlides.map((s, idx) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setHeroSlideIndex(idx)}
                          aria-label={`Slide ${idx + 1}`}
                          className={`h-2 rounded-full transition-all ${
                            idx === heroSlideIndex % activePromoSlides.length
                              ? 'w-6 bg-white'
                              : 'w-2 bg-white/50 hover:bg-white/80'
                          }`}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
                className="relative overflow-hidden rounded-2xl px-6 sm:px-10 py-10 sm:py-12 text-white"
                style={{
                  background: `linear-gradient(115deg, ${accentColor} 0%, ${primaryColor} 100%)`,
                }}
              >
                <div className="relative z-10 max-w-2xl">
                  <div className="text-xs font-medium text-white/80">
                    {currentBranch ? `${currentBranch.name} Branch · ${currentBranch.city}` : restaurant.name}
                    {' · '}
                    Est. {currentBranch?.defaultPrepMinutes || 30} mins
                    {orderType === 'dine_in' && selectedTableNumber
                      ? ` · Dine-In Table ${selectedTableNumber}`
                      : ''}
                  </div>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-tight mt-2 text-balance">
                    {restaurant.name}
                  </h1>
                  <p className="mt-2 text-sm sm:text-base text-white/85 leading-relaxed">
                    {restaurant.theme.tagline}
                  </p>

                  {activePromos.length > 0 && !orderingBlocked && (
                    <div className="mt-5 flex flex-wrap gap-3 text-xs text-white/95">
                      {activePromos.slice(0, 2).map((promo) => (
                        <div
                          key={promo.id}
                          className="inline-flex items-center gap-1.5 bg-black/25 px-3 py-1.5 rounded-lg"
                        >
                          <Tag className="w-3.5 h-3.5" />
                          <span>
                            {promo.name}
                            {promo.couponCode ? ` — Code: ${promo.couponCode}` : ' (Auto-applied)'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </section>

          {/* Category Strip + Search Bar */}
          <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
            <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-2">
              {visibleCategories.map((cat) => (
                <a
                  key={cat.id}
                  href={`#cat-${cat.id}`}
                  onClick={() => setActiveCategoryId(cat.id)}
                  className="px-4 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:border-slate-400 text-xs sm:text-sm font-medium text-slate-800 whitespace-nowrap shrink-0 transition-colors"
                >
                  {cat.name}
                </a>
              ))}
            </div>

            <div className="mt-4 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${restaurant.name} menu...`}
                className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none text-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </section>

          {/* Sticky Category Navigation */}
          <nav className="sticky top-16 z-20 bg-white/95 backdrop-blur border-b border-slate-200 mt-6">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center gap-6 overflow-x-auto no-scrollbar h-12">
              {visibleCategories.map((cat) => {
                const isActive = activeCategoryId === cat.id;
                return (
                  <a
                    key={cat.id}
                    href={`#cat-${cat.id}`}
                    onClick={() => setActiveCategoryId(cat.id)}
                    className={`text-sm font-medium whitespace-nowrap shrink-0 h-full inline-flex items-center border-b-2 transition-colors ${
                      isActive
                        ? 'border-slate-900 text-slate-900 font-semibold'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {cat.name}
                  </a>
                );
              })}
            </div>
          </nav>

          {/* Popular Items Section */}
          {popularItems.length > 0 && !normalizedSearch && (
            <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-8">
              <div className="flex items-baseline justify-between mb-4">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">Popular Items</h2>
                <span className="text-xs text-slate-500">Most ordered at {currentBranch?.name}</span>
              </div>
              <div
                className={
                  menuLayout === 'list'
                    ? 'grid grid-cols-1 gap-3.5'
                    : 'grid grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 items-start'
                }
              >
                {popularItems.map((item) => {
                  const soldOut = isItemSoldOut(item);
                  const { price, isFrom } = getDisplayPrice(item);
                  const simpleKey = `${item.id}::`;
                  const inCartQty = cart.find((c) => c.key === simpleKey)?.quantity || 0;
                  const isSimple = item.variations.length === 0 && item.addonGroupIds.length === 0;

                  const qtyControl = !soldOut &&
                    (orderingBlocked ? (
                      <span className="text-[11px] font-medium text-slate-400">
                        View only
                      </span>
                    ) : isSimple && inCartQty > 0 ? (
                      <div
                        className="inline-flex items-center gap-1.5 bg-slate-100 rounded-lg p-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => updateSimpleQty(item.id, -1)}
                          className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                          aria-label={`Decrease quantity of ${item.name}`}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-5 text-center text-xs font-mono font-semibold">
                          {inCartQty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateSimpleQty(item.id, 1)}
                          className="w-7 h-7 rounded-md text-white flex items-center justify-center"
                          style={{ backgroundColor: primaryColor }}
                          aria-label={`Increase quantity of ${item.name}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          addSimpleItem(item);
                        }}
                        className="w-8 h-8 rounded-lg text-white flex items-center justify-center hover:opacity-90 shrink-0"
                        style={{ backgroundColor: primaryColor }}
                        aria-label={`Add ${item.name} to cart`}
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    ));

                  if (menuLayout === 'list') {
                    return (
                      <motion.article
                        key={`pop_${item.id}`}
                        whileHover={soldOut ? undefined : { y: -1 }}
                        transition={{ duration: 0.16 }}
                        onClick={() => {
                          if (!soldOut && !isSimple) openCustomizeModal(item);
                        }}
                        className={`group rounded-xl overflow-hidden flex items-center gap-3.5 sm:gap-5 p-3 sm:p-4 transition-shadow ${cardSurfaceClass} ${
                          soldOut ? 'opacity-65' : !isSimple ? 'cursor-pointer' : ''
                        }`}
                      >
                        <div
                          className={`w-24 h-24 sm:w-28 sm:h-28 shrink-0 rounded-xl overflow-hidden relative flex items-center justify-center ${
                            item.imageUrl ? 'bg-slate-50 border border-slate-100' : 'bg-slate-900'
                          }`}
                        >
                          <ItemVisual item={item} primaryColor={primaryColor} />
                          {soldOut && (
                            <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center">
                              <span className="text-[10px] font-semibold text-white tracking-wide uppercase">
                                Sold out
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                            {item.name}
                          </h3>
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                            {soldOut ? 'This item is not available at this moment.' : item.description}
                          </p>
                          <div className="mt-2.5 flex items-center justify-between gap-3">
                            <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                              {isFrom ? `From ${formatPKR(price)}` : formatPKR(price)}
                            </div>
                            {qtyControl}
                          </div>
                        </div>
                      </motion.article>
                    );
                  }

                  return (
                    <motion.article
                      key={`pop_${item.id}`}
                      whileHover={soldOut ? undefined : { y: -2 }}
                      transition={{ duration: 0.16 }}
                      onClick={() => {
                        if (!soldOut && !isSimple) openCustomizeModal(item);
                      }}
                      className={`group rounded-xl overflow-hidden flex flex-col transition-shadow ${cardSurfaceClass} ${
                        soldOut ? 'opacity-65' : !isSimple ? 'cursor-pointer' : ''
                      }`}
                    >
                      <div
                        className={
                          item.imageUrl
                            ? 'w-full overflow-hidden bg-slate-50 border-b border-slate-100 relative flex items-center justify-center'
                            : 'aspect-[16/10] w-full overflow-hidden bg-slate-900 relative'
                        }
                      >
                        <ItemVisual item={item} primaryColor={primaryColor} naturalFit />
                        {soldOut && (
                          <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center">
                            <span className="text-xs font-semibold text-white tracking-wide uppercase">
                              Sold out
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="p-3.5 sm:p-4 flex-1 flex flex-col">
                        <h3 className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                          {item.name}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1 line-clamp-2 flex-1">
                          {soldOut ? 'This item is not available at this moment.' : item.description}
                        </p>
                        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                          <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                            {isFrom ? `From ${formatPKR(price)}` : formatPKR(price)}
                          </div>
                          {qtyControl}
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Category Sections with Item Photos & Prices */}
          <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 space-y-12">
            {categories.map((cat) => {
              const catItems = filteredItems.filter((m) => m.categoryId === cat.id);
              if (catItems.length === 0) return null;
              return (
                <section key={cat.id} id={`cat-${cat.id}`} className="scroll-mt-32">
                  <CategoryBanner
                    bannerArt={cat.bannerArt}
                    title={cat.name}
                    description={cat.description}
                    primaryColor={primaryColor}
                  />
                  <div
                    className={
                      menuLayout === 'list'
                        ? 'grid grid-cols-1 gap-3.5'
                        : 'grid grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 items-start'
                    }
                  >
                    {catItems.map((item) => {
                      const soldOut = isItemSoldOut(item);
                      const { price, isFrom } = getDisplayPrice(item);
                      const linkedDeal = item.dealId ? dealById.get(item.dealId) : undefined;
                      const dealOriginalPrice =
                        linkedDeal &&
                        typeof linkedDeal.originalPrice === 'number' &&
                        linkedDeal.originalPrice > price
                          ? linkedDeal.originalPrice
                          : undefined;
                      const simpleKey = `${item.id}::`;
                      const inCartQty = cart.find((c) => c.key === simpleKey)?.quantity || 0;
                      const isSimple =
                        item.variations.length === 0 && item.addonGroupIds.length === 0;

                      const qtyControl = !soldOut &&
                        (orderingBlocked ? (
                          <span className="text-[11px] font-medium text-slate-400">
                            View only
                          </span>
                        ) : isSimple && inCartQty > 0 ? (
                          <div
                            className="inline-flex items-center gap-1.5 bg-slate-100 rounded-lg p-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => updateSimpleQty(item.id, -1)}
                              className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700"
                              aria-label={`Remove one ${item.name}`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-5 text-center text-xs font-mono font-semibold">
                              {inCartQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateSimpleQty(item.id, 1)}
                              className="w-7 h-7 rounded-md text-white flex items-center justify-center"
                              style={{ backgroundColor: primaryColor }}
                              aria-label={`Add one ${item.name}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addSimpleItem(item);
                            }}
                            className="w-8 h-8 rounded-lg text-white flex items-center justify-center hover:opacity-90 shrink-0"
                            style={{ backgroundColor: primaryColor }}
                            aria-label={`Add ${item.name}`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        ));

                      if (menuLayout === 'list') {
                        return (
                          <motion.article
                            key={item.id}
                            whileHover={soldOut ? undefined : { y: -1 }}
                            transition={{ duration: 0.16 }}
                            onClick={() => {
                              if (!soldOut && !isSimple) openCustomizeModal(item);
                            }}
                            className={`rounded-xl overflow-hidden flex items-center gap-3.5 sm:gap-5 p-3 sm:p-4 transition-shadow ${cardSurfaceClass} ${
                              soldOut ? 'opacity-65' : !isSimple ? 'cursor-pointer' : ''
                            }`}
                          >
                            <div
                              className={`w-24 h-24 sm:w-28 sm:h-28 shrink-0 rounded-xl overflow-hidden relative flex items-center justify-center ${
                                item.imageUrl ? 'bg-slate-50 border border-slate-100' : 'bg-slate-900'
                              }`}
                            >
                              <ItemVisual item={item} primaryColor={primaryColor} />
                              {item.dealId && !soldOut && (
                                <span
                                  className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide text-white"
                                  style={{ backgroundColor: primaryColor }}
                                >
                                  Deal
                                </span>
                              )}
                              {soldOut && (
                                <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center">
                                  <span className="text-[10px] font-semibold text-white tracking-wide uppercase">
                                    Sold out
                                  </span>
                                </div>
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <h3 className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                                {item.name}
                              </h3>
                              <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                                {soldOut
                                  ? 'This item is not available at this moment.'
                                  : item.description}
                              </p>
                              <div className="mt-2.5 flex items-center justify-between gap-3">
                                <div className="flex items-baseline gap-1.5">
                                  <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                                    {isFrom ? `From ${formatPKR(price)}` : formatPKR(price)}
                                  </span>
                                  {dealOriginalPrice && (
                                    <span className="text-[11px] font-mono line-through text-slate-400">
                                      {formatPKR(dealOriginalPrice)}
                                    </span>
                                  )}
                                </div>
                                {qtyControl}
                              </div>
                            </div>
                          </motion.article>
                        );
                      }

                      return (
                        <motion.article
                          key={item.id}
                          whileHover={soldOut ? undefined : { y: -2 }}
                          transition={{ duration: 0.16 }}
                          onClick={() => {
                            if (!soldOut && !isSimple) openCustomizeModal(item);
                          }}
                          className={`rounded-xl overflow-hidden flex flex-col transition-shadow ${cardSurfaceClass} ${
                            soldOut ? 'opacity-65' : !isSimple ? 'cursor-pointer' : ''
                          }`}
                        >
                          <div
                            className={
                              item.imageUrl
                                ? 'w-full overflow-hidden bg-slate-50 border-b border-slate-100 relative flex items-center justify-center'
                                : 'aspect-[16/10] w-full overflow-hidden bg-slate-900 relative'
                            }
                          >
                            <ItemVisual item={item} primaryColor={primaryColor} naturalFit />
                            {item.dealId && !soldOut && (
                              <span
                                className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide text-white shadow-sm"
                                style={{ backgroundColor: primaryColor }}
                              >
                                Deal
                              </span>
                            )}
                            {soldOut && (
                              <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center">
                                <span className="text-xs font-semibold text-white tracking-wide uppercase">
                                  Sold out
                                </span>
                              </div>
                            )}
                          </div>
                          <div className="p-3.5 sm:p-4 flex-1 flex flex-col">
                            <h3 className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                              {item.name}
                            </h3>
                            <p className="text-xs text-slate-500 mt-1 line-clamp-2 flex-1">
                              {soldOut
                                ? 'This item is not available at this moment.'
                                : item.description}
                            </p>
                            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                                  {isFrom ? `From ${formatPKR(price)}` : formatPKR(price)}
                                </span>
                                {dealOriginalPrice && (
                                  <span className="text-[11px] font-mono line-through text-slate-400">
                                    {formatPKR(dealOriginalPrice)}
                                  </span>
                                )}
                              </div>
                              {qtyControl}
                            </div>
                          </div>
                        </motion.article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {/* Editorial Tenant Storefront Footer (#FAF8F3 Warm Canvas) */}
      {footerCfg.enabled !== false ? (
        <footer className="mt-16 bg-[#FAF8F3] border-t border-[#E6E2DA] text-slate-800">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-8 space-y-8">
            {/* Top Brand About + Slogan Showcase */}
            <div className="grid md:grid-cols-12 gap-8 items-center pb-10 border-b border-[#E5E0D6]">
              <div className="md:col-span-6 space-y-4">
                {footerCfg.logoUrl || restaurant.storefrontLogoUrl ? (
                  <img
                    src={footerCfg.logoUrl || restaurant.storefrontLogoUrl}
                    alt={restaurant.name}
                    className="h-12 max-w-[180px] object-contain"
                  />
                ) : (
                  <div
                    className={`w-12 h-12 ${btnRadiusClass} flex items-center justify-center text-white font-bold text-base`}
                    style={{ backgroundColor: primaryColor }}
                  >
                    {restaurant.theme.logoText}
                  </div>
                )}
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-lg">
                  {footerCfg.aboutText ||
                    `Welcome to ${restaurant.name} — ${restaurant.theme.tagline}. Freshly prepared kitchen favorites, available for delivery, takeaway pickup, and branch dining.`}
                </p>
              </div>

              <div className="md:col-span-6 flex md:justify-end">
                {footerCfg.sloganImageUrl ? (
                  <img
                    src={footerCfg.sloganImageUrl}
                    alt={`${restaurant.name} slogan`}
                    className="max-h-48 w-auto object-contain"
                  />
                ) : (
                  <div
                    className="text-3xl sm:text-4xl lg:text-[42px] font-serif font-bold tracking-tight leading-[1.04] md:text-right max-w-md"
                    style={{ color: primaryColor }}
                  >
                    {footerCfg.sloganText || `crafted fresh for every craving.`}
                  </div>
                )}
              </div>
            </div>

            {/* Middle 3-Column Utility Grid: Contact Us | Follow Us | Get The App */}
            <div className="grid md:grid-cols-12 gap-8 items-center">
              <div className="md:col-span-4 md:border-r md:border-[#E5E0D6] md:pr-6 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Contact us</h3>
                <div className="space-y-2.5 text-xs text-slate-700">
                  {(footerCfg.contactPhone || currentBranch?.phone) && (
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-6 h-6 rounded-full flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <Phone className="w-3 h-3" />
                      </span>
                      <span className="font-mono font-medium">
                        {footerCfg.contactPhone || currentBranch?.phone}
                      </span>
                    </div>
                  )}
                  {footerCfg.contactEmail && (
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-6 h-6 rounded-full flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <Mail className="w-3 h-3" />
                      </span>
                      <span className="break-all">{footerCfg.contactEmail}</span>
                    </div>
                  )}
                  {(footerCfg.contactAddress || currentBranch?.address) && (
                    <div className="flex items-start gap-2.5">
                      <span
                        className="w-6 h-6 rounded-full flex items-center justify-center text-white shrink-0 mt-0.5"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <MapPin className="w-3 h-3" />
                      </span>
                      <span className="leading-snug">
                        {footerCfg.contactAddress || currentBranch?.address}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="md:col-span-4 md:border-r md:border-[#E5E0D6] md:px-6 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Follow us</h3>
                <div className="flex items-center flex-wrap gap-3">
                  {(socialLinks.length > 0
                    ? socialLinks
                    : [
                        { id: 'fb', label: 'Facebook', url: undefined },
                        { id: 'ig', label: 'Instagram', url: undefined },
                        { id: 'li', label: 'LinkedIn', url: undefined },
                        { id: 'yt', label: 'YouTube', url: undefined },
                      ]
                  ).map((soc, idx, arr) => {
                    const iconGlyph =
                      soc.id === 'fb'
                        ? 'f'
                        : soc.id === 'ig'
                          ? '◎'
                          : soc.id === 'li'
                            ? 'in'
                            : '▶';
                    return (
                      <React.Fragment key={soc.id}>
                        {soc.url ? (
                          <a
                            href={soc.url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={soc.label}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold hover:opacity-90 transition-opacity"
                            style={{ backgroundColor: primaryColor }}
                          >
                            {iconGlyph}
                          </a>
                        ) : (
                          <span
                            aria-label={soc.label}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 text-xs font-bold opacity-55"
                            style={{ backgroundColor: primaryColor }}
                          >
                            {iconGlyph}
                          </span>
                        )}
                        {idx < arr.length - 1 && (
                          <span className="text-[#D8D1C5] select-none">|</span>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>

              <div className="md:col-span-4 md:pl-2">
                {footerCfg.showAppSection !== false && (
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-28 rounded-[14px] border-2 border-slate-900 bg-white overflow-hidden shadow-xs shrink-0 flex flex-col">
                      {footerCfg.appPreviewImageUrl ? (
                        <img
                          src={footerCfg.appPreviewImageUrl}
                          alt="Mobile ordering app"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="flex-1 flex flex-col items-center justify-center p-1.5 text-center bg-slate-50">
                          <Smartphone className="w-5 h-5 mb-1" style={{ color: primaryColor }} />
                          <div className="text-[8px] font-bold text-slate-800 leading-tight line-clamp-2">
                            {restaurant.name}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="space-y-2 min-w-0">
                      <div className="text-sm font-bold text-slate-900">
                        {footerCfg.appSectionTitle || 'Get The App!'}
                      </div>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        {footerCfg.appSectionDescription ||
                          "App is where the fun is! It's Easy, Fast and Convenient"}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {safeExternalUrl(footerCfg.appleStoreUrl) ? (
                          <a
                            href={safeExternalUrl(footerCfg.appleStoreUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-md bg-slate-950 text-white text-[10px] font-semibold hover:bg-slate-800"
                          >
                            App Store
                          </a>
                        ) : (
                          <span className="px-2.5 py-1.5 rounded-md bg-slate-950 text-white text-[10px] font-semibold">
                            App Store
                          </span>
                        )}
                        {safeExternalUrl(footerCfg.googlePlayUrl) ? (
                          <a
                            href={safeExternalUrl(footerCfg.googlePlayUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-md bg-slate-950 text-white text-[10px] font-semibold hover:bg-slate-800"
                          >
                            Google Play
                          </a>
                        ) : (
                          <span className="px-2.5 py-1.5 rounded-md bg-slate-950 text-white text-[10px] font-semibold">
                            Google Play
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Legal & Powered By Attribution */}
            <div className="pt-6 border-t border-[#E5E0D6] text-center text-xs text-slate-600 flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
              <span className="font-semibold text-slate-900">
                {footerCfg.poweredByText || `Powered by ${restaurant.name}`}
              </span>
              {safeExternalUrl(footerCfg.privacyPolicyUrl) && (
                <>
                  <span className="text-[#D8D1C5]">|</span>
                  <a
                    href={safeExternalUrl(footerCfg.privacyPolicyUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-slate-900"
                  >
                    Privacy Policy
                  </a>
                </>
              )}
              {safeExternalUrl(footerCfg.faqsUrl) && (
                <>
                  <span className="text-[#D8D1C5]">|</span>
                  <a
                    href={safeExternalUrl(footerCfg.faqsUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-slate-900"
                  >
                    FAQs
                  </a>
                </>
              )}
              <span className="text-[#D8D1C5]">|</span>
              <span className="font-mono text-slate-500">{store.primaryDomain}</span>
              <span className="text-[#D8D1C5]">|</span>
              <button
                type="button"
                onClick={onOpenConsole}
                className="font-semibold text-slate-900 hover:underline underline-offset-2"
              >
                Management Console →
              </button>
            </div>
          </div>
        </footer>
      ) : (
        <footer className="max-w-6xl mx-auto px-4 sm:px-6 mt-16 pt-8 border-t border-slate-200 text-xs text-slate-500 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <div className="font-semibold text-slate-900">{restaurant.name}</div>
            <div className="mt-0.5">
              Website: <span className="font-mono text-slate-700">{store.primaryDomain}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenConsole}
            className="font-semibold text-slate-900 hover:underline underline-offset-2"
          >
            Management Console →
          </button>
        </footer>
      )}

      {/* Floating Search & Scroll-to-Top Buttons */}
      {viewMode === 'menu' && (
        <div className="fixed bottom-20 right-4 z-20 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              window.scrollTo({ top: 240, behavior: 'smooth' });
              searchInputRef.current?.focus();
            }}
            className="w-10 h-10 rounded-full bg-white border border-slate-300 shadow-sm flex items-center justify-center text-slate-700 hover:bg-slate-50"
            aria-label="Jump to menu search"
          >
            <Search className="w-4 h-4" />
          </button>
          <AnimatePresence>
            {showScrollTop && (
              <motion.button
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="w-10 h-10 rounded-full bg-slate-900 text-white shadow-sm flex items-center justify-center hover:bg-slate-800"
                aria-label="Scroll to top"
              >
                <ArrowUp className="w-4 h-4" />
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Bottom Sticky 'View Cart' Bar (hidden when ordering disabled) */}
      <AnimatePresence>
        {viewMode === 'menu' && !orderingBlocked && cartCount > 0 && (
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            className="fixed bottom-0 inset-x-0 z-30 p-3 bg-white/95 backdrop-blur border-t border-slate-200"
          >
            <div className="max-w-3xl mx-auto">
              <button
                type="button"
                onClick={() => setShowCartDrawer(true)}
                className="w-full py-3 px-5 rounded-xl text-white font-semibold text-sm flex items-center justify-between shadow-md hover:opacity-95"
                style={{ backgroundColor: primaryColor }}
              >
                <span className="font-mono tabular-nums bg-black/20 px-2 py-0.5 rounded text-xs">
                  {cartCount} {cartCount === 1 ? 'item' : 'items'}
                </span>
                <span>View Cart</span>
                <span className="font-mono tabular-nums">
                  {formatPKR(quote?.finalTotal ?? localCartSubtotal)}
                </span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ENTRY LOCATION POPUP */}
      <AnimatePresence>
        {showLocationModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-2xl"
            >
              <div className="text-center">
                <div
                  className="w-12 h-12 rounded-xl mx-auto flex items-center justify-center text-white font-bold text-base"
                  style={{ backgroundColor: primaryColor }}
                >
                  {restaurant.theme.logoText}
                </div>
                <h2 className="text-lg font-bold text-slate-900 mt-3">{restaurant.name}</h2>
                <p className="text-sm text-slate-500 mt-0.5">Select branch or delivery area</p>
              </div>

              <div
                className={`mt-5 grid gap-1.5 p-1 bg-slate-100 rounded-xl ${
                  branches.some((b) => b.dineInEnabled !== false) ? 'grid-cols-3' : 'grid-cols-2'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setOrderType('delivery')}
                  className={`py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                    orderType === 'delivery'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Delivery
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType('pickup')}
                  className={`py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                    orderType === 'pickup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pickup
                </button>
                {branches.some((b) => b.dineInEnabled !== false) && (
                  <button
                    type="button"
                    onClick={() => setOrderType('dine_in')}
                    className={`py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                      orderType === 'dine_in'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dine-In
                  </button>
                )}
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">City</label>
                  <select
                    value={selectedCity}
                    onChange={(e) => {
                      const nextCity = e.target.value;
                      setSelectedCity(nextCity);
                      const firstLoc = deliveryLocations.find((l) => l.city === nextCity);
                      if (firstLoc && orderType === 'delivery') {
                        setSelectedLocationId(firstLoc.id);
                        setSelectedBranchId(firstLoc.branchId);
                      } else {
                        const firstBr = branches.find((b) => b.city === nextCity);
                        if (firstBr) setSelectedBranchId(firstBr.id);
                      }
                    }}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {cities.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                {orderType === 'delivery' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Delivery Area / Location
                    </label>
                    <select
                      value={selectedLocationId}
                      onChange={(e) => {
                        setSelectedLocationId(e.target.value);
                        const loc = deliveryLocations.find((l) => l.id === e.target.value);
                        if (loc) setSelectedBranchId(loc.branchId);
                      }}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      {cityLocations.map((loc) => {
                        const br = branches.find((b) => b.id === loc.branchId);
                        const fee = loc.deliveryCharge ?? br?.deliveryCharge ?? 0;
                        return (
                          <option key={loc.id} value={loc.id}>
                            {loc.areaName} (Delivery {formatPKR(fee)})
                          </option>
                        );
                      })}
                    </select>
                    {currentBranch && (
                      <p className="text-xs text-slate-500 mt-1.5">
                        Served by <strong className="text-slate-800">{currentBranch.name}</strong>{' '}
                        branch · Area delivery fee{' '}
                        {formatPKR(
                          currentLocationObj?.deliveryCharge ?? currentBranch.deliveryCharge
                        )}
                      </p>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {orderType === 'dine_in' ? 'Dine-In Branch' : 'Pickup Branch'}
                    </label>
                    <select
                      value={selectedBranchId}
                      onChange={(e) => setSelectedBranchId(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      {(orderType === 'dine_in'
                        ? cityBranches.filter((br) => br.dineInEnabled !== false)
                        : cityBranches
                      ).map((br) => (
                        <option key={br.id} value={br.id}>
                          {br.name} ({br.code})
                        </option>
                      ))}
                    </select>
                    {orderType === 'dine_in' && (
                      <p className="text-xs text-slate-600 mt-2">
                        You will select your table number and enter the active 3-digit PIN at checkout.
                      </p>
                    )}
                    {currentBranch && (
                      <div className="mt-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                        <div className="font-medium text-slate-900">{currentBranch.address}</div>
                        <div className="mt-2 flex items-center justify-between">
                          <span>{currentBranch.phone}</span>
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${currentBranch.lat},${currentBranch.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-slate-900 underline"
                          >
                            Get Directions
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowLocationModal(false)}
                  className="w-full py-3 rounded-xl text-white font-semibold text-sm hover:opacity-95"
                  style={{ backgroundColor: primaryColor }}
                >
                  Browse Menu
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ITEM VARIATIONS & ADD-ONS MODAL */}
      <AnimatePresence>
        {customizingItem && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
            onClick={() => setCustomizingItem(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
            >
              <div className={`relative h-48 shrink-0 flex items-center justify-center ${customizingItem.imageUrl ? 'bg-slate-50 border-b border-slate-100' : 'bg-slate-900'}`}>
                <ItemVisual item={customizingItem} primaryColor={primaryColor} />
                <button
                  type="button"
                  onClick={() => setCustomizingItem(null)}
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/90 text-slate-900 flex items-center justify-center hover:bg-white"
                  aria-label="Close customization"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-5 flex-1">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">{customizingItem.name}</h3>
                  <p className="text-xs text-slate-500 mt-1">{customizingItem.description}</p>
                </div>

                {customizingItem.variations.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-slate-900">Choose Option</span>
                      <span className="text-xs text-slate-500">Required · Pick 1</span>
                    </div>
                    <div className="space-y-2">
                      {customizingItem.variations.map((v) => {
                        const ov = getOverride(customizingItem.id);
                        const disabled = ov?.unavailableVariationIds?.includes(v.id);
                        const vPrice = ov?.variationPriceOverrides?.[v.id] ?? v.price;
                        return (
                          <label
                            key={v.id}
                            className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer ${
                              disabled
                                ? 'opacity-50 cursor-not-allowed bg-slate-50 border-slate-200'
                                : chosenVariationId === v.id
                                  ? 'border-slate-900 bg-slate-50'
                                  : 'border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 text-sm font-medium text-slate-900">
                              <input
                                type="radio"
                                name="variation"
                                disabled={disabled || orderingBlocked}
                                checked={chosenVariationId === v.id}
                                onChange={() => setChosenVariationId(v.id)}
                                className="accent-slate-900"
                              />
                              <span>
                                {v.name} {disabled ? '(Sold out)' : ''}
                              </span>
                            </span>
                            <span className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                              {formatPKR(vPrice)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {addonGroups
                  .filter((g) => customizingItem.addonGroupIds.includes(g.id))
                  .map((group) => {
                    const ov = getOverride(customizingItem.id);
                    return (
                      <div key={group.id}>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-slate-900">{group.name}</span>
                          <span className="text-xs text-slate-500">
                            {group.minSelect > 0 ? `Min ${group.minSelect} · ` : 'Optional · '}
                            Up to {group.maxSelect}
                          </span>
                        </div>
                        <div className="space-y-2">
                          {group.items.map((addon) => {
                            const disabled = ov?.unavailableAddonIds?.includes(addon.id);
                            const checked = chosenAddonIds.includes(addon.id);
                            return (
                              <label
                                key={addon.id}
                                className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer ${
                                  disabled
                                    ? 'opacity-50 cursor-not-allowed bg-slate-50 border-slate-200'
                                    : checked
                                      ? 'border-slate-900 bg-slate-50'
                                      : 'border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                <span className="flex items-center gap-2.5 text-sm text-slate-800">
                                  <input
                                    type="checkbox"
                                    disabled={disabled || orderingBlocked}
                                    checked={checked}
                                    onChange={() => {
                                      setChosenAddonIds((prev) =>
                                        prev.includes(addon.id)
                                          ? prev.filter((id) => id !== addon.id)
                                          : [...prev, addon.id]
                                      );
                                    }}
                                    className="accent-slate-900"
                                  />
                                  <span>
                                    {addon.name} {disabled ? '(Sold out)' : ''}
                                  </span>
                                </span>
                                <span className="text-xs font-mono font-medium tabular-nums text-slate-700">
                                  + {formatPKR(addon.price)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                {!orderingBlocked && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Item Instructions (Optional)
                    </label>
                    <input
                      type="text"
                      value={itemNotes}
                      onChange={(e) => setItemNotes(e.target.value)}
                      placeholder="e.g. Less spicy, no onions"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                )}

                {customError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {customError}
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  disabled={orderingBlocked}
                  onClick={confirmCustomizedItem}
                  className={`w-full py-3 rounded-xl font-semibold text-sm ${
                    orderingBlocked
                      ? 'bg-slate-300 text-slate-600 cursor-not-allowed'
                      : 'text-white hover:opacity-95'
                  }`}
                  style={orderingBlocked ? undefined : { backgroundColor: primaryColor }}
                >
                  {branchClosed
                    ? 'Restaurant Currently Closed'
                    : orderingBlocked
                      ? 'Online Ordering Currently Unavailable'
                      : 'Add to Cart'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* CART SLIDE-OVER DRAWER */}
      <AnimatePresence>
        {showCartDrawer && !orderingBlocked && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/55"
            onClick={() => setShowCartDrawer(false)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Your Cart</h2>
                  <p className="text-xs text-slate-500">
                    {currentBranch?.name} Branch ·{' '}
                    {orderType === 'delivery'
                      ? 'Delivery'
                      : orderType === 'dine_in'
                        ? `Dine-In${selectedTableNumber ? ` · ${selectedTableNumber}` : ''}`
                        : 'Pickup'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCartDrawer(false)}
                  className="p-2 text-slate-500 hover:text-slate-900"
                  aria-label="Close cart"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {cart.length === 0 ? (
                  <div className="text-center py-12">
                    <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                    <div className="text-sm font-semibold text-slate-900">Your cart is empty</div>
                    <p className="text-xs text-slate-500 mt-1">
                      Add items from {restaurant.name} to get started.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowCartDrawer(false)}
                      className="mt-4 px-4 py-2 text-xs font-semibold text-white rounded-lg"
                      style={{ backgroundColor: primaryColor }}
                    >
                      Browse Menu
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100">
                      {cart.map((c) => (
                        <div key={c.key} className="py-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900">
                              {c.name}
                              {c.variationName ? ` (${c.variationName})` : ''}
                            </div>
                            {c.addonNames.length > 0 && (
                              <div className="text-xs text-slate-500 mt-0.5">
                                + {c.addonNames.join(', ')}
                              </div>
                            )}
                            <div className="text-xs font-mono font-medium text-slate-700 mt-1">
                              {formatPKR(c.unitPriceWithAddons * c.quantity)}
                            </div>
                          </div>
                          <div className="inline-flex items-center gap-1.5 bg-slate-100 rounded-lg p-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => updateCartKeyQty(c.key, -1)}
                              className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-5 text-center text-xs font-mono font-semibold">
                              {c.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartKeyQty(c.key, 1)}
                              className="w-7 h-7 rounded-md text-white flex items-center justify-center"
                              style={{ backgroundColor: primaryColor }}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowCartDrawer(false)}
                      className="text-xs font-semibold text-slate-900 hover:underline"
                    >
                      + Add more items
                    </button>

                    {upsellItems.length > 0 && (
                      <div className="pt-4 border-t border-slate-200">
                        <div className="text-xs font-bold text-slate-900 mb-2.5">
                          Popular with your order
                        </div>
                        <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                          {upsellItems.map((u) => {
                            const { price } = getDisplayPrice(u);
                            return (
                              <div
                                key={u.id}
                                className="w-36 shrink-0 rounded-lg border border-slate-200 overflow-hidden bg-slate-50"
                              >
                                <div className={`h-20 flex items-center justify-center ${u.imageUrl ? 'bg-slate-50' : 'bg-slate-900'}`}>
                                  <ItemVisual item={u} primaryColor={primaryColor} />
                                </div>
                                <div className="p-2">
                                  <div className="text-xs font-semibold text-slate-900 truncate">
                                    {u.name}
                                  </div>
                                  <div className="mt-1.5 flex items-center justify-between">
                                    <span className="text-xs font-mono tabular-nums text-slate-700">
                                      {formatPKR(price)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => addSimpleItem(u)}
                                      className="w-6 h-6 rounded text-white flex items-center justify-center"
                                      style={{ backgroundColor: primaryColor }}
                                      aria-label={`Add ${u.name}`}
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="pt-4 border-t border-slate-200">
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Promo / Coupon Code
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={couponInput}
                          onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                          placeholder="e.g. KGH15 or FREEDEL"
                          className="flex-1 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono uppercase"
                        />
                        <button
                          type="button"
                          onClick={() => setAppliedCoupon(couponInput.trim().toUpperCase())}
                          className="px-3.5 h-9 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          Apply
                        </button>
                      </div>
                      {quote?.couponError && (
                        <p className="text-xs text-red-600 mt-1">{quote.couponError}</p>
                      )}
                      {quote?.discountCode && (
                        <p className="text-xs text-emerald-700 mt-1 font-medium">
                          Applied {quote.discountCode} — saving {formatPKR(quote.discountAmount)}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              {cart.length > 0 && (
                <div className="p-5 border-t border-slate-200 bg-slate-50 space-y-2 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>Total</span>
                    <span className="font-mono tabular-nums">
                      {formatPKR(
                        quote
                          ? restaurant.taxInclusive
                            ? quote.preDiscountTotal - quote.taxAmount
                            : quote.preDiscountTotal
                          : localCartSubtotal
                      )}
                    </span>
                  </div>
                  {quote && quote.discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700 font-medium">
                      <span>Discount ({quote.discountCode || quote.discountName})</span>
                      <span className="font-mono tabular-nums">-{formatPKR(quote.discountAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>
                      {activeTaxLabel} ({activeTaxRate}%
                      {restaurant.taxInclusive ? ' incl.' : ''})
                    </span>
                    <span className="font-mono tabular-nums">{formatPKR(quote?.taxAmount ?? 0)}</span>
                  </div>
                  {orderType === 'delivery' && (
                    <div className="flex justify-between text-slate-600">
                      <span>
                        Delivery
                        {currentLocationObj ? ` (${currentLocationObj.areaName})` : ''}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatPKR(activeDeliveryFee)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">
                      {quoteLoading ? '...' : formatPKR(quote?.finalTotal ?? localCartSubtotal)}
                    </span>
                  </div>

                  {branchClosed || branchPaused ? (
                    <div
                      className={`mt-3 p-3 rounded-lg text-xs font-semibold ${
                        branchClosed
                          ? 'bg-red-50 border border-red-200 text-red-900'
                          : 'bg-amber-100 text-amber-950'
                      }`}
                    >
                      {branchPaused
                        ? 'This branch is currently paused.'
                        : `Restaurant is currently closed. Ordering will be available during the branch's operating hours. ${
                            currentBranch?.openStatus.nextOpeningText
                              ? `(${currentBranch.openStatus.nextOpeningText})`
                              : ''
                          }`}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCartDrawer(false);
                        setViewMode('checkout');
                      }}
                      className="mt-3 w-full py-3 rounded-xl text-white font-semibold text-sm flex items-center justify-center gap-1.5 hover:opacity-95"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <span>Proceed to Checkout</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SANDBOX HOSTED PAYMENT GATEWAY MODAL */}
      <AnimatePresence>
        {pendingGatewayOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <div>
                  <div className="text-xs font-semibold text-slate-500 uppercase">
                    {pendingGatewayOrder.provider} Hosted Checkout ({pendingGatewayOrder.mode})
                  </div>
                  <h3 className="text-base font-bold text-slate-900 mt-0.5">{restaurant.name}</h3>
                </div>
                <ShieldCheck className="w-6 h-6 text-emerald-600" />
              </div>

              <div className="my-5 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">Merchant ID</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {pendingGatewayOrder.merchantId}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Order Reference</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {pendingGatewayOrder.order.orderNumber}
                  </span>
                </div>
                <div className="flex justify-between text-base font-bold pt-2 border-t border-slate-200">
                  <span>Payable Amount</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {formatPKR(pendingGatewayOrder.order.finalTotal)}
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed mb-5">
                Funds settle directly into {restaurant.name}&apos;s bank account. Completing payment
                fires an HMAC-signed webhook callback to mark order{' '}
                <span className="font-mono">{pendingGatewayOrder.order.orderNumber}</span> as Paid.
              </p>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const token = pendingGatewayOrder.order.receiptToken;
                    setPendingGatewayOrder(null);
                    onOrderCreated(token);
                  }}
                  className="flex-1 py-2.5 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Skip / Pay Later
                </button>
                <button
                  type="button"
                  disabled={gatewayProcessing}
                  onClick={handleCompleteSandboxGateway}
                  className="flex-1 py-2.5 px-3 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
                >
                  {gatewayProcessing ? 'Verifying Webhook...' : 'Authorize Sandbox Payment'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* CUSTOMER LOYALTY PROGRESS & REWARDS MODAL */}
      <AnimatePresence>
        {showLoyaltyModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4"
            onClick={() => setShowLoyaltyModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Gift className="w-5 h-5" style={{ color: primaryColor }} />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {restaurant.name} Loyalty Rewards
                    </h3>
                    <p className="text-xs text-slate-500">Live stamp progress & redeemable gifts</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLoyaltyModal(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900"
                  aria-label="Close rewards"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-5 flex-1">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setLoyaltyActiveMobile(loyaltyMobileInput.trim());
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="tel"
                    value={loyaltyMobileInput}
                    onChange={(e) => setLoyaltyMobileInput(e.target.value)}
                    placeholder="Enter your mobile number (e.g. 03001234567)"
                    className="flex-1 h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                  <button
                    type="submit"
                    className="px-4 h-10 rounded-lg text-white text-xs font-semibold shrink-0"
                    style={{ backgroundColor: primaryColor }}
                  >
                    Check
                  </button>
                  {loyaltyActiveMobile && (
                    <button
                      type="button"
                      onClick={() => fetchLoyaltyData(loyaltyActiveMobile)}
                      className="px-2.5 h-10 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50"
                      title="Refresh rewards"
                    >
                      <RefreshCw className={`w-4 h-4 ${loyaltyLoading ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </form>

                {loyaltyError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {loyaltyError}
                  </div>
                )}

                {loyaltyActiveMobile && loyaltyData && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                      Available Rewards ({loyaltyData.rewards.length})
                    </div>
                    {loyaltyData.rewards.length === 0 ? (
                      <div className="p-4 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500 text-center">
                        No unclaimed rewards right now for {loyaltyActiveMobile}. Complete qualifying
                        orders to unlock rewards.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {loyaltyData.rewards.map((rew) => (
                          <div
                            key={rew.id}
                            className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 flex items-center justify-between gap-3"
                          >
                            <div>
                              <div className="text-sm font-bold text-emerald-950">
                                {rew.campaignTitle}
                              </div>
                              <div className="text-xs text-emerald-800 mt-0.5">
                                {rew.rewardType === 'free_item'
                                  ? `Free Item: ${rew.rewardItemName || 'Reward Item'}`
                                  : `Discount Voucher: ${formatPKR(rew.rewardValue)}`}
                              </div>
                            </div>
                            <span className="px-2.5 py-1 rounded-full bg-emerald-700 text-white text-[11px] font-semibold">
                              Ready to Redeem
                            </span>
                          </div>
                        ))}
                        <p className="text-[11px] text-slate-500">
                          Show your mobile number at the branch counter or mention it on your order for
                          staff redemption.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Active Campaigns
                  </div>
                  {loyaltyLoading && !loyaltyData ? (
                    <div className="text-xs text-slate-500">Loading loyalty campaigns...</div>
                  ) : !loyaltyData || loyaltyData.campaigns.length === 0 ? (
                    <div className="p-4 rounded-xl border border-slate-200 text-xs text-slate-500 text-center">
                      No active loyalty campaigns at the moment.
                    </div>
                  ) : (
                    loyaltyData.campaigns.map((camp) => {
                      const prog = loyaltyData.progress.find((p) => p.campaignId === camp.id);
                      const count = prog?.qualifyingCount || 0;
                      const currentCycle = count % camp.requiredOrderCount;
                      const pct = Math.min(
                        100,
                        Math.round((currentCycle / Math.max(1, camp.requiredOrderCount)) * 100)
                      );
                      return (
                        <div
                          key={camp.id}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-sm font-bold text-slate-900">{camp.title}</div>
                              <div className="text-xs text-slate-600 mt-0.5">{camp.description}</div>
                            </div>
                            <span className="text-xs font-mono font-semibold text-slate-700 shrink-0">
                              {camp.requiredOrderCount} orders
                            </span>
                          </div>
                          {loyaltyActiveMobile && (
                            <div>
                              <div className="flex justify-between text-[11px] text-slate-600 mb-1">
                                <span>
                                  Progress: {currentCycle} / {camp.requiredOrderCount} toward next reward
                                </span>
                                <span className="font-mono">Total: {count}</span>
                              </div>
                              <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{ width: `${pct}%`, backgroundColor: primaryColor }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
