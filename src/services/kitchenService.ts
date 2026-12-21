import { Product, Order } from '../types';

export type KitchenCategoryId =
  | 'fruits-vegetables'
  | 'milk-dairy'
  | 'rice-atta-grains'
  | 'dals-pulses'
  | 'cooking-oils-ghee'
  | 'masala-spices'
  | 'snacks-beverages'
  | 'frozen-foods'
  | 'dry-fruits-nuts'
  | 'household-essentials'
  | 'personal-care'
  | 'other-household';

export interface KitchenCategoryMeta {
  id: KitchenCategoryId;
  label: string;
}

export const KITCHEN_CATEGORIES: KitchenCategoryMeta[] = [
  { id: 'fruits-vegetables', label: 'Fruits & Vegetables' },
  { id: 'milk-dairy', label: 'Milk & Dairy' },
  { id: 'rice-atta-grains', label: 'Rice, Atta & Grains' },
  { id: 'dals-pulses', label: 'Dals & Pulses' },
  { id: 'cooking-oils-ghee', label: 'Cooking Oils & Ghee' },
  { id: 'masala-spices', label: 'Masala & Spices' },
  { id: 'snacks-beverages', label: 'Snacks & Beverages' },
  { id: 'frozen-foods', label: 'Frozen Foods' },
  { id: 'dry-fruits-nuts', label: 'Dry Fruits & Nuts' },
  { id: 'household-essentials', label: 'Household Essentials' },
  { id: 'personal-care', label: 'Personal Care' },
  { id: 'other-household', label: 'Other Household' },
];

export type StorageLocation =
  | 'Pantry'
  | 'Fridge'
  | 'Freezer'
  | 'Kitchen Shelf'
  | 'Bathroom'
  | 'Other';

export const STORAGE_LOCATIONS: StorageLocation[] = [
  'Pantry',
  'Fridge',
  'Freezer',
  'Kitchen Shelf',
  'Bathroom',
  'Other',
];

export type MeasurementUnit = 'pcs' | 'pack' | 'kg' | 'g' | 'L' | 'ml' | 'bottle' | 'box';

export const MEASUREMENT_UNITS: MeasurementUnit[] = [
  'pcs',
  'pack',
  'kg',
  'g',
  'L',
  'ml',
  'bottle',
  'box',
];

export type ExpiryDateSource =
  | 'manufacturer_use_by'
  | 'best_before'
  | 'customer_estimate'
  | 'unknown';

export type InventoryStatus =
  | 'available'
  | 'running_low'
  | 'out_of_stock'
  | 'expiring_soon'
  | 'expired'
  | 'expiry_unknown';

export interface KitchenInventoryItem {
  id: string;
  customerId: string;
  productId?: string;
  productName: string;
  productImage?: string;
  category: KitchenCategoryId;
  brand?: string;
  purchasedQuantity: number;
  availableQuantity: number;
  unit: MeasurementUnit;
  purchaseDate: string; // YYYY-MM-DD
  expiryDate?: string; // YYYY-MM-DD (never fabricated from purchaseDate)
  expirySource?: ExpiryDateSource;
  minStockThreshold: number;
  storageLocation: StorageLocation;
  batchNumber?: string;
  sourceOrderId?: string;
  purchasedOutsideQuickMart?: boolean;
  lastUpdatedAt: string;
}

export interface InventoryConsumptionEntry {
  id: string;
  inventoryItemId: string;
  customerId: string;
  productName: string;
  deltaQuantity: number; // negative = consumed/discarded, positive = restocked
  reason: 'consumed' | 'discarded' | 'restocked' | 'manual_adjustment';
  recordedAt: string;
}

export interface InventoryEvaluation {
  primaryStatus: InventoryStatus;
  stockStatus: 'available' | 'running_low' | 'out_of_stock';
  expiryStatus: 'fresh' | 'expiring_soon' | 'expired' | 'expiry_unknown';
  daysUntilExpiry: number | null;
}

export interface KitchenDashboardSummary {
  totalItems: number;
  availableCount: number;
  runningLowCount: number;
  outOfStockCount: number;
  expiringSoonCount: number;
  expiredCount: number;
  expiryUnknownCount: number;
}

/**
 * Map an existing QuickMart product category to a KitchenInventory category.
 */
