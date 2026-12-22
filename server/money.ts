import crypto from 'crypto';
import type {
  AddonGroup,
  BillingMode,
  Branch,
  BranchMenuOverride,
  DeliveryLocation,
  DiscountRule,
  MenuItem,
  Order,
  OrderLineItem,
  OrderSource,
  OrderType,
  PaymentMethod,
  PlatformSettings,
  PosMenuItem,
  Restaurant,
} from '../shared/types.ts';

// Alphabet skips I and O as specified in Section 10
const ORDER_PREFIX_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function nextOrderPrefix(current: string): string {
  const chars = current.split('');
  let i = chars.length - 1;
  while (i >= 0) {
    const idx = ORDER_PREFIX_ALPHABET.indexOf(chars[i]);
    if (idx < ORDER_PREFIX_ALPHABET.length - 1) {
      chars[i] = ORDER_PREFIX_ALPHABET[idx + 1];
      return chars.join('');
    }
    chars[i] = ORDER_PREFIX_ALPHABET[0];
    i--;
  }
  return ORDER_PREFIX_ALPHABET[0] + chars.join('');
}

export function generateUniqueOrderNumber(
  existingNumbers: Set<string>,
  currentPrefix: string,
  switchThresholdPct = 90
): { orderNumber: string; nextPrefix: string } {
  let prefix = currentPrefix || 'A';
  const maxPerPrefix = 1_000_000;
  const thresholdCount = Math.floor((maxPerPrefix * switchThresholdPct) / 100);

  // Count how many used in current prefix
  let usedInPrefix = 0;
  for (const num of existingNumbers) {
    if (num.startsWith(`${prefix}-`)) usedInPrefix++;
  }
  if (usedInPrefix >= thresholdCount) {
    prefix = nextOrderPrefix(prefix);
  }

  for (let attempt = 0; attempt < 50; attempt++) {
    const randomSix = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const candidate = `${prefix}-${randomSix}`;
    if (!existingNumbers.has(candidate)) {
      return { orderNumber: candidate, nextPrefix: prefix };
    }
  }
  // Fallback if extraordinarily unlucky
  const fallbackPrefix = nextOrderPrefix(prefix);
  const randomSix = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  return { orderNumber: `${fallbackPrefix}-${randomSix}`, nextPrefix: fallbackPrefix };
}

// Get current date & time in Pakistan Standard Time (Asia/Karachi, UTC+5)
export function getPakistanNow(now = new Date()): {
  dateStr: string;
  weekday: number;
  minutesSinceMidnight: number;
  formattedTime: string;
} {
  const pkDate = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const year = pkDate.getUTCFullYear();
  const month = String(pkDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(pkDate.getUTCDate()).padStart(2, '0');
  const hours = pkDate.getUTCHours();
  const minutes = pkDate.getUTCMinutes();
  const ampm = hours >= 12 ? 'pm' : 'am';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return {
    dateStr: `${year}-${month}-${day}`,
    weekday: pkDate.getUTCDay(), // 0=Sun..6=Sat
    minutesSinceMidnight: hours * 60 + minutes,
    formattedTime: `${h12}:${String(minutes).padStart(2, '0')} ${ampm}`,
  };
}

export function toPakistanDateStr(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) {
    return typeof isoOrDate === 'string' ? isoOrDate.slice(0, 10) : '';
  }
  return getPakistanNow(d).dateStr;
}

export function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = parseInt(hStr || '0', 10);
  const m = parseInt(mStr || '0', 10);
  const ampm = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function isBranchOpenNow(branch: Branch, restaurant: Restaurant): {
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  nextOpeningText: string;
  message?: string;
} {
  const openTime = branch.openingHours?.openTime || '12:00';
  const closeTime = branch.openingHours?.closeTime || '23:59';
  const nextOpeningText = `Opens at ${formatTime12h(openTime)}`;

  if (restaurant.bypassOpeningHours) {
    return {
      isOpen: true,
      openTime,
      closeTime,
      nextOpeningText,
    };
  }
  const { minutesSinceMidnight } = getPakistanNow();
  const [oh, om] = openTime.split(':').map(Number);
  const [ch, cm] = closeTime.split(':').map(Number);
  const openMins = (oh || 0) * 60 + (om || 0);
  const closeMins = (ch || 23) * 60 + (cm || 59);

  const openNow =
    closeMins >= openMins
      ? minutesSinceMidnight >= openMins && minutesSinceMidnight <= closeMins
      : minutesSinceMidnight >= openMins || minutesSinceMidnight <= closeMins;

  if (!openNow) {
    return {
      isOpen: false,
      openTime,
      closeTime,
      nextOpeningText,
      message: `Restaurant is currently closed. Ordering will be available during the branch's operating hours.`,
    };
  }
  return {
    isOpen: true,
    openTime,
    closeTime,
    nextOpeningText,
  };
}

