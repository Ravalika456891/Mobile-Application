import { Firestore, FieldValue } from 'firebase-admin/firestore';

export const ALLOWED_HOUSEHOLD_SIZES = ['1', '2', '3-4', '5+'] as const;
export const ALLOWED_REMINDER_WINDOWS = [1, 3, 7, 15, 30, 'custom'] as const;
export const ALLOWED_HEALTHY_COLLECTIONS = [
  'high-protein',
  'low-calorie',
  'low-sugar',
  'high-fibre',
  'vegetarian',
  'vegan',
  'gluten-free',
  'plant-based',
  'organic',
  'whole-grains',
  'no-added-sugar',
] as const;

export const toPaiseServer = (rupees: number | string | undefined | null): number => {
  const num = Number(rupees);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
};

export const isValidIsoDateServer = (dateStr?: string | null): boolean => {
  if (!dateStr) return false;
  const trimmed = String(dateStr).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === trimmed;
};

export const sanitizeQtyServer = (qty: number): number => {
  if (!Number.isFinite(qty) || qty < 0) return 0;
  return Math.round(qty * 100) / 100;
};

// ============================================================
// 1. SMART BUDGET SHOPPING — CUSTOMER PREFERENCES
// ============================================================
export interface SaveBudgetPreferenceInput {
  budgetRupees: number;
  selectedCategories?: string[];
  householdSize?: string;
  requiredProductIds?: string[];
  preferredBrands?: string[];
}

export const saveBudgetPreferenceCore = async (
  db: Firestore,
  userId: string,
  input: SaveBudgetPreferenceInput
) => {
  const budget = Number(input.budgetRupees);
  if (!Number.isFinite(budget) || budget <= 0 || budget > 100000) {
    throw new Error('Budget must be between ₹1 and ₹1,00,000.');
  }
  const householdSize = ALLOWED_HOUSEHOLD_SIZES.includes(input.householdSize as any)
    ? input.householdSize
    : '2';

  const payload = {
    customerId: userId,
    budgetRupees: Math.round(budget),
    selectedCategories: Array.isArray(input.selectedCategories)
      ? input.selectedCategories.map(String).slice(0, 20)
      : [],
    householdSize,
    requiredProductIds: Array.isArray(input.requiredProductIds)
      ? input.requiredProductIds.map(String).slice(0, 30)
      : [],
    preferredBrands: Array.isArray(input.preferredBrands)
      ? input.preferredBrands.map(String).slice(0, 20)
      : [],
    updatedAt: FieldValue.serverTimestamp(),
  };

  await db
    .collection('users')
    .doc(userId)
    .collection('smartPreferences')
    .doc('budget')
    .set(payload, { merge: true });

  return { success: true, preference: { ...payload, updatedAt: new Date().toISOString() } };
};

export const getBudgetPreferenceCore = async (db: Firestore, userId: string) => {
  const snap = await db
    .collection('users')
    .doc(userId)
    .collection('smartPreferences')
    .doc('budget')
    .get();
  return snap.exists ? { success: true, preference: snap.data() } : { success: true, preference: null };
};

// ============================================================
// 2. MY KITCHEN — INVENTORY & CONSUMPTION HISTORY
// ============================================================
export interface UpsertKitchenItemInput {
  id?: string;
  productId?: string;
  productName: string;
  productImage?: string;
  category: string;
  brand?: string;
  purchasedQuantity: number;
  availableQuantity: number;
  unit?: string;
  purchaseDate?: string;
  expiryDate?: string;
  expirySource?: 'manufacturer_use_by' | 'best_before' | 'customer_estimate' | 'unknown';
  minStockThreshold?: number;
  storageLocation?: string;
  batchNumber?: string;
  sourceOrderId?: string;
  purchasedOutsideQuickMart?: boolean;
}

