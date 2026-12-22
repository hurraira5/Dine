import type {
  Branch,
  SuperAdminActionKey,
  SuperAdminModuleKey,
  SuperAdminPermissions,
  User,
  UserRole,
} from '../shared/types.ts';

// Backend RBAC permission matrix
export type PermissionAction =
  | 'restaurant:create'
  | 'restaurant:suspend'
  | 'restaurant:delete'
  | 'restaurant:appearance:edit'
  | 'restaurant:tax_delivery:edit'
  | 'restaurant:modules:manage'
  | 'receipt:content:manage'
  | 'receipt:template:select'
  | 'customer:export'
  | 'user:delete'
  | 'staff:delete'
  | 'menu:category:delete'
  | 'menu:item:delete'
  | 'menu:image:manage'
  | 'discount:delete'
  | 'customer:delete'
  | 'order:delete'
  | 'sales:delete'
  | 'invoice:delete'
  | 'domain:delete'
  | 'payment_settings:manage'
  | 'payments:access'
  | 'payment_proof:submit'
  | 'payment_proof:verify'
  | 'payment_proof:delete'
  | 'audit_log:delete'
  | 'reports:platform'
  | 'financials:gross_sales:view'
  | 'payroll:manage'
  | 'attendance:manage'
  | 'shift:open'
  | 'shift:close'
  | 'cash_deposit:submit'
  | 'reservations:manage'
  | 'whatsapp:manage'
  | 'loyalty:manage'
  | 'loyalty:view'
  | 'loyalty:redeem'
  | 'kds:view'
  | 'kds:mark_ready'
  | 'order:print'
  | 'login_page:manage'
  | 'pos:use'
  | 'pos:refund'
  | 'pos:manage_menu'
  | 'deals:manage'
  | 'riders:manage';

export const SUPER_ADMIN_MODULES: {
  key: SuperAdminModuleKey;
  label: string;
  description: string;
  actions: SuperAdminActionKey[];
}[] = [
  {
    key: 'dashboard',
    label: 'Dashboard & Overview',
    description: 'Platform KPIs, live order metrics, and executive charts',
    actions: ['view'],
  },
  {
    key: 'restaurants',
    label: 'Restaurants, Branches & Modules',
    description: 'Create/suspend/archive restaurants, branches, delivery areas, and module toggles',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
  },
  {
    key: 'invoices',
    label: 'Billing & Invoices',
    description: 'View, generate, send, mark paid, void/delete, and run billing scheduler',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'manage'],
  },
  {
    key: 'payments',
    label: 'Payment Settings & Proof Verification',
    description: 'Manage bank/Raast/Till accounts and approve/reject restaurant payment proofs',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'reject', 'verify', 'manage'],
  },
  {
    key: 'reports',
    label: 'Reports, Customers & Order Search',
    description: 'Detailed restaurant reports, order lookup/archive, and customer directory',
    actions: ['view', 'delete', 'export'],
  },
  {
    key: 'branding',
    label: 'Domains, Login Page & Receipt Settings',
    description: 'Custom domains, Console login page editor, receipt header/footer, and platform settings',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
  },
  {
    key: 'users',
    label: 'Restaurant User Accounts & Activity Logs',
    description: 'Manage Boss/Manager/Staff credentials, view logs, and prune unprotected logs',
    actions: ['view', 'edit', 'delete', 'manage'],
  },
];

const ROLE_MATRIX: Record<UserRole, Set<PermissionAction>> = {
  super_admin: new Set<PermissionAction>([
    'restaurant:create',
    'restaurant:suspend',
    'restaurant:delete',
    'restaurant:appearance:edit',
    'restaurant:tax_delivery:edit',
    'restaurant:modules:manage',
    'receipt:content:manage',
    'receipt:template:select',
    'customer:export',
    'user:delete',
    'staff:delete',
    'menu:category:delete',
    'menu:item:delete',
    'menu:image:manage',
    'discount:delete',
    'customer:delete',
    'order:delete',
    'sales:delete',
    'invoice:delete',
    'domain:delete',
    'payment_settings:manage',
    'payment_proof:verify',
    'payment_proof:delete',
    'audit_log:delete',
    'reports:platform',
    'login_page:manage',
  ]),
  boss: new Set<PermissionAction>([
    'restaurant:appearance:edit',
    'restaurant:tax_delivery:edit',
    'receipt:template:select',
    'menu:category:delete',
    'menu:item:delete',
    'menu:image:manage',
    'discount:delete',
    'customer:delete',
    'staff:delete',
    'payments:access',
    'payment_proof:submit',
    'financials:gross_sales:view',
    'payroll:manage',
    'whatsapp:manage',
    'loyalty:manage',
    'loyalty:view',
    'pos:manage_menu',
    'deals:manage',
  ]),
  manager: new Set<PermissionAction>([
    'menu:image:manage',
    'staff:delete',
    'attendance:manage',
    'shift:open',
    'shift:close',
    'cash_deposit:submit',
    'reservations:manage',
    'loyalty:view',
    'loyalty:redeem',
    'kds:view',
    'kds:mark_ready',
    'order:print',
    'pos:use',
    'pos:refund',
    'deals:manage',
    'riders:manage',
  ]),
  staff: new Set<PermissionAction>([
    // Granular permissions for staff are checked via staffHasPermission below
  ]),
};

