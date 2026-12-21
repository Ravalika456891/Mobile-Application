import { Product, Category, DeliveryAddress, DeliveryZone, ProductVariant, DeliveryType, PackagingPreference, Order } from '../types';
import { PRODUCTS, CATEGORIES } from '../data/products';
import {
  isAllCategory,
  matchesProductCategory,
  matchesProductSubcategory,
  resolveCategoryMatchIds,
} from './categoryFilterService';
import { SNACK_SUBCATEGORIES } from '../data/snacks';
import { BudgetPreference, MonthlyPlanPreference, DEFAULT_CATEGORY_BUDGET_WEIGHTS } from './budgetService';
import {
  ProductAlertRecord,
  ProductRequestDraft,
  CustomerFeedbackDraft,
} from './savingsAndAlertsService';
import {
  KitchenInventoryItem,
  InventoryConsumptionEntry,
  sanitizeQuantity,
} from './kitchenService';
import { DietaryPreferences } from './healthyService';
import { ExpiryReminderPreference } from './expiryReminderService';
import { RewardTransaction, AppliedRewardRedemption } from './rewardsService';
import { CustomerReferralProfile, ReferralRecord } from './referralService';
import { CustomerMembership } from './membershipService';
import {
  FamilyProfile,
  FamilyShoppingList,
  FamilyCartItem,
} from './familyService';
import { GrocerySubscription } from './subscriptionService';
import { RecommendationPreferences, WeeklyMealPlanEntry } from './recommendationEngine';
import {
  CustomerSubstitutionPreferences,
  createDefaultSubstitutionPreferences,
} from './substitutionService';
import { QuantityCalculatorPrefs } from './quantityCalculatorService';
import { deleteLocalRecord, loadLocalRecord, saveLocalRecord } from './localStorageService';

const hydratedCustomerKeys = new Set<string>();

export interface SavedForLaterItem {
  id: string;
  productId: string;
  variantKey?: string;
  selectedVariant?: ProductVariant;
  productSnapshot: Product;
  quantity: number;
  savedPriceRupees: number;
  savedAt: string;
}

export const hydrateSmartStoresFromSQLite = async (customerId: string): Promise<void> => {
  const key = String(customerId || 'guest').trim();
  if (hydratedCustomerKeys.has(key)) return;
  hydratedCustomerKeys.add(key);

  const [budget, kitchen, dietary, expiry, scanned, monthly, alerts, meals, savedLater, subPrefs, qtyCalc] =
    await Promise.all([
      loadLocalRecord<BudgetPreference>(`qm_budget_${key}`),
      key === 'guest' ? Promise.resolve(null) : loadLocalRecord<KitchenInventoryItem[]>(`qm_kitchen_${key}`),
      loadLocalRecord<DietaryPreferences>(`qm_dietary_${key}`),
      loadLocalRecord<ExpiryReminderPreference>(`qm_expiry_${key}`),
      loadLocalRecord<SavedScannedListRecord[]>(`qm_lists_${key}`),
      loadLocalRecord<MonthlyPlanPreference>(`qm_monthly_plan_${key}`),
      loadLocalRecord<ProductAlertRecord[]>(`qm_alerts_${key}`),
      loadLocalRecord<WeeklyMealPlanEntry[]>(`qm_weekly_meals_${key}`),
      loadLocalRecord<SavedForLaterItem[]>(`qm_saved_for_later_${key}`),
      loadLocalRecord<CustomerSubstitutionPreferences>(`qm_substitution_prefs_${key}`),
      key === 'guest' ? Promise.resolve(null) : loadLocalRecord<QuantityCalculatorPrefs>(`qm_qty_calc_${key}`),
    ]);

  if (budget && !budgetPreferencesStore.has(key)) budgetPreferencesStore.set(key, budget);
  if (kitchen && !kitchenInventoryStore.has(key)) kitchenInventoryStore.set(key, kitchen);
  if (dietary && !dietaryPreferencesStore.has(key)) dietaryPreferencesStore.set(key, dietary);
  if (expiry && !expiryReminderPrefStore.has(key)) expiryReminderPrefStore.set(key, expiry);
  if (scanned && !scannedListsStore.has(key)) scannedListsStore.set(key, scanned);
  if (monthly && !monthlyPlanPrefsStore.has(key)) monthlyPlanPrefsStore.set(key, monthly);
  if (alerts && !productAlertsStore.has(key)) productAlertsStore.set(key, alerts);
  if (meals && !weeklyMealPlanStore.has(key)) weeklyMealPlanStore.set(key, meals);
  if (savedLater && !savedForLaterStore.has(key)) savedForLaterStore.set(key, savedLater);
  if (subPrefs && !substitutionPrefsStore.has(key)) substitutionPrefsStore.set(key, subPrefs);
  if (qtyCalc && !quantityCalcPrefsStore.has(key)) quantityCalcPrefsStore.set(key, qtyCalc);
};

export interface LocalUser {
  id: number;
  uid?: string;
  name: string;
  mobile: string;
  email?: string;
  emailVerified?: boolean;
  role?: 'user' | 'admin';
  password?: string;
  created_at?: string;
  updated_at?: string;
}

export interface StoredOrder {
  id: string;
  user_id: number;
  items: any[];
  total: number;
  status: string;
  createdAt: Date;
  deliveryAddress: string;
  paymentMethod: string;
}

/**
 * Hash function to avoid storing passwords in plain text
 */