export const upsertKitchenInventoryItemCore = async (
  db: Firestore,
  userId: string,
  input: UpsertKitchenItemInput
) => {
  const productName = String(input.productName || '').trim();
  if (productName.length < 1 || productName.length > 150) {
    throw new Error('Product name must be between 1 and 150 characters.');
  }

  const purchasedQuantity = sanitizeQtyServer(Number(input.purchasedQuantity));
  const availableQuantity = sanitizeQtyServer(Number(input.availableQuantity));
  if (purchasedQuantity <= 0) {
    throw new Error('Purchased quantity must be greater than 0.');
  }

  const expiryDate = input.expiryDate ? String(input.expiryDate).trim() : '';
  if (expiryDate && !isValidIsoDateServer(expiryDate)) {
    throw new Error('Expiry date must be a valid YYYY-MM-DD date.');
  }

  const invCol = db.collection('users').doc(userId).collection('kitchenInventory');

  // Prevent duplicate order imports for the same (sourceOrderId, productId)
  if (!input.id && input.sourceOrderId && input.productId) {
    const dupSnap = await invCol
      .where('sourceOrderId', '==', String(input.sourceOrderId))
      .where('productId', '==', String(input.productId))
      .limit(1)
      .get();
    if (!dupSnap.empty) {
      throw new Error('This product from the selected order has already been imported into My Kitchen.');
    }
  }

  const docRef = input.id ? invCol.doc(String(input.id)) : invCol.doc();
  const todayIso = new Date().toISOString().slice(0, 10);
  const purchaseDate = isValidIsoDateServer(input.purchaseDate)
    ? String(input.purchaseDate).trim()
    : todayIso;

  const record = {
    id: docRef.id,
    customerId: userId,
    productId: input.productId ? String(input.productId) : null,
    productName,
    productImage: input.productImage ? String(input.productImage) : null,
    category: String(input.category || 'other-household'),
    brand: input.brand ? String(input.brand).trim() : null,
    purchasedQuantity,
    availableQuantity,
    unit: String(input.unit || 'pack'),
    purchaseDate,
    expiryDate: expiryDate || null,
    expirySource: expiryDate ? input.expirySource || 'customer_estimate' : 'unknown',
    minStockThreshold: sanitizeQtyServer(Number(input.minStockThreshold ?? 1)),
    storageLocation: String(input.storageLocation || 'Pantry'),
    batchNumber: input.batchNumber ? String(input.batchNumber).trim() : null,
    sourceOrderId: input.sourceOrderId ? String(input.sourceOrderId) : null,
    purchasedOutsideQuickMart: Boolean(input.purchasedOutsideQuickMart),
    lastUpdatedAt: FieldValue.serverTimestamp(),
  };

  await docRef.set(record, { merge: true });
  return { success: true, item: { ...record, lastUpdatedAt: new Date().toISOString() } };
};

export const recordKitchenConsumptionCore = async (
  db: Firestore,
  userId: string,
  input: {
    inventoryItemId: string;
    deltaQuantity: number;
    reason: 'consumed' | 'discarded' | 'restocked' | 'manual_adjustment';
  }
) => {
  const itemRef = db
    .collection('users')
    .doc(userId)
    .collection('kitchenInventory')
    .doc(String(input.inventoryItemId || ''));

  const delta = Number(input.deltaQuantity);
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error('Delta quantity must be a non-zero number.');
  }

  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(itemRef);
    if (!snap.exists) {
      throw new Error('Kitchen inventory item not found.');
    }
    const data = snap.data() as any;
    const currentAvail = sanitizeQtyServer(Number(data.availableQuantity || 0));
    const nextAvail = sanitizeQtyServer(currentAvail + delta);

    tx.update(itemRef, {
      availableQuantity: nextAvail,
      lastUpdatedAt: FieldValue.serverTimestamp(),
    });

    const logRef = db
      .collection('users')
      .doc(userId)
      .collection('kitchenConsumptionHistory')
      .doc();

    tx.set(logRef, {
      id: logRef.id,
      inventoryItemId: itemRef.id,
      customerId: userId,
      productName: String(data.productName || ''),
      deltaQuantity: delta,
      resultingQuantity: nextAvail,
      reason: input.reason || (delta < 0 ? 'consumed' : 'restocked'),
      recordedAt: FieldValue.serverTimestamp(),
    });

    return { success: true, inventoryItemId: itemRef.id, availableQuantity: nextAvail };
  });
};

