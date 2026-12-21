/**
 * QuickMart Order, Coupon & Trusted Backend Service (Phase 6 — Tasks 5, 7, 8, 9, 11, 12)
 *
 * Security & Spark-Plan Architecture:
 * - Mobile clients NEVER directly write to `orders`, `coupons`, or `products` inventory in Firestore.
 * - Online payments (UPI, Debit Card, Credit Card, Net Banking, Razorpay) remain DISABLED
 *   until a secure payment gateway + trusted backend are deployed.
 * - Cash on Delivery (COD) can route to a local Firebase Emulator / Callable Function when
 *   configured, or execute as an explicitly labeled development-only simulation.
 * - Never simulates a successful real payment; never collects or stores card/CVV secrets.
 */

import {
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
} from '@react-native-firebase/firestore';
import { httpsCallable } from '@react-native-firebase/functions';
import { getFirebaseFirestore, getFirebaseFunctions } from './firebase';
import testCouponsJson from '../data/testCoupons.json';
import {
  BillBreakdown,
  CartItem,
  CustomerAddress,
  FirestoreCoupon,
  Order,
  OrderItemSnapshot,
  OrderStatus,
  PaymentMethodType,
  Product,
} from '../types';
import {
  BILLING_CONFIG,
  calculateBillBreakdown,
  evaluateCouponPreview,
  fromPaise,
  toPaise,
} from './billingService';
import { formatFullAddressLine } from './addressService';

export interface PaymentMethodDescriptor {
  id: PaymentMethodType;
  label: string;
  subtitle: string;
  enabled: boolean;
  isDevSimulationOnly: boolean;
  disabledReason?: string;
}

export const PAYMENT_METHODS: PaymentMethodDescriptor[] = [
  {
    id: 'COD',
    label: 'Cash on Delivery (COD)',
    subtitle: 'Development-only simulation until trusted order backend is deployed',
    enabled: true,
    isDevSimulationOnly: true,
  },
  {
    id: 'UPI',
    label: 'UPI (GPay / PhonePe / Paytm)',
    subtitle: 'Disabled until secure payment gateway integration is completed',
    enabled: false,
    isDevSimulationOnly: false,
    disabledReason: 'Online UPI payments are disabled until verified gateway integration.',
  },
  {
    id: 'DEBIT_CARD',
    label: 'Debit Card',
    subtitle: 'Disabled — card details are never collected or stored in the app',
    enabled: false,
    isDevSimulationOnly: false,
    disabledReason: 'Debit card payments are disabled until PCI-compliant gateway integration.',
  },
  {
    id: 'CREDIT_CARD',
    label: 'Credit Card',
    subtitle: 'Disabled — card details are never collected or stored in the app',
    enabled: false,
    isDevSimulationOnly: false,
    disabledReason: 'Credit card payments are disabled until PCI-compliant gateway integration.',
  },
  {
    id: 'NET_BANKING',
    label: 'Net Banking',
    subtitle: 'Disabled until secure payment gateway integration is completed',
    enabled: false,
    isDevSimulationOnly: false,
    disabledReason: 'Net banking is disabled until secure gateway integration.',
  },
  {
    id: 'RAZORPAY',
    label: 'Razorpay Checkout',
    subtitle: 'Prepared for Phase 7 — live Razorpay integration not enabled yet',
    enabled: false,
    isDevSimulationOnly: false,
    disabledReason: 'Razorpay is prepared for future secure integration and currently disabled.',
  },
];

export const ORDER_STATUS_LIST: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Preparing',
  'Packed',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

export const isCurrentOrderStatus = (status: string): boolean => {
  const normalized = status.toUpperCase();
  return !['DELIVERED', 'CANCELLED'].includes(normalized);
};

export const isCancellableOrderStatus = (status: string): boolean => {
  const normalized = status.toUpperCase();
  return ['PENDING', 'CONFIRMED', 'PREPARING', 'PACKING', 'PLACED'].includes(normalized);
};

export const generateOrderId = (): string => {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `QM-${ts}-${rand}`;
};

export const generateIdempotencyKey = (uid: string): string => {
  const rand = Math.random().toString(36).slice(2, 10);
  return `idem_${uid}_${Date.now()}_${rand}`;
};

const toIsoString = (val: any): string => {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
};

/**
 * Fetch available coupons from Firestore `coupons` collection (with local testCoupons.json fallback).
 */