export function isItemAvailableForBranch(
  override: BranchMenuOverride | undefined,
  todayStr = getPakistanNow().dateStr
): boolean {
  if (!override) return true;
  if (override.availability === 'available') return true;
  if (override.availability === 'off_indefinite') return false;
  if (override.availability === 'off_today') {
    // Automatically comes back the next day
    return override.offUntilDate !== todayStr;
  }
  return true;
}

export interface CartCalculationInputItem {
  itemId: string;
  variationId?: string;
  addonIds: string[];
  quantity: number;
  notes?: string;
}

export interface CalculatedOrderTotals {
  lines: OrderLineItem[];
  preDiscountTotal: number;
  discountName?: string;
  discountCode?: string;
  discountId?: string;
  discountAmount: number;
  deliveryCharge: number;
  taxName: string;
  taxRate: number;
  taxInclusive: boolean;
  taxAmount: number;
  finalTotal: number;
  couponError?: string;
}

// Resolve effective tax rate for payment method on branch
export function resolveEffectiveTaxRate(branch: Branch, paymentMethod?: PaymentMethod): number {
  if (paymentMethod === 'online_payment') {
    return typeof branch.onlineTaxRate === 'number' ? branch.onlineTaxRate : branch.taxRate;
  }
  if (paymentMethod === 'cash_on_delivery' || paymentMethod === 'pay_at_pickup') {
    return typeof branch.codTaxRate === 'number' ? branch.codTaxRate : branch.taxRate;
  }
  return branch.taxRate;
}