export const mapProductCategoryToKitchen = (
  category: string,
  subcategory?: string
): KitchenCategoryId => {
  const cat = String(category || '').toLowerCase();
  const sub = String(subcategory || '').toLowerCase();

  if (cat.includes('fruit') || cat.includes('veg')) return 'fruits-vegetables';
  if (cat.includes('dairy') || cat.includes('milk') || cat.includes('egg')) return 'milk-dairy';
  if (sub.includes('dal') || sub.includes('pulse') || sub.includes('lentil')) return 'dals-pulses';
  if (cat.includes('atta') || cat.includes('rice') || cat.includes('grain')) return 'rice-atta-grains';
  if (cat.includes('oil') || cat.includes('ghee') || cat.includes('cooking')) return 'cooking-oils-ghee';
  if (cat.includes('masala') || cat.includes('spice')) return 'masala-spices';
  if (cat.includes('frozen') || cat.includes('icecream') || cat.includes('ice-cream')) return 'frozen-foods';
  if (cat.includes('dry-fruit') || cat.includes('nut') || cat.includes('seed')) return 'dry-fruits-nuts';
  if (
    cat.includes('snack') ||
    cat.includes('beverage') ||
    cat.includes('biscuit') ||
    cat.includes('tea') ||
    cat.includes('coffee') ||
    cat.includes('instant')
  ) {
    return 'snacks-beverages';
  }
  if (cat.includes('personal') || cat.includes('beauty') || cat.includes('baby')) return 'personal-care';
  if (cat.includes('home') || cat.includes('clean') || cat.includes('kitchen') || cat.includes('household')) {
    return 'household-essentials';
  }
  return 'other-household';
};

/**
 * Validate YYYY-MM-DD date string strictly.
 */
export const isValidIsoDate = (dateStr?: string | null): boolean => {
  if (!dateStr) return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === trimmed;
};

/**
 * Clamp stock quantities so they can never be negative or NaN.
 */
export const sanitizeQuantity = (qty: number): number => {
  if (!Number.isFinite(qty) || qty < 0) return 0;
  return Math.round(qty * 100) / 100;
};

/**
 * Evaluate stock & expiry status deterministically without fabricating expiry dates.
 */
export const evaluateInventoryStatus = (
  item: KitchenInventoryItem,
  referenceDate: Date = new Date(),
  expiringSoonDays = 7
): InventoryEvaluation => {
  const avail = sanitizeQuantity(item.availableQuantity);
  const threshold = sanitizeQuantity(item.minStockThreshold);

  let stockStatus: 'available' | 'running_low' | 'out_of_stock' = 'available';
  if (avail <= 0) {
    stockStatus = 'out_of_stock';
  } else if (avail <= threshold) {
    stockStatus = 'running_low';
  }

  let expiryStatus: 'fresh' | 'expiring_soon' | 'expired' | 'expiry_unknown' = 'expiry_unknown';
  let daysUntilExpiry: number | null = null;

  if (item.expiryDate && isValidIsoDate(item.expiryDate)) {
    const todayUtc = Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate()
    );
    const [y, m, d] = item.expiryDate.split('-').map(Number);
    const expUtc = Date.UTC(y, m - 1, d);
    daysUntilExpiry = Math.round((expUtc - todayUtc) / (1000 * 60 * 60 * 24));

    if (daysUntilExpiry < 0) {
      expiryStatus = 'expired';
    } else if (daysUntilExpiry <= expiringSoonDays) {
      expiryStatus = 'expiring_soon';
    } else {
      expiryStatus = 'fresh';
    }
  }

  // Primary badge priority: Out of Stock > Expired > Expiring Soon > Running Low > Available
  let primaryStatus: InventoryStatus = stockStatus;
  if (stockStatus === 'out_of_stock') {
    primaryStatus = 'out_of_stock';
  } else if (expiryStatus === 'expired') {
    primaryStatus = 'expired';
  } else if (expiryStatus === 'expiring_soon') {
    primaryStatus = 'expiring_soon';
  } else if (stockStatus === 'running_low') {
    primaryStatus = 'running_low';
  } else if (expiryStatus === 'expiry_unknown') {
    primaryStatus = 'available';
  }

  return {
    primaryStatus,
    stockStatus,
    expiryStatus,
    daysUntilExpiry,
  };
};

export const computeKitchenSummary = (
  items: KitchenInventoryItem[],
  referenceDate: Date = new Date()
): KitchenDashboardSummary => {
  const summary: KitchenDashboardSummary = {
    totalItems: items.length,
    availableCount: 0,
    runningLowCount: 0,
    outOfStockCount: 0,
    expiringSoonCount: 0,
    expiredCount: 0,
    expiryUnknownCount: 0,
  };

  for (const item of items) {
    const ev = evaluateInventoryStatus(item, referenceDate);
    if (ev.stockStatus === 'available') summary.availableCount += 1;
    if (ev.stockStatus === 'running_low') summary.runningLowCount += 1;
    if (ev.stockStatus === 'out_of_stock') summary.outOfStockCount += 1;
    if (ev.expiryStatus === 'expiring_soon' && ev.stockStatus !== 'out_of_stock') {
      summary.expiringSoonCount += 1;
    }
    if (ev.expiryStatus === 'expired' && ev.stockStatus !== 'out_of_stock') {
      summary.expiredCount += 1;
    }
    if (ev.expiryStatus === 'expiry_unknown') {
      summary.expiryUnknownCount += 1;
    }
  }

  return summary;
};

/**
 * Create a new validated KitchenInventoryItem (supports separate batches for the same product).
 */
