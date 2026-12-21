/**
 * QuickMart — Dry Fruits, Nuts & Seeds (29th Core Category) Typed Loader
 * Centralized JSON source (`dryFruitsCatalog.json`) with unique SKUs & multi-collection tags.
 */

import dryFruitsJson from './dryFruitsCatalog.json';
import { Product } from '../types';

export const DRY_FRUITS_SUBCATEGORIES: string[] = dryFruitsJson.subcategories;

export const DRY_FRUITS_PRODUCTS: Product[] = dryFruitsJson.products.map((p: any) => ({
  id: p.id,
  sku: p.sku,
  name: p.name,
  brand: p.brand,
  category: 'dry-fruits-nuts-seeds',
  subcategory: p.subcategory,
  weightOrSize: p.weightOrSize,
  unit: p.weightOrSize,
  originalPrice: p.originalPrice,
  price: p.price,
  stockCount: p.stockCount,
  inStock: Boolean(p.inStock && p.stockCount > 0),
  rating: p.rating,
  reviewsCount: p.reviewsCount,
  deliveryTimeMins: 10,
  image: p.image,
  description: p.description,
  variants: p.variants,
  collections: p.collections || ['healthy-snacking'],
  isVeg: true,
  tags: [
    'dry-fruits-nuts-seeds',
    String(p.brand || '').toLowerCase(),
    ...(Array.isArray(p.collections) ? p.collections : []),
  ],
}));
