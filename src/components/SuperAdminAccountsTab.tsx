import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type {
  ActivityLog,
  PublicUser,
  SuperAdminActionKey,
  SuperAdminModuleKey,
  SuperAdminPermissions,
} from '../../shared/types.ts';
import { apiRequest, formatDateTime } from '../lib/api.ts';
import { CONSOLE_UI } from '../lib/consoleTheme.ts';
import { ConfirmModal } from './SharedUi.tsx';

interface ModuleSchemaEntry {
  key: SuperAdminModuleKey;
  label: string;
  actions: SuperAdminActionKey[];
}

interface SuperAdminsListPayload {
  superAdmins: PublicUser[];
  modulesSchema: ModuleSchemaEntry[];
  auditLogs: ActivityLog[];
}

const DEFAULT_MODULES: ModuleSchemaEntry[] = [
  { key: 'dashboard', label: 'Dashboard Overview', actions: ['view'] },
  { key: 'restaurants', label: 'Restaurants & Branches', actions: ['view', 'create', 'edit', 'delete', 'manage'] },
  { key: 'invoices', label: 'Invoices & Billing', actions: ['view', 'create', 'edit', 'delete', 'manage'] },
  { key: 'payments', label: 'Payment Verification', actions: ['view', 'approve', 'reject', 'verify', 'manage'] },
  { key: 'reports', label: 'Reports & Customer Insights', actions: ['view', 'export'] },
  { key: 'branding', label: 'Themes, Receipts & Login Branding', actions: ['view', 'edit', 'manage'] },
  { key: 'users', label: 'Console Users & Domains', actions: ['view', 'create', 'edit', 'delete', 'manage'] },
];

const ACTION_LABELS: Record<SuperAdminActionKey, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  approve: 'Approve',
  reject: 'Reject',
  verify: 'Verify',
  export: 'Export',
  manage: 'Manage',
};

const PERMISSION_PRESETS: {
  id: string;
  label: string;
  perms: SuperAdminPermissions;
}[] = [
  {
    id: 'operations',
    label: 'Operations Officer',
    perms: {
      fullAccess: false,
      modules: {
        dashboard: ['view'],
        restaurants: ['view', 'create', 'edit', 'manage'],
        reports: ['view', 'export'],
      },
    },
  },
  {
    id: 'finance',
    label: 'Finance & Billing Officer',
    perms: {
      fullAccess: false,
      modules: {
        dashboard: ['view'],
        invoices: ['view', 'create', 'edit', 'manage'],
        payments: ['view', 'approve', 'reject', 'verify', 'manage'],
        reports: ['view', 'export'],
      },
    },
  },
  {
    id: 'branding',
    label: 'Brand & Domains Manager',
    perms: {
      fullAccess: false,
      modules: {
        dashboard: ['view'],
        restaurants: ['view'],
        branding: ['view', 'edit', 'manage'],
        users: ['view', 'manage'],
      },
    },
  },
  {
    id: 'readonly',
    label: 'Auditor (View Only)',
    perms: {
      fullAccess: false,
      modules: {
        dashboard: ['view'],
        restaurants: ['view'],
        invoices: ['view'],
        payments: ['view'],
        reports: ['view'],
        users: ['view'],
      },
    },
  },
];

function summarizePermissions(perms?: SuperAdminPermissions): string {
  if (!perms) return 'No modules granted';
  if (perms.fullAccess) return 'Full Platform Access (All Modules)';
  const parts = Object.entries(perms.modules || {})
    .filter(([, acts]) => Array.isArray(acts) && acts.length > 0)
    .map(([mod, acts]) => `${mod}: ${(acts || []).join(', ')}`);
  return parts.length > 0 ? parts.join(' · ') : 'No modules granted';
}

interface SuperAdminAccountsTabProps {
  currentUserId: string;
  onFlash: (text: string, tone?: 'info' | 'error') => void;
  onRefreshOverview?: () => Promise<void>;
}

