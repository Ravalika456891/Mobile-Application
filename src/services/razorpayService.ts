/**
 * QuickMart Razorpay Standard Checkout Service (Test Mode Only)
 *
 * Security & Compliance Architecture:
 * - Initial integration uses Razorpay Test Mode ONLY (`rzp_test_*`); `rzp_live_*` keys are blocked
 *   on both server and client until explicit business & gateway approval.
 * - `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` stay strictly on the QuickMart backend.
 * - QuickMart NEVER collects, stores, or logs UPI PINs, card numbers, CVVs, or bank OTPs.
 * - Supported customer methods only: UPI (GPay / PhonePe / Paytm / BHIM via Razorpay UPI flows),
 *   Debit Card, Credit Card, Net Banking, and Cash on Delivery (COD).
 * - Never includes EMI, Buy Now Pay Later, or QuickMart Wallet in this phase.
 */

import { Platform } from 'react-native';
import { CustomerAddress, DeliveryType } from '../types';
import { formatPaise } from './billingService';
import {
  ensureBackendSessionFromFirebase,
  getApiBaseUrl,
  isBackendConfigured,
  QuickMartBackendApi,
} from './apiClient';
import {
  deleteLocalRecord,
  getAuthTokensSecure,
  loadLocalRecord,
  saveLocalRecord,
} from './localStorageService';

export type OnlinePaymentMethodChoice =
  | 'UPI'
  | 'DEBIT_CARD'
  | 'CREDIT_CARD'
  | 'NET_BANKING'
  | 'COD';

export type PaymentResultScreenType =
  | 'ORDER_CONFIRMATION'
  | 'PAYMENT_SUCCESSFUL'
  | 'PAYMENT_PROCESSING'
  | 'PAYMENT_CANCELLED'
  | 'PAYMENT_FAILED';

export interface PaymentResultState {
  screen: PaymentResultScreenType;
  orderId: string;
  paymentId: string;
  gatewayOrderId?: string;
  transactionReference: string;
  amountInPaise: number;
  currency: string;
  paymentStatus: string;
  orderStatus: string;
  completedAt?: string;
  paymentMethodLabel?: string;
  title: string;
  message: string;
  canSafeRetry: boolean;
  isTestMode: boolean;
  sessionExpired?: boolean;
}

export interface PaymentMethodChoiceConfig {
  id: OnlinePaymentMethodChoice;
  label: string;
  subtitle: string;
  badge: string;
  icon: string;
  enabled: boolean;
  usesRazorpayStandardCheckout: boolean;
  razorpayMethodPrefill?: 'upi' | 'card' | 'netbanking';
}

export const COD_MAX_ORDER_PAISE = 500000; // ₹5,000 COD safety ceiling

export const PHASE7_PAYMENT_METHODS: PaymentMethodChoiceConfig[] = [
  {
    id: 'UPI',
    label: 'UPI (GPay / PhonePe / Paytm / BHIM)',
    subtitle: 'Supported UPI app intent & QR flows via Razorpay Test Mode Checkout',
    badge: 'RAZORPAY TEST',
    icon: 'flash-outline',
    enabled: true,
    usesRazorpayStandardCheckout: true,
    razorpayMethodPrefill: 'upi',
  },
  {
    id: 'DEBIT_CARD',
    label: 'Debit Card',
    subtitle: 'Processed via Razorpay Hosted Checkout (QuickMart never reads card/CVV)',
    badge: 'RAZORPAY TEST',
    icon: 'card-outline',
    enabled: true,
    usesRazorpayStandardCheckout: true,
    razorpayMethodPrefill: 'card',
  },
  {
    id: 'CREDIT_CARD',
    label: 'Credit Card',
    subtitle: 'Processed via Razorpay Hosted Checkout (3DS handled by bank/gateway)',
    badge: 'RAZORPAY TEST',
    icon: 'card',
    enabled: true,
    usesRazorpayStandardCheckout: true,
    razorpayMethodPrefill: 'card',
  },
  {
    id: 'NET_BANKING',
    label: 'Net Banking',
    subtitle: 'Redirect to bank via Razorpay Test Mode (no bank credentials stored)',
    badge: 'RAZORPAY TEST',
    icon: 'business-outline',
    enabled: true,
    usesRazorpayStandardCheckout: true,
    razorpayMethodPrefill: 'netbanking',
  },
  {
    id: 'COD',
    label: 'Cash on Delivery (COD)',
    subtitle: 'Pay cash upon verified delivery (eligible up to ₹5,000, non-Rx items)',
    badge: 'UP TO ₹5,000',
    icon: 'cash-outline',
    enabled: true,
    usesRazorpayStandardCheckout: false,
  },
];

export interface CodEligibilityResult {
  eligible: boolean;
  reason?: string;
}

export const evaluateMobileCodEligibility = (params: {
  totalPayablePaise: number;
  isServiceable: boolean;
  containsRxItems: boolean;
  codMaxPaise?: number;
}): CodEligibilityResult => {
  const cap = params.codMaxPaise ?? COD_MAX_ORDER_PAISE;
  if (!params.isServiceable) {
    return { eligible: false, reason: 'COD is unavailable because the selected PIN code is not serviceable.' };
  }
  if (params.containsRxItems) {
    return { eligible: false, reason: 'Prescription (Rx) orders require prepaid online payment.' };
  }
  if (params.totalPayablePaise <= 0 || params.totalPayablePaise > cap) {
    return {
      eligible: false,
      reason: `Cash on Delivery is available up to ${formatPaise(cap)} only. Select UPI, Card, or Net Banking.`,
    };
  }
  return { eligible: true };
};

