import React, { useMemo, useState } from 'react';
import { CustomerDoc, OrderDoc, ProductDoc } from '../types/admin';
import { formatInr } from '../services/adminFirestore';

interface DashboardPageProps {
  orders: OrderDoc[];
  products: ProductDoc[];
  customers: CustomerDoc[];
  categoriesCount?: number;
  warehousesCount?: number;
  activeCouponsCount?: number;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  orders,
  products,
  customers,
  categoriesCount,
  warehousesCount,
  activeCouponsCount,
  loading,
  error,
  onRetry,
}) => {
  const [range, setRange] = useState<'7d' | '30d' | 'all'>('30d');

  const metrics = useMemo(() => {
    const now = Date.now();
    const cutoff =
      range === '7d'
        ? now - 7 * 86400_000
        : range === '30d'
        ? now - 30 * 86400_000
        : 0;

    // Exclude test/simulated orders from real business revenue (Task 3)
    const realOrders = orders.filter((o) => !o.isTestOrder && !o.isSimulatedDevOrder);
    const filteredOrders = realOrders.filter(
      (o) => !cutoff || Date.parse(o.createdAt || '') >= cutoff
    );

    const todayStr = new Date().toISOString().slice(0, 10);
    const todaysOrders = realOrders.filter((o) => (o.createdAt || '').startsWith(todayStr));

    // Count COD revenue ONLY when paymentStatus is explicitly confirmed Paid/Captured
    const totalRevenue = filteredOrders
      .filter((o) => o.paymentStatus === 'Paid' || o.paymentStatus === 'Captured')
      .reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);

    const outstandingCod = realOrders
      .filter(
        (o) =>
          (o.paymentMethod || '').toUpperCase().includes('COD') &&
          o.orderStatus !== 'Cancelled' &&
          o.paymentStatus !== 'Paid' &&
          o.paymentStatus !== 'Captured'
      )
      .reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);

    const pendingOrders = filteredOrders.filter((o) =>
      ['Pending', 'Order Placed', 'Confirmed', 'Order Confirmed', 'Preparing', 'Packed'].includes(
        o.orderStatus
      )
    ).length;
    const deliveredOrders = filteredOrders.filter((o) => o.orderStatus === 'Delivered').length;
    const cancelledOrders = filteredOrders.filter((o) => o.orderStatus === 'Cancelled').length;

    const lowStock = products.filter(
      (p) => p.isActive !== false && p.stock > 0 && p.stock <= (p.lowStockThreshold ?? 10)
    ).length;
    const outOfStock = products.filter((p) => p.isActive !== false && p.stock <= 0).length;

    // Best-selling products by real order quantity
    const qtyMap = new Map<string, { name: string; qty: number; rev: number }>();
    for (const ord of filteredOrders) {
      if (ord.orderStatus === 'Cancelled') continue;
      for (const it of ord.items || []) {
        const cur = qtyMap.get(it.productId) || { name: it.productName, qty: 0, rev: 0 };
        cur.qty += Number(it.quantity || 0);
        cur.rev += Number(it.lineTotal || 0);
        qtyMap.set(it.productId, cur);
      }
    }
    const bestSellers = Array.from(qtyMap.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    // Weekly sales buckets (last 7 days)
    const dailyBars: { label: string; amount: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now - i * 86400_000);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-IN', { weekday: 'short' });
      const amount = realOrders
        .filter(
          (o) =>
            (o.createdAt || '').startsWith(iso) &&
            (o.paymentStatus === 'Paid' || o.paymentStatus === 'Captured')
        )
        .reduce((s, o) => s + Number(o.totalAmount || 0), 0);
      dailyBars.push({ label, amount });
    }

    return {
      totalRevenue,
      totalOrders: filteredOrders.length,
      todaysOrders: todaysOrders.length,
      totalCustomers: customers.length,
      totalProducts: products.filter((p) => p.isActive !== false).length,
      pendingOrders,
      deliveredOrders,
      cancelledOrders,
      lowStock,
      outOfStock,
      outstandingCod,
      bestSellers,
      dailyBars,
      recentOrders: orders.slice(0, 6),
    };
  }, [orders, products, customers, range]);

  if (loading) {
    return (
      <div className="p-12 text-center text-sm font-semibold text-slate-500">
        Loading live Azure PostgreSQL business metrics...
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3">
        <div className="text-sm font-extrabold text-red-700">Failed to load dashboard metrics</div>
        <p className="text-xs text-slate-600">{error}</p>
        {onRetry && (
          <button
            onClick={onRetry}
            className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  const maxBar = Math.max(1, ...metrics.dailyBars.map((b) => b.amount));

  const kpis = [
    { label: 'Verified Revenue (Excl. Test)', value: formatInr(metrics.totalRevenue), accent: 'text-emerald-700' },
    { label: 'Total Real Orders', value: metrics.totalOrders, accent: 'text-slate-900' },
    { label: "Today's Orders", value: metrics.todaysOrders, accent: 'text-emerald-600' },
    { label: 'Total Customers', value: metrics.totalCustomers, accent: 'text-slate-900' },
    { label: 'Active Products', value: metrics.totalProducts, accent: 'text-slate-900' },
    ...(typeof categoriesCount === 'number'
      ? [{ label: 'Active Categories', value: categoriesCount, accent: 'text-slate-900' }]
      : []),
    ...(typeof warehousesCount === 'number'
      ? [{ label: 'Active Warehouses', value: warehousesCount, accent: 'text-slate-900' }]
      : []),
    ...(typeof activeCouponsCount === 'number'
      ? [{ label: 'Active Coupons', value: activeCouponsCount, accent: 'text-emerald-700' }]
      : []),
    { label: 'Pending Orders', value: metrics.pendingOrders, accent: 'text-amber-600' },
    { label: 'Delivered Orders', value: metrics.deliveredOrders, accent: 'text-emerald-600' },
    { label: 'Cancelled Orders', value: metrics.cancelledOrders, accent: 'text-red-600' },
    { label: 'Low-Stock Products', value: metrics.lowStock, accent: 'text-amber-600' },
    { label: 'Out-of-Stock Products', value: metrics.outOfStock, accent: 'text-red-600' },
    { label: 'Outstanding COD', value: formatInr(metrics.outstandingCod), accent: 'text-orange-600' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-medium text-slate-500">
          Revenue excludes test/dev orders and counts COD only after authorized collection confirmation.
        </p>
        <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1">
          {(['7d', '30d', 'all'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`px-3 py-1 rounded-lg text-xs font-bold ${
                range === r ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {r === '7d' ? '7 Days' : r === '30d' ? '30 Days' : 'All Time'}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="text-xs font-semibold text-slate-500">{k.label}</div>
            <div className={`text-2xl font-black mt-1.5 ${k.accent}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Sales Chart & Best Sellers */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5">
          <h2 className="text-sm font-extrabold text-slate-900 mb-4">
            Weekly Verified Sales (Last 7 Days)
          </h2>
          <div className="h-44 flex items-end gap-3 pt-4">
            {metrics.dailyBars.map((bar) => (
              <div key={bar.label} className="flex-1 flex flex-col items-center gap-1.5">
                <div className="text-[10px] font-bold text-slate-500">
                  {bar.amount > 0 ? `₹${Math.round(bar.amount)}` : '₹0'}
                </div>
                <div className="w-full bg-slate-100 rounded-t-lg h-28 flex items-end overflow-hidden">
                  <div
                    className="w-full bg-emerald-500 rounded-t-lg transition-all"
                    style={{ height: `${Math.max(4, (bar.amount / maxBar) * 100)}%` }}
                  />
                </div>
                <div className="text-xs font-bold text-slate-600">{bar.label}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <h2 className="text-sm font-extrabold text-slate-900 mb-3">Best-Selling Products</h2>
          {metrics.bestSellers.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No real non-cancelled orders in this period yet.
            </p>
          ) : (
            <div className="space-y-3">
              {metrics.bestSellers.map((p) => (
                <div key={p.name} className="flex items-center justify-between text-xs border-b border-slate-100 pb-2">
                  <div>
                    <div className="font-bold text-slate-800">{p.name}</div>
                    <div className="text-slate-500">{p.qty} units sold</div>
                  </div>
                  <div className="font-extrabold text-emerald-700">{formatInr(p.rev)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Orders */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <h2 className="text-sm font-extrabold text-slate-900 mb-3">Recent Orders</h2>
        {metrics.recentOrders.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No orders recorded in Azure PostgreSQL yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Order ID</th>
                  <th className="py-2 pr-3">Method</th>
                  <th className="py-2 pr-3">Payment</th>
                  <th className="py-2 pr-3">Order Status</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {metrics.recentOrders.map((o) => (
                  <tr key={o.orderId} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold text-slate-800">
                      #{o.orderId}
                      {(o.isTestOrder || o.isSimulatedDevOrder) && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          DEV/TEST
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">{o.paymentMethod}</td>
                    <td className="py-2.5 pr-3 font-semibold">{o.paymentStatus}</td>
                    <td className="py-2.5 pr-3 font-semibold text-emerald-700">{o.orderStatus}</td>
                    <td className="py-2.5 text-right font-extrabold">{formatInr(o.totalAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
