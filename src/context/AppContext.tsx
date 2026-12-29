import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Platform } from 'react-native';
import { FIREBASE_CONFIG, getFirebaseAuth } from '../services/firebase';
import {
  Product,
  CartItem,
  Order,
  OrderStage,
  Coupon,
  FirestoreCoupon,
  BillBreakdown,
  PaymentMethodType,
  CategoryId,
  Category,
  ProductVariant,
  DeliveryAddress,
  DeliveryZone,
  DeliveryType,
  PackagingPreference,
  ServiceabilityEvaluation,
  CustomerNotification,
  NotificationPreferences,
  SupportTicket,
  SupportTicketCategory,
  OrderReview,
} from '../types';
import {
  cleanupDeviceTokenOnLogout,
  markAllNotificationsAsReadInFirestore,
  markNotificationAsReadInFirestore,
  registerAndSyncFcmDeviceToken,
  subscribeToCustomerNotifications,
  subscribeToFcmInteractions,
  updatePromotionalOptInOnDevice,
} from '../services/notificationService';
import {
  createSupportTicketInFirestore,
  submitOrderReviewInFirestore,
  subscribeToCustomerReviews,
  subscribeToCustomerSupportTickets,
} from '../services/supportReviewService';
import { PRODUCTS, CATEGORIES } from '../data/products';
import { isDeactivatedProductId } from '../data/deactivatedProductIds';
import testCouponsData from '../data/testCoupons.json';
import {
  calculateBillBreakdown,
  evaluateCouponPreview,
  filterActiveUnexpiredCoupons,
  formatPaise,
  fromPaise,
  revalidateAppliedCoupon,
  toPaise,
} from '../services/billingService';
import {
  normalizeDeliveryType,
  normalizePackagingPreference,
  validateGiftOrderInput,
  validateScheduledSelection,
} from '../services/deliveryOptionsService';
import {
  subscribeToUserCart,
  syncCartItemToFirestore,
  removeCartItemFromFirestore,
  clearUserCartInFirestore,
  mergeGuestCartIntoFirestore,
  hydrateCartDocsWithCatalog,
} from '../services/cartSyncService';
import {
  fetchCouponsFromFirestore,
  subscribeToCustomerOrders,
  submitOrderWithTrustedInterface,
  isCancellableOrderStatus,
  generateIdempotencyKey,
} from '../services/orderBackendService';
import {
  getAllProductsWithFirestore,
  fetchCategoriesFromFirestore,
  fetchProductFromServerVerified,
  subscribeToProducts,
  subscribeToProduct,
  subscribeToCategories,
} from '../services/productService';
import {
  CustomerProfile,
  extractTenDigitPhone,
  registerCustomerWithFirebase,
  loginCustomerWithFirebase,
  sendCustomerPasswordReset,
  resendCustomerVerificationEmail,
  refreshCustomerEmailVerification,
  updateCustomerProfileInFirestore,
  logoutFirebaseCustomer,
  subscribeToAuthChanges,
  subscribeToCustomerProfile,
} from '../services/authService';
import {
  AddressFormInput,
  evaluatePinServiceability,
  formatFullAddressLine,
  normalizeAddressType,
  toCustomerAddressSnapshot,
  toDeliveryAddress,
  subscribeToCustomerAddresses,
  addCustomerAddressToFirestore,
  updateCustomerAddressInFirestore,
  setDefaultCustomerAddressInFirestore,
  deleteCustomerAddressFromFirestore,
} from '../services/addressService';
import {
  LocalUser,
  initDatabase,
  loginUserDB,
  registerUserDB,
  getSessionDB,
  saveSessionDB,
  clearSessionDB,
  updateUserDB,
  saveCartDB,
  loadCartDB,
  clearCartDB,
  loadAccountCartDB,
  saveAccountCartDB,
  clearAccountCartDB,
  loadCustomerAddressesDB,
  saveCustomerAddressesDB,
  saveOrderDB,
  loadPersistedOrdersDB,
  savePersistedOrdersDB,
  mergeOrderHistory,
  addCategoryDB,
  updateCategoryDB,
  deleteCategoryDB,
  addSubcategoryDB,
  deleteSubcategoryDB,
  addProductDB,
  updateProductDB,
  deleteProductDB,
  addToRecentlyViewedDB,
  getRecentlyViewedDB,
  getDeliveryAddressesDB,
  addDeliveryAddressDB,
  updateDeliveryAddressDB,
  deleteDeliveryAddressDB,
  setDefaultDeliveryAddressDB,
  clearPrivateUserCacheDB,
  checkServiceabilityDB,
  getDeliveryZonesDB,
  getRecentSearchesDB,
  addRecentSearchDB,
  clearRecentSearchesDB,
  reserveOrderStockDB,
  releaseOrderStockDB,
  getInventoryReportDB,
  SavedForLaterItem,
  getSavedForLaterDB,
  saveSavedForLaterDB,
} from '../services/database';
import {
  clearAuthTokensSecure,
  getAuthTokensSecure,
  loadLocalRecord,
  saveAuthTokensSecure,
  saveLocalRecord,
} from '../services/localStorageService';
import {
  ensureBackendSessionFromFirebase,
  isBackendConfigured,
  QuickMartBackendApi,
} from '../services/apiClient';
import {
  CartConflictSummary,
  CartMergeStrategy,
  detectCartMergeConflict,
  isAuthSessionExpiredError,
  mergeAndRevalidateCarts,
  reconcilePendingOrderAttempt,
} from '../services/guestCheckoutService';

export interface PendingCheckoutDraft {
  selectedPayment?: PaymentMethodType;
  selectedInstruction?: string;
  selectedTip?: number;
  deliveryType?: DeliveryType;
  scheduledDate?: string;
  scheduledSlotId?: string;
  packagingPref?: PackagingPreference;
  isGift?: boolean;
  giftRecipient?: string;
  giftMessage?: string;
  giftWrapEnabled?: boolean;
  giftHidePrices?: boolean;
}

interface InventoryReportState {
  totalProducts: number;
  inStockCount: number;
  lowStockCount: number;
  outOfStockCount: number;
}

interface AppContextType {
  currentUser: LocalUser | null;
  authScreen: 'login' | 'register' | null;
  products: Product[];
  categories: Category[];
  cart: CartItem[];
  cartCount: number;
  cartSubtotal: number;
  cartTotal: number;
  billBreakdown: BillBreakdown;
  cartSyncStatus: 'guest-local' | 'synced' | 'offline-cache';
  availableCoupons: FirestoreCoupon[];
  checkoutModalVisible: boolean;
  openCheckoutModal: () => void;
  closeCheckoutModal: () => void;
  checkoutAuthPromptVisible: boolean;
  checkoutAuthPromptContext: {
    reason: 'checkout' | 'session_expired' | 'protected_feature';
    customMessage?: string;
  } | null;
  openCheckoutAuthPrompt: (
    reason?: 'checkout' | 'session_expired' | 'protected_feature',
    customMessage?: string
  ) => void;
  closeCheckoutAuthPrompt: () => void;
  proceedToAuthFromPrompt: (screen: 'login' | 'register') => void;
  pendingCheckoutAfterAuth: boolean;
  cancelAuthFlow: () => void;
  cartMergeConflict: {
    summary: CartConflictSummary;
    guestCart: CartItem[];
    accountCart: CartItem[];
  } | null;
  resolveCartMergeChoice: (strategy: CartMergeStrategy) => Promise<void>;
  pendingCheckoutIdempotencyKey: string | null;
  pendingCheckoutDraft: PendingCheckoutDraft | null;
  clearPendingCheckoutDraft: () => void;
  handleSessionExpiredDuringCheckout: (idempotencyKey?: string, draft?: PendingCheckoutDraft) => void;
  wishlist: string[];
  recentlyViewed: Product[];
  activeOrder: Order | null;
  selectedAddress: string;
  appliedCoupon: FirestoreCoupon | null;
  searchQuery: string;
  selectedCategory: CategoryId;
  activeTab: 'home' | 'categories' | 'search' | 'budget' | 'kitchen' | 'expiry-reminders' | 'buy-again' | 'healthy' | 'rewards' | 'refer-earn' | 'membership' | 'family-lists' | 'family-cart' | 'family-hub' | 'rewards-hub' | 'subscriptions' | 'recommended-meals' | 'offers-for-you' | 'voice-scan' | 'smart-assistant' | 'support-assistant' | 'spending-savings' | 'my-alerts' | 'shopping-collection' | 'pharmacy' | 'personal-care' | 'cafe-services' | 'superstore' | 'cart' | 'tracking' | 'profile' | 'policies';
  activePolicySlug: string;
  openPolicy: (slug: string) => void;
  activeCollectionId: 'campus-essentials' | 'office-essentials';
  setActiveCollectionId: (id: 'campus-essentials' | 'office-essentials') => void;
  supportInitialTab: 'chat' | 'product_request' | 'feedback';
  setSupportInitialTab: (tab: 'chat' | 'product_request' | 'feedback') => void;
  pendingProductRequestQuery: string;
  setPendingProductRequestQuery: (query: string) => void;
  selectedProduct: Product | null;
  toastMessage: string | null;

  // Delivery & Location
  addresses: DeliveryAddress[];
  selectedDeliveryAddress: DeliveryAddress | null;
  selectedAddressServiceability: ServiceabilityEvaluation;
  addressModalVisible: boolean;
  addressModalInitialMode: 'list' | 'add';
  editingAddressTarget: DeliveryAddress | null;
  openAddressModal: (mode?: 'list' | 'add', editTarget?: DeliveryAddress | null) => void;
  closeAddressModal: () => void;
  setSelectedDeliveryAddress: (addr: DeliveryAddress) => void;
  saveAddressEntry: (input: AddressFormInput, editingId?: string) => Promise<DeliveryAddress>;
  setDefaultDeliveryAddress: (id: string) => Promise<void>;
  addDeliveryAddress: (addr: Omit<DeliveryAddress, 'id'>) => Promise<DeliveryAddress>;
  updateDeliveryAddress: (id: string, updates: Partial<DeliveryAddress>) => Promise<boolean>;
  deleteDeliveryAddress: (id: string) => Promise<boolean>;
  checkPincodeServiceability: (pincode: string) => Promise<{ serviceable: boolean; zone?: DeliveryZone; message: string }>;
  deliveryZones: DeliveryZone[];

  // Advanced Search
  recentSearches: string[];
  addRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;

  // Inventory & Variants
  addToCartWithVariant: (product: Product, variant?: ProductVariant) => void;
  removeFromCartWithVariant: (productId: string, variantId?: string) => void;
  deleteFromCartWithVariant: (productId: string, variantId?: string) => void;
  getItemVariantQuantity: (productId: string, variantId?: string) => number;
  inventoryReport: InventoryReportState;
  refreshInventoryReport: () => Promise<void>;

  // Admin capabilities
  isAdmin: boolean;
  isAdminMode: boolean;
  setIsAdminMode: (mode: boolean) => void;
  initialLoginMode: 'customer' | 'admin';
  setInitialLoginMode: (mode: 'customer' | 'admin') => void;
  updateProduct: (productId: string, updates: Partial<Product>) => void;
  toggleProductStock: (productId: string) => void;
  addProduct: (product: Product) => void;
  deleteProduct: (productId: string) => void;
  addCategory: (cat: Category) => void;
  updateCategory: (id: string, updates: Partial<Category>) => void;
  deleteCategory: (id: string) => void;
  addSubcategory: (catId: string, subcategory: string) => void;
  deleteSubcategory: (catId: string, subcategory: string) => void;
  ordersList: Order[];
  updateOrderStatus: (orderId: string, status: OrderStage) => void;

  setAuthScreen: (screen: 'login' | 'register' | null) => void;
  customerProfile: CustomerProfile | null;
  authInitializing: boolean;
  login: (
    identifier: string,
    pass: string,
    mode?: 'customer' | 'admin'
  ) => Promise<{ success: boolean; error?: string }>;
  register: (
    name: string,
    mobile: string,
    pass: string,
    email?: string
  ) => Promise<{ success: boolean; error?: string; message?: string }>;
  sendPasswordReset: (
    email: string
  ) => Promise<{ success: boolean; error?: string; message?: string; devResetToken?: string }>;
  confirmPasswordReset: (
    token: string,
    newPassword: string
  ) => Promise<{ success: boolean; error?: string; message?: string }>;
  resendVerificationEmail: () => Promise<{ success: boolean; error?: string; message?: string }>;
  refreshEmailVerification: () => Promise<{ success: boolean; error?: string; message?: string }>;
  logout: () => Promise<void>;
  updateProfile: (name: string, mobile: string) => Promise<{ success: boolean; error?: string }>;

  addToCart: (product: Product, variant?: ProductVariant) => void;
  setCartItemQuantity: (
    product: Product,
    nextQuantity: number,
    variant?: ProductVariant,
    options?: { silent?: boolean }
  ) => void;
  addMultipleToCart: (
    product: Product,
    deltaQuantity: number,
    variant?: ProductVariant,
    options?: { silent?: boolean }
  ) => void;
  removeFromCart: (productId: string, variantId?: string) => void;
  deleteFromCart: (productId: string, variantId?: string) => void;
  clearCart: () => void;
  savedForLater: SavedForLaterItem[];
  saveCartItemForLater: (productId: string, variantId?: string) => Promise<void>;
  moveSavedItemToCart: (savedId: string) => Promise<void>;
  removeSavedForLaterItem: (savedId: string) => Promise<void>;
  toggleWishlist: (productId: string) => void;
  isInWishlist: (productId: string) => boolean;
  getItemQuantity: (productId: string) => number;
  applyCoupon: (code: string) => boolean;
  removeCoupon: () => void;
  placeOrder: (paymentMethod: string, tipAmount: number) => void;
  submitCheckoutOrder: (params: {
    paymentMethod: PaymentMethodType;
    deliveryInstructions: string;
    tipRupees: number;
    idempotencyKey: string;
    deliveryType?: DeliveryType;
    scheduledDate?: string | null;
    scheduledTimeSlot?: string | null;
    packagingPreference?: PackagingPreference;
    isGift?: boolean;
    giftRecipient?: string | null;
    giftMessage?: string | null;
    giftHidePrices?: boolean;
    giftWrapEnabled?: boolean;
    draft?: PendingCheckoutDraft;
  }) => Promise<{ success: boolean; order?: Order; error?: string }>;
  recordVerifiedOnlineOrder: (order: Order) => Promise<void>;
  requestOrderCancellation: (orderId: string, reason?: string) => Promise<{ success: boolean; message: string }>;
  reorderFromOrder: (order: Order) => Promise<{ addedCount: number; skippedItems: string[]; priceChanges: string[] }>;
  cancelActiveOrder: () => void;
  simulateNextStage: () => void;
  setSelectedAddress: (addr: string) => void;
  setSearchQuery: (query: string) => void;
  setSelectedCategory: (cat: CategoryId) => void;
  setActiveTab: (tab: 'home' | 'categories' | 'search' | 'budget' | 'kitchen' | 'expiry-reminders' | 'buy-again' | 'healthy' | 'rewards' | 'refer-earn' | 'membership' | 'family-lists' | 'family-cart' | 'family-hub' | 'rewards-hub' | 'subscriptions' | 'recommended-meals' | 'offers-for-you' | 'voice-scan' | 'smart-assistant' | 'support-assistant' | 'spending-savings' | 'my-alerts' | 'shopping-collection' | 'pharmacy' | 'personal-care' | 'cafe-services' | 'superstore' | 'cart' | 'tracking' | 'profile' | 'policies') => void;
  setSelectedProduct: (prod: Product | null) => void;
  showToast: (msg: string) => void;

  // Firebase Real-time Status
  firebaseStatus: 'Connected' | 'Loading' | 'Offline' | 'Error';
  serverDataSource: string;
  appleProduct: Product | null;
  refreshFirestoreData: () => Promise<void>;
  catalogSyncState: 'idle' | 'loading' | 'synced' | 'offline-fallback';
  catalogSyncError: string | null;
  refreshBackendCatalog: () => Promise<void>;

  // Phase 8: Notifications, Support Tickets & Reviews
  notifications: CustomerNotification[];
  unreadNotificationCount: number;
  notificationPreferences: NotificationPreferences;
  notificationModalVisible: boolean;
  openNotificationModal: () => void;
  closeNotificationModal: () => void;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  togglePromotionalNotifications: (enabled: boolean) => void;
  openOrderFromNotification: (orderId: string) => void;
  openNotificationTarget: (item: CustomerNotification) => void;
  supportTickets: SupportTicket[];
  supportModalOrder: Order | null;
  openSupportModal: (order: Order) => void;
  closeSupportModal: () => void;
  submitSupportTicket: (params: {
    orderId: string;
    category: SupportTicketCategory;
    description: string;
  }) => Promise<{ success: boolean; ticket?: SupportTicket; error?: string }>;
  customerReviews: OrderReview[];
  reviewModalOrder: Order | null;
  openReviewModal: (order: Order) => void;
  closeReviewModal: () => void;
  submitOrderReview: (params: {
    orderId: string;
    orderStatus: string;
    orderRating: number;
    deliveryRating: number;
    feedback: string;
    qualityIssues: string[];
  }) => Promise<{ success: boolean; review?: OrderReview; error?: string }>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const ORDER_STAGES: OrderStage[] = [
  'CONFIRMED',
  'PACKING',
  'RIDER_ASSIGNED',
  'OUT_FOR_DELIVERY',
  'ARRIVING',
  'DELIVERED'
];

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Guests start unauthenticated (currentUser = null) until Firebase Auth restores a session
  const [currentUser, setCurrentUser] = useState<LocalUser | null>(null);
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  const [authScreen, setAuthScreen] = useState<'login' | 'register' | null>(null);

  const LAST_SYNCED_CATALOG_KEY = 'quickmart_last_synced_catalog_v1';

