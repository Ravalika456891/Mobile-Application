/**
 * Product & Category Service for QuickMart
 * Handles Cloud Firestore integration with offline & local fallback resilience.
 *
 * Firebase Project: quickmart-9d228
 * Collections: 'products', 'categories'
 */

import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  query,
  where,
  limit,
  orderBy,
  onSnapshot,
  DocumentData,
  QueryDocumentSnapshot,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import { Product, Category, CategoryId } from '../types';
import { PRODUCTS } from '../data/products';
import { ALL_28_CATEGORIES, CATEGORIES } from '../data/categories';
import { LOCAL_ASSET_FALLBACK_MAP, DEFAULT_FALLBACK_IMAGE } from '../utils/imageRegistry';
import { cacheCatalogDB, getCachedProductsDB, getCachedCategoriesDB } from './database';

export interface FirestoreProductDoc {
  id?: number | string;
  name?: string;
  category?: string;
  subcategory?: string;
  price?: number;
  originalPrice?: number;
  currency?: string;
  unit?: string;
  stock?: number;
  stockCount?: number;
  image?: string;
  featured?: boolean;
  isSamplePrice?: boolean;
  isSampleStock?: boolean;
  rating?: number;
  reviewsCount?: number;
  deliveryTimeMins?: number;
  description?: string;
  inStock?: boolean;
  isVeg?: boolean;
  tags?: string[];
  brand?: string;
  [key: string]: any;
}

export interface FirestoreCategoryDoc {
  id?: string;
  name?: string;
  image?: string;
  description?: string;
  displayOrder?: number;
  isActive?: boolean;
  icon?: string;
  color?: string;
  subcategories?: string[];
  [key: string]: any;
}

const PRODUCTS_COLLECTION = 'products';
const CATEGORIES_COLLECTION = 'categories';

/**
 * Normalizes a raw Firestore document into the application's unified Product interface.
 */
export const mapFirestoreDocToProduct = (docId: string, data: FirestoreProductDoc): Product => {
  const stock = typeof data.stock === 'number'
    ? data.stock
    : (typeof data.stockCount === 'number' ? data.stockCount : 10);
  
  const rawCategory = (data.category || 'fruits').toLowerCase();
  
  // Normalize category to standard QuickMart CategoryId
  let categoryId: CategoryId = 'fruits-vegetables';
  if (rawCategory === 'fruits' || rawCategory === 'vegetables' || rawCategory === 'fruits-vegetables') {
    categoryId = 'fruits-vegetables';
  } else if (rawCategory === 'dairy' || rawCategory.includes('dairy-bread-eggs')) {
    categoryId = 'dairy-bread-eggs';
  } else if (rawCategory.includes('grain') || rawCategory.includes('atta') || rawCategory.includes('rice')) {
    categoryId = 'atta-rice-dal-grains';
  } else if (rawCategory.includes('spice') || rawCategory.includes('masala')) {
    categoryId = 'masala-spices';
  } else if (rawCategory.includes('oil') || rawCategory.includes('cooking-essentials')) {
    categoryId = 'cooking-oils-essentials';
  } else if (rawCategory.includes('snack')) {
    categoryId = 'snacks-munchies';
  } else if (rawCategory.includes('bakery') || rawCategory.includes('biscuit')) {
    categoryId = 'biscuits-bakery';
  } else if (rawCategory.includes('beverage')) {
    categoryId = 'beverages-drinks';
  } else if (rawCategory.includes('frozen')) {
    categoryId = 'frozen-icecream';
  } else if (rawCategory.includes('personal-care')) {
    categoryId = 'personal-care';
  } else if (rawCategory.includes('home-care') || rawCategory === 'household') {
    categoryId = 'home-care';
  } else if (rawCategory.includes('baby')) {
    categoryId = 'baby-care';
  } else if (rawCategory.includes('pet')) {
    categoryId = 'pet-care';
  } else if (rawCategory.includes('kitchen')) {
    categoryId = 'kitchen-dining';
  } else if (rawCategory.includes('living')) {
    categoryId = 'home-living';
  } else if (rawCategory.includes('stationery')) {
    categoryId = 'stationery-office';
  } else {
    categoryId = rawCategory as CategoryId;
  }

  // Resolve local image path or fallback image
  let imageUri = data.image || DEFAULT_FALLBACK_IMAGE;
  if (imageUri && LOCAL_ASSET_FALLBACK_MAP[imageUri]) {
    imageUri = LOCAL_ASSET_FALLBACK_MAP[imageUri];
  }

  return {
    id: String(data.id || docId),
    name: data.name || 'Sample Product',
    category: categoryId,
    subcategory: data.subcategory || 'Everyday Essentials',
    price: Number(data.price) || 0,
    originalPrice: data.originalPrice
      ? Number(data.originalPrice)
      : (data.isSamplePrice ? Number(data.price) + 20 : undefined),
    currency: data.currency || 'INR',
    weightOrSize: data.unit || '1 kg',
    rating: typeof data.rating === 'number' ? data.rating : 4.8,
    reviewsCount: typeof data.reviewsCount === 'number' ? data.reviewsCount : 124,
    deliveryTimeMins: typeof data.deliveryTimeMins === 'number' ? data.deliveryTimeMins : 10,
    image: imageUri,
    inStock: typeof data.inStock === 'boolean' ? data.inStock : stock > 0,
    stockCount: stock,
    description: data.description || `${data.name || 'Product'} - fresh and high quality`,
    featured: Boolean(data.featured),
    isSamplePrice: Boolean(data.isSamplePrice),
    isSampleStock: Boolean(data.isSampleStock),
    isVeg: typeof data.isVeg === 'boolean' ? data.isVeg : true,
    tags: Array.isArray(data.tags) ? data.tags : undefined,
    brand: data.brand,
  };
};