export const hashPassword = (password: string): string => {
  let hash1 = 5381;
  let hash2 = 52711;
  for (let i = 0; i < password.length; i++) {
    const char = password.charCodeAt(i);
    hash1 = (hash1 * 33) ^ char;
    hash2 = (hash2 * 33) ^ char;
  }
  const part1 = (hash1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (hash2 >>> 0).toString(16).padStart(8, '0');
  return `mg_hash_${part1}${part2}`;
};

// Complete In-Memory & Local Reactive Storage
// Security (Phase 11): No hardcoded demo passwords or local admin accounts are bundled.
const memoryStore = {
  users: [] as LocalUser[],
  session: null as LocalUser | null,
  cart: [] as { product_id: string; variant_id?: string; quantity: number; variant?: ProductVariant }[],
  wishlist: [] as string[],
  recentlyViewed: [] as string[],
  recentSearches: ['Tata Tea', 'boAt Earbuds', 'Maggi Noodles', 'Dove Soap', 'Pampers'] as string[],
  orders: [] as StoredOrder[],
  categories: [...CATEGORIES] as Category[],
  products: [...PRODUCTS] as Product[],
  addresses: [] as DeliveryAddress[],
  deliveryZones: [
    {
      id: 'zone-1',
      name: 'Electronic City Express Hub',
      description: 'Covers South Bangalore tech corridor and peripheral express hubs',
      pincode: '560100',
      pincodes: ['560100', '560102', '560103', '560068'],
      area: 'Electronic City',
      city: 'Bengaluru',
      isServiceable: true,
      deliveryTimeMins: 10,
      estimatedMinutes: 10,
      deliveryFee: 25,
      minOrderAmount: 99,
      freeDeliveryThreshold: 299,
    },
    {
      id: 'zone-2',
      name: 'Bangalore Central Express Zone',
      description: 'Covers MG Road, CBD, Shivaji Nagar, and Central Business District',
      pincode: '560001',
      pincodes: ['560001', '560002', '560025', '560020'],
      area: 'MG Road / Central',
      city: 'Bengaluru',
      isServiceable: true,
      deliveryTimeMins: 12,
      estimatedMinutes: 12,
      deliveryFee: 25,
      minOrderAmount: 99,
      freeDeliveryThreshold: 299,
    },
    {
      id: 'zone-3',
      name: 'Koramangala & Indiranagar Hub',
      description: 'Covers Koramangala 1st to 8th block, Domlur and HAL areas',
      pincode: '560034',
      pincodes: ['560034', '560095', '560008', '560038'],
      area: 'Koramangala',
      city: 'Bengaluru',
      isServiceable: true,
      deliveryTimeMins: 10,
      estimatedMinutes: 10,
      deliveryFee: 20,
      minOrderAmount: 99,
      freeDeliveryThreshold: 299,
    },
    {
      id: 'zone-4',
      name: 'North Suburban Express Hub',
      description: 'Covers Yelahanka, Hebbal, Sahakar Nagar and Airport Corridor',
      pincode: '560064',
      pincodes: ['560064', '560092', '560024'],
      area: 'Yelahanka / Hebbal',
      city: 'Bengaluru',
      isServiceable: true,
      deliveryTimeMins: 15,
      estimatedMinutes: 15,
      deliveryFee: 30,
      minOrderAmount: 99,
      freeDeliveryThreshold: 399,
    },
  ] as DeliveryZone[],
  inventoryLogs: [] as { timestamp: string; productId: string; variantId?: string; change: number; remainingStock: number; reason: string }[],
};

/**
 * Initialize database and hydrate persisted local customer directory / session
 */
const LOCAL_USERS_KEY = 'qm_local_customers_v1';
const LOCAL_SESSION_KEY = 'qm_local_session_v1';

export const initDatabase = async (): Promise<any> => {
  try {
    const [savedUsers, savedSession] = await Promise.all([
      loadLocalRecord<LocalUser[]>(LOCAL_USERS_KEY),
      loadLocalRecord<LocalUser>(LOCAL_SESSION_KEY),
    ]);
    if (Array.isArray(savedUsers) && savedUsers.length > 0 && memoryStore.users.length === 0) {
      memoryStore.users = savedUsers;
    }
    if (savedSession && !memoryStore.session) {
      const { password: _omitted, ...safeSession } = savedSession;
      memoryStore.session = safeSession;
    }
  } catch {
    // Preserve in-memory defaults if storage is unavailable
  }
  return true;
};

/**
 * Cache live Firestore products & categories into local SQLite-backed store for offline fallback
 */
export const cacheCatalogDB = async (
  products?: Product[],
  categories?: Category[]
): Promise<void> => {
  if (Array.isArray(products) && products.length > 0) {
    memoryStore.products = [...products];
  }
  if (Array.isArray(categories) && categories.length > 0) {
    memoryStore.categories = [...categories];
  }
};

export const getCachedProductsDB = async (): Promise<Product[]> => {
  return memoryStore.products.length > 0 ? [...memoryStore.products] : [...PRODUCTS];
};

export const getCachedCategoriesDB = async (): Promise<Category[]> => {
  return memoryStore.categories.length > 0 ? [...memoryStore.categories] : [...CATEGORIES];
};

/**
 * Register a new customer user (supports mobile + optional email; leaves Firebase aside cleanly)
 */
export const registerUserDB = async (
  name: string,
  mobile: string,
  plainPassword: string,
  email?: string
): Promise<{ success: boolean; user?: LocalUser; error?: string }> => {
  const cleanMobile = mobile.replace(/\D/g, '').slice(-10) || mobile.trim();
  const cleanName = name.trim();
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const passwordHash = hashPassword(plainPassword);

  const existing = memoryStore.users.find(
    (u) =>
      (cleanMobile && u.mobile === cleanMobile) ||
      (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail)
  );
  if (existing) {
    return {
      success: false,
      error:
        existing.email && cleanEmail && existing.email.toLowerCase() === cleanEmail
          ? 'Email address is already registered. Please log in instead.'
          : 'Mobile number is already registered. Please log in instead.',
    };
  }

  const nextId = memoryStore.users.length + 1;
  const newUser: LocalUser = {
    id: nextId,
    uid: `local_cust_${nextId}_${cleanMobile}`,
    name: cleanName,
    mobile: cleanMobile,
    email: cleanEmail || undefined,
    emailVerified: false,
    role: 'user',
    password: passwordHash,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  memoryStore.users.push(newUser);
  await saveLocalRecord(LOCAL_USERS_KEY, memoryStore.users).catch(() => {});
  const { password: _omitted, ...safeUser } = newUser;
  await saveSessionDB(safeUser);
  return { success: true, user: safeUser };
};

/**
 * Authenticate user or admin with mobile/email and password
 */
export const loginUserDB = async (
  identifier: string,
  plainPassword: string
): Promise<{ success: boolean; user?: LocalUser; error?: string }> => {
  const cleanId = identifier.trim();
  const passwordHash = hashPassword(plainPassword);

  const user = memoryStore.users.find(
    (u) =>
      (u.mobile === cleanId || (u.email && u.email.toLowerCase() === cleanId.toLowerCase())) &&
      u.password === passwordHash
  );

  if (user) {
    await saveSessionDB(user);
    return { success: true, user };
  }

  const accountExists = memoryStore.users.some(
    (u) => u.mobile === cleanId || (u.email && u.email.toLowerCase() === cleanId.toLowerCase())
  );
  if (accountExists) {
    return { success: false, error: 'Incorrect password entered' };
  }

  return { success: false, error: 'No account registered with this mobile number or email' };
};

/**
 * Reset / Update password for Forgot Password flow
 */
export const resetPasswordDB = async (
  identifier: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> => {
  const cleanId = identifier.trim().toLowerCase();
  const newHash = hashPassword(newPassword);

  const user = memoryStore.users.find(
    (u) => u.mobile === cleanId || (u.email && u.email.toLowerCase() === cleanId)
  );
  if (!user) {
    return { success: false, error: 'No registered account found for that email or mobile number.' };
  }

  user.password = newHash;
  user.updated_at = new Date().toISOString();
  await saveLocalRecord(LOCAL_USERS_KEY, memoryStore.users).catch(() => {});
  return { success: true };
};

/**
 * Update user profile details
 */
export const updateUserDB = async (
  id: number,
  name: string,
  mobile: string
): Promise<{ success: boolean; error?: string }> => {
  const cleanName = name.trim();
  const cleanMobile = mobile.trim();

  const user = memoryStore.users.find((u) => u.id === id);
  if (user) {
    user.name = cleanName;
    user.mobile = cleanMobile;
  }

  const updatedUser: LocalUser = { id, name: cleanName, mobile: cleanMobile };
  await saveSessionDB(updatedUser);
  return { success: true };
};

/**
 * Session persistence
 */
export const saveSessionDB = async (user: LocalUser): Promise<void> => {
  const { password: _omittedPassword, ...safeSession } = user;
  memoryStore.session = safeSession;
  await saveLocalRecord(LOCAL_SESSION_KEY, safeSession).catch(() => {});
};

export const getSessionDB = async (): Promise<LocalUser | null> => {
  if (memoryStore.session) return { ...memoryStore.session };
  const persisted = await loadLocalRecord<LocalUser>(LOCAL_SESSION_KEY).catch(() => null);
  if (persisted) {
    const { password: _omitted, ...safeSession } = persisted;
    memoryStore.session = safeSession;
    return { ...safeSession };
  }
  return null;
};

export const clearSessionDB = async (): Promise<void> => {
  memoryStore.session = null;
  await deleteLocalRecord(LOCAL_SESSION_KEY).catch(() => {});
};

/**
 * Cart state (Guest SQLite/Local persistence with variant & duplicate protection)
 */
export interface PersistedCartRecord {
  product_id: string;
  variant_id?: string;
  quantity: number;
}

const normalizeCartRecords = (
  items: { productId: string; variantId?: string; quantity: number }[]
): PersistedCartRecord[] => {
  const deduped = new Map<string, PersistedCartRecord>();
  for (const item of items || []) {
    const pid = String(item.productId || '').trim();
    const vid = item.variantId ? String(item.variantId).trim() : undefined;
    const qty = Math.floor(Number(item.quantity) || 0);
    if (!pid || qty <= 0) continue;
    const key = `${pid}::${vid || 'default'}`;
    const existing = deduped.get(key);
    deduped.set(key, {
      product_id: pid,
      ...(vid ? { variant_id: vid } : {}),
      quantity: Math.min((existing?.quantity || 0) + qty, 99),
    });
  }
  return Array.from(deduped.values());
};

export const saveCartDB = async (
  items: { productId: string; variantId?: string; quantity: number }[]
): Promise<void> => {
  const normalized = normalizeCartRecords(items);
  memoryStore.cart = normalized;
  await saveLocalRecord('qm_guest_cart', normalized);
};

export const loadCartDB = async (): Promise<PersistedCartRecord[]> => {
  const stored = await loadLocalRecord<PersistedCartRecord[]>('qm_guest_cart');
  if (Array.isArray(stored) && stored.length > 0) {
    memoryStore.cart = stored.filter((r) => r && r.product_id && r.quantity > 0);
  }
  return [...memoryStore.cart];
};

export const clearCartDB = async (): Promise<void> => {
  memoryStore.cart = [];
  await deleteLocalRecord('qm_guest_cart');
};

/**
 * Customer-isolated persisted account cart (never reads or writes under 'guest')
 */
export const loadAccountCartDB = async (customerKey: string): Promise<PersistedCartRecord[]> => {
  const key = String(customerKey || '').trim().toLowerCase();
  if (!key || key === 'guest') return [];
  const stored = await loadLocalRecord<PersistedCartRecord[]>(`qm_account_cart_${key}`);
  if (!Array.isArray(stored)) return [];
  return stored.filter((r) => r && r.product_id && r.quantity > 0);
};

export const saveAccountCartDB = async (
  customerKey: string,
  items: { productId: string; variantId?: string; quantity: number }[]
): Promise<void> => {
  const key = String(customerKey || '').trim().toLowerCase();
  if (!key || key === 'guest') return;
  const normalized = normalizeCartRecords(items);
  await saveLocalRecord(`qm_account_cart_${key}`, normalized);
};

export const clearAccountCartDB = async (customerKey: string): Promise<void> => {
  const key = String(customerKey || '').trim().toLowerCase();
  if (!key || key === 'guest') return;
  await deleteLocalRecord(`qm_account_cart_${key}`);
};

/**
 * Customer-isolated persisted personal delivery addresses (never accessible to guests)
 */
export const loadCustomerAddressesDB = async (customerKey: string): Promise<DeliveryAddress[]> => {
  const key = String(customerKey || '').trim().toLowerCase();
  if (!key || key === 'guest') return [];
  const stored = await loadLocalRecord<DeliveryAddress[]>(`qm_addresses_${key}`);
  return Array.isArray(stored) ? stored : [];
};

export const saveCustomerAddressesDB = async (
  customerKey: string,
  addresses: DeliveryAddress[]
): Promise<void> => {
  const key = String(customerKey || '').trim().toLowerCase();
  if (!key || key === 'guest') return;
  await saveLocalRecord(`qm_addresses_${key}`, addresses);
};

/**
 * Order history
 */
export const saveOrderDB = async (
  order: {
    id: string;
    items: any[];
    total: number;
    status: string;
    createdAt: Date | string;
    deliveryAddress: string;
    paymentMethod: string;
  },
  userId?: number
): Promise<void> => {
  const newOrder: StoredOrder = {
    id: order.id,
    user_id: userId || 1,
    items: order.items,
    total: order.total,
    status: order.status,
    createdAt: order.createdAt instanceof Date ? order.createdAt : new Date(order.createdAt),
    deliveryAddress: order.deliveryAddress,
    paymentMethod: order.paymentMethod,
  };
  memoryStore.orders.unshift(newOrder);
};

export const getOrdersDB = async (): Promise<any[]> => {
  return [...memoryStore.orders];
};

const toValidOrderDate = (raw: Date | string | undefined): Date => {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  const parsed = raw ? new Date(raw) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

export const mergeOrderHistory = (primary: Order[], secondary: Order[]): Order[] => {
  const byKey = new Map<string, Order>();
  for (const ord of [...secondary, ...primary]) {
    if (!ord) continue;
    const key = String(ord.orderId || ord.id || '').trim();
    if (!key) continue;
    byKey.set(key, {
      ...ord,
      createdAt: toValidOrderDate(ord.createdAt),
    });
  }
  return Array.from(byKey.values())
    .sort((a, b) => toValidOrderDate(b.createdAt).getTime() - toValidOrderDate(a.createdAt).getTime())
    .slice(0, 100);
};

export const loadPersistedOrdersDB = async (customerKey: string): Promise<Order[]> => {
  const key = String(customerKey || 'guest').trim().toLowerCase();
  const stored = await loadLocalRecord<Order[]>(`qm_orders_${key}`);
  if (!Array.isArray(stored)) return [];
  return mergeOrderHistory(stored, []);
};

export const savePersistedOrdersDB = async (
  customerKey: string,
  orders: Order[]
): Promise<void> => {
  const key = String(customerKey || 'guest').trim().toLowerCase();
  const normalized = mergeOrderHistory(orders, []).slice(0, 100);
  await saveLocalRecord(`qm_orders_${key}`, normalized);
};

export const getUsersDB = async (): Promise<LocalUser[]> => {
  return memoryStore.users.map(({ password, ...rest }) => rest);
};

// ==========================================
// 16 CATEGORIES & SUBCATEGORIES APIS
// ==========================================

/**
 * GET all categories
 */
export const getCategoriesDB = async (): Promise<Category[]> => {
  return [...memoryStore.categories];
};

/**
 * GET category by ID
 */
export const getCategoryByIdDB = async (id: string): Promise<Category | null> => {
  const cat = memoryStore.categories.find((c) => c.id === id);
  return cat ? { ...cat } : null;
};

/**
 * GET subcategories for a given category
 */
export const getSubcategoriesByCategoryDB = async (categoryId: string): Promise<string[]> => {
  const cat = memoryStore.categories.find((c) => c.id === categoryId);
  return cat?.subcategories ? [...cat.subcategories] : [];
};

/**
 * ADD new category
 */
export const addCategoryDB = async (
  category: Category
): Promise<{ success: boolean; categories: Category[] }> => {
  const existing = memoryStore.categories.findIndex((c) => c.id === category.id);
  if (existing >= 0) {
    memoryStore.categories[existing] = { ...category };
  } else {
    memoryStore.categories.push({ ...category });
  }
  return { success: true, categories: [...memoryStore.categories] };
};

/**
 * UPDATE category
 */
export const updateCategoryDB = async (
  id: string,
  updates: Partial<Category>
): Promise<{ success: boolean; category?: Category }> => {
  const idx = memoryStore.categories.findIndex((c) => c.id === id);
  if (idx === -1) return { success: false };
  memoryStore.categories[idx] = { ...memoryStore.categories[idx], ...updates };
  return { success: true, category: { ...memoryStore.categories[idx] } };
};

/**
 * DELETE category
 */
export const deleteCategoryDB = async (
  id: string
): Promise<{ success: boolean; categories: Category[] }> => {
  memoryStore.categories = memoryStore.categories.filter((c) => c.id !== id);
  return { success: true, categories: [...memoryStore.categories] };
};

/**
 * ADD subcategory to category
 */
export const addSubcategoryDB = async (
  categoryId: string,
  subcategory: string
): Promise<{ success: boolean; subcategories: string[] }> => {
  const cat = memoryStore.categories.find((c) => c.id === categoryId);
  if (!cat) return { success: false, subcategories: [] };
  if (!cat.subcategories) cat.subcategories = [];
  if (!cat.subcategories.includes(subcategory)) {
    cat.subcategories.push(subcategory);
  }
  return { success: true, subcategories: [...cat.subcategories] };
};

/**
 * DELETE subcategory from category
 */
export const deleteSubcategoryDB = async (
  categoryId: string,
  subcategory: string
): Promise<{ success: boolean; subcategories: string[] }> => {
  const cat = memoryStore.categories.find((c) => c.id === categoryId);
  if (!cat || !cat.subcategories) return { success: false, subcategories: [] };
  cat.subcategories = cat.subcategories.filter((s) => s !== subcategory);
  return { success: true, subcategories: [...cat.subcategories] };
};

// ==========================================
// PRODUCT & INVENTORY MANAGEMENT APIS
// ==========================================

/**
 * ADD product
 */
export const addProductDB = async (
  product: Product
): Promise<{ success: boolean; products: Product[] }> => {
  const idx = memoryStore.products.findIndex((p) => p.id === product.id);
  if (idx >= 0) {
    memoryStore.products[idx] = { ...product, updatedAt: new Date().toISOString() };
  } else {
    memoryStore.products.unshift({
      ...product,
      createdAt: product.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
  return { success: true, products: [...memoryStore.products] };
};

/**
 * UPDATE product
 */
export const updateProductDB = async (
  productId: string,
  updates: Partial<Product>
): Promise<{ success: boolean; product?: Product }> => {
  const idx = memoryStore.products.findIndex((p) => p.id === productId);
  if (idx === -1) return { success: false };
  memoryStore.products[idx] = {
    ...memoryStore.products[idx],
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  return { success: true, product: { ...memoryStore.products[idx] } };
};

/**
 * DELETE product
 */
export const deleteProductDB = async (
  productId: string
): Promise<{ success: boolean; products: Product[] }> => {
  memoryStore.products = memoryStore.products.filter((p) => p.id !== productId);
  return { success: true, products: [...memoryStore.products] };
};

/**
 * UPDATE inventory / stock count
 */
export const updateInventoryDB = async (
  productId: string,
  stockCount: number
): Promise<{ success: boolean; product?: Product }> => {
  return updateProductDB(productId, {
    stockCount,
    inStock: stockCount > 0,
  });
};

/**
 * TOGGLE product stock status
 */
export const toggleProductStatusDB = async (
  productId: string
): Promise<{ success: boolean; inStock: boolean }> => {
  const prod = memoryStore.products.find((p) => p.id === productId);
  if (!prod) return { success: false, inStock: false };
  const newStatus = !prod.inStock;
  prod.inStock = newStatus;
  prod.stockCount = newStatus ? (prod.stockCount > 0 ? prod.stockCount : 20) : 0;
  prod.updatedAt = new Date().toISOString();
  return { success: true, inStock: newStatus };
};

// ==========================================
// SNACKS & SHOPPING DATABASE APIS
// ==========================================

/**
 * GET all snack categories
 */
export const getSnackCategoriesDB = async (): Promise<Category[]> => {
  return CATEGORIES.filter((c) => c.id === 'snacks' || c.id === 'all');
};

/**
 * GET snack subcategories
 */
export const getSnackSubcategoriesDB = async (): Promise<string[]> => {
  return [...SNACK_SUBCATEGORIES];
};

/**
 * Bidirectional category / department mapping using authoritative categoryFilterService.
 */
export const mapCategoryToLegacy = (cat: string): string[] => {
  return resolveCategoryMatchIds(cat);
};

/**
 * GET products by category or department
 */
export const getProductsByCategoryDB = async (category: string): Promise<Product[]> => {
  if (isAllCategory(category)) return [...memoryStore.products];
  return memoryStore.products.filter((p) => matchesProductCategory(p, category));
};

/**
 * GET products by subcategory
 */
export const getProductsBySubcategoryDB = async (
  category: string,
  subcategory: string
): Promise<Product[]> => {
  const prods = isAllCategory(category)
    ? memoryStore.products
    : memoryStore.products.filter((p) => matchesProductCategory(p, category));
  if (!subcategory || subcategory === 'All' || subcategory === 'All Snacks' || subcategory === 'All Vegetables') {
    return prods;
  }
  return prods.filter((p) => matchesProductSubcategory(p, subcategory));
};

/**
 * GET product details by ID
 */
export const getProductDetailsDB = async (productId: string): Promise<Product | null> => {
  const found = memoryStore.products.find((p) => p.id === productId);
  return found ? { ...found } : null;
};

/**
 * GET products by brand
 */
export const getProductsByBrandDB = async (
  category: string,
  brand: string
): Promise<Product[]> => {
  const prods = isAllCategory(category)
    ? memoryStore.products
    : memoryStore.products.filter((p) => matchesProductCategory(p, category));
  if (!brand || brand === 'All Brands') return prods;
  return prods.filter((p) => p.brand && p.brand.toLowerCase() === brand.toLowerCase());
};

/**
 * GET products by price range
 */
export const getProductsByPriceRangeDB = async (
  category: string,
  minPrice: number,
  maxPrice: number
): Promise<Product[]> => {
  const prods = isAllCategory(category)
    ? memoryStore.products
    : memoryStore.products.filter((p) => matchesProductCategory(p, category));
  return prods.filter((p) => p.price >= minPrice && p.price <= maxPrice);
};

/**
 * GET search results
 */
export const searchProductsDB = async (
  query: string,
  category?: string
): Promise<Product[]> => {
  const q = query.trim().toLowerCase();
  const prods = category && !isAllCategory(category)
    ? memoryStore.products.filter((p) => matchesProductCategory(p, category))
    : memoryStore.products;
  if (!q) return prods;
  return prods.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.subcategory.toLowerCase().includes(q) ||
      (p.brand && p.brand.toLowerCase().includes(q)) ||
      (p.flavour && p.flavour.toLowerCase().includes(q)) ||
      p.tags?.some((t) => t.toLowerCase().includes(q))
  );
};

/**
 * POST add to cart
 */
export const addToCartDB = async (
  productId: string,
  quantity = 1
): Promise<{ success: boolean; cart: { product_id: string; quantity: number }[] }> => {
  const existing = memoryStore.cart.find((item) => item.product_id === productId);
  if (existing) {
    existing.quantity += quantity;
  } else {
    memoryStore.cart.push({ product_id: productId, quantity });
  }
  return { success: true, cart: [...memoryStore.cart] };
};

/**
 * PUT update cart quantity
 */
export const updateCartQuantityDB = async (
  productId: string,
  quantity: number
): Promise<{ success: boolean; cart: { product_id: string; quantity: number }[] }> => {
  if (quantity <= 0) {
    memoryStore.cart = memoryStore.cart.filter((item) => item.product_id !== productId);
  } else {
    const existing = memoryStore.cart.find((item) => item.product_id === productId);
    if (existing) {
      existing.quantity = quantity;
    } else {
      memoryStore.cart.push({ product_id: productId, quantity });
    }
  }
  return { success: true, cart: [...memoryStore.cart] };
};

/**
 * DELETE remove from cart
 */
export const removeFromCartDB = async (
  productId: string
): Promise<{ success: boolean; cart: { product_id: string; quantity: number }[] }> => {
  memoryStore.cart = memoryStore.cart.filter((item) => item.product_id !== productId);
  return { success: true, cart: [...memoryStore.cart] };
};

/**
 * POST add to wishlist / toggle
 */
export const toggleWishlistDB = async (
  productId: string
): Promise<{ success: boolean; inWishlist: boolean; wishlist: string[] }> => {
  const index = memoryStore.wishlist.indexOf(productId);
  let inWishlist = false;
  if (index > -1) {
    memoryStore.wishlist.splice(index, 1);
    inWishlist = false;
  } else {
    memoryStore.wishlist.push(productId);
    inWishlist = true;
  }
  return { success: true, inWishlist, wishlist: [...memoryStore.wishlist] };
};

/**
 * GET wishlist
 */
export const getWishlistDB = async (): Promise<string[]> => {
  return [...memoryStore.wishlist];
};

/**
 * GET low stock products (inventory count < threshold)
 */
export const getLowStockProductsDB = async (threshold = 10): Promise<Product[]> => {
  return memoryStore.products.filter((p) => p.stockCount <= threshold || !p.inStock);
};

/**
 * RECENTLY VIEWED PRODUCTS
 */
export const addToRecentlyViewedDB = async (productId: string): Promise<void> => {
  const existingIdx = memoryStore.recentlyViewed.indexOf(productId);
  if (existingIdx > -1) {
    memoryStore.recentlyViewed.splice(existingIdx, 1);
  }
  memoryStore.recentlyViewed.unshift(productId);
  if (memoryStore.recentlyViewed.length > 20) {
    memoryStore.recentlyViewed.pop();
  }
};

export const getRecentlyViewedDB = async (): Promise<Product[]> => {
  return memoryStore.recentlyViewed
    .map((id) => memoryStore.products.find((p) => p.id === id))
    .filter((p): p is Product => Boolean(p));
};

/**
 * GET related products based on category, subcategory and tags
 */
export const getRelatedProductsDB = async (
  productId: string,
  limit = 6
): Promise<Product[]> => {
  const target = memoryStore.products.find((p) => p.id === productId);
  if (!target) return memoryStore.products.slice(0, limit);

  return memoryStore.products
    .filter(
      (p) =>
        p.id !== productId &&
        (p.category === target.category ||
          p.subcategory === target.subcategory ||
          p.tags?.some((t) => target.tags?.includes(t)))
    )
    .slice(0, limit);
};

/**
 * GET search query suggestions with autocomplete keywords
 */
export const getSearchSuggestionsDB = async (
  query: string,
  limit = 5
): Promise<string[]> => {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const suggestions = new Set<string>();
  for (const product of memoryStore.products) {
    if (product.name.toLowerCase().includes(q)) suggestions.add(product.name);
    if (product.brand && product.brand.toLowerCase().includes(q)) suggestions.add(product.brand);
    if (product.subcategory.toLowerCase().includes(q)) suggestions.add(product.subcategory);
    if (suggestions.size >= limit) break;
  }
  return Array.from(suggestions).slice(0, limit);
};

// ==========================================
// CENTRALIZED INVENTORY MANAGEMENT (PHASE 4)
// ==========================================

export const getOutOfStockProductsDB = async (): Promise<Product[]> => {
  return memoryStore.products.filter((p) => !p.inStock || p.stockCount === 0);
};

export const updateVariantInventoryDB = async (
  productId: string,
  variantSizeOrId: string,
  newStock: number
): Promise<{ success: boolean; product?: Product }> => {
  const prod = memoryStore.products.find((p) => p.id === productId);
  if (!prod) return { success: false };

  if (prod.variants) {
    const v = prod.variants.find((item) => item.id === variantSizeOrId || item.size === variantSizeOrId);
    if (v) {
      v.stockCount = newStock;
      v.inStock = newStock > 0;
    }
  }

  // Update total stock count
  const totalStock = prod.variants && prod.variants.length > 0
    ? prod.variants.reduce((sum, item) => sum + (item.stockCount || 0), 0)
    : newStock;

  prod.stockCount = totalStock;
  prod.inStock = totalStock > 0;
  prod.updatedAt = new Date().toISOString();

  memoryStore.inventoryLogs.unshift({
    timestamp: new Date().toISOString(),
    productId,
    variantId: variantSizeOrId,
    change: newStock,
    remainingStock: totalStock,
    reason: 'Manual Admin Adjustment',
  });

  return { success: true, product: { ...prod } };
};

export const reserveOrderStockDB = async (
  items: { productId: string; quantity: number; variantId?: string; variantSize?: string }[]
): Promise<{ success: boolean; message: string }> => {
  // First verify availability for all items
  for (const item of items) {
    const prod = memoryStore.products.find((p) => p.id === item.productId);
    if (!prod || !prod.inStock || prod.stockCount < item.quantity) {
      return { success: false, message: `Product ${prod?.name || 'Item'} is currently out of stock.` };
    }
  }

  // Deduct inventory safely
  for (const item of items) {
    const prod = memoryStore.products.find((p) => p.id === item.productId);
    if (prod) {
      prod.stockCount = Math.max(0, prod.stockCount - item.quantity);
      if (prod.stockCount === 0) prod.inStock = false;
      prod.updatedAt = new Date().toISOString();

      memoryStore.inventoryLogs.unshift({
        timestamp: new Date().toISOString(),
        productId: item.productId,
        change: -item.quantity,
        remainingStock: prod.stockCount,
        reason: 'Order Checkout Reservation',
      });
    }
  }
  return { success: true, message: 'Stock reserved successfully' };
};

export const releaseOrderStockDB = async (
  items: { productId: string; quantity: number; variantId?: string }[]
): Promise<void> => {
  for (const item of items) {
    const prod = memoryStore.products.find((p) => p.id === item.productId);
    if (prod) {
      prod.stockCount += item.quantity;
      prod.inStock = true;
      prod.updatedAt = new Date().toISOString();

      memoryStore.inventoryLogs.unshift({
        timestamp: new Date().toISOString(),
        productId: item.productId,
        change: item.quantity,
        remainingStock: prod.stockCount,
        reason: 'Order Cancellation Restock',
      });
    }
  }
};

export const getInventoryReportDB = async () => {
  const totalItems = memoryStore.products.length;
  const inStockItems = memoryStore.products.filter((p) => p.inStock && p.stockCount > 0).length;
  const lowStockItems = memoryStore.products.filter((p) => p.stockCount <= 10 && p.stockCount > 0).length;
  const outOfStockItems = memoryStore.products.filter((p) => !p.inStock || p.stockCount === 0).length;

  return {
    total: totalItems,
    inStock: inStockItems,
    lowStock: lowStockItems,
    outOfStock: outOfStockItems,
    totalItems,
    inStockItems,
    lowStockItems,
    outOfStockItems,
    recentLogs: memoryStore.inventoryLogs.slice(0, 25),
  };
};

// ==========================================
// DELIVERY LOCATION MANAGEMENT (PHASE 4)
// ==========================================

export const getDeliveryAddressesDB = async (): Promise<DeliveryAddress[]> => {
  return [...memoryStore.addresses];
};

export const addDeliveryAddressDB = async (
  address: Partial<DeliveryAddress>
): Promise<DeliveryAddress> => {
  const flatStr = address.flat || '';
  const streetStr = address.street || '';
  const cityStr = address.city || 'Bengaluru';
  const pinStr = address.pincode || '560001';
  const genAddr = address.address || [flatStr, streetStr, cityStr].filter(Boolean).join(', ') + ` - ${pinStr}`;
  const newAddr: DeliveryAddress = {
    id: address.id || String(Date.now()),
    title: address.title || address.name || 'Home',
    address: genAddr,
    pincode: pinStr,
    city: cityStr,
    type: address.type || 'home',
    name: address.name || address.title || 'Home',
    flat: flatStr,
    street: streetStr,
    phone: address.phone || '+91 98765 43210',
    isDefault: !!address.isDefault,
  };
  if (newAddr.isDefault) {
    memoryStore.addresses.forEach((a) => (a.isDefault = false));
  }
  memoryStore.addresses.push(newAddr);
  return newAddr;
};

export const updateDeliveryAddressDB = async (
  idOrAddress: string | DeliveryAddress,
  updates?: Partial<DeliveryAddress>
): Promise<boolean> => {
  const id = typeof idOrAddress === 'string' ? idOrAddress : idOrAddress.id;
  const data = typeof idOrAddress === 'string' ? (updates || {}) : idOrAddress;
  const idx = memoryStore.addresses.findIndex((a) => a.id === id);
  if (idx === -1) return false;

  if (data.isDefault) {
    memoryStore.addresses.forEach((a) => (a.isDefault = false));
  }
  memoryStore.addresses[idx] = { ...memoryStore.addresses[idx], ...data };
  return true;
};

export const deleteDeliveryAddressDB = async (
  id: string
): Promise<boolean> => {
  const target = memoryStore.addresses.find((a) => a.id === id);
  const wasDefault = Boolean(target?.isDefault);
  const prevLen = memoryStore.addresses.length;
  memoryStore.addresses = memoryStore.addresses.filter((a) => a.id !== id);
  if (wasDefault && memoryStore.addresses.length > 0) {
    memoryStore.addresses[0].isDefault = true;
  }
  return memoryStore.addresses.length < prevLen;
};

export const setDefaultDeliveryAddressDB = async (id: string): Promise<boolean> => {
  const exists = memoryStore.addresses.some((a) => a.id === id);
  if (!exists) return false;
  memoryStore.addresses = memoryStore.addresses.map((a) => ({
    ...a,
    isDefault: a.id === id,
  }));
  return true;
};

/**
 * Clears all private cached customer session, delivery addresses, cart & orders on logout
 * (Phase 5 & Phase 6 Security — strict account isolation)
 */
export const clearPrivateUserCacheDB = async (): Promise<void> => {
  memoryStore.session = null;
  memoryStore.addresses = [];
  memoryStore.cart = [];
  memoryStore.orders = [];
  savedForLaterStore.clear();
  substitutionPrefsStore.clear();
  kitchenInventoryStore.clear();
  kitchenConsumptionStore.clear();
  quantityCalcPrefsStore.clear();
  hydratedCustomerKeys.clear();
};

export const getDeliveryZonesDB = async (): Promise<DeliveryZone[]> => {
  return [...memoryStore.deliveryZones];
};

export const addOrUpdateDeliveryZoneDB = async (
  zone: DeliveryZone
): Promise<{ success: boolean; zones: DeliveryZone[] }> => {
  const existing = memoryStore.deliveryZones.findIndex((z) => z.pincode === zone.pincode);
  if (existing >= 0) {
    memoryStore.deliveryZones[existing] = { ...zone };
  } else {
    memoryStore.deliveryZones.push({ ...zone });
  }
  return { success: true, zones: [...memoryStore.deliveryZones] };
};

export const checkServiceabilityDB = async (
  pincode: string
): Promise<{
  isServiceable: boolean;
  serviceable: boolean;
  zone?: DeliveryZone;
  message: string;
}> => {
  const cleanPincode = pincode.trim();
  const zone = memoryStore.deliveryZones.find(
    (z) => z.pincode === cleanPincode || z.pincodes?.includes(cleanPincode)
  );

  if (zone && zone.isServiceable) {
    return {
      isServiceable: true,
      serviceable: true,
      zone,
      message: `Lightning fast delivery to ${zone.area}, ${zone.city} in ${zone.deliveryTimeMins || zone.estimatedMinutes || 10} mins!`,
    };
  }

  return {
    isServiceable: false,
    serviceable: false,
    message: `Delivery is currently expanding to PIN ${cleanPincode}. Select another location or pincode.`,
  };
};

// ==========================================
// ADVANCED SEARCH & RECENT SEARCHES (PHASE 4)
// ==========================================

export const getRecentSearchesDB = async (): Promise<string[]> => {
  return [...memoryStore.recentSearches];
};

export const addRecentSearchDB = async (query: string): Promise<string[]> => {
  const clean = query.trim();
  if (!clean) return [...memoryStore.recentSearches];

  const idx = memoryStore.recentSearches.indexOf(clean);
  if (idx > -1) {
    memoryStore.recentSearches.splice(idx, 1);
  }
  memoryStore.recentSearches.unshift(clean);
  if (memoryStore.recentSearches.length > 10) {
    memoryStore.recentSearches.pop();
  }
  return [...memoryStore.recentSearches];
};

export const clearRecentSearchesDB = async (): Promise<void> => {
  memoryStore.recentSearches = [];
};

export const getPopularSearchesDB = async (): Promise<string[]> => {
  return [
    'Atta & Flours',
    'Farm Fresh Milk',
    'boAt TWS Earbuds',
    'Maggi 2-Minute',
    'Dove Body Wash',
    'Yoga Mat',
    'Pampers Diapers',
    'Ferrero Rocher',
  ];
};

export const searchProductsAdvancedDB = async (options: {
  query?: string;
  category?: string;
  subcategory?: string;
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
  brand?: string;
  sortBy?: 'popularity' | 'price-asc' | 'price-desc' | 'rating' | 'newest';
}): Promise<Product[]> => {
  let results = [...memoryStore.products];

  if (options.category && options.category !== 'all') {
    const targetCats = mapCategoryToLegacy(options.category);
    results = results.filter((p) => targetCats.includes(p.category));
  }

  if (options.subcategory && options.subcategory !== 'All') {
    results = results.filter(
      (p) => p.subcategory.toLowerCase() === options.subcategory!.toLowerCase()
    );
  }

  if (options.query && options.query.trim().length > 0) {
    const q = options.query.toLowerCase().trim();
    results = results.filter((p) => {
      const matchName = p.name.toLowerCase().includes(q);
      const matchBrand = p.brand && p.brand.toLowerCase().includes(q);
      const matchSub = p.subcategory.toLowerCase().includes(q);
      const matchDesc = p.description.toLowerCase().includes(q);
      const matchTags = p.tags?.some((t) => t.toLowerCase().includes(q));
      const matchAttrs = p.attributes?.some((a) => a.value.toLowerCase().includes(q));
      return matchName || matchBrand || matchSub || matchDesc || matchTags || matchAttrs;
    });
  }

  if (options.brand && options.brand !== 'All Brands') {
    results = results.filter(
      (p) => p.brand && p.brand.toLowerCase() === options.brand!.toLowerCase()
    );
  }

  if (options.minPrice !== undefined) {
    results = results.filter((p) => p.price >= options.minPrice!);
  }

  if (options.maxPrice !== undefined) {
    results = results.filter((p) => p.price <= options.maxPrice!);
  }

  if (options.inStockOnly) {
    results = results.filter((p) => p.inStock && p.stockCount > 0);
  }

  // Sorting
  switch (options.sortBy) {
    case 'price-asc':
      results.sort((a, b) => a.price - b.price);
      break;
    case 'price-desc':
      results.sort((a, b) => b.price - a.price);
      break;
    case 'rating':
      results.sort((a, b) => b.rating - a.rating);
      break;
    case 'newest':
      results.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      break;
    case 'popularity':
    default:
      results.sort((a, b) => b.reviewsCount - a.reviewsCount);
      break;
  }

  return results;
};

// ============================================================
// PHASE 2: SMART BUDGET SHOPPING — CUSTOMER-ISOLATED PREFERENCES
// ============================================================
const budgetPreferencesStore = new Map<string, BudgetPreference>();

export const saveBudgetPreferenceDB = async (
  pref: BudgetPreference
): Promise<BudgetPreference> => {
  const key = String(pref.customerId || 'guest').trim();
  const safeBudget = Number.isFinite(pref.budgetRupees) && pref.budgetRupees > 0
    ? Math.round(pref.budgetRupees)
    : 500;
  const record: BudgetPreference = {
    ...pref,
    customerId: key,
    budgetRupees: safeBudget,
    updatedAt: new Date().toISOString(),
  };
  budgetPreferencesStore.set(key, record);
  await saveLocalRecord(`qm_budget_${key}`, record);
  return record;
};

export const getBudgetPreferenceDB = async (
  customerId: string
): Promise<BudgetPreference | null> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return budgetPreferencesStore.get(key) || null;
};

export const clearBudgetPreferenceDB = async (customerId: string): Promise<void> => {
  const key = String(customerId || 'guest').trim();
  budgetPreferencesStore.delete(key);
  await deleteLocalRecord(`qm_budget_${key}`);
};

// ============================================================
// PHASE 3: MY KITCHEN — CUSTOMER-ISOLATED HOUSEHOLD INVENTORY
// ============================================================
const kitchenInventoryStore = new Map<string, KitchenInventoryItem[]>();
const kitchenConsumptionStore = new Map<string, InventoryConsumptionEntry[]>();

export const getKitchenInventoryDB = async (
  customerId: string
): Promise<KitchenInventoryItem[]> => {
  const key = String(customerId || 'guest').trim();
  if (!key || key.toLowerCase() === 'guest') return [];
  await hydrateSmartStoresFromSQLite(key);
  return [...(kitchenInventoryStore.get(key) || [])];
};

export const upsertKitchenItemDB = async (
  customerId: string,
  item: KitchenInventoryItem
): Promise<KitchenInventoryItem[]> => {
  const key = String(customerId || 'guest').trim();
  if (!key || key.toLowerCase() === 'guest') return [];
  await hydrateSmartStoresFromSQLite(key);
  const current = [...(kitchenInventoryStore.get(key) || [])];
  const safeItem: KitchenInventoryItem = {
    ...item,
    customerId: key,
    availableQuantity: sanitizeQuantity(item.availableQuantity),
    purchasedQuantity: Math.max(0.01, sanitizeQuantity(item.purchasedQuantity)),
    minStockThreshold: sanitizeQuantity(item.minStockThreshold),
    lastUpdatedAt: new Date().toISOString(),
  };
  const idx = current.findIndex((i) => i.id === safeItem.id);
  if (idx >= 0) {
    current[idx] = safeItem;
  } else {
    current.unshift(safeItem);
  }
  kitchenInventoryStore.set(key, current);
  await saveLocalRecord(`qm_kitchen_${key}`, current);
  return current;
};

export const deleteKitchenItemDB = async (
  customerId: string,
  itemId: string
): Promise<KitchenInventoryItem[]> => {
  const key = String(customerId || 'guest').trim();
  if (!key || key.toLowerCase() === 'guest') return [];
  await hydrateSmartStoresFromSQLite(key);
  const next = (kitchenInventoryStore.get(key) || []).filter((i) => i.id !== itemId);
  kitchenInventoryStore.set(key, next);
  await saveLocalRecord(`qm_kitchen_${key}`, next);
  return next;
};

export const recordKitchenConsumptionDB = async (
  entry: Omit<InventoryConsumptionEntry, 'id' | 'recordedAt'>
): Promise<InventoryConsumptionEntry> => {
  const key = String(entry.customerId || 'guest').trim();
  const record: InventoryConsumptionEntry = {
    ...entry,
    customerId: key,
    id: `cons-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    recordedAt: new Date().toISOString(),
  };
  if (!key || key.toLowerCase() === 'guest') return record;
  const list = [...(kitchenConsumptionStore.get(key) || [])];
  list.unshift(record);
  kitchenConsumptionStore.set(key, list.slice(0, 100));
  return record;
};

export const getKitchenConsumptionHistoryDB = async (
  customerId: string
): Promise<InventoryConsumptionEntry[]> => {
  const key = String(customerId || 'guest').trim();
  if (!key || key.toLowerCase() === 'guest') return [];
  return [...(kitchenConsumptionStore.get(key) || [])];
};

// ============================================================
// PHASE 3 (STEP 4): HEALTHY SHOPPING — DIETARY PREFERENCES
// ============================================================
const dietaryPreferencesStore = new Map<string, DietaryPreferences>();

export const saveDietaryPreferencesDB = async (
  pref: DietaryPreferences
): Promise<DietaryPreferences> => {
  const key = String(pref.customerId || 'guest').trim();
  const record: DietaryPreferences = {
    ...pref,
    customerId: key,
    updatedAt: new Date().toISOString(),
  };
  dietaryPreferencesStore.set(key, record);
  await saveLocalRecord(`qm_dietary_${key}`, record);
  return record;
};

export const getDietaryPreferencesDB = async (
  customerId: string
): Promise<DietaryPreferences | null> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return dietaryPreferencesStore.get(key) || null;
};

// ============================================================
// PHASE 3 (STEP 5): EXPIRY REMINDER PREFERENCES
// ============================================================
const expiryReminderPrefStore = new Map<string, ExpiryReminderPreference>();

export const saveExpiryReminderPrefDB = async (
  pref: ExpiryReminderPreference
): Promise<ExpiryReminderPreference> => {
  const key = String(pref.customerId || 'guest').trim();
  const record: ExpiryReminderPreference = {
    ...pref,
    customerId: key,
    updatedAt: new Date().toISOString(),
  };
  expiryReminderPrefStore.set(key, record);
  await saveLocalRecord(`qm_expiry_${key}`, record);
  return record;
};

export const getExpiryReminderPrefDB = async (
  customerId: string
): Promise<ExpiryReminderPreference | null> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return expiryReminderPrefStore.get(key) || null;
};

// ============================================================
// PHASE 5 (STEP 1): QUICKMART REWARDS — CUSTOMER-ISOLATED LEDGER
// ============================================================
const rewardsLedgerStore = new Map<string, RewardTransaction[]>();
const appliedRewardStore = new Map<string, AppliedRewardRedemption | null>();

export const getRewardLedgerDB = async (
  customerId: string
): Promise<RewardTransaction[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(rewardsLedgerStore.get(key) || [])];
};

export const saveRewardLedgerDB = async (
  customerId: string,
  ledger: RewardTransaction[]
): Promise<RewardTransaction[]> => {
  const key = String(customerId || 'guest').trim();
  // Deduplicate by idempotencyKey
  const seen = new Set<string>();
  const unique: RewardTransaction[] = [];
  for (const tx of ledger) {
    if (seen.has(tx.idempotencyKey)) continue;
    seen.add(tx.idempotencyKey);
    unique.push({ ...tx, customerId: key });
  }
  rewardsLedgerStore.set(key, unique);
  return unique;
};

export const appendRewardTransactionDB = async (
  customerId: string,
  tx: RewardTransaction
): Promise<RewardTransaction[]> => {
  const key = String(customerId || 'guest').trim();
  const current = [...(rewardsLedgerStore.get(key) || [])];
  if (current.some((t) => t.idempotencyKey === tx.idempotencyKey)) {
    return current;
  }
  const next = [{ ...tx, customerId: key }, ...current];
  rewardsLedgerStore.set(key, next);
  return next;
};

export const getAppliedRewardRedemptionDB = async (
  customerId: string
): Promise<AppliedRewardRedemption | null> => {
  const key = String(customerId || 'guest').trim();
  return appliedRewardStore.get(key) || null;
};

export const setAppliedRewardRedemptionDB = async (
  customerId: string,
  redemption: AppliedRewardRedemption | null
): Promise<AppliedRewardRedemption | null> => {
  const key = String(customerId || 'guest').trim();
  appliedRewardStore.set(key, redemption ? { ...redemption, customerId: key } : null);
  return appliedRewardStore.get(key) || null;
};

// ============================================================
// PHASE 5 (STEP 2): REFER & EARN — CUSTOMER-ISOLATED STORAGE
// ============================================================
const referralProfileStore = new Map<string, CustomerReferralProfile>();
const referralRecordsStore = new Map<string, ReferralRecord[]>();

export const getReferralProfileDB = async (
  customerId: string
): Promise<CustomerReferralProfile | null> => {
  const key = String(customerId || 'guest').trim();
  return referralProfileStore.get(key) || null;
};

export const saveReferralProfileDB = async (
  customerId: string,
  profile: CustomerReferralProfile
): Promise<CustomerReferralProfile> => {
  const key = String(customerId || 'guest').trim();
  const record = { ...profile, customerId: key };
  referralProfileStore.set(key, record);
  return record;
};

export const getReferralRecordsDB = async (
  customerId: string
): Promise<ReferralRecord[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(referralRecordsStore.get(key) || [])];
};

export const upsertReferralRecordDB = async (
  customerId: string,
  record: ReferralRecord
): Promise<ReferralRecord[]> => {
  const key = String(customerId || 'guest').trim();
  const current = [...(referralRecordsStore.get(key) || [])];
  const safe = { ...record, referrerCustomerId: key, updatedAt: new Date().toISOString() };
  const idx = current.findIndex((r) => r.id === safe.id);
  if (idx >= 0) current[idx] = safe;
  else current.unshift(safe);
  referralRecordsStore.set(key, current);
  return current;
};

// ============================================================
// PHASE 5 (STEP 3): QUICKMART PLUS — CUSTOMER-ISOLATED MEMBERSHIP
// ============================================================
const membershipStore = new Map<string, CustomerMembership | null>();

export const getMembershipDB = async (
  customerId: string
): Promise<CustomerMembership | null> => {
  const key = String(customerId || 'guest').trim();
  return membershipStore.get(key) || null;
};

export const saveMembershipDB = async (
  customerId: string,
  membership: CustomerMembership | null
): Promise<CustomerMembership | null> => {
  const key = String(customerId || 'guest').trim();
  membershipStore.set(key, membership ? { ...membership, customerId: key } : null);
  return membershipStore.get(key) || null;
};

// ============================================================
// PHASE 5 (STEPS 3–5): FAMILY LISTS, FAMILY CART & SUBSCRIPTIONS
// ============================================================
const familyProfileStore = new Map<string, FamilyProfile>();
const familyListsStore = new Map<string, FamilyShoppingList[]>();
const familyCartStore = new Map<string, FamilyCartItem[]>();
const subscriptionsStore = new Map<string, GrocerySubscription[]>();

export const getFamilyProfileDB = async (customerId: string): Promise<FamilyProfile | null> => {
  const key = String(customerId || 'guest').trim();
  return familyProfileStore.get(key) || null;
};

export const saveFamilyProfileDB = async (
  customerId: string,
  profile: FamilyProfile
): Promise<FamilyProfile> => {
  const key = String(customerId || 'guest').trim();
  const safe = { ...profile, customerId: key, updatedAt: new Date().toISOString() };
  familyProfileStore.set(key, safe);
  return safe;
};

export const getFamilyListsDB = async (customerId: string): Promise<FamilyShoppingList[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(familyListsStore.get(key) || [])];
};

export const saveFamilyListsDB = async (
  customerId: string,
  lists: FamilyShoppingList[]
): Promise<FamilyShoppingList[]> => {
  const key = String(customerId || 'guest').trim();
  const safe = lists.map((l) => ({ ...l, customerId: key }));
  familyListsStore.set(key, safe);
  return safe;
};

export const getFamilyCartDB = async (customerId: string): Promise<FamilyCartItem[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(familyCartStore.get(key) || [])];
};

export const saveFamilyCartDB = async (
  customerId: string,
  items: FamilyCartItem[]
): Promise<FamilyCartItem[]> => {
  const key = String(customerId || 'guest').trim();
  familyCartStore.set(key, [...items]);
  return [...items];
};

export const getSubscriptionsDB = async (customerId: string): Promise<GrocerySubscription[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(subscriptionsStore.get(key) || [])];
};

export const saveSubscriptionsDB = async (
  customerId: string,
  subs: GrocerySubscription[]
): Promise<GrocerySubscription[]> => {
  const key = String(customerId || 'guest').trim();
  const safe = subs.map((s) => ({ ...s, customerId: key }));
  subscriptionsStore.set(key, safe);
  return safe;
};

// ============================================================
// PHASE 6 (PART A): RECOMMENDATION PREFERENCES & SAVED ITEMS
// ============================================================
const recommendationPrefsStore = new Map<string, RecommendationPreferences>();

const defaultRecPrefs = (customerId: string): RecommendationPreferences => ({
  customerId,
  personalizationEnabled: true,
  dismissedPredictionIds: [],
  savedOfferIds: [],
  savedRecipeIds: [],
  updatedAt: new Date().toISOString(),
});

export const getRecommendationPrefsDB = async (
  customerId: string
): Promise<RecommendationPreferences> => {
  const key = String(customerId || 'guest').trim();
  return recommendationPrefsStore.get(key) || defaultRecPrefs(key);
};

export const saveRecommendationPrefsDB = async (
  customerId: string,
  prefs: Partial<RecommendationPreferences>
): Promise<RecommendationPreferences> => {
  const key = String(customerId || 'guest').trim();
  const current = recommendationPrefsStore.get(key) || defaultRecPrefs(key);
  const next: RecommendationPreferences = {
    ...current,
    ...prefs,
    customerId: key,
    updatedAt: new Date().toISOString(),
  };
  recommendationPrefsStore.set(key, next);
  return next;
};

export const resetRecommendationPrefsDB = async (
  customerId: string
): Promise<RecommendationPreferences> => {
  const key = String(customerId || 'guest').trim();
  const fresh = defaultRecPrefs(key);
  recommendationPrefsStore.set(key, fresh);
  return fresh;
};

// ============================================================
// PHASE 6 (PART B): VOICE COMMANDS, SCANNED LISTS & ASSISTANT HISTORY
// ============================================================
export interface VoiceCommandHistoryItem {
  id: string;
  customerId: string;
  rawCommand: string;
  intent: string;
  summary: string;
  createdAt: string;
}

export interface SavedScannedListRecord {
  id: string;
  customerId: string;
  title: string;
  rawText: string;
  matchedItems: Array<{ productId: string; productName: string; quantity: number; price: number }>;
  unmatchedItems: Array<{ rawLine: string; quantity: number; unit: string }>;
  purchasedProductIds?: string[];
  createdAt: string;
}

export interface AssistantHistoryEntry {
  id: string;
  customerId: string;
  channel: 'smart_assistant' | 'support_assistant';
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

const voiceCommandHistoryStore = new Map<string, VoiceCommandHistoryItem[]>();
const scannedListsStore = new Map<string, SavedScannedListRecord[]>();
const assistantHistoryStore = new Map<string, AssistantHistoryEntry[]>();

export const getVoiceHistoryDB = async (
  customerId: string
): Promise<VoiceCommandHistoryItem[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(voiceCommandHistoryStore.get(key) || [])];
};

export const addVoiceHistoryDB = async (
  customerId: string,
  entry: Omit<VoiceCommandHistoryItem, 'id' | 'customerId' | 'createdAt'>
): Promise<VoiceCommandHistoryItem[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = voiceCommandHistoryStore.get(key) || [];
  const next: VoiceCommandHistoryItem = {
    id: `vh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    customerId: key,
    rawCommand: entry.rawCommand,
    intent: entry.intent,
    summary: entry.summary,
    createdAt: new Date().toISOString(),
  };
  const updated = [next, ...existing].slice(0, 25);
  voiceCommandHistoryStore.set(key, updated);
  return [...updated];
};

export const clearVoiceHistoryDB = async (customerId: string): Promise<void> => {
  const key = String(customerId || 'guest').trim();
  voiceCommandHistoryStore.set(key, []);
};

export const getScannedListsDB = async (
  customerId: string
): Promise<SavedScannedListRecord[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return [...(scannedListsStore.get(key) || [])];
};

export const saveScannedListDB = async (
  customerId: string,
  record: Omit<SavedScannedListRecord, 'id' | 'customerId' | 'createdAt'>
): Promise<SavedScannedListRecord[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  const existing = scannedListsStore.get(key) || [];
  const created: SavedScannedListRecord = {
    id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    customerId: key,
    title: record.title,
    rawText: record.rawText,
    matchedItems: record.matchedItems,
    unmatchedItems: record.unmatchedItems,
    purchasedProductIds: record.purchasedProductIds || [],
    createdAt: new Date().toISOString(),
  };
  const updated = [created, ...existing].slice(0, 20);
  scannedListsStore.set(key, updated);
  await saveLocalRecord(`qm_lists_${key}`, updated);
  return [...updated];
};

export const updateScannedListDB = async (
  customerId: string,
  listId: string,
  updates: Partial<SavedScannedListRecord>
): Promise<SavedScannedListRecord[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  const existing = scannedListsStore.get(key) || [];
  const updated = existing.map((l) => (l.id === listId ? { ...l, ...updates, id: l.id, customerId: key } : l));
  scannedListsStore.set(key, updated);
  await saveLocalRecord(`qm_lists_${key}`, updated);
  return [...updated];
};

export const deleteScannedListDB = async (
  customerId: string,
  listId: string
): Promise<SavedScannedListRecord[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  const existing = scannedListsStore.get(key) || [];
  const updated = existing.filter((l) => l.id !== listId);
  scannedListsStore.set(key, updated);
  await saveLocalRecord(`qm_lists_${key}`, updated);
  return [...updated];
};

export const getAssistantHistoryDB = async (
  customerId: string,
  channel: 'smart_assistant' | 'support_assistant'
): Promise<AssistantHistoryEntry[]> => {
  const key = `${String(customerId || 'guest').trim()}_${channel}`;
  return [...(assistantHistoryStore.get(key) || [])];
};

export const appendAssistantHistoryDB = async (
  customerId: string,
  channel: 'smart_assistant' | 'support_assistant',
  entries: Array<{ role: 'user' | 'assistant'; text: string }>
): Promise<AssistantHistoryEntry[]> => {
  const cid = String(customerId || 'guest').trim();
  const key = `${cid}_${channel}`;
  const existing = assistantHistoryStore.get(key) || [];
  const added: AssistantHistoryEntry[] = entries.map((e, idx) => ({
    id: `ah_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
    customerId: cid,
    channel,
    role: e.role,
    text: e.text,
    createdAt: new Date().toISOString(),
  }));
  const updated = [...existing, ...added].slice(-40);
  assistantHistoryStore.set(key, updated);
  return [...updated];
};

export const clearAssistantHistoryDB = async (
  customerId: string,
  channel: 'smart_assistant' | 'support_assistant'
): Promise<void> => {
  const cid = String(customerId || 'guest').trim();
  assistantHistoryStore.set(`${cid}_${channel}`, []);
};

// ============================================================
// PHASE 7 PART A: MONTHLY PLANNER, ALERTS, PRODUCT REQUESTS & FEEDBACK
// ============================================================
const monthlyPlanPrefsStore = new Map<string, MonthlyPlanPreference>();
const productAlertsStore = new Map<string, ProductAlertRecord[]>();
const productRequestDraftsStore = new Map<string, ProductRequestDraft[]>();
const customerFeedbackDraftsStore = new Map<string, CustomerFeedbackDraft[]>();

export const getMonthlyPlanPrefsDB = async (
  customerId: string
): Promise<MonthlyPlanPreference> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return (
    monthlyPlanPrefsStore.get(key) || {
      customerId: key,
      monthlyBudgetRupees: 4000,
      horizon: 'monthly',
      householdSize: '2',
      categoryWeights: { ...DEFAULT_CATEGORY_BUDGET_WEIGHTS },
      updatedAt: new Date().toISOString(),
    }
  );
};

export const saveMonthlyPlanPrefsDB = async (
  customerId: string,
  updates: Partial<MonthlyPlanPreference>
): Promise<MonthlyPlanPreference> => {
  const key = String(customerId || 'guest').trim();
  const current = await getMonthlyPlanPrefsDB(key);
  const next: MonthlyPlanPreference = {
    ...current,
    ...updates,
    customerId: key,
    updatedAt: new Date().toISOString(),
  };
  monthlyPlanPrefsStore.set(key, next);
  await saveLocalRecord(`qm_monthly_plan_${key}`, next);
  return next;
};

export const getProductAlertsDB = async (
  customerId: string
): Promise<ProductAlertRecord[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return [...(productAlertsStore.get(key) || [])];
};

export const saveProductAlertsDB = async (
  customerId: string,
  alerts: ProductAlertRecord[]
): Promise<ProductAlertRecord[]> => {
  const key = String(customerId || 'guest').trim();
  const next = alerts.map((a) => ({ ...a, customerId: key }));
  productAlertsStore.set(key, next);
  await saveLocalRecord(`qm_alerts_${key}`, next);
  return [...next];
};

export const upsertProductAlertDB = async (
  customerId: string,
  entry: Omit<ProductAlertRecord, 'id' | 'customerId' | 'createdAt' | 'updatedAt'>
): Promise<ProductAlertRecord[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  const existing = productAlertsStore.get(key) || [];
  const nowIso = new Date().toISOString();
  const matchIdx = existing.findIndex(
    (a) =>
      a.productId === entry.productId &&
      (a.variantId || '') === (entry.variantId || '') &&
      a.type === entry.type
  );
  if (matchIdx >= 0) {
    const updated = existing.map((a, idx) =>
      idx === matchIdx ? { ...a, ...entry, status: 'active' as const, updatedAt: nowIso } : a
    );
    productAlertsStore.set(key, updated);
    await saveLocalRecord(`qm_alerts_${key}`, updated);
    return [...updated];
  }
  const created: ProductAlertRecord = {
    id: `alt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    customerId: key,
    ...entry,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const updated = [created, ...existing];
  productAlertsStore.set(key, updated);
  await saveLocalRecord(`qm_alerts_${key}`, updated);
  return [...updated];
};

export const toggleProductAlertPauseDB = async (
  customerId: string,
  alertId: string
): Promise<ProductAlertRecord[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = productAlertsStore.get(key) || [];
  const nowIso = new Date().toISOString();
  const updated = existing.map((a) =>
    a.id === alertId
      ? {
          ...a,
          status: a.status === 'active' ? ('paused' as const) : ('active' as const),
          updatedAt: nowIso,
        }
      : a
  );
  productAlertsStore.set(key, updated);
  await saveLocalRecord(`qm_alerts_${key}`, updated);
  return [...updated];
};

export const deleteProductAlertDB = async (
  customerId: string,
  alertId: string
): Promise<ProductAlertRecord[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = productAlertsStore.get(key) || [];
  const updated = existing.filter((a) => a.id !== alertId);
  productAlertsStore.set(key, updated);
  await saveLocalRecord(`qm_alerts_${key}`, updated);
  return [...updated];
};

export const getProductRequestDraftsDB = async (
  customerId: string
): Promise<ProductRequestDraft[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(productRequestDraftsStore.get(key) || [])];
};

export const saveProductRequestDraftDB = async (
  customerId: string,
  draft: ProductRequestDraft
): Promise<ProductRequestDraft[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = productRequestDraftsStore.get(key) || [];
  const updated = [{ ...draft, customerId: key }, ...existing].slice(0, 30);
  productRequestDraftsStore.set(key, updated);
  return [...updated];
};

export const deleteProductRequestDraftDB = async (
  customerId: string,
  draftId: string
): Promise<ProductRequestDraft[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = productRequestDraftsStore.get(key) || [];
  const updated = existing.filter((d) => d.id !== draftId);
  productRequestDraftsStore.set(key, updated);
  return [...updated];
};

export const getCustomerFeedbackDraftsDB = async (
  customerId: string
): Promise<CustomerFeedbackDraft[]> => {
  const key = String(customerId || 'guest').trim();
  return [...(customerFeedbackDraftsStore.get(key) || [])];
};

export const saveCustomerFeedbackDraftDB = async (
  customerId: string,
  draft: CustomerFeedbackDraft
): Promise<CustomerFeedbackDraft[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = customerFeedbackDraftsStore.get(key) || [];
  const updated = [{ ...draft, customerId: key }, ...existing].slice(0, 30);
  customerFeedbackDraftsStore.set(key, updated);
  return [...updated];
};

export const deleteCustomerFeedbackDraftDB = async (
  customerId: string,
  draftId: string
): Promise<CustomerFeedbackDraft[]> => {
  const key = String(customerId || 'guest').trim();
  const existing = customerFeedbackDraftsStore.get(key) || [];
  const updated = existing.filter((d) => d.id !== draftId);
  customerFeedbackDraftsStore.set(key, updated);
  return [...updated];
};

// ============================================================
// PHASE 7 PART B: DELIVERY & PACKAGING PREFERENCES STORE
// ============================================================
export interface CustomerDeliveryPreference {
  customerId: string;
  deliveryType: DeliveryType;
  scheduledDate: string | null;
  scheduledTimeSlot: string | null;
  packagingPreference: PackagingPreference;
  updatedAt: string;
}

const deliveryPreferencesStore = new Map<string, CustomerDeliveryPreference>();

export const getDeliveryPreferenceDB = async (
  customerId: string
): Promise<CustomerDeliveryPreference> => {
  const key = String(customerId || 'guest').trim();
  return (
    deliveryPreferencesStore.get(key) || {
      customerId: key,
      deliveryType: 'standard',
      scheduledDate: null,
      scheduledTimeSlot: null,
      packagingPreference: 'standard',
      updatedAt: new Date().toISOString(),
    }
  );
};

export const saveDeliveryPreferenceDB = async (
  customerId: string,
  updates: Partial<CustomerDeliveryPreference>
): Promise<CustomerDeliveryPreference> => {
  const key = String(customerId || 'guest').trim();
  const current = await getDeliveryPreferenceDB(key);
  const next: CustomerDeliveryPreference = {
    ...current,
    ...updates,
    customerId: key,
    updatedAt: new Date().toISOString(),
  };
  deliveryPreferencesStore.set(key, next);
  return next;
};

// ============================================================
// CONSOLIDATED MODULE 4: WEEKLY MEAL PLANNER STORE
// ============================================================
const weeklyMealPlanStore = new Map<string, WeeklyMealPlanEntry[]>();

export const getWeeklyMealPlanDB = async (
  customerId: string
): Promise<WeeklyMealPlanEntry[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return [...(weeklyMealPlanStore.get(key) || [])];
};

export const saveWeeklyMealPlanDB = async (
  customerId: string,
  entries: WeeklyMealPlanEntry[]
): Promise<WeeklyMealPlanEntry[]> => {
  const key = String(customerId || 'guest').trim();
  const next = entries.map((e) => ({ ...e }));
  weeklyMealPlanStore.set(key, next);
  await saveLocalRecord(`qm_weekly_meals_${key}`, next);
  return [...next];
};

// ============================================================
// PHASE 11C: SMART QUANTITY CALCULATOR PERSISTENCE (PRIVATE)
// ============================================================
const quantityCalcPrefsStore = new Map<string, QuantityCalculatorPrefs>();

export const getQuantityCalculatorPrefsDB = async (
  customerId: string
): Promise<QuantityCalculatorPrefs | null> => {
  const key = String(customerId || 'guest').trim();
  if (!key || key.toLowerCase() === 'guest') return null;
  await hydrateSmartStoresFromSQLite(key);
  return quantityCalcPrefsStore.get(key) || null;
};

export const saveQuantityCalculatorPrefsDB = async (
  customerId: string,
  prefs: QuantityCalculatorPrefs
): Promise<QuantityCalculatorPrefs | null> => {
  const key = String(customerId || 'guest').trim();
  if (!key || key.toLowerCase() === 'guest') return null;
  const safe: QuantityCalculatorPrefs = {
    ...prefs,
    customerId: key,
    updatedAt: new Date().toISOString(),
  };
  quantityCalcPrefsStore.set(key, safe);
  await saveLocalRecord(`qm_qty_calc_${key}`, safe);
  return { ...safe };
};

// ============================================================
// PHASE 11A: SAVED CART FOR LATER & SUBSTITUTION PREFERENCES
// ============================================================
const savedForLaterStore = new Map<string, SavedForLaterItem[]>();
const substitutionPrefsStore = new Map<string, CustomerSubstitutionPreferences>();

export const getSavedForLaterDB = async (customerId: string): Promise<SavedForLaterItem[]> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return [...(savedForLaterStore.get(key) || [])];
};

export const saveSavedForLaterDB = async (
  customerId: string,
  items: SavedForLaterItem[]
): Promise<SavedForLaterItem[]> => {
  const key = String(customerId || 'guest').trim();
  const next = items.map((i) => ({ ...i }));
  savedForLaterStore.set(key, next);
  await saveLocalRecord(`qm_saved_for_later_${key}`, next);
  return [...next];
};

export const getSubstitutionPreferencesDB = async (
  customerId: string
): Promise<CustomerSubstitutionPreferences> => {
  const key = String(customerId || 'guest').trim();
  await hydrateSmartStoresFromSQLite(key);
  return substitutionPrefsStore.get(key) || createDefaultSubstitutionPreferences(key);
};

export const saveSubstitutionPreferencesDB = async (
  customerId: string,
  updates: Partial<CustomerSubstitutionPreferences>
): Promise<CustomerSubstitutionPreferences> => {
  const key = String(customerId || 'guest').trim();
  const current = await getSubstitutionPreferencesDB(key);
  const next: CustomerSubstitutionPreferences = {
    ...current,
    ...updates,
    customerId: key,
    itemOverrides: updates.itemOverrides || current.itemOverrides || {},
    updatedAt: new Date().toISOString(),
  };
  substitutionPrefsStore.set(key, next);
  await saveLocalRecord(`qm_substitution_prefs_${key}`, next);
  return { ...next };
};













