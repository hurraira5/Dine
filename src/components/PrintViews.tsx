import React from 'react';
import { Printer, X } from 'lucide-react';
import type {
  Branch,
  CentralizedPaymentSettings,
  Invoice,
  Order,
  PlatformReceiptSettings,
  PlatformSettings,
  ReceiptTemplateId,
} from '../../shared/types.ts';
import {
  formatDateTime,
  formatPKR,
  formatPKRCode,
  formatPaymentMethodLabel,
} from '../lib/api.ts';

export const SAMPLE_RECEIPT_ORDER: Order = {
  internalId: 842,
  id: 'sample_ord',
  orderNumber: 'A-000842',
  receiptToken: 'sample-token',
  restaurantId: 'rest_sample',
  branchId: 'br_sample',
  orderType: 'delivery',
  paymentMethod: 'cash_on_delivery',
  paymentStatus: 'pending',
  status: 'accepted',
  items: [
    {
      itemId: 'item_1',
      name: 'Signature Charcoal Platter',
      variationName: 'Full',
      quantity: 1,
      unitPrice: 2450,
      addons: [{ addonId: 'ad_1', name: 'Garlic Naan', price: 140 }],
      notes: 'Extra green chutney',
      lineTotal: 2590,
    },
    {
      itemId: 'item_2',
      name: 'Mint Margarita',
      quantity: 2,
      unitPrice: 320,
      addons: [],
      lineTotal: 640,
    },
  ],
  preDiscountTotal: 3230,
  discountAmount: 200,
  discountName: 'WELCOME200',
  discountCode: 'WELCOME200',
  taxName: 'GST',
  taxRate: 15,
  taxInclusive: false,
  taxAmount: 455,
  deliveryCharge: 180,
  finalTotal: 3665,
  customer: {
    title: 'Mr.',
    fullName: 'Saad Mahmood',
    mobile: '+92 300 4112299',
    deliveryArea: 'Clifton Block 4',
    deliveryAddress: 'House 14-B, Street 6, Clifton Block 4',
    changeRequest: 5000,
  },
  estimatedPrepMinutes: 30,
  printedCount: 1,
  statusHistory: [],
  createdAt: new Date().toISOString(),
};

interface ThermalKotSlipProps {
  order: Order;
  branch: Pick<Branch, 'name' | 'address' | 'phone'>;
  pageBreakAfter?: boolean;
  paperWidth?: 80 | 88;
}

export const ThermalKotSlip: React.FC<ThermalKotSlipProps> = ({
  order,
  branch,
  pageBreakAfter = false,
  paperWidth = 80,
}) => {
  return (
    <div
      className={`bg-white border border-slate-300 p-4 font-mono text-slate-950 text-xs print-thermal ${
        paperWidth === 88 ? 'w-[340px]' : 'w-[310px]'
      } ${pageBreakAfter ? 'print-page-break' : ''}`}
    >
      <div className="text-center border-b-2 border-dashed border-slate-900 pb-2 mb-2">
        <div className="text-[11px] font-semibold tracking-wider uppercase">
          *** KITCHEN ORDER TICKET ***
        </div>
        <div className="text-2xl font-bold mt-1">{order.orderNumber}</div>
        <div className="text-sm font-bold uppercase mt-0.5">
          {order.source === 'pos' ? '[POS] ' : '[WEB] '}
          {order.orderType.replace(/_/g, ' ')}
          {order.tableNumber ? ` · TABLE ${order.tableNumber}` : ''}
        </div>
        <div className="text-[11px] text-slate-600 mt-1">
          {branch.name} · {formatDateTime(order.createdAt)}
        </div>
      </div>

      <div className="space-y-3 py-2 border-b-2 border-dashed border-slate-900">
        {order.items.map((item, idx) => (
          <div key={`${item.itemId}_${idx}`}>
            <div className="text-base font-bold leading-snug">
              {item.quantity}x {item.name}
            </div>
            {item.variationName && (
              <div className="text-xs font-semibold pl-4">Option: {item.variationName}</div>
            )}
            {item.addons.length > 0 && (
              <div className="text-xs pl-4 text-slate-700">
                + {item.addons.map((a) => a.name).join(', ')}
              </div>
            )}
            {item.notes && (
              <div className="text-xs pl-4 italic font-semibold">Note: {item.notes}</div>
            )}
          </div>
        ))}
      </div>

      {order.customer.notes && (
        <div className="pt-2 text-xs font-bold">ORDER NOTE: {order.customer.notes}</div>
      )}
      <div className="pt-2 text-center text-[10px] text-slate-500">
        NO PRICES SHOWN ON KOT · PREP {order.estimatedPrepMinutes} MIN
      </div>
    </div>
  );
};

