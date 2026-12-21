import { FieldValue } from 'firebase-admin/firestore';
import { IRazorpayGateway } from './razorpayClient';
import {
  enforceRateLimit,
  RazorpayServerConfig,
  verifyPaymentSignature,
  verifyWebhookSignature,
} from './security';

export type PaymentState =
  | 'Pending'
  | 'Processing'
  | 'Authorized'
  | 'Captured'
  | 'Failed'
  | 'Cancelled'
  | 'Refunded'
  | 'Partially Refunded';

export type RefundState =
  | 'None'
  | 'Pending'
  | 'Processing'
  | 'Refunded'
  | 'Partially Refunded'
  | 'Failed';

// Monotonic state rank so out-of-order webhooks NEVER revert a confirmed/captured/refunded payment
const PAYMENT_STATE_RANK: Record<PaymentState, number> = {
  Pending: 10,
  Processing: 20,
  Authorized: 30,
  Failed: 35,
  Cancelled: 35,
  Captured: 50,
  'Partially Refunded': 60,
  Refunded: 70,
};

const BILLING_DEFAULTS = {
  currency: 'INR' as const,
  defaultDeliveryFeePaise: 2500,
  freeDeliveryThresholdPaise: 29900,
  handlingFeePaise: 500,
  handlingFeeWaiverThresholdPaise: 79900,
  taxRateBps: 500,
  maxQuantityPerItem: 99,
};

const SUPPORTED_SAMPLE_PINS = new Set([
  '560001',
  '560002',
  '560034',
  '560038',
  '560068',
  '560100',
  '400001',
  '110001',
  '600001',
  '500081',
]);

const toPaise = (rupees: unknown): number => {
  const n = Number(rupees);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
};
const fromPaise = (paise: number): number => Math.round(paise) / 100;

export interface CreatePaymentOrderInput {
  userId: string;
  addressSnapshot: Record<string, unknown>;
  couponCode?: string | null;
  deliveryInstructions?: string;
  paymentMethod: 'UPI' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'NET_BANKING' | 'WALLET' | 'RAZORPAY' | 'COD';
  idempotencyKey: string;
  // Optional fallback items if cart is passed; server STILL validates against users/{uid}/cart & live products
  cartItemsOverride?: { productId: string; quantity: number }[];
}

export interface CreatePaymentOrderOutput {
  duplicate: boolean;
  orderId: string;
  paymentId: string;
  razorpayOrderId: string | null;
  razorpayKeyId: string;
  amountInPaise: number;
  currency: 'INR';
  paymentEnvironment: 'test' | 'live';
  paymentStatus: PaymentState;
  orderStatus: string;
}

/**
 * Task 5: Secure Server-Side Order & Razorpay Payment Order Creation
 * - Never trusts client-submitted prices or final payable amount.
 * - Rejects unapproved sample prices for real/live transactions.
 * - Atomically reserves inventory inside a Firestore transaction.
 * - Enforces idempotency keys & checks prior payment status before allowing retry.
 */