/**
 * Normalizes a raw Firestore category document into Category interface.
 */
export const mapFirestoreDocToCategory = (docId: string, data: FirestoreCategoryDoc): Category => {
  return {
    id: (data.id || docId) as CategoryId,
    name: data.name || docId,
    icon: data.icon || 'basket-outline',
    color: data.color || '#10B981',
    image: data.image,
    description: data.description,
    subcategories: Array.isArray(data.subcategories) ? data.subcategories : [],
  };
};

/**
 * Fetches all products from Cloud Firestore.
 */
export const fetchProductsFromFirestore = async (): Promise<Product[]> => {
  try {
    const db = getFirebaseFirestore();
    if (!db) {
      console.warn('[ProductService] Firestore is not available on this platform/runtime.');
      return [];
    }

    const collRef = collection(db, PRODUCTS_COLLECTION);
    const snapshot = await getDocs(collRef);
    if (!snapshot || snapshot.empty) {
      console.log('[ProductService] Firestore collection "products" is currently empty.');
      return [];
    }

    return snapshot.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
      mapFirestoreDocToProduct(d.id, d.data() as FirestoreProductDoc)
    );
  } catch (error: any) {
    console.warn('[ProductService] Error fetching products from Firestore:', error?.message || error);
    return [];
  }
};

/**
 * Fetches only currently available/in-stock products from Firestore.
 */
export const fetchAvailableProductsFromFirestore = async (): Promise<Product[]> => {
  try {
    const all = await fetchProductsFromFirestore();
    return all.filter((p) => p.inStock && p.stockCount > 0);
  } catch (error: any) {
    console.warn('[ProductService] Error fetching available products:', error?.message || error);
    return [];
  }
};

/**
 * Fetches a single product by its document ID or numeric ID.
 */
