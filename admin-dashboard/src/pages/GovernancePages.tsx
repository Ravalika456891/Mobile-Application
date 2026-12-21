import React, { useEffect, useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import { saveBusinessSettingsApi, updateSupportTicketApi } from '../services/adminApi';
import {
  AdminUserSession,
  AuditLogDoc,
  BusinessSettingsDoc,
  CustomerDoc,
  InventoryTxDoc,
  OrderDoc,
  ProductDoc,
  SupportTicketDoc,
} from '../types/admin';
import { downloadCsv, formatInr, logAdminAction } from '../services/adminFirestore';

/* ========================== TASK 13: SUPPORT TICKETS ========================== */
export const SupportPage: React.FC<{
  adminUser: AdminUserSession;
  tickets: SupportTicketDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, tickets, onRefresh, notify }) => {
  const [filter, setFilter] = useState<'ALL' | SupportTicketDoc['status']>('ALL');
  const [active, setActive] = useState<SupportTicketDoc | null>(null);
  const [reply, setReply] = useState('');
  const [nextStatus, setNextStatus] = useState<SupportTicketDoc['status']>('In Progress');

  const visible = tickets.filter((t) => (filter === 'ALL' ? true : t.status === filter));

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    try {
      if (!isFirebaseWebConfigured) {
        await updateSupportTicketApi(active.ticketId, {
          status: nextStatus,
          assignedAgentId: adminUser.email,
          ...(reply.trim() ? { reply: reply.trim() } : {}),
        });
      } else {
        await updateDoc(doc(db, 'supportTickets', active.ticketId), {
          status: nextStatus,
          assignedTo: adminUser.email,
          lastAdminResponse: reply.trim() || active.lastAdminResponse || '',
          autoRefundApproved: false,
          updatedAt: serverTimestamp(),
        });
        await logAdminAction(adminUser, 'support', 'TICKET_UPDATED', active.ticketId, {
          status: nextStatus,
        });
      }
      const updatedId = active.ticketId;
      setActive(null);
      setReply('');
      await onRefresh();
      notify('success', `Ticket #${updatedId} updated to ${nextStatus}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to update support ticket.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(['ALL', 'Open', 'Assigned', 'In Progress', 'Waiting for Customer', 'Resolved', 'Closed'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
              filter === s
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-slate-600 border-slate-200'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Ticket ID</th>
              <th className="p-3">Order</th>
              <th className="p-3">Category</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Manage</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-500">
                  No support tickets found.
                </td>
              </tr>
            ) : (
              visible.map((t) => (
                <tr key={t.ticketId} className="border-b border-slate-100">
                  <td className="p-3 font-mono font-bold">#{t.ticketId}</td>
                  <td className="p-3">#{t.orderId}</td>
                  <td className="p-3 font-semibold">{t.category}</td>
                  <td className="p-3 font-bold text-emerald-700">{t.status}</td>
                  <td className="p-3 text-right">
                    <button
                      onClick={() => {
                        setActive(t);
                        setNextStatus(t.status);
                        setReply('');
                      }}
                      className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold"
                    >
                      Respond
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {active && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleUpdate} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3">
            <h3 className="text-base font-extrabold">Ticket #{active.ticketId}</h3>
            <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl">{active.description}</p>
            {active.lastAdminResponse && (
              <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 p-3 rounded-xl">
                <strong>Last Recorded Admin Reply:</strong> {active.lastAdminResponse}
              </div>
            )}
            <select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value as SupportTicketDoc['status'])}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold"
            >
              <option value="Open">Open</option>
              <option value="Assigned">Assigned</option>
              <option value="In Progress">In Progress</option>
              <option value="Waiting for Customer">Waiting for Customer</option>
              <option value="Resolved">Resolved</option>
              <option value="Closed">Closed</option>
            </select>
            <textarea
              rows={3}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder="Administrator response (financial refunds are never auto-approved)..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActive(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
                Save Update
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* ========================== TASK 14: REPORTS & CSV EXPORT ========================== */
export const ReportsPage: React.FC<{
  orders: OrderDoc[];
  products: ProductDoc[];
  customers: CustomerDoc[];
  transactions: InventoryTxDoc[];
}> = ({ orders, products, customers, transactions }) => {
  const realOrders = orders.filter((o) => !o.isTestOrder && !o.isSimulatedDevOrder);
  const cancelledCount = realOrders.filter((o) => o.orderStatus === 'Cancelled').length;
  const deliveredCount = realOrders.filter((o) => o.orderStatus === 'Delivered').length;
  const codCollected = realOrders
    .filter(
      (o) =>
        (o.paymentMethod || '').toUpperCase().includes('COD') &&
        (o.paymentStatus === 'Paid' || o.paymentStatus === 'Captured')
    )
    .reduce((s, o) => s + Number(o.totalAmount || 0), 0);

  const exportOrdersCsv = () => {
    downloadCsv(
      `quickmart_sales_report_${new Date().toISOString().slice(0, 10)}.csv`,
      ['OrderID', 'Date', 'Status', 'PaymentMethod', 'PaymentStatus', 'TotalINR'],
      realOrders.map((o) => [
        o.orderId,
        o.createdAt,
        o.orderStatus,
        o.paymentMethod,
        o.paymentStatus,
        o.totalAmount,
      ])
    );
  };

  const exportInventoryCsv = () => {
    downloadCsv(
      `quickmart_inventory_report_${new Date().toISOString().slice(0, 10)}.csv`,
      ['ProductID', 'Name', 'Category', 'PriceINR', 'Stock', 'InStock'],
      products.map((p) => [p.id, p.name, p.category, p.price, p.stock, p.inStock ? 'Yes' : 'No'])
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900">
        All business reports strictly exclude test/development orders from revenue and sales totals.
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">Real Orders</div>
          <div className="text-2xl font-black mt-1">{realOrders.length}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">Delivered / Cancelled</div>
          <div className="text-2xl font-black mt-1">
            {deliveredCount} / <span className="text-red-600">{cancelledCount}</span>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">Verified COD Collected</div>
          <div className="text-2xl font-black text-emerald-700 mt-1">{formatInr(codCollected)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">Customers / Stock Moves</div>
          <div className="text-2xl font-black mt-1">
            {customers.length} / {transactions.length}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap gap-3">
        <button
          onClick={exportOrdersCsv}
          className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold"
        >
          Export Real Sales & COD Report (CSV)
        </button>
        <button
          onClick={exportInventoryCsv}
          className="px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-extrabold"
        >
          Export Product & Inventory Report (CSV)
        </button>
      </div>
    </div>
  );
};

/* ========================== TASK 15: BUSINESS SETTINGS ========================== */
export const SettingsPage: React.FC<{
  adminUser: AdminUserSession;
  initialSettings: BusinessSettingsDoc;
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, initialSettings, onRefresh, notify }) => {
  const [cfg, setCfg] = useState<BusinessSettingsDoc>(initialSettings);
  const [saving, setSaving] = useState(false);
  const canEditSettings = adminUser.role === 'super_admin';

  useEffect(() => {
    setCfg(initialSettings);
  }, [initialSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings) {
      notify('error', 'Only Super Admin accounts can modify global business settings.');
      return;
    }
    setSaving(true);
    try {
      if (!isFirebaseWebConfigured) {
        await saveBusinessSettingsApi(cfg);
      } else {
        await setDoc(
          doc(db, 'businessSettings', 'default'),
          { ...cfg, updatedAt: serverTimestamp() },
          { merge: true }
        );
        await logAdminAction(adminUser, 'settings', 'BUSINESS_SETTINGS_UPDATED', 'default', {
          maintenanceMode: cfg.maintenanceMode,
          acceptingOrders: cfg.acceptingOrders,
          deliveryFee: cfg.deliveryFee,
        });
      }
      await onRefresh();
      notify('success', 'Business settings saved.');
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 p-6 max-w-2xl space-y-4">
      <h3 className="text-base font-extrabold text-slate-900">Configurable Business Settings</h3>
      {!canEditSettings && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 font-semibold">
          Read-Only Access: Only Super Admin accounts can modify global business settings.
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div>
          <label className="font-bold text-slate-600">Store Name</label>
          <input
            value={cfg.storeName}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, storeName: e.target.value })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Operating Hours</label>
          <input
            value={cfg.operatingHours}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, operatingHours: e.target.value })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Support Phone</label>
          <input
            value={cfg.supportPhone}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, supportPhone: e.target.value })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Support Email</label>
          <input
            value={cfg.supportEmail}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, supportEmail: e.target.value })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Min Order (₹)</label>
          <input
            type="number"
            value={cfg.minOrderAmount}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, minOrderAmount: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Delivery Fee (₹)</label>
          <input
            type="number"
            value={cfg.deliveryFee}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, deliveryFee: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Handling Fee (₹)</label>
          <input
            type="number"
            value={cfg.handlingFee}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, handlingFee: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label className="font-bold text-slate-600">Tax Rate (%)</label>
          <input
            type="number"
            step="0.5"
            value={cfg.taxRatePercent}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, taxRatePercent: Number(e.target.value) })}
            className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
          />
        </div>
      </div>

      <div className="text-xs">
        <label className="font-bold text-slate-600">Cancellation Policy</label>
        <textarea
          rows={2}
          value={cfg.cancellationPolicy}
          disabled={!canEditSettings}
          onChange={(e) => setCfg({ ...cfg, cancellationPolicy: e.target.value })}
          className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 disabled:bg-slate-50"
        />
      </div>

      <div className="flex flex-wrap gap-6 text-xs font-bold">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={cfg.acceptingOrders}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, acceptingOrders: e.target.checked })}
          />
          Accepting New Orders
        </label>
        <label className="flex items-center gap-2 text-red-700">
          <input
            type="checkbox"
            checked={cfg.maintenanceMode}
            disabled={!canEditSettings}
            onChange={(e) => setCfg({ ...cfg, maintenanceMode: e.target.checked })}
          />
          Maintenance Mode
        </label>
      </div>

      <button
        type="submit"
        disabled={saving || !canEditSettings}
        className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold disabled:opacity-50"
      >
        {!canEditSettings ? 'Super Admin Only' : saving ? 'Saving...' : 'Save Business Settings'}
      </button>
    </form>
  );
};

/* ========================== TASK 17: AUDIT LOGS ========================== */
export const AuditLogsPage: React.FC<{ logs: AuditLogDoc[] }> = ({ logs }) => {
  const [modFilter, setModFilter] = useState('ALL');
  const visible = logs.filter((l) => {
    if (modFilter === 'ALL') return true;
    const modNorm = String(l.module || '').toLowerCase();
    const filterNorm = modFilter.toLowerCase();
    if (modNorm === filterNorm) return true;
    if (filterNorm.endsWith('ies') && modNorm === filterNorm.replace(/ies$/, 'y')) return true;
    if (filterNorm.endsWith('s') && modNorm === filterNorm.slice(0, -1)) return true;
    if (filterNorm === 'cod' && String(l.action || '').toLowerCase().includes('cod')) return true;
    return false;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {['ALL', 'products', 'categories', 'inventory', 'orders', 'cod', 'customers', 'coupons', 'delivery', 'support', 'settings'].map(
          (m) => (
            <button
              key={m}
              onClick={() => setModFilter(m)}
              className={`px-3 py-1 rounded-xl text-xs font-bold border capitalize ${
                modFilter === m
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {m}
            </button>
          )
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Module</th>
              <th className="p-3">Action</th>
              <th className="p-3">Target</th>
              <th className="p-3">Administrator</th>
              <th className="p-3">Timestamp</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-500">
                  No audit logs recorded yet.
                </td>
              </tr>
            ) : (
              visible.map((l) => (
                <tr key={l.logId} className="border-b border-slate-100">
                  <td className="p-3 uppercase font-bold text-emerald-700">{l.module}</td>
                  <td className="p-3 font-bold text-slate-900">{l.action}</td>
                  <td className="p-3 font-mono">{l.targetId}</td>
                  <td className="p-3">
                    {l.adminEmail} <span className="text-slate-400">({l.adminRole})</span>
                  </td>
                  <td className="p-3 text-slate-500">
                    {l.createdAt ? new Date(l.createdAt).toLocaleString('en-IN') : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
