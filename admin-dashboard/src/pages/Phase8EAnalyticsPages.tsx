import React, { useEffect, useMemo, useState } from 'react';
import {
  AdminUserSession,
  AuditLogDoc,
  CouponDoc,
  CustomerDoc,
  DeliveryPartnerDoc,
  OrderDoc,
  ProductDoc,
  SupportTicketDoc,
} from '../types/admin';
import { downloadCsv, formatInr, logAdminAction } from '../services/adminFirestore';
import {
  BackupPolicyDoc,
  createExpenseApi,
  CustomerAnalyticsReportDoc,
  DeliveryAnalyticsReportDoc,
  fetchBackupPolicyApi,
  fetchCustomerAnalyticsApi,
  fetchDeliveryAnalyticsApi,
  fetchMonitoringEventsApi,
  fetchPnlAnalyticsApi,
  fetchProductAnalyticsApi,
  fetchProductRequestsApi,
  fetchPromotionsApi,
  fetchSalesAnalyticsApi,
  fetchSubscriptionsApi,
  governSubscriptionApi,
  listExpensesApi,
  logAnalyticsExportApi,
  MonitoringEventsDoc,
  PnlAnalyticsReportDoc,
  ProductAnalyticsReportDoc,
  ProductRequestsDemandDoc,
  PromotionDoc,
  SalesAnalyticsReportDoc,
  SubscriptionDoc,
} from '../services/adminApi';
import { isFirebaseWebConfigured } from '../services/firebase';

const EXPENSE_CATEGORY_LIST = [
  { code: 'warehouse_rent', label: 'Warehouse Rent' },
  { code: 'employee_salaries', label: 'Employee Salaries' },
  { code: 'delivery_expenses', label: 'Delivery Expenses' },
  { code: 'packaging_materials', label: 'Packaging Materials' },
  { code: 'utilities', label: 'Utilities' },
  { code: 'electricity', label: 'Electricity' },
  { code: 'software_subscriptions', label: 'Software Subscriptions' },
  { code: 'cloud_infrastructure', label: 'Cloud Infrastructure' },
  { code: 'payment_processing', label: 'Payment Processing Charges' },
  { code: 'marketing_expenses', label: 'Marketing Expenses' },
  { code: 'equipment_maintenance', label: 'Equipment Maintenance' },
  { code: 'transportation', label: 'Transportation' },
  { code: 'administrative', label: 'Administrative Expenses' },
  { code: 'other_approved', label: 'Other Approved Expenses' },
] as const;

type TimeframeKey = 'today' | 'weekly' | 'monthly' | 'quarterly' | 'annual' | 'custom';

function filterValidOrders(orders: OrderDoc[], timeframe: TimeframeKey, fromDate: string, toDate: string) {
  const now = new Date();
  let startMs = 0;
  let endMs = now.getTime();
  if (timeframe === 'custom' && fromDate && toDate) {
    startMs = Date.parse(`${fromDate}T00:00:00.000Z`) || 0;
    endMs = Date.parse(`${toDate}T23:59:59.999Z`) || endMs;
  } else if (timeframe === 'today') {
    startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  } else if (timeframe === 'weekly') {
    startMs = endMs - 7 * 86400_000;
  } else if (timeframe === 'monthly') {
    startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  } else if (timeframe === 'quarterly') {
    const qMonth = Math.floor(now.getUTCMonth() / 3) * 3;
    startMs = Date.UTC(now.getUTCFullYear(), qMonth, 1);
  } else {
    startMs = Date.UTC(now.getUTCFullYear(), 0, 1);
  }

  return orders.filter((o) => {
    if (o.isTestOrder || o.isSimulatedDevOrder) return false;
    if (o.orderStatus === 'Cancelled' || o.paymentStatus === 'Failed') return false;
    const ms = Date.parse(o.createdAt);
    if (Number.isFinite(ms) && (ms < startMs || ms > endMs)) return false;
    return true;
  });
}

