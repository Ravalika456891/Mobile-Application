/**
 * QuickMart NestJS Backend REST API Client (Phase 8B)
 *
 * - Optional until `EXPO_PUBLIC_API_BASE_URL` is configured (preserves existing local/Firebase flows).
 * - Handles Bearer JWT headers, single-flight token refresh rotation, and Idempotency-Key forwarding.
 */

import {
  clearAuthTokensSecure,
  getAuthTokensSecure,
  saveAuthTokensSecure,
} from './localStorageService';

async function getFirebaseIdTokenSafe(forceRefresh = false): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const authMod = require('./authService');
    if (typeof authMod?.getCurrentFirebaseIdToken === 'function') {
      return await authMod.getCurrentFirebaseIdToken(forceRefresh);
    }
    return null;
  } catch {
    return null;
  }
}

export const normalizeApiBaseUrl = (raw?: string | null): string | null => {
  if (!raw || !String(raw).trim()) return null;
  const cleaned = String(raw)
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/i, '');
  return cleaned || null;
};

export const buildApiUrl = (base: string, path: string): string => {
  const root = normalizeApiBaseUrl(base) || String(base).replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${root}/api/v1${normalizedPath}`;
};

export const getApiBaseUrl = (): string | null => {
  const raw =
    typeof process !== 'undefined' && process.env
      ? process.env.EXPO_PUBLIC_API_BASE_URL
      : undefined;
  return normalizeApiBaseUrl(raw);
};

export const isBackendConfigured = (): boolean => Boolean(getApiBaseUrl());

let refreshInFlight: Promise<string | null> | null = null;
let firebaseExchangeInFlight: Promise<{ ok: boolean; status: number; error?: string }> | null = null;

async function rotateAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const base = getApiBaseUrl();
    const { refreshToken } = await getAuthTokensSecure();
    if (!base || !refreshToken) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;
    try {
      const res = await fetch(buildApiUrl(base, '/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        signal: controller?.signal,
      });
      if (!res.ok) {
        await clearAuthTokensSecure();
        return null;
      }
      const data = await res.json();
      if (data?.accessToken && data?.refreshToken) {
        await saveAuthTokensSecure(data.accessToken, data.refreshToken);
        return data.accessToken as string;
      }
      return null;
    } catch {
      return null;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function executeApiFetch(
  base: string,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    auth?: boolean;
    idempotencyKey?: string;
  },
  token?: string | null,
  signal?: AbortSignal
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.auth !== false && token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  return fetch(buildApiUrl(base, path), {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal,
  });
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    auth?: boolean;
    idempotencyKey?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {}
): Promise<{ ok: boolean; status: number; data?: T; error?: string; aborted?: boolean }> {
  const base = getApiBaseUrl();
  if (!base) {
    return { ok: false, status: 0, error: 'Backend API base URL not configured.' };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const externalSignal = options.signal;
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      return { ok: false, status: 0, error: 'Request aborted.', aborted: true };
    }
    externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  let timedOut = false;
  const timer =
    controller && options.timeoutMs !== 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, options.timeoutMs || 12000)
      : null;

  try {
    const { accessToken } = options.auth === false ? { accessToken: null } : await getAuthTokensSecure();
    let res = await executeApiFetch(base, path, options, accessToken, controller?.signal);

    if (!res || typeof res.status !== 'number') {
      return { ok: false, status: 0, error: 'Invalid server response.' };
    }

    if (res.status === 401 && options.auth !== false) {
      let nextToken = await rotateAccessToken();
      if (!nextToken) {
        const synced = await ensureBackendSessionFromFirebase(undefined, true);
        if (synced.ok) {
          const freshTokens = await getAuthTokensSecure();
          nextToken = freshTokens.accessToken;
        }
      }
      if (nextToken) {
        res = await executeApiFetch(base, path, options, nextToken, controller?.signal);
        if (!res || typeof res.status !== 'number') {
          return { ok: false, status: 0, error: 'Invalid server response.' };
        }
      }
    }

    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      const detailText = Array.isArray(parsed?.detail)
        ? parsed.detail.join(', ')
        : parsed?.detail || parsed?.message;
      return {
        ok: false,
        status: res.status,
        error: detailText || `HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data: parsed as T };
  } catch (err: any) {
    if (timedOut) {
      return { ok: false, status: 0, error: 'Request timed out. Please try again.' };
    }
    if (err?.name === 'AbortError' || externalSignal?.aborted) {
      return { ok: false, status: 0, error: 'Request aborted.', aborted: true };
    }
    return { ok: false, status: 0, error: err?.message || 'Network request failed.' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Bridges an active Firebase customer session (`quickmart-9d228`) to the QuickMart backend
 * by verifying the signed Firebase ID token server-side (`POST /auth/firebase/exchange`).
 * Never clears active sessions when the backend is simply unreachable (`status === 0`).
 */
export async function ensureBackendSessionFromFirebase(
  profile?: { fullName?: string; phoneNumber?: string },
  forceRefresh = false
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!isBackendConfigured()) {
    return { ok: false, status: 0, error: 'Backend server is not configured.' };
  }

  if (!forceRefresh) {
    const existing = await getAuthTokensSecure();
    if (existing.accessToken || existing.refreshToken) {
      return { ok: true, status: 200 };
    }
  }

  if (firebaseExchangeInFlight) {
    return firebaseExchangeInFlight;
  }

  firebaseExchangeInFlight = (async () => {
    try {
      let idToken = await getFirebaseIdTokenSafe(forceRefresh);
      if (!idToken) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        idToken = await getFirebaseIdTokenSafe(forceRefresh);
      }
      if (!idToken) {
        return { ok: false, status: 401, error: 'No active Firebase authentication session.' };
      }

      let exchangeRes = await QuickMartBackendApi.exchangeFirebaseToken({
        idToken,
        fullName: profile?.fullName,
        phoneNumber: profile?.phoneNumber,
      });

      if (!exchangeRes.ok && exchangeRes.status === 401 && !forceRefresh) {
        const refreshedIdToken = await getFirebaseIdTokenSafe(true);
        if (refreshedIdToken) {
          exchangeRes = await QuickMartBackendApi.exchangeFirebaseToken({
            idToken: refreshedIdToken,
            fullName: profile?.fullName,
            phoneNumber: profile?.phoneNumber,
          });
        }
      }

      const data = exchangeRes.data as any;
      if (exchangeRes.ok && data?.accessToken) {
        await saveAuthTokensSecure(data.accessToken, data.refreshToken || '');
        return { ok: true, status: exchangeRes.status };
      }

      return {
        ok: false,
        status: exchangeRes.status,
        error: exchangeRes.error || 'Unable to verify customer session with backend.',
      };
    } catch (err: any) {
      return {
        ok: false,
        status: 0,
        error: err?.message || 'Unable to connect to backend server.',
      };
    } finally {
      firebaseExchangeInFlight = null;
    }
  })();

  return firebaseExchangeInFlight;
}