interface ThermalReceiptSlipProps {
  order: Order;
  restaurantName: string;
  branch: Pick<Branch, 'name' | 'address' | 'phone'> & {
    receiptTemplateId?: ReceiptTemplateId;
  };
  receiptSettings?: PlatformReceiptSettings;
  templateId?: ReceiptTemplateId;
  paperWidth?: 80 | 88;
}

export const ThermalReceiptSlip: React.FC<ThermalReceiptSlipProps> = ({
  order,
  restaurantName,
  branch,
  receiptSettings,
  templateId,
  paperWidth = 80,
}) => {
  const activeTemplate: ReceiptTemplateId =
    templateId || branch.receiptTemplateId || receiptSettings?.defaultTemplateId || 'classic_thermal';

  const headerText = receiptSettings?.headerText?.trim() || '';
  const footerText =
    receiptSettings?.footerText?.trim() || `Thank you for ordering from ${restaurantName}`;
  const logoUrl = receiptSettings?.logoUrl || '';
  const taxLabel = order.taxName || 'GST';

  const wrapperTone =
    activeTemplate === 'bold_boxed'
      ? 'border-2 border-slate-950'
      : activeTemplate === 'modern_orange'
        ? 'border border-orange-300'
        : 'border border-slate-300';

  const fontStyle =
    activeTemplate === 'modern_orange' ? 'font-sans' : 'font-mono';

  return (
    <div
      className={`bg-white p-4 text-slate-950 text-xs print-thermal ${wrapperTone} ${fontStyle} ${
        paperWidth === 88 ? 'w-[340px]' : 'w-[310px]'
      }`}
    >
      {/* Super Admin Controlled Header Banner / Modern Orange Top Accent */}
      {activeTemplate === 'modern_orange' && (
        <div className="h-1.5 w-full bg-orange-600 rounded-full mb-3" />
      )}

      {/* Logo & Restaurant Info */}
      <div
        className={`pb-2.5 mb-2.5 ${
          activeTemplate === 'compact_minimal'
            ? 'border-b border-slate-300 text-left'
            : activeTemplate === 'bold_boxed'
              ? 'border-b-2 border-slate-950 text-center'
              : 'border-b border-dashed border-slate-400 text-center'
        }`}
      >
        {logoUrl && (
          <img
            src={logoUrl}
            alt="Platform Receipt Logo"
            className={`h-10 max-w-[140px] object-contain mb-2 ${
              activeTemplate === 'compact_minimal' ? '' : 'mx-auto'
            }`}
          />
        )}
        {headerText && (
          <div
            className={`text-[10px] font-semibold uppercase tracking-wider mb-1 ${
              activeTemplate === 'modern_orange' ? 'text-orange-700' : 'text-slate-600'
            }`}
          >
            {headerText}
          </div>
        )}
        <div className="text-base font-bold tracking-tight">{restaurantName}</div>
        <div className="font-semibold text-[11px]">{branch.name} Branch</div>
        <div className="text-[10px] text-slate-600 mt-0.5">{branch.address}</div>
        <div className="text-[10px] text-slate-600">{branch.phone}</div>
      </div>

      {/* Order Metadata */}
      <div
        className={`pb-2 mb-2 space-y-0.5 text-[11px] ${
          activeTemplate === 'bold_boxed'
            ? 'border-b-2 border-slate-950 bg-slate-50 p-2 rounded'
            : 'border-b border-dashed border-slate-400'
        }`}
      >
        <div className="flex justify-between">
          <span>Order #:</span>
          <span
            className={`font-mono font-bold ${
              activeTemplate === 'modern_orange' ? 'text-orange-700' : 'text-slate-950'
            }`}
          >
            {order.orderNumber}
          </span>
        </div>
        <div className="flex justify-between">
          <span>Type:</span>
          <span className="uppercase font-semibold">
            {order.source === 'pos' ? 'POS · ' : ''}
            {order.orderType.replace(/_/g, ' ')}
            {order.tableNumber ? ` · T${order.tableNumber}` : ''}
          </span>
        </div>
        <div className="flex justify-between">
          <span>Date:</span>
          <span className="font-mono">{formatDateTime(order.createdAt)}</span>
        </div>
        <div className="flex justify-between">
          <span>Payment:</span>
          <span>
            {formatPaymentMethodLabel(order.paymentMethod)}
            {order.paymentChannel ? ` / ${order.paymentChannel.toUpperCase()}` : ''} ({order.paymentStatus.toUpperCase()})
          </span>
        </div>
        {order.assignedRiderName && (
          <div className="flex justify-between">
            <span>Rider:</span>
            <span className="font-semibold">{order.assignedRiderName}</span>
          </div>
        )}
      </div>

      {/* Customer Details */}
      <div className="border-b border-dashed border-slate-400 pb-2 mb-2 text-[11px]">
        <div className="font-bold">
          {order.customer.title ? `${order.customer.title} ` : ''}
          {order.customer.fullName}
        </div>
        <div className="font-mono">Tel: {order.customer.mobile}</div>
        {order.orderType === 'delivery' && (
          <div className="text-[10px] text-slate-700 mt-0.5">
            {order.customer.deliveryAddress}
            {order.customer.deliveryArea ? ` (${order.customer.deliveryArea})` : ''}
          </div>
        )}
        {order.customer.changeRequest && order.customer.changeRequest > 0 && (
          <div className="mt-1 font-semibold">
            Change requested for: {formatPKR(order.customer.changeRequest)}
          </div>
        )}
      </div>

      {/* Line Items */}
      <div className="border-b border-dashed border-slate-400 pb-2 mb-2 space-y-1.5">
        {order.items.map((item, idx) => (
          <div key={`${item.itemId}_${idx}`}>
            <div className="flex justify-between gap-2 font-semibold">
              <span>
                {item.quantity}x {item.name}
                {item.variationName ? ` (${item.variationName})` : ''}
              </span>
              <span className="font-mono tabular-nums shrink-0">{formatPKR(item.lineTotal)}</span>
            </div>
            {item.addons.length > 0 && (
              <div className="text-[10px] text-slate-600 pl-3">
                + {item.addons.map((a) => `${a.name} (${formatPKR(a.price)})`).join(', ')}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="space-y-1 text-[11px]">
        <div className="flex justify-between">
          <span>Subtotal (Pre-Discount):</span>
          <span className="font-mono tabular-nums">{formatPKR(order.preDiscountTotal)}</span>
        </div>
        {order.discountAmount > 0 && (
          <div className="flex justify-between font-semibold">
            <span>Discount ({order.discountCode || order.discountName}):</span>
            <span className="font-mono tabular-nums">-{formatPKR(order.discountAmount)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>
            {taxLabel} ({order.taxRate}%{order.taxInclusive ? ' incl.' : ''}):
          </span>
          <span className="font-mono tabular-nums">{formatPKR(order.taxAmount)}</span>
        </div>
        {order.deliveryCharge > 0 && (
          <div className="flex justify-between">
            <span>Delivery Charge:</span>
            <span className="font-mono tabular-nums">{formatPKR(order.deliveryCharge)}</span>
          </div>
        )}
        <div
          className={`flex justify-between text-sm font-bold pt-1.5 mt-1.5 ${
            activeTemplate === 'modern_orange'
              ? 'border-t-2 border-orange-600 text-orange-700'
              : 'border-t-2 border-slate-950 text-slate-950'
          }`}
        >
          <span>GRAND TOTAL</span>
          <span className="font-mono tabular-nums">{formatPKR(order.finalTotal)}</span>
        </div>
        {typeof order.cashTendered === 'number' && (
          <>
            <div className="flex justify-between pt-1">
              <span>Cash Received:</span>
              <span className="font-mono tabular-nums">{formatPKR(order.cashTendered)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Change Returned:</span>
              <span className="font-mono tabular-nums">{formatPKR(order.changeDue || 0)}</span>
            </div>
          </>
        )}
        {order.paymentStatus === 'refunded' && (
          <div className="mt-1.5 p-1.5 border border-red-400 bg-red-50 text-red-800 text-center font-bold">
            *** REFUNDED ORDER ***
            {order.refundReason ? ` (${order.refundReason})` : ''}
          </div>
        )}
      </div>

      {/* POS Operator Attribution — strictly two lines */}
      {(order.source === 'pos' || order.bookedByName || order.bookedByUserCode) && (
        <div className="mt-2.5 pt-2 border-t border-dashed border-slate-400 text-[10px] text-slate-900 space-y-0.5 text-left font-mono">
          <div>
            User: {order.bookedByRole || 'Cashier'} | ID: {order.bookedByUserCode || '------'}
          </div>
          <div>Name: {order.bookedByName || 'POS Operator'}</div>
        </div>
      )}

      {/* Custom Receipt QR Code & Description */}
      {(receiptSettings?.reviewQrUrl || receiptSettings?.reviewQrDescription) && (
        <div className="mt-3 pt-2.5 border-t border-dashed border-slate-400 flex flex-col items-center gap-1.5 text-center">
          {receiptSettings.reviewQrUrl && (
            <img
              src={receiptSettings.reviewQrUrl}
              alt="Receipt QR"
              className="w-20 h-20 object-contain border border-slate-200 bg-white p-0.5"
            />
          )}
          {receiptSettings.reviewQrDescription && (
            <div className="text-[10px] font-medium text-slate-700 leading-snug max-w-[220px]">
              {receiptSettings.reviewQrDescription}
            </div>
          )}
        </div>
      )}

      {/* Super Admin Controlled Footer */}
      <div className="mt-3 pt-2 border-t border-dashed border-slate-400 text-center text-[10px] text-slate-600 leading-relaxed">
        {footerText}
      </div>
    </div>
  );
};

interface ReceiptTemplatePreviewProps {
  templateId: ReceiptTemplateId;
  receiptSettings?: PlatformReceiptSettings;
  restaurantName: string;
  branch?: Pick<Branch, 'name' | 'address' | 'phone'>;
  order?: Order;
}

export const ReceiptTemplatePreview: React.FC<ReceiptTemplatePreviewProps> = ({
  templateId,
  receiptSettings,
  restaurantName,
  branch = {
    name: 'Clifton Flagship',
    address: 'Plot 12-C, Block 4, Clifton, Karachi',
    phone: '+92 21 3583 2211',
  },
  order = SAMPLE_RECEIPT_ORDER,
}) => {
  return (
    <div className="bg-[#F8F7F5] border border-[var(--console-glass-border)] rounded-[18px] p-4 flex justify-center overflow-x-auto">
      <ThermalReceiptSlip
        order={order}
        restaurantName={restaurantName}
        branch={branch}
        receiptSettings={receiptSettings}
        templateId={templateId}
      />
    </div>
  );
};

interface DirectPrintFrameProps {
  job: {
    order: Order;
    restaurantName: string;
    branch: Pick<Branch, 'name' | 'address' | 'phone'> & {
      receiptTemplateId?: ReceiptTemplateId;
    };
    mode: 'kot' | 'receipt' | 'both';
    receiptSettings?: PlatformReceiptSettings;
  } | null;
}

export const DirectPrintFrame: React.FC<DirectPrintFrameProps> = ({ job }) => {
  if (!job) return null;
  return (
    <div
      aria-hidden="true"
      className="fixed -left-[9999px] top-0 print:static print-area"
    >
      {(job.mode === 'kot' || job.mode === 'both') && (
        <ThermalKotSlip
          order={job.order}
          branch={job.branch}
          pageBreakAfter={job.mode === 'both'}
        />
      )}
      {(job.mode === 'receipt' || job.mode === 'both') && (
        <ThermalReceiptSlip
          order={job.order}
          restaurantName={job.restaurantName}
          branch={job.branch}
          receiptSettings={job.receiptSettings}
          templateId={job.branch.receiptTemplateId}
        />
      )}
    </div>
  );
};

interface ThermalSlipModalProps {
  order: Order;
  restaurantName: string;
  branch: Pick<Branch, 'name' | 'address' | 'phone'> & {
    receiptTemplateId?: ReceiptTemplateId;
  };
  receiptSettings?: PlatformReceiptSettings;
  mode: 'kot' | 'receipt' | 'both';
  onClose: () => void;
  onTriggerPrint: () => void;
}

export const ThermalSlipModal: React.FC<ThermalSlipModalProps> = ({
  order,
  restaurantName,
  branch,
  receiptSettings,
  mode,
  onClose,
  onTriggerPrint,
}) => {
  return (
    <div className="console-theme fixed inset-0 z-50 flex items-center justify-center bg-[var(--console-overlay)] backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-[#FFFFFF] rounded-[24px] border border-[var(--console-glass-border)] max-w-2xl w-full overflow-hidden shadow-[0_24px_60px_rgba(24,24,27,0.18)] text-[var(--console-text)]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--console-glass-border)] bg-[#FAF8F5]">
          <div>
            <h3 className="text-sm font-semibold text-[var(--console-text)]">
              {mode === 'both'
                ? `Thermal Slip Inspection — KOT & Receipt (${order.orderNumber})`
                : mode === 'kot'
                  ? `Kitchen Order Ticket — ${order.orderNumber}`
                  : `Payment Receipt — ${order.orderNumber}`}
            </h3>
            <p className="text-xs text-[var(--console-muted)]">
              Sized for 80mm / 88mm thermal receipt printers
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTriggerPrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[var(--console-accent)] rounded-[12px] hover:bg-[var(--console-accent-hover)] shadow-[0_6px_18px_var(--console-accent-glow)] whitespace-nowrap transition-all"
            >
              <Printer className="w-3.5 h-3.5" />
              Direct Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)] rounded-[10px] transition-colors"
              aria-label="Close print preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 bg-[#F5F2EE] max-h-[75vh] overflow-y-auto flex flex-col sm:flex-row gap-6 justify-center items-start print-area">
          {(mode === 'kot' || mode === 'both') && (
            <ThermalKotSlip
              order={order}
              branch={branch}
              pageBreakAfter={mode === 'both'}
            />
          )}

          {(mode === 'receipt' || mode === 'both') && (
            <ThermalReceiptSlip
              order={order}
              restaurantName={restaurantName}
              branch={branch}
              receiptSettings={receiptSettings}
              templateId={branch.receiptTemplateId}
            />
          )}
        </div>
      </div>
    </div>
  );
};

interface InvoicePdfModalProps {
  invoice: Invoice;
  platform: Pick<
    PlatformSettings,
    | 'companyName'
    | 'companyAddress'
    | 'companyEmail'
    | 'companyPhone'
    | 'bankName'
    | 'bankAccountTitle'
    | 'bankAccountIban'
    | 'invoiceTerms'
  >;
  centralizedPayments?: CentralizedPaymentSettings;
  onClose: () => void;
}

export const InvoicePdfModal: React.FC<InvoicePdfModalProps> = ({
  invoice,
  platform,
  centralizedPayments,
  onClose,
}) => {
  const activeBanks = (centralizedPayments?.bankAccounts || []).filter((b) => b.enabled);
  const hasRaast = Boolean(centralizedPayments?.raastId || centralizedPayments?.raastQrUrl);
  const hasTill = Boolean(centralizedPayments?.tillIdNumber || centralizedPayments?.tillQrUrl);

  return (
    <div className="console-theme fixed inset-0 z-50 flex items-center justify-center bg-[var(--console-overlay)] backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-[#FFFFFF] rounded-[24px] border border-[var(--console-glass-border)] max-w-4xl w-full overflow-hidden shadow-[0_24px_60px_rgba(24,24,27,0.18)]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--console-glass-border)] bg-[#FAF8F5]">
          <div>
            <h3 className="text-sm font-semibold text-[var(--console-text)]">
              Monthly Platform Invoice — {invoice.invoiceNumber}
            </h3>
            <p className="text-xs text-[var(--console-muted)]">
              {invoice.restaurantName} · {invoice.periodLabel}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[var(--console-accent)] rounded-[12px] hover:bg-[var(--console-accent-hover)] shadow-[0_6px_18px_var(--console-accent-glow)] whitespace-nowrap transition-all"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[var(--console-muted)] hover:text-[var(--console-text)] hover:bg-[var(--console-glass-hover)] rounded-[10px] transition-colors"
              aria-label="Close invoice preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-8 max-h-[80vh] overflow-y-auto bg-white text-zinc-900 print-area print-a4">
          <div className="flex flex-col sm:flex-row justify-between gap-6 pb-6 border-b border-zinc-200">
            <div>
              <div className="text-xl font-bold text-zinc-900 tracking-tight">
                {platform.companyName}
              </div>
              <p className="text-xs text-zinc-600 mt-1 max-w-xs">{platform.companyAddress}</p>
              <p className="text-xs text-zinc-600 mt-0.5">
                {platform.companyEmail} · {platform.companyPhone}
              </p>
            </div>
            <div className="sm:text-right">
              <div className="text-xs font-medium text-zinc-500">INVOICE</div>
              <div className="text-lg font-mono font-bold text-zinc-900 mt-0.5">
                {invoice.invoiceNumber}
              </div>
              <div className="text-xs text-zinc-600 mt-1">
                Status:{' '}
                <span className="font-semibold uppercase text-zinc-900">{invoice.status}</span>
              </div>
              <div className="text-xs text-zinc-600">
                Billing Period: <span className="font-medium text-zinc-900">{invoice.periodLabel}</span>
              </div>
              <div className="text-xs text-zinc-600">
                Due Date: <span className="font-mono font-semibold text-zinc-900">{invoice.dueDate}</span>
              </div>
            </div>
          </div>

          <div className="py-5 flex flex-col sm:flex-row justify-between gap-4 border-b border-zinc-200">
            <div>
              <div className="text-xs text-zinc-500">Billed To</div>
              <div className="text-base font-bold text-zinc-900 mt-0.5">
                {invoice.restaurantName}
              </div>
              <div className="text-xs text-zinc-500 mt-0.5">
                {invoice.lines.length} active branch(es) ·{' '}
                {invoice.billingMode === 'PER_ORDER'
                  ? `Per-Order Billing (PKR ${invoice.perOrderFee ?? 0}/order)`
                  : 'Monthly Subscription'}{' '}
                · {invoice.commissionEnabled === false ? 'Commission OFF' : 'Sales Commission (Dine-in, Web & POS)'}
              </div>
            </div>
            {invoice.status === 'paid' && invoice.paidAt && (
              <div className="sm:text-right text-xs text-emerald-700">
                <div className="font-semibold">Paid on {invoice.paidAt}</div>
                <div>{invoice.paymentMethod}</div>
                {invoice.paymentNote && <div className="text-zinc-600">{invoice.paymentNote}</div>}
              </div>
            )}
          </div>

          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-300 text-zinc-600">
                  <th className="py-2.5 pr-3 font-semibold">Branch</th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    {invoice.billingMode === 'PER_ORDER' ? 'Order Service Fee' : 'Monthly Fee'}
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">Pre-Discount Sales</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Discounts</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Net Sales</th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    Platform Commission
                    <div className="text-[10px] font-normal text-zinc-500">(All Orders)</div>
                  </th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Branch Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {invoice.lines.map((line) => {
                  const isPerOrderLine = (line.billingMode || invoice.billingMode) === 'PER_ORDER';
                  const baseCharge = isPerOrderLine ? (line.orderServiceFee || 0) : line.monthlyFee;
                  return (
                    <tr key={line.branchId}>
                      <td className="py-3 pr-3 font-medium text-zinc-900">
                        {line.branchName}
                        {!isPerOrderLine && line.isFirstBranch ? (
                          <span className="text-zinc-500 font-normal"> (first branch)</span>
                        ) : null}
                        <div className="text-[11px] text-zinc-500">
                          {line.countedOrdersCount} counted orders ·{' '}
                          {line.commissionEnabled === false
                            ? 'Commission OFF'
                            : `${(line.commissionRate * 100).toFixed(2)}% (Dine-in, Web & POS)`}
                        </div>
                        {(line.dineInSales || line.webSales || line.posSales) ? (
                          <div className="text-[10px] text-zinc-400 font-mono">
                            Dine-in {formatPKRCode(line.dineInSales || 0)} · Web {formatPKRCode(line.webSales || 0)} · POS {formatPKRCode(line.posSales || 0)}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatPKRCode(baseCharge)}
                        {isPerOrderLine ? (
                          <div className="text-[10px] text-zinc-500">
                            {line.countedOrdersCount} × {formatPKRCode(line.perOrderFee ?? invoice.perOrderFee ?? 0)}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatPKRCode(line.preDiscountSales)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-500">
                        -{formatPKRCode(line.totalDiscountsGiven)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatPKRCode(line.finalCollectedSales)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatPKRCode(line.commissionAmount)}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono font-semibold tabular-nums text-zinc-900">
                        {formatPKRCode(line.branchTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-zinc-900 font-bold text-zinc-900 bg-zinc-50">
                  <td className="py-3 pr-3">Total</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatPKRCode(
                      invoice.billingMode === 'PER_ORDER'
                        ? invoice.totalOrderServiceFee || 0
                        : invoice.totalFixedFee
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatPKRCode(invoice.totalPreDiscountSales)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-600">
                    -{formatPKRCode(invoice.totalDiscountsGiven)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatPKRCode(invoice.totalFinalSales)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatPKRCode(invoice.totalCommission)}
                  </td>
                  <td className="py-3 pl-3 text-right font-mono text-sm tabular-nums">
                    {formatPKRCode(invoice.grandTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="mt-8 pt-5 border-t border-zinc-200 space-y-5 text-xs text-zinc-600">
            <div className="space-y-3">
              <div className="font-semibold text-zinc-900 text-sm">
                Payment Channels, Registered Bank Accounts &amp; Terminal IDs
              </div>

              {activeBanks.length > 0 ? (
                <div className="grid sm:grid-cols-2 gap-3">
                  {activeBanks.map((bank) => (
                    <div
                      key={bank.id}
                      className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 flex items-start justify-between gap-3 break-inside-avoid"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-zinc-900">{bank.bankName}</div>
                        <div>Title: {bank.accountTitle}</div>
                        <div className="font-mono text-zinc-800">Acc: {bank.accountNumber}</div>
                        {bank.iban && (
                          <div className="font-mono text-[11px] text-zinc-700 break-all">
                            IBAN: {bank.iban}
                          </div>
                        )}
                        {bank.branchCode && (
                          <div className="text-[11px] text-zinc-500">
                            Branch Code: {bank.branchCode}
                          </div>
                        )}
                      </div>
                      {bank.qrCodeUrl && (
                        <img
                          src={bank.qrCodeUrl}
                          alt={`${bank.bankName} QR`}
                          className="w-16 h-16 shrink-0 object-contain rounded border border-zinc-200 bg-white p-0.5"
                        />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 space-y-0.5">
                  <div>Bank: {platform.bankName}</div>
                  <div>Account Title: {platform.bankAccountTitle}</div>
                  <div className="font-mono text-zinc-900">IBAN: {platform.bankAccountIban}</div>
                </div>
              )}

              {(hasRaast || hasTill || centralizedPayments?.whatsappNumber || centralizedPayments?.instructions) && (
                <div className="grid sm:grid-cols-2 gap-3">
                  {hasRaast && (
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 flex items-start justify-between gap-3 break-inside-avoid">
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-zinc-900">Raast Instant Transfer</div>
                        {centralizedPayments?.raastId && (
                          <div className="font-mono text-zinc-800 break-all">
                            Raast ID: {centralizedPayments.raastId}
                          </div>
                        )}
                      </div>
                      {centralizedPayments?.raastQrUrl && (
                        <img
                          src={centralizedPayments.raastQrUrl}
                          alt="Raast QR"
                          className="w-16 h-16 shrink-0 object-contain rounded border border-zinc-200 bg-white p-0.5"
                        />
                      )}
                    </div>
                  )}

                  {hasTill && (
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 flex items-start justify-between gap-3 break-inside-avoid">
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-zinc-900">Terminal / Till ID (TID)</div>
                        {centralizedPayments?.tillIdNumber && (
                          <div className="font-mono text-zinc-800 break-all">
                            TID / Till ID: {centralizedPayments.tillIdNumber}
                          </div>
                        )}
                      </div>
                      {centralizedPayments?.tillQrUrl && (
                        <img
                          src={centralizedPayments.tillQrUrl}
                          alt="Terminal Till ID QR"
                          className="w-16 h-16 shrink-0 object-contain rounded border border-zinc-200 bg-white p-0.5"
                        />
                      )}
                    </div>
                  )}

                  {(centralizedPayments?.whatsappNumber || centralizedPayments?.instructions) && (
                    <div className="sm:col-span-2 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 space-y-1 break-inside-avoid">
                      {centralizedPayments?.whatsappNumber && (
                        <div>
                          Billing WhatsApp:{' '}
                          <span className="font-mono font-semibold text-zinc-900">
                            {centralizedPayments.whatsappNumber}
                          </span>
                        </div>
                      )}
                      {centralizedPayments?.instructions && (
                        <p className="text-zinc-600 leading-relaxed">{centralizedPayments.instructions}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-zinc-200">
              <div className="font-semibold text-zinc-900 mb-1">Terms &amp; Commission Policy</div>
              <p className="leading-relaxed">{platform.invoiceTerms}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