export const SuperAdminAccountsTab: React.FC<SuperAdminAccountsTabProps> = ({
  currentUserId,
  onFlash,
  onRefreshOverview,
}) => {
  const [superAdmins, setSuperAdmins] = useState<PublicUser[]>([]);
  const [modulesSchema, setModulesSchema] = useState<ModuleSchemaEntry[]>(DEFAULT_MODULES);
  const [auditLogs, setAuditLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<PublicUser | null>(null);

  // Create form state
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [permState, setPermState] = useState<SuperAdminPermissions>(
    PERMISSION_PRESETS[0].perms
  );

  // Credential reveal banner
  const [issuedCredential, setIssuedCredential] = useState<{
    username: string;
    password: string;
    label: string;
  } | null>(null);
  const [copiedPass, setCopiedPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PublicUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<SuperAdminsListPayload>('/api/super/super-admins');
      setSuperAdmins(data.superAdmins);
      if (data.modulesSchema?.length) setModulesSchema(data.modulesSchema);
      setAuditLogs(data.auditLogs || []);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to load Super Admin accounts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onFlash]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const toggleModuleAction = (mod: SuperAdminModuleKey, action: SuperAdminActionKey) => {
    setPermState((prev) => {
      const current = prev.modules[mod] || [];
      const exists = current.includes(action);
      let nextModActions = exists
        ? current.filter((a) => a !== action)
        : [...current, action];

      // Auto-include 'view' whenever any mutating action is granted, and strip actions if 'view' is unchecked
      if (action !== 'view' && !exists && !nextModActions.includes('view')) {
        nextModActions = ['view', ...nextModActions];
      }
      if (action === 'view' && exists) {
        nextModActions = [];
      }

      const nextModules = { ...prev.modules };
      if (nextModActions.length > 0) {
        nextModules[mod] = nextModActions;
      } else {
        delete nextModules[mod];
      }
      return { fullAccess: false, modules: nextModules };
    });
  };

  const toggleAllForModule = (entry: ModuleSchemaEntry) => {
    setPermState((prev) => {
      const current = prev.modules[entry.key] || [];
      const hasAll = entry.actions.every((a) => current.includes(a));
      const nextModules = { ...prev.modules };
      if (hasAll) {
        delete nextModules[entry.key];
      } else {
        nextModules[entry.key] = [...entry.actions];
      }
      return { fullAccess: false, modules: nextModules };
    });
  };

  const handleCreateSuperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ user: PublicUser; temporaryPassword: string }>(
        '/api/super/super-admins',
        {
          method: 'POST',
          body: {
            name: formName.trim(),
            email: formEmail.trim(),
            username: formUsername.trim(),
            password: formPassword.trim() || undefined,
            permissions: permState,
          },
        }
      );
      setIssuedCredential({
        username: res.user.username,
        password: res.temporaryPassword,
        label: `Additional Super Admin created (${res.user.name})`,
      });
      setShowCreateModal(false);
      setFormName('');
      setFormEmail('');
      setFormUsername('');
      setFormPassword('');
      onFlash(`Super Admin "${res.user.username}" created.`);
      await loadAccounts();
      if (onRefreshOverview) await onRefreshOverview();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Failed to create Super Admin.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditPermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAdmin) return;
    setSaving(true);
    try {
      await apiRequest(`/api/super/super-admins/${editingAdmin.id}`, {
        method: 'PATCH',
        body: {
          name: formName.trim(),
          email: formEmail.trim(),
          permissions: permState,
        },
      });
      setEditingAdmin(null);
      onFlash(`Updated permissions for ${formName}.`);
      await loadAccounts();
      if (onRefreshOverview) await onRefreshOverview();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Failed to update Super Admin.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDisabled = async (target: PublicUser) => {
    try {
      await apiRequest(`/api/super/super-admins/${target.id}`, {
        method: 'PATCH',
        body: { disabled: !target.disabled },
      });
      onFlash(
        `${target.username} ${!target.disabled ? 'suspended' : 'reactivated'}.`
      );
      await loadAccounts();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to update account status.', 'error');
    }
  };

  const handleResetPassword = async (target: PublicUser) => {
    try {
      const res = await apiRequest<{ user: PublicUser; temporaryPassword: string }>(
        `/api/super/super-admins/${target.id}/reset-password`,
        { method: 'POST' }
      );
      setIssuedCredential({
        username: res.user.username,
        password: res.temporaryPassword,
        label: `One-time password reset for ${res.user.name}`,
      });
      onFlash(`Password reset for ${target.username}.`);
      await loadAccounts();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Password reset failed.', 'error');
    }
  };

  const handleConfirmDeleteAdmin = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/super/super-admins/${pendingDelete.id}`, { method: 'DELETE' });
      onFlash(`Removed Super Admin ${pendingDelete.username}.`);
      setPendingDelete(null);
      await loadAccounts();
      if (onRefreshOverview) await onRefreshOverview();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : 'Unable to delete Super Admin.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const renderPermissionMatrix = () => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--console-muted)]">
          Quick Role Presets
        </span>
        <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(permState.fullAccess)}
            onChange={(e) =>
              setPermState((prev) => ({
                fullAccess: e.target.checked,
                modules: prev.modules || {},
              }))
            }
            className="accent-[var(--console-accent)]"
          />
          <span>Grant Full Access (All Modules Except Managing Super Admins)</span>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        {PERMISSION_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => setPermState(JSON.parse(JSON.stringify(preset.perms)))}
            className={`px-3 py-1.5 text-xs font-medium rounded-[12px] ${CONSOLE_UI.btnSecondary}`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-[16px] border border-[var(--console-glass-border)] bg-[var(--console-surface)]">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--console-divider)] text-[var(--console-muted)]">
              <th className="py-2.5 px-3 font-semibold">Module</th>
              <th className="py-2.5 px-3 font-semibold">Allowed Actions</th>
              <th className="py-2.5 px-3 font-semibold text-right">All</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--console-divider)]">
            {modulesSchema.map((mod) => {
              const selected = permState.fullAccess
                ? mod.actions
                : permState.modules[mod.key] || [];
              const allChecked = mod.actions.every((a) => selected.includes(a));
              return (
                <tr key={mod.key} className="hover:bg-[var(--console-glass)]">
                  <td className="py-2.5 px-3 font-medium whitespace-nowrap">
                    {mod.label}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="flex flex-wrap gap-2">
                      {mod.actions.map((act) => {
                        const checked = selected.includes(act);
                        return (
                          <label
                            key={act}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] border text-[11px] cursor-pointer transition-colors ${
                              checked
                                ? 'bg-[var(--console-accent-soft)] border-[var(--console-accent-border)] text-[var(--console-accent)] font-semibold'
                                : 'bg-[var(--console-glass)] border-[var(--console-glass-border)] text-[var(--console-muted)]'
                            } ${permState.fullAccess ? 'opacity-65 pointer-events-none' : ''}`}
                          >
                            <input
                              type="checkbox"
                              disabled={Boolean(permState.fullAccess)}
                              checked={checked}
                              onChange={() => toggleModuleAction(mod.key, act)}
                              className="accent-[var(--console-accent)]"
                            />
                            {ACTION_LABELS[act] || act}
                          </label>
                        );
                      })}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      disabled={Boolean(permState.fullAccess)}
                      onClick={() => toggleAllForModule(mod)}
                      className="text-[11px] text-[var(--console-accent)] hover:underline disabled:opacity-40 whitespace-nowrap"
                    >
                      {allChecked ? 'Clear' : 'Select All'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className={`${CONSOLE_UI.cardSm} p-5 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[var(--console-accent)]" />
            Super Admin Hierarchy & RBAC
          </h2>
          <p className="text-xs text-[var(--console-muted)] mt-1">
            Only the Primary Super Admin can create, configure module permissions for, suspend, or remove additional Super Admins.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormName('');
            setFormEmail('');
            setFormUsername('');
            setFormPassword('');
            setPermState(JSON.parse(JSON.stringify(PERMISSION_PRESETS[0].perms)));
            setShowCreateModal(true);
          }}
          className={`h-10 px-4 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${CONSOLE_UI.btnPrimary}`}
        >
          <Plus className="w-4 h-4" /> Add Additional Super Admin
        </button>
      </div>

      {/* One-time credential notice */}
      {issuedCredential && (
        <div className={`${CONSOLE_UI.cardSm} p-4 border-[var(--console-accent-border)] bg-[var(--console-accent-soft)] flex flex-wrap items-center justify-between gap-3`}>
          <div className="space-y-1 text-xs">
            <div className="font-bold text-[var(--console-text)]">{issuedCredential.label}</div>
            <div className="font-mono text-[var(--console-text)]">
              Username: <span className="font-bold">{issuedCredential.username}</span> · Temporary Password:{' '}
              <span className="font-bold">{issuedCredential.password}</span>
            </div>
            <div className="text-[11px] text-[var(--console-muted)]">
              User will be required to change this password on first login.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(
                  `Username: ${issuedCredential.username}\nPassword: ${issuedCredential.password}`
                );
                setCopiedPass(true);
                setTimeout(() => setCopiedPass(false), 1800);
              }}
              className={`h-8 px-3 text-xs font-semibold inline-flex items-center gap-1.5 ${CONSOLE_UI.btnSecondary}`}
            >
              {copiedPass ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedPass ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => setIssuedCredential(null)}
              className="p-1.5 text-[var(--console-muted)] hover:text-[var(--console-text)]"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Accounts Table */}
      <div className={`${CONSOLE_UI.cardSm} overflow-hidden`}>
        <div className="p-4 border-b border-[var(--console-divider)] flex items-center justify-between">
          <h3 className="text-sm font-semibold">Super Admin Accounts ({superAdmins.length})</h3>
        </div>
        {loading ? (
          <div className="p-6 text-xs text-[var(--console-muted)]">Loading Super Admin accounts...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--console-divider)] text-[var(--console-muted)]">
                  <th className="py-3 px-4 font-semibold">Account</th>
                  <th className="py-3 px-4 font-semibold">Role Tier</th>
                  <th className="py-3 px-4 font-semibold">Module Permissions</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold">Last Login</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--console-divider)]">
                {superAdmins.map((sa) => {
                  const isPrimary = Boolean(sa.isPrimarySuperAdmin);
                  return (
                    <tr key={sa.id} className="hover:bg-[var(--console-glass-hover)]">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[var(--console-text)]">{sa.name}</div>
                        {sa.userCode && (
                          <div className="text-[11px] font-mono text-[var(--console-muted)]">
                            ID: {sa.userCode}
                          </div>
                        )}
                        <div className="text-[11px] text-[var(--console-muted)] font-mono">
                          {sa.username} · {sa.email}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isPrimary ? (
                          <span className="text-[var(--console-accent)] font-semibold">
                            Primary Super Admin
                          </span>
                        ) : (
                          <span className="text-[var(--console-text)]">Additional Super Admin</span>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-md text-[11px] text-[var(--console-muted)]">
                        {isPrimary
                          ? 'Unrestricted Full Access + Super Admin Governance'
                          : summarizePermissions(sa.superAdminPermissions)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            sa.disabled
                              ? 'text-[var(--console-danger-text)] font-semibold'
                              : 'text-[var(--console-success-text)] font-semibold'
                          }
                        >
                          {sa.disabled ? 'Suspended' : 'Active'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[var(--console-muted)] font-mono whitespace-nowrap">
                        {sa.lastLoginAt ? formatDateTime(sa.lastLoginAt) : 'Never logged in'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isPrimary || sa.id === currentUserId ? (
                          <span className="text-[11px] text-[var(--console-muted)]">
                            Protected Root
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAdmin(sa);
                                setFormName(sa.name);
                                setFormEmail(sa.email);
                                setPermState(
                                  sa.superAdminPermissions
                                    ? JSON.parse(JSON.stringify(sa.superAdminPermissions))
                                    : { fullAccess: false, modules: {} }
                                );
                              }}
                              className={`h-8 px-2.5 text-[11px] font-medium inline-flex items-center gap-1 ${CONSOLE_UI.btnSecondary}`}
                            >
                              <Sliders className="w-3.5 h-3.5" /> Permissions
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleDisabled(sa)}
                              className={`h-8 px-2.5 text-[11px] font-medium inline-flex items-center gap-1 ${CONSOLE_UI.btnSecondary}`}
                              title={sa.disabled ? 'Activate' : 'Suspend'}
                            >
                              {sa.disabled ? (
                                <>
                                  <UserCheck className="w-3.5 h-3.5" /> Enable
                                </>
                              ) : (
                                <>
                                  <UserX className="w-3.5 h-3.5" /> Disable
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResetPassword(sa)}
                              className={`h-8 px-2.5 text-[11px] font-medium inline-flex items-center gap-1 ${CONSOLE_UI.btnSecondary}`}
                              title="Reset Password"
                            >
                              <KeyRound className="w-3.5 h-3.5" /> Reset
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(sa)}
                              className={`h-8 px-2.5 text-[11px] font-medium inline-flex items-center gap-1 ${CONSOLE_UI.btnDangerSoft}`}
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Super Admin Governance Audit Log */}
      <div className={`${CONSOLE_UI.cardSm} overflow-hidden`}>
        <div className="p-4 border-b border-[var(--console-divider)] flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[var(--console-accent)]" />
          <h3 className="text-sm font-semibold">Super Admin Security & Governance Log</h3>
        </div>
        {auditLogs.length === 0 ? (
          <div className="p-6 text-xs text-[var(--console-muted)]">
            No Super Admin account management actions logged yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--console-divider)] text-[var(--console-muted)]">
                  <th className="py-2.5 px-4 font-semibold">Timestamp</th>
                  <th className="py-2.5 px-4 font-semibold">Actor</th>
                  <th className="py-2.5 px-4 font-semibold">Action</th>
                  <th className="py-2.5 px-4 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--console-divider)]">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[var(--console-muted)] whitespace-nowrap">
                      {formatDateTime(log.at)}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="font-medium text-[var(--console-text)]">{log.userName}</div>
                      {log.userCode && (
                        <div className="text-[10px] font-mono text-[var(--console-muted)]">
                          ID: {log.userCode}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[var(--console-accent)] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-4 text-[11px] text-[var(--console-muted)]">
                      {log.newValue || log.oldValue || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <div className={CONSOLE_UI.modalOverlay}>
          <form
            onSubmit={handleCreateSuperAdmin}
            className={`${CONSOLE_UI.modalCard} w-full max-w-3xl p-6 space-y-5 my-8`}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Add Additional Super Admin</h3>
                <p className="text-xs text-[var(--console-muted)]">
                  Assign tailored module permissions enforced on both interface and server routes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 text-[var(--console-muted)] hover:text-[var(--console-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--console-muted)] mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  placeholder="e.g. Ayesha Tariq"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--console-muted)] mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  placeholder="ayesha@dinegrid.pk"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--console-muted)] mb-1">Username *</label>
                <input
                  type="text"
                  required
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value)}
                  className={`w-full h-10 px-3 text-xs font-mono ${CONSOLE_UI.input}`}
                  placeholder="sa_ayesha"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--console-muted)] mb-1">
                  Password (optional — auto-generates if blank)
                </label>
                <input
                  type="password"
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                  placeholder="Min 8 chars or leave empty"
                />
              </div>
            </div>

            {renderPermissionMatrix()}

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--console-divider)]">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className={`h-10 px-4 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={`h-10 px-5 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
              >
                {saving ? 'Creating...' : 'Create Super Admin'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Permissions Modal */}
      {editingAdmin && (
        <div className={CONSOLE_UI.modalOverlay}>
          <form
            onSubmit={handleSaveEditPermissions}
            className={`${CONSOLE_UI.modalCard} w-full max-w-3xl p-6 space-y-5 my-8`}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  Edit Permissions · {editingAdmin.name} ({editingAdmin.username})
                </h3>
                <p className="text-xs text-[var(--console-muted)]">
                  Changes take effect immediately across API routes and navigation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAdmin(null)}
                className="p-2 text-[var(--console-muted)] hover:text-[var(--console-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--console-muted)] mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--console-muted)] mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className={`w-full h-10 px-3 text-xs ${CONSOLE_UI.input}`}
                />
              </div>
            </div>

            {renderPermissionMatrix()}

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--console-divider)]">
              <button
                type="button"
                onClick={() => setEditingAdmin(null)}
                className={`h-10 px-4 text-xs font-semibold ${CONSOLE_UI.btnSecondary}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={`h-10 px-5 text-xs font-semibold ${CONSOLE_UI.btnPrimary} disabled:opacity-50`}
              >
                {saving ? 'Saving...' : 'Save Permissions'}
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Remove Super Admin Account?"
        description={
          pendingDelete
            ? `Remove Super Admin "${pendingDelete.name}" (${pendingDelete.username})? They will immediately lose all console access.`
            : ''
        }
        confirmLabel="Remove Super Admin"
        tone="danger"
        loading={deleting}
        onConfirm={handleConfirmDeleteAdmin}
        onCancel={() => !deleting && setPendingDelete(null)}
      />
    </div>
  );
};