export interface ProductQueryParams {
  categoryId?: string;
  category?: string;
  department?: string;
  subcategory?: string;
  q?: string;
  collectionSlug?: string;
  minPricePaise?: number;
  maxPricePaise?: number;
  inStockOnly?: boolean;
  sort?: 'name' | 'price_asc' | 'price_desc' | 'newest';
  limit?: number;
  offset?: number;
}

const buildProductsQueryString = (params?: string | ProductQueryParams): string => {
  if (!params) return '';
  if (typeof params === 'string') return params;
  const search = new URLSearchParams();
  if (params.categoryId) search.set('categoryId', params.categoryId);
  if (params.category) search.set('category', params.category);
  if (params.department) search.set('department', params.department);
  if (params.subcategory) search.set('subcategory', params.subcategory);
  if (params.q) search.set('q', params.q);
  if (params.collectionSlug) search.set('collectionSlug', params.collectionSlug);
  if (params.minPricePaise !== undefined) search.set('minPricePaise', String(params.minPricePaise));
  if (params.maxPricePaise !== undefined) search.set('maxPricePaise', String(params.maxPricePaise));
  if (params.inStockOnly) search.set('inStockOnly', 'true');
  if (params.sort) search.set('sort', params.sort);
  if (params.limit !== undefined) search.set('limit', String(params.limit));
  if (params.offset !== undefined) search.set('offset', String(params.offset));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
};

