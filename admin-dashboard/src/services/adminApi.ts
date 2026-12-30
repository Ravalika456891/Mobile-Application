import {
  AdminModuleKey,
  AdminRole,
  AnnouncementDoc,
  AuditLogDoc,
  BusinessSettingsDoc,
  CategoryDoc,
  CouponDoc,
  CustomerDoc,
  DeliveryPartnerDoc,
  InventoryTxDoc,
  OrderDoc,
  ProductDoc,
  RolePermissionConfigDoc,
  ServiceAreaDoc,
  StaffMemberDoc,
  SupportTicketDoc,
} from '../types/admin';

export function resolveAdminApiBaseUrl(): { url: string; error: string | null } {
  const configured = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
  const isProdBuild = Boolean(import.meta.env.PROD);
  const allowInsecure = String(import.meta.env.VITE_ALLOW_INSECURE_HTTP || '') === 'true';

  if (configured) {
    if (isProdBuild && !allowInsecure && /^http:\/\//i.test(configured)) {
      return {
        url: '',
        error: 'Production Admin Portal requires an HTTPS VITE_API_BASE_URL endpoint.',
      };
    }
    return { url: configured, error: null };
  }

  if (isProdBuild) {
    return {
      url: '',
      error: 'Missing VITE_API_BASE_URL in Admin Portal production build (localhost fallback disabled).',
    };
  }

  return { url: 'http://localhost:4000/api/v1', error: null };
}

const resolvedApiConfig = resolveAdminApiBaseUrl();
export const ADMIN_API_CONFIG_ERROR = resolvedApiConfig.error;
export const API_BASE_URL = resolvedApiConfig.url;

const ACCESS_TOKEN_KEY = 'qm_admin_access_token';
const REFRESH_TOKEN_KEY = 'qm_admin_refresh_token';

export function getStoredAccessToken(): string | null {
  try {
    return sessionStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredRefreshToken(): string | null {
  try {
    return sessionStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredTokens(accessToken: string, refreshToken: string): void {
  try {
    sessionStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
    sessionStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch {
    // Ignore storage unavailability
  }
}

export function clearStoredTokens(): void {
  try {
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

async function tryRefreshSession(): Promise<boolean> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { accessToken?: string; refreshToken?: string };
    if (data.accessToken && data.refreshToken) {
      setStoredTokens(data.accessToken, data.refreshToken);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  allowRefresh = true
): Promise<T> {
  if (ADMIN_API_CONFIG_ERROR || !API_BASE_URL) {
    throw new Error(ADMIN_API_CONFIG_ERROR || 'Admin Portal API base URL is not configured.');
  }
  const token = getStoredAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
    });
  } catch (err: unknown) {
    const detail = (err as { message?: string })?.message || 'Network/CORS error';
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const originHint =
      currentOrigin && currentOrigin.includes('vercel.app') && currentOrigin !== 'https://quickmart-admin-staging.vercel.app'
        ? ` Open https://quickmart-admin-staging.vercel.app instead of ${currentOrigin}.`
        : '';
    throw new Error(
      `Unable to reach QuickMart Backend API (${detail}).${originHint}`
    );
  }

  if (res.status === 401 && allowRefresh && !path.startsWith('/auth/login') && !path.startsWith('/auth/admin/login')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiRequest<T>(path, init, false);
    }
    clearStoredTokens();
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { message: text };
    }
  }

  if (!res.ok) {
    const rawMsg = parsed.detail ?? parsed.message ?? parsed.error;
    const msg = Array.isArray(rawMsg)
      ? rawMsg.join(', ')
      : String(rawMsg || `Request failed (${res.status})`);
    throw new Error(msg);
  }

  return parsed as T;
}

export interface ApiLoginResponse {
  user: {
    id: string;
    fullName: string;
    email: string;
    phoneE164: string;
    emailVerified: boolean;
    roles: string[];
    allowedModules?: AdminModuleKey[];
  };
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export async function loginAdminApi(email: string, password: string): Promise<ApiLoginResponse> {
  return apiRequest<ApiLoginResponse>(
    '/auth/admin/login',
    {
      method: 'POST',
      body: JSON.stringify({ email: email.trim(), password }),
    },
    false
  );
}

export async function logoutAdminApi(): Promise<void> {
  const refreshToken = getStoredRefreshToken();
  try {
    if (getStoredAccessToken()) {
      await apiRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: refreshToken || undefined }),
      });
    }
  } finally {
    clearStoredTokens();
  }
}

