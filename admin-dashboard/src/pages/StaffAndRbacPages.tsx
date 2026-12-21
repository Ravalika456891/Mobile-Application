import React, { useCallback, useEffect, useState } from 'react';
import {
  ADMIN_ROLE_LABELS,
  AdminModuleKey,
  AdminNavGroup,
  AdminRole,
  AdminUserSession,
  RolePermissionConfigDoc,
  StaffMemberDoc,
} from '../types/admin';
import {
  createStaffMember,
  fetchRolesPermissions,
  fetchStaffList,
  saveRolePermissions,
  updateStaffMember,
} from '../services/adminApi';

const MODULE_GROUPS: {
  group: AdminNavGroup;
  items: { key: AdminModuleKey; label: string }[];
}[] = [
  { group: 'Dashboard', items: [{ key: 'dashboard', label: 'Overview' }] },
  {
    group: 'Orders & Delivery',
    items: [
      { key: 'orders', label: 'All Orders' },
      { key: 'picking-packing', label: 'Picking & Packing' },
      { key: 'delivery', label: 'Delivery Partners & Slots' },
      { key: 'delivery-exceptions', label: 'Dispatch & Exceptions' },
    ],
  },
  {
    group: 'Finance',
    items: [
      { key: 'cod', label: 'Cash on Delivery' },
      { key: 'returns-refunds', label: 'Returns & Refunds' },
      { key: 'reconciliation', label: 'Financial Reconciliation' },
      { key: 'pnl-expenses', label: 'P&L & Business Expenses' },
    ],
  },
  {
    group: 'Marketing & Promotions',
    items: [
      { key: 'coupons', label: 'Coupons & Offers' },
      { key: 'marketing-loyalty', label: 'Offers, Rewards & Plus' },
      { key: 'notifications', label: 'Notification Campaigns' },
    ],
  },
  {
    group: 'Customer Management',
    items: [
      { key: 'customers', label: 'Customers' },
      { key: 'support', label: 'Support Tickets' },
      { key: 'product-requests', label: 'Product Requests' },
    ],
  },
  {
    group: 'Reports & Analytics',
    items: [
      { key: 'sales-analytics', label: 'Sales & Revenue Analytics' },
      { key: 'customer-analytics', label: 'Customer Analytics (Safe)' },
      { key: 'product-warehouse-analytics', label: 'Product & Warehouse' },
      { key: 'reports', label: 'Reports & CSV Exports' },
    ],
  },
  {
    group: 'Catalogue & Store',
    items: [
      { key: 'products', label: 'Products' },
      { key: 'categories', label: 'Categories' },
      { key: 'inventory', label: 'Inventory & Batches' },
      { key: 'pharmacy', label: 'Pharmacy & Rx' },
    ],
  },
  {
    group: 'Administration',
    items: [
      { key: 'settings', label: 'Business Settings' },
      { key: 'monitoring-backup', label: 'Monitoring & Backups' },
      { key: 'audit', label: 'Audit Logs' },
      { key: 'staff-management', label: 'Staff Management' },
      { key: 'roles-permissions', label: 'Roles & Permissions' },
    ],
  },
];

