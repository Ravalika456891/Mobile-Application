/**
 * QuickMart Trusted Backend Order, Coupon & Inventory Engine (Phase 6 — Tasks 5, 7, 8, 9, 12)
 *
 * Designed for:
 * - Local Firebase Firestore Emulator testing (zero billing, Spark-compatible)
 * - Drop-in trusted Cloud Functions / Node.js backend handler when approved for deployment
 *
 * Enforces:
 * - Server-side integer-paise pricing from authoritative `products/{productId}` documents
 * - Atomic Firestore transactions for inventory validation, stock reservation, and cancellation restock
 * - Idempotency keys (`orderIdempotency/{key}`) preventing duplicate orders & double stock deduction
 * - Coupon eligibility (active, non-expired, usage limit, min order value, fixed/percentage cap)
 * - Rejection of negative stock, out-of-stock products, and disabled online payment simulations
 */

const path = require('path');
const fs = require('fs');

const billingConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../src/data/billingConfig.json'), 'utf8')
);
const serviceabilityConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../src/data/serviceabilityConfig.json'), 'utf8')
);

const toPaise = (rupees) => {
  const n = Number(rupees);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
};
const fromPaise = (paise) => Math.round(paise) / 100;

const CANCELLABLE_STATUSES = ['Pending', 'Confirmed', 'Preparing'];

/**
 * Validate a coupon inside a trusted server context (optional transaction).
 */
async function validateCouponTrusted(db, { code, subtotalPaise, nowMs = Date.now(), transaction = null }) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    return { valid: false, discountPaise: 0, reason: 'Coupon code is required.' };
  }

  const ref = db.collection('coupons').doc(normalizedCode);
  const snap = transaction ? await transaction.get(ref) : await ref.get();
  if (!snap.exists) {
    return { valid: false, discountPaise: 0, reason: `Coupon "${normalizedCode}" does not exist.` };
  }

  const coupon = snap.data();
  if (!coupon.isActive) {
    return { valid: false, discountPaise: 0, reason: `Coupon "${normalizedCode}" is inactive.` };
  }

  const expiryMs = Date.parse(coupon.expiryDate);
  if (Number.isFinite(expiryMs) && nowMs > expiryMs) {
    return { valid: false, discountPaise: 0, reason: `Coupon "${normalizedCode}" has expired.` };
  }

  const usageLimit = Number(coupon.usageLimit || 0);
  const usedCount = Number(coupon.usedCount || 0);
  if (usageLimit > 0 && usedCount >= usageLimit) {
    return { valid: false, discountPaise: 0, reason: `Coupon "${normalizedCode}" usage limit exceeded.` };
  }

  const minOrderPaise = toPaise(coupon.minOrderValue || 0);
  if (subtotalPaise < minOrderPaise) {
    return {
      valid: false,
      discountPaise: 0,
      reason: `Minimum order value of ₹${fromPaise(minOrderPaise)} required for ${normalizedCode}.`,
    };
  }

  let discountPaise =
    coupon.discountType === 'fixed'
      ? toPaise(coupon.discountValue)
      : Math.round((subtotalPaise * Number(coupon.discountValue || 0)) / 100);

  const maxDiscountPaise = toPaise(coupon.maxDiscount || 0);
  if (maxDiscountPaise > 0) {
    discountPaise = Math.min(discountPaise, maxDiscountPaise);
  }
  discountPaise = Math.max(0, Math.min(discountPaise, subtotalPaise));

  return { valid: true, discountPaise, coupon, couponRef: ref };
}

/**
 * Atomically create an order with server-verified pricing, coupon validation,
 * idempotency protection, and Firestore transaction stock reservation.
 */