export function isPrimarySuperAdmin(user: User | undefined | null): boolean {
  if (!user || user.role !== 'super_admin') return false;
  return Boolean(user.isPrimarySuperAdmin);
}

export function normalizeSuperAdminPermissions(
  input?: SuperAdminPermissions | null
): SuperAdminPermissions {
  const validModules = new Set<SuperAdminModuleKey>(SUPER_ADMIN_MODULES.map((m) => m.key));
  const validActions = new Set<SuperAdminActionKey>([
    'view',
    'create',
    'edit',
    'delete',
    'approve',
    'reject',
    'verify',
    'export',
    'manage',
  ]);
  const modules: Partial<Record<SuperAdminModuleKey, SuperAdminActionKey[]>> = {};
  if (input && typeof input.modules === 'object' && input.modules) {
    for (const [modKey, actList] of Object.entries(input.modules)) {
      if (!validModules.has(modKey as SuperAdminModuleKey) || !Array.isArray(actList)) continue;
      const filtered = Array.from(
        new Set(actList.filter((a): a is SuperAdminActionKey => validActions.has(a as SuperAdminActionKey)))
      );
      if (filtered.length > 0) {
        modules[modKey as SuperAdminModuleKey] = filtered;
      }
    }
  }
  return {
    fullAccess: Boolean(input?.fullAccess),
    modules,
  };
}

export function hasSuperPermission(
  user: User | undefined | null,
  module: SuperAdminModuleKey,
  action: SuperAdminActionKey
): boolean {
  if (!user || user.role !== 'super_admin' || user.disabled || user.archived) {
    return false;
  }
  // Primary Super Admin retains unrestricted platform-wide authority
  if (user.isPrimarySuperAdmin) {
    return true;
  }
  const perms = user.superAdminPermissions;
  if (!perms) {
    return false;
  }
  if (perms.fullAccess) {
    return true;
  }
  const allowedActions = perms.modules?.[module];
  if (!Array.isArray(allowedActions)) return false;
  return allowedActions.includes(action);
}

export function hasPermission(user: User, action: PermissionAction): boolean {
  if (user.role === 'staff') {
    const sp = user.staffPermissions;
    switch (action) {
      case 'kds:view':
      case 'kds:mark_ready':
        return sp ? (sp.canAccessKds ?? true) : true;
      case 'loyalty:view':
        return sp ? Boolean(sp.canViewLoyalty ?? true) : true;
      case 'loyalty:redeem':
        return sp ? Boolean(sp.canRedeemRewards) : false;
      case 'cash_deposit:submit':
        return sp ? Boolean(sp.canSubmitCashDeposit) : false;
      case 'shift:open':
        return sp ? Boolean(sp.canOpenBranchShift) : false;
      case 'pos:use':
        return sp ? Boolean(sp.canUsePos) : false;
      case 'pos:refund':
        return sp ? Boolean(sp.canRefundPos) : false;
      case 'order:print':
        return sp ? (sp.canPrintSlips ?? true) : true;
      default:
        return false;
    }
  }
  const allowed = ROLE_MATRIX[user.role];
  return allowed ? allowed.has(action) : false;
}

export function isFullAccessBoss(user: User | undefined | null): boolean {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'boss') return false;
  if (user.isPrimaryBoss) return true;
  return user.branchAccessMode !== 'selected';
}

export function getBossAllowedBranchIds(
  user: User | undefined | null,
  branches: Branch[]
): string[] {
  if (!user) return [];
  const restBranches = branches
    .filter((b) => (user.role === 'super_admin' ? true : b.restaurantId === user.restaurantId))
    .map((b) => b.id);
  if (isFullAccessBoss(user)) {
    return restBranches;
  }
  if (user.role === 'manager' || user.role === 'staff') {
    return user.branchId && restBranches.includes(user.branchId) ? [user.branchId] : [];
  }
  const allowedSet = new Set(user.allowedBranchIds || []);
  return restBranches.filter((id) => allowedSet.has(id));
}

export function hasBossBranchAccess(
  user: User | undefined | null,
  branchId: string | undefined
): boolean {
  if (!user || !branchId) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'boss') return user.branchId === branchId;
  if (isFullAccessBoss(user)) return true;
  return Array.isArray(user.allowedBranchIds) && user.allowedBranchIds.includes(branchId);
}

export function assertTenantAccess(
  user: User,
  targetRestaurantId: string | undefined,
  targetBranchId?: string
): void {
  if (user.role === 'super_admin') return;
  if (!user.restaurantId || user.restaurantId !== targetRestaurantId) {
    throw new Error('Access denied: cross-restaurant boundary violation.');
  }
  if (
    (user.role === 'manager' || user.role === 'staff') &&
    targetBranchId &&
    user.branchId !== targetBranchId
  ) {
    throw new Error('Access denied: cross-branch boundary violation.');
  }
  if (user.role === 'boss' && !isFullAccessBoss(user) && targetBranchId) {
    const allowed = Array.isArray(user.allowedBranchIds) ? user.allowedBranchIds : [];
    if (!allowed.includes(targetBranchId)) {
      throw new Error('Access denied: you are not assigned to this branch.');
    }
  }
}