export const fetchProductByIdFromFirestore = async (id: string | number): Promise<Product | null> => {
  try {
    const db = getFirebaseFirestore();
    if (!db) return null;

    const docId = String(id);
    const docRef = doc(db, PRODUCTS_COLLECTION, docId);
    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) {
      // Also query by "id" field in case document key differs from id field
      const q = query(collection(db, PRODUCTS_COLLECTION), where('id', '==', Number(id)), limit(1));
      const querySnap = await getDocs(q);
      if (!querySnap.empty) {
        const firstDoc = querySnap.docs[0];
        return mapFirestoreDocToProduct(firstDoc.id, firstDoc.data() as FirestoreProductDoc);
      }
      return null;
    }

    return mapFirestoreDocToProduct(docSnap.id, docSnap.data() as FirestoreProductDoc);
  } catch (error: any) {
    console.warn(`[ProductService] Error fetching product ${id} from Firestore:`, error?.message || error);
    return null;
  }
};

/**
 * Fetches products by category from Firestore.
 */
export const fetchProductsByCategoryFromFirestore = async (category: string): Promise<Product[]> => {
  try {
    const db = getFirebaseFirestore();
    if (!db) return [];

    const q = query(collection(db, PRODUCTS_COLLECTION), where('category', '==', category));
    const snapshot = await getDocs(q);
    if (snapshot.empty) return [];

    return snapshot.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
      mapFirestoreDocToProduct(d.id, d.data() as FirestoreProductDoc)
    );
  } catch (error: any) {
    console.warn(`[ProductService] Error fetching category "${category}":`, error?.message || error);
    return [];
  }
};

/**
 * Fetches featured products from Firestore.
 */
export const fetchFeaturedProductsFromFirestore = async (): Promise<Product[]> => {
  try {
    const db = getFirebaseFirestore();
    if (!db) return [];

    const q = query(collection(db, PRODUCTS_COLLECTION), where('featured', '==', true));
    const snapshot = await getDocs(q);
    if (snapshot.empty) return [];

    return snapshot.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
      mapFirestoreDocToProduct(d.id, d.data() as FirestoreProductDoc)
    );
  } catch (error: any) {
    console.warn('[ProductService] Error fetching featured products:', error?.message || error);
    return [];
  }
};

/**
 * Searches products by name or subcategory in Firestore.
 */
export const searchProductsByNameFromFirestore = async (queryText: string): Promise<Product[]> => {
  const q = queryText.trim().toLowerCase();
  if (!q) return [];

  try {
    const all = await fetchProductsFromFirestore();
    return all.filter((p) =>
      p.name.toLowerCase().includes(q) || p.subcategory.toLowerCase().includes(q)
    );
  } catch (error: any) {
    console.warn('[ProductService] Error searching products:', error?.message || error);
    return [];
  }
};

/**
 * Fetches all categories from the `categories` collection in Firestore.
 */
export const fetchCategoriesFromFirestore = async (): Promise<Category[]> => {
  try {
    const db = getFirebaseFirestore();
    if (!db) return ALL_28_CATEGORIES;

    const collRef = collection(db, CATEGORIES_COLLECTION);
    const q = query(collRef, orderBy('displayOrder', 'asc'));
    const snapshot = await getDocs(q);
    if (snapshot.empty) return ALL_28_CATEGORIES;

    return snapshot.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
      mapFirestoreDocToCategory(d.id, d.data() as FirestoreCategoryDoc)
    );
  } catch (error: any) {
    console.warn('[ProductService] Error fetching categories from Firestore, using local fallback:', error?.message || error);
    return ALL_28_CATEGORIES;
  }
};

export type FirebaseConnectionStatus = 'Connected' | 'Loading' | 'Offline' | 'Error';

export interface SnapshotMeta {
  fromCache: boolean;
  hasPendingWrites: boolean;
  isFromServer: boolean;
  serverDataSource: string;
}

/**
 * Deduplicates and merges Firestore products with local fallback products by ID.
 */
