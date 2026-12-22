import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, RefreshCw } from 'lucide-react';
import type { AttendanceStatus } from '../../shared/types.ts';
import { apiRequest } from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';

interface MonthlyGridRow {
  employeeId: string;
  employeeName: string;
  userCode?: string;
  username: string;
  role: string;
  branchId: string;
  designationName: string;
  isRider: boolean;
  disabled: boolean;
  days: Record<string, { status: AttendanceStatus; note?: string; finalized: boolean }>;
  totals: {
    present: number;
    late: number;
    halfDay: number;
    excused: number;
    absent: number;
  };
}

interface MonthlyGridResponse {
  month: string;
  daysInMonth: number;
  dates: string[];
  rows: MonthlyGridRow[];
  branches?: { id: string; name: string }[];
}

interface MonthlyAttendanceGridProps {
  endpoint: '/api/manager/attendance/monthly' | '/api/boss/attendance/monthly';
  defaultMonth: string;
  refreshKey?: number;
  branches?: { id: string; name: string }[];
  title?: string;
}

const STATUS_BADGE_MAP: Record<
  AttendanceStatus,
  { code: string; label: string; cls: string }
> = {
  present: {
    code: 'P',
    label: 'Present',
    cls: 'bg-[var(--console-success-soft)] text-[var(--console-success-text)] border-[var(--console-success-border)]',
  },
  late: {
    code: 'L',
    label: 'Late',
    cls: 'bg-[var(--console-warning-soft)] text-[var(--console-warning-text)] border-[var(--console-warning-border)]',
  },
  half_day: {
    code: 'H',
    label: 'Half Day',
    cls: 'bg-[var(--console-accent-soft)] text-[var(--console-accent)] border-[var(--console-accent-border)]',
  },
  excused_leave: {
    code: 'E',
    label: 'Excused Leave',
    cls: 'bg-[var(--console-glass)] text-[var(--console-text)] border-[var(--console-glass-border)]',
  },
  absent: {
    code: 'A',
    label: 'Absent',
    cls: 'bg-[var(--console-danger-soft)] text-[var(--console-danger-text)] border-[var(--console-danger-border)]',
  },
};

