import React, { useState } from 'react';
import {
  LayoutDashboard,
  Package,
  FolderTree,
  Boxes,
  ShoppingBag,
  Banknote,
  Users,
  TicketPercent,
  Truck,
  Bell,
  Headphones,
  BarChart3,
  Settings,
  ShieldCheck,
  Stethoscope,
  UserCog,
  KeyRound,
  LogOut,
  Menu,
  X,
  User,
} from 'lucide-react';
import { AdminProfileModal } from './AdminProfileModal';
import {
  ADMIN_ROLE_LABELS,
  AdminModuleKey,
  AdminNavGroup,
  AdminUserSession,
  canAccessModule,
} from '../types/admin';

const NAV_ITEMS: { key: AdminModuleKey; label: string; group: AdminNavGroup; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'dashboard', label: 'Overview', group: 'Dashboard', icon: LayoutDashboard },
  { key: 'orders', label: 'All Orders', group: 'Orders & Delivery', icon: ShoppingBag },
  { key: 'picking-packing', label: 'Picking & Packing', group: 'Orders & Delivery', icon: Boxes },
  { key: 'delivery', label: 'Delivery Partners & Slots', group: 'Orders & Delivery', icon: Truck },
  { key: 'delivery-exceptions', label: 'Dispatch & Exceptions', group: 'Orders & Delivery', icon: Truck },
  { key: 'cod', label: 'Cash on Delivery', group: 'Finance', icon: Banknote },
  { key: 'returns-refunds', label: 'Returns & Refunds', group: 'Finance', icon: ShoppingBag },
  { key: 'reconciliation', label: 'Financial Reconciliation', group: 'Finance', icon: BarChart3 },
  { key: 'pnl-expenses', label: 'P&L & Business Expenses', group: 'Finance', icon: Banknote },
  { key: 'coupons', label: 'Coupons & Offers', group: 'Marketing & Promotions', icon: TicketPercent },
  { key: 'marketing-loyalty', label: 'Offers, Rewards & Plus', group: 'Marketing & Promotions', icon: TicketPercent },
  { key: 'notifications', label: 'Notification Campaigns', group: 'Marketing & Promotions', icon: Bell },
  { key: 'customers', label: 'Customers', group: 'Customer Management', icon: Users },
  { key: 'support', label: 'Support Tickets', group: 'Customer Management', icon: Headphones },
  { key: 'product-requests', label: 'Product Requests', group: 'Customer Management', icon: Package },
  { key: 'sales-analytics', label: 'Sales & Revenue Analytics', group: 'Reports & Analytics', icon: BarChart3 },
  { key: 'customer-analytics', label: 'Customer Analytics (Safe)', group: 'Reports & Analytics', icon: Users },
  { key: 'product-warehouse-analytics', label: 'Product & Warehouse', group: 'Reports & Analytics', icon: Boxes },
  { key: 'reports', label: 'Reports & CSV Exports', group: 'Reports & Analytics', icon: BarChart3 },
  { key: 'products', label: 'Products', group: 'Catalogue & Store', icon: Package },
  { key: 'categories', label: 'Categories', group: 'Catalogue & Store', icon: FolderTree },
  { key: 'inventory', label: 'Inventory & Batches', group: 'Catalogue & Store', icon: Boxes },
  { key: 'pharmacy', label: 'Pharmacy & Rx', group: 'Catalogue & Store', icon: Stethoscope },
  { key: 'settings', label: 'Business Settings', group: 'Administration', icon: Settings },
  { key: 'monitoring-backup', label: 'Monitoring & Backups', group: 'Administration', icon: ShieldCheck },
  { key: 'audit', label: 'Audit Logs', group: 'Administration', icon: ShieldCheck },
  { key: 'staff-management', label: 'Staff Management', group: 'Administration', icon: UserCog },
  { key: 'roles-permissions', label: 'Roles & Permissions', group: 'Administration', icon: KeyRound },
];

const NAV_GROUPS: AdminNavGroup[] = [
  'Dashboard',
  'Orders & Delivery',
  'Finance',
  'Marketing & Promotions',
  'Customer Management',
  'Reports & Analytics',
  'Catalogue & Store',
  'Administration',
];

interface LayoutProps {
  adminUser: AdminUserSession;
  activeModule: AdminModuleKey;
  onSelectModule: (mod: AdminModuleKey) => void;
  onLogout: () => void;
  toast: { type: 'success' | 'error'; text: string } | null;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  adminUser,
  activeModule,
  onSelectModule,
  onLogout,
  toast,
  children,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [localToast, setLocalToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const activeToast = toast || localToast;

  const visibleNav = NAV_ITEMS.filter((item) =>
    canAccessModule(adminUser.role, item.key, adminUser.allowedModules)
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Responsive Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white font-black flex items-center justify-center shadow-sm">
              Q
            </div>
            <div>
              <div className="font-extrabold text-slate-900 leading-tight">QuickMart</div>
              <div className="text-[11px] font-semibold text-emerald-600">Admin Console</div>
            </div>
          </div>
          <button
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-3">
          {NAV_GROUPS.map((group) => {
            const groupItems = visibleNav.filter((item) => item.group === group);
            if (groupItems.length === 0) return null;
            return (
              <div key={group} className="space-y-1">
                <div className="px-3 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  {group}
                </div>
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.key;
                  return (
                    <button
                      key={item.key}
                      onClick={() => {
                        onSelectModule(item.key);
                        setSidebarOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-100 text-xs text-slate-500 space-y-1.5">
          <div className="px-2 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 font-semibold">
            Auth: JWT RBAC Active
          </div>
          <div className="px-2 py-1 rounded-lg bg-amber-50 text-amber-800 font-medium">
            COD + Razorpay Test Mode
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base lg:text-lg font-extrabold text-slate-900 capitalize">
              {NAV_ITEMS.find((i) => i.key === activeModule)?.label || 'Overview'}
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden sm:block text-right">
              <div className="text-xs font-bold text-slate-900">{adminUser.email}</div>
              <div className="text-[11px] font-semibold text-emerald-600">
                {ADMIN_ROLE_LABELS[adminUser.role]}
              </div>
            </div>
            <button
              onClick={() => setProfileOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50"
            >
              <User className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Profile</span>
            </button>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-bold hover:bg-red-100"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </header>

        {activeToast && (
          <div className="fixed bottom-5 right-5 z-50">
            <div
              className={`px-4 py-3 rounded-xl shadow-lg text-sm font-bold text-white ${
                activeToast.type === 'success' ? 'bg-emerald-600' : 'bg-red-600'
              }`}
            >
              {activeToast.text}
            </div>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      <AdminProfileModal
        open={profileOpen}
        adminUser={adminUser}
        onClose={() => setProfileOpen(false)}
        onPasswordChanged={async () => {
          await onLogout();
        }}
        notify={(type, text) => {
          setLocalToast({ type, text });
          setTimeout(() => setLocalToast(null), 4000);
        }}
      />
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, confirmLabel = 'Confirm', destructive, onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200">
        <h3 className="text-lg font-extrabold text-slate-900">{title}</h3>
        <p className="text-sm text-slate-600 mt-2">{message}</p>
        <div className="mt-6 flex justify-end gap-2.5">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className={`px-4 py-2 rounded-xl text-sm font-bold text-white ${
              destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