// Single authoritative money calculation function (Section 16: "Money logic in one place")
export function calculateOrderTotalsServer(params: {
  restaurant: Restaurant;
  branch: Branch;
  orderType: OrderType;
  orderSource?: OrderSource;
  paymentMethod?: PaymentMethod;
  deliveryLocation?: DeliveryLocation;
  itemsInput: CartCalculationInputItem[];
  menuItems: MenuItem[];
  posMenuItems?: PosMenuItem[];
  addonGroups: AddonGroup[];
  branchOverrides: BranchMenuOverride[];
  discounts: DiscountRule[];
  couponCode?: string;
  customerMobile?: string;
  previousOrders?: Order[];
}): CalculatedOrderTotals {
  const {
    restaurant,
    branch,
    orderType,
    orderSource = 'website',
    paymentMethod,
    deliveryLocation,
    itemsInput,
    menuItems,
    posMenuItems = [],
    addonGroups,
    branchOverrides,
    discounts,
    couponCode,
    customerMobile,
    previousOrders = [],
  } = params;

  const today = getPakistanNow();
  const lines: OrderLineItem[] = [];
  let preDiscountTotal = 0;

  for (const input of itemsInput) {
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
      throw new Error('Invalid item quantity.');
    }

    if (orderSource === 'pos') {
      const posItem = posMenuItems.find(
        (m) => m.id === input.itemId && m.restaurantId === restaurant.id && m.active
      );
      if (!posItem) {
        throw new Error('Selected POS menu item does not exist or is inactive.');
      }

      let unitPrice = posItem.basePrice;
      let variationId: string | undefined;
      let variationName: string | undefined;

      if (posItem.variations.length > 0) {
        const chosenVar = posItem.variations.find((v) => v.id === input.variationId);
        if (!chosenVar) {
          throw new Error(`Please choose a variation for "${posItem.name}".`);
        }
        variationId = chosenVar.id;
        variationName = chosenVar.name;
        unitPrice = chosenVar.price;
      }

      const lineTotal = Math.round(unitPrice * input.quantity);
      preDiscountTotal += lineTotal;

      lines.push({
        itemId: posItem.id,
        name: posItem.name,
        variationId,
        variationName,
        unitPrice,
        addons: [],
        quantity: input.quantity,
        lineTotal,
        notes: input.notes?.trim() || undefined,
      });
      continue;
    }

    const item = menuItems.find(
      (m) => m.id === input.itemId && m.restaurantId === restaurant.id
    );
    if (!item) {
      throw new Error('Selected menu item does not exist for this restaurant.');
    }
    const override = branchOverrides.find(
      (o) => o.branchId === branch.id && o.itemId === item.id
    );
    if (!isItemAvailableForBranch(override, today.dateStr)) {
      throw new Error(`"${item.name}" is sold out or unavailable at this branch.`);
    }

    let unitPrice = override?.priceOverride ?? item.basePrice;
    let variationId: string | undefined;
    let variationName: string | undefined;

    if (item.variations.length > 0) {
      const chosenVar = item.variations.find((v) => v.id === input.variationId);
      if (!chosenVar) {
        throw new Error(`Please choose a variation for "${item.name}".`);
      }
      if (override?.unavailableVariationIds?.includes(chosenVar.id)) {
        throw new Error(`Variation "${chosenVar.name}" for "${item.name}" is sold out.`);
      }
      variationId = chosenVar.id;
      variationName = chosenVar.name;
      unitPrice = override?.variationPriceOverrides?.[chosenVar.id] ?? chosenVar.price;
    }

    // Validate add-ons against allowed groups on this item
    const allowedGroups = addonGroups.filter(
      (g) => g.restaurantId === restaurant.id && item.addonGroupIds.includes(g.id)
    );
    const chosenAddons: { addonId: string; name: string; price: number }[] = [];
    const requestedAddonSet = new Set(input.addonIds || []);

    for (const group of allowedGroups) {
      const selectedInGroup = group.items.filter((a) => requestedAddonSet.has(a.id));
      if (selectedInGroup.length < group.minSelect) {
        throw new Error(
          `Please select at least ${group.minSelect} option(s) from "${group.name}" for "${item.name}".`
        );
      }
      if (group.maxSelect > 0 && selectedInGroup.length > group.maxSelect) {
        throw new Error(
          `You can select at most ${group.maxSelect} option(s) from "${group.name}" for "${item.name}".`
        );
      }
      for (const addon of selectedInGroup) {
        if (override?.unavailableAddonIds?.includes(addon.id)) {
          throw new Error(`Add-on "${addon.name}" is currently sold out.`);
        }
        chosenAddons.push({ addonId: addon.id, name: addon.name, price: addon.price });
      }
    }

    const addonsSum = chosenAddons.reduce((s, a) => s + a.price, 0);
    const lineTotal = Math.round((unitPrice + addonsSum) * input.quantity);
    preDiscountTotal += lineTotal;

    lines.push({
      itemId: item.id,
      name: item.name,
      variationId,
      variationName,
      unitPrice,
      addons: chosenAddons,
      quantity: input.quantity,
      lineTotal,
      notes: input.notes?.trim() || undefined,
    });
  }

  const baseDeliveryFee =
    deliveryLocation && typeof deliveryLocation.deliveryCharge === 'number'
      ? deliveryLocation.deliveryCharge
      : branch.deliveryCharge;
  const deliveryCharge = orderType === 'delivery' ? baseDeliveryFee : 0;

  // Evaluate eligible discounts (pick the single best discount matching channel scope)
  const normalizedCode = couponCode?.trim().toUpperCase();
  let bestDiscount: {
    rule: DiscountRule;
    amount: number;
    waivesDelivery: boolean;
  } | null = null;
  let couponMatched = false;
  let couponError: string | undefined;

  for (const rule of discounts) {
    if (!rule.active || rule.restaurantId !== restaurant.id) continue;
    const scope = rule.applyScope || 'both';
    const isCoupon = Boolean(rule.couponCode && rule.couponCode.trim().length > 0);

    if (scope !== 'both' && scope !== orderSource) {
      if (isCoupon && normalizedCode && rule.couponCode!.trim().toUpperCase() === normalizedCode) {
        couponError = `Coupon "${normalizedCode}" applies only to ${scope === 'pos' ? 'in-store POS' : 'website'} orders.`;
        couponMatched = true;
      }
      continue;
    }
    if (rule.branchIds.length > 0 && !rule.branchIds.includes(branch.id)) continue;
    if (rule.orderTypes.length > 0 && !rule.orderTypes.includes(orderType)) continue;
    if (rule.weekdays.length > 0 && !rule.weekdays.includes(today.weekday)) continue;

    if (isCoupon) {
      if (!normalizedCode || rule.couponCode!.trim().toUpperCase() !== normalizedCode) {
        continue;
      }
      couponMatched = true;
    }

    if (preDiscountTotal < rule.minOrderAmount) {
      if (isCoupon) {
        couponError = `Minimum order of Rs. ${rule.minOrderAmount.toLocaleString()} required for ${rule.couponCode}.`;
      }
      continue;
    }

    if (rule.usageLimitTotal && rule.usageCount >= rule.usageLimitTotal) {
      if (isCoupon) couponError = 'This coupon has reached its usage limit.';
      continue;
    }

    if (rule.usageLimitPerCustomer && customerMobile) {
      const custUses = previousOrders.filter(
        (o) =>
          o.restaurantId === restaurant.id &&
          o.status !== 'rejected' &&
          o.customer.mobile === customerMobile &&
          o.discountCode?.toUpperCase() === rule.couponCode?.toUpperCase()
      ).length;
      if (custUses >= rule.usageLimitPerCustomer) {
        if (isCoupon) couponError = 'You have already used this coupon the maximum number of times.';
        continue;
      }
    }

    let amt = 0;
    let waivesDelivery = false;
    if (rule.type === 'percentage') {
      amt = Math.round((preDiscountTotal * rule.value) / 100);
      if (rule.maxDiscountAmount && amt > rule.maxDiscountAmount) {
        amt = rule.maxDiscountAmount;
      }
    } else if (rule.type === 'fixed') {
      amt = Math.min(preDiscountTotal, Math.round(rule.value));
    } else if (rule.type === 'free_delivery') {
      if (orderType === 'delivery' && deliveryCharge > 0) {
        amt = deliveryCharge;
        waivesDelivery = true;
      }
    }

    if (amt > 0 && (!bestDiscount || amt > bestDiscount.amount)) {
      bestDiscount = { rule, amount: amt, waivesDelivery };
    }
  }

  if (normalizedCode && !couponMatched && !couponError) {
    couponError = `Coupon "${normalizedCode}" is not valid for this branch today.`;
  }

  const discountAmount = bestDiscount ? bestDiscount.amount : 0;
  const effectiveDelivery = bestDiscount?.waivesDelivery ? 0 : deliveryCharge;
  const itemDiscountOnly = bestDiscount?.waivesDelivery ? 0 : discountAmount;
  const netFoodTotal = Math.max(0, preDiscountTotal - itemDiscountOnly);

  // Tax calculation (supports COD vs Online differential rates + tax-inclusive pricing)
  const taxRate = resolveEffectiveTaxRate(branch, paymentMethod);
  const taxName = branch.taxName?.trim() || 'Sales Tax';
  let taxAmount = 0;
  let finalTotal = 0;

  if (restaurant.taxInclusive) {
    taxAmount = Math.round(netFoodTotal - netFoodTotal / (1 + taxRate / 100));
    finalTotal = netFoodTotal + effectiveDelivery;
  } else {
    taxAmount = Math.round((netFoodTotal * taxRate) / 100);
    finalTotal = netFoodTotal + taxAmount + effectiveDelivery;
  }

  return {
    lines,
    preDiscountTotal,
    discountName: bestDiscount?.rule.name,
    discountCode: bestDiscount?.rule.couponCode,
    discountId: bestDiscount?.rule.id,
    discountAmount,
    deliveryCharge: effectiveDelivery,
    taxName,
    taxRate,
    taxInclusive: restaurant.taxInclusive,
    taxAmount,
    finalTotal,
    couponError,
  };
}