export const mergeUniqueProducts = (
  primaryProducts: Product[],
  fallbackProducts: Product[] = PRODUCTS
): Product[] => {
  const seen = new Set<string>();
  const merged: Product[] = [];
  for (const p of primaryProducts) {
    if (p && p.id && !seen.has(p.id)) {
      seen.add(p.id);
      merged.push(p);
    }
  }
  for (const p of fallbackProducts) {
    if (p && p.id && !seen.has(p.id)) {
      seen.add(p.id);
      merged.push(p);
    }
  }
  return merged;
};

/**
 * Directly verifies and fetches a single product from the Cloud Firestore server (bypasses cache).
 */
export const fetchProductFromServerVerified = async (
  id: string | number
): Promise<{ product: Product | null; isFromServer: boolean }> => {
  try {
    const db = getFirebaseFirestore();
    if (!db) return { product: null, isFromServer: false };

    const docId = String(id);
    const docRef = doc(db, PRODUCTS_COLLECTION, docId);
    try {
      const serverSnap = await getDocFromServer(docRef);
      if (serverSnap && serverSnap.exists()) {
        const product = mapFirestoreDocToProduct(
          serverSnap.id,
          serverSnap.data() as FirestoreProductDoc
        );
        console.log(
          `[FirestoreVerify] Server-verified doc products/${docId}: name="${product.name}", price=${product.price}, stock=${product.stockCount}, unit="${product.weightOrSize}", fromCache=${serverSnap.metadata?.fromCache ?? false}`
        );
        return { product, isFromServer: true };
      }
    } catch (serverErr: any) {
      console.warn(
        `[ProductService] Direct server fetch for products/${docId} unavailable, checking cache:`,
        serverErr?.message || serverErr
      );
    }

    const cachedSnap = await getDoc(docRef);
    if (cachedSnap && cachedSnap.exists()) {
      const fromCache = cachedSnap.metadata ? cachedSnap.metadata.fromCache : true;
      return {
        product: mapFirestoreDocToProduct(cachedSnap.id, cachedSnap.data() as FirestoreProductDoc),
        isFromServer: !fromCache,
      };
    }
    return { product: null, isFromServer: false };
  } catch (error: any) {
    console.warn(`[ProductService] Error verifying product ${id}:`, error?.message || error);
    return { product: null, isFromServer: false };
  }
};

/**
 * Real-time subscription to products collection with metadata changes enabled
 * so live server vs offline cache state transitions are accurately tracked.
 */
export const subscribeToProducts = (
  onUpdate: (products: Product[], meta: SnapshotMeta) => void,
  onError?: (err: Error) => void
): (() => void) => {
  try {
    const db = getFirebaseFirestore();
    if (!db) {
      getCachedProductsDB().then((cached) => {
        onUpdate(cached, {
          fromCache: true,
          hasPendingWrites: false,
          isFromServer: false,
          serverDataSource: 'SQLite / Local JSON Fallback (Native SDK unavailable)',
        });
      });
      return () => {};
    }

    const collRef = collection(db, PRODUCTS_COLLECTION);
    const unsubscribe = onSnapshot(
      collRef,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot || snapshot.empty) {
          getCachedProductsDB().then((cached) => {
            onUpdate(cached, {
              fromCache: true,
              hasPendingWrites: false,
              isFromServer: false,
              serverDataSource: 'SQLite / Local JSON Fallback (Collection Empty)',
            });
          });
          return;
        }
        const fromCache = snapshot.metadata ? snapshot.metadata.fromCache : false;
        const hasPendingWrites = snapshot.metadata ? snapshot.metadata.hasPendingWrites : false;
        const isFromServer = !fromCache;

        const firestoreProducts = snapshot.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
          mapFirestoreDocToProduct(d.id, d.data() as FirestoreProductDoc)
        );
        const merged = mergeUniqueProducts(firestoreProducts, PRODUCTS);

        if (isFromServer) {
          cacheCatalogDB(merged).catch(() => {});
          console.log(
            `[FirestoreVerify] Live server products snapshot: ${firestoreProducts.length} Firestore docs (${merged.length} total unique), fromCache=${fromCache}`
          );
        }

        onUpdate(merged, {
          fromCache,
          hasPendingWrites,
          isFromServer,
          serverDataSource: isFromServer
            ? 'Cloud Firestore Live Server (quickmart-9d228)'
            : 'Offline / Cached Data (Firestore Cache + SQLite)',
        });
      },
      (error) => {
        console.warn('[ProductService] Real-time products listener error:', error);
        if (onError) onError(error);
      }
    );

    return unsubscribe;
  } catch (e: any) {
    console.warn('[ProductService] Failed to attach products listener:', e);
    if (onError) onError(e);
    getCachedProductsDB().then((cached) => {
      onUpdate(cached, {
        fromCache: true,
        hasPendingWrites: false,
        isFromServer: false,
        serverDataSource: 'SQLite / Local JSON Fallback (Exception)',
      });
    });
    return () => {};
  }
};

