import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  Minus,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Search,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  Utensils,
  XCircle,
} from 'lucide-react';
import type {
  DeliveryLocation,
  DiscountRule,
  DineInTable,
  Order,
  OrderType,
  PaymentChannel,
  PosCategory,
  PosMenuItem,
} from '../../shared/types.ts';
import { apiRequest, formatPKR } from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';

interface PosCartItem {
  key: string;
  item: PosMenuItem;
  variationId?: string;
  variationName?: string;
  unitPrice: number;
  quantity: number;
}

interface PosQuoteResult {
  preDiscountTotal: number;
  discountName?: string;
  discountCode?: string;
  discountAmount: number;
  deliveryCharge: number;
  taxName: string;
  taxRate: number;
  taxInclusive: boolean;
  taxAmount: number;
  finalTotal: number;
  couponError?: string;
}

interface PosTerminalProps {
  restaurantName: string;
  branchName: string;
  branchDeliveryCharge: number;
  taxName: string;
  taxRate: number;
  codTaxRate: number;
  onlineTaxRate: number;
  taxInclusive: boolean;
  shiftOpen: boolean;
  shiftClosed: boolean;
  requireOpeningCash?: boolean;
  posCategories: PosCategory[];
  posMenuItems: PosMenuItem[];
  posDiscounts: DiscountRule[];
  deliveryLocations: DeliveryLocation[];
  tables?: DineInTable[];
  onOrderCreatedAndPrint: (order: Order) => Promise<void>;
  onFlash: (text: string, tone?: 'info' | 'error') => void;
}

