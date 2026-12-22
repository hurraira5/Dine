import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Receipt,
  Store,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { OrderDetailPayload } from '../../shared/types.ts';
import {
  apiRequest,
  formatDateTime,
  formatOrderStatusLabel,
  formatPKR,
  formatPaymentMethodLabel,
} from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';

export const OrderNumberLink: React.FC<{
  orderId: string;
  orderNumber: string;
  onSelect: (orderId: string) => void;
  className?: string;
}> = ({ orderId, orderNumber, onSelect, className = '' }) => (
  <button
    type="button"
    onClick={() => onSelect(orderId)}
    title={`View full customer & order details for ${orderNumber}`}
    className={`font-mono font-bold text-[var(--console-accent)] hover:text-[var(--console-accent-hover)] underline decoration-[var(--console-accent-border)] underline-offset-2 hover:decoration-[var(--console-accent)] cursor-pointer transition-colors ${className}`}
  >
    {orderNumber}
  </button>
);

export const OrderDetailModal: React.FC<{
  orderId: string | null;
  onClose: () => void;
}> = ({ orderId, onClose }) => {
  const [detail, setDetail] = useState<OrderDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedUuid, setCopiedUuid] = useState(false);

  useEffect(() => {
    if (!orderId) {
      setDetail(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiRequest<OrderDetailPayload>(`/api/orders/${encodeURIComponent(orderId)}/detail`)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load order details.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  const ord = detail?.order;

  return (
    <AnimatePresence>
      {orderId && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className={`console-theme ${CONSOLE_UI.modalOverlay}`}
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className={`${CONSOLE_UI.modalCard} max-w-2xl w-full overflow-hidden my-auto`}
          >
            {/* Header */}
            <div className="bg-[var(--console-sub-surface)] text-[var(--console-text)] px-6 py-4 flex items-center justify-between border-b border-[var(--console-glass-border)]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[12px] bg-[var(--console-accent)] flex items-center justify-center shrink-0 shadow-[0_6px_18px_var(--console-accent-glow)]">
                  <Receipt className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--console-accent)] font-semibold">
                    Order & Customer Record
                  </div>
                  <h3 className="text-base font-mono font-bold truncate text-[var(--console-text)]">
                    {ord ? ord.orderNumber : orderId}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-[12px] text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)] transition-colors"
                aria-label="Close order details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 max-h-[78vh] overflow-y-auto space-y-5 text-sm">
              {loading && (
                <div className="py-12 flex items-center justify-center gap-2 text-[var(--console-muted)] text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--console-accent)]" />
                  Loading customer & order snapshot...
                </div>
              )}

              {error && (
                <div className={`p-4 rounded-[20px] text-xs font-medium ${CONSOLE_UI.badgeDanger}`}>
                  {error}
                </div>
              )}

              {!loading && ord && detail && (
                <>
                  {/* Restaurant / Branch & Order Summary Bar */}
                  <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 ${CONSOLE_UI.subSurface} p-4`}>
                    <div>
                      <div className="text-[11px] text-[var(--console-muted)] font-medium">
                        Restaurant
                      </div>
                      <div className="font-semibold text-[var(--console-text)] mt-0.5 flex items-center gap-1">
                        <Store className="w-3.5 h-3.5 text-[var(--console-accent)] shrink-0" />
                        <span className="truncate">{detail.restaurantName}</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--console-muted)] font-medium">Branch</div>
                      <div className="font-semibold text-[var(--console-text)] mt-0.5 truncate">
                        {detail.branchName}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--console-muted)] font-medium">
                        Order Status
                      </div>
                      <div className="font-semibold text-[var(--console-accent)] mt-0.5">
                        {formatOrderStatusLabel(ord.status)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--console-muted)] font-medium">
                        Placed At
                      </div>
                      <div className="font-medium text-[var(--console-text)]/85 text-xs mt-0.5">
                        {formatDateTime(ord.createdAt)}
                      </div>
                    </div>
                  </div>

                  {/* Super Admin Exclusive 36-char Order Transaction UUID */}
                  {ord.transactionUuid && (
                    <div className={`${CONSOLE_UI.subSurface} px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-[var(--console-accent-border)]`}>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[var(--console-accent)] flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5" />
                          Transaction UUID (Super Admin Only)
                        </div>
                        <div className="font-mono text-xs font-bold text-[var(--console-text)] break-all mt-0.5 tabular-nums">
                          {ord.transactionUuid}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(ord.transactionUuid || '');
                          setCopiedUuid(true);
                          setTimeout(() => setCopiedUuid(false), 1800);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold shrink-0 whitespace-nowrap ${CONSOLE_UI.btnSecondary}`}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedUuid ? 'Copied' : 'Copy UUID'}
                      </button>
                    </div>
                  )}

                  {/* Full Customer Information Card */}
                  <div className={`${CONSOLE_UI.subSurface} p-4 space-y-3`}>
                    <div className="flex items-center justify-between border-b border-[var(--console-divider)] pb-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--console-text)] flex items-center gap-1.5">
                        <UserIcon className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                        Customer Information
                      </span>
                      <span
                        className={`text-[11px] font-semibold uppercase px-2 py-0.5 rounded-[10px] ${CONSOLE_UI.badgeAccent}`}
                      >
                        {ord.orderType.replace('_', ' ')}
                        {ord.tableNumber ? ` · Table ${ord.tableNumber}` : ''}
                      </span>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-[var(--console-muted)] block">Full Name</span>
                        <span className="font-bold text-[var(--console-text)] text-sm">
                          {ord.customer.title ? `${ord.customer.title} ` : ''}
                          {ord.customer.fullName}
                        </span>
                      </div>
                      <div>
                        <span className="text-[var(--console-muted)] block">Primary Mobile</span>
                        <span className="font-mono font-semibold text-[var(--console-text)] inline-flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3 text-[var(--console-accent)]" />
                          {ord.customer.mobile}
                        </span>
                      </div>
                      {ord.customer.altMobile && (
                        <div>
                          <span className="text-[var(--console-muted)] block">Alternate Mobile</span>
                          <span className="font-mono text-[var(--console-text)]/85">
                            {ord.customer.altMobile}
                          </span>
                        </div>
                      )}
                      {ord.customer.email && (
                        <div>
                          <span className="text-[var(--console-muted)] block">Email Address</span>
                          <span className="text-[var(--console-text)]/85 inline-flex items-center gap-1">
                            <Mail className="w-3 h-3 text-[var(--console-muted)]" />
                            {ord.customer.email}
                          </span>
                        </div>
                      )}
                      {(ord.customer.deliveryArea || ord.customer.deliveryAddress) && (
                        <div className="sm:col-span-2 bg-[var(--console-accent-soft)] border border-[var(--console-accent-border)] rounded-[16px] p-2.5">
                          <span className="text-[11px] font-semibold text-[var(--console-accent)] flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" />
                            Delivery Destination
                          </span>
                          {ord.customer.deliveryArea && (
                            <div className="font-semibold text-[var(--console-text)] mt-0.5">
                              Zone: {ord.customer.deliveryArea}
                            </div>
                          )}
                          {ord.customer.deliveryAddress && (
                            <div className="text-[var(--console-text)]/85 mt-0.5">
                              {ord.customer.deliveryAddress}
                            </div>
                          )}
                        </div>
                      )}
                      {ord.customer.notes && (
                        <div className={`sm:col-span-2 ${CONSOLE_UI.subSurface} rounded-[16px] p-2.5`}>
                          <span className="text-[11px] font-semibold text-[var(--console-muted)] block">
                            Customer Instructions / Notes
                          </span>
                          <span className="text-[var(--console-text)] font-medium">
                            {ord.customer.notes}
                          </span>
                        </div>
                      )}
                      {ord.customer.changeRequest && ord.customer.changeRequest > 0 ? (
                        <div>
                          <span className="text-[var(--console-muted)] block">
                            COD Change Requested
                          </span>
                          <span className="font-mono font-semibold text-[var(--console-text)]">
                            {formatPKR(ord.customer.changeRequest)}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Items Breakdown + Pricing */}
                  <div className={`${CONSOLE_UI.subSurface} overflow-hidden`}>
                    <div className="px-4 py-2.5 bg-[var(--console-glass)] border-b border-[var(--console-divider)] flex items-center justify-between text-xs">
                      <span className="font-bold text-[var(--console-text)]">Ordered Items</span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--console-text)]/85">
                        <CreditCard className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                        {formatPaymentMethodLabel(ord.paymentMethod)} ({ord.paymentStatus.toUpperCase()})
                      </span>
                    </div>
                    <div className="divide-y divide-[var(--console-divider)] px-4">
                      {ord.items.map((item, idx) => (
                        <div
                          key={`${item.itemId}_${idx}`}
                          className="py-2.5 flex justify-between gap-3 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-[var(--console-text)]">
                              {item.quantity}x {item.name}
                              {item.variationName ? ` (${item.variationName})` : ''}
                            </div>
                            {item.addons.length > 0 && (
                              <div className="text-[11px] text-[var(--console-muted)]">
                                +{' '}
                                {item.addons
                                  .map((a) => `${a.name} (${formatPKR(a.price)})`)
                                  .join(', ')}
                              </div>
                            )}
                            {item.notes && (
                              <div className="text-[11px] italic text-[var(--console-muted)]">
                                Note: {item.notes}
                              </div>
                            )}
                          </div>
                          <div className="font-mono font-semibold text-[var(--console-text)] tabular-nums shrink-0">
                            {formatPKR(item.lineTotal)}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="bg-[var(--console-glass)] border-t border-[var(--console-divider)] px-4 py-3 space-y-1 text-xs">
                      <div className="flex justify-between text-[var(--console-muted)]">
                        <span>Pre-Discount Subtotal</span>
                        <span className="font-mono tabular-nums">
                          {formatPKR(ord.preDiscountTotal)}
                        </span>
                      </div>
                      {ord.discountAmount > 0 && (
                        <div className="flex justify-between text-[var(--console-success-text)] font-medium">
                          <span>Discount ({ord.discountCode || ord.discountName})</span>
                          <span className="font-mono tabular-nums">
                            -{formatPKR(ord.discountAmount)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-[var(--console-muted)]">
                        <span>
                          {ord.taxName || 'Tax'} ({ord.taxRate}%{ord.taxInclusive ? ' incl.' : ''})
                        </span>
                        <span className="font-mono tabular-nums">{formatPKR(ord.taxAmount)}</span>
                      </div>
                      {ord.deliveryCharge > 0 && (
                        <div className="flex justify-between text-[var(--console-muted)]">
                          <span>Delivery Charge</span>
                          <span className="font-mono tabular-nums">
                            {formatPKR(ord.deliveryCharge)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm font-bold text-[var(--console-text)] pt-1.5 border-t border-[var(--console-divider)]">
                        <span>Grand Total</span>
                        <span className="font-mono tabular-nums text-[var(--console-accent)]">
                          {formatPKR(ord.finalTotal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Status History Timeline */}
                  <div className={`${CONSOLE_UI.subSurface} p-4`}>
                    <div className="text-xs font-bold uppercase tracking-wider text-[var(--console-text)] mb-3 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[var(--console-accent)]" />
                      Order Status History
                    </div>
                    <div className="space-y-2">
                      {ord.statusHistory.map((h, i) => (
                        <div
                          key={`${h.status}_${i}`}
                          className="flex items-start justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--console-accent)] shrink-0" />
                            <div>
                              <span className="font-semibold text-[var(--console-text)]">
                                {formatOrderStatusLabel(h.status)}
                              </span>
                              <span className="text-[var(--console-muted)] ml-1.5">
                                by {h.byUserName}
                              </span>
                              {h.note && (
                                <span className="text-[var(--console-muted)] ml-1">· {h.note}</span>
                              )}
                            </div>
                          </div>
                          <span className="font-mono text-[11px] text-[var(--console-muted)] shrink-0">
                            {formatDateTime(h.at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