export async function fetchMyAdminAccess(): Promise<{
  id: string;
  fullName: string;
  email: string;
  role: AdminRole;
  roles: string[];
  allowedModules: AdminModuleKey[];
}> {
  return apiRequest('/admin/my-access');
}

export async function fetchStaffList(): Promise<StaffMemberDoc[]> {
  return apiRequest<StaffMemberDoc[]>('/admin/staff');
}

export async function createStaffMember(payload: {
  fullName: string;
  email: string;
  phoneE164: string;
  password: string;
  roleCode: AdminRole;
}): Promise<StaffMemberDoc> {
  return apiRequest<StaffMemberDoc>('/admin/staff', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateStaffMember(
  id: string,
  payload: { fullName?: string; isActive?: boolean; roleCode?: AdminRole }
): Promise<StaffMemberDoc> {
  return apiRequest<StaffMemberDoc>(`/admin/staff/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function fetchRolesPermissions(): Promise<{
  roles: RolePermissionConfigDoc[];
  modules: AdminModuleKey[];
}> {
  return apiRequest('/admin/roles-permissions');
}

export async function saveRolePermissions(
  roleCode: AdminRole,
  allowedModules: AdminModuleKey[]
): Promise<RolePermissionConfigDoc> {
  return apiRequest<RolePermissionConfigDoc>(`/admin/roles-permissions/${encodeURIComponent(roleCode)}`, {
    method: 'PUT',
    body: JSON.stringify({ allowedModules }),
  });
}

export interface AdminDashboardDataResponse {
  products: ProductDoc[];
  categories: CategoryDoc[];
  orders: OrderDoc[];
  customers: CustomerDoc[];
  coupons: CouponDoc[];
  partners: DeliveryPartnerDoc[];
  serviceAreas: ServiceAreaDoc[];
  tickets: SupportTicketDoc[];
  inventoryTx?: InventoryTxDoc[];
  announcements?: AnnouncementDoc[];
  auditLogs: AuditLogDoc[];
  settings: Partial<BusinessSettingsDoc> | null;
}

export async function fetchDashboardData(): Promise<AdminDashboardDataResponse> {
  return apiRequest<AdminDashboardDataResponse>('/admin/dashboard-data');
}

export interface ImageValidationResponse {
  valid: boolean;
  url: string;
  reachable?: boolean;
  statusCode?: number;
  contentType?: string | null;
  error?: string;
}

export async function validateImageUrlApi(url: string): Promise<ImageValidationResponse> {
  return apiRequest<ImageValidationResponse>('/admin/images/validate', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export async function updateCustomerStatusApi(customerId: string, isActive: boolean) {
  return apiRequest<{ id: string; email: string; isActive: boolean }>(
    `/admin/customers/${encodeURIComponent(customerId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }
  );
}

export async function changeMyPasswordApi(currentPassword: string, newPassword: string) {
  return apiRequest<{ changed: boolean; message: string }>('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function upsertCategoryApi(payload: {
  id: string;
  name: string;
  image?: string;
  description?: string;
  displayOrder?: number;
  isActive?: boolean;
  subcategories?: string[];
}) {
  return apiRequest('/admin/categories', { method: 'POST', body: JSON.stringify(payload) });
}

export async function toggleCategoryApi(id: string) {
  return apiRequest(`/admin/categories/${encodeURIComponent(id)}/toggle`, { method: 'PATCH' });
}

export async function upsertProductApi(payload: {
  id: string;
  categoryId: string;
  name: string;
  description?: string;
  image?: string;
  isActive?: boolean;
  sku: string;
  weightLabel: string;
  pricePaise: number;
  mrpPaise: number;
  initialStock?: number;
}) {
  return apiRequest('/admin/products', { method: 'POST', body: JSON.stringify(payload) });
}

export async function toggleProductApi(id: string) {
  return apiRequest(`/admin/products/${encodeURIComponent(id)}/toggle`, { method: 'PATCH' });
}

export async function adjustProductInventoryApi(payload: {
  productId: string;
  deltaQuantity: number;
  reason: string;
  lowStockThreshold?: number;
}) {
  return apiRequest('/admin/inventory/adjust-by-product', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateOrderStatusApi(orderId: string, status: string) {
  return apiRequest(`/admin/orders/${encodeURIComponent(orderId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function updateSupportTicketApi(
  id: string,
  payload: { status: string; assignedAgentId?: string; reply?: string }
) {
  return apiRequest(`/admin/support/requests/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function saveBusinessSettingsApi(valueJson: BusinessSettingsDoc) {
  return apiRequest('/admin/settings/default', {
    method: 'PUT',
    body: JSON.stringify({ valueJson }),
  });
}

export interface PersistedExpenseDoc {
  id: string;
  categoryCode: string;
  warehouseId?: string | null;
  expenseDate: string;
  amountPaise: number;
  description: string;
  paymentStatus: string;
  approvalStatus: string;
}

export async function listExpensesApi(): Promise<{ items: PersistedExpenseDoc[] }> {
  return apiRequest('/admin/expenses');
}

export async function createExpenseApi(payload: {
  categoryCode: string;
  expenseDate: string;
  amountPaise: number;
  description: string;
  paymentStatus?: string;
}) {
  return apiRequest<PersistedExpenseDoc>('/admin/expenses', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function confirmCodApi(orderId: string, collectedPaise: number) {
  return apiRequest(`/admin/orders/${encodeURIComponent(orderId)}/cod-confirm`, {
    method: 'POST',
    body: JSON.stringify({ collectedPaise: Math.round(collectedPaise) }),
  });
}

export interface AdminPaymentRecordDoc {
  id: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentMethod: string;
  paymentStatus: string;
  orderPaymentStatus: string;
  refundStatus?: string | null;
  gateway: string;
  gatewayOrderId: string;
  gatewayPaymentId?: string | null;
  amountPaise: number;
  refundedPaise: number;
  remainingRefundablePaise: number;
  currency: string;
  signatureVerified: boolean;
  verifiedAt?: string | null;
  createdAt: string;
  refunds: {
    id: string;
    gatewayRefundId?: string | null;
    amountPaise: number;
    reason: string;
    status: string;
    createdAt: string;
  }[];
}

export async function fetchAdminPaymentsApi(): Promise<{
  isTestMode: boolean;
  items: AdminPaymentRecordDoc[];
}> {
  return apiRequest('/admin/payments');
}

export async function createAdminRefundApi(
  orderId: string,
  payload: { amountPaise: number; reason: string; idempotencyKey?: string }
) {
  return apiRequest(`/admin/orders/${encodeURIComponent(orderId)}/refunds`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function upsertCouponApi(payload: {
  code: string;
  discountType: 'fixed' | 'percentage';
  discountValue: number;
  minOrderPaise?: number;
  maxDiscPaise?: number;
  usageLimit?: number;
  expiresAt?: string;
  isActive?: boolean;
  description?: string;
}) {
  return apiRequest('/admin/coupons', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function upsertDeliveryPartnerApi(payload: {
  id?: string;
  fullName: string;
  contactPhone: string;
  warehouseId: string;
  availabilityStatus: 'available' | 'busy' | 'offline';
  isActive?: boolean;
}) {
  return apiRequest('/delivery/partners', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createNotificationCampaignApi(payload: {
  channelType: 'transactional' | 'promotional';
  category: string;
  title: string;
  bodyTemplate: string;
}) {
  return apiRequest('/admin/notifications/campaigns', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

function buildQuery(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export interface ReconciliationSummaryDoc {
  grossOrderValuePaise: number;
  capturedPaymentsPaise: number;
  codPendingCollectionPaise: number;
  refundedPaise: number;
  netSettledRevenuePaise: number;
  discrepancies: Array<{
    orderId: string;
    orderNumber: string;
    flag: string;
    detail: string;
  }>;
  grossEqualsSettled: boolean;
}

export async function fetchReconciliationSummaryApi(): Promise<ReconciliationSummaryDoc> {
  return apiRequest<ReconciliationSummaryDoc>('/admin/reconciliation/summary');
}

export interface SalesAnalyticsReportDoc {
  completedOrderCount: number;
  averageOrderValuePaise: number;
  grossOrderValuePaise: number;
  discountsPaise: number;
  returnsAndRefundsPaise: number;
  netSalesPaise: number;
  taxesCollectedPaise: number;
  deliveryChargesPaise: number;
  giftPackagingPaise: number;
  cafeSalesPaise: number;
  printStoreSalesPaise: number;
  membershipRevenuePaise: number;
  paymentFeesPaise: number;
  capturedPaise: number;
  settledPaise: number;
  outstandingCodPaise: number;
  soldCogsPaise: number;
  categorySales: Array<{ categoryId: string; revenuePaise: number }>;
  productSales: Array<{ productId: string; productName: string; qty: number; netRevenuePaise: number }>;
  warehouseSales: Array<{ warehouseId: string; netSalesPaise: number }>;
  citySales: Array<{ city: string; netSalesPaise: number }>;
  paymentDistribution: Array<{ method: string; count: number; totalPaise: number }>;
}

export async function fetchSalesAnalyticsApi(params: {
  timeframe?: string;
  fromDate?: string;
  toDate?: string;
  warehouseId?: string;
  orderStatus?: string;
  paymentStatus?: string;
}): Promise<SalesAnalyticsReportDoc> {
  return apiRequest<SalesAnalyticsReportDoc>(`/admin/analytics/sales${buildQuery(params)}`);
}

export interface PnlAnalyticsReportDoc {
  timeframe: string;
  periodStart: string;
  periodEnd: string;
  netSalesPaise: number;
  cogsPaise: number;
  grossProfitPaise: number;
  operatingExpensesPaise: number;
  operatingProfitPaise: number;
  operatingProfitMarginPercent: number;
  netProfitPaise: number;
  expensesByCategory: Array<{ categoryCode: string; totalPaise: number }>;
  accountingNotice: string;
}

export async function fetchPnlAnalyticsApi(params: {
  timeframe?: string;
  fromDate?: string;
  toDate?: string;
  warehouseId?: string;
}): Promise<PnlAnalyticsReportDoc> {
  return apiRequest<PnlAnalyticsReportDoc>(`/admin/analytics/pnl${buildQuery(params)}`);
}

export interface CustomerAnalyticsReportDoc {
  totalRegisteredCustomers: number;
  newCustomersCount: number;
  activePurchasingCustomers: number;
  returningCustomers: number;
  repeatPurchaseRatePercent: number;
  averageOrderValuePaise: number;
  customerSatisfactionRating: number | null;
  aggregateCategoryPreferences: Array<{ categoryId: string; unitsSold: number }>;
  privacyNotice: string;
}

export async function fetchCustomerAnalyticsApi(params: {
  timeframe?: string;
  fromDate?: string;
  toDate?: string;
}): Promise<CustomerAnalyticsReportDoc> {
  return apiRequest<CustomerAnalyticsReportDoc>(`/admin/analytics/customers${buildQuery(params)}`);
}

export interface ProductAnalyticsReportDoc {
  bestSellers: Array<{
    productId: string;
    name: string;
    soldQty: number;
    cancelledQty: number;
    revenuePaise: number;
    currentStock: number;
    cancellationRatePercent: number;
    turnoverRatio: number | null;
  }>;
  slowMovers: Array<{
    productId: string;
    name: string;
    soldQty: number;
    cancelledQty: number;
    revenuePaise: number;
    currentStock: number;
    cancellationRatePercent: number;
    turnoverRatio: number | null;
  }>;
  totalTrackedProducts: number;
  lowStockAlerts: Array<{
    warehouseId: string;
    warehouseCode: string;
    variantId: string;
    productName: string;
    stockAvailable: number;
    lowStockThreshold: number;
  }>;
  expiringSoonBatches: Array<{
    batchNumber: string;
    warehouseCode: string;
    productName: string;
    qtyAvailable: number;
    expiryDate: string | null;
  }>;
}

export async function fetchProductAnalyticsApi(params: {
  timeframe?: string;
  fromDate?: string;
  toDate?: string;
  warehouseId?: string;
}): Promise<ProductAnalyticsReportDoc> {
  return apiRequest<ProductAnalyticsReportDoc>(`/admin/analytics/products${buildQuery(params)}`);
}

export interface DeliveryAnalyticsReportDoc {
  assignedDeliveries: number;
  completedDeliveries: number;
  failedDeliveries: number;
  cancelledDeliveries: number;
  averageDeliveryDurationMins: number | null;
  onTimeRatePercent: number | null;
}

export async function fetchDeliveryAnalyticsApi(params: {
  timeframe?: string;
  fromDate?: string;
  toDate?: string;
  warehouseId?: string;
}): Promise<DeliveryAnalyticsReportDoc> {
  return apiRequest<DeliveryAnalyticsReportDoc>(`/admin/analytics/delivery${buildQuery(params)}`);
}

export async function logAnalyticsExportApi(
  reportType: string,
  filters: Record<string, unknown> = {}
) {
  return apiRequest('/admin/analytics/export-audit', {
    method: 'POST',
    body: JSON.stringify({ reportType, filters }),
  });
}

export interface PromotionDoc {
  id: string;
  couponCode: string | null;
  name: string;
  discountType: string;
  discountValue: number;
  minOrderPaise: number;
  maxDiscountPaise: number;
  usageLimit: number;
  perCustomerLimit: number;
  usedCount: number;
  allowStacking: boolean;
  startsAt: string;
  endsAt: string;
  status: string;
}

export async function fetchPromotionsApi(): Promise<PromotionDoc[]> {
  return apiRequest<PromotionDoc[]>('/admin/promotions');
}

export async function createPromotionApi(payload: {
  couponCode?: string;
  name: string;
  discountType: string;
  discountValue: number;
  minOrderPaise?: number;
  maxDiscountPaise?: number;
  usageLimit?: number;
  perCustomerLimit?: number;
  allowStacking?: boolean;
  startsAt: string;
  endsAt: string;
}): Promise<PromotionDoc> {
  return apiRequest<PromotionDoc>('/admin/promotions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface SubscriptionDoc {
  id: string;
  userId: string;
  variantId: string;
  productName: string;
  quantity: number;
  frequency: string;
  status: string;
  nextRunDate: string;
  createdAt: string;
}

export async function fetchSubscriptionsApi(status?: string): Promise<{
  paidPlusEnabled: boolean;
  items: SubscriptionDoc[];
}> {
  return apiRequest(`/admin/subscriptions${buildQuery({ status })}`);
}

export async function governSubscriptionApi(
  id: string,
  payload: { action: 'pause' | 'resume' | 'cancel' | 'skip'; note?: string }
): Promise<SubscriptionDoc> {
  return apiRequest<SubscriptionDoc>(`/admin/subscriptions/${encodeURIComponent(id)}/govern`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export interface ProductRequestsDemandDoc {
  rawRequests: Array<{
    id: string;
    userId: string;
    summary: string;
    status: string;
    createdAt: string;
  }>;
  demandGroups: Array<{
    normalizedProduct: string;
    demandCount: number;
    requestIds: string[];
    openCount: number;
    autoAddedToCatalogue: boolean;
  }>;
}

export async function fetchProductRequestsApi(): Promise<ProductRequestsDemandDoc> {
  return apiRequest<ProductRequestsDemandDoc>('/admin/product-requests');
}

export interface MonitoringEventsDoc {
  severities: string[];
  uptimeClaimed: null;
  honestMonitoringNotice: string;
  events: Array<{
    id: string;
    severity: string;
    category: string;
    message: string;
    createdAt: string;
  }>;
}

export async function fetchMonitoringEventsApi(severity?: string): Promise<MonitoringEventsDoc> {
  return apiRequest<MonitoringEventsDoc>(`/admin/monitoring/events${buildQuery({ severity })}`);
}

export interface BackupPolicyDoc {
  policy: {
    rpoTargetHours: number;
    rtoTargetHours: number;
    retentionDays: number;
    encryptionStandard: string;
    restoreTestingCadence: string;
    liveCloudBackupsConfigured: boolean;
    honestStatusNotice: string;
  };
  records: Array<{
    id: string;
    scope: string;
    status: string;
    encrypted: boolean;
    retentionDays: number;
    startedAt: string;
    completedAt?: string | null;
  }>;
}

export async function fetchBackupPolicyApi(): Promise<BackupPolicyDoc> {
  return apiRequest<BackupPolicyDoc>('/admin/backups/policy');
}