export const PosTerminal: React.FC<PosTerminalProps> = ({
  restaurantName,
  branchName,
  branchDeliveryCharge,
  taxName,
  taxRate,
  codTaxRate,
  onlineTaxRate,
  taxInclusive,
  shiftOpen,
  shiftClosed,
  requireOpeningCash = true,
  posCategories,
  posMenuItems,
  posDiscounts,
  deliveryLocations,
  tables,
  onOrderCreatedAndPrint,
  onFlash,
}) => {
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [selectedCatId, setSelectedCatId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVarByItem, setSelectedVarByItem] = useState<Record<string, string>>({});
  const [cart, setCart] = useState<PosCartItem[]>([]);

  // Checkout & customer fields
  const [tableNumber, setTableNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [deliveryLocationId, setDeliveryLocationId] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  // Coupon & Payment
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState('');
  const [paymentChannel, setPaymentChannel] = useState<PaymentChannel>('cash');
  const [cashTenderedStr, setCashTenderedStr] = useState('');

  // Quote & submission state
  const [quote, setQuote] = useState<PosQuoteResult | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastOrder, setLastOrder] = useState<Order | null>(null);

  // Enforce valid payment channel when switching order types
  useEffect(() => {
    if (orderType === 'delivery') {
      if (paymentChannel !== 'cash' && paymentChannel !== 'bank_transfer') {
        setPaymentChannel('cash');
      }
    } else {
      if (paymentChannel === 'bank_transfer') {
        setPaymentChannel('cash');
      }
    }
  }, [orderType, paymentChannel]);

  // Default first variation selection cleanly
  useEffect(() => {
    setSelectedVarByItem((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const item of posMenuItems) {
        if (item.variations.length > 0 && !next[item.id]) {
          next[item.id] = item.variations[0].id;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [posMenuItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posMenuItems.filter((item) => {
      if (selectedCatId !== 'all' && item.categoryId !== selectedCatId) return false;
      if (q && !item.name.toLowerCase().includes(q) && !(item.description || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [posMenuItems, selectedCatId, searchQuery]);

  const getItemActiveVariation = (item: PosMenuItem) => {
    if (item.variations.length === 0) return undefined;
    const chosenId = selectedVarByItem[item.id] || item.variations[0].id;
    return item.variations.find((v) => v.id === chosenId) || item.variations[0];
  };

  const getCartQuantity = (itemId: string, variationId?: string) => {
    const key = `${itemId}::${variationId || 'base'}`;
    return cart.find((c) => c.key === key)?.quantity || 0;
  };

  const updateCartItemQty = (item: PosMenuItem, delta: number, explicitVarId?: string) => {
    const activeVar =
      explicitVarId && item.variations.length > 0
        ? item.variations.find((v) => v.id === explicitVarId) || item.variations[0]
        : getItemActiveVariation(item);
    const variationId = activeVar?.id;
    const variationName = activeVar?.name;
    const unitPrice = activeVar ? activeVar.price : item.basePrice;
    const key = `${item.id}::${variationId || 'base'}`;

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx === -1) {
        if (delta <= 0) return prev;
        return [
          ...prev,
          {
            key,
            item,
            variationId,
            variationName,
            unitPrice,
            quantity: delta,
          },
        ];
      }
      const nextQty = prev[idx].quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((c) => c.key !== key);
      }
      return prev.map((c, i) => (i === idx ? { ...c, quantity: nextQty } : c));
    });
  };

  // Authoritative server-side quote whenever cart or pricing inputs change
  useEffect(() => {
    if (cart.length === 0) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setQuoting(true);
      try {
        const res = await apiRequest<{ quote: PosQuoteResult }>('/api/manager/pos/quote', {
          method: 'POST',
          body: {
            orderType,
            paymentChannel,
            deliveryLocationId: orderType === 'delivery' ? deliveryLocationId || undefined : undefined,
            couponCode: appliedCoupon || undefined,
            customerMobile: customerMobile.trim() || undefined,
            items: cart.map((c) => ({
              itemId: c.item.id,
              variationId: c.variationId,
              quantity: c.quantity,
            })),
          },
        });
        if (!cancelled) setQuote(res.quote);
      } catch {
        if (!cancelled) setQuote(null);
      } finally {
        if (!cancelled) setQuoting(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cart, orderType, paymentChannel, deliveryLocationId, appliedCoupon, customerMobile]);

  const localSubtotal = useMemo(
    () => cart.reduce((sum, c) => sum + c.unitPrice * c.quantity, 0),
    [cart]
  );

  const displaySubtotal = quote?.preDiscountTotal ?? localSubtotal;
  const displayDiscount = quote?.discountAmount ?? 0;
  const selectedLoc = deliveryLocations.find((l) => l.id === deliveryLocationId);
  const effectiveDeliveryFee =
    orderType === 'delivery'
      ? (quote?.deliveryCharge ?? selectedLoc?.deliveryCharge ?? branchDeliveryCharge)
      : 0;
  const activeTaxRate =
    paymentChannel === 'cash' ? codTaxRate : onlineTaxRate;
  const netFood = Math.max(0, displaySubtotal - (quote?.discountName && quote.deliveryCharge === 0 && orderType === 'delivery' ? 0 : displayDiscount));
  const fallbackTax = taxInclusive
    ? Math.round(netFood - netFood / (1 + activeTaxRate / 100))
    : Math.round((netFood * activeTaxRate) / 100);
  const displayTax = quote?.taxAmount ?? fallbackTax;
  const displayFinalTotal =
    quote?.finalTotal ?? (taxInclusive ? netFood + effectiveDeliveryFee : netFood + displayTax + effectiveDeliveryFee);

  const parsedTendered = cashTenderedStr.trim() === '' ? null : Number(cashTenderedStr);
  const changeDue =
    paymentChannel === 'cash' && orderType !== 'delivery' && parsedTendered !== null && !Number.isNaN(parsedTendered)
      ? Math.max(0, Math.round(parsedTendered - displayFinalTotal))
      : 0;
  const cashShort =
    paymentChannel === 'cash' &&
    orderType !== 'delivery' &&
    parsedTendered !== null &&
    !Number.isNaN(parsedTendered) &&
    parsedTendered < displayFinalTotal;

  const activePosCoupons = posDiscounts.filter((d) => Boolean(d.couponCode));

  const posNeedsOpeningCash = !shiftOpen && !shiftClosed && requireOpeningCash !== false;
  const canSubmitPos = !shiftClosed && (shiftOpen || requireOpeningCash === false);

  const handleConfirmOrder = async () => {
    if (!canSubmitPos) {
      onFlash(
        shiftClosed
          ? 'Daily branch shift is closed and locked for today.'
          : 'Open the daily branch shift before taking POS orders.',
        'error'
      );
      return;
    }
    if (cart.length === 0) {
      onFlash('Add at least one item to the POS cart.', 'error');
      return;
    }
    if (orderType === 'delivery') {
      if (customerName.trim().length < 2) {
        onFlash('Customer name is required for Delivery orders.', 'error');
        return;
      }
      if (customerMobile.trim().length < 7) {
        onFlash('Customer phone number is required for Delivery orders.', 'error');
        return;
      }
      if (deliveryAddress.trim().length < 5) {
        onFlash('Full delivery address is required for Delivery orders.', 'error');
        return;
      }
    }
    if (cashShort) {
      onFlash('Cash received is less than the final order total.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const cashTenderedPayload =
        paymentChannel === 'cash' && orderType !== 'delivery'
          ? parsedTendered !== null && !Number.isNaN(parsedTendered)
            ? Math.round(parsedTendered)
            : displayFinalTotal
          : undefined;

      const res = await apiRequest<{ order: Order }>('/api/manager/pos/orders', {
        method: 'POST',
        body: {
          orderType,
          tableNumber: orderType === 'dine_in' && tableNumber.trim() ? tableNumber.trim() : undefined,
          paymentChannel,
          cashTendered: cashTenderedPayload,
          deliveryLocationId: orderType === 'delivery' && deliveryLocationId ? deliveryLocationId : undefined,
          couponCode: appliedCoupon || undefined,
          customer: {
            fullName: customerName.trim() || undefined,
            mobile: customerMobile.trim() || undefined,
            deliveryArea: selectedLoc?.areaName || undefined,
            deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() : undefined,
            notes: orderNotes.trim() || undefined,
          },
          items: cart.map((c) => ({
            itemId: c.item.id,
            variationId: c.variationId,
            quantity: c.quantity,
          })),
        },
      });

      setLastOrder(res.order);
      setCart([]);
      setCustomerName('');
      setCustomerMobile('');
      setDeliveryAddress('');
      setDeliveryLocationId('');
      setTableNumber('');
      setOrderNotes('');
      setCashTenderedStr('');
      setAppliedCoupon('');
      setCouponInput('');

      onFlash(`POS Order ${res.order.orderNumber} confirmed.`);
      await onOrderCreatedAndPrint(res.order);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to place POS order.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {(shiftClosed || posNeedsOpeningCash) && (
        <div className="p-4 rounded-[20px] border border-[var(--console-warning-border)] bg-[var(--console-warning-soft)] text-[var(--console-warning-text)] text-xs flex items-center justify-between gap-3">
          <span>
            {shiftClosed
              ? 'Daily branch shift is closed and locked for today. POS order creation resumes on the next business date.'
              : 'Branch opening cash has not been entered yet. Open today’s shift from the Dashboard or Opening Shift banner before placing POS orders.'}
          </span>
        </div>
      )}

      {lastOrder && (
        <div className={`${CONSOLE_UI.cardSm} p-3.5 border-[var(--console-success-border)] bg-[var(--console-success-soft)] flex flex-wrap items-center justify-between gap-3`}>
          <div className="flex items-center gap-2.5 text-xs">
            <CheckCircle2 className="w-4 h-4 text-[var(--console-success-text)] shrink-0" />
            <div>
              <span className="font-semibold text-[var(--console-text)]">
                Order {lastOrder.orderNumber} created
              </span>
              <span className="text-[var(--console-muted)] ml-2">
                {lastOrder.orderType.replace('_', ' ')} · {formatPKR(lastOrder.finalTotal)}
                {typeof lastOrder.changeDue === 'number' && lastOrder.changeDue > 0
                  ? ` · Change: ${formatPKR(lastOrder.changeDue)}`
                  : ''}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOrderCreatedAndPrint(lastOrder)}
              className={`h-8 px-3 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${CONSOLE_UI.btnSecondary}`}
            >
              <Printer className="w-3.5 h-3.5" /> Reprint KOT & Receipt
            </button>
            <button
              type="button"
              onClick={() => setLastOrder(null)}
              className="p-1.5 text-[var(--console-muted)] hover:text-[var(--console-text)]"
              aria-label="Dismiss"
            >
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left & Center: Order Type Switcher + POS Categories + Larger Menu Grid */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          {/* Top Bar: Order Type Selector + Search */}
          <div className={`${CONSOLE_UI.cardSm} p-4 flex flex-wrap items-center justify-between gap-3`}>
            <div className="flex items-center gap-1.5 p-1 rounded-[16px] bg-[#FAF8F5] border border-[var(--console-glass-border)]">
              <button
                type="button"
                onClick={() => setOrderType('dine_in')}
                className={`h-10 px-4 text-xs font-semibold rounded-[12px] inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                  orderType === 'dine_in'
                    ? 'bg-[var(--console-accent)] text-white shadow-[0_8px_20px_var(--console-accent-glow)]'
                    : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                }`}
              >
                <Utensils className="w-3.5 h-3.5" /> Dine-in
              </button>
              <button
                type="button"
                onClick={() => setOrderType('pickup')}
                className={`h-10 px-4 text-xs font-semibold rounded-[12px] inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                  orderType === 'pickup'
                    ? 'bg-[var(--console-accent)] text-white shadow-[0_8px_20px_var(--console-accent-glow)]'
                    : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" /> Takeaway
              </button>
              <button
                type="button"
                onClick={() => setOrderType('delivery')}
                className={`h-10 px-4 text-xs font-semibold rounded-[12px] inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                  orderType === 'delivery'
                    ? 'bg-[var(--console-accent)] text-white shadow-[0_8px_20px_var(--console-accent-glow)]'
                    : 'text-[var(--console-muted)] hover:text-[var(--console-text)]'
                }`}
              >
                <Truck className="w-3.5 h-3.5" /> Delivery
              </button>
            </div>

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-4 h-4 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search POS items..."
                className={`w-full h-10 pl-9 pr-3 text-xs ${CONSOLE_UI.input}`}
              />
            </div>
          </div>

          {/* POS Category Tiles */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCatId('all')}
              className={`h-10 px-4 text-xs font-semibold rounded-[14px] border transition-all whitespace-nowrap shrink-0 ${
                selectedCatId === 'all'
                  ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                  : 'bg-[var(--console-glass)] border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)]'
              }`}
            >
              All Categories ({posMenuItems.length})
            </button>
            {posCategories.map((cat) => {
              const count = posMenuItems.filter((m) => m.categoryId === cat.id).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCatId(cat.id)}
                  className={`h-10 px-4 text-xs font-semibold rounded-[14px] border transition-all whitespace-nowrap shrink-0 ${
                    selectedCatId === cat.id
                      ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                      : 'bg-[var(--console-glass)] border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)]'
                  }`}
                >
                  {cat.name} · {count}
                </button>
              );
            })}
          </div>

          {/* POS Menu Product Grid */}
          {posMenuItems.length === 0 ? (
            <div className={`${CONSOLE_UI.cardSm} p-8 text-center text-sm text-[var(--console-muted)]`}>
              No POS menu items configured yet. The Restaurant Boss can add dedicated POS categories and items in the Boss Panel under POS Management.
            </div>
          ) : filteredItems.length === 0 ? (
            <div className={`${CONSOLE_UI.cardSm} p-8 text-center text-sm text-[var(--console-muted)]`}>
              No POS items match your filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredItems.map((item) => {
                const activeVar = getItemActiveVariation(item);
                const price = activeVar ? activeVar.price : item.basePrice;
                const qtyInCart = getCartQuantity(item.id, activeVar?.id);
                const catName =
                  posCategories.find((c) => c.id === item.categoryId)?.name || 'POS Item';

                return (
                  <div
                    key={item.id}
                    className={`${CONSOLE_UI.cardSm} p-4 flex flex-col justify-between gap-3 transition-colors ${
                      qtyInCart > 0
                        ? 'border-[var(--console-accent)] bg-[#FFF8F4]'
                        : 'hover:bg-[var(--console-glass-hover)]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[11px] text-[var(--console-muted)]">
                          {catName}
                        </span>
                        {item.dealId && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-[var(--console-accent-soft)] text-[var(--console-accent)]">
                            Deal
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-[var(--console-text)] leading-snug">
                        {item.name}
                      </h4>
                      {item.description && (
                        <p className="text-xs text-[var(--console-muted)] mt-1 line-clamp-2">
                          {item.description}
                        </p>
                      )}
                      {item.variations.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {item.variations.map((v) => {
                            const selected = activeVar?.id === v.id;
                            return (
                              <button
                                key={v.id}
                                type="button"
                                onClick={() =>
                                  setSelectedVarByItem((prev) => ({
                                    ...prev,
                                    [item.id]: v.id,
                                  }))
                                }
                                className={`px-2.5 py-1 text-[11px] font-medium rounded-[10px] border transition-all whitespace-nowrap shrink-0 ${
                                  selected
                                    ? 'bg-[var(--console-accent)] text-white border-[var(--console-accent)]'
                                    : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)]'
                                }`}
                              >
                                {v.name} · {formatPKR(v.price)}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--console-divider)]">
                      <span className="text-base font-bold font-mono tabular-nums text-[var(--console-text)]">
                        {formatPKR(price)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {qtyInCart > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => updateCartItemQty(item, -1)}
                              className="w-9 h-9 rounded-[12px] border border-[var(--console-glass-border)] bg-[var(--console-surface)] hover:bg-[var(--console-glass-hover)] text-[var(--console-text)] inline-flex items-center justify-center"
                              aria-label={`Remove one ${item.name}`}
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="w-7 text-center text-sm font-bold font-mono tabular-nums">
                              {qtyInCart}
                            </span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => updateCartItemQty(item, 1)}
                          className={`h-9 px-3 rounded-[12px] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${CONSOLE_UI.btnPrimary}`}
                        >
                          <Plus className="w-3.5 h-3.5" /> Add
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Panel: Cart, Discounts, Customer Info & Payment */}
        <div className={`lg:col-span-5 xl:col-span-4 ${CONSOLE_UI.cardSm} p-4 sm:p-5 space-y-4 lg:sticky lg:top-20`}>
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--console-divider)]">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[var(--console-accent)]" />
                POS Ticket · {orderType.replace('_', ' ')}
              </h3>
              <p className="text-[11px] text-[var(--console-muted)]">
                {restaurantName} · {branchName}
              </p>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-xs text-[var(--console-danger-text)] hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear
              </button>
            )}
          </div>

          {/* Cart Items */}
          <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
            {cart.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--console-muted)]">
                Tap items on the left to build a POS order.
              </div>
            ) : (
              cart.map((c) => (
                <div
                  key={c.key}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-[14px] bg-[#FAF8F5] border border-[var(--console-glass-border)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{c.item.name}</div>
                    <div className="text-[11px] text-[var(--console-muted)] font-mono tabular-nums">
                      {c.variationName ? `${c.variationName} · ` : ''}
                      {formatPKR(c.unitPrice)} each
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateCartItemQty(c.item, -1, c.variationId)}
                      className="w-7 h-7 rounded-[10px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)] inline-flex items-center justify-center"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-5 text-center text-xs font-bold font-mono tabular-nums">
                      {c.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartItemQty(c.item, 1, c.variationId)}
                      className="w-7 h-7 rounded-[10px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)] inline-flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-16 text-right text-xs font-semibold font-mono tabular-nums">
                      {formatPKR(c.unitPrice * c.quantity)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Conditional Customer Fields by Order Type */}
          <div className="space-y-2.5 pt-2 border-t border-[var(--console-divider)]">
            <div className="text-xs font-semibold text-[var(--console-muted)]">
              {orderType === 'dine_in'
                ? 'Dine-in Guest Details (Optional)'
                : orderType === 'pickup'
                  ? 'Takeaway Customer (Optional)'
                  : 'Delivery Customer Details (Required)'}
            </div>

            {orderType === 'dine_in' && (
              <div className="grid grid-cols-2 gap-2">
                {tables && tables.length > 0 ? (
                  <select
                    value={tableNumber}
                    onChange={(e) => setTableNumber(e.target.value)}
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  >
                    <option value="">Table # (optional)</option>
                    {tables.map((t) => (
                      <option key={t.id} value={t.tableNumber}>
                        Table {t.tableNumber} ({t.seats} seats)
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={tableNumber}
                    onChange={(e) => setTableNumber(e.target.value)}
                    placeholder="Table # (optional)"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                )}
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Guest (Walk-in default)"
                  className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                />
              </div>
            )}

            {orderType === 'pickup' && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Name (optional)"
                  className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                />
                <input
                  type="text"
                  value={customerMobile}
                  onChange={(e) => setCustomerMobile(e.target.value)}
                  placeholder="Phone (optional)"
                  className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                />
              </div>
            )}

            {orderType === 'delivery' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer Name *"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                  <input
                    type="text"
                    required
                    value={customerMobile}
                    onChange={(e) => setCustomerMobile(e.target.value)}
                    placeholder="Phone * (03xx...)"
                    className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  />
                </div>
                {deliveryLocations.length > 0 && (
                  <select
                    value={deliveryLocationId}
                    onChange={(e) => setDeliveryLocationId(e.target.value)}
                    className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                  >
                    <option value="">
                      Default Branch Delivery ({formatPKR(branchDeliveryCharge)})
                    </option>
                    {deliveryLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.areaName} ({formatPKR(loc.deliveryCharge ?? branchDeliveryCharge)})
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  required
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="Complete Delivery Address *"
                  className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
                />
              </div>
            )}

            <input
              type="text"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Kitchen note (optional)"
              className={`w-full h-9 px-3 text-xs ${CONSOLE_UI.input}`}
            />
          </div>

          {/* POS Discount / Coupon */}
          <div className="space-y-1.5 pt-2 border-t border-[var(--console-divider)]">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Tag className="w-3.5 h-3.5 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="POS coupon code"
                  className={`w-full h-9 pl-8 pr-3 text-xs font-mono ${CONSOLE_UI.input}`}
                />
              </div>
              {appliedCoupon ? (
                <button
                  type="button"
                  onClick={() => {
                    setAppliedCoupon('');
                    setCouponInput('');
                  }}
                  className={`h-9 px-3 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
                >
                  Clear
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAppliedCoupon(couponInput.trim().toUpperCase())}
                  disabled={!couponInput.trim() || cart.length === 0}
                  className={`h-9 px-3 text-xs font-semibold ${CONSOLE_UI.btnSecondary} disabled:opacity-50`}
                >
                  Apply
                </button>
              )}
            </div>
            {activePosCoupons.length > 0 && !appliedCoupon && (
              <div className="flex flex-wrap gap-1.5 text-[11px] text-[var(--console-muted)]">
                <span>Available:</span>
                {activePosCoupons.slice(0, 4).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setCouponInput(d.couponCode || '');
                      setAppliedCoupon(d.couponCode || '');
                    }}
                    className="underline hover:text-[var(--console-accent)] font-mono"
                  >
                    {d.couponCode}
                  </button>
                ))}
              </div>
            )}
            {quote?.couponError && (
              <p className="text-[11px] text-[var(--console-danger-text)]">{quote.couponError}</p>
            )}
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-2.5 pt-2 border-t border-[var(--console-divider)]">
            <div className="text-xs font-semibold text-[var(--console-muted)]">Payment Method</div>
            {orderType === 'delivery' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentChannel('cash')}
                  className={`h-10 px-3 rounded-[14px] border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                    paymentChannel === 'cash'
                      ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                      : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)]'
                  }`}
                >
                  <Banknote className="w-4 h-4" /> Cash on Delivery
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentChannel('bank_transfer')}
                  className={`h-10 px-3 rounded-[14px] border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                    paymentChannel === 'bank_transfer'
                      ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                      : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)]'
                  }`}
                >
                  <CreditCard className="w-4 h-4" /> Online Bank Transfer
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentChannel('cash')}
                  className={`h-10 px-2.5 rounded-[14px] border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                    paymentChannel === 'cash'
                      ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                      : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)]'
                  }`}
                >
                  <Banknote className="w-4 h-4" /> Cash
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentChannel('card')}
                  className={`h-10 px-2.5 rounded-[14px] border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                    paymentChannel === 'card'
                      ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                      : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)]'
                  }`}
                >
                  <CreditCard className="w-4 h-4" /> Card
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentChannel('qr')}
                  className={`h-10 px-2.5 rounded-[14px] border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                    paymentChannel === 'qr'
                      ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent)] text-[var(--console-accent)]'
                      : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)]'
                  }`}
                >
                  <QrCode className="w-4 h-4" /> QR
                </button>
              </div>
            )}

            {paymentChannel === 'cash' && orderType !== 'delivery' && (
              <div className="p-3 rounded-[16px] bg-[var(--console-surface)] border border-[var(--console-glass-border)] space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label className="text-[var(--console-muted)]">Cash Received (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    value={cashTenderedStr}
                    onChange={(e) => setCashTenderedStr(e.target.value)}
                    placeholder={String(displayFinalTotal)}
                    className={`w-32 h-8 px-2.5 text-right font-mono tabular-nums text-xs ${CONSOLE_UI.input}`}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[displayFinalTotal, Math.ceil(displayFinalTotal / 500) * 500, Math.ceil(displayFinalTotal / 1000) * 1000, 5000]
                    .filter((val, idx, arr) => val > 0 && arr.indexOf(val) === idx)
                    .map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setCashTenderedStr(String(amt))}
                        className="px-2 py-1 rounded-[10px] bg-[var(--console-glass)] hover:bg-[var(--console-glass-hover)] border border-[var(--console-glass-border)] text-[11px] font-mono tabular-nums"
                      >
                        {amt === displayFinalTotal ? 'Exact' : amt.toLocaleString()}
                      </button>
                    ))}
                </div>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--console-divider)]">
                  <span className="text-[var(--console-muted)]">Change to Return</span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      cashShort ? 'text-[var(--console-danger-text)]' : 'text-[var(--console-success-text)]'
                    }`}
                  >
                    {cashShort
                      ? `Short ${formatPKR(displayFinalTotal - (parsedTendered || 0))}`
                      : formatPKR(changeDue)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Totals Breakdown & Submit */}
          <div className="space-y-1.5 pt-2 border-t border-[var(--console-divider)] text-xs">
            <div className="flex justify-between text-[var(--console-muted)]">
              <span>Items Subtotal</span>
              <span className="font-mono tabular-nums">{formatPKR(displaySubtotal)}</span>
            </div>
            {displayDiscount > 0 && (
              <div className="flex justify-between text-[var(--console-success-text)]">
                <span>Discount ({quote?.discountName || appliedCoupon})</span>
                <span className="font-mono tabular-nums">- {formatPKR(displayDiscount)}</span>
              </div>
            )}
            {orderType === 'delivery' && (
              <div className="flex justify-between text-[var(--console-muted)]">
                <span>Delivery Fee</span>
                <span className="font-mono tabular-nums">{formatPKR(effectiveDeliveryFee)}</span>
              </div>
            )}
            <div className="flex justify-between text-[var(--console-muted)]">
              <span>
                {quote?.taxName || taxName} ({quote?.taxRate ?? activeTaxRate}%
                {(quote?.taxInclusive ?? taxInclusive) ? ' incl.' : ''})
              </span>
              <span className="font-mono tabular-nums">{formatPKR(displayTax)}</span>
            </div>
            <div className="flex justify-between items-baseline pt-2 border-t border-[var(--console-divider)] text-base font-bold">
              <span>Final Total {quoting ? '·' : ''}</span>
              <span className="font-mono tabular-nums text-[var(--console-accent)]">
                {formatPKR(displayFinalTotal)}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || cart.length === 0 || !canSubmitPos || cashShort}
            onClick={handleConfirmOrder}
            className={`w-full h-11 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
          >
            <Printer className="w-4 h-4" />
            {submitting ? 'Confirming POS Order...' : 'Confirm Order & Print'}
          </button>
        </div>
      </div>
    </div>
  );
};