export const getSupportedPaymentMethods = (params?: {
  gatewayConfigured?: boolean;
  isServiceable?: boolean;
  totalPayablePaise?: number;
  containsRxItems?: boolean;
}): (PaymentMethodChoiceConfig & { available: boolean; unavailableReason?: string })[] => {
  const codCheck = evaluateMobileCodEligibility({
    totalPayablePaise: params?.totalPayablePaise ?? 0,
    isServiceable: params?.isServiceable ?? true,
    containsRxItems: params?.containsRxItems ?? false,
  });

  return PHASE7_PAYMENT_METHODS.map((pm) => {
    if (pm.id === 'COD') {
      return {
        ...pm,
        available: codCheck.eligible,
        unavailableReason: codCheck.eligible ? undefined : codCheck.reason,
      };
    }
    return {
      ...pm,
      available: pm.enabled,
    };
  });
};

export interface PendingPaymentRecoveryRecord {
  customerKey: string;
  orderId: string;
  orderNumber: string;
  gatewayOrderId: string;
  amountPaise: number;
  paymentMethod: OnlinePaymentMethodChoice;
  idempotencyKey: string;
  createdAt: string;
}

const pendingKeyForCustomer = (customerKey: string) =>
  `qm_pending_payment_${String(customerKey || 'guest').trim()}`;

export const savePendingPaymentAttempt = async (
  record: PendingPaymentRecoveryRecord
): Promise<void> => {
  await saveLocalRecord(pendingKeyForCustomer(record.customerKey), record).catch(() => {});
};

export const loadPendingPaymentAttempt = async (
  customerKey: string
): Promise<PendingPaymentRecoveryRecord | null> => {
  return loadLocalRecord<PendingPaymentRecoveryRecord>(pendingKeyForCustomer(customerKey)).catch(() => null);
};

export const clearPendingPaymentAttempt = async (customerKey: string): Promise<void> => {
  await deleteLocalRecord(pendingKeyForCustomer(customerKey)).catch(() => {});
};

export interface RazorpayCheckoutInput {
  customerKey?: string;
  existingServerOrderId?: string;
  addressSnapshot: CustomerAddress;
  couponCode?: string | null;
  deliveryInstructions: string;
  deliveryType?: DeliveryType;
  packagingPref?: 'standard' | 'minimal';
  deliverySlot?: string | null;
  isGift?: boolean;
  giftRecipientName?: string;
  giftMessage?: string;
  giftWrapEnabled?: boolean;
  paymentMethod: OnlinePaymentMethodChoice;
  idempotencyKey: string;
  cartItems: { productId: string; variantId?: string; quantity: number }[];
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  onStateTransition: (state: PaymentResultState) => void;
  onSessionExpired?: () => void;
  onPaymentVerified?: (verified: {
    orderId: string;
    orderNumber: string;
    gatewayOrderId: string;
    razorpayPaymentId: string;
    amountPaise: number;
    paymentStatus: string;
    orderStatus: string;
    completedAt: string;
  }) => void;
}

const loadRazorpayNativeSdk = (): { open: (options: Record<string, any>) => Promise<any> } | null => {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('react-native-razorpay');
    const sdk = mod?.default || mod;
    if (sdk && typeof sdk.open === 'function') {
      return sdk;
    }
    return null;
  } catch {
    return null;
  }
};

