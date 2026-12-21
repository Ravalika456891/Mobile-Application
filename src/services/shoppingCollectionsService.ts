import collectionsData from '../data/shoppingCollectionsConfig.json';
import { Order, Product } from '../types';
import { toPaise } from './billingService';
import { computeUnitPrice } from './budgetService';
import { isRxRestrictedProduct } from './voiceAndScanService';

export type ActiveCollectionId = 'campus-essentials' | 'office-essentials';
export type ShoppingCollectionId =
  | ActiveCollectionId
  | 'save-more-deals'
  | 'perfectly-imperfect';

export interface SubCollectionRule {
  id: string;
  label: string;
  categories: string[];
  keywords: string[];
  maxPriceRupees?: number;
}

export interface CollectionTemplateSpec {
  id: string;
  title: string;
  description: string;
  itemKeywords: string[];
}

export interface ShoppingCollectionConfig {
  collectionId: ShoppingCollectionId;
  collectionName: string;
  collectionDescription: string;
  collectionImage: string;
  productReferences: string[];
  categoryReferences: string[];
  eligibilityRules: Record<string, boolean | undefined>;
  displayOrder: number;
  activeStatus: 'active' | 'inactive_pending_ops';
  subCollections: SubCollectionRule[];
  templates: CollectionTemplateSpec[];
}

export const SHOPPING_COLLECTIONS: ShoppingCollectionConfig[] = (
  collectionsData.collections as unknown as ShoppingCollectionConfig[]
).sort((a, b) => a.displayOrder - b.displayOrder);

export const getAllShoppingCollections = (): ShoppingCollectionConfig[] => SHOPPING_COLLECTIONS;

/**
 * Expose ONLY genuinely active shopping collections to customers.
 * Keeps `save-more-deals` and `perfectly-imperfect` hidden until verified inventory & QC exist.
 */
export const getActiveShoppingCollections = (): ShoppingCollectionConfig[] =>
  SHOPPING_COLLECTIONS.filter((c) => c.activeStatus === 'active');

export const getCollectionById = (
  collectionId: ShoppingCollectionId
): ShoppingCollectionConfig | undefined =>
  SHOPPING_COLLECTIONS.find((c) => c.collectionId === collectionId);

/**
 * Filter the single existing product catalogue for an active collection without
 * duplicating products or altering prices/stock/identifiers.
 */
export const getProductsForCollection = (params: {
  collectionId: ShoppingCollectionId;
  products: Product[];
  subCollectionId?: string | 'all';
  maxPriceRupees?: number | null;
  inStockOnly?: boolean;
  searchQuery?: string;
}): Product[] => {
  const config = getCollectionById(params.collectionId);
  if (!config || config.activeStatus !== 'active') return [];

  const subRule =
    params.subCollectionId && params.subCollectionId !== 'all'
      ? config.subCollections.find((s) => s.id === params.subCollectionId)
      : undefined;

  const allowedCats = new Set(
    (subRule ? subRule.categories : config.categoryReferences).map((c) => c.toLowerCase())
  );
  const priceCap =
    typeof params.maxPriceRupees === 'number' && params.maxPriceRupees > 0
      ? params.maxPriceRupees
      : subRule?.maxPriceRupees ?? null;

  const q = String(params.searchQuery || '').trim().toLowerCase();
  const seenIds = new Set<string>();
  const matched: Product[] = [];

  for (const prod of params.products) {
    if (!prod || !prod.id || seenIds.has(prod.id)) continue;
    if (isRxRestrictedProduct(prod)) continue;

    const cat = String(prod.category || '').toLowerCase();
    const inRefIds = config.productReferences.includes(prod.id);
    if (!inRefIds && !allowedCats.has(cat)) continue;

    if (params.inStockOnly && (!prod.inStock || (prod.stockCount ?? 0) <= 0)) continue;
    if (priceCap !== null && prod.price > priceCap) continue;

    const searchable = `${prod.name} ${prod.brand || ''} ${prod.subcategory} ${prod.description} ${(prod.tags || []).join(' ')}`.toLowerCase();

    if (subRule && subRule.keywords.length > 0) {
      const kwHit = subRule.keywords.some((kw) => searchable.includes(kw.toLowerCase()));
      // If keyword filter matches zero within specific sub-cat, keep pure category match when category matches directly
      const exactCatHit = subRule.categories.map((c) => c.toLowerCase()).includes(cat);
      if (!kwHit && !exactCatHit) continue;
    }

    if (q && !searchable.includes(q)) continue;

    seenIds.add(prod.id);
    matched.push(prod);
  }

  // Prioritize keyword matches for sub-collections and in-stock items
  if (subRule && subRule.keywords.length > 0) {
    matched.sort((a, b) => {
      const aText = `${a.name} ${a.subcategory}`.toLowerCase();
      const bText = `${b.name} ${b.subcategory}`.toLowerCase();
      const aScore = subRule.keywords.filter((k) => aText.includes(k)).length;
      const bScore = subRule.keywords.filter((k) => bText.includes(k)).length;
      if (bScore !== aScore) return bScore - aScore;
      return a.price - b.price;
    });
  }

  return matched;
};