export async function createPaymentOrderCore(
  db: FirebaseFirestore.Firestore,
  gateway: IRazorpayGateway,
  config: RazorpayServerConfig,
  input: CreatePaymentOrderInput
): Promise<CreatePaymentOrderOutput> {
  const { userId, addressSnapshot, couponCode, deliveryInstructions, paymentMethod, idempotencyKey } =
    input;

  if (!userId) throw new Error('UNAUTHENTICATED: Firebase Auth UID is required.');
  if (!idempotencyKey || idempotencyKey.length < 8) {
    throw new Error('INVALID_ARGUMENT: A unique idempotencyKey is required.');
  }
  const postalCode = String(addressSnapshot?.postalCode || '').trim();
  if (!/^[1-9][0-9]{5}$/.test(postalCode) || !SUPPORTED_SAMPLE_PINS.has(postalCode)) {
    throw new Error(`UNSERVICEABLE_LOCATION: PIN code "${postalCode}" is invalid or unsupported.`);
  }

  await enforceRateLimit(db, `create_order_${userId}`, 15, 60_000);

  const idemRef = db.collection('orderIdempotency').doc(`${userId}_${idempotencyKey}`);

  // 1. Check idempotency BEFORE calling Razorpay API (prevents duplicate charges/orders)
  const existingIdem = await idemRef.get();
  if (existingIdem.exists) {
    const prev = existingIdem.data() || {};
    const prevPaymentSnap = await db.collection('payments').doc(String(prev.paymentId)).get();
    const prevOrderSnap = await db.collection('orders').doc(String(prev.orderId)).get();
    if (prevPaymentSnap.exists && prevOrderSnap.exists) {
      const pData = prevPaymentSnap.data()!;
      const oData = prevOrderSnap.data()!;
      if (['Captured', 'Authorized', 'Refunded', 'Partially Refunded'].includes(pData.paymentStatus)) {
        throw new Error(
          `DUPLICATE_PAYMENT_BLOCKED: Order ${oData.orderId} is already in status "${pData.paymentStatus}".`
        );
      }
      return {
        duplicate: true,
        orderId: String(oData.orderId),
        paymentId: String(pData.paymentId),
        razorpayOrderId: pData.razorpayOrderId || null,
        razorpayKeyId: config.keyId,
        amountInPaise: Number(pData.amountInPaise),
        currency: 'INR',
        paymentEnvironment: config.environment,
        paymentStatus: pData.paymentStatus as PaymentState,
        orderStatus: String(oData.orderStatus),
      };
    }
  }

  // 2. Retrieve customer's Firestore cart (`users/{uid}/cart`)
  const cartSnap = await db.collection('users').doc(userId).collection('cart').get();
  const rawCartItems: { productId: string; quantity: number }[] = !cartSnap.empty
    ? cartSnap.docs.map((d) => ({
        productId: String(d.data().productId || d.id),
        quantity: Math.floor(Number(d.data().quantity) || 0),
      }))
    : Array.isArray(input.cartItemsOverride)
    ? input.cartItemsOverride
    : [];

  if (rawCartItems.length === 0) {
    throw new Error('EMPTY_CART: No items found in customer cart.');
  }

  const qtyByProductId = new Map<string, number>();
  for (const item of rawCartItems) {
    const pid = String(item.productId || '').trim();
    const qty = Math.floor(Number(item.quantity) || 0);
    if (!pid || qty <= 0 || qty > BILLING_DEFAULTS.maxQuantityPerItem) {
      throw new Error(`INVALID_CART_ITEM: Invalid product or quantity for "${pid}".`);
    }
    qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
  }

  const orderId = `QM-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const paymentId = `PAY-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // 3. Atomic Firestore Transaction: validate live prices, sample-price guard, stock, coupon & reserve inventory
  const txResult = await db.runTransaction(async (tx) => {
    const recheckIdem = await tx.get(idemRef);
    if (recheckIdem.exists) {
      throw new Error('CONCURRENT_DUPLICATE_REQUEST: Order is already being created.');
    }

    const productReads: Array<{
      ref: FirebaseFirestore.DocumentReference;
      productId: string;
      data: FirebaseFirestore.DocumentData;
      currentStock: number;
      quantity: number;
    }> = [];

    for (const [productId, quantity] of qtyByProductId.entries()) {
      const pRef = db.collection('products').doc(productId);
      const pSnap = await tx.get(pRef);
      if (!pSnap.exists) {
        throw new Error(`PRODUCT_NOT_FOUND: Product "${productId}" not found in catalog.`);
      }
      const pData = pSnap.data()!;

      // Reject unapproved sample prices for real/live transactions (Task 5)
      if (pData.isSamplePrice === true && !config.allowSamplePricesForTestMode) {
        throw new Error(
          `SAMPLE_PRICE_REJECTED: "${pData.name}" uses an unapproved sample price and cannot be charged in live transactions.`
        );
      }

      const currentStock = Math.floor(Number(pData.stock ?? pData.stockCount ?? 0));
      if (pData.inStock === false || currentStock < quantity) {
        throw new Error(
          `INSUFFICIENT_STOCK: "${pData.name}" has only ${currentStock} available (requested ${quantity}).`
        );
      }
      productReads.push({ ref: pRef, productId, data: pData, currentStock, quantity });
    }

    // Authoritative integer-paise calculation
    let subtotalPaise = 0;
    const itemSnapshots = productReads.map(({ productId, data, quantity }) => {
      const unitPricePaise = toPaise(data.price);
      if (unitPricePaise <= 0) {
        throw new Error(`INVALID_PRICE: Product "${productId}" has invalid server price.`);
      }
      const lineTotalPaise = unitPricePaise * quantity;
      subtotalPaise += lineTotalPaise;
      return {
        productId,
        productName: String(data.name || productId),
        unit: String(data.unit || data.weightOrSize || '1 unit'),
        quantity,
        unitPricePaise,
        unitPrice: fromPaise(unitPricePaise),
        lineTotalPaise,
        lineTotal: fromPaise(lineTotalPaise),
        image: String(data.image || ''),
      };
    });

    // Server-side coupon validation inside the transaction
    let discountPaise = 0;
    let couponRef: FirebaseFirestore.DocumentReference | null = null;
    let appliedCouponCode: string | null = null;

    if (couponCode) {
      const cleanCode = String(couponCode).trim().toUpperCase();
      const cRef = db.collection('coupons').doc(cleanCode);
      const cSnap = await tx.get(cRef);
      if (!cSnap.exists) throw new Error(`COUPON_INVALID: Coupon "${cleanCode}" not found.`);
      const cData = cSnap.data()!;
      if (!cData.isActive) throw new Error(`COUPON_INVALID: Coupon "${cleanCode}" is inactive.`);
      if (cData.isTestCoupon && config.environment === 'live') {
        throw new Error(`COUPON_INVALID: Test coupon "${cleanCode}" is not valid in live mode.`);
      }
      const expiryMs = Date.parse(String(cData.expiryDate || ''));
      if (Number.isFinite(expiryMs) && Date.now() > expiryMs) {
        throw new Error(`COUPON_INVALID: Coupon "${cleanCode}" has expired.`);
      }
      if (Number(cData.usageLimit || 0) > 0 && Number(cData.usedCount || 0) >= Number(cData.usageLimit)) {
        throw new Error(`COUPON_INVALID: Coupon "${cleanCode}" usage limit reached.`);
      }
      const minPaise = toPaise(cData.minOrderValue || 0);
      if (subtotalPaise < minPaise) {
        throw new Error(`COUPON_INVALID: Minimum order ₹${fromPaise(minPaise)} required for ${cleanCode}.`);
      }

      discountPaise =
        cData.discountType === 'fixed'
          ? toPaise(cData.discountValue)
          : Math.round((subtotalPaise * Number(cData.discountValue || 0)) / 100);
      const maxCap = toPaise(cData.maxDiscount || 0);
      if (maxCap > 0) discountPaise = Math.min(discountPaise, maxCap);
      discountPaise = Math.max(0, Math.min(discountPaise, subtotalPaise));
      couponRef = cRef;
      appliedCouponCode = cleanCode;
    }

    const taxableBasePaise = Math.max(0, subtotalPaise - discountPaise);
    const deliveryFeePaise =
      subtotalPaise >= BILLING_DEFAULTS.freeDeliveryThresholdPaise
        ? 0
        : BILLING_DEFAULTS.defaultDeliveryFeePaise;
    const handlingFeePaise =
      subtotalPaise >= BILLING_DEFAULTS.handlingFeeWaiverThresholdPaise
        ? 0
        : BILLING_DEFAULTS.handlingFeePaise;
    const taxPaise = Math.round((taxableBasePaise * BILLING_DEFAULTS.taxRateBps) / 10000);
    const totalAmountPaise = Math.max(
      100, // Razorpay minimum is 100 paise (₹1)
      taxableBasePaise + deliveryFeePaise + handlingFeePaise + taxPaise
    );

    // Reserve inventory atomically
    for (const p of productReads) {
      const nextStock = p.currentStock - p.quantity;
      if (nextStock < 0) throw new Error('NEGATIVE_INVENTORY_PREVENTED');
      tx.update(p.ref, {
        stock: nextStock,
        inStock: nextStock > 0,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    if (couponRef) {
      tx.update(couponRef, {
        usedCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const orderRef = db.collection('orders').doc(orderId);
    const paymentRef = db.collection('payments').doc(paymentId);

    tx.set(orderRef, {
      orderId,
      userId,
      paymentId,
      items: itemSnapshots,
      addressSnapshot,
      subtotal: fromPaise(subtotalPaise),
      discount: fromPaise(discountPaise),
      deliveryFee: fromPaise(deliveryFeePaise),
      handlingFee: fromPaise(handlingFeePaise),
      tax: fromPaise(taxPaise),
      totalAmount: fromPaise(totalAmountPaise),
      amountInPaise: totalAmountPaise,
      currency: BILLING_DEFAULTS.currency,
      paymentMethod,
      paymentStatus: 'Pending',
      orderStatus: 'Pending',
      paymentEnvironment: config.environment,
      deliveryInstructions: String(deliveryInstructions || '').slice(0, 250),
      couponCode: appliedCouponCode,
      idempotencyKey,
      inventoryReserved: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(paymentRef, {
      paymentId,
      orderId,
      userId,
      razorpayOrderId: null,
      razorpayPaymentId: null,
      amountInPaise: totalAmountPaise,
      currency: BILLING_DEFAULTS.currency,
      paymentMethod,
      paymentStatus: 'Pending' as PaymentState,
      paymentEnvironment: config.environment,
      verificationStatus: 'Pending',
      refundStatus: 'None' as RefundState,
      refundedAmountInPaise: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(idemRef, {
      orderId,
      paymentId,
      userId,
      idempotencyKey,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { totalAmountPaise };
  });

  // 4. Create Razorpay Order via server-side Orders API (only for online methods)
  let razorpayOrderId: string | null = null;
  if (paymentMethod !== 'COD') {
    try {
      const rzpOrder = await gateway.createOrder({
        amountInPaise: txResult.totalAmountPaise,
        currency: 'INR',
        receipt: orderId,
        notes: {
          quickmartOrderId: orderId,
          quickmartPaymentId: paymentId,
          environment: config.environment,
        },
      });
      razorpayOrderId = rzpOrder.id;
      await Promise.all([
        db.collection('payments').doc(paymentId).update({
          razorpayOrderId,
          paymentStatus: 'Processing',
          updatedAt: FieldValue.serverTimestamp(),
        }),
        db.collection('orders').doc(orderId).update({
          razorpayOrderId,
          paymentStatus: 'Processing',
          updatedAt: FieldValue.serverTimestamp(),
        }),
      ]);
    } catch (err) {
      // If Razorpay Order creation fails, mark payment Failed & restore reserved inventory
      await restoreInventoryAndMarkFailed(db, orderId, paymentId, 'RAZORPAY_ORDER_CREATE_FAILED');
      throw err;
    }
  }

  return {
    duplicate: false,
    orderId,
    paymentId,
    razorpayOrderId,
    razorpayKeyId: config.keyId,
    amountInPaise: txResult.totalAmountPaise,
    currency: 'INR',
    paymentEnvironment: config.environment,
    paymentStatus: paymentMethod === 'COD' ? 'Pending' : 'Processing',
    orderStatus: 'Pending',
  };
}

/**
 * Helper to atomically restore reserved stock when a payment fails or is cancelled before capture.
 */
async function restoreInventoryAndMarkFailed(
  db: FirebaseFirestore.Firestore,
  orderId: string,
  paymentId: string,
  failureReason: string,
  targetPaymentStatus: 'Failed' | 'Cancelled' = 'Failed'
): Promise<void> {
  const orderRef = db.collection('orders').doc(orderId);
  const paymentRef = db.collection('payments').doc(paymentId);

  await db.runTransaction(async (tx) => {
    const [oSnap, pSnap] = await Promise.all([tx.get(orderRef), tx.get(paymentRef)]);
    if (!oSnap.exists || !pSnap.exists) return;
    const oData = oSnap.data()!;
    const pData = pSnap.data()!;

    // Never revert an already Captured / Refunded payment!
    if (PAYMENT_STATE_RANK[pData.paymentStatus as PaymentState] >= PAYMENT_STATE_RANK.Captured) {
      return;
    }

    if (oData.inventoryReserved === true && Array.isArray(oData.items)) {
      const prodReads = [];
      for (const it of oData.items) {
        const ref = db.collection('products').doc(String(it.productId));
        const snap = await tx.get(ref);
        if (snap.exists) {
          prodReads.push({
            ref,
            stock: Math.floor(Number(snap.data()!.stock ?? 0)),
            qty: Math.floor(Number(it.quantity) || 0),
          });
        }
      }
      for (const pr of prodReads) {
        tx.update(pr.ref, {
          stock: pr.stock + pr.qty,
          inStock: true,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    tx.update(paymentRef, {
      paymentStatus: targetPaymentStatus,
      verificationStatus: 'Failed',
      failureReason,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(orderRef, {
      paymentStatus: targetPaymentStatus,
      orderStatus: 'Cancelled',
      inventoryReserved: false,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

export interface VerifyPaymentInput {
  userId: string;
  orderId: string;
  paymentId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

/**
 * Task 7: Server-Side Payment Verification
 * - Verifies authenticated order ownership.
 * - Uses ORIGINAL server-stored `razorpayOrderId` for HMAC SHA-256 verification.
 * - Fetches authoritative payment status, amount, currency, and capture state from Razorpay.
 * - Prevents duplicate processing and replay attacks.
 * - Clears ONLY purchased items from `users/{uid}/cart` after confirmation.
 */
export async function verifyPaymentCore(
  db: FirebaseFirestore.Firestore,
  gateway: IRazorpayGateway,
  config: RazorpayServerConfig,
  input: VerifyPaymentInput
): Promise<{
  verified: boolean;
  alreadyVerified: boolean;
  orderId: string;
  paymentId: string;
  paymentStatus: PaymentState;
  orderStatus: string;
}> {
  const { userId, orderId, paymentId, razorpayPaymentId, razorpaySignature } = input;
  if (!userId) throw new Error('UNAUTHENTICATED: Firebase Auth UID is required.');

  await enforceRateLimit(db, `verify_payment_${userId}`, 20, 60_000);

  const paymentRef = db.collection('payments').doc(paymentId);
  const orderRef = db.collection('orders').doc(orderId);
  const [pSnap, oSnap] = await Promise.all([paymentRef.get(), orderRef.get()]);

  if (!pSnap.exists || !oSnap.exists) {
    throw new Error('NOT_FOUND: Payment or order record not found.');
  }

  const pData = pSnap.data()!;
  const oData = oSnap.data()!;

  // 1. Strict ownership verification
  if (pData.userId !== userId || oData.userId !== userId || pData.orderId !== orderId) {
    throw new Error('PERMISSION_DENIED: You do not own this order/payment.');
  }

  // 2. Replay / duplicate verification protection
  if (pData.paymentStatus === 'Captured' && pData.verificationStatus === 'Verified') {
    if (pData.razorpayPaymentId === razorpayPaymentId) {
      return {
        verified: true,
        alreadyVerified: true,
        orderId,
        paymentId,
        paymentStatus: 'Captured',
        orderStatus: String(oData.orderStatus || 'Confirmed'),
      };
    }
    throw new Error('REPLAY_DETECTED: This order was already paid with a different payment reference.');
  }

  const originalServerRzpOrderId = String(pData.razorpayOrderId || '');
  if (!originalServerRzpOrderId) {
    throw new Error('INVALID_STATE: No server Razorpay order ID found for this payment.');
  }

  // 3. Constant-time HMAC SHA-256 signature verification using ORIGINAL server razorpayOrderId
  const signatureOk = verifyPaymentSignature({
    serverRazorpayOrderId: originalServerRzpOrderId,
    razorpayPaymentId,
    providedSignature: razorpaySignature,
    keySecret: config.keySecret,
  });

  if (!signatureOk) {
    await paymentRef.update({
      verificationStatus: 'SignatureMismatch',
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new Error('INVALID_SIGNATURE: Razorpay HMAC SHA-256 signature verification failed.');
  }

  // 4. Authoritative payment fetch from Razorpay API
  const rzpPayment = await gateway.fetchPayment(razorpayPaymentId);
  if (rzpPayment.order_id !== originalServerRzpOrderId) {
    throw new Error('ORDER_MISMATCH: Razorpay payment does not belong to the server order ID.');
  }
  if (Number(rzpPayment.amount) !== Number(pData.amountInPaise)) {
    throw new Error(
      `AMOUNT_MISMATCH: Paid amount (${rzpPayment.amount}) does not match expected (${pData.amountInPaise}).`
    );
  }
  if (String(rzpPayment.currency).toUpperCase() !== String(pData.currency).toUpperCase()) {
    throw new Error(`CURRENCY_MISMATCH: Expected ${pData.currency}, got ${rzpPayment.currency}.`);
  }

  if (rzpPayment.status === 'authorized') {
    await Promise.all([
      paymentRef.update({
        razorpayPaymentId,
        paymentStatus: 'Authorized',
        verificationStatus: 'PendingCapture',
        updatedAt: FieldValue.serverTimestamp(),
      }),
      orderRef.update({
        paymentStatus: 'Authorized',
        updatedAt: FieldValue.serverTimestamp(),
      }),
    ]);
    return {
      verified: false,
      alreadyVerified: false,
      orderId,
      paymentId,
      paymentStatus: 'Authorized',
      orderStatus: 'Pending',
    };
  }

  if (rzpPayment.status !== 'captured') {
    await restoreInventoryAndMarkFailed(db, orderId, paymentId, `RAZORPAY_STATUS_${rzpPayment.status}`);
    throw new Error(`PAYMENT_NOT_CAPTURED: Razorpay reports payment status "${rzpPayment.status}".`);
  }

  // 5. Confirm order atomically & clear ONLY purchased items from user's cart
  await db.runTransaction(async (tx) => {
    const freshPayment = await tx.get(paymentRef);
    if (freshPayment.data()?.paymentStatus === 'Captured') return;

    tx.update(paymentRef, {
      razorpayPaymentId,
      paymentMethod: rzpPayment.method ? String(rzpPayment.method).toUpperCase() : pData.paymentMethod,
      paymentStatus: 'Captured',
      verificationStatus: 'Verified',
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(orderRef, {
      razorpayPaymentId,
      paymentStatus: 'Captured',
      orderStatus: 'Confirmed',
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  // Clear only purchased items (preserve any unrelated items added to cart in parallel)
  if (Array.isArray(oData.items)) {
    const batch = db.batch();
    for (const item of oData.items) {
      const cartItemRef = db.collection('users').doc(userId).collection('cart').doc(String(item.productId));
      const cSnap = await cartItemRef.get();
      if (cSnap.exists) {
        const currentQty = Math.floor(Number(cSnap.data()?.quantity || 0));
        const purchasedQty = Math.floor(Number(item.quantity || 0));
        if (currentQty <= purchasedQty) {
          batch.delete(cartItemRef);
        } else {
          batch.update(cartItemRef, {
            quantity: currentQty - purchasedQty,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }
    await batch.commit();
  }

  return {
    verified: true,
    alreadyVerified: false,
    orderId,
    paymentId,
    paymentStatus: 'Captured',
    orderStatus: 'Confirmed',
  };
}

/**
 * Task 10: Secure Razorpay Webhook Processor
 * - Validates X-Razorpay-Signature against EXACT raw request body bytes.
 * - Deduplicates events via `webhookEvents/{eventId}`.
 * - Enforces monotonic state transitions so out-of-order events never revert confirmed payments.
 */
export async function processWebhookCore(
  db: FirebaseFirestore.Firestore,
  config: RazorpayServerConfig,
  params: {
    rawBody: Buffer | string;
    providedSignature: string;
    eventIdHeader?: string;
  }
): Promise<{ accepted: boolean; duplicate: boolean; eventType: string; action: string }> {
  const sigValid = verifyWebhookSignature({
    rawBody: params.rawBody,
    providedSignature: params.providedSignature,
    webhookSecret: config.webhookSecret,
  });
  if (!sigValid) {
    throw new Error('INVALID_WEBHOOK_SIGNATURE: Webhook HMAC SHA-256 verification failed.');
  }

  const parsed = JSON.parse(
    Buffer.isBuffer(params.rawBody) ? params.rawBody.toString('utf8') : params.rawBody
  );
  const eventType = String(parsed.event || '');
  const eventId = String(
    params.eventIdHeader ||
      parsed.id ||
      `${eventType}_${parsed.created_at || Date.now()}_${parsed.payload?.payment?.entity?.id || 'evt'}`
  );

  // Deduplicate webhook delivery
  const eventRef = db.collection('webhookEvents').doc(eventId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  const alreadyProcessed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    if (snap.exists) return true;
    tx.set(eventRef, {
      eventId,
      eventType,
      receivedAt: FieldValue.serverTimestamp(),
    });
    return false;
  });

  if (alreadyProcessed) {
    return { accepted: true, duplicate: true, eventType, action: 'IGNORED_DUPLICATE_EVENT' };
  }

  const paymentEntity = parsed.payload?.payment?.entity;
  const orderEntity = parsed.payload?.order?.entity;
  const refundEntity = parsed.payload?.refund?.entity;

  const rzpOrderId = String(paymentEntity?.order_id || orderEntity?.id || '');
  const rzpPaymentId = String(paymentEntity?.id || refundEntity?.payment_id || '');

  // Locate QuickMart payment document by razorpayOrderId or razorpayPaymentId
  let paymentSnap: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  if (rzpOrderId) {
    const q = await db.collection('payments').where('razorpayOrderId', '==', rzpOrderId).limit(1).get();
    if (!q.empty) paymentSnap = q.docs[0];
  }
  if (!paymentSnap && rzpPaymentId) {
    const q = await db.collection('payments').where('razorpayPaymentId', '==', rzpPaymentId).limit(1).get();
    if (!q.empty) paymentSnap = q.docs[0];
  }

  if (!paymentSnap) {
    return { accepted: true, duplicate: false, eventType, action: 'PAYMENT_RECORD_NOT_FOUND' };
  }

  const paymentRef = paymentSnap.ref;
  const pData = paymentSnap.data();
  const orderRef = db.collection('orders').doc(String(pData.orderId));
  const currentState = (pData.paymentStatus || 'Pending') as PaymentState;

  if (eventType === 'payment.authorized') {
    if (PAYMENT_STATE_RANK[currentState] >= PAYMENT_STATE_RANK.Captured) {
      return { accepted: true, duplicate: false, eventType, action: 'OUT_OF_ORDER_IGNORED' };
    }
    await Promise.all([
      paymentRef.update({
        razorpayPaymentId: rzpPaymentId || pData.razorpayPaymentId,
        paymentStatus: 'Authorized',
        updatedAt: FieldValue.serverTimestamp(),
      }),
      orderRef.update({ paymentStatus: 'Authorized', updatedAt: FieldValue.serverTimestamp() }),
    ]);
    return { accepted: true, duplicate: false, eventType, action: 'MARKED_AUTHORIZED' };
  }

  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    if (PAYMENT_STATE_RANK[currentState] >= PAYMENT_STATE_RANK.Captured) {
      return { accepted: true, duplicate: false, eventType, action: 'ALREADY_CAPTURED_OR_REFUNDED' };
    }
    await Promise.all([
      paymentRef.update({
        razorpayPaymentId: rzpPaymentId || pData.razorpayPaymentId,
        paymentStatus: 'Captured',
        verificationStatus: 'VerifiedByWebhook',
        updatedAt: FieldValue.serverTimestamp(),
      }),
      orderRef.update({
        razorpayPaymentId: rzpPaymentId || pData.razorpayPaymentId || null,
        paymentStatus: 'Captured',
        orderStatus: 'Confirmed',
        updatedAt: FieldValue.serverTimestamp(),
      }),
    ]);
    return { accepted: true, duplicate: false, eventType, action: 'CONFIRMED_ORDER_AND_CAPTURED' };
  }

  if (eventType === 'payment.failed') {
    if (PAYMENT_STATE_RANK[currentState] >= PAYMENT_STATE_RANK.Captured) {
      return { accepted: true, duplicate: false, eventType, action: 'OUT_OF_ORDER_FAILURE_IGNORED' };
    }
    await restoreInventoryAndMarkFailed(
      db,
      String(pData.orderId),
      String(pData.paymentId),
      String(paymentEntity?.error_description || 'WEBHOOK_PAYMENT_FAILED')
    );
    return { accepted: true, duplicate: false, eventType, action: 'MARKED_FAILED_AND_RESTOCKED' };
  }

  if (eventType === 'refund.processed') {
    const refundAmt = Math.floor(Number(refundEntity?.amount || 0));
    const totalRefunded = Math.min(
      Number(pData.amountInPaise),
      Math.floor(Number(pData.refundedAmountInPaise || 0)) + refundAmt
    );
    const isFull = totalRefunded >= Number(pData.amountInPaise);
    const nextPayStatus: PaymentState = isFull ? 'Refunded' : 'Partially Refunded';

    const batch = db.batch();
    batch.update(paymentRef, {
      paymentStatus: nextPayStatus,
      refundStatus: nextPayStatus,
      refundedAmountInPaise: totalRefunded,
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.update(orderRef, {
      paymentStatus: nextPayStatus,
      orderStatus: isFull ? 'Cancelled' : 'Confirmed',
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (refundEntity?.id) {
      batch.set(
        paymentRef.collection('refunds').doc(String(refundEntity.id)),
        {
          refundId: String(refundEntity.id),
          amountInPaise: refundAmt,
          status: 'Refunded',
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
    await batch.commit();
    return { accepted: true, duplicate: false, eventType, action: isFull ? 'FULL_REFUND_CONFIRMED' : 'PARTIAL_REFUND_CONFIRMED' };
  }

  if (eventType === 'refund.failed') {
    await paymentRef.update({
      refundStatus: 'Failed',
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (refundEntity?.id) {
      await paymentRef.collection('refunds').doc(String(refundEntity.id)).set(
        {
          refundId: String(refundEntity.id),
          status: 'Failed',
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
    return { accepted: true, duplicate: false, eventType, action: 'REFUND_FAILED_RECORDED' };
  }

  return { accepted: true, duplicate: false, eventType, action: 'UNHANDLED_EVENT_ACKED' };
}

/**
 * Task 12: Authorized Full or Partial Refund Initiation
 * - Only authorized admin/backend operations may initiate refunds.
 * - NEVER marks refund as completed (`Refunded`/`Partially Refunded`) until confirmed by Razorpay!
 * - Restores reserved inventory on full refund cancellation when applicable.
 */
export async function initiateRefundCore(
  db: FirebaseFirestore.Firestore,
  gateway: IRazorpayGateway,
  params: {
    isAdminCaller: boolean;
    paymentId: string;
    amountInPaise?: number; // omit for full refund
    reason: string;
    restoreInventory?: boolean;
  }
): Promise<{
  refundId: string;
  amountInPaise: number;
  refundStatus: RefundState;
  inventoryRestored: boolean;
}> {
  if (!params.isAdminCaller) {
    throw new Error('PERMISSION_DENIED: Only authorized backend/admin operations can initiate refunds.');
  }

  const paymentRef = db.collection('payments').doc(params.paymentId);
  const pSnap = await paymentRef.get();
  if (!pSnap.exists) throw new Error('NOT_FOUND: Payment record not found.');
  const pData = pSnap.data()!;

  if (!['Captured', 'Partially Refunded'].includes(pData.paymentStatus)) {
    throw new Error(`INVALID_STATE: Cannot refund payment in status "${pData.paymentStatus}".`);
  }
  if (!pData.razorpayPaymentId) {
    throw new Error('INVALID_STATE: Missing Razorpay payment ID.');
  }

  const alreadyRefunded = Math.floor(Number(pData.refundedAmountInPaise || 0));
  const remainingRefundable = Math.max(0, Number(pData.amountInPaise) - alreadyRefunded);
  const requestedAmount =
    typeof params.amountInPaise === 'number' && params.amountInPaise > 0
      ? Math.round(params.amountInPaise)
      : remainingRefundable;

  if (requestedAmount <= 0 || requestedAmount > remainingRefundable) {
    throw new Error(
      `INVALID_REFUND_AMOUNT: Requested ${requestedAmount} paise exceeds remaining refundable ${remainingRefundable} paise.`
    );
  }

  // Call Razorpay Refunds API
  const rzpRefund = await gateway.createRefund({
    razorpayPaymentId: String(pData.razorpayPaymentId),
    amountInPaise: requestedAmount,
    notes: {
      quickmartOrderId: String(pData.orderId),
      reason: String(params.reason || '').slice(0, 200),
    },
  });

  // Never mark completed until confirmed by Razorpay (`status === 'processed'`)
  const confirmedByRazorpay = rzpRefund.status === 'processed';
  const nextRefundedTotal = confirmedByRazorpay ? alreadyRefunded + requestedAmount : alreadyRefunded;
  const isFullConfirmed = confirmedByRazorpay && nextRefundedTotal >= Number(pData.amountInPaise);

  const nextRefundStatus: RefundState = confirmedByRazorpay
    ? isFullConfirmed
      ? 'Refunded'
      : 'Partially Refunded'
    : 'Processing';

  await paymentRef.collection('refunds').doc(rzpRefund.id).set({
    refundId: rzpRefund.id,
    paymentId: params.paymentId,
    orderId: pData.orderId,
    amountInPaise: requestedAmount,
    reason: String(params.reason || ''),
    status: nextRefundStatus,
    razorpayStatus: rzpRefund.status,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const paymentUpdate: Record<string, unknown> = {
    refundStatus: nextRefundStatus,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (confirmedByRazorpay) {
    paymentUpdate.paymentStatus = nextRefundStatus;
    paymentUpdate.refundedAmountInPaise = nextRefundedTotal;
  }
  await paymentRef.update(paymentUpdate);

  // Restore inventory on full cancellation if applicable and still reserved
  let inventoryRestored = false;
  if (params.restoreInventory !== false && requestedAmount === Number(pData.amountInPaise)) {
    const orderRef = db.collection('orders').doc(String(pData.orderId));
    await db.runTransaction(async (tx) => {
      const oSnap = await tx.get(orderRef);
      if (!oSnap.exists) return;
      const oData = oSnap.data()!;
      if (oData.inventoryReserved === true && Array.isArray(oData.items)) {
        const reads = [];
        for (const it of oData.items) {
          const ref = db.collection('products').doc(String(it.productId));
          const snap = await tx.get(ref);
          if (snap.exists) {
            reads.push({
              ref,
              stock: Math.floor(Number(snap.data()!.stock ?? 0)),
              qty: Math.floor(Number(it.quantity) || 0),
            });
          }
        }
        for (const r of reads) {
          tx.update(r.ref, {
            stock: r.stock + r.qty,
            inStock: true,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        tx.update(orderRef, {
          orderStatus: 'Cancelled',
          paymentStatus: confirmedByRazorpay ? nextRefundStatus : oData.paymentStatus,
          inventoryReserved: false,
          updatedAt: FieldValue.serverTimestamp(),
        });
        inventoryRestored = true;
      }
    });
  }

  return {
    refundId: rzpRefund.id,
    amountInPaise: requestedAmount,
    refundStatus: nextRefundStatus,
    inventoryRestored,
  };
}
