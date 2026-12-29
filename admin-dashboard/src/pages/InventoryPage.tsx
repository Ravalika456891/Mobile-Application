import React, { useState } from 'react';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import { adjustProductInventoryApi } from '../services/adminApi';
import { AdminUserSession, InventoryTxDoc, ProductDoc } from '../types/admin';
import { logAdminAction } from '../services/adminFirestore';

interface InventoryPageProps {
  adminUser: AdminUserSession;
  products: ProductDoc[];
  transactions: InventoryTxDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}

export const InventoryPage: React.FC<InventoryPageProps> = ({
  adminUser,
  products,
  transactions,
  onRefresh,
  notify,
}) => {
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 40;
  const [target, setTarget] = useState<ProductDoc | null>(null);
  const [delta, setDelta] = useState<number>(0);
  const [reason, setReason] = useState('');
  const [threshold, setThreshold] = useState<number>(10);
  const [saving, setSaving] = useState(false);

  const q = search.trim().toLowerCase();
  const filtered = products.filter((p) => {
    const low = p.lowStockThreshold ?? 10;
    if (filter === 'out' && p.stock > 0) return false;
    if (filter === 'low' && !(p.stock > 0 && p.stock <= low)) return false;
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    const intDelta = Math.trunc(Number(delta));
    if (!intDelta || reason.trim().length < 3) {
      notify('error', 'Enter a non-zero integer adjustment and a clear reason.');
      return;
    }
    const reserved = target.reservedStock ?? 0;
    if (target.stock + intDelta < 0) {
      notify('error', `Negative inventory prevented (current: ${target.stock}, delta: ${intDelta}).`);
      return;
    }
    if (target.stock + intDelta < reserved) {
      notify('error', `Cannot reduce stock below reserved quantity (reserved: ${reserved}).`);
      return;
    }

    setSaving(true);
    try {
      if (!isFirebaseWebConfigured) {
        const res = (await adjustProductInventoryApi({
          productId: target.id,
          deltaQuantity: intDelta,
          reason: reason.trim(),
          lowStockThreshold: Math.max(0, Math.floor(threshold)),
        })) as { stockAvailable?: number };
        const nextStock = Number(res?.stockAvailable ?? target.stock + intDelta);
        setTarget(null);
        setDelta(0);
        setReason('');
        await onRefresh();
        notify('success', `Stock updated: ${target.stock} → ${nextStock} (${target.name}).`);
        return;
      }

      const txId = `inv_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
      let prevStock = 0;
      let nextStock = 0;

      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'products', target.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error('Product not found');
        prevStock = Math.floor(Number(snap.data().stock ?? 0));
        nextStock = prevStock + intDelta;
        if (nextStock < 0) {
          throw new Error(`Negative inventory prevented (current: ${prevStock}, delta: ${intDelta}).`);
        }
        tx.update(ref, {
          stock: nextStock,
          stockCount: nextStock,
          inStock: nextStock > 0,
          lowStockThreshold: Math.max(0, Math.floor(threshold)),
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'inventoryTransactions', txId), {
          transactionId: txId,
          productId: target.id,
          productName: target.name,
          previousStock: prevStock,
          delta: intDelta,
          newStock: nextStock,
          reason: reason.trim(),
          adminUid: adminUser.uid,
          adminEmail: adminUser.email,
          adminRole: adminUser.role,
          createdAt: serverTimestamp(),
        });
      });

      await logAdminAction(adminUser, 'inventory', 'STOCK_ADJUSTED', target.id, {
        txId,
        previousStock: prevStock,
        delta: intDelta,
        newStock: nextStock,
        reason: reason.trim(),
      });
      setTarget(null);
      setDelta(0);
      setReason('');
      await onRefresh();
      notify('success', `Stock updated: ${prevStock} → ${nextStock} (${target.name}).`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Stock adjustment failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div className="flex flex-wrap gap-2">
          {(['all', 'low', 'out'] as const).map((f) => (
            <button
              key={f}
              onClick={() => {
                setFilter(f);
                setPage(1);
              }}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
                filter === f
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {f === 'all' ? `All (${products.length})` : f === 'low' ? 'Low Stock Alerts' : 'Out of Stock'}
            </button>
          ))}
        </div>
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search product name or ID..."
          className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs min-w-[220px]"
        />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Product</th>
              <th className="p-3">Current Stock</th>
              <th className="p-3">Reserved</th>
              <th className="p-3">Available</th>
              <th className="p-3">Low Threshold</th>
              <th className="p-3 text-right">Adjust</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => {
              const reserved = p.reservedStock ?? 0;
              const available = Math.max(0, p.stock - reserved);
              const low = p.lowStockThreshold ?? 10;
              return (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="p-3 font-bold text-slate-800">{p.name}</td>
                  <td className="p-3 font-extrabold">{p.stock}</td>
                  <td className="p-3 text-slate-500">{reserved}</td>
                  <td className="p-3 font-bold text-emerald-700">{available}</td>
                  <td className="p-3">
                    {p.stock <= 0 ? (
                      <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold">OUT</span>
                    ) : p.stock <= low ? (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">LOW (≤{low})</span>
                    ) : (
                      <span className="text-slate-500">≤{low}</span>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      onClick={() => {
                        setTarget(p);
                        setThreshold(low);
                        setDelta(0);
                        setReason('');
                      }}
                      className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold"
                    >
                      Adjust Stock
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="px-4 py-3 flex items-center justify-between border-t border-slate-100 text-xs">
          <span className="text-slate-500">
            Showing {visible.length} of {filtered.length} products
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded-lg border border-slate-200 font-bold disabled:opacity-40"
            >
              Prev
            </button>
            <span className="font-bold">
              {safePage} / {totalPages}
            </span>
            <button
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 rounded-lg border border-slate-200 font-bold disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Inventory Movement History */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4">
        <h3 className="text-sm font-extrabold text-slate-900 mb-3">
          Recent Stock Movement History ({transactions.length})
        </h3>
        {transactions.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">No stock movements recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Change</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Admin</th>
                </tr>
              </thead>
              <tbody>
                {transactions.slice(0, 15).map((t) => (
                  <tr key={t.transactionId} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-bold">{t.productName}</td>
                    <td className="py-2 pr-3 font-extrabold">
                      {t.previousStock} → {t.newStock} ({t.delta > 0 ? `+${t.delta}` : t.delta})
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{t.reason}</td>
                    <td className="py-2 pr-3 text-slate-500">{t.adminEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {target && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleAdjust} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3">
            <h3 className="text-lg font-extrabold text-slate-900">Adjust Stock: {target.name}</h3>
            <p className="text-xs text-slate-500">
              Current Stock: <strong>{target.stock}</strong> (Negative inventory is strictly prevented).
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Delta (+ / -) *</label>
                <input
                  type="number"
                  value={delta}
                  onChange={(e) => setDelta(Number(e.target.value))}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Low-Stock Threshold</label>
                <input
                  type="number"
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Reason (Audit Required) *</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Supplier restock #442 or Damaged batch write-off"
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3">
              <button
                type="button"
                onClick={() => setTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold"
              >
                {saving ? 'Updating...' : 'Apply Adjustment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