// ============================================================
// SHOPPING-LIST TEMPLATES (CAMPUS & OFFICE)
// ============================================================
export interface ResolvedTemplateItem {
  product: Product;
  quantity: number;
  unitLabel: string | null;
}

export interface ResolvedShoppingTemplate {
  id: string;
  title: string;
  description: string;
  items: ResolvedTemplateItem[];
  estimatedTotalPaise: number;
}

export const buildCollectionTemplates = (
  collectionId: ActiveCollectionId,
  products: Product[]
): ResolvedShoppingTemplate[] => {
  const config = getCollectionById(collectionId);
  if (!config || config.activeStatus !== 'active') return [];

  const collectionPool = getProductsForCollection({
    collectionId,
    products,
    inStockOnly: true,
  });
  const searchPool = collectionPool.length > 0 ? collectionPool : products.filter((p) => !isRxRestrictedProduct(p) && p.inStock);

  return config.templates.map((tpl) => {
    const items: ResolvedTemplateItem[] = [];
    const usedIds = new Set<string>();

    for (const kw of tpl.itemKeywords) {
      const lowerKw = kw.toLowerCase();
      const hit = searchPool.find(
        (p) =>
          !usedIds.has(p.id) &&
          `${p.name} ${p.subcategory} ${(p.tags || []).join(' ')}`.toLowerCase().includes(lowerKw)
      );
      if (hit) {
        usedIds.add(hit.id);
        items.push({
          product: hit,
          quantity: 1,
          unitLabel: computeUnitPrice(hit)?.unitLabel || null,
        });
      }
    }

    const estimatedTotalPaise = items.reduce(
      (sum, it) => sum + toPaise(it.product.price) * it.quantity,
      0
    );

    return {
      id: tpl.id,
      title: tpl.title,
      description: tpl.description,
      items,
      estimatedTotalPaise,
    };
  });
};

/**
 * Office Reorder integration: find previously completed order products that belong to Office Essentials.
 */
export const getOfficeReorderSuggestions = (
  orders: Order[],
  products: Product[]
): Product[] => {
  const officePoolIds = new Set(
    getProductsForCollection({ collectionId: 'office-essentials', products }).map((p) => p.id)
  );
  const counts = new Map<string, number>();

  for (const ord of orders || []) {
    const st = String(ord.orderStatus || ord.status || '').toUpperCase();
    if (st === 'CANCELLED' || st === 'REFUNDED' || st === 'FAILED') continue;
    for (const item of ord.items || []) {
      const pid = item.product?.id;
      if (pid && officePoolIds.has(pid)) {
        counts.set(pid, (counts.get(pid) || 0) + Math.max(1, Number(item.quantity || 1)));
      }
    }
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([pid]) => products.find((p) => p.id === pid))
    .filter((p): p is Product => Boolean(p && p.inStock && (p.stockCount ?? 0) > 0))
    .slice(0, 6);
};