export const fetchCouponsFromFirestore = async (): Promise<FirestoreCoupon[]> => {
  const fallback: FirestoreCoupon[] = (testCouponsJson.coupons || []) as FirestoreCoupon[];
  try {
    const db = getFirebaseFirestore();
    if (!db) return fallback;

    const snap = await getDocs(collection(db, 'coupons'));
    if (snap.empty) return fallback;

    const list: FirestoreCoupon[] = [];
    snap.forEach((docSnap: any) => {
      const d = docSnap.data() || {};
      list.push({
        code: String(d.code || docSnap.id).toUpperCase(),
        discountType: d.discountType === 'fixed' ? 'fixed' : 'percentage',
        discountValue: Number(d.discountValue || 0),
        minOrderValue: Number(d.minOrderValue || 0),
        maxDiscount: Number(d.maxDiscount || 0),
        expiryDate: String(d.expiryDate || '2027-12-31T23:59:59.000Z'),
        usageLimit: Number(d.usageLimit || 0),
        usedCount: Number(d.usedCount || 0),
        isActive: Boolean(d.isActive),
        isTestCoupon: Boolean(d.isTestCoupon ?? true),
        description: String(d.description || ''),
      });
    });

    return list.length > 0 ? list : fallback;
  } catch (err) {
    console.warn('[OrderBackend] Could not fetch Firestore coupons, using test config:', err);
    return fallback;
  }
};

/**
 * Subscribe to the authenticated customer's own orders in Firestore `orders` collection.
 * Security rules enforce `resource.data.userId == request.auth.uid`.
 */
export const subscribeToCustomerOrders = (
  uid: string,
  catalogProducts: Product[],
  onOrders: (orders: Order[]) => void,
  onError?: (err: any) => void
): (() => void) => {
  const db = getFirebaseFirestore();
  if (!db || !uid) {
    onOrders([]);
    return () => {};
  }

  const q = query(collection(db, 'orders'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const mapped: Order[] = [];
      snapshot.forEach((docSnap: any) => {
        const d = docSnap.data() || {};
        const rawItems: OrderItemSnapshot[] = Array.isArray(d.items) ? d.items : [];
        const cartItems: CartItem[] = rawItems.map((snapItem) => {
          const catalogMatch = catalogProducts.find((p) => p.id === snapItem.productId);
          return {
            product: catalogMatch || {
              id: snapItem.productId,
              name: snapItem.productName,
              category: 'fruits-vegetables',
              subcategory: '',
              price: snapItem.unitPrice,
              weightOrSize: snapItem.unit || '1 unit',
              rating: 4.5,
              reviewsCount: 0,
              deliveryTimeMins: 10,
              image: snapItem.image || '',
              inStock: true,
              stockCount: 0,
              description: '',
            },
            quantity: snapItem.quantity,
          };
        });

        const addrSnap: CustomerAddress | undefined = d.addressSnapshot;
        const status: OrderStatus = ORDER_STATUS_LIST.includes(d.orderStatus)
          ? d.orderStatus
          : 'Pending';

        mapped.push({
          id: String(d.orderId || docSnap.id),
          orderId: String(d.orderId || docSnap.id),
          userId: String(d.userId || uid),
          items: cartItems,
          itemSnapshots: rawItems,
          subtotal: Number(d.subtotal || 0),
          discount: Number(d.discount || 0),
          deliveryFee: Number(d.deliveryFee || 0),
          handlingFee: Number(d.handlingFee || 0),
          tax: Number(d.tax || 0),
          tip: Number(d.tip || 0),
          total: Number(d.totalAmount || 0),
          totalAmount: Number(d.totalAmount || 0),
          currency: String(d.currency || 'INR'),
          paymentMethod: String(d.paymentMethod || 'COD'),
          paymentStatus: d.paymentStatus || 'Pending',
          status,
          orderStatus: status,
          stage: status,
          deliveryInstructions: String(d.deliveryInstructions || ''),
          deliveryAddress: addrSnap
            ? formatFullAddressLine(addrSnap)
            : String(d.deliveryAddress || ''),
          deliveryAddressSnapshot: addrSnap,
          createdAt: toIsoString(d.createdAt),
          updatedAt: toIsoString(d.updatedAt),
          estimatedDeliveryMins: 12,
          remainingSeconds: status === 'Delivered' || status === 'Cancelled' ? 0 : 720,
          idempotencyKey: d.idempotencyKey,
          couponCode: d.couponCode || null,
          isSimulatedDevOrder: Boolean(d.isSimulatedDevOrder),
          cancellationRequested: Boolean(d.cancellationRequested),
          rider: {
            name: 'Delivery Partner',
            phone: '+91 1800-456-7890',
            rating: 4.9,
            vehicle: 'Electric Delivery Bike',
            vehicleNumber: 'KA 01 QM 1024',
            avatar: '',
            currentLatProgress: status === 'Delivered' ? 1 : 0.25,
          },
        });
      });

      mapped.sort((a, b) => Date.parse(String(b.createdAt)) - Date.parse(String(a.createdAt)));
      onOrders(mapped);
    },
    (error) => {
      console.warn('[OrderBackend] Orders listener warning:', error);
      if (onError) onError(error);
    }
  );
};