export const MonthlyAttendanceGrid: React.FC<MonthlyAttendanceGridProps> = ({
  endpoint,
  defaultMonth,
  refreshKey = 0,
  branches,
  title,
}) => {
  const [month, setMonth] = useState(defaultMonth);
  const [branchId, setBranchId] = useState('all');
  const [roleFilter, setRoleFilter] = useState<'all' | 'riders' | 'non_riders'>('all');
  const [grid, setGrid] = useState<MonthlyGridResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadGrid = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ month });
      if (endpoint.includes('/boss/') && branchId && branchId !== 'all') {
        qs.set('branchId', branchId);
      }
      const res = await apiRequest<MonthlyGridResponse>(`${endpoint}?${qs.toString()}`);
      setGrid(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load monthly attendance calendar.');
    } finally {
      setLoading(false);
    }
  }, [endpoint, month, branchId]);

  useEffect(() => {
    loadGrid();
  }, [loadGrid, refreshKey]);

  const branchOptions = branches || grid?.branches || [];
  const filteredRows = (grid?.rows || []).filter((row) => {
    if (roleFilter === 'riders') return row.isRider;
    if (roleFilter === 'non_riders') return !row.isRider;
    return true;
  });

  return (
    <div className={`${CONSOLE_UI.cardSm} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[var(--console-accent)]" />
            {title || 'Monthly Attendance Calendar'}
          </h3>
          <p className="text-xs text-[var(--console-muted)]">
            Full daily attendance matrix across staff, managers, and riders synced in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className={`h-9 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
          />

          {endpoint.includes('/boss/') && branchOptions.length > 0 && (
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
            >
              <option value="all">All Branches</option>
              {branchOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | 'riders' | 'non_riders')}
            className={`h-9 px-3 text-xs ${CONSOLE_UI.input}`}
          >
            <option value="all">All Personnel</option>
            <option value="non_riders">Managers & Kitchen/Counter Staff</option>
            <option value="riders">Riders Only</option>
          </select>

          <button
            type="button"
            onClick={loadGrid}
            className={`h-9 px-3 text-xs font-semibold inline-flex items-center gap-1.5 ${CONSOLE_UI.btnSecondary}`}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--console-muted)]">
        <span className="font-mono"><strong className="text-[var(--console-success-text)]">P</strong> Present</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono"><strong className="text-[var(--console-warning-text)]">L</strong> Late</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono"><strong className="text-[var(--console-accent)]">H</strong> Half Day</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono"><strong className="text-[var(--console-text)]">E</strong> Excused Leave</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono"><strong className="text-[var(--console-danger-text)]">A</strong> Absent</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono">· Unmarked</span>
      </div>

      {error && (
        <div className="p-3 rounded-[14px] border border-[var(--console-danger-border)] bg-[var(--console-danger-soft)] text-xs text-[var(--console-danger-text)]">
          {error}
        </div>
      )}

      {loading && !grid ? (
        <div className="py-8 text-center text-xs text-[var(--console-muted)]">
          Loading monthly attendance matrix...
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="py-8 text-center text-xs text-[var(--console-muted)]">
          No employees or riders found for this selection.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-surface)]">
          <table className="w-full text-left text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--console-divider)] bg-[#FAF8F5] text-[var(--console-muted)]">
                <th className="sticky left-0 z-10 bg-[#FAF8F5] py-2.5 px-3 font-semibold min-w-[170px] border-r border-[var(--console-divider)]">
                  Employee
                </th>
                {(grid?.dates || []).map((d) => (
                  <th
                    key={d}
                    className="py-2 px-1 text-center font-mono tabular-nums min-w-[28px]"
                  >
                    {Number(d.slice(8, 10))}
                  </th>
                ))}
                <th className="py-2 px-2 text-center font-mono border-l border-[var(--console-divider)]">P</th>
                <th className="py-2 px-2 text-center font-mono">L</th>
                <th className="py-2 px-2 text-center font-mono">H</th>
                <th className="py-2 px-2 text-center font-mono">E</th>
                <th className="py-2 px-2 text-center font-mono">A</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--console-divider)]">
              {filteredRows.map((row) => (
                <tr key={row.employeeId} className="hover:bg-[var(--console-glass-hover)]">
                  <td className="sticky left-0 z-10 bg-[#FFFFFF] py-2 px-3 border-r border-[var(--console-divider)]">
                    <div className="font-semibold text-[var(--console-text)] truncate max-w-[160px]">
                      {row.employeeName}
                    </div>
                    {row.userCode && (
                      <div className="text-[10px] font-mono text-[var(--console-muted)]">
                        ID: {row.userCode}
                      </div>
                    )}
                    <div className="text-[10px] text-[var(--console-muted)] truncate max-w-[160px]">
                      {row.designationName}
                      {row.isRider ? ' · Rider' : ''}
                    </div>
                  </td>
                  {(grid?.dates || []).map((d) => {
                    const entry = row.days[d];
                    const meta = entry ? STATUS_BADGE_MAP[entry.status] : null;
                    return (
                      <td key={d} className="p-1 text-center">
                        {meta ? (
                          <span
                            title={`${d}: ${meta.label}${entry?.note ? ` (${entry.note})` : ''}`}
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-[7px] border font-mono font-bold text-[10px] ${meta.cls}`}
                          >
                            {meta.code}
                          </span>
                        ) : (
                          <span
                            title={`${d}: Unmarked`}
                            className="inline-flex items-center justify-center w-6 h-6 text-[var(--console-muted)]/50 font-mono"
                          >
                            ·
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2 px-2 text-center font-mono font-semibold tabular-nums text-[var(--console-success-text)] border-l border-[var(--console-divider)]">
                    {row.totals.present}
                  </td>
                  <td className="py-2 px-2 text-center font-mono font-semibold tabular-nums text-[var(--console-warning-text)]">
                    {row.totals.late}
                  </td>
                  <td className="py-2 px-2 text-center font-mono font-semibold tabular-nums text-[var(--console-accent)]">
                    {row.totals.halfDay}
                  </td>
                  <td className="py-2 px-2 text-center font-mono font-semibold tabular-nums">
                    {row.totals.excused}
                  </td>
                  <td className="py-2 px-2 text-center font-mono font-semibold tabular-nums text-[var(--console-danger-text)]">
                    {row.totals.absent}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
