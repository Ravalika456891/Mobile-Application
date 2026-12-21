/**
 * QuickMart — Multi-Platform Catalog Loader (Amazon India, Flipkart, Myntra, Nykaa, BigBasket)
 * Centralized JSON source (`multiPlatformCatalog.json`) with category-specific attributes
 * and smart delivery eligibility (`quick`, `standard`, `scheduled`).
 */

import mpJson from './multiPlatformCatalog.json';
import { CategoryId, Product } from '../types';

export type MultiPlatformPillar = 'ecommerce' | 'fashion' | 'beauty' | 'bulk';

export interface MultiPlatformProduct extends Product {
  pillar: MultiPlatformPillar;
}

export const MULTI_PLATFORM_PRODUCTS: MultiPlatformProduct[] = mpJson.products.map((p: any) => ({
  id: p.id,
  sku: p.sku,
  pillar: p.pillar as MultiPlatformPillar,
  name: p.name,
  brand: p.brand,
  category: p.category as CategoryId,
  subcategory: p.subcategory,
  weightOrSize: p.weightOrSize,
  unit: p.weightOrSize,
  originalPrice: p.originalPrice,
  price: p.price,
  stockCount: p.stockCount,
  inStock: Boolean(p.inStock && p.stockCount > 0),
  rating: p.rating,
  reviewsCount: p.reviewsCount,
  deliveryTimeMins: p.deliveryEligibility === 'quick' ? 15 : 1440,
  deliveryEligibility: p.deliveryEligibility,
  deliveryEstimateLabel: p.deliveryEstimateLabel,
  warrantyInfo: p.warrantyInfo,
  returnPolicy: p.returnPolicy,
  countryOfOrigin: p.countryOfOrigin,
  manufacturer: p.manufacturer,
  gender: p.gender,
  fabricCare: p.fabricCare,
  sizeChart: p.sizeChart,
  skinType: p.skinType,
  hairType: p.hairType,
  beautyConcern: p.beautyConcern,
  shadeOptions: p.shadeOptions,
  specifications: p.specifications,
  variants: p.variants,
  image: p.image,
  description: p.description,
  collections: [p.pillar, p.category],
  tags: [p.pillar, p.category, String(p.brand || '').toLowerCase()],
}));

export interface FulfillmentBucket {
  key: 'quick' | 'standard' | 'scheduled' | 'pharmacy' | 'cafe' | 'print';
  label: string;
  eta: string;
  itemCount: number;
}

/**
 * Classifies cart items into appropriate fulfillment buckets so heavy appliances,
 * fashion/electronics, pharmacy, café, and print jobs split cleanly instead of
 * forcing unsuitable items into 10-minute delivery.
 */
export function analyzeCartFulfillmentBuckets(
  items: { product: Product; quantity: number }[]
): { buckets: FulfillmentBucket[]; isSplitOrder: boolean } {
  const counts: Record<FulfillmentBucket['key'], number> = {
    quick: 0,
    standard: 0,
    scheduled: 0,
    pharmacy: 0,
    cafe: 0,
    print: 0,
  };

  for (const it of items) {
    const p = it.product;
    if (String(p.id || '').startsWith('med_') || p.tags?.includes('pharmacy')) {
      counts.pharmacy += it.quantity;
    } else if (String(p.id || '').startsWith('print_') || p.tags?.includes('print-store')) {
      counts.print += it.quantity;
    } else if (String(p.id || '').startsWith('cafe_')) {
      counts.cafe += it.quantity;
    } else if (p.deliveryEligibility === 'scheduled') {
      counts.scheduled += it.quantity;
    } else if (p.deliveryEligibility === 'standard') {
      counts.standard += it.quantity;
    } else {
      counts.quick += it.quantity;
    }
  }

  const meta: Record<FulfillmentBucket['key'], { label: string; eta: string }> = {
    quick: { label: 'Quick Grocery & Essentials', eta: '10–15 mins' },
    cafe: { label: 'QuickMart Café (Fresh Prep)', eta: '12–18 mins' },
    pharmacy: { label: 'Pharmacy (Discreet Sealed)', eta: '20–30 mins' },
    print: { label: 'Print Store Express', eta: '15–25 mins' },
    standard: { label: 'Standard E-commerce Delivery', eta: '1–4 Days' },
    scheduled: { label: 'Scheduled Slot / Heavy Delivery', eta: 'Choose Slot (1–5 Days)' },
  };

  const buckets: FulfillmentBucket[] = (Object.keys(counts) as FulfillmentBucket['key'][])
    .filter((k) => counts[k] > 0)
    .map((k) => ({
      key: k,
      label: meta[k].label,
      eta: meta[k].eta,
      itemCount: counts[k],
    }));

  return {
    buckets,
    isSplitOrder: buckets.length > 1,
  };
}