export interface CreateOrderRequest {
  userId: string;
  cart: CartItem[];
  catalogProducts: Product[];
  addressSnapshot: CustomerAddress;
  coupon: FirestoreCoupon | null;
  paymentMethod: PaymentMethodType;
  deliveryInstructions: string;
  tipRupees: number;
  idempotencyKey: string;
  billPreview: BillBreakdown;
}

export interface CreateOrderResult {
  success: boolean;
  order?: Order;
  mode: 'trusted-backend' | 'dev-cod-simulation';
  error?: string;
}

// In-memory idempotency guard to prevent duplicate order submissions during rapid taps
const submittedIdempotencyKeys = new Map<string, Order>();
const inflightIdempotencyKeys = new Set<string>();

/**
 * Validate and submit an order.
 * 1. Blocks all disabled online payment methods (never simulates a real payment).
 * 2. Enforces idempotency keys to prevent duplicate orders.
 * 3. Validates live catalog stock & prices before proceeding.
 * 4. Attempts trusted Cloud Function (`createOrder`) if configured/reachable (e.g. local emulator);
 *    otherwise runs an explicitly labeled COD development-only simulation without bypassing Firestore rules.
 */
export const submitOrderWithTrustedInterface = async (
  req: CreateOrderRequest
): Promise<CreateOrderResult> => {
  // 1. Payment method gate (Task 11)
  const methodMeta = PAYMENT_METHODS.find((m) => m.id === req.paymentMethod);
  if (!methodMeta || !methodMeta.enabled) {
    return {
      success: false,
      mode: 'dev-cod-simulation',
      error:
        methodMeta?.disabledReason ||
        'Selected payment method is currently disabled. Only Cash on Delivery (Dev Simulation) is available.',
    };
  }

  // 2. Duplicate submission / idempotency guard (Task 6 & 7)
  const existingOrder = submittedIdempotencyKeys.get(req.idempotencyKey);
  if (existingOrder) {
    return {
      success: true,
      order: existingOrder,
      mode: existingOrder.isSimulatedDevOrder ? 'dev-cod-simulation' : 'trusted-backend',
    };
  }
  if (inflightIdempotencyKeys.has(req.idempotencyKey)) {
    return {
      success: false,
      mode: 'dev-cod-simulation',
      error: 'Order submission is already in progress. Please wait.',
    };
  }

  inflightIdempotencyKeys.add(req.idempotencyKey);

  try {
    // 3. Validate live product availability & construct immutable item snapshots
    const itemSnapshots: OrderItemSnapshot[] = [];
    for (const item of req.cart) {
      const liveProd = req.catalogProducts.find((p) => p.id === item.product.id);
      if (!liveProd || !liveProd.inStock || liveProd.stockCount <= 0) {
        return {
          success: false,
          mode: 'dev-cod-simulation',
          error: `"${item.product.name}" is currently out of stock. Please remove it from your cart.`,
        };
      }
      if (item.quantity > liveProd.stockCount) {
        return {
          success: false,
          mode: 'dev-cod-simulation',
          error: `Only ${liveProd.stockCount} unit(s) of "${liveProd.name}" are available right now.`,
        };
      }
      const unitPricePaise = toPaise(
        item.selectedVariant ? item.selectedVariant.price : liveProd.price
      );
      const lineTotalPaise = unitPricePaise * item.quantity;
      itemSnapshots.push({
        productId: liveProd.id,
        productName: liveProd.name,
        unit: liveProd.weightOrSize || liveProd.unit || '1 unit',
        quantity: item.quantity,
        unitPricePaise,
        unitPrice: fromPaise(unitPricePaise),
        lineTotalPaise,
        lineTotal: fromPaise(lineTotalPaise),
        image: liveProd.image,
        variantId: item.selectedVariant?.id,
        variantName: item.selectedVariant?.name || item.selectedVariant?.size,
      });
    }

    // Recompute authoritative preview from live catalog prices
    const verifiedCart: CartItem[] = req.cart.map((item) => {
      const liveProd = req.catalogProducts.find((p) => p.id === item.product.id) || item.product;
      return { ...item, product: liveProd };
    });

    const recomputedBill = calculateBillBreakdown({
      cart: verifiedCart,
      coupon: req.coupon,
      tipRupees: req.tipRupees,
    });

    if (req.coupon) {
      const couponCheck = evaluateCouponPreview(req.coupon, recomputedBill.itemSubtotalPaise);
      if (!couponCheck.valid) {
        return {
          success: false,
          mode: 'dev-cod-simulation',
          error: couponCheck.reason || 'Applied coupon is no longer valid.',
        };
      }
    }

    // 4. Attempt trusted backend callable (if emulator or deployed Cloud Function is explicitly enabled)
    const functionsInstance = getFirebaseFunctions();
    if (functionsInstance && process.env.EXPO_PUBLIC_USE_FIREBASE_FUNCTIONS === 'true') {
      try {
        const callable = httpsCallable(functionsInstance, 'createOrder');
        const response: any = await callable({
          items: itemSnapshots.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          addressSnapshot: req.addressSnapshot,
          couponCode: req.coupon?.code || null,
          paymentMethod: req.paymentMethod,
          deliveryInstructions: req.deliveryInstructions,
          idempotencyKey: req.idempotencyKey,
        });
        if (response?.data?.order) {
          submittedIdempotencyKeys.set(req.idempotencyKey, response.data.order);
          return {
            success: true,
            order: response.data.order,
            mode: 'trusted-backend',
          };
        }
      } catch (backendErr: any) {
        console.warn('[OrderBackend] Trusted callable unavailable:', backendErr?.message || backendErr);
        return {
          success: false,
          mode: 'trusted-backend',
          error: 'Order backend is currently unavailable. Please try again later.',
        };
      }
    }

    // 5. Development-only Cash on Delivery (COD) Simulation (Spark plan — no direct Firestore order/stock writes!)
    const nowIso = new Date().toISOString();
    const orderId = generateOrderId();

    const simulatedOrder: Order = {
      id: orderId,
      orderId,
      userId: req.userId,
      items: verifiedCart,
      itemSnapshots,
      subtotal: recomputedBill.itemSubtotal,
      discount: recomputedBill.couponDiscount,
      deliveryFee: recomputedBill.deliveryFee,
      handlingFee: recomputedBill.handlingFee,
      tax: recomputedBill.tax,
      tip: recomputedBill.tip,
      total: recomputedBill.totalPayable,
      totalAmount: recomputedBill.totalPayable,
      currency: BILLING_CONFIG.currency,
      paymentMethod: 'Cash on Delivery (Dev Simulation)',
      paymentStatus: 'COD_Simulated_Dev',
      status: 'Pending',
      orderStatus: 'Pending',
      stage: 'Pending',
      deliveryInstructions: req.deliveryInstructions,
      deliveryAddress: formatFullAddressLine(req.addressSnapshot),
      deliveryAddressSnapshot: req.addressSnapshot,
      createdAt: nowIso,
      updatedAt: nowIso,
      estimatedDeliveryMins: 12,
      remainingSeconds: 720,
      couponCode: req.coupon?.code || null,
      idempotencyKey: req.idempotencyKey,
      isSimulatedDevOrder: true,
      cancellationRequested: false,
      rider: {
        name: 'Vikram Singh',
        phone: '+91 98765 43210',
        rating: 4.9,
        vehicle: 'Electric Superbike',
        vehicleNumber: 'KA 01 EQ 8812',
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80',
        currentLatProgress: 0.15,
      },
      riderName: 'Vikram Singh',
      riderPhone: '+91 98765 43210',
    };

    submittedIdempotencyKeys.set(req.idempotencyKey, simulatedOrder);
    return {
      success: true,
      order: simulatedOrder,
      mode: 'dev-cod-simulation',
    };
  } finally {
    inflightIdempotencyKeys.delete(req.idempotencyKey);
  }
};