  const loadLastSyncedCatalog = (): Product[] | null => {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(LAST_SYNCED_CATALOG_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products) || parsed.products.length === 0) return null;
      return parsed.products.filter(
        (p: any) => p && p.id && p.isActive !== false && !isDeactivatedProductId(p.id)
      );
    } catch {
      return null;
    }
  };

  const [products, setProducts] = useState<Product[]>(() => {
    if (isBackendConfigured()) {
      const cached = loadLastSyncedCatalog();
      if (cached && cached.length > 0) return cached;
    }
    return PRODUCTS.filter((p) => !isDeactivatedProductId(p.id));
  });
  const [categories, setCategories] = useState<Category[]>(CATEGORIES);
  const [firebaseStatus, setFirebaseStatus] = useState<'Connected' | 'Loading' | 'Offline' | 'Error'>('Loading');
  const [serverDataSource, setServerDataSource] = useState<string>('Connecting to Cloud Firestore...');
  const [appleProduct, setAppleProduct] = useState<Product | null>(() => {
    return PRODUCTS.find((p) => p.id === '101' || p.name === 'Apple') || null;
  });

  // Non-blocking Azure / NestJS REST API full paginated catalog hydration
  // (fetches all 498 active storefront products across limit=100 pages when EXPO_PUBLIC_API_BASE_URL is configured)
  const [catalogSyncState, setCatalogSyncState] = useState<
    'idle' | 'loading' | 'synced' | 'offline-fallback'
  >('idle');
  const [catalogSyncError, setCatalogSyncError] = useState<string | null>(null);
  const hasLiveCatalogSyncedRef = useRef<boolean>(false);

  const hydrateCatalogFromBackend = useCallback(async (signal?: AbortSignal) => {
    if (!isBackendConfigured()) {
      setCatalogSyncState('offline-fallback');
      setCatalogSyncError(null);
      return;
    }

    setCatalogSyncState('loading');
    setCatalogSyncError(null);

    const [catRes, prodRes, couponRes] = await Promise.all([
      QuickMartBackendApi.getCategories(signal).catch(() => null),
      QuickMartBackendApi.getAllProductsPaginated({ pageSize: 100, timeoutMs: 15000, signal }).catch(
        () => null
      ),
      QuickMartBackendApi.listCoupons(signal).catch(() => null),
    ]);

    if (signal?.aborted || prodRes?.aborted) return;

    if (couponRes?.ok && Array.isArray(couponRes.data)) {
      const liveCoupons = filterActiveUnexpiredCoupons(couponRes.data as FirestoreCoupon[]);
      availableCouponsRef.current = liveCoupons;
      setAvailableCoupons(liveCoupons);
    }

    if (catRes?.ok && Array.isArray(catRes.data) && catRes.data.length > 0) {
      setCategories((prev) => {
        const localById = new Map<string, Category>();
        for (const c of prev) localById.set(String(c.id), c);
        const authoritative: Category[] = [];
        const seen = new Set<string>();
        for (const rc of catRes.data as any[]) {
          if (!rc?.id || rc.isActive === false) continue;
          const id = String(rc.id);
          if (seen.has(id)) continue;
          seen.add(id);
          const existing = localById.get(id);
          const subs = Array.isArray(rc.subcategories)
            ? rc.subcategories
                .map((s: any) => (typeof s === 'string' ? s : String(s?.name || '')))
                .filter(Boolean)
            : [];
          authoritative.push({
            ...(existing || ({} as Category)),
            id: id as CategoryId,
            name: String(rc.name || existing?.name || id),
            image: rc.image || existing?.image || '',
            subcategories: subs.length > 0 ? subs : existing?.subcategories || [],
          } as Category);
        }
        return authoritative.length > 0 ? authoritative : prev;
      });
    }

    if (prodRes?.ok && Array.isArray(prodRes.data) && prodRes.data.length > 0) {
      setProducts((prev) => {
        const localById = new Map<string, Product>();
        for (const p of prev) localById.set(String(p.id), p);

        const synced: Product[] = [];
        const seenIds = new Set<string>();

        for (const rp of prodRes.data as any[]) {
          if (!rp?.id) continue;
          const id = String(rp.id);
          if (rp.isActive === false || isDeactivatedProductId(id) || seenIds.has(id)) continue;
          seenIds.add(id);

          const existing = localById.get(id);
          const rawVars = Array.isArray(rp.variants)
            ? rp.variants.filter((v: any) => v && v.isActive !== false)
            : [];
          const primaryVar = rawVars.length > 0 ? rawVars[0] : null;
          const price =
            typeof primaryVar?.pricePaise === 'number'
              ? primaryVar.pricePaise / 100
              : existing?.price ?? 0;
          const originalPrice =
            typeof primaryVar?.mrpPaise === 'number'
              ? primaryVar.mrpPaise / 100
              : existing?.originalPrice ?? price;
          const computeVariantSellableStock = (v: any, preferredWarehouseId?: string): number => {
            const inventories = Array.isArray(v?.inventories) ? v.inventories : [];
            if (inventories.length > 0) {
              if (preferredWarehouseId) {
                const matched = inventories.find(
                  (inv: any) => String(inv?.warehouseId || '') === String(preferredWarehouseId)
                );
                if (matched) {
                  return Math.max(
                    0,
                    Number(matched?.stockAvailable ?? 0) - Number(matched?.stockReserved ?? 0)
                  );
                }
              }
              let maxSingleWarehouseStock = 0;
              for (const inv of inventories) {
                const net = Math.max(
                  0,
                  Number(inv?.stockAvailable ?? 0) - Number(inv?.stockReserved ?? 0)
                );
                if (net > maxSingleWarehouseStock) {
                  maxSingleWarehouseStock = net;
                }
              }
              return maxSingleWarehouseStock;
            }
            return Math.max(0, Number(v?.availableStock ?? v?.stockAvailable ?? v?.stockCount ?? 0));
          };

          const mappedVariants: ProductVariant[] | undefined =
            rawVars.length > 0
              ? rawVars.map((v: any) => {
                  const vPrice =
                    typeof v?.pricePaise === 'number' ? v.pricePaise / 100 : price;
                  const vMrp =
                    typeof v?.mrpPaise === 'number' ? v.mrpPaise / 100 : vPrice;
                  const vStock = computeVariantSellableStock(v);
                  return {
                    id: String(v.id || v.sku || `${id}-var`),
                    sku: v.sku ? String(v.sku) : undefined,
                    label: String(v.weightLabel || v.size || existing?.weightOrSize || '1 pack'),
                    weightOrSize: String(v.weightLabel || v.size || existing?.weightOrSize || '1 pack'),
                    price: vPrice,
                    originalPrice: vMrp,
                    stock: vStock,
                    stockCount: vStock,
                    inStock: vStock > 0,
                  } as ProductVariant;
                })
              : existing?.variants;

          const totalStock =
            mappedVariants && mappedVariants.length > 0
              ? mappedVariants.reduce((max: number, v: ProductVariant) => {
                  const vs = Math.max(0, Number(v.stockCount ?? 0));
                  return vs > max ? vs : max;
                }, 0)
              : existing?.stockCount ?? 0;

          const safeImage =
            typeof rp.image === 'string' && rp.image.trim().length > 0
              ? rp.image.trim()
              : existing?.image || '';

          synced.push({
            ...(existing || ({} as Product)),
            id,
            name: String(rp.name || existing?.name || id),
            category: String(rp.categoryId || existing?.category || 'fruits-vegetables') as CategoryId,
            brand: rp.brand ?? existing?.brand,
            description: rp.description ?? existing?.description ?? '',
            image: safeImage,
            weightOrSize: String(primaryVar?.weightLabel || existing?.weightOrSize || '1 pack'),
            price,
            originalPrice,
            stockCount: Math.max(0, totalStock),
            inStock: totalStock > 0,
            ...(mappedVariants ? { variants: mappedVariants } : {}),
          } as Product);
        }

        const nextList = synced.length > 0 ? synced : prev;
        if (synced.length > 0) {
          saveLocalRecord(LAST_SYNCED_CATALOG_KEY, {
            syncedAt: new Date().toISOString(),
            products: synced,
          }).catch(() => {});
        }
        return nextList;
      });
      hasLiveCatalogSyncedRef.current = true;
      setCatalogSyncState('synced');
      setCatalogSyncError(null);
      setServerDataSource(`QuickMart Backend API (${prodRes.data.length} live products)`);
    } else {
      // Safe offline fallback: preserve bundled catalogue for browsing only
      // (order confirmation always re-validates authoritative prices & stock on backend)
      setCatalogSyncState('offline-fallback');
      setCatalogSyncError(prodRes?.error || 'Unable to reach QuickMart backend API.');
    }
  }, []);

  useEffect(() => {
    if (!isBackendConfigured()) return;
    let cancelled = false;
    // Hydrate cross-platform last-known-good Azure snapshot on native Android/iOS (and web fallback)
    loadLocalRecord<{ syncedAt?: string; products?: Product[] }>(LAST_SYNCED_CATALOG_KEY)
      .then((cached) => {
        if (cancelled || !cached || !Array.isArray(cached.products) || cached.products.length === 0) {
          return;
        }
        const safeCached = cached.products.filter(
          (p: any) => p && p.id && p.isActive !== false && !isDeactivatedProductId(p.id)
        );
        if (safeCached.length > 0 && !hasLiveCatalogSyncedRef.current) {
          setProducts(safeCached);
        }
      })
      .catch(() => {});

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    hydrateCatalogFromBackend(controller?.signal).catch(() => {});
    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [hydrateCatalogFromBackend]);

  const syncData = useCallback(async () => {
    if (isBackendConfigured()) {
      await hydrateCatalogFromBackend();
      return;
    }
    try {
      setFirebaseStatus('Loading');
      setServerDataSource('Verifying Cloud Firestore server...');
      const [appleCheck, result, fetchedCategories] = await Promise.all([
        fetchProductFromServerVerified('101'),
        getAllProductsWithFirestore(true),
        fetchCategoriesFromFirestore(),
      ]);

      if (result && Array.isArray(result.products) && result.products.length > 0) {
        const filtered = result.products.filter(
          (p: any) => p && p.isActive !== false && !isDeactivatedProductId(p.id)
        );
        if (filtered.length > 0) setProducts(filtered);
      }
      if (Array.isArray(fetchedCategories) && fetchedCategories.length > 0) {
        const mergedCats = CATEGORIES.map((baseCat) => {
          const liveCat = fetchedCategories.find((c) => c.id === baseCat.id);
          return liveCat
            ? {
                ...baseCat,
                ...liveCat,
                subcategories:
                  liveCat.subcategories && liveCat.subcategories.length > 0
                    ? liveCat.subcategories
                    : baseCat.subcategories,
              }
            : baseCat;
        });
        fetchedCategories.forEach((c) => {
          if (!mergedCats.some((m) => m.id === c.id)) mergedCats.push(c);
        });
        setCategories(mergedCats);
      }
      if (appleCheck.product) {
        setAppleProduct(appleCheck.product);
      }

      const verifiedLive = Boolean(appleCheck.isFromServer || result?.isFromServer);
      setFirebaseStatus(verifiedLive ? 'Connected' : 'Offline');
      setServerDataSource(
        verifiedLive
          ? 'Cloud Firestore Live Server (quickmart-9d228)'
          : 'Offline / Cached Data (SQLite & Local JSON)'
      );
    } catch (err: any) {
      console.warn('[AppContext] Sync error:', err);
      const msg = String(err?.code || err?.message || '').toLowerCase();
      if (msg.includes('permission') || msg.includes('unauthenticated')) {
        setFirebaseStatus('Error');
        setServerDataSource('Firestore Permission / Config Error');
      } else {
        setFirebaseStatus('Offline');
        setServerDataSource('Offline / Cached Data (SQLite & Local JSON)');
      }
    }
  }, []);

  // Real-time Firestore synchronization (products, products/101, and categories) with unmount cleanup
  useEffect(() => {
    let isMounted = true;
    setFirebaseStatus('Loading');

    // Direct server verification of test document products/101
    fetchProductFromServerVerified('101')
      .then((res) => {
        if (!isMounted) return;
        if (res.product) {
          setAppleProduct(res.product);
        }
        if (res.isFromServer) {
          setFirebaseStatus('Connected');
          setServerDataSource('Cloud Firestore Live Server (quickmart-9d228)');
        }
      })
      .catch(() => { });

    let unsubProducts: (() => void) | undefined;
    let unsubApple: (() => void) | undefined;
    let unsubCategories: (() => void) | undefined;

    try {
      unsubProducts = subscribeToProducts(
        (liveProducts, meta) => {
          if (!isMounted || isBackendConfigured()) return;
          if (liveProducts && liveProducts.length > 0) {
            const filtered = liveProducts.filter(
              (p: any) => p && p.isActive !== false && !isDeactivatedProductId(p.id)
            );
            if (filtered.length > 0) setProducts(filtered);
          }
          setFirebaseStatus(meta.isFromServer ? 'Connected' : 'Offline');
          setServerDataSource(meta.serverDataSource);
        },
        (err) => {
          if (!isMounted) return;
          console.warn('[AppContext] Products snapshot listener error:', err);
          setFirebaseStatus('Error');
          setServerDataSource(`Connection Error: ${err?.message || 'Firestore listener failed'}`);
        }
      );

      unsubApple = subscribeToProduct(
        '101',
        (liveApple, meta) => {
          if (!isMounted) return;
          if (liveApple) {
            setAppleProduct(liveApple);
            // Keep Apple (101) synchronized inside catalog list immediately
            setProducts((prev) => {
              const idx = prev.findIndex((p) => p.id === '101');
              if (idx === -1) return [liveApple, ...prev];
              const existing = prev[idx];
              if (
                existing.price === liveApple.price &&
                existing.stockCount === liveApple.stockCount &&
                existing.inStock === liveApple.inStock &&
                existing.name === liveApple.name
              ) {
                return prev;
              }
              const copy = [...prev];
              copy[idx] = liveApple;
              return copy;
            });
          }
          if (meta.isFromServer) {
            setFirebaseStatus('Connected');
            setServerDataSource(meta.serverDataSource);
          }
        },
        (err) => {
          if (!isMounted) return;
          console.warn('[AppContext] Apple doc 101 listener error:', err);
          setFirebaseStatus('Error');
        }
      );

      unsubCategories = subscribeToCategories(
        (liveCategories) => {
          if (!isMounted) return;
          if (Array.isArray(liveCategories) && liveCategories.length > 0) {
            setCategories(liveCategories);
          }
        },
        (err) => {
          console.warn('[AppContext] Categories listener error:', err);
        }
      );
    } catch (e) {
      console.warn('[AppContext] Real-time listeners setup exception:', e);
      if (isMounted) {
        setFirebaseStatus('Error');
      }
    }

    return () => {
      isMounted = false;
      if (unsubProducts) unsubProducts();
      if (unsubApple) unsubApple();
      if (unsubCategories) unsubCategories();
    };
  }, []);
  const [isAdminMode, setIsAdminModeState] = useState<boolean>(false);
  const setIsAdminMode = (_mode: boolean) => {
    setIsAdminModeState(false);
  };
  const [initialLoginMode, setInitialLoginMode] = useState<'customer' | 'admin'>('customer');
  const [ordersList, setOrdersList] = useState<Order[]>([]);

  const isAdmin = false;

  const updateProduct = (productId: string, updates: Partial<Product>) => {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, ...updates } : p))
    );
    showToast('Product updated successfully 📦');
  };

  const toggleProductStock = (productId: string) => {
    setProducts((prev) =>
      prev.map((p) => {
        if (p.id === productId) {
          const nextStock = !p.inStock;
          showToast(`${p.name} is now ${nextStock ? 'In Stock' : 'Out of Stock'}`);
          return {
            ...p,
            inStock: nextStock,
            stockCount: nextStock ? (p.stockCount > 0 ? p.stockCount : 30) : 0,
          };
        }
        return p;
      })
    );
  };

  const addProduct = (newProduct: Product) => {
    setProducts((prev) => [newProduct, ...prev]);
    addProductDB(newProduct).catch(() => { });
    showToast(`Added ${newProduct.name} to catalog! 🎉`);
  };

  const deleteProduct = (productId: string) => {
    setProducts((prev) => prev.filter((p) => p.id !== productId));
    deleteProductDB(productId).catch(() => { });
    showToast('Product removed from catalog 🗑️');
  };

  const addCategory = (newCat: Category) => {
    setCategories((prev) => [...prev, newCat]);
    addCategoryDB(newCat).catch(() => { });
    showToast(`Category ${newCat.name} created! 🏷️`);
  };

  const updateCategory = (id: string, updates: Partial<Category>) => {
    setCategories((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...updates } : c))
    );
    updateCategoryDB(id, updates).catch(() => { });
    showToast('Category updated! ✏️');
  };

  const deleteCategory = (id: string) => {
    setCategories((prev) => prev.filter((c) => c.id !== id));
    deleteCategoryDB(id).catch(() => { });
    showToast('Category deleted! 🗑️');
  };

  const addSubcategory = (catId: string, subcategory: string) => {
    setCategories((prev) =>
      prev.map((c) => {
        if (c.id === catId) {
          const subs = c.subcategories || [];
          if (!subs.includes(subcategory)) {
            return { ...c, subcategories: [...subs, subcategory] };
          }
        }
        return c;
      })
    );
    addSubcategoryDB(catId, subcategory).catch(() => { });
    showToast(`Added subcategory: ${subcategory}`);
  };

  const deleteSubcategory = (catId: string, subcategory: string) => {
    setCategories((prev) =>
      prev.map((c) => {
        if (c.id === catId && c.subcategories) {
          return {
            ...c,
            subcategories: c.subcategories.filter((s) => s !== subcategory),
          };
        }
        return c;
      })
    );
    deleteSubcategoryDB(catId, subcategory).catch(() => { });
    showToast(`Removed subcategory: ${subcategory}`);
  };

  const resolveOrderHistoryKey = (uid?: string | null, email?: string | null): string =>
    String(uid || email || 'guest').trim().toLowerCase();

  const updateOrderStatus = (orderId: string, newStage: OrderStage) => {
    setOrdersList((prev) => {
      const next = prev.map((ord) =>
        ord.id === orderId ? { ...ord, status: newStage, stage: newStage } : ord
      );
      savePersistedOrdersDB(resolveOrderHistoryKey(currentUser?.uid, currentUser?.email), next).catch(() => {});
      return next;
    });
    if (activeOrder && activeOrder.id === orderId) {
      setActiveOrder((prev) => (prev ? { ...prev, status: newStage, stage: newStage } : null));
    }
    showToast(`Order status updated: ${newStage.replace(/_/g, ' ')}`);
  };

  const [cart, setCart] = useState<CartItem[]>([]);
  const cartRef = useRef<CartItem[]>([]);
  cartRef.current = cart;
  const productsRef = useRef<Product[]>(PRODUCTS);
  productsRef.current = products;
  const localCartMutationUntilRef = useRef<number>(0);
  const cartSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const [cartSyncStatus, setCartSyncStatus] = useState<'guest-local' | 'synced' | 'offline-cache'>('guest-local');
  const [availableCoupons, setAvailableCoupons] = useState<FirestoreCoupon[]>(() =>
    isBackendConfigured()
      ? []
      : filterActiveUnexpiredCoupons(testCouponsData.coupons as FirestoreCoupon[])
  );
  const availableCouponsRef = useRef<FirestoreCoupon[]>(availableCoupons);
  availableCouponsRef.current = availableCoupons;
  const [checkoutModalVisible, setCheckoutModalVisible] = useState<boolean>(false);
  const [checkoutAuthPromptVisible, setCheckoutAuthPromptVisible] = useState<boolean>(false);
  const [checkoutAuthPromptContext, setCheckoutAuthPromptContext] = useState<{
    reason: 'checkout' | 'session_expired' | 'protected_feature';
    customMessage?: string;
  } | null>(null);
  const [pendingCheckoutAfterAuth, setPendingCheckoutAfterAuth] = useState<boolean>(false);
  const [pendingCheckoutIdempotencyKey, setPendingCheckoutIdempotencyKey] = useState<string | null>(null);
  const [pendingCheckoutDraft, setPendingCheckoutDraft] = useState<PendingCheckoutDraft | null>(null);
  const clearPendingCheckoutDraft = useCallback(() => setPendingCheckoutDraft(null), []);
  const [cartMergeConflict, setCartMergeConflict] = useState<{
    summary: CartConflictSummary;
    guestCart: CartItem[];
    accountCart: CartItem[];
  } | null>(null);

  const authProviderRef = useRef<'none' | 'local' | 'backend' | 'firebase'>('none');
  const backendSessionVerifiedRef = useRef<boolean>(false);
  const currentUserRef = useRef<LocalUser | null>(null);
  currentUserRef.current = currentUser;
  const pendingCheckoutAfterAuthRef = useRef<boolean>(false);
  pendingCheckoutAfterAuthRef.current = pendingCheckoutAfterAuth;
  const pendingCheckoutIdempotencyKeyRef = useRef<string | null>(null);
  pendingCheckoutIdempotencyKeyRef.current = pendingCheckoutIdempotencyKey;
  const appliedCouponRef = useRef<FirestoreCoupon | null>(null);
  const couponValidationSeqRef = useRef<number>(0);
  const lastCouponRemovalNoticeRef = useRef<string | null>(null);
  const openCheckoutAfterAddressSaveRef = useRef<boolean>(false);
  const pendingMergeContextRef = useRef<{
    customerKey: string;
    guestCart: CartItem[];
    accountCart: CartItem[];
    loadedAddresses: DeliveryAddress[];
  } | null>(null);

  const openCheckoutAuthPrompt = useCallback(
    (
      reason: 'checkout' | 'session_expired' | 'protected_feature' = 'checkout',
      customMessage?: string
    ) => {
      setCheckoutAuthPromptContext({ reason, customMessage });
      setCheckoutAuthPromptVisible(true);
    },
    []
  );

  const closeCheckoutAuthPrompt = useCallback(() => {
    setCheckoutAuthPromptVisible(false);
    setCheckoutAuthPromptContext(null);
    setPendingCheckoutAfterAuth(false);
  }, []);

  const proceedToAuthFromPrompt = useCallback(
    (screen: 'login' | 'register') => {
      const reason = checkoutAuthPromptContext?.reason;
      if (reason === 'checkout' || reason === 'session_expired') {
        setPendingCheckoutAfterAuth(true);
      }
      setCheckoutAuthPromptVisible(false);
      setCheckoutAuthPromptContext(null);
      if (screen === 'login') {
        setInitialLoginMode('customer');
      }
      setAuthScreen(screen);
    },
    [checkoutAuthPromptContext]
  );

  const cancelAuthFlow = useCallback(() => {
    setAuthScreen(null);
    setPendingCheckoutAfterAuth(false);
    setCheckoutAuthPromptVisible(false);
    setCheckoutAuthPromptContext(null);
    // Guest cart remains preserved in `cart` & local storage intentionally
  }, []);

  const openCheckoutModal = useCallback(() => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt('checkout');
      return;
    }
    setCheckoutModalVisible(true);
  }, [openCheckoutAuthPrompt]);
  const closeCheckoutModal = useCallback(() => setCheckoutModalVisible(false), []);

  const handleSessionExpiredDuringCheckout = useCallback(
    (idempotencyKey?: string, draft?: PendingCheckoutDraft) => {
      if (idempotencyKey) {
        setPendingCheckoutIdempotencyKey(idempotencyKey);
      }
      if (draft) {
        setPendingCheckoutDraft(draft);
      }
      setCheckoutModalVisible(false);
      setCurrentUser(null);
      setCustomerProfile(null);
      authProviderRef.current = 'none';
    backendSessionVerifiedRef.current = false;
      clearAuthTokensSecure().catch(() => {});
      clearSessionDB().catch(() => {});
      setPendingCheckoutAfterAuth(true);
      openCheckoutAuthPrompt('session_expired');
    },
    [openCheckoutAuthPrompt]
  );

  // Phase 8: Notification Center, Support Tickets & Order Reviews state
  const [notifications, setNotifications] = useState<CustomerNotification[]>([]);
  const [notificationModalVisible, setNotificationModalVisible] = useState<boolean>(false);
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>({
    orderUpdates: true,
    paymentUpdates: true,
    promotionalOffers: true,
  });
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [supportModalOrder, setSupportModalOrder] = useState<Order | null>(null);
  const [customerReviews, setCustomerReviews] = useState<OrderReview[]>([]);
  const [reviewModalOrder, setReviewModalOrder] = useState<Order | null>(null);

  const refreshBackendNotifications = useCallback(async () => {
    if (!isBackendConfigured() || !currentUser?.uid) return;
    try {
      const res = await QuickMartBackendApi.getNotifications();
      if (!res?.ok || !res?.data) return;
      const backendItems: CustomerNotification[] = Array.isArray(res.data.items)
        ? res.data.items.map((ev) => ({
            notificationId: ev.notificationId,
            userId: ev.userId,
            category: ev.category,
            eventType: ev.eventType,
            title: ev.title,
            body: ev.body,
            deliveryStatus: ev.deliveryStatus,
            isRead: ev.isRead,
            createdAt: ev.createdAt,
          }))
        : [];
      if (backendItems.length > 0) {
        setNotifications((prev) => {
          const map = new Map<string, CustomerNotification>();
          for (const item of backendItems) map.set(item.notificationId, item);
          for (const item of prev) {
            if (!map.has(item.notificationId)) map.set(item.notificationId, item);
          }
          return Array.from(map.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
        });
      }
      if (res.data.preferences && typeof res.data.preferences.promotionalOffers === 'boolean') {
        setNotificationPreferences((prev) => ({
          ...prev,
          promotionalOffers: res.data!.preferences.promotionalOffers,
        }));
      }
    } catch {
      // Non-blocking fallback to existing cached/realtime notifications
    }
  }, [currentUser?.uid]);

  const openNotificationModal = useCallback(() => {
    setNotificationModalVisible(true);
    refreshBackendNotifications().catch(() => {});
  }, [refreshBackendNotifications]);
  const closeNotificationModal = useCallback(() => setNotificationModalVisible(false), []);
  const openSupportModal = useCallback((order: Order) => setSupportModalOrder(order), []);
  const closeSupportModal = useCallback(() => setSupportModalOrder(null), []);
  const openReviewModal = useCallback((order: Order) => setReviewModalOrder(order), []);
  const closeReviewModal = useCallback(() => setReviewModalOrder(null), []);

  const [wishlist, setWishlist] = useState<string[]>([]);
  const [savedForLater, setSavedForLater] = useState<SavedForLaterItem[]>([]);
  const savedCustomerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  useEffect(() => {
    let mounted = true;
    getSavedForLaterDB(savedCustomerKey)
      .then((rows) => {
        if (mounted) setSavedForLater(rows);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [savedCustomerKey]);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [selectedAddress, setSelectedAddress] = useState('Select Delivery Location');
  const [appliedCoupon, setAppliedCoupon] = useState<FirestoreCoupon | null>(null);
  appliedCouponRef.current = appliedCoupon;
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CategoryId>('all');
  const [activeTab, setActiveTab] = useState<'home' | 'categories' | 'search' | 'budget' | 'kitchen' | 'expiry-reminders' | 'buy-again' | 'healthy' | 'rewards' | 'refer-earn' | 'membership' | 'family-lists' | 'family-cart' | 'family-hub' | 'rewards-hub' | 'subscriptions' | 'recommended-meals' | 'offers-for-you' | 'voice-scan' | 'smart-assistant' | 'support-assistant' | 'spending-savings' | 'my-alerts' | 'shopping-collection' | 'pharmacy' | 'personal-care' | 'cafe-services' | 'superstore' | 'cart' | 'tracking' | 'profile' | 'policies'>('home');
  const [activePolicySlug, setActivePolicySlug] = useState<string>('privacy-policy');
  const openPolicy = useCallback((slug: string) => {
    setActivePolicySlug(slug || 'privacy-policy');
    setActiveTab('policies');
  }, []);
  const [activeCollectionId, setActiveCollectionId] = useState<'campus-essentials' | 'office-essentials'>('campus-essentials');
  const [supportInitialTab, setSupportInitialTab] = useState<'chat' | 'product_request' | 'feedback'>('chat');
  const [pendingProductRequestQuery, setPendingProductRequestQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(['tcb-1', 'inst-1', 'ss-1', 'mse-1']);

  // Delivery & Location States (empty for guests — loaded only after customer authentication)
  const [addresses, setAddresses] = useState<DeliveryAddress[]>([]);
  const [selectedDeliveryAddress, setSelectedDeliveryAddress] = useState<DeliveryAddress | null>(null);
  const [addressModalVisible, setAddressModalVisible] = useState<boolean>(false);
  const [addressModalInitialMode, setAddressModalInitialMode] = useState<'list' | 'add'>('list');
  const [editingAddressTarget, setEditingAddressTarget] = useState<DeliveryAddress | null>(null);
  const [deliveryZones, setDeliveryZones] = useState<DeliveryZone[]>([]);

  const selectedAddressServiceability = React.useMemo(() => {
    const pin = selectedDeliveryAddress?.postalCode || selectedDeliveryAddress?.pincode || '';
    return evaluatePinServiceability(pin);
  }, [selectedDeliveryAddress]);

  const openAddressModal = useCallback(
    (mode: 'list' | 'add' = 'list', editTarget: DeliveryAddress | null = null) => {
      if (!currentUserRef.current) {
        openCheckoutAuthPrompt(
          'protected_feature',
          'Please log in or create an account to save and manage delivery addresses. Your cart items will be saved.'
        );
        return;
      }
      setAddressModalInitialMode(mode);
      setEditingAddressTarget(editTarget);
      setAddressModalVisible(true);
    },
    [openCheckoutAuthPrompt]
  );

  const closeAddressModal = useCallback(() => {
    openCheckoutAfterAddressSaveRef.current = false;
    setAddressModalVisible(false);
    setEditingAddressTarget(null);
  }, []);

  // Advanced Search State
  const [recentSearches, setRecentSearches] = useState<string[]>([
    'Basmati Rice',
    'Amul Butter',
    'Organic Honey',
    'Face Cream',
    'Earbuds',
  ]);

  // Centralized Inventory State
  const [inventoryReport, setInventoryReport] = useState<InventoryReportState>({
    totalProducts: PRODUCTS.length,
    inStockCount: PRODUCTS.filter((p) => p.inStock).length,
    lowStockCount: PRODUCTS.filter((p) => p.inStock && p.stockCount <= 10).length,
    outOfStockCount: PRODUCTS.filter((p) => !p.inStock || p.stockCount === 0).length,
  });

  const refreshInventoryReport = async () => {
    try {
      const rep = await getInventoryReportDB();
      setInventoryReport({
        totalProducts: rep.total,
        inStockCount: rep.inStock,
        lowStockCount: rep.lowStock,
        outOfStockCount: rep.outOfStock,
      });
    } catch {
      setInventoryReport({
        totalProducts: products.length,
        inStockCount: products.filter((p) => p.inStock).length,
        lowStockCount: products.filter((p) => p.inStock && p.stockCount <= 10).length,
        outOfStockCount: products.filter((p) => !p.inStock || p.stockCount === 0).length,
      });
    }
  };

  const recentlyViewed = React.useMemo(() => {
    return recentlyViewedIds
      .map((id) => products.find((p) => p.id === id))
      .filter((p): p is Product => Boolean(p));
  }, [recentlyViewedIds, products]);

  const handleSetSelectedProduct = (prod: Product | null) => {
    setSelectedProduct(prod);
    if (prod) {
      setRecentlyViewedIds((prev) => [prod.id, ...prev.filter((id) => id !== prod.id)].slice(0, 15));
      addToRecentlyViewedDB(prod.id).catch(() => { });
    }
  };

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
  };

  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => {
        setToastMessage(null);
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  // Load non-sensitive zones, searches, guest cart, and Firebase Auth state on startup
  useEffect(() => {
    let initDone = false;
    let firebaseAuthChecked = false;
    const markAuthInitComplete = () => {
      if (initDone && firebaseAuthChecked) {
        setAuthInitializing(false);
      }
    };

    const init = async () => {
      try {
        await initDatabase();
        const zones = await getDeliveryZonesDB();
        setDeliveryZones(zones);
        const searches = await getRecentSearchesDB();
        if (searches && searches.length > 0) {
          setRecentSearches(searches);
        }
        // Load persisted guest cart items (preserving variants & quantities) & hydrate against catalog
        const savedGuestCart = await loadCartDB();
        let hydratedGuest: CartItem[] = [];
        if (savedGuestCart && savedGuestCart.length > 0) {
          hydratedGuest = hydrateCartDocsWithCatalog(
            savedGuestCart.map((c) => ({
              productId: c.product_id,
              variantId: c.variant_id,
              quantity: c.quantity,
              addedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            })),
            productsRef.current
          );
          if (hydratedGuest.length > 0) {
            setCart(hydratedGuest);
          }
        }

        // Restore persisted customer session (centralized backend JWT first, local fallback offline)
        let restoredSession = false;
        if (isBackendConfigured()) {
          const tokens = await getAuthTokensSecure();
          if (tokens.accessToken || tokens.refreshToken) {
            const meRes = await QuickMartBackendApi.getMe();
            if (meRes.ok && meRes.data) {
              const u = meRes.data as any;
              const userRoles: string[] = Array.isArray(u.roles)
                ? u.roles.map((r: unknown) => String(r).toLowerCase())
                : [String(u.role || 'customer').toLowerCase()];
              const hasStaffRole = userRoles.some((r) => r !== 'customer' && r !== 'user');
              if (hasStaffRole) {
                await clearAuthTokensSecure().catch(() => {});
              } else {
                const restoredUser: LocalUser = {
                  id: 1,
                  uid: String(u.id || u.email),
                  name: String(u.fullName || 'QuickMart Customer'),
                  email: String(u.email || ''),
                  mobile: extractTenDigitPhone(String(u.phoneE164 || '')),
                  emailVerified: Boolean(u.emailVerified),
                  role: 'user',
                  created_at: String(u.createdAt || new Date().toISOString()),
                  updated_at: String(u.createdAt || new Date().toISOString()),
                };
                authProviderRef.current = 'backend';
                backendSessionVerifiedRef.current = true;
                setCustomerProfile(null);
                await completeCustomerPostAuth(restoredUser, hydratedGuest);
                restoredSession = true;
              }
            } else if (meRes?.status === 401) {
              backendSessionVerifiedRef.current = false;
              await clearAuthTokensSecure().catch(() => {});
            }
          }
        }
        const activeFirebaseUser = getFirebaseAuth()?.currentUser;
        if (!restoredSession && authProviderRef.current !== 'firebase' && !activeFirebaseUser) {
          const localSession = await getSessionDB();
          if (localSession && localSession.role !== 'admin') {
            const cachedTokens = await getAuthTokensSecure();
            authProviderRef.current =
              cachedTokens.accessToken || cachedTokens.refreshToken ? 'backend' : 'local';
            setCustomerProfile(null);
            await completeCustomerPostAuth(localSession, hydratedGuest);
          }
        }
        // Load coupons from Azure backend when configured (falls back safely only when backend is disabled)
        if (isBackendConfigured()) {
          QuickMartBackendApi.listCoupons()
            .then((res) => {
              if (res?.ok && Array.isArray(res.data)) {
                const liveCoupons = filterActiveUnexpiredCoupons(res.data as FirestoreCoupon[]);
                availableCouponsRef.current = liveCoupons;
                setAvailableCoupons(liveCoupons);
              }
            })
            .catch(() => {});
        } else {
          fetchCouponsFromFirestore()
            .then((list) => {
              if (list && list.length > 0) {
                const activeList = filterActiveUnexpiredCoupons(list);
                availableCouponsRef.current = activeList;
                setAvailableCoupons(activeList);
              }
            })
            .catch(() => { });
        }
        await refreshInventoryReport();
      } catch (e) {
        console.warn('Session init warning:', e);
      } finally {
        initDone = true;
        markAuthInitComplete();
      }
    };
    init();

    let unsubUserDoc: (() => void) | undefined;
    let unsubUserAddresses: (() => void) | undefined;
    let unsubUserCart: (() => void) | undefined;
    let unsubUserOrders: (() => void) | undefined;
    let unsubUserNotifications: (() => void) | undefined;
    let unsubUserTickets: (() => void) | undefined;
    let unsubUserReviews: (() => void) | undefined;
    let cleanupFcmTokenSub: (() => void) | undefined;

    const unsubFcmUi = subscribeToFcmInteractions({
      onForegroundMessage: (title, body) => {
        showToast(`${title}${body ? `: ${body}` : ''}`);
      },
      onNotificationOpenOrder: (orderId) => {
        openOrderFromNotification(orderId);
      },
    });

    const unsubAuth = subscribeToAuthChanges(({ user, profile, isAdminClaim }) => {
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = undefined;
      }
      if (unsubUserAddresses) {
        unsubUserAddresses();
        unsubUserAddresses = undefined;
      }
      if (unsubUserCart) {
        unsubUserCart();
        unsubUserCart = undefined;
      }
      if (unsubUserOrders) {
        unsubUserOrders();
        unsubUserOrders = undefined;
      }
      if (unsubUserNotifications) {
        unsubUserNotifications();
        unsubUserNotifications = undefined;
      }
      if (unsubUserTickets) {
        unsubUserTickets();
        unsubUserTickets = undefined;
      }
      if (unsubUserReviews) {
        unsubUserReviews();
        unsubUserReviews = undefined;
      }
      if (cleanupFcmTokenSub) {
        cleanupFcmTokenSub();
        cleanupFcmTokenSub = undefined;
      }

      if (user && profile) {
        if (isAdminClaim) {
          logoutFirebaseCustomer().catch(() => {});
          firebaseAuthChecked = true;
          markAuthInitComplete();
          return;
        }
        if (authProviderRef.current === 'backend' && backendSessionVerifiedRef.current) {
          firebaseAuthChecked = true;
          markAuthInitComplete();
          return;
        }
        authProviderRef.current = 'firebase';
        setCustomerProfile(profile);
        // Proactively synchronize Firebase customer session with the centralized backend
        ensureBackendSessionFromFirebase({
          fullName: profile.fullName,
          phoneNumber: profile.phoneNumber,
        }).catch(() => {});
        const fbLocalUser: LocalUser = {
          id: 1,
          uid: profile.uid,
          name: profile.fullName,
          email: profile.email,
          mobile: extractTenDigitPhone(profile.phoneNumber),
          emailVerified: profile.emailVerified,
          role: 'user',
          created_at: profile.createdAt,
          updated_at: profile.updatedAt,
        };
        setCurrentUser(fbLocalUser);
        saveSessionDB(fbLocalUser).catch(() => {});

        unsubUserDoc = subscribeToCustomerProfile(profile.uid, (liveProfile) => {
          setCustomerProfile(liveProfile);
          setCurrentUser((prev) => ({
            id: prev?.id || 1,
            uid: liveProfile.uid,
            name: liveProfile.fullName,
            email: liveProfile.email,
            mobile: extractTenDigitPhone(liveProfile.phoneNumber),
            emailVerified: liveProfile.emailVerified,
            role: 'user',
            created_at: liveProfile.createdAt,
            updated_at: liveProfile.updatedAt,
          }));
        });

        // Real-time sync of customer's private `users/{uid}/addresses` subcollection
        unsubUserAddresses = subscribeToCustomerAddresses(profile.uid, (liveAddresses) => {
          setAddresses(liveAddresses);
          if (liveAddresses.length > 0) {
            setSelectedDeliveryAddress((prev) => {
              const keepCurrent = prev && liveAddresses.find((a) => a.id === prev.id);
              const chosen = keepCurrent || liveAddresses.find((a) => a.isDefault) || liveAddresses[0];
              setSelectedAddress(chosen.address);
              return chosen;
            });
          } else {
            setSelectedDeliveryAddress(null);
            setSelectedAddress('Select Delivery Location');
          }
        });

        // Hydrate Firestore cart & honor guest conflict check before blind merging
        const guestSnapshot = [...cartRef.current];
        const startCartSub = () => {
          unsubUserCart = subscribeToUserCart(
            profile.uid,
            (cartDocs, meta) => {
              setCartSyncStatus(meta.fromCache ? 'offline-cache' : 'synced');
              // Prevent stale Firestore snapshot echoes from snapping UI backward during rapid +/- taps
              if (Date.now() < localCartMutationUntilRef.current) {
                return;
              }
              const hydrated = hydrateCartDocsWithCatalog(
                cartDocs,
                productsRef.current,
                cartRef.current
              );
              setCart(hydrated);
            },
            () => setCartSyncStatus('offline-cache')
          );
        };

        if (guestSnapshot.length > 0) {
          mergeGuestCartIntoFirestore(
            profile.uid,
            guestSnapshot.map((g) => ({ productId: g.product.id, quantity: g.quantity })),
            productsRef.current
          )
            .then(() => clearCartDB())
            .catch(() => { })
            .finally(startCartSub);
        } else {
          startCartSub();
        }

        // Load persisted local order history first, then merge live Firestore orders (`orders` where userId == uid)
        loadPersistedOrdersDB(profile.uid)
          .then((persisted) => {
            if (persisted.length > 0) {
              setOrdersList((prev) => mergeOrderHistory(prev, persisted));
            }
          })
          .catch(() => { });

        unsubUserOrders = subscribeToCustomerOrders(
          profile.uid,
          productsRef.current,
          (liveOrders) => {
            setOrdersList((prev) => {
              const merged = mergeOrderHistory(liveOrders, prev);
              savePersistedOrdersDB(profile.uid, merged).catch(() => { });
              return merged;
            });
          }
        );

        // Phase 8: Real-time Notification Center, Support Tickets, Reviews & FCM Token Registration
        unsubUserNotifications = subscribeToCustomerNotifications(profile.uid, setNotifications);
        unsubUserTickets = subscribeToCustomerSupportTickets(profile.uid, setSupportTickets);
        unsubUserReviews = subscribeToCustomerReviews(profile.uid, setCustomerReviews);
        registerAndSyncFcmDeviceToken(profile.uid).then((res) => {
          cleanupFcmTokenSub = res.cleanup;
        });
      } else {
        // Leave Firebase aside: never wipe an in-flight or active backend/local customer session
        if (authProviderRef.current === 'firebase') {
          authProviderRef.current = 'none';
    backendSessionVerifiedRef.current = false;
          setCustomerProfile(null);
          setCartSyncStatus('guest-local');
          setNotifications([]);
          setSupportTickets([]);
          setCustomerReviews([]);
          setOrdersList([]);
          setActiveOrder(null);
          setAddresses([]);
          setSelectedDeliveryAddress(null);
          setSelectedAddress('Select Delivery Location');
          setCurrentUser(null);
        }
      }
      firebaseAuthChecked = true;
      markAuthInitComplete();
    });

    return () => {
      if (unsubUserDoc) unsubUserDoc();
      if (unsubUserAddresses) unsubUserAddresses();
      if (unsubUserCart) unsubUserCart();
      if (unsubUserOrders) unsubUserOrders();
      if (unsubUserNotifications) unsubUserNotifications();
      if (unsubUserTickets) unsubUserTickets();
      if (unsubUserReviews) unsubUserReviews();
      if (cleanupFcmTokenSub) cleanupFcmTokenSub();
      unsubFcmUi();
      unsubAuth();
    };
  }, []);

  const continuePostAuthCheckout = useCallback(
    (
      mergedCart: CartItem[],
      loadedAddresses: DeliveryAddress[],
      loadedOrders: Order[]
    ) => {
      const pendingKey = pendingCheckoutIdempotencyKeyRef.current;
      if (pendingKey) {
        const reconciled = reconcilePendingOrderAttempt(pendingKey, loadedOrders);
        setPendingCheckoutIdempotencyKey(null);
        if (reconciled.alreadyCreated && reconciled.existingOrder) {
          setPendingCheckoutAfterAuth(false);
          setActiveOrder(reconciled.existingOrder);
          setCart([]);
          setAppliedCoupon(null);
          setActiveTab('tracking');
          showToast(
            `Order ${reconciled.existingOrder.id} was already placed — preventing duplicate order.`
          );
          return;
        }
      }

      if (!pendingCheckoutAfterAuthRef.current) return;
      setPendingCheckoutAfterAuth(false);
      setActiveTab('cart');

      if (mergedCart.length === 0) {
        showToast('Your cart items are unavailable. Review your cart before checkout.');
        return;
      }

      const chosenAddr =
        loadedAddresses.find((a) => a.isDefault) || loadedAddresses[0] || null;
      const addrCheck = chosenAddr
        ? evaluatePinServiceability(chosenAddr.postalCode || chosenAddr.pincode || '')
        : { isServiceable: false };

      if (chosenAddr && addrCheck.isServiceable) {
        setCheckoutModalVisible(true);
      } else {
        openCheckoutAfterAddressSaveRef.current = true;
        setAddressModalInitialMode('add');
        setEditingAddressTarget(null);
        setAddressModalVisible(true);
        showToast('Please add a serviceable delivery address to continue checkout.');
      }
    },
    []
  );

  const finalizeCartMergeAndProceed = useCallback(
    async (
      guestCart: CartItem[],
      accountCart: CartItem[],
      strategy: CartMergeStrategy,
      customerKey: string,
      loadedAddresses: DeliveryAddress[],
      loadedOrders: Order[]
    ) => {
      const report = mergeAndRevalidateCarts({
        guestCart,
        accountCart,
        strategy,
        catalogProducts: productsRef.current,
        appliedCoupon: appliedCouponRef.current,
      });

      setCart(report.mergedCart);
      setAppliedCoupon(report.validCoupon);
      setCartSyncStatus(isBackendConfigured() ? 'synced' : 'offline-cache');

      await saveAccountCartDB(
        customerKey,
        report.mergedCart.map((c) => ({
          productId: c.product.id,
          variantId: c.selectedVariant?.id,
          quantity: c.quantity,
        }))
      );
      if (isBackendConfigured()) {
        Promise.allSettled(
          report.mergedCart.map((c) =>
            QuickMartBackendApi.upsertCartItem(c.selectedVariant?.id || c.product.id, c.quantity)
          )
        ).catch(() => {});
      }
      await clearCartDB().catch(() => {});

      const notices: string[] = [];
      if (report.priceChanges.length > 0) {
        notices.push(`${report.priceChanges.length} item price(s) updated`);
      }
      if (report.removedOutOfStock.length > 0) {
        notices.push(`${report.removedOutOfStock.length} out-of-stock item(s) removed`);
      }
      if (report.quantityCapped.length > 0) {
        notices.push(`${report.quantityCapped.length} quantity adjusted to available stock`);
      }
      if (report.couponNotice) {
        notices.push(report.couponNotice);
      }
      if (notices.length > 0) {
        showToast(`Cart revalidated: ${notices.join(' • ')}`);
      }

      continuePostAuthCheckout(report.mergedCart, loadedAddresses, loadedOrders);
    },
    [continuePostAuthCheckout]
  );

  const resolveCartMergeChoice = useCallback(
    async (strategy: CartMergeStrategy) => {
      const ctx = pendingMergeContextRef.current;
      const conflictState = cartMergeConflict;
      setCartMergeConflict(null);
      pendingMergeContextRef.current = null;
      if (!ctx && !conflictState) return;

      const customerKey =
        ctx?.customerKey ||
        String(currentUserRef.current?.uid || currentUserRef.current?.email || currentUserRef.current?.id || '');
      const guestCart = ctx?.guestCart || conflictState?.guestCart || [];
      const accountCart = ctx?.accountCart || conflictState?.accountCart || [];
      const loadedAddresses = ctx?.loadedAddresses || addresses;

      await finalizeCartMergeAndProceed(
        guestCart,
        accountCart,
        strategy,
        customerKey,
        loadedAddresses,
        ordersList
      );
    },
    [addresses, cartMergeConflict, finalizeCartMergeAndProceed, ordersList]
  );

  const completeCustomerPostAuth = useCallback(
    async (user: LocalUser, guestCartSnapshot: CartItem[]) => {
      const customerKey = String(user.uid || user.email || user.id).trim().toLowerCase();
      console.log(`[AuthDiag] completeCustomerPostAuth start uid=${user.uid || 'local'} provider=${authProviderRef.current}`);
      setCurrentUser(user);
      saveSessionDB(user).catch(() => {});
      setIsAdminMode(false);
      setAuthScreen(null);

      let loadedAddresses: DeliveryAddress[] = [];
      try {
        loadedAddresses = await loadCustomerAddressesDB(customerKey);
      } catch (addrErr: any) {
        console.warn('[AuthDiag] loadCustomerAddressesDB deferred:', addrErr?.message || addrErr);
      }
      setAddresses(loadedAddresses);
      if (loadedAddresses.length > 0) {
        const chosen = loadedAddresses.find((a) => a.isDefault) || loadedAddresses[0];
        setSelectedDeliveryAddress(chosen);
        setSelectedAddress(chosen.address || formatFullAddressLine(chosen));
      } else {
        setSelectedDeliveryAddress(null);
        setSelectedAddress('Select Delivery Location');
      }

      let loadedOrders: Order[] = [];
      try {
        loadedOrders = await loadPersistedOrdersDB(customerKey);
      } catch (ordErr: any) {
        console.warn('[AuthDiag] loadPersistedOrdersDB deferred:', ordErr?.message || ordErr);
      }
      setOrdersList(loadedOrders);
      const active =
        loadedOrders.find(
          (o) => !['Delivered', 'Cancelled', 'DELIVERED', 'CANCELLED'].includes(String(o.orderStatus || o.status))
        ) || null;
      setActiveOrder(active);

      let storedAccountCart: { product_id: string; variant_id?: string; quantity: number }[] = [];
      try {
        storedAccountCart = await loadAccountCartDB(customerKey);
      } catch (cartErr: any) {
        console.warn('[AuthDiag] loadAccountCartDB deferred:', cartErr?.message || cartErr);
      }

      let effectiveAccountDocs = storedAccountCart.map((c) => ({
        productId: c.product_id,
        variantId: c.variant_id,
        quantity: c.quantity,
        addedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));

      if (isBackendConfigured() && authProviderRef.current === 'backend') {
        const apiCartRes = await QuickMartBackendApi.getCart().catch(() => null);
        const remoteItems = (apiCartRes?.data as any)?.items;
        if (apiCartRes?.ok && Array.isArray(remoteItems) && remoteItems.length > 0) {
          effectiveAccountDocs = remoteItems.map((ri: any) => ({
            productId: String(ri.productId),
            variantId: ri.variantId ? String(ri.variantId) : undefined,
            quantity: Number(ri.quantity || 1),
            addedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }));
        }
      }

      const accountCart = hydrateCartDocsWithCatalog(
        effectiveAccountDocs,
        productsRef.current
      );

      const conflict = detectCartMergeConflict(guestCartSnapshot, accountCart);
      if (conflict.hasConflict) {
        pendingMergeContextRef.current = {
          customerKey,
          guestCart: guestCartSnapshot,
          accountCart,
          loadedAddresses,
        };
        setCartMergeConflict({
          summary: conflict,
          guestCart: guestCartSnapshot,
          accountCart,
        });
        return;
      }

      const initialStrategy: CartMergeStrategy =
        guestCartSnapshot.length > 0 ? 'keep_guest' : 'keep_account';
      try {
        await finalizeCartMergeAndProceed(
          guestCartSnapshot,
          accountCart,
          initialStrategy,
          customerKey,
          loadedAddresses,
          loadedOrders
        );
      } catch (mergeErr: any) {
        console.warn('[AuthDiag] finalizeCartMergeAndProceed fallback:', mergeErr?.message || mergeErr);
        continuePostAuthCheckout(
          guestCartSnapshot.length > 0 ? guestCartSnapshot : accountCart,
          loadedAddresses,
          loadedOrders
        );
      }
      console.log('[AuthDiag] completeCustomerPostAuth finished cleanly');
    },
    [continuePostAuthCheckout, finalizeCartMergeAndProceed]
  );

  const login = async (
    identifier: string,
    pass: string,
    mode: 'customer' | 'admin' = 'customer'
  ): Promise<{ success: boolean; error?: string }> => {
    if (mode === 'admin') {
      return {
        success: false,
        error: 'Administrative access is strictly separated and unavailable in the customer app.',
      };
    }

    const cleanId = identifier.trim().toLowerCase();
    const guestCartSnapshot = [...cartRef.current];
    const hasNativeFirebase = Platform.OS !== 'web' && Boolean(getFirebaseAuth());
    console.log(
      `[AuthDiag] login start platform=${Platform.OS} backendConfigured=${isBackendConfigured()} firebaseAvailable=${hasNativeFirebase} project=${FIREBASE_CONFIG.projectId}`
    );

    try {
      // 1. Try centralized QuickMart Backend API when configured
      let backendNetworkUnavailable = !isBackendConfigured();
      let backendAuthRejected = false;
      let backendRejectMessage = '';

      if (isBackendConfigured()) {
        const apiRes = await QuickMartBackendApi.login({ email: cleanId, password: pass });
        if (!apiRes || typeof apiRes.status !== 'number') {
          backendNetworkUnavailable = true;
        } else {
          console.log(`[AuthDiag] backend login response status=${apiRes.status} ok=${apiRes.ok}`);
          if (apiRes.ok && (apiRes.data as any)?.accessToken) {
            const payload = apiRes.data as any;
            await saveAuthTokensSecure(payload.accessToken, payload.refreshToken || '');
            const u = payload.user || {};
            const userRoles: string[] = Array.isArray(u.roles)
              ? u.roles.map((r: unknown) => String(r).toLowerCase())
              : [String(u.role || 'customer').toLowerCase()];
            const hasStaffRole = userRoles.some((r) => r !== 'customer' && r !== 'user');
            if (hasStaffRole || payload.portal === 'admin') {
              await clearAuthTokensSecure().catch(() => {});
              return {
                success: false,
                error: 'Administrative accounts must sign in through the separate Admin Portal.',
              };
            }
            const localUser: LocalUser = {
              id: 1,
              uid: String(u.id || cleanId),
              name: String(u.fullName || cleanId.split('@')[0]),
              email: String(u.email || cleanId),
              mobile: extractTenDigitPhone(String(u.phoneE164 || '')),
              emailVerified: Boolean(u.emailVerified),
              role: 'user',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            authProviderRef.current = 'backend';
            backendSessionVerifiedRef.current = true;
            setCustomerProfile(null);
            await completeCustomerPostAuth(localUser, guestCartSnapshot);
            showToast(`Welcome back, ${localUser.name}! 👋`);
            return { success: true };
          }

          if (apiRes.status === 0) {
            backendNetworkUnavailable = true;
          } else if (apiRes.status === 403 || apiRes.status === 429) {
            return {
              success: false,
              error: apiRes.error || 'Access restricted. Please try again shortly.',
            };
          } else {
            backendAuthRejected = true;
            backendRejectMessage = apiRes.error || '';
          }
        }
      }

      // 2. Native Firebase Auth fallback (supports existing quickmart-9d228 accounts & offline-from-localhost phone builds)
      let firebaseError: { code?: string; message?: string } | null = null;
      if (hasNativeFirebase) {
        const fbRes = await loginCustomerWithFirebase(cleanId, pass);
        console.log(
          `[AuthDiag] firebase login result success=${fbRes.success} code=${fbRes.errorCode || 'none'}`
        );
        if (fbRes.success && fbRes.profile) {
          if (fbRes.isAdminClaim) {
            await logoutFirebaseCustomer().catch(() => {});
            return {
              success: false,
              error: 'Administrative accounts must sign in through the separate Admin Portal.',
            };
          }
          authProviderRef.current = 'firebase';
          const p = fbRes.profile;
          await ensureBackendSessionFromFirebase({
            fullName: p.fullName,
            phoneNumber: p.phoneNumber,
          }).catch(() => {});
          const fbUser: LocalUser = {
            id: 1,
            uid: p.uid,
            name: p.fullName,
            email: p.email,
            mobile: extractTenDigitPhone(p.phoneNumber),
            emailVerified: p.emailVerified,
            role: 'user',
            created_at: p.createdAt,
            updated_at: p.updatedAt,
          };
          setCustomerProfile(p);
          await completeCustomerPostAuth(fbUser, guestCartSnapshot);
          showToast(`Welcome back, ${p.fullName}! 👋`);
          return { success: true };
        }
        firebaseError = { code: fbRes.errorCode, message: fbRes.error };

        if (
          fbRes.errorCode === 'auth/user-disabled' ||
          fbRes.errorCode === 'auth/account-suspended' ||
          fbRes.errorCode === 'auth/too-many-requests' ||
          fbRes.errorCode === 'auth/client-rate-limited' ||
          fbRes.errorCode === 'auth/admin-portal-only'
        ) {
          return { success: false, error: fbRes.error };
        }
      }

      // 3. Local SQLite/Storage fallback when backend server is offline/unconfigured
      let localErrMsg = '';
      if (backendNetworkUnavailable) {
        const localRes = await loginUserDB(cleanId, pass);
        if (localRes.success && localRes.user) {
          if (localRes.user.role === 'admin') {
            await clearSessionDB().catch(() => {});
            return {
              success: false,
              error: 'Administrative accounts must use the separate Admin Portal.',
            };
          }
          authProviderRef.current = 'local';
          setCustomerProfile(null);
          await completeCustomerPostAuth(localRes.user, guestCartSnapshot);
          showToast(`Welcome back, ${localRes.user.name}! 👋`);
          return { success: true };
        }
        localErrMsg = localRes.error || '';
      }

      if (
        backendAuthRejected ||
        firebaseError?.code?.includes('invalid-credential') ||
        firebaseError?.code?.includes('wrong-password') ||
        firebaseError?.code?.includes('user-not-found')
      ) {
        return {
          success: false,
          error:
            backendRejectMessage ||
            firebaseError?.message ||
            'Invalid email or password. Please check your credentials and try again.',
        };
      }

      return {
        success: false,
        error:
          firebaseError?.message ||
          localErrMsg ||
          'Unable to sign in right now. Please try again.',
      };
    } catch (err: any) {
      const stackHead = String(err?.stack || '').split('\n')[0] || '';
      console.warn(
        `[AuthDiag] login unexpected error name=${err?.name || 'Error'} code=${err?.code || 'none'} msg=${err?.message || ''} stack=${stackHead}`
      );
      return {
        success: false,
        error: 'Unable to sign in right now. Please try again.',
      };
    }
  };

  const register = async (
    name: string,
    mobile: string,
    pass: string,
    email?: string
  ): Promise<{ success: boolean; error?: string; message?: string }> => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const guestCartSnapshot = [...cartRef.current];
    const hasNativeFirebase = Platform.OS !== 'web' && Boolean(getFirebaseAuth());
    console.log(
      `[AuthDiag] register start platform=${Platform.OS} backendConfigured=${isBackendConfigured()} firebaseAvailable=${hasNativeFirebase}`
    );

    try {
      // 1. Centralized QuickMart Backend API customer registration
      let backendNetworkUnavailable = !isBackendConfigured();
      if (isBackendConfigured()) {
        const apiRes = await QuickMartBackendApi.register({
          fullName: name.trim(),
          email: cleanEmail,
          phoneE164: `+91${cleanMobile}`,
          password: pass,
        });
        if (!apiRes || typeof apiRes.status !== 'number') {
          backendNetworkUnavailable = true;
        } else {
          console.log(`[AuthDiag] backend register response status=${apiRes.status} ok=${apiRes.ok}`);
          if (apiRes.ok && (apiRes.data as any)?.accessToken) {
            const payload = apiRes.data as any;
            await saveAuthTokensSecure(payload.accessToken, payload.refreshToken || '');
            const u = payload.user || {};
            const localUser: LocalUser = {
              id: 1,
              uid: String(u.id || cleanEmail),
              name: String(u.fullName || name.trim()),
              email: String(u.email || cleanEmail),
              mobile: cleanMobile,
              emailVerified: Boolean(u.emailVerified),
              role: 'user',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            authProviderRef.current = 'backend';
            backendSessionVerifiedRef.current = true;
            setCustomerProfile(null);
            await completeCustomerPostAuth(localUser, guestCartSnapshot);
            showToast(`Account created! Welcome, ${localUser.name} 🎉`);
            return { success: true };
          }
          if (apiRes.status === 0) {
            backendNetworkUnavailable = true;
          } else {
            if (apiRes.status === 409) {
              return {
                success: false,
                error: 'An account with this email or mobile number already exists. Please log in instead.',
              };
            }
            return {
              success: false,
              error: apiRes.error || 'Could not create your account. Please check your details and try again.',
            };
          }
        }
      }

      // 2. Native Firebase Auth fallback if local backend is unreachable (e.g. phone off USB)
      if (backendNetworkUnavailable && hasNativeFirebase) {
        const fbRes = await registerCustomerWithFirebase({
          fullName: name.trim(),
          email: cleanEmail,
          phoneNumber: cleanMobile,
          password: pass,
        });
        console.log(
          `[AuthDiag] firebase register result success=${fbRes.success} code=${fbRes.errorCode || 'none'}`
        );
        if (fbRes.success && fbRes.profile) {
          authProviderRef.current = 'firebase';
          const p = fbRes.profile;
          await ensureBackendSessionFromFirebase({
            fullName: p.fullName,
            phoneNumber: p.phoneNumber,
          }).catch(() => {});
          const fbUser: LocalUser = {
            id: 1,
            uid: p.uid,
            name: p.fullName,
            email: p.email,
            mobile: cleanMobile,
            emailVerified: p.emailVerified,
            role: 'user',
            created_at: p.createdAt,
            updated_at: p.updatedAt,
          };
          setCustomerProfile(p);
          await completeCustomerPostAuth(fbUser, guestCartSnapshot);
          showToast(`Account created! Welcome, ${p.fullName} 🎉`);
          return { success: true };
        }
        return {
          success: false,
          error: fbRes.error || 'Could not create your account right now. Please try again.',
        };
      }

      // 3. Local persisted storage fallback (web/offline)
      if (backendNetworkUnavailable) {
        const localRes = await registerUserDB(name.trim(), cleanMobile, pass, cleanEmail);
        if (localRes.success && localRes.user) {
          authProviderRef.current = 'local';
          setCustomerProfile(null);
          await completeCustomerPostAuth(localRes.user, guestCartSnapshot);
          showToast(`Account created! Welcome, ${localRes.user.name} 🎉`);
          return { success: true };
        }
        return { success: false, error: localRes.error || 'Could not create your account right now.' };
      }

      return { success: false, error: 'Could not create your account right now. Please try again.' };
    } catch (err: any) {
      console.warn(
        `[AuthDiag] register unexpected error name=${err?.name || 'Error'} code=${err?.code || 'none'} msg=${err?.message || ''}`
      );
      return { success: false, error: 'Could not create your account right now. Please try again.' };
    }
  };

  const sendPasswordReset = async (
    email: string
  ): Promise<{ success: boolean; error?: string; message?: string; devResetToken?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    const hasNativeFirebase = Platform.OS !== 'web' && Boolean(getFirebaseAuth());

    if (isBackendConfigured()) {
      const res = await QuickMartBackendApi.forgotPassword(cleanEmail);
      if (res.ok && res.data) {
        if (res.data.message) {
          showToast('Check your email for password reset instructions 📧');
        }
        return {
          success: true,
          message: res.data.message,
          ...(typeof __DEV__ !== 'undefined' && __DEV__ && res.data.devResetToken
            ? { devResetToken: res.data.devResetToken }
            : {}),
        };
      }
      if (res.status !== 0) {
        return {
          success: false,
          error: res.error || 'Unable to process password reset right now. Please try again.',
        };
      }
    }

    if (hasNativeFirebase) {
      const fbRes = await sendCustomerPasswordReset(cleanEmail);
      if (fbRes.success && fbRes.message) {
        showToast('Password reset link sent to your email 📧');
      }
      return fbRes;
    }

    return {
      success: false,
      error: 'Password reset is unavailable while offline. Please try again when connected.',
    };
  };

  const confirmPasswordReset = async (
    token: string,
    newPassword: string
  ): Promise<{ success: boolean; error?: string; message?: string }> => {
    if (!isBackendConfigured()) {
      return {
        success: false,
        error: 'Password reset requires an active connection to QuickMart.',
      };
    }

    const res = await QuickMartBackendApi.resetPassword({
      token: token.trim(),
      newPassword,
    });
    if (res.ok && res.data) {
      showToast('Password updated! Please log in with your new password.');
      return {
        success: true,
        message: res.data.message || 'Your password has been updated. Please log in.',
      };
    }

    return {
      success: false,
      error: res.error || 'Invalid or expired reset code. Please request a new one.',
    };
  };

  const resendVerificationEmail = async () => {
    const res = await resendCustomerVerificationEmail();
    if (res.success && res.message) {
      showToast(res.message);
    }
    return res;
  };

  const refreshEmailVerification = async () => {
    const res = await refreshCustomerEmailVerification();
    if (res.success && res.profile) {
      setCustomerProfile(res.profile);
      setCurrentUser((prev) =>
        prev ? { ...prev, emailVerified: res.profile!.emailVerified } : prev
      );
      if (res.message) showToast(res.message);
    }
    return res;
  };

  const logout = async () => {
    cartSyncTimersRef.current.forEach((timer) => clearTimeout(timer));
    cartSyncTimersRef.current.clear();
    const prevUid = currentUser?.uid;
    await cleanupDeviceTokenOnLogout(prevUid);
    if (isBackendConfigured()) {
      const { refreshToken } = await getAuthTokensSecure();
      await QuickMartBackendApi.logout(refreshToken || undefined).catch(() => { });
    }
    await logoutFirebaseCustomer().catch(() => { });
    await clearAuthTokensSecure().catch(() => { });
    await clearSessionDB().catch(() => { });
    await clearPrivateUserCacheDB();
    authProviderRef.current = 'none';
    backendSessionVerifiedRef.current = false;
    openCheckoutAfterAddressSaveRef.current = false;
    pendingMergeContextRef.current = null;
    setCustomerProfile(null);
    setCurrentUser(null);
    setPendingCheckoutAfterAuth(false);
    setPendingCheckoutIdempotencyKey(null);
    setPendingCheckoutDraft(null);
    setCheckoutAuthPromptVisible(false);
    setCheckoutAuthPromptContext(null);
    setCartMergeConflict(null);
    // Strict account isolation: clear private addresses, cart, coupons, notifications, tickets & active order cache
    setAddresses([]);
    setSelectedDeliveryAddress(null);
    setSelectedAddress('Select Delivery Location');
    cartRef.current = [];
    setCart([]);
    setWishlist([]);
    setSavedForLater([]);
    setAppliedCoupon(null);
    setActiveOrder(null);
    setOrdersList([]);
    setNotifications([]);
    setSupportTickets([]);
    setCustomerReviews([]);
    setCartSyncStatus('guest-local');
    setCheckoutModalVisible(false);
    setNotificationModalVisible(false);
    setIsAdminMode(false);
    setAuthScreen(null);
    setActiveTab('home');
    showToast('Logged out & cleared private cart, notifications, orders & addresses 🔒');
  };

  const updateProfile = async (name: string, mobile: string): Promise<{ success: boolean; error?: string }> => {
    if (!currentUser) return { success: false, error: 'Please sign in to update your profile.' };

    const trimmedName = name.trim();
    const cleanedMobile = extractTenDigitPhone(mobile) || currentUser.mobile;

    if (authProviderRef.current === 'backend') {
      const apiRes = await QuickMartBackendApi.updateProfile({ fullName: trimmedName });
      if (apiRes.ok) {
        setCurrentUser({
          ...currentUser,
          name: trimmedName,
          mobile: cleanedMobile,
          updated_at: new Date().toISOString(),
        });
        showToast('Profile updated successfully');
        return { success: true };
      }
      return { success: false, error: apiRes.error || 'Failed to update profile.' };
    }

    if (authProviderRef.current === 'firebase' && currentUser.uid) {
      const fbRes = await updateCustomerProfileInFirestore(currentUser.uid, {
        fullName: trimmedName,
        phoneNumber: mobile,
      });
      if (fbRes.success) {
        if (fbRes.profile) {
          setCustomerProfile(fbRes.profile);
        }
        setCurrentUser({
          ...currentUser,
          name: trimmedName,
          mobile: cleanedMobile,
          updated_at: new Date().toISOString(),
        });
        showToast('Profile updated successfully');
        return { success: true };
      }
      return { success: false, error: fbRes.error || 'Failed to update profile.' };
    }

    const res = await updateUserDB(currentUser.id, trimmedName, cleanedMobile);
    if (res.success) {
      setCurrentUser({ ...currentUser, name: trimmedName, mobile: cleanedMobile });
      showToast('Profile updated successfully');
      return { success: true };
    }
    return { success: false, error: res.error || 'Update failed' };
  };

  // Delivery Location Management (Phase 5 Firestore + Local SQLite Fallback)
  const handleSelectDeliveryAddress = (addr: DeliveryAddress) => {
    setSelectedDeliveryAddress(addr);
    const full = addr.address || formatFullAddressLine(addr);
    setSelectedAddress(full);
    const typeLabel = normalizeAddressType(addr.addressType || addr.type || addr.title);
    const pin = addr.postalCode || addr.pincode;
    showToast(`Delivering to ${typeLabel}: PIN ${pin}`);
  };

  const saveAddressEntry = async (
    input: AddressFormInput,
    editingId?: string
  ): Promise<DeliveryAddress> => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt(
        'protected_feature',
        'Please log in or create an account to save delivery addresses. Your cart items will be saved.'
      );
      throw new Error('Authentication required before saving delivery addresses.');
    }

    const activeUser = currentUserRef.current;
    const customerKey = String(activeUser.uid || activeUser.email || activeUser.id).trim().toLowerCase();

    if (authProviderRef.current === 'firebase' && activeUser.uid) {
      if (editingId) {
        await updateCustomerAddressInFirestore(activeUser.uid, editingId, input);
        const updatedObj = toDeliveryAddress({
          addressId: editingId,
          userId: activeUser.uid,
          customerName: input.customerName.trim(),
          phoneNumber: `+91${input.phoneNumber.replace(/\D/g, '').slice(-10)}`,
          houseNumber: input.houseNumber.trim(),
          buildingName: input.buildingName.trim(),
          street: input.street.trim(),
          locality: input.locality.trim(),
          landmark: input.landmark.trim(),
          city: input.city.trim(),
          state: input.state.trim(),
          postalCode: input.postalCode.trim(),
          country: input.country.trim(),
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          addressType: input.addressType,
          isDefault: input.isDefault,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        handleSelectDeliveryAddress(updatedObj);
        showToast('Address updated in Cloud Firestore ✓');
        if (openCheckoutAfterAddressSaveRef.current) {
          openCheckoutAfterAddressSaveRef.current = false;
          setAddressModalVisible(false);
          setCheckoutModalVisible(true);
        }
        return updatedObj;
      }

      const created = await addCustomerAddressToFirestore(activeUser.uid, input);
      handleSelectDeliveryAddress(created);
      showToast('Address saved to Cloud Firestore 📍');
      if (openCheckoutAfterAddressSaveRef.current) {
        const pinCheck = evaluatePinServiceability(created.postalCode || created.pincode || '');
        if (pinCheck.isServiceable) {
          openCheckoutAfterAddressSaveRef.current = false;
          setAddressModalVisible(false);
          setCheckoutModalVisible(true);
        }
      }
      return created;
    }

    // Authenticated local / backend customer storage
    const nowIso = new Date().toISOString();
    const id = editingId || `addr-${Date.now()}`;
    const shouldBeDefault = Boolean(input.isDefault || addresses.length === 0);
    const localObj = toDeliveryAddress({
      addressId: id,
      userId: customerKey,
      customerName: input.customerName.trim(),
      phoneNumber: `+91${input.phoneNumber.replace(/\D/g, '').slice(-10)}`,
      houseNumber: input.houseNumber.trim(),
      buildingName: input.buildingName.trim(),
      street: input.street.trim(),
      locality: input.locality.trim(),
      landmark: input.landmark.trim(),
      city: input.city.trim(),
      state: input.state.trim(),
      postalCode: input.postalCode.trim(),
      country: input.country.trim(),
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      addressType: input.addressType,
      isDefault: shouldBeDefault,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    if (editingId) {
      await updateDeliveryAddressDB(editingId, localObj);
      setAddresses((prev) => {
        const nextList = prev.map((a) => {
          if (a.id === editingId) return localObj;
          return shouldBeDefault ? { ...a, isDefault: false } : a;
        });
        saveCustomerAddressesDB(customerKey, nextList).catch(() => {});
        return nextList;
      });
      handleSelectDeliveryAddress(localObj);
      showToast('Address updated ✏️');
      if (openCheckoutAfterAddressSaveRef.current) {
        const pinCheck = evaluatePinServiceability(localObj.postalCode || localObj.pincode || '');
        if (pinCheck.isServiceable) {
          openCheckoutAfterAddressSaveRef.current = false;
          setAddressModalVisible(false);
          setCheckoutModalVisible(true);
        }
      }
      return localObj;
    }

    await addDeliveryAddressDB(localObj);
    setAddresses((prev) => {
      const nextList = [
        localObj,
        ...prev.map((a) => (shouldBeDefault ? { ...a, isDefault: false } : a)),
      ];
      saveCustomerAddressesDB(customerKey, nextList).catch(() => {});
      return nextList;
    });
    handleSelectDeliveryAddress(localObj);
    showToast('New delivery address saved 📍');
    if (openCheckoutAfterAddressSaveRef.current) {
      const pinCheck = evaluatePinServiceability(localObj.postalCode || localObj.pincode || '');
      if (pinCheck.isServiceable) {
        openCheckoutAfterAddressSaveRef.current = false;
        setAddressModalVisible(false);
        setCheckoutModalVisible(true);
      }
    }
    return localObj;
  };

  const setDefaultDeliveryAddress = async (id: string): Promise<void> => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt('protected_feature', 'Please log in to manage delivery addresses.');
      return;
    }
    const activeUser = currentUserRef.current;
    const customerKey = String(activeUser.uid || activeUser.email || activeUser.id).trim().toLowerCase();
    if (authProviderRef.current === 'firebase' && activeUser.uid) {
      await setDefaultCustomerAddressInFirestore(activeUser.uid, id);
      showToast('Default delivery address updated ✓');
      return;
    }
    await setDefaultDeliveryAddressDB(id);
    setAddresses((prev) => {
      const nextList = prev.map((a) => ({
        ...a,
        isDefault: a.id === id,
      }));
      saveCustomerAddressesDB(customerKey, nextList).catch(() => {});
      return nextList;
    });
    const found = addresses.find((a) => a.id === id);
    if (found) {
      handleSelectDeliveryAddress({ ...found, isDefault: true });
    }
    showToast('Default delivery address updated ✓');
  };

  const addDeliveryAddress = async (addrData: Omit<DeliveryAddress, 'id'>): Promise<DeliveryAddress> => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt('protected_feature', 'Please log in to save delivery addresses.');
      throw new Error('Authentication required before saving delivery addresses.');
    }
    const customerKey = String(
      currentUserRef.current.uid || currentUserRef.current.email || currentUserRef.current.id
    )
      .trim()
      .toLowerCase();
    const created = await addDeliveryAddressDB(addrData);
    setAddresses((prev) => {
      const nextList = [...prev, created];
      saveCustomerAddressesDB(customerKey, nextList).catch(() => {});
      return nextList;
    });
    if (addrData.isDefault || addresses.length === 0) {
      handleSelectDeliveryAddress(created);
    }
    showToast('New delivery address saved 📍');
    return created;
  };

  const updateDeliveryAddress = async (id: string, updates: Partial<DeliveryAddress>): Promise<boolean> => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt('protected_feature', 'Please log in to edit delivery addresses.');
      return false;
    }
    const customerKey = String(
      currentUserRef.current.uid || currentUserRef.current.email || currentUserRef.current.id
    )
      .trim()
      .toLowerCase();
    const success = await updateDeliveryAddressDB(id, updates);
    if (success) {
      setAddresses((prev) => {
        const nextList = prev.map((a) => {
          if (a.id === id) return { ...a, ...updates };
          return updates.isDefault ? { ...a, isDefault: false } : a;
        });
        saveCustomerAddressesDB(customerKey, nextList).catch(() => {});
        return nextList;
      });
      if (selectedDeliveryAddress?.id === id) {
        const updated = { ...selectedDeliveryAddress, ...updates };
        setSelectedDeliveryAddress(updated);
        setSelectedAddress(updated.address || formatFullAddressLine(updated));
      }
      showToast('Address updated successfully ✏️');
    }
    return success;
  };

  const deleteDeliveryAddress = async (id: string): Promise<boolean> => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt('protected_feature', 'Please log in to manage delivery addresses.');
      return false;
    }
    const activeUser = currentUserRef.current;
    const customerKey = String(activeUser.uid || activeUser.email || activeUser.id).trim().toLowerCase();
    if (authProviderRef.current === 'firebase' && activeUser.uid) {
      await deleteCustomerAddressFromFirestore(activeUser.uid, id);
      showToast('Address deleted from Firestore 🗑️');
      return true;
    }

    const success = await deleteDeliveryAddressDB(id);
    if (success) {
      const remaining = addresses.filter((a) => a.id !== id);
      if (remaining.length > 0 && !remaining.some((r) => r.isDefault)) {
        remaining[0] = { ...remaining[0], isDefault: true };
      }
      setAddresses(remaining);
      saveCustomerAddressesDB(customerKey, remaining).catch(() => {});
      if (selectedDeliveryAddress?.id === id) {
        if (remaining.length > 0) {
          handleSelectDeliveryAddress(remaining[0]);
        } else {
          setSelectedDeliveryAddress(null);
          setSelectedAddress('Select Delivery Location');
        }
      }
      showToast('Address removed 🗑️');
    }
    return success;
  };

  const checkPincodeServiceability = async (pincode: string) => {
    const evalRes = evaluatePinServiceability(pincode);
    const dbRes = await checkServiceabilityDB(pincode);
    return {
      serviceable: evalRes.isServiceable,
      zone: dbRes.zone,
      message: evalRes.statusMessage,
    };
  };

  // Recent Searches
  const addRecentSearch = (query: string) => {
    if (!query.trim()) return;
    addRecentSearchDB(query).then((list) => {
      setRecentSearches(list);
    });
  };

  const clearRecentSearches = () => {
    clearRecentSearchesDB().then(() => {
      setRecentSearches([]);
      showToast('Search history cleared');
    });
  };

  // Persist guest cart (with variant IDs) when unauthenticated, or account cart when logged in
  useEffect(() => {
    const payload = cart.map((c) => ({
      productId: c.product.id,
      variantId: c.selectedVariant?.id,
      quantity: c.quantity,
    }));
    if (!currentUser) {
      saveCartDB(payload).catch(() => { });
    } else if (authProviderRef.current !== 'firebase') {
      const customerKey = String(
        currentUser.uid || currentUser.email || currentUser.id
      )
        .trim()
        .toLowerCase();
      saveAccountCartDB(customerKey, payload).catch(() => { });
    }
  }, [cart, currentUser]);

  const scheduleRemoteCartLineSync = (
    productId: string,
    variantId: string | undefined,
    lineQty: number
  ) => {
    if (!currentUserRef.current?.uid) return;
    const uid = currentUserRef.current.uid;
    const lineKey = `${productId}::${variantId || 'default'}`;
    localCartMutationUntilRef.current = Date.now() + 1800;

    const existingTimer = cartSyncTimersRef.current.get(lineKey);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      cartSyncTimersRef.current.delete(lineKey);
      if (authProviderRef.current === 'firebase') {
        const totalForProd = cartRef.current
          .filter((i) => i.product.id === productId)
          .reduce((sum, i) => sum + i.quantity, 0);
        if (totalForProd <= 0) {
          removeCartItemFromFirestore(uid, productId).catch(() => {});
        } else {
          syncCartItemToFirestore(uid, productId, totalForProd).catch(() => {});
        }
      }
      if (isBackendConfigured()) {
        QuickMartBackendApi.upsertCartItem(variantId || productId, Math.max(0, lineQty))
          .then((res) => {
            if (!res.ok && res.status === 400 && res.error) {
              showToast(res.error);
            }
          })
          .catch(() => {});
      }
    }, 200);

    cartSyncTimersRef.current.set(lineKey, timer);
  };

  // Unified Cart & Variant Handling (Stock-enforced, duplicate-free, race-safe via cartRef)
  const setCartItemQuantity = (
    product: Product,
    targetQuantity: number,
    variant?: ProductVariant,
    options?: { silent?: boolean }
  ) => {
    const liveProd = productsRef.current.find((p) => p.id === product.id) || product;
    const cleanTarget = Math.max(0, Math.floor(Number(targetQuantity) || 0));
    const prev = cartRef.current;

    const existing = prev.find(
      (item) =>
        item.product.id === liveProd.id &&
        (variant ? item.selectedVariant?.id === variant.id : !item.selectedVariant)
    );

    if (cleanTarget <= 0) {
      const targetEntry = existing || (!variant ? prev.find((item) => item.product.id === liveProd.id) : undefined);
      if (!targetEntry) return;
      const nextCart = prev.filter((item) => item !== targetEntry);
      cartRef.current = nextCart;
      setCart(nextCart);
      syncAppliedCouponEligibility(nextCart);
      scheduleRemoteCartLineSync(liveProd.id, targetEntry.selectedVariant?.id, 0);
      return;
    }

    const maxStock = variant
      ? Math.max(0, variant.stock ?? variant.stockCount ?? liveProd.stockCount ?? 0)
      : Math.max(0, liveProd.stockCount ?? 0);

    if (liveProd.inStock === false || maxStock <= 0) {
      showToast(`"${liveProd.name}" is currently out of stock`);
      return;
    }

    const hardCap = Math.min(maxStock, 99);
    if (existing && cleanTarget > hardCap && existing.quantity >= hardCap) {
      showToast(`Only ${maxStock} unit(s) of ${liveProd.name} available in stock`);
      return;
    }

    const nextQty = Math.min(cleanTarget, hardCap);
    const nextCart: CartItem[] = existing
      ? prev.map((item) =>
          item === existing
            ? { ...item, product: liveProd, quantity: nextQty, selectedVariant: variant || item.selectedVariant }
            : item
        )
      : [...prev, { product: liveProd, quantity: nextQty, selectedVariant: variant }];

    cartRef.current = nextCart;
    setCart(nextCart);
    syncAppliedCouponEligibility(nextCart);
    scheduleRemoteCartLineSync(liveProd.id, variant?.id, nextQty);

    if (cleanTarget > hardCap) {
      showToast(`Only ${maxStock} unit(s) of ${liveProd.name} available in stock`);
    } else if (!options?.silent) {
      const label = variant
        ? `${liveProd.name} (${variant.name || variant.size || ''})`
        : liveProd.name;
      showToast(
        existing && nextQty < existing.quantity
          ? `Updated ${label} quantity to ${nextQty}`
          : `Added ${label} to cart 🛒`
      );
    }
  };

  const addMultipleToCart = (
    product: Product,
    deltaQuantity: number,
    variant?: ProductVariant,
    options?: { silent?: boolean }
  ) => {
    const cleanDelta = Math.floor(Number(deltaQuantity) || 0);
    if (cleanDelta <= 0) return;
    const liveProd = productsRef.current.find((p) => p.id === product.id) || product;
    const existing = cartRef.current.find(
      (item) =>
        item.product.id === liveProd.id &&
        (variant ? item.selectedVariant?.id === variant.id : !item.selectedVariant)
    );
    const currentQty = existing?.quantity || 0;
    setCartItemQuantity(liveProd, currentQty + cleanDelta, variant, options);
  };

  const addToCart = (product: Product, variant?: ProductVariant) => {
    addMultipleToCart(product, 1, variant);
  };

  const removeFromCart = (productId: string, variantId?: string) => {
    const prev = cartRef.current;
    const exactMatch = prev.find(
      (item) =>
        item.product.id === productId &&
        (variantId ? item.selectedVariant?.id === variantId : !item.selectedVariant)
    );
    // Fallback when a card's `-` button (variantId=undefined) decrements a variant entry added from Detail Modal
    const existing =
      exactMatch || (!variantId ? prev.find((item) => item.product.id === productId) : undefined);
    if (!existing) return;

    const nextQty = existing.quantity <= 1 ? 0 : existing.quantity - 1;
    const nextCart =
      nextQty <= 0
        ? prev.filter((item) => item !== existing)
        : prev.map((item) => (item === existing ? { ...item, quantity: nextQty } : item));

    cartRef.current = nextCart;
    setCart(nextCart);
    scheduleRemoteCartLineSync(productId, existing.selectedVariant?.id, Math.max(0, nextQty));
  };

  const deleteFromCart = (productId: string, variantId?: string) => {
    const nextCart = cartRef.current.filter(
      (item) =>
        !(
          item.product.id === productId &&
          (variantId ? item.selectedVariant?.id === variantId : !item.selectedVariant)
        )
    );
    cartRef.current = nextCart;
    setCart(nextCart);
    scheduleRemoteCartLineSync(productId, variantId, 0);
    showToast('Item removed from cart');
  };

  const clearCart = () => {
    cartSyncTimersRef.current.forEach((timer) => clearTimeout(timer));
    cartSyncTimersRef.current.clear();
    localCartMutationUntilRef.current = Date.now() + 1800;
    cartRef.current = [];
    setCart([]);
    setAppliedCoupon(null);
    clearCartDB().catch(() => { });
    if (currentUser) {
      clearAccountCartDB(savedCustomerKey).catch(() => { });
    }
    if (authProviderRef.current === 'firebase' && currentUser?.uid) {
      clearUserCartInFirestore(currentUser.uid).catch(() => { });
    }
    if (isBackendConfigured() && currentUser?.uid) {
      QuickMartBackendApi.clearCart().catch(() => { });
    }
    showToast('Cart cleared');
  };

  const saveCartItemForLater = async (productId: string, variantId?: string) => {
    const targetItem = cartRef.current.find(
      (item) =>
        item.product.id === productId &&
        (variantId ? item.selectedVariant?.id === variantId : !item.selectedVariant)
    );
    if (!targetItem) return;

    const liveProd = productsRef.current.find((p) => p.id === productId) || targetItem.product;
    const savedPrice = targetItem.selectedVariant ? targetItem.selectedVariant.price : liveProd.price;
    const variantKey = targetItem.selectedVariant?.id || 'default';
    const nextItem: SavedForLaterItem = {
      id: `sfl_${liveProd.id}_${variantKey}`,
      productId: liveProd.id,
      variantKey,
      selectedVariant: targetItem.selectedVariant,
      productSnapshot: liveProd,
      quantity: Math.max(1, targetItem.quantity),
      savedPriceRupees: savedPrice,
      savedAt: new Date().toISOString(),
    };

    const existingIdx = savedForLater.findIndex(
      (s) => s.productId === nextItem.productId && (s.variantKey || 'default') === variantKey
    );
    const nextList =
      existingIdx >= 0
        ? savedForLater.map((s, i) => (i === existingIdx ? nextItem : s))
        : [nextItem, ...savedForLater];

    const saved = await saveSavedForLaterDB(savedCustomerKey, nextList);
    setSavedForLater(saved);

    const nextCart = cartRef.current.filter(
      (item) =>
        !(
          item.product.id === productId &&
          (variantId ? item.selectedVariant?.id === variantId : !item.selectedVariant)
        )
    );
    cartRef.current = nextCart;
    setCart(nextCart);
    if (currentUser?.uid) {
      if (authProviderRef.current === 'firebase') {
        removeCartItemFromFirestore(currentUser.uid, productId).catch(() => {});
      }
      if (isBackendConfigured()) {
        QuickMartBackendApi.upsertCartItem(variantId || productId, 0).catch(() => {});
      }
    }
    showToast(`Saved ${liveProd.name} for later (stock not reserved)`);
  };

  const moveSavedItemToCart = async (savedId: string) => {
    const savedItem = savedForLater.find((s) => s.id === savedId);
    if (!savedItem) return;

    const liveProd = productsRef.current.find((p) => p.id === savedItem.productId);
    if (!liveProd) {
      showToast(`"${savedItem.productSnapshot.name}" is no longer available in catalog`);
      return;
    }

    const matchedVariant = savedItem.selectedVariant?.id
      ? liveProd.variants?.find((v) => v.id === savedItem.selectedVariant?.id) || savedItem.selectedVariant
      : undefined;
    const maxStock = matchedVariant
      ? Math.max(0, matchedVariant.stock ?? matchedVariant.stockCount ?? liveProd.stockCount ?? 0)
      : Math.max(0, liveProd.stockCount ?? 0);

    if (!liveProd.inStock || maxStock <= 0) {
      showToast(`"${liveProd.name}" is currently out of stock`);
      return;
    }

    const restoreQty = Math.max(1, Math.min(savedItem.quantity, maxStock, 99));
    const currentPrice = matchedVariant ? matchedVariant.price : liveProd.price;

    const prev = cartRef.current;
    const existing = prev.find(
      (item) =>
        item.product.id === liveProd.id &&
        (matchedVariant ? item.selectedVariant?.id === matchedVariant.id : !item.selectedVariant)
    );
    const finalQty = existing
      ? Math.min(existing.quantity + restoreQty, maxStock, 99)
      : restoreQty;
    const nextCart: CartItem[] = existing
      ? prev.map((item) =>
          item === existing ? { ...item, product: liveProd, quantity: finalQty } : item
        )
      : [...prev, { product: liveProd, quantity: finalQty, selectedVariant: matchedVariant }];

    cartRef.current = nextCart;
    setCart(nextCart);

    if (currentUser?.uid) {
      if (authProviderRef.current === 'firebase') {
        syncCartItemToFirestore(currentUser.uid, liveProd.id, finalQty).catch(() => {});
      }
      if (isBackendConfigured()) {
        QuickMartBackendApi.upsertCartItem(matchedVariant?.id || liveProd.id, finalQty).catch(() => {});
      }
    }

    const nextSaved = savedForLater.filter((s) => s.id !== savedId);
    const updated = await saveSavedForLaterDB(savedCustomerKey, nextSaved);
    setSavedForLater(updated);

    if (currentPrice !== savedItem.savedPriceRupees) {
      showToast(`Moved ${liveProd.name} to Cart (updated price: ₹${currentPrice})`);
    } else if (restoreQty < savedItem.quantity) {
      showToast(`Moved ${restoreQty}× ${liveProd.name} to Cart (max available stock)`);
    } else {
      showToast(`Moved ${liveProd.name} back to Cart`);
    }
  };

  const removeSavedForLaterItem = async (savedId: string) => {
    const nextSaved = savedForLater.filter((s) => s.id !== savedId);
    const updated = await saveSavedForLaterDB(savedCustomerKey, nextSaved);
    setSavedForLater(updated);
    showToast('Removed from Saved for Later');
  };

  const getItemQuantity = (productId: string) => {
    return cart
      .filter((i) => i.product.id === productId)
      .reduce((sum, item) => sum + item.quantity, 0);
  };

  const getItemVariantQuantity = (productId: string, variantId?: string) => {
    if (!variantId) return getItemQuantity(productId);
    const item = cart.find(
      (i) => i.product.id === productId && i.selectedVariant?.id === variantId
    );
    return item ? item.quantity : 0;
  };

  const toggleWishlist = (productId: string) => {
    setWishlist((prev) => {
      if (prev.includes(productId)) {
        showToast('Removed from favorites');
        return prev.filter((id) => id !== productId);
      }
      showToast('Saved to favorites ❤️');
      return [...prev, productId];
    });
  };

  const isInWishlist = (productId: string) => {
    return wishlist.includes(productId);
  };

  const syncAppliedCouponEligibility = useCallback(
    (nextCart: CartItem[], nextAvailableCoupons?: FirestoreCoupon[]) => {
      const current = appliedCouponRef.current;
      if (!current) return;

      const list = nextAvailableCoupons ?? availableCouponsRef.current;
      const result = revalidateAppliedCoupon(current, nextCart, list);

      if (!result.nextCoupon) {
        couponValidationSeqRef.current += 1;
        appliedCouponRef.current = null;
        setAppliedCoupon(null);

        if (result.shouldNotify && result.reason) {
          const noticeKey = `${result.removedCode || current.code}::${result.reason}`;
          if (lastCouponRemovalNoticeRef.current !== noticeKey) {
            lastCouponRemovalNoticeRef.current = noticeKey;
            showToast(result.reason);
          }
        }
      } else if (result.metadataUpdated) {
        appliedCouponRef.current = result.nextCoupon;
        setAppliedCoupon(result.nextCoupon);
      }
    },
    []
  );

  // Revalidate applied coupon whenever cart, live coupons, or applied coupon state changes
  useEffect(() => {
    if (!appliedCoupon) return;
    syncAppliedCouponEligibility(cart, availableCoupons);
  }, [cart, availableCoupons, appliedCoupon, syncAppliedCouponEligibility]);

  const applyCoupon = (code: string): boolean => {
    const cleanCode = String(code || '').trim().toUpperCase();
    const coupon = availableCouponsRef.current.find((c) => c.code.toUpperCase() === cleanCode);
    if (!coupon) {
      showToast(`Coupon "${cleanCode}" not found`);
      return false;
    }
    const subtotalPaise = cartRef.current.reduce((sum, item) => {
      const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
      if (qty === 0) return sum;
      const unitPaise = toPaise(item.selectedVariant ? item.selectedVariant.price : item.product.price);
      return sum + unitPaise * qty;
    }, 0);
    const evalRes = evaluateCouponPreview(coupon, subtotalPaise);
    if (!evalRes.valid) {
      showToast(evalRes.reason || 'Coupon is not eligible for this order');
      return false;
    }

    const requestSeq = ++couponValidationSeqRef.current;
    lastCouponRemovalNoticeRef.current = null;
    appliedCouponRef.current = coupon;
    setAppliedCoupon(coupon);

    if (isBackendConfigured() && authProviderRef.current === 'backend') {
      QuickMartBackendApi.validateCoupon(cleanCode, subtotalPaise)
        .then((res) => {
          // Ignore stale responses if cart or coupon changed while request was in flight
          if (requestSeq !== couponValidationSeqRef.current) return;
          if (res.ok && res.data) {
            if (!res.data.valid) {
              appliedCouponRef.current = null;
              setAppliedCoupon(null);
              const reason = res.data.reason || `Coupon ${cleanCode} is not eligible.`;
              lastCouponRemovalNoticeRef.current = `${cleanCode}::${reason}`;
              showToast(reason);
            } else {
              showToast(
                `Coupon ${cleanCode} verified! Savings: ${formatPaise(res.data.discountPaise)}`
              );
            }
          }
        })
        .catch(() => {});
      showToast(`Validating coupon ${coupon.code}...`);
    } else {
      showToast(
        `Coupon ${coupon.code} preview applied (${formatPaise(evalRes.discountPaise)} off) — log in at checkout to confirm eligibility`
      );
    }
    return true;
  };

  const removeCoupon = () => {
    couponValidationSeqRef.current += 1;
    lastCouponRemovalNoticeRef.current = null;
    appliedCouponRef.current = null;
    setAppliedCoupon(null);
    showToast('Coupon removed');
  };

  const submitCheckoutOrder = async (params: {
    paymentMethod: PaymentMethodType;
    deliveryInstructions: string;
    tipRupees: number;
    idempotencyKey: string;
    deliveryType?: DeliveryType;
    scheduledDate?: string | null;
    scheduledTimeSlot?: string | null;
    packagingPreference?: PackagingPreference;
    isGift?: boolean;
    giftRecipient?: string | null;
    giftMessage?: string | null;
    giftHidePrices?: boolean;
    giftWrapEnabled?: boolean;
    draft?: PendingCheckoutDraft;
  }): Promise<{ success: boolean; order?: Order; error?: string }> => {
    if (!currentUserRef.current) {
      handleSessionExpiredDuringCheckout(params.idempotencyKey, params.draft);
      return { success: false, error: 'Authentication required before placing an order.' };
    }

    const activeUser = currentUserRef.current;

    const duplicateAttempt = reconcilePendingOrderAttempt(params.idempotencyKey, ordersList);
    if (duplicateAttempt.alreadyCreated && duplicateAttempt.existingOrder) {
      setPendingCheckoutIdempotencyKey(null);
      setPendingCheckoutDraft(null);
      setActiveOrder(duplicateAttempt.existingOrder);
      setCheckoutModalVisible(false);
      setActiveTab('tracking');
      showToast(`Order ${duplicateAttempt.existingOrder.id} already confirmed (duplicate prevented).`);
      return { success: true, order: duplicateAttempt.existingOrder };
    }

    if (cart.length === 0) {
      showToast('Cart is empty!');
      return { success: false, error: 'Cart is empty.' };
    }

    if (!selectedDeliveryAddress) {
      showToast('Please select or add a valid delivery address first 📍');
      openAddressModal('list');
      return { success: false, error: 'Delivery address required.' };
    }

    const pinCheck = evaluatePinServiceability(
      selectedDeliveryAddress.postalCode || selectedDeliveryAddress.pincode
    );
    if (!pinCheck.isServiceable) {
      showToast(pinCheck.statusMessage);
      openAddressModal('list');
      return { success: false, error: pinCheck.statusMessage };
    }

    const addressOwned =
      addresses.length === 0 || addresses.some((a) => a.id === selectedDeliveryAddress.id);
    if (!addressOwned) {
      return { success: false, error: 'Selected delivery address could not be verified.' };
    }

    const deliveryType = normalizeDeliveryType(params.deliveryType);
    const packagingPreference = normalizePackagingPreference(params.packagingPreference);
    let validatedSlotLabel: string | null = null;
    if (deliveryType === 'scheduled') {
      const schedCheck = validateScheduledSelection(
        params.scheduledDate,
        params.scheduledTimeSlot
      );
      if (!schedCheck.valid) {
        showToast(schedCheck.error || 'Select a valid future scheduled delivery slot.');
        return { success: false, error: schedCheck.error };
      }
      validatedSlotLabel = schedCheck.slotLabel || params.scheduledTimeSlot || null;
    }

    const giftCheck = validateGiftOrderInput({
      isGift: Boolean(params.isGift),
      giftRecipient: params.giftRecipient,
      giftMessage: params.giftMessage,
      giftWrapEnabled: params.giftWrapEnabled,
      giftHidePrices: params.giftHidePrices,
    });
    if (!giftCheck.valid) {
      showToast(giftCheck.error || 'Please review gift details.');
      return { success: false, error: giftCheck.error };
    }

    const addressSnapshot = toCustomerAddressSnapshot(
      selectedDeliveryAddress,
      String(activeUser.uid || activeUser.id)
    );

    const billPreview = calculateBillBreakdown({
      cart,
      coupon: appliedCoupon,
      serviceability: selectedAddressServiceability,
      tipRupees: params.tipRupees,
      deliveryType,
      isGift: giftCheck.value.isGift,
      giftWrapEnabled: giftCheck.value.giftWrapEnabled,
    });

    // Ensure valid customer backend tokens (bridging active Firebase quickmart-9d228 sessions when needed)
    if (isBackendConfigured()) {
      let tokens = await getAuthTokensSecure();
      if (!tokens.accessToken && !tokens.refreshToken) {
        const syncRes = await ensureBackendSessionFromFirebase({
          fullName: activeUser.name,
          phoneNumber: activeUser.mobile,
        });
        if (!syncRes.ok) {
          if (syncRes.status === 401 && authProviderRef.current === 'backend') {
            handleSessionExpiredDuringCheckout(params.idempotencyKey, params.draft);
            return { success: false, error: 'Session expired. Please log in again.' };
          }
          if (syncRes.status >= 500) {
            const msg = 'Backend temporarily unavailable. Your cart and session are preserved — please retry.';
            showToast(msg);
            return { success: false, error: msg };
          }
        } else {
          tokens = await getAuthTokensSecure();
        }
      }

      if (params.paymentMethod === 'COD' && (tokens.accessToken || tokens.refreshToken)) {
        let resolvedAddressId = String(addressSnapshot.addressId || '').trim();
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          resolvedAddressId
        );
        let canCallOrderApi = true;

        if (!isUuid) {
          const addrListRes = await QuickMartBackendApi.listAddresses();
          if (!addrListRes.ok) {
            if (addrListRes.status === 401) {
              handleSessionExpiredDuringCheckout(params.idempotencyKey, params.draft);
              return { success: false, error: 'Session expired. Please log in again.' };
            }
            if (addrListRes.status >= 500) {
              const msg = 'Backend temporarily unavailable. Your cart and session are preserved — please retry.';
              showToast(msg);
              return { success: false, error: msg };
            }
            if (addrListRes.status === 0) {
              canCallOrderApi = false;
            }
          } else {
            const list = Array.isArray(addrListRes.data) ? addrListRes.data : [];
            const postal = String(addressSnapshot.postalCode || '').trim();
            const house = String(addressSnapshot.houseNumber || '').trim().toLowerCase();
            const matched = list.find(
              (a: any) =>
                a.id === resolvedAddressId ||
                (String(a.postalCode || '').trim() === postal &&
                  (!house || String(a.houseLine || '').trim().toLowerCase() === house))
            );
            if (matched?.id) {
              resolvedAddressId = String(matched.id);
            } else {
              const rawType = String(addressSnapshot.addressType || 'home').toLowerCase();
              const labelType: 'home' | 'office' | 'other' =
                rawType === 'office' || rawType === 'work' ? 'office' : rawType === 'home' ? 'home' : 'other';
              const streetLine = [addressSnapshot.buildingName, addressSnapshot.street, addressSnapshot.locality]
                .filter(Boolean)
                .join(', ');
              const createAddrRes = await QuickMartBackendApi.createAddress({
                labelType,
                contactName: String(addressSnapshot.customerName || activeUser.name || 'Customer').slice(0, 100),
                phoneNumber: String(addressSnapshot.phoneNumber || activeUser.mobile || '+919999999999').slice(0, 16),
                houseLine: String(addressSnapshot.houseNumber || 'House/Flat').slice(0, 120),
                streetLine: String(streetLine || 'Primary Street').slice(0, 200),
                landmark: addressSnapshot.landmark ? String(addressSnapshot.landmark).slice(0, 120) : undefined,
                city: String(addressSnapshot.city || 'Bengaluru').slice(0, 80),
                state: String(addressSnapshot.state || 'Karnataka').slice(0, 80),
                postalCode: /^[1-9][0-9]{5}$/.test(postal) ? postal : '560001',
                latitude: typeof addressSnapshot.latitude === 'number' ? addressSnapshot.latitude : undefined,
                longitude: typeof addressSnapshot.longitude === 'number' ? addressSnapshot.longitude : undefined,
                isDefault: Boolean(addressSnapshot.isDefault),
              });
              if (createAddrRes.ok && createAddrRes.data?.id) {
                resolvedAddressId = String(createAddrRes.data.id);
              } else if (createAddrRes.status === 401) {
                handleSessionExpiredDuringCheckout(params.idempotencyKey, params.draft);
                return { success: false, error: 'Session expired. Please log in again.' };
              } else if (createAddrRes.status >= 500) {
                const msg = 'Backend temporarily unavailable. Your cart and session are preserved — please retry.';
                showToast(msg);
                return { success: false, error: msg };
              } else if (createAddrRes.status === 0) {
                canCallOrderApi = false;
              } else if (!createAddrRes.ok) {
                const msg = createAddrRes.error || 'Could not validate delivery address.';
                showToast(msg);
                return { success: false, error: msg };
              }
            }
          }
        }

        if (canCallOrderApi && resolvedAddressId) {
          const apiDeliveryType =
            deliveryType && ['express', 'standard', 'saver', 'scheduled'].includes(deliveryType)
              ? deliveryType
              : 'standard';
          const orderRes = await QuickMartBackendApi.createOrder(
            {
              items: cart.map((c) => ({
                variantId: c.selectedVariant?.id || c.product.variants?.[0]?.id || c.product.id,
                quantity: c.quantity,
              })),
              addressId: resolvedAddressId,
              deliveryType: apiDeliveryType,
              couponCode: appliedCoupon?.code || undefined,
              paymentMethod: 'COD',
              packagingPref: packagingPreference === 'standard' ? 'standard' : 'minimal',
              deliverySlot: deliveryType === 'scheduled' ? validatedSlotLabel || undefined : undefined,
              isGift: giftCheck.value.isGift,
              giftRecipientName: giftCheck.value.giftRecipient || undefined,
              giftMessage: giftCheck.value.giftMessage || undefined,
              giftWrapEnabled: giftCheck.value.giftWrapEnabled,
            },
            params.idempotencyKey
          );

          if (orderRes.ok && orderRes.data) {
            const payload: any = (orderRes.data as any)?.order || orderRes.data;
            const createdId = String(payload?.id || payload?.orderNumber || generateIdempotencyKey('cod'));
            const createdOrder: Order = {
              id: createdId,
              orderId: String(payload?.orderNumber || createdId),
              userId: String(activeUser.uid || activeUser.id),
              createdAt: String(payload?.createdAt || new Date().toISOString()),
              updatedAt: String(payload?.updatedAt || new Date().toISOString()),
              items: cart,
              subtotal: fromPaise(Number(payload?.subtotalPaise ?? billPreview.itemSubtotalPaise)),
              discount: fromPaise(Number(payload?.discountPaise ?? billPreview.couponDiscountPaise)),
              deliveryFee: fromPaise(Number(payload?.deliveryFeePaise ?? billPreview.deliveryFeePaise)),
              handlingFee: fromPaise(Number(payload?.handlingFeePaise ?? billPreview.handlingFeePaise)),
              tax: fromPaise(Number(payload?.taxPaise ?? billPreview.taxPaise)),
              tip: billPreview.tip,
              total: fromPaise(Number(payload?.totalPaise ?? billPreview.totalPayablePaise)),
              totalAmount: fromPaise(Number(payload?.totalPaise ?? billPreview.totalPayablePaise)),
              currency: 'INR',
              paymentMethod: 'COD',
              paymentStatus:
                payload?.paymentStatus === 'Paid'
                  ? 'Paid'
                  : payload?.paymentStatus === 'Captured'
                    ? 'Captured'
                    : payload?.paymentStatus === 'Authorized'
                      ? 'Authorized'
                      : 'Pending',
              status: 'Confirmed',
              orderStatus: 'Confirmed',
              stage: 'CONFIRMED',
              estimatedDeliveryMins: 14,
              remainingSeconds: 840,
              deliveryInstructions: params.deliveryInstructions,
              deliveryAddress: formatFullAddressLine(addressSnapshot),
              deliveryAddressSnapshot: addressSnapshot,
              couponCode: appliedCoupon?.code || null,
              idempotencyKey: params.idempotencyKey,
              isSimulatedDevOrder: false,
              deliveryType,
              scheduledDate: deliveryType === 'scheduled' ? params.scheduledDate || null : null,
              scheduledTimeSlot: deliveryType === 'scheduled' ? validatedSlotLabel : null,
              packagingPreference,
              isGift: giftCheck.value.isGift,
              giftRecipient: giftCheck.value.giftRecipient,
              giftMessage: giftCheck.value.giftMessage,
              giftHidePrices: giftCheck.value.giftHidePrices,
              giftPackagingFee: fromPaise(billPreview.giftPackagingFeePaise || 0),
              rider: {
                name: 'Assigned Partner',
                phone: '+91 98765 00000',
                rating: 4.9,
                vehicle: 'Electric Delivery Bike',
                vehicleNumber: 'KA 01 QM 1024',
                avatar: '',
                currentLatProgress: 0.1,
              },
            };

            setPendingCheckoutIdempotencyKey(null);
            setPendingCheckoutDraft(null);
            setActiveOrder(createdOrder);
            const orderHistoryKey = resolveOrderHistoryKey(activeUser.uid, activeUser.email);
            setOrdersList((prev) => {
              const next = prev.some((o) => o.id === createdOrder.id) ? prev : [createdOrder, ...prev];
              savePersistedOrdersDB(orderHistoryKey, next).catch(() => {});
              return next;
            });
            saveOrderDB(createdOrder).catch(() => {});
            setCart([]);
            setAppliedCoupon(null);
            clearCartDB().catch(() => {});
            clearAccountCartDB(orderHistoryKey).catch(() => {});
            if (authProviderRef.current === 'firebase' && activeUser.uid) {
              clearUserCartInFirestore(activeUser.uid).catch(() => {});
            }
            setCheckoutModalVisible(false);
            setActiveTab('tracking');
            refreshInventoryReport();
            showToast(`Order ${createdOrder.orderId || createdOrder.id} confirmed! 🎉`);
            return { success: true, order: createdOrder };
          }

          if (orderRes.status === 401) {
            handleSessionExpiredDuringCheckout(params.idempotencyKey, params.draft);
            return { success: false, error: 'Session expired. Please log in again.' };
          }
          if (orderRes.status >= 500) {
            const msg = 'Backend temporarily unavailable. Your cart and session are preserved — please retry.';
            showToast(msg);
            return { success: false, error: msg };
          }
          if (orderRes.status !== 0) {
            const msg = orderRes.error || 'Could not place COD order.';
            showToast(msg);
            return { success: false, error: msg };
          }
        }
      }
    }

    const result = await submitOrderWithTrustedInterface({
      userId: String(activeUser.uid || activeUser.id),
      cart,
      catalogProducts: productsRef.current,
      addressSnapshot,
      coupon: appliedCoupon,
      paymentMethod: params.paymentMethod,
      deliveryInstructions: params.deliveryInstructions,
      tipRupees: params.tipRupees,
      idempotencyKey: params.idempotencyKey,
      billPreview,
    });

    if (!result.success || !result.order) {
      if (isAuthSessionExpiredError(undefined, result.error)) {
        handleSessionExpiredDuringCheckout(params.idempotencyKey, params.draft);
      } else {
        showToast(result.error || 'Could not place order');
      }
      return { success: false, error: result.error };
    }

    const giftFeeRupees = fromPaise(billPreview.giftPackagingFeePaise || 0);
    const createdOrder: Order = {
      ...result.order,
      idempotencyKey: params.idempotencyKey,
      deliveryFee: billPreview.deliveryFee,
      total: billPreview.totalPayable,
      totalAmount: billPreview.totalPayable,
      deliveryType,
      scheduledDate: deliveryType === 'scheduled' ? params.scheduledDate || null : null,
      scheduledTimeSlot: deliveryType === 'scheduled' ? validatedSlotLabel : null,
      packagingPreference,
      isGift: giftCheck.value.isGift,
      giftRecipient: giftCheck.value.giftRecipient,
      giftMessage: giftCheck.value.giftMessage,
      giftHidePrices: giftCheck.value.giftHidePrices,
      giftPackagingFee: giftFeeRupees,
    };

    // Local dev-only reservation preview (never writes directly to Firestore products!)
    if (result.mode === 'dev-cod-simulation') {
      const reservationItems = cart.map((item) => ({
        productId: item.product.id,
        variantId: item.selectedVariant?.id,
        quantity: item.quantity,
      }));
      await reserveOrderStockDB(reservationItems).catch(() => { });
    }

    setPendingCheckoutIdempotencyKey(null);
    setPendingCheckoutDraft(null);
    setActiveOrder(createdOrder);
    const orderHistoryKey = resolveOrderHistoryKey(activeUser.uid, activeUser.email);
    setOrdersList((prev) => {
      const next = prev.some((o) => o.id === createdOrder.id) ? prev : [createdOrder, ...prev];
      savePersistedOrdersDB(orderHistoryKey, next).catch(() => { });
      return next;
    });
    saveOrderDB(createdOrder).catch(() => { });
    setCart([]);
    setAppliedCoupon(null);
    clearCartDB().catch(() => { });
    clearAccountCartDB(orderHistoryKey).catch(() => { });
    if (authProviderRef.current === 'firebase' && activeUser.uid) {
      clearUserCartInFirestore(activeUser.uid).catch(() => { });
    }
    setCheckoutModalVisible(false);
    setActiveTab('tracking');
    refreshInventoryReport();
    showToast(
      result.mode === 'trusted-backend'
        ? `Order ${createdOrder.id} confirmed! 🎉`
        : `Dev COD Order ${createdOrder.id} simulated (Backend Pending) ⚡`
    );
    return { success: true, order: createdOrder };
  };

  const recordVerifiedOnlineOrder = async (createdOrder: Order) => {
    const activeUser = currentUserRef.current;
    setPendingCheckoutIdempotencyKey(null);
    setPendingCheckoutDraft(null);
    setActiveOrder(createdOrder);
    if (activeUser) {
      const orderHistoryKey = resolveOrderHistoryKey(activeUser.uid, activeUser.email);
      setOrdersList((prev) => {
        const next = prev.some((o) => o.id === createdOrder.id) ? prev : [createdOrder, ...prev];
        savePersistedOrdersDB(orderHistoryKey, next).catch(() => {});
        return next;
      });
      clearAccountCartDB(orderHistoryKey).catch(() => {});
      if (authProviderRef.current === 'firebase' && activeUser.uid) {
        clearUserCartInFirestore(activeUser.uid).catch(() => {});
      }
    }
    saveOrderDB(createdOrder).catch(() => {});
    setCart([]);
    setAppliedCoupon(null);
    clearCartDB().catch(() => {});
    if (isBackendConfigured()) {
      QuickMartBackendApi.clearCart().catch(() => {});
    }
    refreshInventoryReport();
  };

  const placeOrder = async (paymentMethod: string, tipAmount: number) => {
    if (!currentUserRef.current) {
      openCheckoutAuthPrompt('checkout');
      return;
    }
    const normalizedMethod: PaymentMethodType =
      paymentMethod === 'COD' || paymentMethod.toUpperCase().includes('CASH')
        ? 'COD'
        : 'UPI';
    const uid = String(currentUserRef.current.uid || currentUserRef.current.id);
    await submitCheckoutOrder({
      paymentMethod: normalizedMethod,
      deliveryInstructions: 'Leave at door',
      tipRupees: tipAmount,
      idempotencyKey: generateIdempotencyKey(uid),
    });
  };

  const requestOrderCancellation = async (
    orderId: string,
    reason?: string
  ): Promise<{ success: boolean; message: string }> => {
    const target = ordersList.find((o) => o.id === orderId);
    if (!target) {
      return { success: false, message: 'Order not found.' };
    }
    if (!isCancellableOrderStatus(String(target.orderStatus || target.status))) {
      const msg = `Order ${orderId} cannot be cancelled in "${target.orderStatus || target.status}" status.`;
      showToast(msg);
      return { success: false, message: msg };
    }

    // For dev-simulated orders, cancel locally and restore local reserved stock.
    // For backend Firestore orders, customers cannot directly mutate `orders` — record cancellation request.
    if (target.isSimulatedDevOrder) {
      const releaseItems = target.items.map((item) => ({
        productId: item.product.id,
        variantId: item.selectedVariant?.id,
        quantity: item.quantity,
      }));
      await releaseOrderStockDB(releaseItems).catch(() => { });
      setOrdersList((prev) => {
        const next: Order[] = prev.map((o) =>
          o.id === orderId
            ? {
              ...o,
              status: 'Cancelled' as OrderStage,
              orderStatus: 'Cancelled',
              stage: 'Cancelled' as OrderStage,
              cancellationRequested: true,
              updatedAt: new Date().toISOString(),
            }
            : o
        );
        savePersistedOrdersDB(
          resolveOrderHistoryKey(currentUser?.uid, currentUser?.email),
          next
        ).catch(() => { });
        return next;
      });
      if (activeOrder?.id === orderId) {
        setActiveOrder(null);
      }
      refreshInventoryReport();
      const msg = `Simulated order ${orderId} cancelled & local stock restored 🔄`;
      showToast(msg);
      return { success: true, message: msg };
    }

    setOrdersList((prev) => {
      const next = prev.map((o) => (o.id === orderId ? { ...o, cancellationRequested: true } : o));
      savePersistedOrdersDB(
        resolveOrderHistoryKey(currentUser?.uid, currentUser?.email),
        next
      ).catch(() => { });
      return next;
    });
    const msg = `Cancellation request queued for trusted backend (${reason || 'Customer request'})`;
    showToast(msg);
    return { success: true, message: msg };
  };

  const reorderFromOrder = async (
    order: Order
  ): Promise<{ addedCount: number; skippedItems: string[]; priceChanges: string[] }> => {
    const skippedItems: string[] = [];
    const priceChanges: string[] = [];
    let addedCount = 0;

    const sourceItems =
      order.itemSnapshots && order.itemSnapshots.length > 0
        ? order.itemSnapshots.map((s) => ({
          productId: s.productId,
          productName: s.productName,
          quantity: s.quantity,
          oldPrice: s.unitPrice,
        }))
        : order.items.map((i) => ({
          productId: i.product.id,
          productName: i.product.name,
          quantity: i.quantity,
          oldPrice: i.selectedVariant ? i.selectedVariant.price : i.product.price,
        }));

    for (const src of sourceItems) {
      const liveProd = productsRef.current.find((p) => p.id === src.productId);
      if (!liveProd || !liveProd.inStock || liveProd.stockCount <= 0) {
        skippedItems.push(`${src.productName} (Out of stock)`);
        continue;
      }

      if (toPaise(liveProd.price) !== toPaise(src.oldPrice)) {
        priceChanges.push(`${liveProd.name}: ₹${src.oldPrice} → ₹${liveProd.price}`);
      }

      const qtyToAdd = Math.min(src.quantity, liveProd.stockCount, 99);
      for (let q = 0; q < qtyToAdd; q++) {
        addToCart(liveProd);
      }
      addedCount += qtyToAdd;
    }

    if (addedCount > 0) {
      setActiveTab('cart');
      if (priceChanges.length > 0 || skippedItems.length > 0) {
        showToast(
          `Reordered ${addedCount} item(s). ${skippedItems.length > 0 ? `${skippedItems.length} unavailable. ` : ''
          }${priceChanges.length > 0 ? 'Prices updated to live catalog.' : ''}`
        );
      } else {
        showToast(`Added ${addedCount} item(s) to cart for reorder 🛒`);
      }
    } else {
      showToast('None of the items from this order are currently in stock.');
    }

    return { addedCount, skippedItems, priceChanges };
  };

  const cancelActiveOrder = async () => {
    if (activeOrder) {
      // Release inventory restock
      const releaseItems = activeOrder.items.map((item) => ({
        productId: item.product.id,
        variantId: item.selectedVariant?.id,
        quantity: item.quantity,
      }));
      await releaseOrderStockDB(releaseItems);

      // Restore stock in local state
      setProducts((prev) =>
        prev.map((prod) => {
          const orderMatches = activeOrder.items.filter((item) => item.product.id === prod.id);
          if (orderMatches.length === 0) return prod;
          const totalReturned = orderMatches.reduce((sum, it) => sum + it.quantity, 0);
          const restoredStock = prod.stockCount + totalReturned;

          let updatedVariants = prod.variants;
          if (prod.variants) {
            updatedVariants = prod.variants.map((v) => {
              const vMatch = orderMatches.find((it) => it.selectedVariant?.id === v.id);
              if (!vMatch) return v;
              const currentStock = v.stock ?? v.stockCount ?? 0;
              const restoredVarStock = currentStock + vMatch.quantity;
              return { ...v, stock: restoredVarStock, stockCount: restoredVarStock, inStock: true };
            });
          }

          return {
            ...prod,
            stockCount: restoredStock,
            inStock: true,
            variants: updatedVariants,
          };
        })
      );

      setActiveOrder(null);
      refreshInventoryReport();
      showToast('Order cancelled and inventory restored 🔄');
    } else {
      setActiveOrder(null);
      showToast('Order cancelled');
    }
  };

  const simulateNextStage = () => {
    if (!activeOrder) return;
    const currentStage = (activeOrder.stage || activeOrder.status) as OrderStage;
    const currentIndex = ORDER_STAGES.indexOf(currentStage);
    if (currentIndex >= 0 && currentIndex < ORDER_STAGES.length - 1) {
      const nextStage = ORDER_STAGES[currentIndex + 1];
      setActiveOrder({ ...activeOrder, stage: nextStage, status: nextStage });
      showToast(`Order status updated: ${nextStage.replace(/_/g, ' ')}`);
    } else {
      showToast('Order already delivered!');
    }
  };

  const unreadNotificationCount = notifications.filter((n) => !n.isRead).length;

  const markNotificationRead = async (notificationId: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.notificationId === notificationId ? { ...n, isRead: true } : n))
    );
    if (isBackendConfigured() && currentUser?.uid) {
      await QuickMartBackendApi.markNotificationRead(notificationId).catch(() => { });
    }
    if (currentUser?.uid) {
      await markNotificationAsReadInFirestore(currentUser.uid, notificationId).catch(() => { });
    }
  };

  const markAllNotificationsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    if (isBackendConfigured() && currentUser?.uid) {
      await QuickMartBackendApi.markAllNotificationsRead().catch(() => { });
    }
    if (currentUser?.uid) {
      await markAllNotificationsAsReadInFirestore(currentUser.uid).catch(() => { });
    }
    showToast('All notifications marked as read');
  };

  const togglePromotionalNotifications = (enabled: boolean) => {
    setNotificationPreferences((prev) => ({ ...prev, promotionalOffers: enabled }));
    if (isBackendConfigured() && currentUser?.uid) {
      QuickMartBackendApi.updateNotificationPreferences(enabled).catch(() => { });
    }
    if (currentUser?.uid) {
      updatePromotionalOptInOnDevice(currentUser.uid, enabled).catch(() => { });
    }
    showToast(enabled ? 'Promotional notifications enabled' : 'Opted out of promotional notifications');
  };

  const openOrderFromNotification = (orderId: string) => {
    if (!currentUser) {
      showToast('Please sign in to view your order 🔒');
      setInitialLoginMode('customer');
      setAuthScreen('login');
      return;
    }
    const owned = ordersList.find((o) => o.orderId === orderId || o.id === orderId);
    if (!owned) {
      showToast('Order not found in your account');
      return;
    }
    setActiveOrder(owned);
    setActiveTab('tracking');
  };

  const openNotificationTarget = (item: CustomerNotification) => {
    if (item.orderId) {
      openOrderFromNotification(item.orderId);
      return;
    }
    if (item.productId) {
      const targetProduct = products.find((p) => p.id === item.productId);
      if (targetProduct) {
        handleSetSelectedProduct(targetProduct);
      } else {
        showToast('Product is currently unavailable');
      }
      return;
    }
    if (item.targetScreen === 'alerts') {
      setActiveTab('my-alerts');
    } else if (item.targetScreen === 'kitchen') {
      setActiveTab('kitchen');
    } else if (item.targetScreen === 'lists') {
      setActiveTab('family-lists');
    }
  };

  const submitSupportTicket = async (params: {
    orderId: string;
    category: SupportTicketCategory;
    description: string;
  }): Promise<{ success: boolean; ticket?: SupportTicket; error?: string }> => {
    if (!currentUser) {
      return { success: false, error: 'Please sign in to create a support ticket.' };
    }
    try {
      const ticket = await createSupportTicketInFirestore({
        uid: String(currentUser.uid || currentUser.id),
        orderId: params.orderId,
        category: params.category,
        description: params.description,
      });
      setSupportTickets((prev) => [ticket, ...prev]);
      showToast(`Support ticket #${ticket.ticketId} created`);
      return { success: true, ticket };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Unable to create support ticket.' };
    }
  };

  const submitOrderReview = async (params: {
    orderId: string;
    orderStatus: string;
    orderRating: number;
    deliveryRating: number;
    feedback: string;
    qualityIssues: string[];
  }): Promise<{ success: boolean; review?: OrderReview; error?: string }> => {
    if (!currentUser) {
      return { success: false, error: 'Please sign in to submit a review.' };
    }
    try {
      const review = await submitOrderReviewInFirestore({
        uid: String(currentUser.uid || currentUser.id),
        orderId: params.orderId,
        orderStatus: params.orderStatus,
        orderRating: params.orderRating,
        deliveryRating: params.deliveryRating,
        feedback: params.feedback,
        qualityIssues: params.qualityIssues,
      });
      setCustomerReviews((prev) => [review, ...prev]);
      showToast('Thank you for rating your order! ⭐');
      return { success: true, review };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Unable to submit review.' };
    }
  };

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const billBreakdown = React.useMemo(
    () =>
      calculateBillBreakdown({
        cart,
        coupon: appliedCoupon,
        serviceability: selectedAddressServiceability,
        tipRupees: 0,
      }),
    [cart, appliedCoupon, selectedAddressServiceability]
  );
  const cartSubtotal = billBreakdown.itemSubtotal;
  const cartTotal = billBreakdown.totalPayable;

  return (
    <AppContext.Provider
      value={{
        currentUser,
        authScreen,
        products,
        categories,
        cart,
        cartCount,
        cartSubtotal,
        cartTotal,
        billBreakdown,
        cartSyncStatus,
        availableCoupons,
        checkoutModalVisible,
        openCheckoutModal,
        closeCheckoutModal,
        checkoutAuthPromptVisible,
        checkoutAuthPromptContext,
        openCheckoutAuthPrompt,
        closeCheckoutAuthPrompt,
        proceedToAuthFromPrompt,
        pendingCheckoutAfterAuth,
        cancelAuthFlow,
        cartMergeConflict,
        resolveCartMergeChoice,
        pendingCheckoutIdempotencyKey,
        pendingCheckoutDraft,
        clearPendingCheckoutDraft,
        handleSessionExpiredDuringCheckout,
        wishlist,
        savedForLater,
        saveCartItemForLater,
        moveSavedItemToCart,
        removeSavedForLaterItem,
        activeOrder,
        selectedAddress,
        appliedCoupon,
        searchQuery,
        selectedCategory,
        activeTab,
        activePolicySlug,
        openPolicy,
        activeCollectionId,
        setActiveCollectionId,
        supportInitialTab,
        setSupportInitialTab,
        pendingProductRequestQuery,
        setPendingProductRequestQuery,
        selectedProduct,
        toastMessage,

        // Delivery Location
        addresses,
        selectedDeliveryAddress,
        selectedAddressServiceability,
        addressModalVisible,
        addressModalInitialMode,
        editingAddressTarget,
        openAddressModal,
        closeAddressModal,
        setSelectedDeliveryAddress: handleSelectDeliveryAddress,
        saveAddressEntry,
        setDefaultDeliveryAddress,
        addDeliveryAddress,
        updateDeliveryAddress,
        deleteDeliveryAddress,
        checkPincodeServiceability,
        deliveryZones,

        // Advanced Search
        recentSearches,
        addRecentSearch,
        clearRecentSearches,

        // Inventory & Variants
        addToCartWithVariant: addToCart,
        removeFromCartWithVariant: removeFromCart,
        deleteFromCartWithVariant: deleteFromCart,
        getItemVariantQuantity,
        inventoryReport,
        refreshInventoryReport,

        isAdmin,
        isAdminMode,
        setIsAdminMode,
        initialLoginMode,
        setInitialLoginMode,
        updateProduct,
        toggleProductStock,
        addProduct,
        deleteProduct,
        addCategory,
        updateCategory,
        deleteCategory,
        addSubcategory,
        deleteSubcategory,
        ordersList,
        updateOrderStatus,

        setAuthScreen,
        customerProfile,
        authInitializing,
        login,
        register,
        sendPasswordReset,
        confirmPasswordReset,
        resendVerificationEmail,
        refreshEmailVerification,
        logout,
        updateProfile,

        addToCart,
        setCartItemQuantity,
        addMultipleToCart,
        removeFromCart,
        deleteFromCart,
        clearCart,
        toggleWishlist,
        isInWishlist,
        getItemQuantity,
        applyCoupon,
        removeCoupon,
        placeOrder,
        submitCheckoutOrder,
        recordVerifiedOnlineOrder,
        requestOrderCancellation,
        reorderFromOrder,
        cancelActiveOrder,
        simulateNextStage,
        setSelectedAddress,
        setSearchQuery,
        setSelectedCategory,
        setActiveTab,
        setSelectedProduct: handleSetSelectedProduct,
        recentlyViewed,
        showToast,

        // Firebase real-time status
        firebaseStatus,
        serverDataSource,
        appleProduct,
        refreshFirestoreData: syncData,
        catalogSyncState,
        catalogSyncError,
        refreshBackendCatalog: () => hydrateCatalogFromBackend(),

        // Phase 8: Notifications, Support Tickets & Reviews
        notifications,
        unreadNotificationCount,
        notificationPreferences,
        notificationModalVisible,
        openNotificationModal,
        closeNotificationModal,
        markNotificationRead,
        markAllNotificationsRead,
        togglePromotionalNotifications,
        openOrderFromNotification,
        openNotificationTarget,
        supportTickets,
        supportModalOrder,
        openSupportModal,
        closeSupportModal,
        submitSupportTicket,
        customerReviews,
        reviewModalOrder,
        openReviewModal,
        closeReviewModal,
        submitOrderReview,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