export const createKitchenInventoryItem = (params: {
  customerId: string;
  productId?: string;
  productName: string;
  productImage?: string;
  category: KitchenCategoryId;
  brand?: string;
  purchasedQuantity: number;
  availableQuantity?: number;
  unit?: MeasurementUnit;
  purchaseDate?: string;
  expiryDate?: string;
  expirySource?: ExpiryDateSource;
  minStockThreshold?: number;
  storageLocation?: StorageLocation;
  batchNumber?: string;
  sourceOrderId?: string;
  purchasedOutsideQuickMart?: boolean;
}): KitchenInventoryItem => {
  const purchased = Math.max(0.01, sanitizeQuantity(params.purchasedQuantity || 1));
  const available = sanitizeQuantity(
    params.availableQuantity !== undefined ? params.availableQuantity : purchased
  );
  const todayIso = new Date().toISOString().slice(0, 10);
  const validPurchaseDate = isValidIsoDate(params.purchaseDate)
    ? params.purchaseDate!
    : todayIso;
  const validExpiryDate = isValidIsoDate(params.expiryDate)
    ? params.expiryDate!
    : undefined;

  return {
    id: `kit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    customerId: String(params.customerId || 'guest').trim(),
    productId: params.productId,
    productName: String(params.productName || '').trim(),
    productImage: params.productImage,
    category: params.category,
    brand: params.brand?.trim() || undefined,
    purchasedQuantity: purchased,
    availableQuantity: available,
    unit: params.unit || 'pack',
    purchaseDate: validPurchaseDate,
    expiryDate: validExpiryDate,
    expirySource: validExpiryDate ? params.expirySource || 'customer_estimate' : 'unknown',
    minStockThreshold: sanitizeQuantity(params.minStockThreshold ?? 1),
    storageLocation: params.storageLocation || 'Pantry',
    batchNumber: params.batchNumber?.trim() || undefined,
    sourceOrderId: params.sourceOrderId,
    purchasedOutsideQuickMart: Boolean(params.purchasedOutsideQuickMart),
    lastUpdatedAt: new Date().toISOString(),
  };
};

/**
 * Check if a completed order's product was already imported to prevent duplicate imports.
 */
export const isDuplicateOrderImport = (
  existingItems: KitchenInventoryItem[],
  orderId: string,
  productId: string
): boolean => {
  return existingItems.some(
    (item) => item.sourceOrderId === orderId && item.productId === productId
  );
};

/**
 * Extract importable candidate items from completed orders (never auto-imported without confirmation).
 */
export interface OrderImportCandidate {
  orderId: string;
  orderDate: string;
  productId: string;
  productName: string;
  productImage?: string;
  category: KitchenCategoryId;
  brand?: string;
  quantity: number;
  alreadyImported: boolean;
}

export const getCompletedOrderImportCandidates = (
  orders: Order[],
  existingItems: KitchenInventoryItem[]
): OrderImportCandidate[] => {
  const candidates: OrderImportCandidate[] = [];
  const completedOrders = orders.filter((o) => {
    const st = String(o.orderStatus || o.status || '').toUpperCase();
    return st === 'DELIVERED' || st === 'COMPLETED';
  });

  for (const order of completedOrders) {
    const orderId = order.orderId || order.id;
    const orderDate = order.createdAt
      ? new Date(order.createdAt).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    for (const item of order.items || []) {
      const prod = item.product;
      if (!prod?.id) continue;
      candidates.push({
        orderId,
        orderDate,
        productId: prod.id,
        productName: prod.name,
        productImage: prod.image,
        category: mapProductCategoryToKitchen(String(prod.category), prod.subcategory),
        brand: prod.brand,
        quantity: Math.max(1, Number(item.quantity || 1)),
        alreadyImported: isDuplicateOrderImport(existingItems, orderId, prod.id),
      });
    }
  }

  return candidates;
};

/**
 * Match low-stock & out-of-stock kitchen items to live QuickMart catalogue products for replenishment.
 */
export interface ReplenishmentCandidate {
  inventoryItem: KitchenInventoryItem;
  status: 'running_low' | 'out_of_stock';
  matchedProduct: Product | null;
}

export const getReplenishmentCandidates = (
  items: KitchenInventoryItem[],
  liveProducts: Product[]
): ReplenishmentCandidate[] => {
  const byId = new Map<string, Product>();
  liveProducts.forEach((p) => byId.set(p.id, p));

  const results: ReplenishmentCandidate[] = [];
  for (const item of items) {
    const ev = evaluateInventoryStatus(item);
    if (ev.stockStatus !== 'running_low' && ev.stockStatus !== 'out_of_stock') continue;

    let match: Product | null = null;
    if (item.productId && byId.has(item.productId)) {
      const exact = byId.get(item.productId)!;
      if (exact.inStock && (exact.stockCount ?? 0) > 0) {
        match = exact;
      }
    }
    if (!match) {
      const q = item.productName.toLowerCase();
      match =
        liveProducts.find(
          (p) =>
            p.inStock &&
            (p.stockCount ?? 0) > 0 &&
            (p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase()))
        ) || null;
    }

    results.push({
      inventoryItem: item,
      status: ev.stockStatus,
      matchedProduct: match,
    });
  }

  return results;
};
