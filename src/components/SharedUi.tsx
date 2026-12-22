import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileImage,
  Loader2,
  MessageCircle,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import type {
  BankAccountSetting,
  InvoiceStatus,
  PaymentProofStatus,
  PaymentSubmission,
} from '../../shared/types.ts';
import {
  apiRequest,
  fetchProtectedBlobUrl,
  formatDateOnly,
  formatDateTime,
  formatPKR,
  validateAndReadImageFile,
  type ValidatedImagePayload,
} from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';

// ---------------------------------------------------------------------------
// 1. Confirmation Modal (replaces browser confirm/alert with accessible UI)
// ---------------------------------------------------------------------------
export interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'neutral';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className={`console-theme ${CONSOLE_UI.modalOverlay}`}
          onClick={() => !loading && onCancel()}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className={`${CONSOLE_UI.modalCard} max-w-md w-full p-5 sm:p-6 space-y-4`}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-[14px] shrink-0 flex items-center justify-center ${
                  tone === 'danger'
                    ? CONSOLE_UI.badgeDanger
                    : tone === 'warning'
                      ? CONSOLE_UI.badgeWarning
                      : CONSOLE_UI.badgeNeutral
                }`}
              >
                {tone === 'danger' ? (
                  <ShieldAlert className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[var(--console-text)]">{title}</h3>
                <p className="text-xs text-[var(--console-muted)] mt-1 leading-relaxed">
                  {description}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-[var(--console-divider)]">
              <button
                type="button"
                disabled={loading}
                onClick={onCancel}
                className={`px-4 py-2.5 sm:py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnSecondary}`}
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={onConfirm}
                className={`px-4 py-2.5 sm:py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                  tone === 'danger'
                    ? CONSOLE_UI.btnDanger
                    : tone === 'warning'
                      ? 'bg-[var(--console-warning-solid)] hover:bg-[var(--console-warning-solid-hover)] text-white rounded-[12px] transition-all duration-150'
                      : CONSOLE_UI.btnPrimary
                }`}
              >
                {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

// ---------------------------------------------------------------------------
// 2. Protected Payment Proof Image (fetches with Bearer token & supports zoom)
// ---------------------------------------------------------------------------
export const ProtectedProofImage: React.FC<{
  src: string;
  alt: string;
  className?: string;
}> = ({ src, alt, className = 'h-24 w-36' }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setError(null);
    setBlobUrl(null);

    fetchProtectedBlobUrl(src)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load image');
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src]);

  if (error) {
    return (
      <div
        className={`${className} rounded-[16px] flex flex-col items-center justify-center p-2 text-[11px] text-center ${CONSOLE_UI.badgeDanger}`}
      >
        <FileImage className="w-4 h-4 mb-1 opacity-75" />
        <span>Proof unavailable</span>
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div
        className={`${className} rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-glass)] flex items-center justify-center text-[var(--console-muted)]`}
      >
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className={`group relative rounded-[16px] overflow-hidden border border-[var(--console-glass-border)] bg-[var(--console-glass)] block ${className}`}
        title="Click to inspect full screenshot"
      >
        <img src={blobUrl} alt={alt} className="w-full h-full object-cover" />
        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/45 transition-colors flex items-center justify-center">
          <ZoomIn className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
        </span>
      </button>

      <AnimatePresence>
        {zoomed && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="console-theme fixed inset-0 z-[60] bg-[var(--console-overlay)] backdrop-blur-xs p-4 flex items-center justify-center"
            onClick={() => setZoomed(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className={`relative max-w-3xl max-h-[90vh] ${CONSOLE_UI.modalCard} p-3`}
            >
              <button
                type="button"
                onClick={() => setZoomed(false)}
                className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-[var(--console-accent)] text-white flex items-center justify-center shadow-[0_8px_24px_var(--console-accent-glow)] hover:bg-[var(--console-accent-hover)]"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={blobUrl}
                alt={alt}
                className="max-h-[82vh] w-auto object-contain rounded-[20px]"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

// ---------------------------------------------------------------------------
// 3. Menu Item Image Upload Control (JPG/JPEG/PNG/WEBP <= 3MB)
// ---------------------------------------------------------------------------
export const MenuImageControl: React.FC<{
  imageUrl?: string;
  label?: string;
  busy?: boolean;
  onUploadFile: (payload: ValidatedImagePayload) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
  compact?: boolean;
}> = ({
  imageUrl,
  label = 'Item Photo',
  busy = false,
  onUploadFile,
  onRemove,
  compact = false,
}) => {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (inputRef.current) inputRef.current.value = '';
    if (!file) return;
    setError(null);
    setProcessing(true);
    try {
      const payload = await validateAndReadImageFile(file);
      await onUploadFile(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid image file.');
    } finally {
      setProcessing(false);
    }
  };

  const isBusy = busy || processing;

  if (compact) {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-2.5">
          {imageUrl ? (
            <img
              src={imageUrl}
              alt={label}
              className="w-12 h-12 rounded-[12px] object-cover border border-[var(--console-glass-border)] shrink-0 bg-[var(--console-glass)]"
            />
          ) : (
            <div className="w-12 h-12 rounded-[12px] border border-dashed border-[var(--console-glass-border)] bg-[var(--console-glass)] flex items-center justify-center text-[var(--console-muted)] shrink-0">
              <FileImage className="w-4 h-4" />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={inputRef}
              id={inputId}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
              disabled={isBusy}
            />
            <label
              htmlFor={inputId}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[12px] text-[11px] font-semibold cursor-pointer ${CONSOLE_UI.btnSecondary} ${
                isBusy ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              {isBusy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Upload className="w-3 h-3" />
              )}
              {imageUrl ? 'Replace' : 'Upload'}
            </label>
            {imageUrl && onRemove && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onRemove()}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-[12px] text-[11px] font-semibold disabled:opacity-50 ${CONSOLE_UI.btnDangerSoft}`}
              >
                <Trash2 className="w-3 h-3" />
                Remove
              </button>
            )}
          </div>
        </div>
        {error && (
          <div className="text-[11px] font-medium text-[var(--console-danger-text)]">{error}</div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--console-muted)]">
        {label}{' '}
        <span className="font-normal normal-case text-[var(--console-muted)]">
          (JPG, PNG, WEBP · max 3 MB)
        </span>
      </label>
      <div className={`flex flex-col sm:flex-row sm:items-center gap-3 p-3 ${CONSOLE_UI.subSurface}`}>
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={label}
            className="w-20 h-20 rounded-[14px] object-cover border border-[var(--console-glass-border)] bg-[var(--console-surface)] shrink-0"
          />
        ) : (
          <div className="w-20 h-20 rounded-[14px] border border-dashed border-[var(--console-glass-border)] bg-[var(--console-glass)] flex flex-col items-center justify-center text-[var(--console-muted)] shrink-0">
            <FileImage className="w-6 h-6" />
            <span className="text-[10px] mt-1">No photo</span>
          </div>
        )}

        <div className="flex-1 space-y-2">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="hidden"
            disabled={isBusy}
          />
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={inputId}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold cursor-pointer ${CONSOLE_UI.btnSecondary} ${
                isBusy ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {imageUrl ? 'Replace Image' : 'Upload Image'}
            </label>
            {imageUrl && onRemove && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onRemove()}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold disabled:opacity-50 ${CONSOLE_UI.btnDangerSoft}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>
          {error && (
            <div className="text-xs font-medium text-[var(--console-danger-text)]">{error}</div>
          )}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Shared Centralized Payments & Proof Submission Section (Boss & Manager)
// ---------------------------------------------------------------------------
interface PaymentOverviewResponse {
  paymentSettings: {
    bankAccounts: BankAccountSetting[];
    raastId?: string;
    raastQrUrl?: string;
    tillIdNumber?: string;
    tillQrUrl?: string;
    whatsappNumber: string;
    instructions?: string;
  };
  invoices: {
    id: string;
    invoiceNumber: string;
    periodLabel: string;
    dueDate: string;
    status: InvoiceStatus;
    grandTotal: number;
  }[];
  submissions: PaymentSubmission[];
}

export const RestaurantPaymentsSection: React.FC<{
  restaurantName: string;
}> = ({ restaurantName }) => {
  const [data, setData] = useState<PaymentOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Proof Submission Form State
  const [invoiceId, setInvoiceId] = useState('');
  const [methodUsed, setMethodUsed] = useState('Bank Transfer');
  const [bankAccountId, setBankAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [transactionRef, setTransactionRef] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [proofFile, setProofFile] = useState<ValidatedImagePayload | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const proofInputRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaymentOverviewResponse>('/api/payments/overview');
      setData(res);
      const firstOpenInv = res.invoices.find((i) => i.status !== 'paid');
      if (firstOpenInv && !invoiceId) {
        setInvoiceId(firstOpenInv.id);
        setAmount(String(firstOpenInv.grandTotal));
      }
      if (res.paymentSettings.bankAccounts.length > 0 && !bankAccountId) {
        setBankAccountId(res.paymentSettings.bankAccounts[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load centralized payment settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const copyValue = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in some embedded contexts
    }
  };

  const handleSelectProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (proofInputRef.current) proofInputRef.current.value = '';
    if (!file) return;
    setFormMsg(null);
    try {
      const payload = await validateAndReadImageFile(file);
      setProofFile(payload);
    } catch (err) {
      setFormMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Invalid proof screenshot.',
      });
    }
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMsg(null);
    if (!proofFile) {
      setFormMsg({ type: 'err', text: 'Please upload a JPG, PNG, or WEBP payment screenshot.' });
      return;
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setFormMsg({ type: 'err', text: 'Enter a valid paid amount in PKR.' });
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest<{ submission: PaymentSubmission }>('/api/payments/submissions', {
        method: 'POST',
        body: {
          invoiceId: invoiceId || undefined,
          methodUsed,
          bankAccountId: methodUsed === 'Bank Transfer' ? bankAccountId || undefined : undefined,
          amount: numAmount,
          transactionRef,
          paymentDate,
          notes: notes || undefined,
          proofImage: {
            filename: proofFile.filename,
            mimeType: proofFile.mimeType,
            dataBase64: proofFile.dataBase64,
          },
        },
      });
      setFormMsg({
        type: 'ok',
        text: 'Payment proof submitted and queued for Super Admin verification.',
      });
      setTransactionRef('');
      setNotes('');
      setProofFile(null);
      await loadOverview();
    } catch (err) {
      setFormMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to submit payment proof.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !data) {
    return (
      <div
        className={`${CONSOLE_UI.cardLg} p-8 flex items-center justify-center gap-2 text-sm text-[var(--console-muted)]`}
      >
        <Loader2 className="w-4 h-4 animate-spin text-[var(--console-accent)]" />
        Loading centralized billing payment options...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div
        className={`rounded-[20px] p-4 text-sm flex items-center justify-between gap-3 ${CONSOLE_UI.badgeDanger}`}
      >
        <span>{error || 'Failed to load payment workspace.'}</span>
        <button
          type="button"
          onClick={loadOverview}
          className={`px-3 py-1.5 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
        >
          Retry
        </button>
      </div>
    );
  }

  const { paymentSettings, invoices, submissions } = data;
  const openInvoices = invoices.filter((i) => i.status !== 'paid');
  const selectedInv = invoices.find((i) => i.id === invoiceId);
  const whatsappClean = paymentSettings.whatsappNumber.replace(/[^\d]/g, '');
  const whatsappText = encodeURIComponent(
    `Assalam-o-Alaikum, ${restaurantName} billing payment transfer details:${
      selectedInv ? ` Invoice ${selectedInv.invoiceNumber} (${formatPKR(selectedInv.grandTotal)})` : ''
    }${transactionRef ? `, Ref: ${transactionRef}` : ''}. Attaching screenshot.`
  );
  const whatsappUrl = whatsappClean ? `https://wa.me/${whatsappClean}?text=${whatsappText}` : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--console-text)]">
            Centralized Platform Payments
          </h2>
          <p className="text-xs text-[var(--console-muted)] mt-0.5">
            Pay your monthly subscription &amp; commission invoices directly via verified Super Admin
            accounts and upload proof for approval.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOverview}
          className={`self-start inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {paymentSettings.instructions && (
        <div
          className={`${CONSOLE_UI.cardSm} border-[var(--console-accent-border)] bg-[var(--console-accent-soft)] p-4 text-xs leading-relaxed text-[var(--console-text)]`}
        >
          <div className="font-semibold text-[var(--console-text)] mb-1 flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-[var(--console-accent)]" />
            Payment Instructions from Platform Administration
          </div>
          <span className="text-[var(--console-text)]/90">{paymentSettings.instructions}</span>
        </div>
      )}

      {/* Payment Channels Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Bank Accounts */}
        <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-3`}>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[var(--console-accent)]" />
            <h3 className="text-sm font-bold text-[var(--console-text)]">Enabled Bank Accounts</h3>
          </div>

          {paymentSettings.bankAccounts.length === 0 ? (
            <div className="text-xs text-[var(--console-muted)] py-4">
              No bank accounts currently active. Use Raast / Till / WhatsApp below.
            </div>
          ) : (
            <div className="space-y-3">
              {paymentSettings.bankAccounts.map((bank) => (
                <div
                  key={bank.id}
                  className={`${CONSOLE_UI.subSurface} p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="text-sm font-bold text-[var(--console-text)]">{bank.bankName}</div>
                    <div className="text-xs text-[var(--console-muted)]">
                      Title: {bank.accountTitle}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[var(--console-text)]/90">
                      <span>Acc: {bank.accountNumber}</span>
                      <button
                        type="button"
                        onClick={() => copyValue(`acc_${bank.id}`, bank.accountNumber)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[10px] text-[11px] font-sans font-semibold ${CONSOLE_UI.btnSecondary}`}
                      >
                        {copiedId === `acc_${bank.id}` ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--console-success-text)]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                    {bank.iban && (
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[var(--console-muted)] break-all">
                        <span>IBAN: {bank.iban}</span>
                        <button
                          type="button"
                          onClick={() => copyValue(`iban_${bank.id}`, bank.iban)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[10px] text-[11px] font-sans font-semibold ${CONSOLE_UI.btnSecondary}`}
                        >
                          {copiedId === `iban_${bank.id}` ? (
                            <>
                              <Check className="w-3 h-3 text-[var(--console-success-text)]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    )}
                    {bank.branchCode && (
                      <div className="text-[11px] text-[var(--console-muted)]">
                        Branch Code: {bank.branchCode}
                      </div>
                    )}
                  </div>

                  {bank.qrCodeUrl && (
                    <div className="shrink-0 flex flex-col items-center">
                      <img
                        src={bank.qrCodeUrl}
                        alt={`${bank.bankName} QR`}
                        className="w-24 h-24 rounded-[14px] border border-[var(--console-glass-border)] bg-[#ffffff] object-contain p-1"
                      />
                      <span className="text-[10px] text-[var(--console-muted)] mt-1">Bank QR</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Raast ID, Till ID & WhatsApp */}
        <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[var(--console-accent)]" />
            <h3 className="text-sm font-bold text-[var(--console-text)]">
              Instant QR, Raast &amp; Till
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Raast Card */}
            <div className={`${CONSOLE_UI.subSurface} p-3 space-y-2`}>
              <div className="text-xs font-bold text-[var(--console-text)]">Raast ID</div>
              {paymentSettings.raastId ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-[var(--console-text)]/90 truncate">
                    {paymentSettings.raastId}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyValue('raast', paymentSettings.raastId!)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-[10px] text-[11px] font-semibold shrink-0 ${CONSOLE_UI.btnSecondary}`}
                  >
                    {copiedId === 'raast' ? (
                      <Check className="w-3 h-3 text-[var(--console-success-text)]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedId === 'raast' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ) : (
                <div className="text-xs text-[var(--console-muted)]">Not configured</div>
              )}
              {paymentSettings.raastQrUrl && (
                <img
                  src={paymentSettings.raastQrUrl}
                  alt="Raast QR"
                  className="w-28 h-28 rounded-[14px] border border-[var(--console-glass-border)] bg-[#ffffff] object-contain p-1 mx-auto"
                />
              )}
            </div>

            {/* Till Card */}
            <div className={`${CONSOLE_UI.subSurface} p-3 space-y-2`}>
              <div className="text-xs font-bold text-[var(--console-text)]">Merchant Till ID</div>
              {paymentSettings.tillIdNumber ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-[var(--console-text)]/90 truncate">
                    {paymentSettings.tillIdNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyValue('till', paymentSettings.tillIdNumber!)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-[10px] text-[11px] font-semibold shrink-0 ${CONSOLE_UI.btnSecondary}`}
                  >
                    {copiedId === 'till' ? (
                      <Check className="w-3 h-3 text-[var(--console-success-text)]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedId === 'till' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ) : (
                <div className="text-xs text-[var(--console-muted)]">Not configured</div>
              )}
              {paymentSettings.tillQrUrl && (
                <img
                  src={paymentSettings.tillQrUrl}
                  alt="Till QR"
                  className="w-28 h-28 rounded-[14px] border border-[var(--console-glass-border)] bg-[#ffffff] object-contain p-1 mx-auto"
                />
              )}
            </div>
          </div>

          {/* Direct WhatsApp Share */}
          <div
            className={`rounded-[20px] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${CONSOLE_UI.badgeSuccess}`}
          >
            <div>
              <div className="text-xs font-bold text-[var(--console-success-text)] flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4" />
                Billing Desk WhatsApp
              </div>
              <div className="text-xs font-mono text-[var(--console-text)] mt-0.5">
                {paymentSettings.whatsappNumber}
              </div>
            </div>
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[12px] bg-[var(--console-success-solid)] hover:bg-[var(--console-success-solid-hover)] text-white text-xs font-semibold shrink-0 transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Send via WhatsApp
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Submit Payment Proof Form */}
      <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-4`}>
        <div>
          <h3 className="text-sm font-bold text-[var(--console-text)]">
            Submit Payment Proof Screenshot
          </h3>
          <p className="text-xs text-[var(--console-muted)] mt-0.5">
            Upload your transfer receipt screenshot for Super Admin verification. Approved invoice
            proofs mark the linked invoice as Paid automatically.
          </p>
        </div>

        <form onSubmit={handleSubmitProof} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Linked Invoice
              </label>
              <select
                value={invoiceId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setInvoiceId(nextId);
                  const found = invoices.find((i) => i.id === nextId);
                  if (found) setAmount(String(found.grandTotal));
                }}
                className={`w-full px-3 py-2 text-xs ${CONSOLE_UI.input}`}
              >
                <option value="">General / Advance Payment</option>
                {openInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} — {inv.periodLabel} ({formatPKR(inv.grandTotal)} ·{' '}
                    {inv.status.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Payment Method
              </label>
              <select
                value={methodUsed}
                onChange={(e) => setMethodUsed(e.target.value)}
                className={`w-full px-3 py-2 text-xs ${CONSOLE_UI.input}`}
              >
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Raast QR">Raast ID / QR</option>
                <option value="Till ID">Merchant Till ID / QR</option>
                <option value="WhatsApp Assisted">WhatsApp Assisted Transfer</option>
              </select>
            </div>

            {methodUsed === 'Bank Transfer' && paymentSettings.bankAccounts.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                  Destination Bank Account
                </label>
                <select
                  value={bankAccountId}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  className={`w-full px-3 py-2 text-xs ${CONSOLE_UI.input}`}
                >
                  {paymentSettings.bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bankName} ({b.accountNumber})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Amount Paid (PKR)
              </label>
              <input
                type="number"
                required
                min={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 12500"
                className={`w-full px-3 py-2 text-xs font-mono tabular-nums ${CONSOLE_UI.input}`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Transaction / Reference ID
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={transactionRef}
                onChange={(e) => setTransactionRef(e.target.value)}
                placeholder="e.g. RAAST-902184 or IBFT Ref"
                className={`w-full px-3 py-2 text-xs font-mono ${CONSOLE_UI.input}`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Payment Date
              </label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className={`w-full px-3 py-2 text-xs ${CONSOLE_UI.input}`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Transfer Notes (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Sender account title or remarks"
                className={`w-full px-3 py-2 text-xs ${CONSOLE_UI.input}`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase text-[var(--console-muted)] mb-1">
                Payment Screenshot (JPG, PNG, WEBP · max 3 MB)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={proofInputRef}
                  id="payment-proof-file-input"
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  onChange={handleSelectProof}
                  className="hidden"
                />
                <label
                  htmlFor="payment-proof-file-input"
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold cursor-pointer ${CONSOLE_UI.btnSecondary}`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {proofFile ? 'Change Screenshot' : 'Choose Screenshot'}
                </label>
                {proofFile && (
                  <div className="flex items-center gap-2">
                    <img
                      src={proofFile.previewDataUrl}
                      alt="Proof preview"
                      className="w-11 h-11 rounded-[10px] object-cover border border-[var(--console-glass-border)]"
                    />
                    <span className="text-xs text-[var(--console-muted)] max-w-[180px] truncate">
                      {proofFile.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => setProofFile(null)}
                      className="text-[var(--console-muted)] hover:text-[var(--console-danger-text)]"
                      aria-label="Clear selected screenshot"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {formMsg && (
            <div
              className={`rounded-[16px] px-3.5 py-2.5 text-xs ${
                formMsg.type === 'ok' ? CONSOLE_UI.badgeSuccess : CONSOLE_UI.badgeDanger
              }`}
            >
              {formMsg.text}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className={`px-4 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 ${CONSOLE_UI.btnPrimary}`}
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Submit Payment Proof
            </button>
          </div>
        </form>
      </div>

      {/* Submission History */}
      <div className={`${CONSOLE_UI.cardLg} p-4 sm:p-5 space-y-3`}>
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-[var(--console-accent)]" />
          <h3 className="text-sm font-bold text-[var(--console-text)]">
            Payment Submission History
          </h3>
        </div>

        {submissions.length === 0 ? (
          <div className="text-xs text-[var(--console-muted)] py-4 text-center">
            No payment proofs submitted yet.
          </div>
        ) : (
          <div className="space-y-3">
            {submissions.map((sub) => (
              <SubmissionRow key={sub.id} sub={sub} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const SubmissionRow: React.FC<{ sub: PaymentSubmission }> = ({ sub }) => {
  const statusStyles: Record<PaymentProofStatus, { cls: string; icon: React.ReactNode; label: string }> = {
    pending: {
      cls: CONSOLE_UI.badgeWarning,
      icon: <Loader2 className="w-3.5 h-3.5" />,
      label: 'Pending Verification',
    },
    approved: {
      cls: CONSOLE_UI.badgeSuccess,
      icon: <CheckCircle2 className="w-3.5 h-3.5" />,
      label: 'Approved',
    },
    rejected: {
      cls: CONSOLE_UI.badgeDanger,
      icon: <XCircle className="w-3.5 h-3.5" />,
      label: 'Rejected',
    },
  };
  const badge = statusStyles[sub.status];

  return (
    <div
      className={`${CONSOLE_UI.subSurface} p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <ProtectedProofImage
          src={sub.proofImageUrl}
          alt={`Payment proof ${sub.transactionRef}`}
          className="h-16 w-20 shrink-0"
        />
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-[var(--console-text)] font-mono tabular-nums">
              {formatPKR(sub.amount)}
            </span>
            <span className="text-xs font-mono text-[var(--console-muted)]">
              {sub.transactionRef}
            </span>
            {sub.invoiceNumber && (
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded-[10px] ${CONSOLE_UI.badgeNeutral}`}
              >
                {sub.invoiceNumber}
              </span>
            )}
          </div>
          <div className="text-xs text-[var(--console-muted)]">
            {sub.methodUsed} · Paid {formatDateOnly(sub.paymentDate)} · Submitted{' '}
            {formatDateTime(sub.createdAt)} by {sub.submittedByName}
          </div>
          {sub.status === 'rejected' && sub.rejectionRemark && (
            <div className={`text-xs rounded-[12px] px-2.5 py-1 mt-1 ${CONSOLE_UI.badgeDanger}`}>
              Rejection Reason: {sub.rejectionRemark}
            </div>
          )}
          {sub.status === 'approved' && sub.reviewedAt && (
            <div className="text-[11px] text-[var(--console-success-text)]">
              Approved {formatDateTime(sub.reviewedAt)} by {sub.reviewedByName}
            </div>
          )}
        </div>
      </div>

      <div
        className={`self-start sm:self-center inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[12px] border text-[11px] font-semibold shrink-0 ${badge.cls}`}
      >
        {badge.icon}
        {badge.label}
      </div>
    </div>
  );
};