export const QuickMartBackendApi = {
  health: () => apiRequest<{ status: string }>('/health', { auth: false }),
  register: (payload: { fullName: string; email: string; phoneE164: string; password: string }) =>
    apiRequest('/auth/register', { method: 'POST', body: payload, auth: false }),
  login: (payload: { email: string; password: string }) =>
    apiRequest('/auth/customer/login', { method: 'POST', body: payload, auth: false }),
  exchangeFirebaseToken: (payload: { idToken: string; fullName?: string; phoneNumber?: string }) =>
    apiRequest('/auth/firebase/exchange', { method: 'POST', body: payload, auth: false }),
  getMe: () => apiRequest<any>('/auth/me'),
  listAddresses: () => apiRequest<any[]>('/customers/me/addresses'),
  createAddress: (payload: {
    labelType: 'home' | 'office' | 'other';
    contactName: string;
    phoneNumber: string;
    houseLine: string;
    streetLine: string;
    landmark?: string;
    city: string;
    state: string;
    postalCode: string;
    latitude?: number;
    longitude?: number;
    isDefault?: boolean;
  }) => apiRequest<any>('/customers/me/addresses', { method: 'POST', body: payload }),
  logout: (refreshToken?: string) =>
    apiRequest<{ loggedOut: boolean }>('/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {},
    }),
  forgotPassword: (email: string) =>
    apiRequest<{ requested: boolean; message: string; devResetToken?: string }>(
      '/auth/forgot-password',
      { method: 'POST', body: { email }, auth: false }
    ),
  resetPassword: (payload: { token: string; newPassword: string }) =>
    apiRequest<{ reset: boolean; message: string }>('/auth/reset-password', {
      method: 'POST',
      body: payload,
      auth: false,
    }),
  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ changed: boolean; message: string }>('/auth/change-password', {
      method: 'POST',
      body: payload,
    }),
  sendEmailOtp: () =>
    apiRequest<{
      sent: boolean;
      alreadyVerified?: boolean;
      expiresInSeconds?: number;
      message: string;
      devOtp?: string;
    }>('/auth/send-email-otp', { method: 'POST' }),
  verifyEmailOtp: (otp: string) =>
    apiRequest<{ verified: boolean; message: string }>('/auth/verify-email-otp', {
      method: 'POST',
      body: { otp },
    }),
  getProfile: () => apiRequest('/customers/me'),
  updateProfile: (payload: { fullName: string }) =>
    apiRequest('/customers/me', { method: 'PATCH', body: payload }),
  deleteAccount: (payload: { password: string; reason?: string }) =>
    apiRequest<{ deleted: boolean; anonymized: boolean; userId: string }>('/customers/me', {
      method: 'DELETE',
      body: payload,
    }),
  getCategories: (signal?: AbortSignal) =>
    apiRequest<any[]>('/categories', { auth: false, signal }),
  getProducts: (
    params: string | ProductQueryParams = '',
    signal?: AbortSignal,
    timeoutMs?: number
  ) =>
    apiRequest<any[]>(`/products${buildProductsQueryString(params)}`, {
      auth: false,
      signal,
      timeoutMs,
    }),
  /**
   * Fetches the complete active storefront catalogue across backend pages
   * (backend caps limit at 100 per request; loops offset=0,100,200,... until page.length < 100).
   * Deduplicates by product ID, excludes inactive diagnostic records, and retries transient GET failures once.
   */
  getAllProductsPaginated: async (options?: {
    pageSize?: number;
    maxPages?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<{
    ok: boolean;
    status: number;
    data: any[];
    pagesFetched: number;
    error?: string;
    aborted?: boolean;
  }> => {
    const pageSize = Math.min(100, Math.max(1, Number(options?.pageSize || 100)));
    const maxPages = Math.max(1, Number(options?.maxPages || 20));
    const timeoutMs = Number(options?.timeoutMs || 15000);
    const signal = options?.signal;

    const dedupMap = new Map<string, any>();
    let offset = 0;
    let pagesFetched = 0;
    let lastStatus = 200;

    for (let page = 0; page < maxPages; page++) {
      if (signal?.aborted) {
        return { ok: false, status: 0, data: [], pagesFetched, error: 'Request aborted.', aborted: true };
      }

      let res = await apiRequest<any[]>(
        `/products${buildProductsQueryString({ limit: pageSize, offset })}`,
        { auth: false, signal, timeoutMs }
      );

      // Safe single retry on transient network/5xx error for idempotent GET
      if (!res.ok && !res.aborted && (res.status === 0 || res.status >= 500)) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        if (signal?.aborted) {
          return { ok: false, status: 0, data: [], pagesFetched, error: 'Request aborted.', aborted: true };
        }
        res = await apiRequest<any[]>(
          `/products${buildProductsQueryString({ limit: pageSize, offset })}`,
          { auth: false, signal, timeoutMs }
        );
      }

      lastStatus = res.status;
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          data: Array.from(dedupMap.values()),
          pagesFetched,
          error: res.error || `Catalog request failed (HTTP ${res.status}).`,
          aborted: res.aborted,
        };
      }

      pagesFetched++;
      const rows = Array.isArray(res.data) ? res.data : [];
      for (const row of rows) {
        if (!row || row.id === undefined || row.id === null) continue;
        const id = String(row.id);
        // Never expose inactive or diagnostic baseline product '101' in customer storefront listings
        if (row.isActive === false || id === '101') continue;
        if (!dedupMap.has(id)) {
          dedupMap.set(id, row);
        }
      }

      if (rows.length < pageSize) {
        break;
      }
      offset += pageSize;
    }

    return {
      ok: true,
      status: lastStatus,
      data: Array.from(dedupMap.values()),
      pagesFetched,
    };
  },
  searchCatalog: (
    q: string,
    options?: {
      barcode?: string;
      categoryId?: string;
      department?: string;
      limit?: number;
      offset?: number;
      signal?: AbortSignal;
      timeoutMs?: number;
    }
  ) => {
    const search = new URLSearchParams();
    if (q) search.set('q', q);
    if (options?.barcode) search.set('barcode', options.barcode);
    if (options?.categoryId && options.categoryId !== 'all') {
      search.set('categoryId', options.categoryId);
    }
    if (options?.department && options.department !== 'all') {
      search.set('department', options.department);
    }
    if (options?.limit !== undefined) search.set('limit', String(options.limit));
    if (options?.offset !== undefined) search.set('offset', String(options.offset));
    return apiRequest<any>(`/search?${search.toString()}`, {
      auth: false,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
  },
  getCart: () => apiRequest('/cart'),
  upsertCartItem: (variantId: string, quantity: number) =>
    apiRequest('/cart/items', { method: 'PUT', body: { variantId, quantity } }),
  clearCart: () => apiRequest('/cart', { method: 'DELETE' }),
  listCoupons: (signal?: AbortSignal) =>
    apiRequest<any[]>('/coupons', { auth: false, signal }),
  validateCoupon: (code: string, subtotalPaise: number) =>
    apiRequest<{
      valid: boolean;
      discountPaise: number;
      couponCode?: string;
      usageLimit?: number;
      reason?: string;
    }>('/checkout/validate-coupon', {
      method: 'POST',
      body: { code, subtotalPaise },
    }),
  previewCheckout: (payload: any) =>
    apiRequest('/checkout/preview', { method: 'POST', body: payload }),
  createOrder: (payload: any, idempotencyKey: string) =>
    apiRequest('/orders', { method: 'POST', body: payload, idempotencyKey }),
  listOrders: () => apiRequest('/orders'),
  createRazorpayOrder: (orderId: string) =>
    apiRequest<{
      gatewayOrderId: string;
      orderId: string;
      orderNumber: string;
      amountPaise: number;
      currency: string;
      keyId: string;
      isTestMode: boolean;
      deduplicated?: boolean;
    }>('/payments/razorpay/order', {
      method: 'POST',
      body: { orderId },
    }),
  verifyRazorpayPayment: (payload: {
    orderId: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
    expectedAmountPaise?: number;
    paymentMethod?: string;
  }) =>
    apiRequest<{
      verified: boolean;
      deduplicated?: boolean;
      authorizedOnly?: boolean;
      payment?: {
        id: string;
        gatewayOrderId: string;
        gatewayPaymentId?: string | null;
        amountPaise: number;
        currency: string;
        status: string;
        verifiedAt?: string | null;
      };
      orderStatus?: string;
    }>('/payments/razorpay/verify', {
      method: 'POST',
      body: payload,
    }),
  getOrderPaymentStatus: (orderId: string) =>
    apiRequest<{
      orderId: string;
      orderNumber: string;
      orderStatus: string;
      paymentMethod: string;
      paymentStatus: string;
      refundStatus?: string | null;
      totalPaise: number;
      currency: string;
      verified: boolean;
      latestPayment: {
        id: string;
        gatewayOrderId: string;
        gatewayPaymentId?: string | null;
        status: string;
        amountPaise: number;
        currency: string;
        signatureVerified: boolean;
        verifiedAt?: string | null;
        createdAt: string;
      } | null;
      refunds: {
        id: string;
        gatewayRefundId?: string | null;
        amountPaise: number;
        reason: string;
        status: string;
        createdAt: string;
      }[];
    }>(`/orders/${encodeURIComponent(orderId)}/payment-status`),
  listKitchen: () => apiRequest('/kitchen'),
  addKitchenItem: (payload: any) => apiRequest('/kitchen', { method: 'POST', body: payload }),
  listShoppingLists: () => apiRequest('/lists'),
  createShoppingList: (payload: any) => apiRequest('/lists', { method: 'POST', body: payload }),
  getRewardsSummary: () => apiRequest('/rewards/summary'),
  getSpendingSavings: (tf: 'daily' | 'weekly' | 'monthly' = 'monthly') =>
    apiRequest(`/spending-savings?timeframe=${tf}`),
  getNotifications: () =>
    apiRequest<{
      unreadCount: number;
      preferences: { orderUpdates: boolean; paymentUpdates: boolean; promotionalOffers: boolean };
      items: Array<{
        notificationId: string;
        userId: string;
        category: 'order' | 'payment' | 'promotional';
        eventType: string;
        title: string;
        body: string;
        deliveryStatus?: string;
        isRead: boolean;
        createdAt: string;
      }>;
    }>('/notifications'),
  markNotificationRead: (id: string) =>
    apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () =>
    apiRequest('/notifications/read-all', { method: 'POST' }),
  updateNotificationPreferences: (promotionalNotifications: boolean) =>
    apiRequest('/notifications/preferences', {
      method: 'PUT',
      body: { promotionalNotifications },
    }),
};