export function resolveTenantBillingConfig(
  restaurant?: Restaurant | null,
  settings?: Pick<
    PlatformSettings,
    'defaultFirstBranchFee' | 'defaultExtraBranchFee' | 'defaultCommissionRate'
  > | null
): {
  billingMode: BillingMode;
  firstBranchFee: number;
  additionalBranchFee: number;
  perOrderFee: number;
  commissionEnabled: boolean;
  commissionRate: number;
} {
  const billingMode: BillingMode =
    restaurant?.billingMode === 'PER_ORDER' ? 'PER_ORDER' : 'SUBSCRIPTION_MONTHLY';
  const defaultFirst = settings?.defaultFirstBranchFee ?? 5000;
  const defaultExtra = settings?.defaultExtraBranchFee ?? 2500;
  const defaultRate = settings?.defaultCommissionRate ?? 0.01;
  const firstBranchFee =
    typeof restaurant?.firstBranchFee === 'number' && restaurant.firstBranchFee >= 0
      ? restaurant.firstBranchFee
      : defaultFirst;
  const additionalBranchFee =
    typeof restaurant?.additionalBranchFee === 'number' && restaurant.additionalBranchFee >= 0
      ? restaurant.additionalBranchFee
      : defaultExtra;
  const perOrderFee =
    typeof restaurant?.perOrderFee === 'number' && restaurant.perOrderFee >= 0
      ? restaurant.perOrderFee
      : 0;
  const commissionEnabled = restaurant?.commissionEnabled !== false;
  const commissionRate =
    typeof restaurant?.commissionRate === 'number' && restaurant.commissionRate >= 0
      ? restaurant.commissionRate
      : defaultRate;

  return {
    billingMode,
    firstBranchFee,
    additionalBranchFee,
    perOrderFee,
    commissionEnabled,
    commissionRate,
  };
}