/**
 * Real-time subscription to a single product document (e.g. Document 101 Apple).
 */
export const subscribeToProduct = (
  productId: string | number,
  onUpdate: (product: Product | null, meta: SnapshotMeta) => void,
  onError?: (err: Error) => void
): (() => void) => {
  try {
    const db = getFirebaseFirestore();
    if (!db) return () => {};

    const docId = String(productId);
    const docRef = doc(db, PRODUCTS_COLLECTION, docId);

    const unsubscribe = onSnapshot(
      docRef,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot || !snapshot.exists()) {
          onUpdate(null, {
            fromCache: false,
            hasPendingWrites: false,
            isFromServer: false,
            serverDataSource: 'Document Not Found',
          });
          return;
        }

        const fromCache = snapshot.metadata ? snapshot.metadata.fromCache : false;
        const hasPendingWrites = snapshot.metadata ? snapshot.metadata.hasPendingWrites : false;
        const isFromServer = !fromCache;

        const prod = mapFirestoreDocToProduct(snapshot.id, snapshot.data() as FirestoreProductDoc);
        if (isFromServer) {
          console.log(
            `[FirestoreVerify] Live snapshot products/${docId}: name="${prod.name}", price=₹${prod.price}, stock=${prod.stockCount}, unit="${prod.weightOrSize}", fromCache=${fromCache}`
          );
        }
        onUpdate(prod, {
          fromCache,
          hasPendingWrites,
          isFromServer,
          serverDataSource: isFromServer
            ? 'Cloud Firestore Live Server (quickmart-9d228)'
            : 'Offline / Cached Data',
        });
      },
      (error) => {
        console.warn(`[ProductService] Error listening to product ${productId}:`, error);
        if (onError) onError(error);
      }
    );

    return unsubscribe;
  } catch (e: any) {
    console.warn(`[ProductService] Failed to attach single product listener for ${productId}:`, e);
    if (onError) onError(e);
    return () => {};
  }
};

/**
 * Real-time subscription to categories collection ordered by displayOrder.
 */
