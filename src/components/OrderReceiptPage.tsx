import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Phone,
  Printer,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import type { Order, OrderStatus, PlatformReceiptSettings, Restaurant } from '../../shared/types.ts';
import {
  apiRequest,
  createRealtimeSocket,
  formatDateTime,
  formatOrderStatusLabel,
  formatPKR,
  formatPaymentChannelLabel,
  formatPaymentMethodLabel,
} from '../lib/api.ts';

interface ReceiptPayload {
  order: Order;
  restaurant: Restaurant | null;
  branch: {
    id: string;
    name: string;
    city: string;
    address: string;
    phone: string;
    lat: number;
    lng: number;
  } | null;
  receiptSettings?: PlatformReceiptSettings;
}

interface OrderReceiptPageProps {
  receiptToken: string;
  onPlaceAnother: (slug: string) => void;
}

export const OrderReceiptPage: React.FC<OrderReceiptPageProps> = ({
  receiptToken,
  onPlaceAnother,
}) => {
  const [data, setData] = useState<ReceiptPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<ReceiptPayload>(`/api/public/receipt/${encodeURIComponent(receiptToken)}`)
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Receipt not found.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const socket = createRealtimeSocket();
    socket.on('connect', () => {
      setLiveConnected(true);
      socket.emit('join:receipt', receiptToken);
    });
    socket.on('disconnect', () => setLiveConnected(false));
    socket.on('order:updated', (updatedOrder: Order) => {
      if (updatedOrder.receiptToken === receiptToken) {
        setData((prev) => (prev ? { ...prev, order: updatedOrder } : prev));
      }
    });

    return () => {
      active = false;
      socket.disconnect();
    };
  }, [receiptToken]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-8 animate-pulse space-y-4">
          <div className="h-6 bg-slate-200 rounded w-1/3" />
          <div className="h-4 bg-slate-200 rounded w-2/3" />
          <div className="h-32 bg-slate-100 rounded" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <XCircle className="w-10 h-10 text-red-600 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-slate-900">Receipt unavailable</h1>
          <p className="text-sm text-slate-600 mt-1">{error || 'Invalid receipt link.'}</p>
          <button
            type="button"
            onClick={() => onPlaceAnother('karachigrill')}
            className="mt-5 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
          >
            Return to Storefront
          </button>
        </div>
      </div>
    );
  }

  const { order, restaurant, branch, receiptSettings } = data;
  const primaryColor = restaurant?.theme.primaryColor || '#ea580c';
  const fontFamily = restaurant?.theme.fontFamily || 'DM Sans';

  const steps: OrderStatus[] =
    order.orderType === 'delivery'
      ? ['received', 'preparing', 'ready', 'out_for_delivery', 'delivered']
      : ['received', 'preparing', 'ready', 'completed'];

  const normalizedStepStatus: OrderStatus =
    order.status === 'accepted'
      ? 'preparing'
      : order.status === 'ready_for_pickup'
        ? 'ready'
        : order.status;
  const currentStepIdx = steps.indexOf(normalizedStepStatus);
  const isRejected = order.status === 'rejected';

  const mapsUrl = branch
    ? `https://www.google.com/maps/search/?api=1&query=${branch.lat},${branch.lng}`
    : null;

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4" style={{ fontFamily: `'${fontFamily}', system-ui, sans-serif` }}>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="max-w-3xl mx-auto"
      >
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-area">
          {/* Top confirmation header */}
          <div
            className="px-6 py-7 text-white"
            style={{ backgroundColor: isRejected ? '#991b1b' : primaryColor }}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                {receiptSettings?.logoUrl && (
                  <img
                    src={receiptSettings.logoUrl}
                    alt="Receipt Logo"
                    className="h-12 w-12 rounded-lg bg-white/95 object-contain p-1 shrink-0"
                  />
                )}
                <div>
                  {receiptSettings?.headerText && (
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-white/85 mb-0.5">
                      {receiptSettings.headerText}
                    </div>
                  )}
                  <div className="text-xs font-medium text-white/80">
                    {restaurant?.name || 'Restaurant'} · {branch?.name} Branch
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight mt-1">
                    {isRejected ? 'Order Cancelled / Rejected' : 'Thank you for your order'}
                  </h1>
                  <p className="text-sm text-white/85 mt-1">
                    {isRejected
                      ? order.rejectionReason || 'Unfortunately the branch could not fulfill this order.'
                      : 'Your order status updates here automatically in real time.'}
                  </p>
                </div>
              </div>
              <div className="text-left sm:text-right">
                <div className="text-xs text-white/75">Order Number</div>
                <div className="text-2xl font-mono font-bold tracking-tight mt-0.5">
                  {order.orderNumber}
                </div>
              </div>
            </div>
          </div>

          {/* Live Status Tracker */}
          <div className="px-6 py-5 border-b border-slate-200 bg-slate-50/70">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                {isRejected ? (
                  <XCircle className="w-4 h-4 text-red-600" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                )}
                <span>Current Status: {formatOrderStatusLabel(order.status)}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span
                  className={`inline-block w-2 h-2 rounded-full ${
                    liveConnected ? 'bg-emerald-600' : 'bg-amber-500'
                  }`}
                />
                <span>{liveConnected ? 'Live updates connected' : 'Reconnecting live updates...'}</span>
              </div>
            </div>

            {!isRejected && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {steps.map((step, idx) => {
                  const done = idx <= currentStepIdx;
                  const active = idx === currentStepIdx;
                  return (
                    <div
                      key={step}
                      className={`px-3 py-2.5 rounded-lg border text-xs transition-colors ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                          : done
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-200 font-medium'
                            : 'bg-white text-slate-400 border-slate-200'
                      }`}
                    >
                      <div className="text-[11px] opacity-75">Step {idx + 1}</div>
                      <div className="mt-0.5 leading-snug">{formatOrderStatusLabel(step)}</div>
                    </div>
                  );
                })}
              </div>
            )}

            {order.estimatedReadyAt && !isRejected && (
              <div className="mt-4 flex items-center gap-2 text-xs text-slate-700">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <span>
                  Estimated {order.orderType === 'pickup' ? 'pickup' : 'ready'} time:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatDateTime(order.estimatedReadyAt)}
                  </strong>{' '}
                  ({order.estimatedPrepMinutes} mins from acceptance)
                </span>
              </div>
            )}
          </div>

          {/* Order Details Grid */}
          <div className="p-6 grid sm:grid-cols-2 gap-6 border-b border-slate-200 text-sm">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-500">Customer & Order Details</div>
              <div className="font-semibold text-slate-900">
                {order.customer.title ? `${order.customer.title} ` : ''}
                {order.customer.fullName}
              </div>
              <div className="text-slate-600">{order.customer.mobile}</div>
              {order.customer.email && <div className="text-slate-600">{order.customer.email}</div>}
              <div className="text-xs text-slate-500 pt-1">
                Placed: <span className="font-mono text-slate-700">{formatDateTime(order.createdAt)}</span>
              </div>
              <div className="text-xs text-slate-500">
                Payment:{' '}
                <span className="font-medium text-slate-900">
                  {formatPaymentMethodLabel(order.paymentMethod)}
                  {order.paymentChannel ? ` (${formatPaymentChannelLabel(order.paymentChannel)})` : ''} —{' '}
                  {order.paymentStatus.toUpperCase()}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-500">
                {order.orderType === 'delivery'
                  ? 'Delivery Destination'
                  : order.orderType === 'pickup'
                    ? 'Pickup Branch'
                    : 'Dine-In Table'}
              </div>
              {order.orderType === 'delivery' ? (
                <>
                  <div className="font-semibold text-slate-900">{order.customer.deliveryArea}</div>
                  <div className="text-slate-600">{order.customer.deliveryAddress}</div>
                  {branch && (
                    <div className="text-xs text-slate-500 pt-1">
                      Fulfilled by {branch.name} Branch · {branch.phone}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="font-semibold text-slate-900">
                    {branch?.name} Branch
                    {order.tableNumber ? ` · Table ${order.tableNumber}` : ''}
                  </div>
                  <div className="text-slate-600 flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 mt-1 shrink-0 text-slate-400" />
                    <span>{branch?.address}</span>
                  </div>
                  {branch?.phone && (
                    <div className="text-slate-600 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{branch.phone}</span>
                    </div>
                  )}
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 underline mt-1"
                    >
                      Get Directions on Google Maps
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Itemized Summary */}
          <div className="p-6">
            <h2 className="text-xs font-semibold text-slate-500 mb-3">Ordered Items</h2>
            <div className="divide-y divide-slate-100 border-b border-slate-200 pb-3">
              {order.items.map((line, idx) => (
                <div key={`${line.itemId}_${idx}`} className="py-2.5 flex justify-between gap-4 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">
                      <span className="font-mono">{line.quantity}×</span> {line.name}
                      {line.variationName ? ` — ${line.variationName}` : ''}
                    </div>
                    {line.addons.length > 0 && (
                      <div className="text-xs text-slate-500 mt-0.5">
                        Add-ons: {line.addons.map((a) => `${a.name} (+${formatPKR(a.price)})`).join(', ')}
                      </div>
                    )}
                    {line.notes && (
                      <div className="text-xs text-slate-500 italic mt-0.5">Note: {line.notes}</div>
                    )}
                  </div>
                  <div className="font-mono font-medium text-slate-900 tabular-nums shrink-0">
                    {formatPKR(line.lineTotal)}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 space-y-1.5 text-sm max-w-xs ml-auto">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatPKR(order.preDiscountTotal)}</span>
              </div>
              {order.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700 font-medium">
                  <span>Discount ({order.discountCode || order.discountName})</span>
                  <span className="font-mono tabular-nums">-{formatPKR(order.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>
                  {order.taxName || 'GST'} ({order.taxRate}%{order.taxInclusive ? ' included' : ''})
                </span>
                <span className="font-mono tabular-nums">{formatPKR(order.taxAmount)}</span>
              </div>
              {order.deliveryCharge > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Charge</span>
                  <span className="font-mono tabular-nums">{formatPKR(order.deliveryCharge)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                <span>Grand Total</span>
                <span className="font-mono tabular-nums">{formatPKR(order.finalTotal)}</span>
              </div>
            </div>
            {(receiptSettings?.footerText || receiptSettings?.reviewQrUrl) && (
              <div className="mt-6 pt-5 border-t border-dashed border-slate-200 flex flex-col items-center gap-3 text-center">
                {receiptSettings?.reviewQrUrl && (
                  <div className="inline-flex flex-col items-center gap-2 px-4 py-3 rounded-xl border border-slate-200 bg-slate-50">
                    <img
                      src={receiptSettings.reviewQrUrl}
                      alt="Receipt QR Code"
                      className="w-24 h-24 object-contain rounded bg-white p-1 border border-slate-200"
                    />
                    {receiptSettings.reviewQrDescription && (
                      <p className="text-xs font-medium text-slate-700 max-w-[240px]">
                        {receiptSettings.reviewQrDescription}
                      </p>
                    )}
                  </div>
                )}
                {receiptSettings?.footerText && (
                  <div className="text-xs text-slate-500">{receiptSettings.footerText}</div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Printer className="w-4 h-4" />
            Print Receipt
          </button>
          <button
            type="button"
            onClick={() => onPlaceAnother(restaurant?.slug || 'karachigrill')}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white rounded-lg hover:opacity-95"
            style={{ backgroundColor: primaryColor }}
          >
            <ShoppingBag className="w-4 h-4" />
            Place another order
          </button>
        </div>
      </motion.div>
    </div>
  );
};