async function createOrderTrusted(db, FieldValue, payload) {
  const {
    userId,
    items,
    addressSnapshot,
    couponCode = null,
    paymentMethod = 'COD',
    deliveryInstructions = '',
    idempotencyKey,
  } = payload || {};

  if (!userId || typeof userId !== 'string') {
    throw new Error('UNAUTHENTICATED: Valid userId is required.');
  }
  if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) {
    throw new Error('INVALID_ARGUMENT: A unique idempotencyKey is required.');
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('INVALID_ARGUMENT: Order must contain at least one item.');
  }
  if (!addressSnapshot || !/^[1-9][0-9]{5}$/.test(String(addressSnapshot.postalCode || ''))) {
    throw new Error('INVALID_ARGUMENT: A valid delivery address with 6-digit Indian PIN is required.');
  }

  // Payment method guard: never simulate online payments
  if (paymentMethod !== 'COD') {
    throw new Error(
      `PAYMENT_METHOD_DISABLED: "${paymentMethod}" is disabled until secure payment gateway integration is completed.`
    );
  }

  // Delivery serviceability check
  const matchedZone = (serviceabilityConfig.serviceableZones || []).find(
    (z) => z.postalCode === String(addressSnapshot.postalCode) && z.isSupported
  );
  if (!matchedZone) {
    throw new Error(`UNSERVICEABLE_LOCATION: PIN ${addressSnapshot.postalCode} is not serviceable.`);
  }

  // Deduplicate requested items by productId
  const qtyByProductId = new Map();
  for (const raw of items) {
    const pid = String(raw.productId || '').trim();
    const qty = Math.floor(Number(raw.quantity) || 0);
    if (!pid || qty <= 0 || qty > billingConfig.maxQuantityPerItem) {
      throw new Error(`INVALID_ITEM: Invalid productId or quantity for "${pid}".`);
    }
    qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
  }

  const idemRef = db.collection('orderIdempotency').doc(`${userId}_${idempotencyKey}`);

  return db.runTransaction(async (tx) => {
    // 1. Idempotency check inside transaction
    const idemSnap = await tx.get(idemRef);
    if (idemSnap.exists) {
      const existingOrderId = idemSnap.data().orderId;
      const existingOrderSnap = await tx.get(db.collection('orders').doc(existingOrderId));
      if (existingOrderSnap.exists) {
        return { duplicate: true, order: existingOrderSnap.data() };
      }
    }

    // 2. Read all products atomically & validate stock
    const productReads = [];
    for (const [productId, quantity] of qtyByProductId.entries()) {
      const prodRef = db.collection('products').doc(productId);
      const prodSnap = await tx.get(prodRef);
      if (!prodSnap.exists) {
        throw new Error(`PRODUCT_NOT_FOUND: Product "${productId}" does not exist.`);
      }
      const pData = prodSnap.data();
      const currentStock = Math.floor(Number(pData.stock ?? pData.stockCount ?? 0));
      const isInStock = pData.inStock !== false && currentStock > 0;
      if (!isInStock || currentStock < quantity) {
        throw new Error(
          `INSUFFICIENT_STOCK: "${pData.name || productId}" has only ${currentStock} available (requested ${quantity}).`
        );
      }
      productReads.push({ prodRef, productId, pData, currentStock, quantity });
    }

    // 3. Server-authoritative integer-paise calculation (ignores any client-submitted prices!)
    let subtotalPaise = 0;
    const itemSnapshots = productReads.map(({ productId, pData, quantity }) => {
      const unitPricePaise = toPaise(pData.price);
      const lineTotalPaise = unitPricePaise * quantity;
      subtotalPaise += lineTotalPaise;
      return {
        productId,
        productName: String(pData.name || productId),
        unit: String(pData.unit || pData.weightOrSize || '1 unit'),
        quantity,
        unitPricePaise,
        unitPrice: fromPaise(unitPricePaise),
        lineTotalPaise,
        lineTotal: fromPaise(lineTotalPaise),
        image: String(pData.image || ''),
      };
    });

    // 4. Optional trusted coupon validation
    let discountPaise = 0;
    let appliedCouponRef = null;
    let appliedCouponCode = null;
    if (couponCode) {
      const couponEval = await validateCouponTrusted(db, {
        code: couponCode,
        subtotalPaise,
        transaction: tx,
      });
      if (!couponEval.valid) {
        throw new Error(`COUPON_INVALID: ${couponEval.reason}`);
      }
      discountPaise = couponEval.discountPaise;
      appliedCouponRef = couponEval.couponRef;
      appliedCouponCode = couponEval.coupon.code;
    }

    const taxableBasePaise = Math.max(0, subtotalPaise - discountPaise);
    const freeThresholdPaise = toPaise(matchedZone.freeDeliveryThreshold ?? 299);
    const zoneFeePaise = toPaise(matchedZone.deliveryFee ?? 25);
    const deliveryFeePaise = subtotalPaise >= freeThresholdPaise ? 0 : zoneFeePaise;
    const handlingFeePaise =
      subtotalPaise >= billingConfig.handlingFeeWaiverThresholdPaise
        ? 0
        : billingConfig.handlingFeePaise;
    const taxPaise = Math.round((taxableBasePaise * billingConfig.taxRateBps) / 10000);
    const totalAmountPaise = Math.max(
      0,
      taxableBasePaise + deliveryFeePaise + handlingFeePaise + taxPaise
    );

    const orderId = `QM-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const orderRef = db.collection('orders').doc(orderId);

    const orderDoc = {
      orderId,
      userId,
      items: itemSnapshots,
      addressSnapshot,
      subtotal: fromPaise(subtotalPaise),
      discount: fromPaise(discountPaise),
      deliveryFee: fromPaise(deliveryFeePaise),
      handlingFee: fromPaise(handlingFeePaise),
      tax: fromPaise(taxPaise),
      totalAmount: fromPaise(totalAmountPaise),
      currency: billingConfig.currency,
      paymentMethod: 'COD',
      paymentStatus: 'COD_Simulated_Dev',
      orderStatus: 'Pending',
      deliveryInstructions: String(deliveryInstructions || '').slice(0, 250),
      couponCode: appliedCouponCode,
      idempotencyKey,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    // 5. Commit atomic writes: decrement stock, increment coupon usage, write order & idempotency record
    for (const { prodRef, currentStock, quantity } of productReads) {
      const nextStock = currentStock - quantity;
      if (nextStock < 0) {
        throw new Error('NEGATIVE_INVENTORY_PREVENTED');
      }
      tx.update(prodRef, {
        stock: nextStock,
        inStock: nextStock > 0,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    if (appliedCouponRef) {
      tx.update(appliedCouponRef, {
        usedCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(orderRef, orderDoc);
    tx.set(idemRef, {
      orderId,
      userId,
      idempotencyKey,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { duplicate: false, order: orderDoc };
  });
}

/**
 * Atomically cancel an eligible order and restore reserved inventory.
 */
async function cancelOrderTrusted(db, FieldValue, { userId, orderId, reason = '' }) {
  const orderRef = db.collection('orders').doc(orderId);

  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new Error(`ORDER_NOT_FOUND: Order "${orderId}" does not exist.`);
    }
    const order = orderSnap.data();
    if (order.userId !== userId) {
      throw new Error('PERMISSION_DENIED: You cannot cancel another customer’s order.');
    }
    if (!CANCELLABLE_STATUSES.includes(order.orderStatus)) {
      throw new Error(
        `NOT_CANCELLABLE: Order in status "${order.orderStatus}" cannot be cancelled.`
      );
    }

    const items = Array.isArray(order.items) ? order.items : [];
    const prodReads = [];
    for (const it of items) {
      const prodRef = db.collection('products').doc(String(it.productId));
      const prodSnap = await tx.get(prodRef);
      if (prodSnap.exists) {
        prodReads.push({
          prodRef,
          currentStock: Math.floor(Number(prodSnap.data().stock ?? 0)),
          qty: Math.floor(Number(it.quantity) || 0),
        });
      }
    }

    for (const { prodRef, currentStock, qty } of prodReads) {
      if (qty > 0) {
        tx.update(prodRef, {
          stock: currentStock + qty,
          inStock: true,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    tx.update(orderRef, {
      orderStatus: 'Cancelled',
      cancellationReason: String(reason || '').slice(0, 200),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { cancelled: true, orderId, restoredItems: prodReads.length };
  });
}

module.exports = {
  validateCouponTrusted,
  createOrderTrusted,
  cancelOrderTrusted,
};