// Compute platform commission & billing charges across ALL order channels (Dine-in, Web/Online Storefront, and POS)
// excluding cancelled/rejected/refunded orders. Supports both SUBSCRIPTION_MONTHLY and PER_ORDER billing modes.
export function calculateBranchCommission(
  orders: Order[],
  branch: Branch,
  restaurant?: Restaurant | null
): {
  billingMode: BillingMode;
  fixedBranchFee: number;
  perOrderFee: number;
  orderServiceFee: number;
  commissionEnabled: boolean;
  commissionRate: number;
  countedOrdersCount: number;
  preDiscountSales: number;
  dineInSales: number;
  webSales: number;
  posSales: number;
  totalDiscountsGiven: number;
  finalCollectedSales: number;
  commissionAmount: number;
  branchTotal: number;
} {
  const billingCfg = resolveTenantBillingConfig(restaurant);
  const billingMode = billingCfg.billingMode;
  const fixedBranchFee =
    billingMode === 'PER_ORDER'
      ? 0
      : restaurant
        ? branch.isFirstBranch
          ? typeof restaurant.firstBranchFee === 'number'
            ? restaurant.firstBranchFee
            : branch.monthlyFee
          : typeof restaurant.additionalBranchFee === 'number'
            ? restaurant.additionalBranchFee
            : branch.monthlyFee
        : branch.monthlyFee;
  const perOrderFee = billingMode === 'PER_ORDER' ? billingCfg.perOrderFee : 0;
  const commissionEnabled = billingCfg.commissionEnabled;
  const commissionRate = restaurant
    ? billingCfg.commissionRate
    : typeof branch.commissionRate === 'number'
      ? branch.commissionRate
      : 0.01;

  // Apply commission & per-order fee across ALL order channels: Dine-in, Web / Online Storefront, and POS
  const counted = orders.filter(
    (o) =>
      !o.archived &&
      o.branchId === branch.id &&
      o.status !== 'rejected' &&
      o.paymentStatus !== 'refunded'
  );
  const preDiscountSales = counted.reduce((sum, o) => sum + o.preDiscountTotal, 0);
  const dineInSales = counted
    .filter((o) => o.orderType === 'dine_in')
    .reduce((sum, o) => sum + o.preDiscountTotal, 0);
  const posSales = counted
    .filter((o) => o.source === 'pos' && o.orderType !== 'dine_in')
    .reduce((sum, o) => sum + o.preDiscountTotal, 0);
  const webSales = counted
    .filter((o) => o.source !== 'pos' && o.orderType !== 'dine_in')
    .reduce((sum, o) => sum + o.preDiscountTotal, 0);
  const totalDiscountsGiven = counted.reduce((sum, o) => sum + o.discountAmount, 0);
  const finalCollectedSales = counted.reduce((sum, o) => sum + o.finalTotal, 0);
  const orderServiceFee =
    billingMode === 'PER_ORDER'
      ? Math.round(counted.length * perOrderFee * 100) / 100
      : 0;
  const commissionAmount = commissionEnabled
    ? Math.round(preDiscountSales * commissionRate)
    : 0;
  const branchTotal =
    Math.round((fixedBranchFee + orderServiceFee + commissionAmount) * 100) / 100;

  return {
    billingMode,
    fixedBranchFee,
    perOrderFee,
    orderServiceFee,
    commissionEnabled,
    commissionRate,
    countedOrdersCount: counted.length,
    preDiscountSales,
    dineInSales,
    webSales,
    posSales,
    totalDiscountsGiven,
    finalCollectedSales,
    commissionAmount,
    branchTotal,
  };
}
