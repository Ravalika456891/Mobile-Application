import { validateStrongPassword } from '../common/security.util';

export const ADMIN_ROLE_CODES = [
  'super_admin',
  'store_manager',
  'inventory_manager',
  'order_manager',
  'customer_support',
  'delivery_manager',
  'pharmacist',
] as const;

export type AdminRoleCode = (typeof ADMIN_ROLE_CODES)[number];

export const ADMIN_ROLE_LABELS: Record<AdminRoleCode, string> = {
  super_admin: 'Super Admin',
  store_manager: 'Store Manager',
  inventory_manager: 'Inventory Manager',
  order_manager: 'Order Manager',
  customer_support: 'Customer Support',
  delivery_manager: 'Delivery Manager',
  pharmacist: 'Licensed Pharmacist',
};

export const ADMIN_MODULE_KEYS = [
  'dashboard',
  'products',
  'categories',
  'inventory',
  'pharmacy',
  'orders',
  'picking-packing',
  'delivery-exceptions',
  'cod',
  'returns-refunds',
  'reconciliation',
  'pnl-expenses',
  'sales-analytics',
  'customer-analytics',
  'product-warehouse-analytics',
  'marketing-loyalty',
  'product-requests',
  'monitoring-backup',
  'customers',
  'coupons',
  'delivery',
  'notifications',
  'support',
  'reports',
  'settings',
  'audit',
  'staff-management',
  'roles-permissions',
] as const;

export type AdminModuleKey = (typeof ADMIN_MODULE_KEYS)[number];

export const SUPER_ADMIN_LOCKED_MODULES = [
  'dashboard',
  'staff-management',
  'roles-permissions',
] as const;

export const DEFAULT_ROLE_MODULES: Record<AdminRoleCode, AdminModuleKey[]> = {
  super_admin: [...ADMIN_MODULE_KEYS],
  store_manager: [
    'dashboard',
    'products',
    'categories',
    'inventory',
    'pharmacy',
    'orders',
    'picking-packing',
    'delivery-exceptions',
    'cod',
    'returns-refunds',
    'reconciliation',
    'pnl-expenses',
    'sales-analytics',
    'customer-analytics',
    'product-warehouse-analytics',
    'marketing-loyalty',
    'product-requests',
    'monitoring-backup',
    'customers',
    'coupons',
    'delivery',
    'notifications',
    'support',
    'reports',
    'settings',
    'audit',
  ],
  inventory_manager: [
    'dashboard',
    'products',
    'categories',
    'inventory',
    'picking-packing',
    'pharmacy',
    'product-warehouse-analytics',
    'product-requests',
    'reports',
  ],
  order_manager: [
    'dashboard',
    'orders',
    'picking-packing',
    'delivery-exceptions',
    'cod',
    'returns-refunds',
    'reconciliation',
    'sales-analytics',
    'customers',
    'delivery',
    'reports',
  ],
  customer_support: [
    'dashboard',
    'orders',
    'returns-refunds',
    'customers',
    'support',
    'product-requests',
  ],
  delivery_manager: [
    'dashboard',
    'orders',
    'delivery-exceptions',
    'cod',
    'delivery',
    'reports',
  ],
  pharmacist: ['dashboard', 'pharmacy'],
};

const VALID_ROLE_SET = new Set<string>(ADMIN_ROLE_CODES);
const VALID_MODULE_SET = new Set<string>(ADMIN_MODULE_KEYS);

export function resolveEffectiveAdminAccess(
  roles: string[],
  customModulesByRole?: Record<string, string[]>
): {
  authorized: boolean;
  primaryRole: AdminRoleCode | null;
  allowedModules: AdminModuleKey[];
} {
  const safeRoles = Array.isArray(roles) ? roles : [];
  let primaryRole: AdminRoleCode | null = null;
  for (const candidate of ADMIN_ROLE_CODES) {
    if (safeRoles.includes(candidate)) {
      primaryRole = candidate;
      break;
    }
  }

  if (!primaryRole) {
    return {
      authorized: false,
      primaryRole: null,
      allowedModules: [],
    };
  }

  const customList = customModulesByRole?.[primaryRole];
  const baseList: AdminModuleKey[] =
    Array.isArray(customList) && customList.length > 0
      ? (customList.filter((m) => VALID_MODULE_SET.has(m)) as AdminModuleKey[])
      : [...DEFAULT_ROLE_MODULES[primaryRole]];

  const moduleSet = new Set<AdminModuleKey>(baseList);
  if (!moduleSet.has('dashboard')) {
    moduleSet.add('dashboard');
  }
  if (primaryRole === 'super_admin') {
    for (const locked of SUPER_ADMIN_LOCKED_MODULES) {
      moduleSet.add(locked);
    }
  }

  return {
    authorized: true,
    primaryRole,
    allowedModules: ADMIN_MODULE_KEYS.filter((m) => moduleSet.has(m)),
  };
}

export function validateStaffInput(params: {
  fullName: string;
  email: string;
  phoneE164: string;
  password?: string;
  roleCode: string;
}): { valid: boolean; reason?: string } {
  const fullName = String(params.fullName || '').trim();
  const email = String(params.email || '').trim().toLowerCase();
  const phone = String(params.phoneE164 || '').trim();
  const roleCode = String(params.roleCode || '').trim();

  if (fullName.length < 2) {
    return { valid: false, reason: 'Staff full name must be at least 2 characters.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, reason: 'Valid staff email address is required.' };
  }
  if (!/^\+?[0-9]{10,15}$/.test(phone.replace(/[\s-]/g, ''))) {
    return { valid: false, reason: 'Valid staff phone number (10 to 15 digits) is required.' };
  }
  if (!VALID_ROLE_SET.has(roleCode)) {
    return {
      valid: false,
      reason: `Invalid administrative role '${roleCode}'. Must be one of: ${ADMIN_ROLE_CODES.join(', ')}.`,
    };
  }
  if (params.password !== undefined) {
    const pw = validateStrongPassword(params.password);
    if (!pw.valid) {
      return pw;
    }
  }
  return { valid: true };
}

export function assertSuperAdminSelfProtection(params: {
  actorUserId: string;
  targetUserId: string;
  nextIsActive?: boolean;
  nextRoleCode?: string;
}): { ok: boolean; reason?: string } {
  if (params.actorUserId && params.actorUserId === params.targetUserId) {
    if (params.nextIsActive === false) {
      return {
        ok: false,
        reason: 'Super Admin cannot suspend or deactivate their own account.',
      };
    }
    if (params.nextRoleCode && params.nextRoleCode !== 'super_admin') {
      return {
        ok: false,
        reason: 'Super Admin cannot demote their own super_admin role.',
      };
    }
  }
  return { ok: true };
}

export function sanitizeRoleModulePermissions(
  roleCode: AdminRoleCode,
  requestedModules: string[]
): AdminModuleKey[] {
  const safeSet = new Set<AdminModuleKey>(
    (Array.isArray(requestedModules) ? requestedModules : []).filter((m): m is AdminModuleKey =>
      VALID_MODULE_SET.has(m)
    )
  );
  safeSet.add('dashboard');
  if (roleCode === 'super_admin') {
    for (const locked of SUPER_ADMIN_LOCKED_MODULES) {
      safeSet.add(locked);
    }
  }
  return ADMIN_MODULE_KEYS.filter((m) => safeSet.has(m));
}
