import React, { useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import { updateOrderStatusApi } from '../services/adminApi';
import { AdminUserSession, OrderDoc } from '../types/admin';
import { formatInr, logAdminAction } from '../services/adminFirestore';
import { ConfirmDialog } from '../components/Layout';

const ALLOWED_NEXT: Record<string, string[]> = {
  Pending: ['Awaiting Payment', 'Confirmed', 'Cancellation Requested', 'Cancelled'],
  'Awaiting Payment': ['Confirmed', 'Cancellation Requested', 'Cancelled'],
  Confirmed: ['Picking', 'Cancellation Requested', 'Cancelled'],
  Picking: ['Packing', 'Partially Fulfilled', 'Cancellation Requested', 'Cancelled'],
  Packing: ['Ready for Dispatch', 'Partially Fulfilled', 'Cancellation Requested', 'Cancelled'],
  'Ready for Dispatch': ['Out for Delivery', 'Cancelled'],
  'Out for Delivery': ['Delivered', 'Delivery Failed'],
  'Partially Fulfilled': ['Ready for Dispatch', 'Out for Delivery', 'Delivered', 'Cancelled'],
  'Delivery Failed': ['Ready for Dispatch', 'Out for Delivery', 'Cancelled'],
  'Cancellation Requested': ['Cancelled', 'Confirmed'],
  Delivered: [],
  Cancelled: [],
  // Legacy Firestore doc compatibility only (never exposes invalid PG targets)
  'Order Placed': ['Confirmed', 'Cancelled'],
  'Order Confirmed': ['Picking', 'Cancelled'],
  Preparing: ['Packing', 'Cancelled'],
  Packed: ['Out for Delivery', 'Cancelled'],
  'Delivery Partner Assigned': ['Out for Delivery', 'Cancelled'],
};

interface OrdersPageProps {
  adminUser: AdminUserSession;
  orders: OrderDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}

export const OrdersPage: React.FC<OrdersPageProps> = ({
  adminUser,
  orders,
  onRefresh,
  notify,
}) => {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [selectedOrder, setSelectedOrder] = useState<OrderDoc | null>(null);
  const [cancelTarget, setCancelTarget] = useState<OrderDoc | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const filtered = orders.filter((o) => {
    if (statusFilter !== 'ALL' && o.orderStatus !== statusFilter) return false;
    if (paymentFilter !== 'ALL' && o.paymentStatus !== paymentFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      if (
        !String(o.orderId || '').toLowerCase().includes(q) &&
        !String(o.customerName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleTransition = async (order: OrderDoc, nextStatus: string) => {
    setUpdatingId(order.orderId);
    try {
      if (!isFirebaseWebConfigured) {
        await updateOrderStatusApi(order.orderId, nextStatus);
      } else {
        const eventId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
        await updateDoc(doc(db, 'orders', order.orderId), {
          orderStatus: nextStatus,
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(db, 'orders', order.orderId, 'statusHistory', eventId), {
          eventId,
          orderId: order.orderId,
          status: nextStatus,
          note: `Updated by ${adminUser.email}`,
          updatedByRole: 'admin',
          timestamp: serverTimestamp(),
        });
        await logAdminAction(adminUser, 'orders', 'ORDER_STATUS_UPDATED', order.orderId, {
          from: order.orderStatus,
          to: nextStatus,
        });
      }
      await onRefresh();
      notify('success', `Order #${order.orderId} → ${nextStatus}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Status transition failed.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search order ID or customer..."
          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs w-64"
        />
        <select
          value={paymentFilter}
          onChange={(e) => {
            setPaymentFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
        >
          <option value="ALL">All Payment Statuses</option>
          <option value="Pending">Pending</option>
          <option value="Paid">Paid</option>
          <option value="Captured">Captured</option>
          <option value="Refunded">Refunded</option>
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
        {['ALL', 'Pending', 'Awaiting Payment', 'Confirmed', 'Picking', 'Packing', 'Ready for Dispatch', 'Out for Delivery', 'Delivered', 'Cancellation Requested', 'Delivery Failed', 'Partially Fulfilled', 'Cancelled'].map(
          (st) => (
            <button
              key={st}
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                statusFilter === st
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {st}
            </button>
          )
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Order ID</th>
              <th className="p-3">Customer / PIN</th>
              <th className="p-3">Amount</th>
              <th className="p-3">Payment</th>
              <th className="p-3">Order Status</th>
              <th className="p-3 text-right">Next Transition</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-500">
                  No orders match this status filter.
                </td>
              </tr>
            ) : (
              visible.map((o) => {
                const nextList = ALLOWED_NEXT[o.orderStatus] || [];
                return (
                  <tr key={o.orderId} className="border-b border-slate-100">
                    <td className="p-3 font-bold text-slate-900">
                      <button
                        onClick={() => setSelectedOrder(o)}
                        className="text-emerald-700 hover:underline"
                      >
                        #{o.orderId}
                      </button>
                      {(o.isTestOrder || o.isSimulatedDevOrder) && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                          DEV
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-semibold">
                        {o.addressSnapshot?.customerName || o.customerName || o.userId}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        PIN {o.addressSnapshot?.postalCode || 'N/A'}
                      </div>
                    </td>
                    <td className="p-3 font-extrabold">{formatInr(o.totalAmount)}</td>
                    <td className="p-3">
                      <div>{o.paymentMethod}</div>
                      <div className="text-[11px] font-bold text-slate-500">{o.paymentStatus}</div>
                    </td>
                    <td className="p-3 font-bold text-emerald-700">{o.orderStatus}</td>
                    <td className="p-3 text-right space-x-1.5">
                      {nextList.map((ns) => (
                        <button
                          key={ns}
                          disabled={updatingId === o.orderId}
                          onClick={() =>
                            ns === 'Cancelled' ? setCancelTarget(o) : handleTransition(o, ns)
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                            ns === 'Cancelled'
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {ns}
                        </button>
                      ))}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <div className="px-4 py-3 flex items-center justify-between border-t border-slate-100 text-xs">
          <span className="text-slate-500">
            Showing {visible.length} of {filtered.length} orders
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

      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-3 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-extrabold">Order #{selectedOrder.orderId}</h3>
              <button onClick={() => setSelectedOrder(null)} className="text-sm font-bold text-slate-500">
                Close
              </button>
            </div>
            <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl">
              <div>
                <strong>Address:</strong> {selectedOrder.addressSnapshot?.houseNumber},{' '}
                {selectedOrder.addressSnapshot?.street}, {selectedOrder.addressSnapshot?.city} -{' '}
                {selectedOrder.addressSnapshot?.postalCode}
              </div>
              <div className="mt-1">
                <strong>Payment:</strong> {selectedOrder.paymentMethod} ({selectedOrder.paymentStatus})
              </div>
            </div>
            <div className="space-y-1.5">
              {(selectedOrder.items || []).map((it, idx) => (
                <div key={idx} className="flex justify-between text-xs border-b border-slate-100 py-1.5">
                  <span>
                    {it.productName} ({it.unit}) × {it.quantity}
                  </span>
                  <span className="font-bold">{formatInr(it.lineTotal)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between font-extrabold text-sm pt-2">
              <span>Total Payable</span>
              <span className="text-emerald-700">{formatInr(selectedOrder.totalAmount)}</span>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={`Cancel Order #${cancelTarget?.orderId || ''}`}
        message="Cancelling this order atomically restores all item quantities back to warehouse inventory and writes an audit log entry."
        confirmLabel="Cancel Order"
        onConfirm={async () => {
          const target = cancelTarget;
          setCancelTarget(null);
          if (target) await handleTransition(target, 'Cancelled');
        }}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
};