export const deleteKitchenInventoryItemCore = async (
  db: Firestore,
  userId: string,
  itemId: string
) => {
  if (!itemId) throw new Error('Item ID is required.');
  await db.collection('users').doc(userId).collection('kitchenInventory').doc(String(itemId)).delete();
  return { success: true, deletedId: String(itemId) };
};

// ============================================================
// 3. EXPIRY REMINDER & DIETARY PREFERENCES
// ============================================================
export const saveExpiryReminderPrefCore = async (
  db: Firestore,
  userId: string,
  input: { windowOption: number | 'custom'; customReminderDate?: string }
) => {
  if (!ALLOWED_REMINDER_WINDOWS.includes(input.windowOption as any)) {
    throw new Error('Invalid reminder window option.');
  }
  const customDate = input.customReminderDate ? String(input.customReminderDate).trim() : '';
  if (input.windowOption === 'custom' && customDate && !isValidIsoDateServer(customDate)) {
    throw new Error('Custom reminder date must be YYYY-MM-DD.');
  }
  const payload = {
    customerId: userId,
    windowOption: input.windowOption,
    customReminderDate: customDate || null,
    updatedAt: FieldValue.serverTimestamp(),
  };
  await db
    .collection('users')
    .doc(userId)
    .collection('smartPreferences')
    .doc('expiryReminders')
    .set(payload, { merge: true });
  return { success: true, preference: { ...payload, updatedAt: new Date().toISOString() } };
};

export const saveDietaryPreferencesCore = async (
  db: Firestore,
  userId: string,
  input: { preferredCollections: string[]; avoidAllergens?: string[] }
) => {
  const validCols = (Array.isArray(input.preferredCollections) ? input.preferredCollections : [])
    .map(String)
    .filter((c) => ALLOWED_HEALTHY_COLLECTIONS.includes(c as any));

  const payload = {
    customerId: userId,
    preferredCollections: Array.from(new Set(validCols)),
    avoidAllergens: Array.isArray(input.avoidAllergens)
      ? input.avoidAllergens.map(String).slice(0, 20)
      : [],
    updatedAt: FieldValue.serverTimestamp(),
  };
  await db
    .collection('users')
    .doc(userId)
    .collection('smartPreferences')
    .doc('dietary')
    .set(payload, { merge: true });
  return { success: true, preference: { ...payload, updatedAt: new Date().toISOString() } };
};

// ============================================================
// 4. SMART REORDER — AUTHORITATIVE SERVER VALIDATION
// ============================================================
export const validateSmartReorderCore = async (
  db: Firestore,
  userId: string,
  items: { productId: string; quantity: number; previousPriceRupees?: number }[]
) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('At least one reorder item is required.');
  }

  const validItems: {
    productId: string;
    name: string;
    quantity: number;
    currentPriceRupees: number;
    previousPriceRupees: number;
    priceChanged: boolean;
  }[] = [];
  const skippedUnavailable: { productId: string; reason: 'discontinued' | 'out_of_stock' | 'rx_restricted' }[] = [];
  const seen = new Set<string>();

  for (const req of items.slice(0, 50)) {
    const pid = String(req.productId || '').trim();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);

    const snap = await db.collection('products').doc(pid).get();
    if (!snap.exists) {
      skippedUnavailable.push({ productId: pid, reason: 'discontinued' });
      continue;
    }
    const prod = snap.data() as any;
    if (prod.prescriptionRequired || prod.isPrescriptionRequired || prod.category === 'pharmacy-healthcare') {
      skippedUnavailable.push({ productId: pid, reason: 'rx_restricted' });
      continue;
    }
    const stock = Number(prod.stockCount ?? prod.stock ?? 0);
    if (prod.inStock === false || stock <= 0) {
      skippedUnavailable.push({ productId: pid, reason: 'out_of_stock' });
      continue;
    }

    const safeQty = Math.max(1, Math.min(Math.round(Number(req.quantity || 1)), stock, 99));
    const currentPrice = Number(prod.price || 0);
    const prevPrice = Number(req.previousPriceRupees || currentPrice);

    validItems.push({
      productId: pid,
      name: String(prod.name || pid),
      quantity: safeQty,
      currentPriceRupees: currentPrice,
      previousPriceRupees: prevPrice,
      priceChanged: prevPrice > 0 && currentPrice !== prevPrice,
    });
  }

  return {
    success: true,
    userId,
    validItems,
    skippedUnavailable,
  };
};

