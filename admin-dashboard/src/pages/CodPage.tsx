import React, { useMemo, useState } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import { AdminUserSession, OrderDoc } from '../types/admin';
import { formatInr, logAdminAction } from '../services/adminFirestore';
import { confirmCodApi } from '../services/adminApi';
import { ConfirmDialog } from '../components/Layout';

interface CodPageProps {
  adminUser: AdminUserSession;
  orders: OrderDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}

export const CodPage: React.FC<CodPageProps> = ({ adminUser, orders, onRefresh, notify }) => {
  const [confirmTarget, setConfirmTarget] = useState<OrderDoc | null>(null);
  const [filter, setFilter] = useState<'pending' | 'collected' | 'all'>('pending');

  const codOrders = useMemo(
    () =>
      orders.filter((o) => {
        const m = String(o.paymentMethod || '').toUpperCase();
        return m.includes('COD') || m.includes('CASH');
      }),
    [orders]
  );

  const visible = codOrders.filter((o) => {
    const isPaid = o.paymentStatus === 'Paid' || o.paymentStatus === 'Captured';
    if (filter === 'pending') return !isPaid && o.orderStatus !== 'Cancelled';
    if (filter === 'collected') return isPaid;
    return true;
  });

  const outstandingAmount = codOrders
    .filter(
      (o) =>
        !o.isTestOrder &&
        !o.isSimulatedDevOrder &&
        o.orderStatus !== 'Cancelled' &&
        o.paymentStatus !== 'Paid' &&
        o.paymentStatus !== 'Captured'
    )
    .reduce((s, o) => s + Number(o.totalAmount || 0), 0);

  const collectedTotal = codOrders
    .filter(
      (o) =>
        !o.isTestOrder &&
        !o.isSimulatedDevOrder &&
        (o.paymentStatus === 'Paid' || o.paymentStatus === 'Captured')
    )
    .reduce((s, o) => s + Number(o.totalAmount || 0), 0);

  const handleConfirmCod = async () => {
    if (!confirmTarget) return;
    try {
      if (!isFirebaseWebConfigured) {
        await confirmCodApi(
          confirmTarget.orderId,
          Math.round(Number(confirmTarget.totalAmount || 0) * 100)
        );
      } else {
        await updateDoc(doc(db, 'orders', confirmTarget.orderId), {
          paymentStatus: 'Paid',
          codCollectedAt: serverTimestamp(),
          codConfirmedByUid: adminUser.uid,
          updatedAt: serverTimestamp(),
        });
        await logAdminAction(adminUser, 'cod', 'COD_COLLECTION_CONFIRMED', confirmTarget.orderId, {
          collectedAmount: confirmTarget.totalAmount,
          isDevOrder: Boolean(confirmTarget.isSimulatedDevOrder || confirmTarget.isTestOrder),
        });
      }
      setConfirmTarget(null);
      await onRefresh();
      notify('success', `COD collection confirmed for #${confirmTarget.orderId}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'COD confirmation failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900">
        <strong>Payment Policy (Test Mode Active):</strong> Razorpay online payments operate strictly in{' '}
        <strong>Test Mode</strong> (live keys remain blocked until explicit business approval). Cash on
        Delivery orders are capped at ₹5,000, blocked for Rx items, and are <strong>never</strong>{' '}
        automatically marked as Paid on creation or delivery — explicit authorized confirmation is required below.
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">Outstanding Real COD</div>
          <div className="text-2xl font-black text-orange-600 mt-1">{formatInr(outstandingAmount)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">Verified COD Collected</div>
          <div className="text-2xl font-black text-emerald-700 mt-1">{formatInr(collectedTotal)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">Total COD Orders</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{codOrders.length}</div>
        </div>
      </div>

      <div className="flex gap-2">
        {(['pending', 'collected', 'all'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border capitalize ${
              filter === f
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-slate-600 border-slate-200'
            }`}
          >
            {f === 'pending' ? 'Pending Collection' : f === 'collected' ? 'Collected' : 'All COD'}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Order ID</th>
              <th className="p-3">Order Type</th>
              <th className="p-3">Order Status</th>
              <th className="p-3">Payment Status</th>
              <th className="p-3">Amount</th>
              <th className="p-3 text-right">Reconciliation</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500">
                  No COD orders in this view.
                </td>
              </tr>
            ) : (
              visible.map((o) => {
                const isPaid = o.paymentStatus === 'Paid' || o.paymentStatus === 'Captured';
                return (
                  <tr key={o.orderId} className="border-b border-slate-100">
                    <td className="p-3 font-bold">#{o.orderId}</td>
                    <td className="p-3">
                      {o.isTestOrder || o.isSimulatedDevOrder ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                          DEV / TEST
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                          REAL ORDER
                        </span>
                      )}
                    </td>
                    <td className="p-3 font-semibold">{o.orderStatus}</td>
                    <td className="p-3 font-bold">{o.paymentStatus}</td>
                    <td className="p-3 font-extrabold">{formatInr(o.totalAmount)}</td>
                    <td className="p-3 text-right">
                      {!isPaid && o.orderStatus !== 'Cancelled' ? (
                        <button
                          onClick={() => setConfirmTarget(o)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                        >
                          Confirm Cash Collected
                        </button>
                      ) : (
                        <span className="text-slate-400 font-semibold">
                          {isPaid ? 'Reconciled ✓' : 'Cancelled'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title="Confirm COD Cash Collection"
        message={`Confirm that ₹${confirmTarget?.totalAmount} cash has been physically received and reconciled for Order #${confirmTarget?.orderId}? This records an immutable audit log.`}
        confirmLabel="Confirm Payment Collected"
        onConfirm={handleConfirmCod}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
};