// ============================================================
// INACTIVE COLLECTION SAFETY VALIDATORS (READINESS SPEC)
// - Save More Deals (Near-Expiry Discount Store)
// - Perfectly Imperfect (Cosmetically Imperfect Produce)
// Kept strictly inactive in customer UI until centralized Ops approval.
// ============================================================
export interface NearExpiryBatchRecord {
  batchId: string;
  productId: string;
  variantLabel?: string;
  manufacturingDate?: string;
  expiryDate: string; // ISO YYYY-MM-DD
  originalPrice: number;
  discountedPrice: number;
  availableBatchQty: number;
  storageRequirements: string;
  saleRestrictions?: string;
  isFoodSafetyVerified: boolean;
  isSampleDemo: boolean;
}

export const validateNearExpiryBatchEligibility = (
  batch: NearExpiryBatchRecord,
  product: Product | undefined,
  expectedDeliveryDateYmd: string
): { eligible: boolean; reasons: string[] } => {
  const reasons: string[] = [];
  if (!product) reasons.push('Referenced catalogue product missing.');
  if (product && isRxRestrictedProduct(product)) {
    reasons.push('Medicines and prescription products are excluded from near-expiry deals.');
  }
  if (batch.isSampleDemo) {
    reasons.push('Sample demonstration batch cannot be sold in live checkout.');
  }
  if (!batch.isFoodSafetyVerified) {
    reasons.push('Food-safety & storage inspection not verified.');
  }
  if (!batch.batchId || batch.availableBatchQty <= 0) {
    reasons.push('No verified batch inventory available.');
  }
  if (!batch.storageRequirements || !batch.storageRequirements.trim()) {
    reasons.push('Storage requirements must be specified.');
  }
  if (!batch.expiryDate || batch.expiryDate <= expectedDeliveryDateYmd) {
    reasons.push('Expired or expiring on/before expected delivery date — sale blocked.');
  }
  if (batch.discountedPrice <= 0 || batch.discountedPrice >= batch.originalPrice) {
    reasons.push('Invalid near-expiry discount pricing.');
  }
  return { eligible: reasons.length === 0, reasons };
};

export type ImperfectProduceCondition =
  | 'unusual_shape'
  | 'irregular_size'
  | 'minor_cosmetic_mark'
  | 'verified_non_safety_imperfection';

const ALLOWED_IMPERFECT_CONDITIONS = new Set<ImperfectProduceCondition>([
  'unusual_shape',
  'irregular_size',
  'minor_cosmetic_mark',
  'verified_non_safety_imperfection',
]);

export interface ImperfectProduceListing {
  listingId: string;
  productId: string;
  packageQuantity: string;
  originalPrice: number;
  sellingPrice: number;
  conditionType: ImperfectProduceCondition | string;
  conditionReason: string;
  availableQuantity: number;
  isFoodSafetyVerified: boolean;
  hasSpoilageOrContamination: boolean;
}

export const validateImperfectProduceListing = (
  listing: ImperfectProduceListing,
  product: Product | undefined
): { eligible: boolean; reasons: string[] } => {
  const reasons: string[] = [];
  if (!product) reasons.push('Referenced catalogue produce product missing.');
  const cat = String(product?.category || '').toLowerCase();
  if (product && !['fruits-vegetables', 'fruits', 'vegetables'].includes(cat)) {
    reasons.push('Only Fruits & Vegetables are eligible for Perfectly Imperfect.');
  }
  if (listing.hasSpoilageOrContamination) {
    reasons.push('Spoiled, rotten, contaminated or damaged produce is strictly prohibited.');
  }
  if (!listing.isFoodSafetyVerified) {
    reasons.push('Food-safety quality inspection must be verified before listing.');
  }
  if (!ALLOWED_IMPERFECT_CONDITIONS.has(listing.conditionType as ImperfectProduceCondition)) {
    reasons.push('Unsupported imperfection classification.');
  }
  if (!listing.conditionReason || listing.conditionReason.trim().length < 5) {
    reasons.push('Clear condition description is required.');
  }
  if (listing.availableQuantity <= 0 || listing.sellingPrice <= 0 || listing.sellingPrice >= listing.originalPrice) {
    reasons.push('Invalid quantity or discount price.');
  }
  return { eligible: reasons.length === 0, reasons };
};
