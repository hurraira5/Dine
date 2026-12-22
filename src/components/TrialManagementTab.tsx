import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sliders,
  X,
  XCircle,
} from 'lucide-react';
import type { RestaurantTrialConfig, RestaurantTrialInfo } from '../../shared/types.ts';
import { apiRequest, formatDateOnly } from '../lib/api.ts';
import { ConfirmModal } from './SharedUi.tsx';

interface TrialRow {
  restaurantId: string;
  name: string;
  slug: string;
  suspended: boolean;
  orderingEnabled: boolean;
  createdAt: string;
  activatedAt: string;
  trial: RestaurantTrialConfig | null;
  trialInfo: RestaurantTrialInfo;
  bossCount: number;
  activeBossCount: number;
  managerCount: number;
  activeManagerCount: number;
  branchesCount: number;
}

interface TrialsSummary {
  totalRestaurants: number;
  activeTrials: number;
  expiringSoon: number;
  expiredTrials: number;
  noTrialLimit: number;
}

interface TrialsResponse {
  summary: TrialsSummary;
  trials: TrialRow[];
}

interface TrialManagementTabProps {
  canEdit: boolean;
  onChanged: () => Promise<void> | void;
  onFlash: (msg: string) => void;
  onCountChange?: (expiredCount: number) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toDateInputValue(iso?: string | null): string {
  if (!iso) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString().slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

function previewExpiry(startDateStr: string, durationRaw: string): {
  valid: boolean;
  startIso?: string;
  expiresIso?: string;
  remainingDays?: number;
  isExpired?: boolean;
} {
  const days = Number(durationRaw);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return { valid: false };
  }
  const baseMs = /^\d{4}-\d{2}-\d{2}$/.test(startDateStr)
    ? Date.parse(`${startDateStr}T00:00:00.000Z`)
    : Date.now();
  if (Number.isNaN(baseMs)) return { valid: false };
  const expMs = baseMs + days * DAY_MS;
  const nowMs = Date.now();
  const isExpired = nowMs >= expMs;
  const remainingDays = isExpired ? 0 : Math.max(0, Math.ceil((expMs - nowMs) / DAY_MS));
  return {
    valid: true,
    startIso: new Date(baseMs).toISOString(),
    expiresIso: new Date(expMs).toISOString(),
    remainingDays,
    isExpired,
  };
}

function previewExtend(row: TrialRow, addDaysRaw: string): {
  valid: boolean;
  newExpiresIso?: string;
  totalRemaining?: number;
} {
  const addDays = Number(addDaysRaw);
  if (!Number.isInteger(addDays) || addDays < 1 || addDays > 3650) {
    return { valid: false };
  }
  const nowMs = Date.now();
  const existingExpMs = row.trialInfo.expiresAt ? Date.parse(row.trialInfo.expiresAt) : NaN;
  const baseMs =
    row.trialInfo.enabled && !Number.isNaN(existingExpMs) && existingExpMs > nowMs
      ? existingExpMs
      : nowMs;
  const newExpMs = baseMs + addDays * DAY_MS;
  return {
    valid: true,
    newExpiresIso: new Date(newExpMs).toISOString(),
    totalRemaining: Math.max(0, Math.ceil((newExpMs - nowMs) / DAY_MS)),
  };
}

export const TrialManagementTab: React.FC<TrialManagementTabProps> = ({
  canEdit,
  onChanged,
  onFlash,
  onCountChange,
}) => {
  const [data, setData] = useState<TrialsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expiring' | 'expired' | 'none'>('all');

  // Assign / Modify modal
  const [editingRow, setEditingRow] = useState<TrialRow | null>(null);
  const [durationInput, setDurationInput] = useState('14');
  const [startDateInput, setStartDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  // Extend modal
  const [extendingRow, setExtendingRow] = useState<TrialRow | null>(null);
  const [extendDaysInput, setExtendDaysInput] = useState('14');
  const [extending, setExtending] = useState(false);

  // Confirm modal for ending trial / restoring full access
  const [confirmEndRow, setConfirmEndRow] = useState<TrialRow | null>(null);
  const [endingBusy, setEndingBusy] = useState(false);

  const loadTrials = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<TrialsResponse>('/api/super/trials');
      setData(res);
      onCountChange?.(res.summary.expiredTrials);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to load trial management data.');
    } finally {
      setLoading(false);
    }
  }, [onFlash, onCountChange]);

  useEffect(() => {
    loadTrials();
  }, [loadTrials]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.trials.filter((row) => {
      if (statusFilter === 'active' && row.trialInfo.status !== 'active') return false;
      if (
        statusFilter === 'expiring' &&
        !(
          row.trialInfo.status === 'active' &&
          row.trialInfo.remainingDays !== null &&
          row.trialInfo.remainingDays <= 7
        )
      ) {
        return false;
      }
      if (statusFilter === 'expired' && row.trialInfo.status !== 'expired') return false;
      if (statusFilter === 'none' && row.trialInfo.status !== 'none') return false;
      if (!q) return true;
      return row.name.toLowerCase().includes(q) || row.slug.toLowerCase().includes(q);
    });
  }, [data, search, statusFilter]);

  const openAssignModal = (row: TrialRow) => {
    setEditingRow(row);
    setDurationInput(row.trialInfo.durationDays ? String(row.trialInfo.durationDays) : '14');
    setStartDateInput(
      row.trialInfo.enabled && row.trialInfo.startedAt
        ? toDateInputValue(row.trialInfo.startedAt)
        : new Date().toISOString().slice(0, 10)
    );
  };

  const openExtendModal = (row: TrialRow) => {
    setExtendingRow(row);
    setExtendDaysInput('15');
  };

  const handleSaveTrial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    const days = Number(durationInput);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      onFlash('Enter a whole number of trial days between 1 and 3650.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{
        summary: string;
        reenabledUsersCount: number;
        disabledUsersCount: number;
      }>(`/api/super/restaurants/${editingRow.restaurantId}/trial`, {
        method: 'PUT',
        body: {
          mode: editingRow.trialInfo.enabled ? 'modify' : 'assign',
          durationDays: days,
          startDate: startDateInput,
        },
      });
      onFlash(res.summary || `Updated free trial for ${editingRow.name}.`);
      setEditingRow(null);
      await loadTrials();
      await onChanged();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to save trial duration.');
    } finally {
      setSaving(false);
    }
  };

  const handleExtendTrial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendingRow) return;
    const days = Number(extendDaysInput);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      onFlash('Enter a whole number of extension days between 1 and 3650.');
      return;
    }
    setExtending(true);
    try {
      const res = await apiRequest<{ summary: string }>(
        `/api/super/restaurants/${extendingRow.restaurantId}/trial`,
        {
          method: 'PUT',
          body: {
            mode: 'extend',
            durationDays: days,
          },
        }
      );
      onFlash(res.summary || `Extended free trial for ${extendingRow.name}.`);
      setExtendingRow(null);
      await loadTrials();
      await onChanged();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to extend trial.');
    } finally {
      setExtending(false);
    }
  };

  const handleConfirmEndTrial = async () => {
    if (!confirmEndRow) return;
    setEndingBusy(true);
    try {
      const res = await apiRequest<{ summary: string }>(
        `/api/super/restaurants/${confirmEndRow.restaurantId}/trial`,
        {
          method: 'PUT',
          body: { mode: 'disable' },
        }
      );
      onFlash(res.summary || `Removed free trial limit for ${confirmEndRow.name}.`);
      setConfirmEndRow(null);
      await loadTrials();
      await onChanged();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to end free trial.');
    } finally {
      setEndingBusy(false);
    }
  };

  const editPreview = previewExpiry(startDateInput, durationInput);
  const extendPreview = extendingRow ? previewExtend(extendingRow, extendDaysInput) : null;

  return (
    <div className="space-y-6">
      {/* Header & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[var(--console-text)]">
            Custom Free Trial Management
          </h2>
          <p className="text-xs text-[var(--console-muted)] mt-1">
            Assign any custom number of trial days per restaurant. Expired trials automatically disable Boss and Manager logins while preserving all restaurant data.
          </p>
        </div>
        <button
          type="button"
          onClick={loadTrials}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border border-[var(--console-glass-border)] bg-[var(--console-glass)] text-[var(--console-text)] hover:bg-[var(--console-glass-hover)] transition-colors shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--console-muted)]">
            <span>Active Trials</span>
            <CheckCircle2 className="w-4 h-4 text-[var(--console-success-text)]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[var(--console-success-text)] mt-2 tabular-nums">
            {data?.summary.activeTrials ?? '—'}
          </div>
        </div>

        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--console-muted)]">
            <span>Expiring Soon (≤ 7d)</span>
            <AlertTriangle className="w-4 h-4 text-[var(--console-warning-text)]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[var(--console-warning-text)] mt-2 tabular-nums">
            {data?.summary.expiringSoon ?? '—'}
          </div>
        </div>

        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--console-muted)]">
            <span>Expired Trials</span>
            <ShieldAlert className="w-4 h-4 text-[var(--console-danger-text)]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[var(--console-danger-text)] mt-2 tabular-nums">
            {data?.summary.expiredTrials ?? '—'}
          </div>
        </div>

        <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--console-muted)]">
            <span>No Trial Limit</span>
            <Clock className="w-4 h-4 text-[var(--console-muted)]" />
          </div>
          <div className="text-2xl font-mono font-bold text-[var(--console-text)] mt-2 tabular-nums">
            {data?.summary.noTrialLimit ?? '—'}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] p-4 flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="w-4 h-4 text-[var(--console-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search restaurant by name or slug..."
            className="w-full h-10 pl-9 pr-3 rounded-xl text-xs bg-[var(--console-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] focus:outline-none focus:border-[var(--console-accent)]"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active Trials' },
              { id: 'expiring', label: 'Expiring ≤ 7d' },
              { id: 'expired', label: 'Expired' },
              { id: 'none', label: 'No Limit' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                statusFilter === f.id
                  ? 'bg-[var(--console-accent)] border-[var(--console-accent)] text-white'
                  : 'bg-[var(--console-surface)] border-[var(--console-glass-border)] text-[var(--console-muted)] hover:text-[var(--console-text)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table / List */}
      <div className="bg-[var(--console-glass)] backdrop-blur-[24px] border border-[var(--console-glass-border)] rounded-[20px] overflow-hidden">
        {loading && !data ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[var(--console-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--console-accent)]" />
            Loading restaurant trials...
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--console-muted)]">
            No restaurants match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[var(--console-divider)] text-[11px] uppercase tracking-wider text-[var(--console-muted)]">
                  <th className="py-3.5 px-4 font-semibold">Restaurant</th>
                  <th className="py-3.5 px-4 font-semibold">Trial Status</th>
                  <th className="py-3.5 px-4 font-semibold">Duration</th>
                  <th className="py-3.5 px-4 font-semibold">Start Date</th>
                  <th className="py-3.5 px-4 font-semibold">Expiry Date</th>
                  <th className="py-3.5 px-4 font-semibold">Remaining</th>
                  <th className="py-3.5 px-4 font-semibold">Boss / Manager Access</th>
                  {canEdit && <th className="py-3.5 px-4 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--console-divider)] text-xs">
                {filteredRows.map((row) => {
                  const ti = row.trialInfo;
                  const expiringSoon =
                    ti.status === 'active' && ti.remainingDays !== null && ti.remainingDays <= 7;
                  const totalAutoDisabled = ti.disabledBossCount + ti.disabledManagerCount;
                  return (
                    <tr
                      key={row.restaurantId}
                      className="hover:bg-[var(--console-sub-surface)] transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[var(--console-text)]">{row.name}</div>
                        <div className="text-[11px] text-[var(--console-muted)] mt-0.5">
                          {row.slug} · {row.branchesCount} branch{row.branchesCount === 1 ? '' : 'es'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {ti.status === 'active' ? (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                              expiringSoon
                                ? 'bg-[var(--console-warning-soft)] border-[var(--console-warning-border)] text-[var(--console-warning-text)]'
                                : 'bg-[var(--console-success-soft)] border-[var(--console-success-border)] text-[var(--console-success-text)]'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            {expiringSoon ? 'Expiring Soon' : 'Active Trial'}
                          </span>
                        ) : ti.status === 'expired' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-[var(--console-danger-soft)] border-[var(--console-danger-border)] text-[var(--console-danger-text)]">
                            <XCircle className="w-3 h-3" />
                            Trial Expired
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border border-[var(--console-glass-border)] bg-[var(--console-surface)] text-[var(--console-muted)]">
                            No Trial Limit
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 font-mono tabular-nums text-[var(--console-text)]">
                        {ti.durationDays ? `${ti.durationDays} days` : '—'}
                      </td>

                      <td className="py-3.5 px-4 text-[var(--console-text)] whitespace-nowrap">
                        {ti.startedAt ? formatDateOnly(ti.startedAt) : '—'}
                      </td>

                      <td className="py-3.5 px-4 text-[var(--console-text)] whitespace-nowrap">
                        {ti.expiresAt ? formatDateOnly(ti.expiresAt) : '—'}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {ti.status === 'active' ? (
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              expiringSoon
                                ? 'text-[var(--console-warning-text)]'
                                : 'text-[var(--console-success-text)]'
                            }`}
                          >
                            {ti.remainingDays === 0
                              ? 'Expires today'
                              : `${ti.remainingDays} day${ti.remainingDays === 1 ? '' : 's'} left`}
                          </span>
                        ) : ti.status === 'expired' ? (
                          <span className="font-mono font-bold tabular-nums text-[var(--console-danger-text)]">
                            {ti.expiredDaysAgo === 0
                              ? 'Expired today'
                              : `Expired ${ti.expiredDaysAgo}d ago`}
                          </span>
                        ) : (
                          <span className="text-[var(--console-muted)]">Unlimited</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="space-y-0.5 text-[11px]">
                          <div className="text-[var(--console-text)]">
                            Boss: {row.activeBossCount}/{row.bossCount} active · Managers:{' '}
                            {row.activeManagerCount}/{row.managerCount} active
                          </div>
                          {totalAutoDisabled > 0 && (
                            <div className="text-[var(--console-danger-text)] font-semibold">
                              {totalAutoDisabled} auto-disabled by trial expiry
                            </div>
                          )}
                        </div>
                      </td>

                      {canEdit && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => openAssignModal(row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[var(--console-accent)] text-white hover:opacity-90 transition-opacity"
                            >
                              {ti.enabled ? (
                                <>
                                  <Sliders className="w-3 h-3" /> Modify
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3 h-3" /> Assign Trial
                                </>
                              )}
                            </button>
                            {ti.enabled && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openExtendModal(row)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-[var(--console-success-border)] bg-[var(--console-success-soft)] text-[var(--console-success-text)] hover:opacity-90 transition-opacity"
                                >
                                  <Calendar className="w-3 h-3" /> Extend
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmEndRow(row)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-[var(--console-glass-border)] bg-[var(--console-surface)] text-[var(--console-muted)] hover:text-[var(--console-text)] transition-colors"
                                >
                                  End Trial
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Assign / Modify Custom Trial Modal */}
      {editingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[22px] border border-[var(--console-glass-border)] bg-[var(--console-surface)] text-[var(--console-text)] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--console-divider)] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold">
                  {editingRow.trialInfo.enabled ? 'Modify Free Trial' : 'Assign Custom Free Trial'}
                </h3>
                <p className="text-xs text-[var(--console-muted)]">{editingRow.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1.5 rounded-lg text-[var(--console-muted)] hover:bg-[var(--console-sub-surface)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTrial} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Trial Duration (Any Number of Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  required
                  value={durationInput}
                  onChange={(e) => setDurationInput(e.target.value)}
                  placeholder="Enter any days (e.g. 7, 14, 15, 30, 45, 60)"
                  className="w-full h-11 px-3.5 rounded-xl text-sm font-mono bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] focus:outline-none focus:border-[var(--console-accent)]"
                />
                <p className="text-[11px] text-[var(--console-muted)] mt-1">
                  Enter any positive whole number of days (1–3650). Not restricted to preset durations.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">Trial Start Date</label>
                <input
                  type="date"
                  required
                  value={startDateInput}
                  onChange={(e) => setStartDateInput(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl text-sm bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] focus:outline-none focus:border-[var(--console-accent)]"
                />
              </div>

              {editPreview.valid && editPreview.startIso && editPreview.expiresIso && (
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                    editPreview.isExpired
                      ? 'bg-[var(--console-danger-soft)] border-[var(--console-danger-border)] text-[var(--console-danger-text)]'
                      : 'bg-[var(--console-success-soft)] border-[var(--console-success-border)] text-[var(--console-success-text)]'
                  }`}
                >
                  <div className="flex justify-between gap-2">
                    <span>Start Date:</span>
                    <span className="font-semibold">{formatDateOnly(editPreview.startIso)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Calculated Expiry Date:</span>
                    <span className="font-semibold">{formatDateOnly(editPreview.expiresIso)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Status:</span>
                    <span className="font-bold">
                      {editPreview.isExpired
                        ? 'Expired (Boss & Managers will be auto-disabled)'
                        : `${editPreview.remainingDays} day${editPreview.remainingDays === 1 ? '' : 's'} remaining`}
                    </span>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-[var(--console-muted)]">
                All restaurant orders, menus, customers, and history are strictly preserved when a trial expires. Extending or reactivating later automatically re-enables trial-disabled accounts.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-text)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !editPreview.valid}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[var(--console-accent)] text-white disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingRow.trialInfo.enabled ? 'Save Changes' : 'Assign Trial'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Extend Trial Modal */}
      {extendingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[22px] border border-[var(--console-glass-border)] bg-[var(--console-surface)] text-[var(--console-text)] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--console-divider)] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold">Extend Free Trial</h3>
                <p className="text-xs text-[var(--console-muted)]">{extendingRow.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setExtendingRow(null)}
                className="p-1.5 rounded-lg text-[var(--console-muted)] hover:bg-[var(--console-sub-surface)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleExtendTrial} className="p-5 space-y-4">
              <div className="p-3 rounded-xl bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-xs flex justify-between gap-2">
                <span className="text-[var(--console-muted)]">Current Expiry:</span>
                <span className="font-semibold">
                  {extendingRow.trialInfo.expiresAt
                    ? formatDateOnly(extendingRow.trialInfo.expiresAt)
                    : '—'}
                  {extendingRow.trialInfo.status === 'expired' ? ' (Expired)' : ''}
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Additional Days to Add
                </label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  required
                  value={extendDaysInput}
                  onChange={(e) => setExtendDaysInput(e.target.value)}
                  placeholder="Enter any number of extra days"
                  className="w-full h-11 px-3.5 rounded-xl text-sm font-mono bg-[var(--console-sub-surface)] border border-[var(--console-glass-border)] text-[var(--console-text)] focus:outline-none focus:border-[var(--console-accent)]"
                />
                <p className="text-[11px] text-[var(--console-muted)] mt-1">
                  If the trial has already expired, extra days are counted from today and trial-disabled Boss/Manager accounts are re-enabled immediately.
                </p>
              </div>

              {extendPreview?.valid && extendPreview.newExpiresIso && (
                <div className="p-3.5 rounded-xl border bg-[var(--console-success-soft)] border-[var(--console-success-border)] text-[var(--console-success-text)] text-xs space-y-1">
                  <div className="flex justify-between gap-2">
                    <span>New Expiry Date:</span>
                    <span className="font-semibold">{formatDateOnly(extendPreview.newExpiresIso)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>New Remaining Time:</span>
                    <span className="font-bold">
                      {extendPreview.totalRemaining} day{extendPreview.totalRemaining === 1 ? '' : 's'} left
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExtendingRow(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--console-glass-border)] bg-[var(--console-sub-surface)] text-[var(--console-text)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={extending || !extendPreview?.valid}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[var(--console-accent)] text-white disabled:opacity-50"
                >
                  {extending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Extend Trial
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm End Trial */}
      <ConfirmModal
        open={Boolean(confirmEndRow)}
        title={confirmEndRow ? `End Free Trial for ${confirmEndRow.name}?` : ''}
        description="This removes the trial expiry limit and restores normal access. Any Boss or Manager accounts previously auto-disabled by trial expiry will be re-enabled immediately (manually disabled accounts stay disabled)."
        confirmLabel="End Trial & Restore Access"
        tone="warning"
        loading={endingBusy}
        onCancel={() => setConfirmEndRow(null)}
        onConfirm={handleConfirmEndTrial}
      />
    </div>
  );
};