/* ==================== 1. STAFF MANAGEMENT (SUPER ADMIN ONLY) ==================== */
export const StaffManagementPage: React.FC<{
  adminUser: AdminUserSession;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, notify }) => {
  const [staff, setStaff] = useState<StaffMemberDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phoneE164, setPhoneE164] = useState('');
  const [password, setPassword] = useState('');
  const [roleCode, setRoleCode] = useState<AdminRole>('store_manager');
  const [submitting, setSubmitting] = useState(false);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchStaffList();
      setStaff(list);
    } catch (err: unknown) {
      setLoadError((err as { message?: string })?.message || 'Could not load staff directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await createStaffMember({
        fullName: fullName.trim(),
        email: email.trim(),
        phoneE164: phoneE164.trim(),
        password,
        roleCode,
      });
      setFullName('');
      setEmail('');
      setPhoneE164('');
      setPassword('');
      setRoleCode('store_manager');
      notify('success', 'Authorized staff account created.');
      await loadStaff();
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to create staff member.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRoleChange = async (member: StaffMemberDoc, nextRole: AdminRole) => {
    try {
      await updateStaffMember(member.id, { roleCode: nextRole });
      notify('success', `Updated role for ${member.fullName} to ${ADMIN_ROLE_LABELS[nextRole]}.`);
      await loadStaff();
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to update staff role.');
    }
  };

  const handleToggleStatus = async (member: StaffMemberDoc) => {
    try {
      await updateStaffMember(member.id, { isActive: !member.isActive });
      notify(
        'success',
        `${member.fullName} is now ${!member.isActive ? 'Active' : 'Suspended'}.`
      );
      await loadStaff();
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to update staff status.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">Create Authorized Staff Account</h2>
            <p className="text-xs text-slate-500">
              Only Super Admins can create staff accounts and assign administrative roles. Public
              registration remains customer-only.
            </p>
          </div>
          <button
            type="button"
            onClick={loadStaff}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </div>

        <form onSubmit={handleCreateStaff} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Employee name"
              required
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Work Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@company.com"
              required
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Phone (E.164)</label>
            <input
              type="tel"
              value={phoneE164}
              onChange={(e) => setPhoneE164(e.target.value)}
              placeholder="+919876543210"
              required
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Initial Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Strong password (8+ chars)"
              required
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Assigned Role</label>
            <select
              value={roleCode}
              onChange={(e) => setRoleCode(e.target.value as AdminRole)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold"
            >
              {(Object.keys(ADMIN_ROLE_LABELS) as AdminRole[]).map((code) => (
                <option key={code} value={code}>
                  {ADMIN_ROLE_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold disabled:opacity-60"
          >
            {submitting ? 'Creating...' : 'Create Staff'}
          </button>
        </form>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
          {loadError}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Staff Member</th>
              <th className="p-3">Email</th>
              <th className="p-3">Phone</th>
              <th className="p-3">Role Assignment</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500">
                  Loading authorized staff accounts...
                </td>
              </tr>
            ) : staff.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500">
                  No staff accounts found.
                </td>
              </tr>
            ) : (
              staff.map((m) => {
                const isSelf = m.id === adminUser.uid;
                return (
                  <tr key={m.id} className="border-b border-slate-100">
                    <td className="p-3 font-bold text-slate-900">
                      {m.fullName}
                      {isSelf && (
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                          Current Super Admin
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-slate-600">{m.email}</td>
                    <td className="p-3 text-slate-600">{m.phoneE164}</td>
                    <td className="p-3">
                      <select
                        value={m.role}
                        disabled={isSelf}
                        onChange={(e) => handleRoleChange(m, e.target.value as AdminRole)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold disabled:bg-slate-100"
                      >
                        {(Object.keys(ADMIN_ROLE_LABELS) as AdminRole[]).map((code) => (
                          <option key={code} value={code}>
                            {ADMIN_ROLE_LABELS[code]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          m.isActive
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {m.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() => handleToggleStatus(m)}
                        className="px-3 py-1 rounded-lg border border-slate-200 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        {m.isActive ? 'Suspend' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ==================== 2. ROLES & PERMISSIONS (SUPER ADMIN ONLY) ==================== */
export const RolesPermissionsPage: React.FC<{
  onPermissionsChanged: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ onPermissionsChanged, notify }) => {
  const [roles, setRoles] = useState<RolePermissionConfigDoc[]>([]);
  const [selectedRoleCode, setSelectedRoleCode] = useState<AdminRole>('store_manager');
  const [draftModules, setDraftModules] = useState<AdminModuleKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchRolesPermissions();
      setRoles(res.roles);
      const current = res.roles.find((r) => r.code === selectedRoleCode) || res.roles[0];
      if (current) {
        setSelectedRoleCode(current.code);
        setDraftModules(current.allowedModules);
      }
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Could not load RBAC matrix.');
    } finally {
      setLoading(false);
    }
  }, [notify, selectedRoleCode]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const activeConfig = roles.find((r) => r.code === selectedRoleCode);

  const selectRole = (code: AdminRole) => {
    setSelectedRoleCode(code);
    const found = roles.find((r) => r.code === code);
    setDraftModules(found ? [...found.allowedModules] : []);
  };

  const toggleModule = (mod: AdminModuleKey) => {
    if (activeConfig?.lockedModules.includes(mod)) return;
    setDraftModules((prev) =>
      prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await saveRolePermissions(selectedRoleCode, draftModules);
      setRoles((prev) => prev.map((r) => (r.code === updated.code ? updated : r)));
      setDraftModules(updated.allowedModules);
      await onPermissionsChanged();
      notify('success', `Saved permissions for ${updated.displayName}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to save role permissions.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 bg-white rounded-2xl border border-slate-200 text-center text-xs font-semibold text-slate-500">
        Loading roles & permissions matrix...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {roles.map((r) => (
            <button
              key={r.code}
              type="button"
              onClick={() => selectRole(r.code)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                selectedRoleCode === r.code
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {r.displayName} ({r.allowedModules.length})
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save Role Permissions'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {MODULE_GROUPS.map((grp) => (
          <div key={grp.group} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              {grp.group}
            </h3>
            {grp.items.map((item) => {
              const checked = draftModules.includes(item.key);
              const locked = activeConfig?.lockedModules.includes(item.key) ?? false;
              return (
                <label
                  key={item.key}
                  className={`flex items-center justify-between gap-2 text-xs p-2 rounded-xl border ${
                    checked ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-100'
                  }`}
                >
                  <span className="font-semibold text-slate-800">
                    {item.label}
                    {locked && (
                      <span className="ml-1.5 text-[10px] font-bold text-emerald-700">(Locked)</span>
                    )}
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={locked}
                    onChange={() => toggleModule(item.key)}
                    className="rounded text-emerald-600"
                  />
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};
