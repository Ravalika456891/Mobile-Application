/**
 * QuickMart — Personal Care Category Typed Data Loader & Filter Utilities
 * Loads all 8 Personal Care subcategories and 47 products from `personalCareCatalog.json`.
 */

import catalogJson from './personalCareCatalog.json';
import { Product } from '../types';

export type PersonalCareSubcategoryId =
  | 'bath-body-care'
  | 'hair-care'
  | 'oral-care'
  | 'skin-face-care'
  | 'fragrances-deodorants'
  | 'mens-grooming'
  | 'feminine-hygiene'
  | 'personal-hygiene';

export interface PersonalCareSubcategory {
  id: PersonalCareSubcategoryId;
  name: string;
  image: string;
  color: string;
  description: string;
}

export interface PersonalCareProduct extends Product {
  subcategoryId: PersonalCareSubcategoryId;
  brand: string;
  ingredients: string;
  usageInstructions: string;
  expiryInfo: string;
}

export const PERSONAL_CARE_SUBCATEGORIES: PersonalCareSubcategory[] =
  catalogJson.subcategories as PersonalCareSubcategory[];

export const PERSONAL_CARE_PRODUCTS: PersonalCareProduct[] = catalogJson.products.map((p) => ({
  id: p.id,
  name: p.name,
  category: 'personal-care',
  subcategory: p.subcategory,
  subcategoryId: p.subcategoryId as PersonalCareSubcategoryId,
  brand: p.brand,
  weightOrSize: p.weightOrSize,
  unit: p.weightOrSize,
  originalPrice: p.originalPrice,
  price: p.price,
  stockCount: p.stockCount,
  inStock: Boolean(p.inStock && p.stockCount > 0),
  rating: p.rating,
  reviewsCount: p.reviewsCount,
  deliveryTimeMins: 12,
  image: p.image,
  description: p.description,
  ingredients: p.ingredients,
  usageInstructions: p.usageInstructions,
  expiryInfo: p.expiryInfo,
  tags: ['personal-care', p.subcategoryId, p.brand.toLowerCase()],
}));

export function getPersonalCareDiscountPercent(product: {
  originalPrice?: number;
  price: number;
}): number {
  if (!product.originalPrice || product.originalPrice <= product.price) return 0;
  return Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100);
}

export function getPersonalCareBrands(products: PersonalCareProduct[]): string[] {
  return Array.from(new Set(products.map((p) => p.brand))).sort();
}

export type PersonalCareSortOption =
  | 'popularity'
  | 'price-asc'
  | 'price-desc'
  | 'discount-desc';

export interface PersonalCareFilterState {
  subcategoryId: PersonalCareSubcategoryId | 'all';
  searchQuery: string;
  brand: string | 'all';
  maxPrice: number | null; // e.g., 200, 500, null (all)
  minDiscount: number; // 0, 10, 15, 20
  inStockOnly: boolean;
  sortBy: PersonalCareSortOption;
}

export function filterAndSortPersonalCare(
  products: PersonalCareProduct[],
  filters: PersonalCareFilterState
): PersonalCareProduct[] {
  const q = filters.searchQuery.trim().toLowerCase();

  const filtered = products.filter((p) => {
    if (filters.subcategoryId !== 'all' && p.subcategoryId !== filters.subcategoryId) {
      return false;
    }
    if (filters.brand !== 'all' && p.brand !== filters.brand) {
      return false;
    }
    if (filters.maxPrice !== null && p.price > filters.maxPrice) {
      return false;
    }
    if (filters.minDiscount > 0 && getPersonalCareDiscountPercent(p) < filters.minDiscount) {
      return false;
    }
    if (filters.inStockOnly && (!p.inStock || p.stockCount <= 0)) {
      return false;
    }
    if (q) {
      const hay = `${p.name} ${p.brand} ${p.subcategory} ${p.description} ${p.ingredients}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (filters.sortBy === 'price-asc') return a.price - b.price;
    if (filters.sortBy === 'price-desc') return b.price - a.price;
    if (filters.sortBy === 'discount-desc') {
      return getPersonalCareDiscountPercent(b) - getPersonalCareDiscountPercent(a);
    }
    // Default: popularity (in-stock first, then reviewsCount)
    if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
    return (b.reviewsCount || 0) - (a.reviewsCount || 0);
  });
}