export const loadRazorpayWebCheckoutScript = async (): Promise<boolean> => {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (typeof (window as any).Razorpay === 'function') {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    const timeoutId = setTimeout(() => resolve(false), 10000);

    if (existing) {
      existing.addEventListener(
        'load',
        () => {
          clearTimeout(timeoutId);
          resolve(typeof (window as any).Razorpay === 'function');
        },
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => {
          clearTimeout(timeoutId);
          resolve(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      clearTimeout(timeoutId);
      resolve(typeof (window as any).Razorpay === 'function');
    };
    script.onerror = () => {
      clearTimeout(timeoutId);
      resolve(false);
    };
    document.head.appendChild(script);
  });
};

export const openRazorpayWebCheckout = async (options: Record<string, any>): Promise<any> => {
  if (String(options?.key || '').startsWith('rzp_live_')) {
    throw { code: -2, description: 'Live Razorpay keys are blocked in Test Mode.' };
  }
  const loaded = await loadRazorpayWebCheckoutScript();
  if (!loaded || typeof window === 'undefined' || typeof (window as any).Razorpay !== 'function') {
    throw {
      code: -3,
      description: 'Unable to load Razorpay Web Checkout script (check network or popup settings).',
    };
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const rzp = new (window as any).Razorpay({
      ...options,
      handler: (response: any) => {
        if (settled) return;
        settled = true;
        resolve(response);
      },
      modal: {
        ...(options.modal || {}),
        ondismiss: () => {
          if (settled) return;
          settled = true;
          reject({ code: 0, description: 'Payment cancelled by user' });
        },
      },
    });
    if (typeof rzp.on === 'function') {
      rzp.on('payment.failed', (failure: any) => {
        if (settled) return;
        settled = true;
        reject({
          code: -1,
          description:
            failure?.error?.description ||
            failure?.error?.reason ||
            'Razorpay web checkout payment failed.',
        });
      });
    }
    rzp.open();
  });
};

const METHOD_DISPLAY_LABELS: Record<OnlinePaymentMethodChoice, string> = {
  UPI: 'UPI (GPay / PhonePe / Paytm / BHIM)',
  DEBIT_CARD: 'Debit Card',
  CREDIT_CARD: 'Credit Card',
  NET_BANKING: 'Net Banking',
  COD: 'Cash on Delivery (COD)',
};

const isTransientBackendFailure = (status: number): boolean => status === 0 || status >= 500;

/**
 * Full Razorpay Test Mode Checkout Orchestration:
 * 1. Confirms backend connectivity and valid authenticated customer session (no guest payments).
 * 2. Creates or reuses authoritative backend Order (`POST /api/v1/orders` with `Idempotency-Key`).
 * 3. Calls `POST /api/v1/payments/razorpay/order` to mint Razorpay Test Mode `order_id` (`rzp_test_*` only).
 * 4. Persists local pending payment recovery record before invoking `react-native-razorpay` SDK.
 * 5. Opens Razorpay Standard Checkout (native build required; fails safely in Expo Go/unsupported targets).
 * 6. On gateway response, sends `{ razorpayOrderId, razorpayPaymentId, razorpaySignature }` to
 *    `POST /api/v1/payments/razorpay/verify` for server HMAC SHA-256 verification before Order Confirmation.
 */
export const startRazorpayStandardCheckoutFlow = async (
  input: RazorpayCheckoutInput
): Promise<PaymentResultState> => {
  const customerKey = String(input.customerKey || input.addressSnapshot.userId || 'customer');
  const methodLabel = METHOD_DISPLAY_LABELS[input.paymentMethod] || input.paymentMethod;

  if (!isBackendConfigured() || !getApiBaseUrl()) {
    const blocked: PaymentResultState = {
      screen: 'PAYMENT_FAILED',
      orderId: input.existingServerOrderId || 'PENDING_BACKEND',
      paymentId: 'NONE',
      transactionReference: 'Backend Not Connected',
      amountInPaise: 0,
      currency: 'INR',
      paymentStatus: 'Gateway Setup Pending Backend',
      orderStatus: 'Not Created',
      paymentMethodLabel: methodLabel,
      title: 'Online Payments Require Backend Server',
      message:
        'Connect QuickMart to your running backend API server (`EXPO_PUBLIC_API_BASE_URL`) to verify online Razorpay payments in Test Mode.',
      canSafeRetry: true,
      isTestMode: true,
    };
    input.onStateTransition(blocked);
    return blocked;
  }

  let tokens = await getAuthTokensSecure();
  if (!tokens.accessToken && !tokens.refreshToken) {
    const syncRes = await ensureBackendSessionFromFirebase({
      fullName: input.customerName,
      phoneNumber: input.customerPhone,
    });
    if (!syncRes.ok) {
      if (isTransientBackendFailure(syncRes.status)) {
        const offlineState: PaymentResultState = {
          screen: 'PAYMENT_FAILED',
          orderId: input.existingServerOrderId || 'BACKEND_OFFLINE',
          paymentId: 'NONE',
          transactionReference: 'Backend Temporarily Unavailable',
          amountInPaise: 0,
          currency: 'INR',
          paymentStatus: 'Connection Unavailable',
          orderStatus: 'Not Created',
          paymentMethodLabel: methodLabel,
          title: 'Backend Temporarily Unavailable',
          message:
            syncRes.error ||
            'Unable to reach the QuickMart checkout server right now. Your cart and session are preserved — please tap retry.',
          canSafeRetry: true,
          isTestMode: true,
          sessionExpired: false,
        };
        input.onStateTransition(offlineState);
        return offlineState;
      }

      if (syncRes.status === 401) {
        const expired: PaymentResultState = {
          screen: 'PAYMENT_FAILED',
          orderId: input.existingServerOrderId || 'AUTH_REQUIRED',
          paymentId: 'NONE',
          transactionReference: 'Authentication Required',
          amountInPaise: 0,
          currency: 'INR',
          paymentStatus: 'Session Expired',
          orderStatus: 'Pending Login',
          paymentMethodLabel: methodLabel,
          title: 'Login to Continue',
          message: 'Your session expired before payment began. Log in again to continue with your saved cart.',
          canSafeRetry: false,
          isTestMode: true,
          sessionExpired: true,
        };
        input.onSessionExpired?.();
        input.onStateTransition(expired);
        return expired;
      }

      const verifyErrState: PaymentResultState = {
        screen: 'PAYMENT_FAILED',
        orderId: input.existingServerOrderId || 'SESSION_CHECK_FAILED',
        paymentId: 'NONE',
        transactionReference: 'Session Verification Error',
        amountInPaise: 0,
        currency: 'INR',
        paymentStatus: 'Failed',
        orderStatus: 'Not Created',
        paymentMethodLabel: methodLabel,
        title: 'Unable to Verify Checkout Session',
        message:
          syncRes.error ||
          'We could not verify your checkout session right now. Your cart and session remain intact — please retry.',
        canSafeRetry: true,
        isTestMode: true,
        sessionExpired: false,
      };
      input.onStateTransition(verifyErrState);
      return verifyErrState;
    }
    tokens = await getAuthTokensSecure();
  }

  // Step 1: Ensure backend Order exists (idempotent via Idempotency-Key)
  let serverOrderId = input.existingServerOrderId || '';
  let serverOrderNumber = '';
  let serverTotalPaise = 0;

  if (!serverOrderId) {
    // Sync client/Firestore address into authoritative backend PostgreSQL Address UUID if needed
    let resolvedAddressId = String(input.addressSnapshot.addressId || '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      resolvedAddressId
    );
    if (!isUuid) {
      const addrListRes = await QuickMartBackendApi.listAddresses();
      if (!addrListRes.ok) {
        if (isTransientBackendFailure(addrListRes.status)) {
          const connErr: PaymentResultState = {
            screen: 'PAYMENT_FAILED',
            orderId: 'BACKEND_OFFLINE',
            paymentId: 'NONE',
            transactionReference: 'Backend Temporarily Unavailable',
            amountInPaise: 0,
            currency: 'INR',
            paymentStatus: 'Connection Unavailable',
            orderStatus: 'Not Created',
            paymentMethodLabel: methodLabel,
            title: 'Backend Temporarily Unavailable',
            message: 'Unable to verify your delivery address right now. Please check your connection and retry.',
            canSafeRetry: true,
            isTestMode: true,
            sessionExpired: false,
          };
          input.onStateTransition(connErr);
          return connErr;
        }
        if (addrListRes.status === 401) {
          const expAddr: PaymentResultState = {
            screen: 'PAYMENT_FAILED',
            orderId: 'AUTH_REQUIRED',
            paymentId: 'NONE',
            transactionReference: 'Session Expired',
            amountInPaise: 0,
            currency: 'INR',
            paymentStatus: 'Session Expired',
            orderStatus: 'Pending Login',
            paymentMethodLabel: methodLabel,
            title: 'Login to Continue',
            message: 'Your login session expired. Log in again to complete payment.',
            canSafeRetry: false,
            isTestMode: true,
            sessionExpired: true,
          };
          input.onSessionExpired?.();
          input.onStateTransition(expAddr);
          return expAddr;
        }
      } else {
        const list = Array.isArray(addrListRes.data) ? addrListRes.data : [];
        const postal = String(input.addressSnapshot.postalCode || '').trim();
        const house = String(input.addressSnapshot.houseNumber || '').trim().toLowerCase();
        const matched = list.find(
          (a: any) =>
            a.id === resolvedAddressId ||
            (String(a.postalCode || '').trim() === postal &&
              (!house || String(a.houseLine || '').trim().toLowerCase() === house))
        );
        if (matched?.id) {
          resolvedAddressId = matched.id;
        } else {
          const rawType = String(input.addressSnapshot.addressType || 'home').toLowerCase();
          const labelType: 'home' | 'office' | 'other' =
            rawType === 'office' || rawType === 'work' ? 'office' : rawType === 'home' ? 'home' : 'other';
          const streetLine = [
            input.addressSnapshot.buildingName,
            input.addressSnapshot.street,
            input.addressSnapshot.locality,
          ]
            .filter(Boolean)
            .join(', ');
          const createAddrRes = await QuickMartBackendApi.createAddress({
            labelType,
            contactName: String(input.addressSnapshot.customerName || input.customerName || 'Customer').slice(0, 100),
            phoneNumber: String(input.addressSnapshot.phoneNumber || input.customerPhone || '+919999999999').slice(0, 16),
            houseLine: String(input.addressSnapshot.houseNumber || 'House/Flat').slice(0, 120),
            streetLine: String(streetLine || 'Primary Street').slice(0, 200),
            landmark: input.addressSnapshot.landmark ? String(input.addressSnapshot.landmark).slice(0, 120) : undefined,
            city: String(input.addressSnapshot.city || 'Bengaluru').slice(0, 80),
            state: String(input.addressSnapshot.state || 'Karnataka').slice(0, 80),
            postalCode: /^[1-9][0-9]{5}$/.test(postal) ? postal : '560001',
            latitude: typeof input.addressSnapshot.latitude === 'number' ? input.addressSnapshot.latitude : undefined,
            longitude: typeof input.addressSnapshot.longitude === 'number' ? input.addressSnapshot.longitude : undefined,
            isDefault: Boolean(input.addressSnapshot.isDefault),
          });
          if (createAddrRes.ok && createAddrRes.data?.id) {
            resolvedAddressId = String(createAddrRes.data.id);
          } else if (isTransientBackendFailure(createAddrRes.status)) {
            const connErr: PaymentResultState = {
              screen: 'PAYMENT_FAILED',
              orderId: 'BACKEND_OFFLINE',
              paymentId: 'NONE',
              transactionReference: 'Backend Temporarily Unavailable',
              amountInPaise: 0,
              currency: 'INR',
              paymentStatus: 'Connection Unavailable',
              orderStatus: 'Not Created',
              paymentMethodLabel: methodLabel,
              title: 'Backend Temporarily Unavailable',
              message: 'Unable to reach QuickMart server while syncing your address. Please retry safely.',
              canSafeRetry: true,
              isTestMode: true,
              sessionExpired: false,
            };
            input.onStateTransition(connErr);
            return connErr;
          } else if (createAddrRes.status === 401) {
            input.onSessionExpired?.();
            const expState: PaymentResultState = {
              screen: 'PAYMENT_FAILED',
              orderId: 'AUTH_REQUIRED',
              paymentId: 'NONE',
              transactionReference: 'Session Expired',
              amountInPaise: 0,
              currency: 'INR',
              paymentStatus: 'Session Expired',
              orderStatus: 'Pending Login',
              paymentMethodLabel: methodLabel,
              title: 'Login to Continue',
              message: 'Your login session expired. Log in again to complete payment.',
              canSafeRetry: false,
              isTestMode: true,
              sessionExpired: true,
            };
            input.onStateTransition(expState);
            return expState;
          }
        }
      }
    }

    const apiDeliveryType =
      input.deliveryType && ['express', 'standard', 'saver', 'scheduled'].includes(input.deliveryType)
        ? input.deliveryType
        : 'standard';

    const orderRes = await QuickMartBackendApi.createOrder(
      {
        items: input.cartItems.map((ci) => ({
          variantId: ci.variantId || ci.productId,
          quantity: ci.quantity,
        })),
        addressId: resolvedAddressId,
        deliveryType: apiDeliveryType,
        couponCode: input.couponCode || undefined,
        paymentMethod: input.paymentMethod,
        packagingPref: input.packagingPref || 'standard',
        deliverySlot: input.deliverySlot || undefined,
        isGift: Boolean(input.isGift),
        giftRecipientName: input.giftRecipientName || undefined,
        giftMessage: input.giftMessage || undefined,
        giftWrapEnabled: Boolean(input.giftWrapEnabled),
      },
      input.idempotencyKey
    );

    if (!orderRes.ok || !orderRes.data) {
      if (isTransientBackendFailure(orderRes.status)) {
        const offlineOrderState: PaymentResultState = {
          screen: 'PAYMENT_FAILED',
          orderId: 'BACKEND_OFFLINE',
          paymentId: 'NONE',
          transactionReference: 'Backend Temporarily Unavailable',
          amountInPaise: 0,
          currency: 'INR',
          paymentStatus: 'Connection Unavailable',
          orderStatus: 'Not Created',
          paymentMethodLabel: methodLabel,
          title: 'Backend Temporarily Unavailable',
          message:
            orderRes.error ||
            'Unable to connect to the QuickMart backend right now. Your cart, address, and session remain saved — please tap retry.',
          canSafeRetry: true,
          isTestMode: true,
          sessionExpired: false,
        };
        input.onStateTransition(offlineOrderState);
        return offlineOrderState;
      }

      if (orderRes.status === 401) {
        const expState: PaymentResultState = {
          screen: 'PAYMENT_FAILED',
          orderId: 'AUTH_REQUIRED',
          paymentId: 'NONE',
          transactionReference: 'Session Expired',
          amountInPaise: 0,
          currency: 'INR',
          paymentStatus: 'Session Expired',
          orderStatus: 'Pending Login',
          paymentMethodLabel: methodLabel,
          title: 'Login to Continue',
          message: 'Your login session expired. Log in again to complete payment.',
          canSafeRetry: false,
          isTestMode: true,
          sessionExpired: true,
        };
        input.onSessionExpired?.();
        input.onStateTransition(expState);
        return expState;
      }

      const failOrderState: PaymentResultState = {
        screen: 'PAYMENT_FAILED',
        orderId: 'ORDER_NOT_CREATED',
        paymentId: 'NONE',
        transactionReference: 'Order Creation Failed',
        amountInPaise: 0,
        currency: 'INR',
        paymentStatus: 'Failed',
        orderStatus: 'Not Created',
        paymentMethodLabel: methodLabel,
        title: 'Could Not Prepare Order',
        message: orderRes.error || 'Unable to prepare your order on the server. No payment was charged.',
        canSafeRetry: true,
        isTestMode: true,
      };
      input.onStateTransition(failOrderState);
      return failOrderState;
    }

    const orderPayload: any = (orderRes.data as any)?.order || orderRes.data;
    serverOrderId = String(orderPayload.id || '');
    serverOrderNumber = String(orderPayload.orderNumber || serverOrderId);
    serverTotalPaise = Number(orderPayload.totalPaise || 0);
  }

  // Step 2: Create or deduplicate Razorpay Test Mode order intent on backend
  const gwRes = await QuickMartBackendApi.createRazorpayOrder(serverOrderId);
  if (!gwRes.ok || !gwRes.data) {
    const errLower = String(gwRes.error || '').toLowerCase();
    const isNotConfigured =
      gwRes.status === 503 &&
      (errLower.includes('not configured') ||
        errLower.includes('razorpay_not_configured') ||
        errLower.includes('api keys'));
    const transientGw = !isNotConfigured && isTransientBackendFailure(gwRes.status);
    if (gwRes.status === 401) {
      input.onSessionExpired?.();
    }
    const gwFail: PaymentResultState = {
      screen: 'PAYMENT_FAILED',
      orderId: serverOrderId,
      paymentId: 'NONE',
      transactionReference: isNotConfigured
        ? 'Razorpay Keys Missing'
        : transientGw
          ? 'Backend Temporarily Unavailable'
          : 'Gateway Init Failed',
      amountInPaise: serverTotalPaise,
      currency: 'INR',
      paymentStatus: isNotConfigured
        ? 'Gateway Not Configured'
        : transientGw
          ? 'Connection Unavailable'
          : 'Failed',
      orderStatus: 'Pending Payment',
      paymentMethodLabel: methodLabel,
      title: isNotConfigured
        ? 'Online Payment Setup Required'
        : transientGw
          ? 'Backend Temporarily Unavailable'
          : 'Unable to Start Payment',
      message: isNotConfigured
        ? 'Razorpay Test Mode API keys are not configured on the backend yet. Add RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET in backend-api/.env, or place your order using Cash on Delivery.'
        : gwRes.error || 'Failed to create a Test Mode Razorpay order on server.',
      canSafeRetry: !isNotConfigured,
      isTestMode: true,
      sessionExpired: gwRes.status === 401,
    };
    input.onStateTransition(gwFail);
    return gwFail;
  }

  const serverOrder = gwRes.data;
  if (serverOrder.keyId.startsWith('rzp_live_')) {
    const blockedLive: PaymentResultState = {
      screen: 'PAYMENT_FAILED',
      orderId: serverOrder.orderId,
      paymentId: 'BLOCKED_LIVE_KEY',
      gatewayOrderId: serverOrder.gatewayOrderId,
      transactionReference: serverOrder.gatewayOrderId,
      amountInPaise: serverOrder.amountPaise,
      currency: serverOrder.currency,
      paymentStatus: 'Blocked',
      orderStatus: 'Pending Payment',
      paymentMethodLabel: methodLabel,
      title: 'Live Payments Disabled',
      message: 'Live Razorpay keys (`rzp_live_*`) are blocked during Test Mode integration.',
      canSafeRetry: false,
      isTestMode: false,
    };
    input.onStateTransition(blockedLive);
    return blockedLive;
  }

  // Persist local recovery record before launching Razorpay SDK
  await savePendingPaymentAttempt({
    customerKey,
    orderId: serverOrder.orderId,
    orderNumber: serverOrder.orderNumber || serverOrderNumber || serverOrder.orderId,
    gatewayOrderId: serverOrder.gatewayOrderId,
    amountPaise: serverOrder.amountPaise,
    paymentMethod: input.paymentMethod,
    idempotencyKey: input.idempotencyKey,
    createdAt: new Date().toISOString(),
  });

  // Step 3: Load & launch Razorpay Standard Checkout SDK (Web checkout.js or Native SDK)
  const methodMeta = PHASE7_PAYMENT_METHODS.find((m) => m.id === input.paymentMethod);
  const checkoutOptions = {
    description: `QuickMart Order ${serverOrder.orderNumber || serverOrder.orderId} (Test Mode)`,
    currency: serverOrder.currency || 'INR',
    key: serverOrder.keyId,
    amount: String(serverOrder.amountPaise),
    name: 'QuickMart',
    order_id: serverOrder.gatewayOrderId,
    prefill: {
      name: input.customerName,
      email: input.customerEmail || undefined,
      contact: input.customerPhone || undefined,
      method: methodMeta?.razorpayMethodPrefill,
    },
    notes: {
      quickmartOrderId: serverOrder.orderId,
      paymentMethodChoice: input.paymentMethod,
      environment: 'TEST_MODE',
    },
    theme: { color: '#059669' },
  };

  let sdkCallback: any;
  if (Platform.OS === 'web') {
    try {
      sdkCallback = await openRazorpayWebCheckout(checkoutOptions);
    } catch (webErr: any) {
      const code = Number(webErr?.code ?? -1);
      const desc = String(webErr?.description || webErr?.message || '');
      const isCancelled = code === 0 || desc.toLowerCase().includes('cancel');
      if (isCancelled) {
        await clearPendingPaymentAttempt(customerKey);
      }
      const webFailOrCancel: PaymentResultState = {
        screen: isCancelled ? 'PAYMENT_CANCELLED' : 'PAYMENT_FAILED',
        orderId: serverOrder.orderId,
        paymentId: serverOrder.gatewayOrderId,
        gatewayOrderId: serverOrder.gatewayOrderId,
        transactionReference: serverOrder.gatewayOrderId,
        amountInPaise: serverOrder.amountPaise,
        currency: serverOrder.currency,
        paymentStatus: isCancelled ? 'Cancelled' : 'Failed',
        orderStatus: 'Pending Payment',
        paymentMethodLabel: methodLabel,
        title: isCancelled ? 'Payment Cancelled' : 'Web Checkout Unavailable',
        message: isCancelled
          ? 'You closed Razorpay Checkout before completing payment. No money was deducted.'
          : desc || 'Unable to launch Razorpay Web Checkout in Test Mode.',
        canSafeRetry: true,
        isTestMode: serverOrder.isTestMode,
      };
      input.onStateTransition(webFailOrCancel);
      return webFailOrCancel;
    }
  } else {
    const RazorpayCheckout = loadRazorpayNativeSdk();
    if (!RazorpayCheckout) {
      const noNativeState: PaymentResultState = {
        screen: 'PAYMENT_FAILED',
        orderId: serverOrder.orderId,
        paymentId: serverOrder.gatewayOrderId,
        gatewayOrderId: serverOrder.gatewayOrderId,
        transactionReference: serverOrder.gatewayOrderId,
        amountInPaise: serverOrder.amountPaise,
        currency: serverOrder.currency,
        paymentStatus: 'Awaiting Native Build',
        orderStatus: 'Pending Payment',
        paymentMethodLabel: methodLabel,
        title: 'Native Development Build Required',
        message:
          `Order #${serverOrder.orderNumber || serverOrder.orderId} (${formatPaise(serverOrder.amountPaise)}) was prepared cleanly in Test Mode (${serverOrder.gatewayOrderId}), but Razorpay Native Checkout requires a native Android/iOS build (\`expo run:android\` / \`expo run:ios\`) rather than Expo Go.`,
        canSafeRetry: true,
        isTestMode: serverOrder.isTestMode,
      };
      input.onStateTransition(noNativeState);
      return noNativeState;
    }

    try {
      sdkCallback = await RazorpayCheckout.open(checkoutOptions);
    } catch (sdkErr: any) {
      const code = Number(sdkErr?.code ?? -1);
      const desc = String(sdkErr?.description || sdkErr?.message || '');
      const isCancelled = code === 0 || code === 2 || desc.toLowerCase().includes('cancel');

      if (isCancelled) {
        await clearPendingPaymentAttempt(customerKey);
      }

      const canceledOrFailed: PaymentResultState = {
        screen: isCancelled ? 'PAYMENT_CANCELLED' : 'PAYMENT_FAILED',
        orderId: serverOrder.orderId,
        paymentId: serverOrder.gatewayOrderId,
        gatewayOrderId: serverOrder.gatewayOrderId,
        transactionReference: serverOrder.gatewayOrderId,
        amountInPaise: serverOrder.amountPaise,
        currency: serverOrder.currency,
        paymentStatus: isCancelled ? 'Cancelled' : 'Failed',
        orderStatus: 'Pending Payment',
        paymentMethodLabel: methodLabel,
        title: isCancelled ? 'Payment Cancelled' : 'Payment Failed',
        message: isCancelled
          ? 'You exited Razorpay Checkout before completing payment. No money was deducted.'
          : desc || 'The payment did not complete. Check your payment method or try again safely.',
        canSafeRetry: true,
        isTestMode: serverOrder.isTestMode,
      };
      input.onStateTransition(canceledOrFailed);
      return canceledOrFailed;
    }
  }

  // Step 4: Verify Razorpay HMAC signature strictly on QuickMart backend
  const processingState: PaymentResultState = {
    screen: 'PAYMENT_PROCESSING',
    orderId: serverOrder.orderId,
    paymentId: sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId,
    gatewayOrderId: sdkCallback?.razorpay_order_id || serverOrder.gatewayOrderId,
    transactionReference: sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId,
    amountInPaise: serverOrder.amountPaise,
    currency: serverOrder.currency,
    paymentStatus: 'Processing Verification',
    orderStatus: 'Pending Server Verification',
    paymentMethodLabel: methodLabel,
    title: 'Verifying Payment',
    message: 'Checking signature and captured amount with QuickMart server...',
    canSafeRetry: false,
    isTestMode: serverOrder.isTestMode,
  };
  input.onStateTransition(processingState);

  const verifyRes = await QuickMartBackendApi.verifyRazorpayPayment({
    orderId: serverOrder.orderId,
    razorpayOrderId: sdkCallback?.razorpay_order_id || serverOrder.gatewayOrderId,
    razorpayPaymentId: String(sdkCallback?.razorpay_payment_id || ''),
    razorpaySignature: String(sdkCallback?.razorpay_signature || ''),
    expectedAmountPaise: serverOrder.amountPaise,
    paymentMethod: input.paymentMethod,
  });

  if (verifyRes.ok && verifyRes.data?.verified) {
    const completedAt = verifyRes.data.payment?.verifiedAt || new Date().toISOString();

    if (verifyRes.data.authorizedOnly) {
      const authState: PaymentResultState = {
        screen: 'PAYMENT_PROCESSING',
        orderId: serverOrder.orderId,
        paymentId: String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId),
        gatewayOrderId: serverOrder.gatewayOrderId,
        transactionReference: String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId),
        amountInPaise: serverOrder.amountPaise,
        currency: serverOrder.currency,
        paymentStatus: 'Authorized (Awaiting Capture)',
        orderStatus: verifyRes.data.orderStatus || 'Pending',
        paymentMethodLabel: methodLabel,
        title: 'Payment Authorized',
        message: 'Bank authorized this payment, awaiting gateway capture confirmation. Tap Check Status shortly.',
        canSafeRetry: false,
        isTestMode: serverOrder.isTestMode,
      };
      input.onStateTransition(authState);
      return authState;
    }

    await clearPendingPaymentAttempt(customerKey);

    const txRef = String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId);
    input.onPaymentVerified?.({
      orderId: serverOrder.orderId,
      orderNumber: serverOrder.orderNumber || serverOrder.orderId,
      gatewayOrderId: serverOrder.gatewayOrderId,
      razorpayPaymentId: txRef,
      amountPaise: serverOrder.amountPaise,
      paymentStatus: 'Captured',
      orderStatus: verifyRes.data.orderStatus || 'Confirmed',
      completedAt,
    });

    const successState: PaymentResultState = {
      screen: 'PAYMENT_SUCCESSFUL',
      orderId: serverOrder.orderId,
      paymentId: txRef,
      gatewayOrderId: serverOrder.gatewayOrderId,
      transactionReference: txRef,
      amountInPaise: serverOrder.amountPaise,
      currency: serverOrder.currency,
      paymentStatus: 'Captured (Verified)',
      orderStatus: verifyRes.data.orderStatus || 'Confirmed',
      completedAt,
      paymentMethodLabel: methodLabel,
      title: 'Payment Successful (Test Mode)',
      message: `Verified Test Mode payment of ${formatPaise(serverOrder.amountPaise)} received.`,
      canSafeRetry: false,
      isTestMode: serverOrder.isTestMode,
    };
    input.onStateTransition(successState);
    return successState;
  }

  // Network/timeout vs explicit server rejection
  const isTransientNetworkError = verifyRes.status === 0 || verifyRes.status >= 500;
  if (verifyRes.status === 401 && verifyRes.error?.toLowerCase().includes('unauthorized')) {
    // Either JWT expired or HMAC signature verification failed
    if (!verifyRes.error.toLowerCase().includes('signature')) {
      input.onSessionExpired?.();
    }
  }

  if (isTransientNetworkError) {
    const recoveryPending: PaymentResultState = {
      screen: 'PAYMENT_PROCESSING',
      orderId: serverOrder.orderId,
      paymentId: String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId),
      gatewayOrderId: serverOrder.gatewayOrderId,
      transactionReference: String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId),
      amountInPaise: serverOrder.amountPaise,
      currency: serverOrder.currency,
      paymentStatus: 'Verification Pending',
      orderStatus: 'Awaiting Confirmation',
      paymentMethodLabel: methodLabel,
      title: 'Payment Verification Pending',
      message:
        'Connection interrupted while confirming with QuickMart server. Do NOT create a duplicate order yet — tap Check Status to reconcile.',
      canSafeRetry: false,
      isTestMode: serverOrder.isTestMode,
    };
    input.onStateTransition(recoveryPending);
    return recoveryPending;
  }

  const verifyRejected: PaymentResultState = {
    screen: 'PAYMENT_FAILED',
    orderId: serverOrder.orderId,
    paymentId: String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId),
    gatewayOrderId: serverOrder.gatewayOrderId,
    transactionReference: String(sdkCallback?.razorpay_payment_id || serverOrder.gatewayOrderId),
    amountInPaise: serverOrder.amountPaise,
    currency: serverOrder.currency,
    paymentStatus: 'Verification Failed',
    orderStatus: 'Payment Pending',
    paymentMethodLabel: methodLabel,
    title: 'Verification Failed',
    message:
      verifyRes.error ||
      'Server could not verify the payment signature or amount. Use Check Status if money was debited.',
    canSafeRetry: true,
    isTestMode: serverOrder.isTestMode,
  };
  input.onStateTransition(verifyRejected);
  return verifyRejected;
};

