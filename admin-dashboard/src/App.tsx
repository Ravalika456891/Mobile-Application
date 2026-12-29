import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { AuthProvider, useAuth } from './context/AuthContext';
import { db, isFirebaseWebConfigured } from './services/firebase';
import { fetchCollectionDocs } from './services/adminFirestore';
import { fetchDashboardData } from './services/adminApi';
import {
  AdminModuleKey,
  AnnouncementDoc,
  AuditLogDoc,
  BusinessSettingsDoc,
  canAccessModule,
  CategoryDoc,
  CouponDoc,
  CustomerDoc,
  DeliveryPartnerDoc,
  InventoryTxDoc,
  OrderDoc,
  ProductDoc,
  ServiceAreaDoc,
  SupportTicketDoc,
} from './types/admin';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { UnauthorizedPage } from './pages/UnauthorizedPage';

// Phase 11 Performance: Route-level lazy loading for admin dashboard modules
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const ProductsPage = lazy(() =>
  import('./pages/ProductsPage').then((m) => ({ default: m.ProductsPage }))
);
const CategoriesPage = lazy(() =>
  import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage }))
);
const InventoryPage = lazy(() =>
  import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage }))
);
const PharmacyPage = lazy(() =>
  import('./pages/PharmacyPage').then((m) => ({ default: m.PharmacyPage }))
);
const OrdersPage = lazy(() =>
  import('./pages/OrdersPage').then((m) => ({ default: m.OrdersPage }))
);
const CodPage = lazy(() =>
  import('./pages/CodPage').then((m) => ({ default: m.CodPage }))
);
const CouponsPage = lazy(() =>
  import('./pages/ManagementPages').then((m) => ({ default: m.CouponsPage }))
);
const CustomersPage = lazy(() =>
  import('./pages/ManagementPages').then((m) => ({ default: m.CustomersPage }))
);
const DeliveryPage = lazy(() =>
  import('./pages/ManagementPages').then((m) => ({ default: m.DeliveryPage }))
);
const NotificationsPage = lazy(() =>
  import('./pages/ManagementPages').then((m) => ({ default: m.NotificationsPage }))
);
const AuditLogsPage = lazy(() =>
  import('./pages/GovernancePages').then((m) => ({ default: m.AuditLogsPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/GovernancePages').then((m) => ({ default: m.ReportsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/GovernancePages').then((m) => ({ default: m.SettingsPage }))
);
const SupportPage = lazy(() =>
  import('./pages/GovernancePages').then((m) => ({ default: m.SupportPage }))
);
const PickingPackingPage = lazy(() =>
  import('./pages/Phase8DOperationsPages').then((m) => ({ default: m.PickingPackingPage }))
);
const ReturnsRefundsPage = lazy(() =>
  import('./pages/Phase8DOperationsPages').then((m) => ({ default: m.ReturnsRefundsPage }))
);
const FinancialReconciliationPage = lazy(() =>
  import('./pages/Phase8DOperationsPages').then((m) => ({ default: m.FinancialReconciliationPage }))
);
const DeliveryOpsPage = lazy(() =>
  import('./pages/Phase8DOperationsPages').then((m) => ({ default: m.DeliveryOpsPage }))
);
const SalesAndRevenuePage = lazy(() =>
  import('./pages/Phase8EAnalyticsPages').then((m) => ({ default: m.SalesAndRevenuePage }))
);
const ProfitLossExpensesPage = lazy(() =>
  import('./pages/Phase8EAnalyticsPages').then((m) => ({ default: m.ProfitLossExpensesPage }))
);
const MarketingLoyaltyPage = lazy(() =>
  import('./pages/Phase8EAnalyticsPages').then((m) => ({ default: m.MarketingLoyaltyPage }))
);
const CustomerAndProductAnalyticsPage = lazy(() =>
  import('./pages/Phase8EAnalyticsPages').then((m) => ({ default: m.CustomerAndProductAnalyticsPage }))
);
const ProductRequestsPage = lazy(() =>
  import('./pages/Phase8EAnalyticsPages').then((m) => ({ default: m.ProductRequestsPage }))
);
const MonitoringAndBackupPage = lazy(() =>
  import('./pages/Phase8EAnalyticsPages').then((m) => ({ default: m.MonitoringAndBackupPage }))
);
const StaffManagementPage = lazy(() =>
  import('./pages/StaffAndRbacPages').then((m) => ({ default: m.StaffManagementPage }))
);
const RolesPermissionsPage = lazy(() =>
  import('./pages/StaffAndRbacPages').then((m) => ({ default: m.RolesPermissionsPage }))
);

const DEFAULT_SETTINGS: BusinessSettingsDoc = {
  storeName: 'QuickMart',
  supportPhone: '+91 1800-456-7890',
  supportEmail: 'support@quickmart.in',
  operatingHours: '06:00 AM – 11:00 PM IST',
  minOrderAmount: 99,
  deliveryFee: 25,
  freeDeliveryThreshold: 299,
  handlingFee: 5,
  taxRatePercent: 5,
  maintenanceMode: false,
  acceptingOrders: true,
  cancellationPolicy: 'Orders may be cancelled prior to packing. COD is reconciled on delivery.',
};

const AdminShell: React.FC = () => {
  const { adminUser, loading, unauthorizedEmail, logout, refreshAccess } = useAuth();
  const [activeModule, setActiveModule] = useState<AdminModuleKey>('dashboard');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [products, setProducts] = useState<ProductDoc[]>([]);
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [customers, setCustomers] = useState<CustomerDoc[]>([]);
  const [coupons, setCoupons] = useState<CouponDoc[]>([]);
  const [partners, setPartners] = useState<DeliveryPartnerDoc[]>([]);
  const [serviceAreas, setServiceAreas] = useState<ServiceAreaDoc[]>([]);
  const [tickets, setTickets] = useState<SupportTicketDoc[]>([]);
  const [inventoryTx, setInventoryTx] = useState<InventoryTxDoc[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);
  const [settings, setSettings] = useState<BusinessSettingsDoc>(DEFAULT_SETTINGS);
  const [dataError, setDataError] = useState<string | null>(null);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshAll = useCallback(async () => {
    if (!adminUser) {
      setDataLoading(false);
      return;
    }
    if (!isFirebaseWebConfigured) {
      setDataLoading(true);
      setDataError(null);
      try {
        const pgData = await fetchDashboardData();
        setProducts(pgData.products || []);
        setCategories(pgData.categories || []);
        setOrders(pgData.orders || []);
        setCustomers(pgData.customers || []);
        setCoupons(pgData.coupons || []);
        setPartners(pgData.partners || []);
        setServiceAreas(pgData.serviceAreas || []);
        setTickets(pgData.tickets || []);
        setInventoryTx(pgData.inventoryTx || []);
        setAnnouncements(pgData.announcements || []);
        setAuditLogs(pgData.auditLogs || []);
        if (pgData.settings) {
          setSettings({ ...DEFAULT_SETTINGS, ...pgData.settings });
        }
      } catch (err: unknown) {
        const msg = (err as { message?: string })?.message || 'Failed to load dashboard data from backend.';
        setDataError(msg);
        notify('error', msg);
      } finally {
        setDataLoading(false);
      }
      return;
    }
    setDataLoading(true);
    try {
      const [
        prods,
        cats,
        ords,
        custs,
        coups,
        parts,
        areas,
        tix,
        invTx,
        anns,
        auds,
        cfgSnap,
      ] = await Promise.all([
        fetchCollectionDocs<ProductDoc>('products').catch(() => []),
        fetchCollectionDocs<CategoryDoc>('categories').catch(() => []),
        fetchCollectionDocs<OrderDoc>('orders', 'createdAt').catch(() => []),
        fetchCollectionDocs<CustomerDoc>('users').catch(() => []),
        fetchCollectionDocs<CouponDoc>('coupons').catch(() => []),
        fetchCollectionDocs<DeliveryPartnerDoc>('deliveryPartners').catch(() => []),
        fetchCollectionDocs<ServiceAreaDoc>('serviceAreas').catch(() => []),
        fetchCollectionDocs<SupportTicketDoc>('supportTickets').catch(() => []),
        fetchCollectionDocs<InventoryTxDoc>('inventoryTransactions', 'createdAt').catch(() => []),
        fetchCollectionDocs<AnnouncementDoc>('announcements', 'createdAt').catch(() => []),
        fetchCollectionDocs<AuditLogDoc>('auditLogs', 'createdAt').catch(() => []),
        getDoc(doc(db, 'businessSettings', 'default')).catch(() => null),
      ]);

      setProducts(prods);
      setCategories(cats);
      setOrders(ords);
      setCustomers(custs);
      setCoupons(coups);
      setPartners(parts);
      setServiceAreas(areas);
      setTickets(tix);
      setInventoryTx(invTx);
      setAnnouncements(anns);
      setAuditLogs(auds);
      if (cfgSnap && cfgSnap.exists()) {
        setSettings({ ...DEFAULT_SETTINGS, ...(cfgSnap.data() as Partial<BusinessSettingsDoc>) });
      }
    } finally {
      setDataLoading(false);
    }
  }, [adminUser]);

  useEffect(() => {
    if (adminUser) {
      refreshAll();
    }
  }, [adminUser, refreshAll]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm font-bold text-slate-500">
        Verifying administrator session...
      </div>
    );
  }

  if (unauthorizedEmail) {
    return <UnauthorizedPage email={unauthorizedEmail} />;
  }

  if (!adminUser) {
    return <LoginPage />;
  }

  const safeModule: AdminModuleKey = canAccessModule(
    adminUser.role,
    activeModule,
    adminUser.allowedModules
  )
    ? activeModule
    : 'dashboard';

  return (
    <Layout
      adminUser={adminUser}
      activeModule={safeModule}
      onSelectModule={setActiveModule}
      onLogout={logout}
      toast={toast}
    >
      <Suspense
        fallback={
          <div className="p-8 text-center text-sm font-semibold text-slate-500">
            Loading module...
          </div>
        }
      >
      {safeModule === 'dashboard' && (
        <DashboardPage
          orders={orders}
          products={products}
          customers={customers}
          categoriesCount={categories.filter((c) => c.isActive !== false).length}
          warehousesCount={serviceAreas.length}
          activeCouponsCount={
            coupons.filter((c) => {
              if (!c.isActive) return false;
              const exp = Date.parse(c.expiryDate || '');
              return !Number.isFinite(exp) || Date.now() <= exp;
            }).length
          }
          loading={dataLoading}
          error={dataError}
          onRetry={refreshAll}
        />
      )}
      {safeModule === 'products' && (
        <ProductsPage
          adminUser={adminUser}
          products={products}
          categories={categories}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'categories' && (
        <CategoriesPage
          adminUser={adminUser}
          categories={categories}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'inventory' && (
        <InventoryPage
          adminUser={adminUser}
          products={products}
          transactions={inventoryTx}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'pharmacy' && (
        <PharmacyPage
          adminUser={adminUser}
          orders={orders}
          notify={notify}
        />
      )}
      {safeModule === 'orders' && (
        <OrdersPage
          adminUser={adminUser}
          orders={orders}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'picking-packing' && (
        <PickingPackingPage orders={orders} notify={notify} />
      )}
      {safeModule === 'returns-refunds' && (
        <ReturnsRefundsPage orders={orders} notify={notify} />
      )}
      {safeModule === 'reconciliation' && (
        <FinancialReconciliationPage orders={orders} />
      )}
      {safeModule === 'delivery-exceptions' && (
        <DeliveryOpsPage orders={orders} partners={partners} />
      )}
      {safeModule === 'cod' && (
        <CodPage
          adminUser={adminUser}
          orders={orders}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'customers' && (
        <CustomersPage
          adminUser={adminUser}
          customers={customers}
          orders={orders}
          tickets={tickets}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'coupons' && (
        <CouponsPage
          adminUser={adminUser}
          coupons={coupons}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'delivery' && (
        <DeliveryPage
          adminUser={adminUser}
          partners={partners}
          serviceAreas={serviceAreas}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'notifications' && (
        <NotificationsPage
          adminUser={adminUser}
          announcements={announcements}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'support' && (
        <SupportPage
          adminUser={adminUser}
          tickets={tickets}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'reports' && (
        <ReportsPage
          orders={orders}
          products={products}
          customers={customers}
          transactions={inventoryTx}
        />
      )}
      {safeModule === 'sales-analytics' && (
        <SalesAndRevenuePage adminUser={adminUser} orders={orders} notify={notify} />
      )}
      {safeModule === 'pnl-expenses' && (
        <ProfitLossExpensesPage adminUser={adminUser} orders={orders} notify={notify} />
      )}
      {safeModule === 'marketing-loyalty' && (
        <MarketingLoyaltyPage coupons={coupons} orders={orders} notify={notify} />
      )}
      {safeModule === 'customer-analytics' && (
        <CustomerAndProductAnalyticsPage
          adminUser={adminUser}
          mode="customers"
          customers={customers}
          orders={orders}
          products={products}
          partners={partners}
        />
      )}
      {safeModule === 'product-warehouse-analytics' && (
        <CustomerAndProductAnalyticsPage
          adminUser={adminUser}
          mode="products"
          customers={customers}
          orders={orders}
          products={products}
          partners={partners}
        />
      )}
      {safeModule === 'product-requests' && <ProductRequestsPage tickets={tickets} />}
      {safeModule === 'monitoring-backup' && (
        <MonitoringAndBackupPage adminUser={adminUser} auditLogs={auditLogs} />
      )}
      {safeModule === 'settings' && (
        <SettingsPage
          adminUser={adminUser}
          initialSettings={settings}
          onRefresh={refreshAll}
          notify={notify}
        />
      )}
      {safeModule === 'audit' && <AuditLogsPage logs={auditLogs} />}
      {safeModule === 'staff-management' && (
        <StaffManagementPage adminUser={adminUser} notify={notify} />
      )}
      {safeModule === 'roles-permissions' && (
        <RolesPermissionsPage onPermissionsChanged={refreshAccess} notify={notify} />
      )}
      </Suspense>
    </Layout>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <AdminShell />
    </AuthProvider>
  );
}
