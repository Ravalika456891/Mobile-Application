/**
 * QuickMart — Master 10-Department, 80-Category Catalog Loader
 * Inspired by Zepto, Blinkit & Swiggy Instamart reference architecture.
 * Centralized JSON source (`masterCatalog80.json`) — zero hardcoded product arrays in screens.
 */

import masterJson from './masterCatalog80.json';
import { CategoryId, Product } from '../types';

export type MasterDepartmentId =
  | 'grocery-kitchen'
  | 'snacks-beverages'
  | 'beauty-personal-care'
  | 'health-baby-pet'
  | 'household-cleaning'
  | 'electronics-appliances'
  | 'fashion-lifestyle'
  | 'stationery-toys'
  | 'festivals-gifting'
  | 'cafe-special-services';

export interface MasterDepartment {
  id: MasterDepartmentId;
  name: string;
  shortName: string;
  color: string;
  icon: string;
  tagline: string;
}

export interface MasterPromoBanner {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  bg: string;
  targetRoute: 'cafe-services' | 'personal-care' | 'pharmacy' | 'categories';
  targetSection: string;
}

export interface MasterCategory80 {
  id: string;
  departmentId: MasterDepartmentId;
  name: string;
  legacyId?: CategoryId;
  specialModule?: 'pharmacy' | 'personal-care' | 'cafe-services';
  image: string;
  subcategories: string[];
}

export interface MasterCatalogProduct extends Product {
  masterCategoryId: string;
  departmentId: MasterDepartmentId;
}

export const MASTER_DEPARTMENTS: MasterDepartment[] =
  masterJson.departments as MasterDepartment[];

export const MASTER_PROMO_BANNERS: MasterPromoBanner[] =
  masterJson.banners as MasterPromoBanner[];

export const MASTER_80_CATEGORIES: MasterCategory80[] =
  masterJson.categories as MasterCategory80[];

export const MASTER_CATALOG_PRODUCTS: MasterCatalogProduct[] = masterJson.products.map((p: any) => ({
  id: p.id,
  name: p.name,
  brand: p.brand,
  category:
    p.departmentId === 'electronics-appliances'
      ? 'electronics-accessories'
      : p.departmentId === 'fashion-lifestyle'
      ? 'fashion-accessories'
      : p.departmentId === 'stationery-toys'
      ? 'stationery-office'
      : p.departmentId === 'festivals-gifting'
      ? 'books-gifts'
      : 'instant-food',
  subcategory: p.masterCategoryId,
  masterCategoryId: p.masterCategoryId,
  departmentId: p.departmentId as MasterDepartmentId,
  weightOrSize: p.weightOrSize,
  unit: p.weightOrSize,
  originalPrice: p.originalPrice,
  price: p.price,
  stockCount: p.stockCount,
  inStock: Boolean(p.inStock && p.stockCount > 0),
  rating: p.rating,
  reviewsCount: p.reviewsCount,
  deliveryTimeMins: p.departmentId === 'cafe-special-services' ? 12 : 15,
  image: p.image,
  description: p.description,
  variants: p.variants,
  tags: [p.departmentId, p.masterCategoryId, String(p.brand || '').toLowerCase()],
}));

export function getCategoriesByDepartment(deptId: MasterDepartmentId): MasterCategory80[] {
  return MASTER_80_CATEGORIES.filter((c) => c.departmentId === deptId);
}

export function searchMaster80Categories(query: string): MasterCategory80[] {
  const q = query.trim().toLowerCase();
  if (!q) return MASTER_80_CATEGORIES;
  return MASTER_80_CATEGORIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.subcategories.some((s) => s.toLowerCase().includes(q))
  );
}