/**
 * Reconciles pending payment state directly from QuickMart backend `GET /orders/:id/payment-status`.
 * Used for both interrupted verification recovery and "Check Status" actions.
 */
export const reconcilePaymentStatusFromServer = async (
  orderId: string,
  customerKey?: string
): Promise<{
  verified: boolean;
  paymentStatus: string;
  orderStatus: string;
  transactionReference?: string;
  completedAt?: string | null;
  error?: string;
}> => {
  if (!orderId || !isBackendConfigured()) {
    return {
      verified: false,
      paymentStatus: 'Pending Verification',
      orderStatus: 'Unknown',
      error: 'Backend server unavailable for status reconciliation.',
    };
  }

  const res = await QuickMartBackendApi.getOrderPaymentStatus(orderId);
  if (!res.ok || !res.data) {
    return {
      verified: false,
      paymentStatus: 'Pending Verification',
      orderStatus: 'Pending Verification',
      error: res.error || 'Could not fetch payment status.',
    };
  }

  if (res.data.verified && customerKey) {
    await clearPendingPaymentAttempt(customerKey);
  }

  return {
    verified: Boolean(res.data.verified),
    paymentStatus: res.data.paymentStatus || res.data.latestPayment?.status || 'Pending',
    orderStatus: res.data.orderStatus || 'Pending',
    transactionReference:
      res.data.latestPayment?.gatewayPaymentId ||
      res.data.latestPayment?.gatewayOrderId ||
      res.data.orderNumber,
    completedAt: res.data.latestPayment?.verifiedAt || null,
  };
};