// ============================================================
// 5. SMART COUPON SELECTION — SERVER-SIDE BEST COUPON ENGINE
// ============================================================
export interface ServerCouponEvalResult {
  code: string;
  description: string;
  eligible: boolean;
  discountPaise: number;
  finalPayablePaise: number;
  reason?: string;
}

export const evaluateBestCouponPure = (params: {
  coupons: any[];
  cartLines: { productId: string; category: string; brand?: string; unitPricePaise: number; quantity: number }[];
  deliveryFeePaise: number;
  handlingFeePaise?: number;
  taxPaise?: number;
  completedOrderCount?: number;
  paymentMethod?: string;
  now?: Date;
}): {
  bestCoupon: ServerCouponEvalResult | null;
  eligibleCoupons: ServerCouponEvalResult[];
  ineligibleCoupons: ServerCouponEvalResult[];
} => {
  const now = params.now || new Date();
  const itemSubtotalPaise = params.cartLines.reduce(
    (sum, line) => sum + Math.max(0, Math.round(line.unitPricePaise)) * Math.max(0, Math.round(line.quantity)),
    0
  );
  const basePayablePaise =
    itemSubtotalPaise +
    Math.max(0, Math.round(params.deliveryFeePaise || 0)) +
    Math.max(0, Math.round(params.handlingFeePaise || 0)) +
    Math.max(0, Math.round(params.taxPaise || 0));

  const eligibleCoupons: ServerCouponEvalResult[] = [];
  const ineligibleCoupons: ServerCouponEvalResult[] = [];
  const seen = new Set<string>();

  for (const c of params.coupons || []) {
    const code = String(c?.code || '').trim().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const description = String(c.description || '');

    if (!c.isActive) {
      ineligibleCoupons.push({ code, description, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: 'Coupon is inactive' });
      continue;
    }

    const expRaw = c.expiresAt || c.expiryDate;
    if (expRaw) {
      const exp = new Date(expRaw);
      if (!Number.isNaN(exp.getTime()) && exp.getTime() < now.getTime()) {
        ineligibleCoupons.push({ code, description, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: `Expired on ${exp.toISOString().slice(0, 10)}` });
        continue;
      }
    }

    if (c.firstOrderOnly && (params.completedOrderCount || 0) > 0) {
      ineligibleCoupons.push({ code, description, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: 'First order only' });
      continue;
    }

    const allowedPayments: string[] | undefined = c.applicablePaymentMethods;
    if (
      allowedPayments &&
      allowedPayments.length > 0 &&
      params.paymentMethod &&
      !allowedPayments.map((p) => p.toLowerCase()).includes(params.paymentMethod.toLowerCase())
    ) {
      ineligibleCoupons.push({ code, description, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: `Valid only with ${allowedPayments.join(' / ')}` });
      continue;
    }

    let eligibleSubtotalPaise = itemSubtotalPaise;
    const hasScope =
      (Array.isArray(c.applicableCategories) && c.applicableCategories.length > 0) ||
      (Array.isArray(c.applicableProducts) && c.applicableProducts.length > 0) ||
      (Array.isArray(c.applicableBrands) && c.applicableBrands.length > 0);

    if (hasScope) {
      eligibleSubtotalPaise = params.cartLines
        .filter((line) => {
          const catOk = !c.applicableCategories?.length || c.applicableCategories.includes(line.category);
          const prodOk = !c.applicableProducts?.length || c.applicableProducts.includes(line.productId);
          const brandOk =
            !c.applicableBrands?.length ||
            (line.brand && c.applicableBrands.map((b: string) => b.toLowerCase()).includes(line.brand.toLowerCase()));
          return catOk && prodOk && brandOk;
        })
        .reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0);

      if (eligibleSubtotalPaise <= 0) {
        ineligibleCoupons.push({ code, description, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: 'No eligible items in cart' });
        continue;
      }
    }

    const minOrderPaise = toPaiseServer(c.minOrderValue || 0);
    if (eligibleSubtotalPaise < minOrderPaise) {
      ineligibleCoupons.push({
        code,
        description,
        eligible: false,
        discountPaise: 0,
        finalPayablePaise: basePayablePaise,
        reason: `Minimum order ₹${Math.round(minOrderPaise / 100)} required`,
      });
      continue;
    }

    let discountPaise = 0;
    const isFreeDel = c.discountType === 'free_delivery' || /freedel/i.test(code);
    if (isFreeDel) {
      discountPaise = Math.max(0, Math.round(params.deliveryFeePaise || 0));
    } else if (c.discountType === 'percentage') {
      discountPaise = Math.round((eligibleSubtotalPaise * Number(c.discountValue || 0)) / 100);
      if (c.maxDiscount && Number(c.maxDiscount) > 0) {
        discountPaise = Math.min(discountPaise, toPaiseServer(c.maxDiscount));
      }
    } else {
      discountPaise = toPaiseServer(c.discountValue || 0);
    }

    if (!isFreeDel) {
      discountPaise = Math.min(discountPaise, eligibleSubtotalPaise);
    }

    if (discountPaise <= 0) {
      ineligibleCoupons.push({ code, description, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: 'No savings on current cart' });
      continue;
    }

    eligibleCoupons.push({
      code,
      description,
      eligible: true,
      discountPaise,
      finalPayablePaise: Math.max(0, basePayablePaise - discountPaise),
    });
  }

  eligibleCoupons.sort((a, b) =>
    b.discountPaise !== a.discountPaise
      ? b.discountPaise - a.discountPaise
      : a.finalPayablePaise - b.finalPayablePaise
  );

  return {
    bestCoupon: eligibleCoupons[0] || null,
    eligibleCoupons,
    ineligibleCoupons,
  };
};