export const subscribeToCategories = (
  onUpdate: (categories: Category[], meta?: SnapshotMeta) => void,
  onError?: (err: Error) => void
): (() => void) => {
  try {
    const db = getFirebaseFirestore();
    if (!db) {
      getCachedCategoriesDB().then((cats) => onUpdate(cats));
      return () => {};
    }

    const collRef = collection(db, CATEGORIES_COLLECTION);
    const q = query(collRef, orderBy('displayOrder', 'asc'));
    const unsubscribe = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot || snapshot.empty) {
          onUpdate(CATEGORIES);
          return;
        }
        const fromCache = snapshot.metadata ? snapshot.metadata.fromCache : false;
        const liveById = new Map<string, Category>();
        snapshot.docs.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
          const data = d.data() as FirestoreCategoryDoc;
          if (data.isActive === false) return;
          const mapped = mapFirestoreDocToCategory(d.id, data);
          if (!liveById.has(mapped.id)) {
            liveById.set(mapped.id, mapped);
          }
        });
        // Merge live Firestore categories onto authoritative CATEGORIES so 'all' and unseeded categories are preserved
        const merged: Category[] = CATEGORIES.map((baseCat) => {
          const liveCat = liveById.get(baseCat.id);
          if (!liveCat) return baseCat;
          liveById.delete(baseCat.id);
          return {
            ...baseCat,
            ...liveCat,
            subcategories:
              liveCat.subcategories && liveCat.subcategories.length > 0
                ? liveCat.subcategories
                : baseCat.subcategories,
          };
        });
        liveById.forEach((extraCat) => merged.push(extraCat));
        if (!fromCache && merged.length > 0) {
          cacheCatalogDB(undefined, merged).catch(() => {});
          console.log(
            `[FirestoreVerify] Live categories snapshot: ${merged.length} active categories, fromCache=${fromCache}`
          );
        }
        onUpdate(merged.length > 0 ? merged : CATEGORIES, {
          fromCache,
          hasPendingWrites: snapshot.metadata ? snapshot.metadata.hasPendingWrites : false,
          isFromServer: !fromCache,
          serverDataSource: !fromCache
            ? 'Cloud Firestore Live Server (quickmart-9d228)'
            : 'Offline / Cached Categories',
        });
      },
      (error) => {
        console.warn('[ProductService] Real-time categories listener error:', error);
        if (onError) onError(error);
        getCachedCategoriesDB().then((cats) => onUpdate(cats));
      }
    );

    return unsubscribe;
  } catch (e: any) {
    console.warn('[ProductService] Failed to attach categories listener:', e);
    onUpdate(ALL_28_CATEGORIES);
    return () => {};
  }
};

/**
 * Unified getter: fetches products from Firestore server (falling back to cache/SQLite/local JSON)
 * and merges with local catalog without duplicates.
 */
export const getAllProductsWithFirestore = async (
  fallbackToLocal = true
): Promise<{ products: Product[]; isFromServer: boolean }> => {
  try {
    const db = getFirebaseFirestore();
    if (db) {
      const collRef = collection(db, PRODUCTS_COLLECTION);
      try {
        const serverSnap = await getDocsFromServer(collRef);
        if (serverSnap && !serverSnap.empty) {
          const serverProducts = serverSnap.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
            mapFirestoreDocToProduct(d.id, d.data() as FirestoreProductDoc)
          );
          const merged = fallbackToLocal
            ? mergeUniqueProducts(serverProducts, PRODUCTS)
            : serverProducts;
          await cacheCatalogDB(merged);
          return { products: merged, isFromServer: true };
        }
      } catch {
        // Offline or unreachable — try Firestore persistence cache, then SQLite/local JSON
        const cachedSnap = await getDocs(collRef);
        if (cachedSnap && !cachedSnap.empty) {
          const fromCache = cachedSnap.metadata ? cachedSnap.metadata.fromCache : true;
          const cachedProducts = cachedSnap.docs.map((d: QueryDocumentSnapshot<DocumentData>) =>
            mapFirestoreDocToProduct(d.id, d.data() as FirestoreProductDoc)
          );
          const merged = fallbackToLocal
            ? mergeUniqueProducts(cachedProducts, PRODUCTS)
            : cachedProducts;
          return { products: merged, isFromServer: !fromCache };
        }
      }
    }
  } catch (err) {
    console.warn('[ProductService] getAllProductsWithFirestore fallback notice:', err);
  }

  const localCached = await getCachedProductsDB();
  return { products: localCached, isFromServer: false };
};

export default {
  mapFirestoreDocToProduct,
  mapFirestoreDocToCategory,
  fetchProductsFromFirestore,
  fetchAvailableProductsFromFirestore,
  fetchProductByIdFromFirestore,
  fetchProductsByCategoryFromFirestore,
  fetchFeaturedProductsFromFirestore,
  searchProductsByNameFromFirestore,
  fetchCategoriesFromFirestore,
  subscribeToProducts,
  subscribeToProduct,
  subscribeToCategories,
  getAllProductsWithFirestore,
};