/* ==================== 1. SALES & REVENUE ANALYTICS ==================== */
export const SalesAndRevenuePage: React.FC<{
  adminUser: AdminUserSession;
  orders: OrderDoc[];
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, orders, notify }) => {
  const [timeframe, setTimeframe] = useState<TimeframeKey>('monthly');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [serverSales, setServerSales] = useState<SalesAnalyticsReportDoc | null>(null);

  useEffect(() => {
    if (isFirebaseWebConfigured) return;
    fetchSalesAnalyticsApi({
      timeframe,
      fromDate: timeframe === 'custom' ? fromDate || undefined : undefined,
      toDate: timeframe === 'custom' ? toDate || undefined : undefined,
    })
      .then((res) => setServerSales(res))
      .catch(() => {});
  }, [timeframe, fromDate, toDate]);

  const realizedOrders = useMemo(() => {
    return filterValidOrders(orders, timeframe, fromDate, toDate).filter((o) => {
      if (cityFilter !== 'ALL' && (o.addressSnapshot?.city || 'Default Hub') !== cityFilter) return false;
      if (paymentFilter !== 'ALL') {
        const methodUpper = o.paymentMethod.toUpperCase();
        if (paymentFilter === 'CARD') {
          if (!methodUpper.includes('CARD')) return false;
        } else if (!methodUpper.includes(paymentFilter.toUpperCase())) {
          return false;
        }
      }
      const isPaid = o.paymentStatus === 'Captured' || o.paymentStatus === 'Paid';
      return isPaid;
    });
  }, [orders, timeframe, fromDate, toDate, cityFilter, paymentFilter]);

  const metrics = useMemo(() => {
    let grossValue = 0;
    let discounts = 0;
    let netSalesExTax = 0;
    let taxesCollectedLiability = 0;
    let deliveryCharges = 0;
    const paymentDist = new Map<string, { count: number; total: number }>();
    const cityDist = new Map<string, number>();

    for (const o of realizedOrders) {
      const tax = o.tax || 0;
      grossValue += o.totalAmount;
      discounts += o.discount || 0;
      taxesCollectedLiability += tax;
      deliveryCharges += o.deliveryFee || 0;
      netSalesExTax += Math.max(0, o.totalAmount - tax);

      const pm = paymentDist.get(o.paymentMethod) || { count: 0, total: 0 };
      pm.count += 1;
      pm.total += o.totalAmount;
      paymentDist.set(o.paymentMethod, pm);

      const city = o.addressSnapshot?.city || 'Primary Hub';
      cityDist.set(city, (cityDist.get(city) || 0) + Math.max(0, o.totalAmount - tax));
    }

    const avgOrderVal = realizedOrders.length > 0 ? netSalesExTax / realizedOrders.length : 0;
    const testOrCancelledCount = orders.filter(
      (o) => o.isTestOrder || o.isSimulatedDevOrder || o.orderStatus === 'Cancelled' || o.paymentStatus === 'Failed'
    ).length;

    if (!isFirebaseWebConfigured && serverSales && cityFilter === 'ALL' && paymentFilter === 'ALL') {
      return {
        grossValue: serverSales.grossOrderValuePaise / 100,
        discounts: serverSales.discountsPaise / 100,
        netSalesExTax: serverSales.netSalesPaise / 100,
        taxesCollectedLiability: serverSales.taxesCollectedPaise / 100,
        deliveryCharges: serverSales.deliveryChargesPaise / 100,
        avgOrderVal: serverSales.averageOrderValuePaise / 100,
        completedCount: serverSales.completedOrderCount,
        testOrCancelledCount,
        paymentDist: (serverSales.paymentDistribution || []).map(
          (p) => [p.method, { count: p.count, total: p.totalPaise / 100 }] as [string, { count: number; total: number }]
        ),
        cityDist: (serverSales.citySales || []).map((c) => [c.city, c.netSalesPaise / 100] as [string, number]),
      };
    }

    return {
      grossValue,
      discounts,
      netSalesExTax,
      taxesCollectedLiability,
      deliveryCharges,
      avgOrderVal,
      completedCount: realizedOrders.length,
      testOrCancelledCount,
      paymentDist: Array.from(paymentDist.entries()),
      cityDist: Array.from(cityDist.entries()),
    };
  }, [realizedOrders, orders, serverSales, cityFilter, paymentFilter]);

  const handleExport = async () => {
    downloadCsv(
      `quickmart_sales_${timeframe}.csv`,
      ['Metric', 'Amount / Value', 'Notes'],
      [
        ['Realized Orders', metrics.completedCount, `Excluded ${metrics.testOrCancelledCount} test/cancelled/failed`],
        ['Gross Order Value (INR)', metrics.grossValue.toFixed(2), 'Includes taxes collected'],
        ['Discounts & Coupons (INR)', metrics.discounts.toFixed(2), 'Deducted before Net Sales'],
        ['Net Sales Excluding Taxes (INR)', metrics.netSalesExTax.toFixed(2), 'True business revenue basis'],
        ['Taxes Collected Liability (INR)', metrics.taxesCollectedLiability.toFixed(2), 'Remitted to tax authorities (not income)'],
        ['Delivery Charges (INR)', metrics.deliveryCharges.toFixed(2), 'Delivery fees billed'],
        ['Average Order Value (INR)', metrics.avgOrderVal.toFixed(2), 'Net Sales / Realized Orders'],
      ]
    );
    if (!isFirebaseWebConfigured) {
      await logAnalyticsExportApi('sales', { timeframe, fromDate, toDate, cityFilter, paymentFilter }).catch(() => {});
    } else {
      await logAdminAction(adminUser, 'sales-analytics', 'EXPORT_SALES_REPORT', timeframe, {
        realizedOrders: metrics.completedCount,
      });
    }
    notify('success', 'Sales & Revenue report exported and audited.');
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(['today', 'weekly', 'monthly', 'quarterly', 'annual', 'custom'] as TimeframeKey[]).map((tf) => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize border ${
                timeframe === tf ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {timeframe === 'custom' && (
            <>
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2 py-1 rounded-lg border text-xs" />
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2 py-1 rounded-lg border text-xs" />
            </>
          )}
          <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className="px-2.5 py-1.5 rounded-xl border text-xs font-bold">
            <option value="ALL">All Cities / Hubs</option>
            {metrics.cityDist.map(([city]) => (
              <option key={city} value={city}>{city}</option>
            ))}
          </select>
          <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} className="px-2.5 py-1.5 rounded-xl border text-xs font-bold">
            <option value="ALL">All Payment Methods</option>
            <option value="UPI">UPI</option>
            <option value="COD">COD</option>
            <option value="CARD">Card</option>
          </select>
          <button onClick={handleExport} className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold">
            Export CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Net Sales (Excl. Tax)', value: formatInr(metrics.netSalesExTax), note: 'Realized revenue' },
          { label: 'Gross Order Value', value: formatInr(metrics.grossValue), note: `${metrics.completedCount} orders` },
          { label: 'Taxes Collected', value: formatInr(metrics.taxesCollectedLiability), note: 'Tax authority liability' },
          { label: 'Average Order Value', value: formatInr(metrics.avgOrderVal), note: 'Excl. test & cancelled' },
          { label: 'Discounts Granted', value: formatInr(metrics.discounts), note: 'Coupons + promos' },
          { label: 'Excluded Test/Fail', value: `${metrics.testOrCancelledCount}`, note: 'Never counted in revenue' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="text-[11px] font-bold text-slate-500">{kpi.label}</div>
            <div className="text-lg font-extrabold text-slate-900 mt-1">{kpi.value}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{kpi.note}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-800">Payment Method Distribution</h3>
          {metrics.paymentDist.length === 0 ? (
            <p className="text-xs text-slate-500">No realized payments in selected timeframe.</p>
          ) : (
            metrics.paymentDist.map(([method, data]) => (
              <div key={method} className="space-y-1">
                <div className="flex justify-between text-xs font-bold">
                  <span>{method} ({data.count})</span>
                  <span>{formatInr(data.total)}</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 rounded-full"
                    style={{ width: `${metrics.grossValue > 0 ? Math.min(100, (data.total / metrics.grossValue) * 100) : 0}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-800">City & Hub Realized Net Sales</h3>
          {metrics.cityDist.length === 0 ? (
            <p className="text-xs text-slate-500">No city-level orders in selected timeframe.</p>
          ) : (
            metrics.cityDist.map(([city, total]) => (
              <div key={city} className="flex justify-between items-center text-xs py-1.5 border-b border-slate-100">
                <span className="font-bold text-slate-700">{city}</span>
                <span className="font-extrabold text-emerald-700">{formatInr(total)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. P&L & BUSINESS EXPENSES ==================== */
export const ProfitLossExpensesPage: React.FC<{
  adminUser: AdminUserSession;
  orders: OrderDoc[];
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, orders, notify }) => {
  const [expenses, setExpenses] = useState<
    { id: string; categoryCode: string; date: string; amount: number; description: string; status: 'pending' | 'paid' }[]
  >([]);
  const [categoryCode, setCategoryCode] = useState<string>(EXPENSE_CATEGORY_LIST[0].code);
  const [amountStr, setAmountStr] = useState('');
  const [description, setDescription] = useState('');
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [cogsEstimatePct, setCogsEstimatePct] = useState(72);
  const [serverPnl, setServerPnl] = useState<PnlAnalyticsReportDoc | null>(null);

  const loadPnlAndExpenses = () => {
    if (isFirebaseWebConfigured) return;
    listExpensesApi()
      .then((res) => {
        if (Array.isArray(res?.items)) {
          setExpenses(
            res.items.map((it) => ({
              id: it.id,
              categoryCode: it.categoryCode,
              date: it.expenseDate,
              amount: it.amountPaise / 100,
              description: it.description,
              status: it.paymentStatus === 'paid' ? 'paid' : 'pending',
            }))
          );
        }
      })
      .catch(() => {});
    fetchPnlAnalyticsApi({ timeframe: 'monthly' })
      .then((res) => setServerPnl(res))
      .catch(() => {});
  };

  useEffect(() => {
    loadPnlAndExpenses();
  }, []);

  const validOrders = useMemo(() => filterValidOrders(orders, 'monthly', '', ''), [orders]);
  const localNetSales = validOrders.reduce((s, o) => s + Math.max(0, o.totalAmount - (o.tax || 0)), 0);
  const netSales = serverPnl ? serverPnl.netSalesPaise / 100 : localNetSales;
  const usingServerCogs = Boolean(serverPnl && serverPnl.cogsPaise > 0);
  const soldCogs = usingServerCogs
    ? (serverPnl?.cogsPaise || 0) / 100
    : Math.round(netSales * (cogsEstimatePct / 100) * 100) / 100;
  const totalOpEx = serverPnl
    ? serverPnl.operatingExpensesPaise / 100
    : expenses.reduce((s, e) => s + e.amount, 0);
  const grossProfit = usingServerCogs && serverPnl ? serverPnl.grossProfitPaise / 100 : netSales - soldCogs;
  const operatingProfit =
    usingServerCogs && serverPnl ? serverPnl.operatingProfitPaise / 100 : grossProfit - totalOpEx;
  const operatingMargin =
    usingServerCogs && serverPnl
      ? serverPnl.operatingProfitMarginPercent
      : netSales > 0
        ? Math.round((operatingProfit / netSales) * 10000) / 100
        : 0;

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(amountStr);
    if (!Number.isFinite(amount) || amount <= 0 || !description.trim()) {
      notify('error', 'Enter a valid positive INR amount and expense description.');
      return;
    }
    try {
      if (!isFirebaseWebConfigured) {
        await createExpenseApi({
          categoryCode,
          expenseDate,
          amountPaise: Math.round(amount * 100),
          description: description.trim(),
          paymentStatus: 'paid',
        });
        loadPnlAndExpenses();
      } else {
        const newItem = {
          id: `exp_${Date.now()}`,
          categoryCode,
          date: expenseDate,
          amount,
          description: description.trim(),
          status: 'paid' as const,
        };
        setExpenses((prev) => [newItem, ...prev]);
        await logAdminAction(adminUser, 'pnl-expenses', 'RECORD_BUSINESS_EXPENSE', newItem.id, newItem);
      }
      setAmountStr('');
      setDescription('');
      notify('success', 'Approved business expense recorded and logged.');
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to record business expense.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900">
        <strong>Accounting Discipline:</strong>{' '}
        {serverPnl?.accountingNotice ||
          'Net Sales excludes customer taxes collected. COGS includes only cost of goods sold for completed orders — unsold inventory stock purchases are excluded from COGS. Zero-revenue periods safely yield 0.00% margin without division errors.'}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-[11px] font-bold text-slate-500">Net Sales (Excl. Tax)</div>
          <div className="text-lg font-extrabold text-slate-900">{formatInr(netSales)}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-[11px] font-bold text-slate-500">
            {usingServerCogs ? 'Recorded Sold COGS' : `Estimated Sold COGS (${cogsEstimatePct}%)`}
          </div>
          <div className="text-lg font-extrabold text-slate-900">{formatInr(soldCogs)}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-[11px] font-bold text-slate-500">Gross Profit</div>
          <div className="text-lg font-extrabold text-emerald-700">{formatInr(grossProfit)}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-[11px] font-bold text-slate-500">Operating Expenses</div>
          <div className="text-lg font-extrabold text-rose-600">{formatInr(totalOpEx)}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-[11px] font-bold text-slate-500">Operating Profit ({operatingMargin}%)</div>
          <div className={`text-lg font-extrabold ${operatingProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {formatInr(operatingProfit)}
          </div>
        </div>
      </div>

      <form onSubmit={handleAddExpense} className="bg-white rounded-2xl border border-slate-200 p-5 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
        <div>
          <label className="text-[11px] font-bold text-slate-600">Expense Category (14 Approved)</label>
          <select value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-xl border text-xs font-bold">
            {EXPENSE_CATEGORY_LIST.map((c) => (
              <option key={c.code} value={c.code}>{c.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-[11px] font-bold text-slate-600">Expense Date</label>
          <input type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-xl border text-xs" />
        </div>
        <div>
          <label className="text-[11px] font-bold text-slate-600">Amount (INR)</label>
          <input type="number" step="0.01" placeholder="e.g. 12500" value={amountStr} onChange={(e) => setAmountStr(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-xl border text-xs" />
        </div>
        <div>
          <label className="text-[11px] font-bold text-slate-600">Description</label>
          <input type="text" placeholder="Invoice / Purpose" value={description} onChange={(e) => setDescription(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-xl border text-xs" />
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
          Record Expense
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between text-xs">
        <span className="font-bold text-slate-700">COGS Ratio Simulation Parameter (Sold Items Only)</span>
        <input type="range" min={50} max={90} value={cogsEstimatePct} onChange={(e) => setCogsEstimatePct(Number(e.target.value))} />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-100 text-xs font-extrabold text-slate-700">
          Recorded Business Expenses ({expenses.length})
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Category</th>
              <th className="px-4 py-2.5">Description</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {expenses.map((exp) => (
              <tr key={exp.id}>
                <td className="px-4 py-2.5 text-slate-600">{String(exp.date).slice(0, 10)}</td>
                <td className="px-4 py-2.5 font-bold text-slate-800">{exp.categoryCode}</td>
                <td className="px-4 py-2.5 text-slate-700">{exp.description}</td>
                <td className="px-4 py-2.5 capitalize">{exp.status}</td>
                <td className="px-4 py-2.5 text-right font-extrabold text-rose-700">{formatInr(exp.amount)}</td>
              </tr>
            ))}
            {expenses.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                  No business expenses recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ==================== 3. MARKETING, OFFERS, REWARDS & SUBSCRIPTIONS ==================== */
export const MarketingLoyaltyPage: React.FC<{
  coupons: CouponDoc[];
  orders: OrderDoc[];
  notify?: (type: 'success' | 'error', text: string) => void;
}> = ({ coupons, orders, notify }) => {
  const [promotions, setPromotions] = useState<PromotionDoc[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionDoc[]>([]);
  const [paidPlusEnabled, setPaidPlusEnabled] = useState(false);
  const [busySubId, setBusySubId] = useState<string | null>(null);

  const loadMarketingData = () => {
    if (isFirebaseWebConfigured) return;
    fetchPromotionsApi()
      .then((res) => setPromotions(Array.isArray(res) ? res : []))
      .catch(() => {});
    fetchSubscriptionsApi()
      .then((res) => {
        setPaidPlusEnabled(Boolean(res?.paidPlusEnabled));
        setSubscriptions(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadMarketingData();
  }, []);

  const handleGovernSub = async (id: string, action: 'pause' | 'resume' | 'cancel') => {
    setBusySubId(id);
    try {
      await governSubscriptionApi(id, { action });
      notify?.('success', `Subscription ${id} updated (${action}).`);
      loadMarketingData();
    } catch (err: unknown) {
      notify?.('error', (err as { message?: string })?.message || 'Failed to update subscription.');
    } finally {
      setBusySubId(null);
    }
  };

  const activeCoupons =
    promotions.length > 0
      ? promotions.filter((p) => p.status === 'active').length
      : coupons.filter((c) => c.isActive && !c.isTestCoupon).length;
  const totalCouponSavings = orders.reduce((s, o) => s + (o.discount || 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="text-xs font-bold text-slate-500">Active Non-Test Promotions</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{activeCoupons}</div>
          <div className="text-xs text-slate-500 mt-1">Stacking disabled by default; per-customer &amp; usage caps enforced server-side.</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="text-xs font-bold text-slate-500">Customer Coupon &amp; Promo Savings</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{formatInr(totalCouponSavings)}</div>
          <div className="text-xs text-slate-500 mt-1">Rewards &amp; referrals require completed orders &amp; block self-referrals.</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="text-xs font-bold text-slate-500">QuickMart Plus Paid Membership</div>
          <div className="text-lg font-extrabold text-amber-700 mt-1">
            {paidPlusEnabled ? 'Enabled' : 'Inactive (Planned Future Feature)'}
          </div>
          <div className="text-xs text-slate-500 mt-1">No recurring paid membership charges are billed automatically without explicit authorization.</div>
        </div>
      </div>

      {!isFirebaseWebConfigured && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">Server Promotions ({promotions.length})</h3>
            {promotions.length === 0 ? (
              <p className="text-xs text-slate-500">No promotion rules configured yet.</p>
            ) : (
              promotions.map((p) => (
                <div key={p.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs flex justify-between">
                  <div>
                    <div className="font-bold text-slate-900">{p.name}</div>
                    <div className="text-slate-500">
                      {p.couponCode ? `Code ${p.couponCode} • ` : ''}
                      {p.usedCount}/{p.usageLimit} used • Stacking: {p.allowStacking ? 'Allowed' : 'Disabled'}
                    </div>
                  </div>
                  <span className="font-bold text-emerald-700 uppercase">{p.status}</span>
                </div>
              ))
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">Grocery Subscriptions ({subscriptions.length})</h3>
            {subscriptions.length === 0 ? (
              <p className="text-xs text-slate-500">No active grocery subscriptions found.</p>
            ) : (
              subscriptions.map((sub) => (
                <div key={sub.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">
                      {sub.productName} × {sub.quantity} ({sub.frequency})
                    </div>
                    <div className="text-slate-500 uppercase font-semibold">{sub.status}</div>
                  </div>
                  <div className="flex gap-1.5">
                    {sub.status === 'active' && (
                      <button
                        disabled={busySubId === sub.id}
                        onClick={() => handleGovernSub(sub.id, 'pause')}
                        className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-bold"
                      >
                        Pause
                      </button>
                    )}
                    {sub.status === 'paused' && (
                      <button
                        disabled={busySubId === sub.id}
                        onClick={() => handleGovernSub(sub.id, 'resume')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        Resume
                      </button>
                    )}
                    {sub.status !== 'cancelled' && (
                      <button
                        disabled={busySubId === sub.id}
                        onClick={() => handleGovernSub(sub.id, 'cancel')}
                        className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 font-bold"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== 4. PRIVACY-SAFE CUSTOMER, PRODUCT & DELIVERY ANALYTICS ==================== */
export const CustomerAndProductAnalyticsPage: React.FC<{
  adminUser?: AdminUserSession;
  mode: 'customers' | 'products';
  customers: CustomerDoc[];
  orders: OrderDoc[];
  products: ProductDoc[];
  partners: DeliveryPartnerDoc[];
}> = ({ adminUser, mode, customers, orders, products, partners }) => {
  const [customerStats, setCustomerStats] = useState<CustomerAnalyticsReportDoc | null>(null);
  const [productStats, setProductStats] = useState<ProductAnalyticsReportDoc | null>(null);
  const [deliveryStats, setDeliveryStats] = useState<DeliveryAnalyticsReportDoc | null>(null);

  useEffect(() => {
    if (isFirebaseWebConfigured) return;
    if (mode === 'customers') {
      fetchCustomerAnalyticsApi({ timeframe: 'annual' })
        .then((res) => setCustomerStats(res))
        .catch(() => {});
      return;
    }
    fetchProductAnalyticsApi({ timeframe: 'annual' })
      .then((res) => setProductStats(res))
      .catch(() => {});
    if (['super_admin', 'store_manager', 'delivery_manager', 'order_manager'].includes(adminUser?.role || '')) {
      fetchDeliveryAnalyticsApi({ timeframe: 'annual' })
        .then((res) => setDeliveryStats(res))
        .catch(() => {});
    }
  }, [mode, adminUser?.role]);

  const validOrders = useMemo(() => filterValidOrders(orders, 'annual', '', ''), [orders]);

  if (mode === 'customers') {
    const ordersByUser = new Map<string, number>();
    for (const o of validOrders) {
      ordersByUser.set(o.userId, (ordersByUser.get(o.userId) || 0) + 1);
    }
    const repeatUsers = Array.from(ordersByUser.values()).filter((c) => c > 1).length;
    const localRepeatPct = ordersByUser.size > 0 ? Math.round((repeatUsers / ordersByUser.size) * 10000) / 100 : 0;

    const totalReg = customerStats?.totalRegisteredCustomers ?? customers.length;
    const activePurchasing = customerStats?.activePurchasingCustomers ?? ordersByUser.size;
    const repeatPct = customerStats?.repeatPurchaseRatePercent ?? localRepeatPct;

    return (
      <div className="space-y-4">
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-900">
          <strong>Privacy Protection Enforced:</strong>{' '}
          {customerStats?.privacyNotice ||
            'Aggregated analytics only. Individual shopping lists, My Kitchen household inventory, meal plans, and dietary profiles are never exposed in administrative analytics.'}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border p-4">
            <div className="text-xs font-bold text-slate-500">Registered Customers</div>
            <div className="text-2xl font-extrabold">{totalReg}</div>
            {customerStats && (
              <div className="text-[11px] text-slate-400 mt-1">New in period: {customerStats.newCustomersCount}</div>
            )}
          </div>
          <div className="bg-white rounded-2xl border p-4">
            <div className="text-xs font-bold text-slate-500">Active Purchasing Customers</div>
            <div className="text-2xl font-extrabold">{activePurchasing}</div>
            {customerStats && (
              <div className="text-[11px] text-slate-400 mt-1">
                AOV: {formatInr(customerStats.averageOrderValuePaise / 100)}
              </div>
            )}
          </div>
          <div className="bg-white rounded-2xl border p-4">
            <div className="text-xs font-bold text-slate-500">Repeat Purchase Rate</div>
            <div className="text-2xl font-extrabold text-emerald-700">{repeatPct}%</div>
          </div>
          <div className="bg-white rounded-2xl border p-4">
            <div className="text-xs font-bold text-slate-500">Satisfaction / Privacy</div>
            <div className="text-sm font-extrabold text-slate-700 mt-1">
              {customerStats?.customerSatisfactionRating != null
                ? `${customerStats.customerSatisfactionRating} ★ • Private Hidden`
                : 'Private Modules Hidden'}
            </div>
          </div>
        </div>

        {customerStats && customerStats.aggregateCategoryPreferences.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-slate-800">Aggregate Category Preferences</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
              {customerStats.aggregateCategoryPreferences.map((pref) => (
                <div key={pref.categoryId} className="p-2.5 rounded-xl bg-slate-50 flex justify-between">
                  <span className="font-bold text-slate-700">{pref.categoryId}</span>
                  <span className="font-extrabold text-emerald-700">{pref.unitsSold} units</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const lowStockProducts = productStats?.lowStockAlerts ?? products.filter((p) => p.stock <= (p.lowStockThreshold ?? 5));
  const outOfStockProducts = products.filter((p) => p.stock <= 0);
  const completedDeliveries = deliveryStats?.completedDeliveries ?? validOrders.filter((o) => o.orderStatus === 'Delivered').length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs font-bold text-slate-500">Total Tracked SKUs</div>
          <div className="text-2xl font-extrabold">{productStats?.totalTrackedProducts ?? products.length}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs font-bold text-slate-500">Low Stock Alerts</div>
          <div className="text-2xl font-extrabold text-amber-600">{lowStockProducts.length}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs font-bold text-slate-500">Out of Stock SKUs</div>
          <div className="text-2xl font-extrabold text-rose-600">{outOfStockProducts.length}</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs font-bold text-slate-500">Active Fleet / Completed</div>
          <div className="text-2xl font-extrabold text-emerald-700">
            {partners.filter((p) => p.isActive).length} / {completedDeliveries}
          </div>
          {deliveryStats && (
            <div className="text-[11px] text-slate-400 mt-1">
              Failed: {deliveryStats.failedDeliveries} • On-Time:{' '}
              {deliveryStats.onTimeRatePercent != null ? `${deliveryStats.onTimeRatePercent}%` : 'N/A'}
            </div>
          )}
        </div>
      </div>

      {productStats && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-slate-800">Top Best Sellers</h3>
            {productStats.bestSellers.length === 0 ? (
              <p className="text-xs text-slate-500">No completed product sales yet.</p>
            ) : (
              productStats.bestSellers.slice(0, 6).map((b) => (
                <div key={b.productId} className="flex justify-between text-xs py-1.5 border-b border-slate-100">
                  <span className="font-bold text-slate-800">{b.name} ({b.soldQty} sold)</span>
                  <span className="font-extrabold text-emerald-700">{formatInr(b.revenuePaise / 100)}</span>
                </div>
              ))
            )}
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-slate-800">
              Expiring Soon Batches ({productStats.expiringSoonBatches.length})
            </h3>
            {productStats.expiringSoonBatches.length === 0 ? (
              <p className="text-xs text-slate-500">No batches expiring within 14 days.</p>
            ) : (
              productStats.expiringSoonBatches.slice(0, 6).map((b, idx) => (
                <div key={`${b.batchNumber}_${idx}`} className="flex justify-between text-xs py-1.5 border-b border-slate-100">
                  <span className="font-bold text-slate-800">{b.productName} ({b.batchNumber})</span>
                  <span className="text-amber-700 font-semibold">{b.qtyAvailable} units</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== 5. PRODUCT REQUESTS (NO AUTO-CATALOGUE ADD) ==================== */
export const ProductRequestsPage: React.FC<{ tickets: SupportTicketDoc[] }> = ({ tickets }) => {
  const [serverDemand, setServerDemand] = useState<ProductRequestsDemandDoc | null>(null);

  useEffect(() => {
    if (isFirebaseWebConfigured) return;
    fetchProductRequestsApi()
      .then((res) => setServerDemand(res))
      .catch(() => {});
  }, []);

  const requests = tickets.filter((t) => t.category.toLowerCase().includes('product'));
  const groups = serverDemand?.demandGroups || [];

  return (
    <div className="space-y-4">
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs text-slate-700">
        Customer product requests are grouped for inventory review only and are <strong>never automatically added</strong> to the live catalogue without admin approval.
      </div>
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <h3 className="text-sm font-extrabold mb-3">
          Pending Product Demand Requests ({serverDemand ? serverDemand.rawRequests.length : requests.length})
        </h3>
        {groups.length > 0 ? (
          <ul className="space-y-2 text-xs">
            {groups.map((g) => (
              <li key={g.normalizedProduct} className="p-3 bg-slate-50 rounded-xl flex justify-between items-center">
                <div>
                  <span className="font-bold capitalize">{g.normalizedProduct}</span>
                  <span className="ml-2 text-slate-500">
                    Requests: {g.demandCount} (Open: {g.openCount})
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                  Manual Admin Review Only
                </span>
              </li>
            ))}
          </ul>
        ) : requests.length === 0 ? (
          <p className="text-xs text-slate-500">No unfulfilled customer product requests logged.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {requests.map((r) => (
              <li key={r.ticketId} className="p-3 bg-slate-50 rounded-xl flex justify-between">
                <span className="font-semibold">{r.description}</span>
                <span className="font-bold text-emerald-700">{r.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

/* ==================== 6. SYSTEM MONITORING & BACKUP POLICY ==================== */
export const MonitoringAndBackupPage: React.FC<{
  adminUser?: AdminUserSession;
  auditLogs: AuditLogDoc[];
}> = ({ adminUser, auditLogs }) => {
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [monitoringData, setMonitoringData] = useState<MonitoringEventsDoc | null>(null);
  const [backupData, setBackupData] = useState<BackupPolicyDoc | null>(null);

  useEffect(() => {
    if (isFirebaseWebConfigured) return;
    fetchMonitoringEventsApi(severityFilter === 'ALL' ? undefined : severityFilter)
      .then((res) => setMonitoringData(res))
      .catch(() => {});
  }, [severityFilter]);

  useEffect(() => {
    if (isFirebaseWebConfigured || adminUser?.role !== 'super_admin') return;
    fetchBackupPolicyApi()
      .then((res) => setBackupData(res))
      .catch(() => {});
  }, [adminUser?.role]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900">Operational Event Monitoring</h3>
          <div className="flex flex-wrap gap-1.5">
            {['ALL', 'Critical', 'High', 'Medium', 'Low'].map((sev) => (
              <button
                key={sev}
                onClick={() => setSeverityFilter(sev)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                  severityFilter === sev
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {sev}
              </button>
            ))}
          </div>
          <p className="text-xs text-amber-800 bg-amber-50 p-3 rounded-xl">
            {monitoringData?.honestMonitoringNotice ||
              'Honest Telemetry Notice: QuickMart does not display fabricated 99.9% uptime metrics before managed cloud APM/health probes are provisioned.'}
          </p>
          <div className="text-xs font-bold text-slate-700 pt-1">
            Recent Admin Audit Events: {auditLogs.length}
            {monitoringData ? ` • Recorded System Events: ${monitoringData.events.length}` : ''}
          </div>
          {monitoringData && monitoringData.events.length > 0 && (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {monitoringData.events.map((ev) => (
                <div key={ev.id} className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-[11px] flex justify-between gap-2">
                  <div>
                    <span className="font-bold uppercase text-emerald-700 mr-1.5">{ev.severity}</span>
                    <span className="text-slate-700">{ev.message}</span>
                  </div>
                  <span className="text-slate-400">{ev.category}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
          <h3 className="text-sm font-extrabold text-slate-900">Backup, Recovery &amp; Data Retention</h3>
          <ul className="text-xs text-slate-600 space-y-1">
            <li>
              • Recovery Point Objective (RPO Target):{' '}
              <strong>{backupData?.policy.rpoTargetHours ?? 24} hours</strong>
            </li>
            <li>
              • Recovery Time Objective (RTO Target):{' '}
              <strong>{backupData?.policy.rtoTargetHours ?? 4} hours</strong>
            </li>
            <li>
              • Retention Policy: <strong>{backupData?.policy.retentionDays ?? 35} days</strong> encrypted
              snapshots + 7-year financial audit ledger retention
            </li>
            <li>
              • Status:{' '}
              <strong>
                {backupData?.policy.liveCloudBackupsConfigured ? 'Live Cloud PITR Active' : 'Policy Defined'}
              </strong>{' '}
              — {backupData?.policy.honestStatusNotice || 'live automated cloud backups activate upon production PostgreSQL deployment.'}
            </li>
          </ul>
          {adminUser?.role === 'super_admin' ? (
            <div className="text-xs text-slate-600 pt-2">
              Recorded Backup Runs: <strong>{backupData?.records.length ?? 0}</strong>
            </div>
          ) : (
            <div className="text-[11px] text-amber-800 bg-amber-50 p-2.5 rounded-xl mt-2">
              Detailed backup snapshot execution logs require Super Admin privileges.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