export const evaluateBestCouponServerCore = async (
  db: Firestore,
  userId: string,
  input: {
    items: { productId: string; quantity: number }[];
    deliveryFeePaise?: number;
    handlingFeePaise?: number;
    taxPaise?: number;
    paymentMethod?: string;
  }
) => {
  const cartLines: { productId: string; category: string; brand?: string; unitPricePaise: number; quantity: number }[] = [];

  for (const req of (input.items || []).slice(0, 100)) {
    const pid = String(req.productId || '').trim();
    if (!pid) continue;
    const snap = await db.collection('products').doc(pid).get();
    if (!snap.exists) continue;
    const p = snap.data() as any;
    const qty = Math.max(1, Math.min(Math.round(Number(req.quantity || 1)), 99));
    cartLines.push({
      productId: pid,
      category: String(p.category || ''),
      brand: p.brand ? String(p.brand) : undefined,
      unitPricePaise: toPaiseServer(p.price),
      quantity: qty,
    });
  }

  const [couponsSnap, ordersSnap] = await Promise.all([
    db.collection('coupons').get(),
    db.collection('orders').where('userId', '==', userId).where('status', '==', 'DELIVERED').limit(1).get(),
  ]);

  const coupons = couponsSnap.docs.map((d) => ({ code: d.id, ...d.data() }));
  const result = evaluateBestCouponPure({
    coupons,
    cartLines,
    deliveryFeePaise: Number(input.deliveryFeePaise || 0),
    handlingFeePaise: Number(input.handlingFeePaise || 0),
    taxPaise: Number(input.taxPaise || 0),
    completedOrderCount: ordersSnap.size,
    paymentMethod: input.paymentMethod,
  });

  return {
    success: true,
    validatedBy: 'trusted-backend',
    ...result,
  };
};
