/**
 * QuickMart Firebase Cart Synchronization Service (Phase 6 — Task 3)
 *
 * Firestore Path: users/{uid}/cart/{productId}
 * Stored Fields:
 *   - productId: string
 *   - quantity: number (integer 1..99)
 *   - addedAt: Timestamp
 *   - updatedAt: Timestamp
 *
 * Product details (name, unit, price, image, stock) are ALWAYS hydrated
 * dynamically from the live product catalog — never trusted from cart docs.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import { CartItem, FirestoreCartItemDoc, Product } from '../types';
import { BILLING_CONFIG } from './billingService';

const toIsoTimestamp = (val: any): string => {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
};

/**
 * Real-time listener for authenticated customer's Firestore cart:
 * `users/{uid}/cart/{productId}`
 */
export const subscribeToUserCart = (
  uid: string,
  onUpdate: (docs: FirestoreCartItemDoc[], meta: { fromCache: boolean }) => void,
  onError?: (err: any) => void
): (() => void) => {
  const db = getFirebaseFirestore();
  if (!db || !uid) {
    onUpdate([], { fromCache: true });
    return () => {};
  }

  const cartCol = collection(db, 'users', uid, 'cart');
  return onSnapshot(
    cartCol,
    { includeMetadataChanges: true },
    (snapshot) => {
      const items: FirestoreCartItemDoc[] = [];
      snapshot.forEach((docSnap: any) => {
        const data = docSnap.data() || {};
        const qty = Math.floor(Number(data.quantity) || 0);
        if (qty > 0) {
          items.push({
            productId: String(data.productId || docSnap.id),
            quantity: Math.min(qty, BILLING_CONFIG.maxQuantityPerItem),
            addedAt: toIsoTimestamp(data.addedAt),
            updatedAt: toIsoTimestamp(data.updatedAt),
          });
        }
      });
      onUpdate(items, { fromCache: Boolean(snapshot.metadata?.fromCache) });
    },
    (error) => {
      console.warn('[CartSync] Snapshot listener error:', error);
      if (onError) onError(error);
    }
  );
};

/**
 * Upsert a single product quantity in `users/{uid}/cart/{productId}`.
 * Preserves `addedAt` if the item already exists; deletes the doc if quantity <= 0.
 */
export const syncCartItemToFirestore = async (
  uid: string,
  productId: string,
  quantity: number
): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid || !productId) return;

  const cleanQty = Math.floor(Number(quantity) || 0);
  const docRef = doc(db, 'users', uid, 'cart', productId);

  if (cleanQty <= 0) {
    await deleteDoc(docRef);
    return;
  }

  const cappedQty = Math.min(cleanQty, BILLING_CONFIG.maxQuantityPerItem);
  const existing = await getDoc(docRef).catch(() => null);
  const hasExisting = Boolean(existing && existing.exists());

  if (hasExisting) {
    await setDoc(
      docRef,
      {
        productId,
        quantity: cappedQty,
        addedAt: existing?.data()?.addedAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );
  } else {
    await setDoc(docRef, {
      productId,
      quantity: cappedQty,
      addedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
};

/**
 * Remove a single product from `users/{uid}/cart/{productId}`.
 */
export const removeCartItemFromFirestore = async (
  uid: string,
  productId: string
): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid || !productId) return;
  await deleteDoc(doc(db, 'users', uid, 'cart', productId));
};

/**
 * Atomically clear all items in `users/{uid}/cart`.
 */
export const clearUserCartInFirestore = async (uid: string): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid) return;

  const cartCol = collection(db, 'users', uid, 'cart');
  const snap = await getDocs(cartCol);
  if (snap.empty) return;

  const batch = writeBatch(db);
  snap.forEach((d: any) => batch.delete(d.ref));
  await batch.commit();
};

/**
 * Merge guest cart items into `users/{uid}/cart/{productId}` upon login
 * without creating duplicates and capping quantities to available catalog stock.
 */
export const mergeGuestCartIntoFirestore = async (
  uid: string,
  guestItems: { productId: string; quantity: number }[],
  catalogProducts: Product[]
): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid || !guestItems || guestItems.length === 0) return;

  const cartCol = collection(db, 'users', uid, 'cart');
  const existingSnap = await getDocs(cartCol);
  const existingMap = new Map<string, { quantity: number; addedAt: any }>();

  existingSnap.forEach((d: any) => {
    const data = d.data() || {};
    existingMap.set(String(data.productId || d.id), {
      quantity: Math.floor(Number(data.quantity) || 0),
      addedAt: data.addedAt,
    });
  });

  // Deduplicate guest items by productId first
  const guestAgg = new Map<string, number>();
  for (const g of guestItems) {
    const pid = String(g.productId || '').trim();
    const qty = Math.floor(Number(g.quantity) || 0);
    if (!pid || qty <= 0) continue;
    guestAgg.set(pid, (guestAgg.get(pid) || 0) + qty);
  }

  const batch = writeBatch(db);
  let hasWrites = false;

  guestAgg.forEach((guestQty, productId) => {
    const catalogProd = catalogProducts.find((p) => p.id === productId);
    const maxStock = catalogProd
      ? catalogProd.inStock
        ? Math.max(0, catalogProd.stockCount)
        : 0
      : BILLING_CONFIG.maxQuantityPerItem;

    if (maxStock <= 0) return; // Do not merge out-of-stock items

    const existing = existingMap.get(productId);
    const mergedQty = Math.min(
      (existing?.quantity || 0) + guestQty,
      maxStock,
      BILLING_CONFIG.maxQuantityPerItem
    );

    if (mergedQty > 0) {
      const ref = doc(db, 'users', uid, 'cart', productId);
      batch.set(ref, {
        productId,
        quantity: mergedQty,
        addedAt: existing?.addedAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }
  });

  if (hasWrites) {
    await batch.commit();
  }
};

/**
 * Hydrate Firestore cart documents against the live product catalog.
 * Preserves existing selected variants and non-catalog items (e.g. Pharmacy/Print)
 * so Firestore echoes never discard local variant selections.
 */
export const hydrateCartDocsWithCatalog = (
  cartDocs: FirestoreCartItemDoc[],
  catalogProducts: Product[],
  existingLocalCart: CartItem[] = []
): CartItem[] => {
  const localByProduct = new Map<string, CartItem[]>();
  for (const item of existingLocalCart) {
    const list = localByProduct.get(item.product.id) || [];
    list.push(item);
    localByProduct.set(item.product.id, list);
  }

  const deduped = new Map<string, CartItem>();

  for (const cDoc of cartDocs) {
    const existingEntries = localByProduct.get(cDoc.productId) || [];
    const product =
      catalogProducts.find((p) => p.id === cDoc.productId) ||
      existingEntries[0]?.product;
    if (!product) continue;

    // If local state holds multiple variants of this product, keep those exact variants
    // so Firestore per-product snapshots do not collapse multi-variant entries.
    if (existingEntries.length > 1) {
      const localSum = existingEntries.reduce((s, e) => s + e.quantity, 0);
      if (localSum === Math.floor(cDoc.quantity)) {
        for (const entry of existingEntries) {
          const k = `${product.id}::${entry.selectedVariant?.id || 'default'}`;
          deduped.set(k, { ...entry, product });
        }
        continue;
      }
    }

    const fallbackLocalVariant =
      existingEntries.length === 1 ? existingEntries[0]?.selectedVariant : undefined;
    const matchedVariant = cDoc.variantId
      ? (product.variants || []).find((v) => v.id === cDoc.variantId) || fallbackLocalVariant
      : fallbackLocalVariant;

    const maxStock = matchedVariant
      ? matchedVariant.stock ?? matchedVariant.stockCount ?? product.stockCount ?? 0
      : product.stockCount ?? 0;
    const qty = Math.max(1, Math.min(Math.floor(cDoc.quantity), BILLING_CONFIG.maxQuantityPerItem));
    const key = `${product.id}::${matchedVariant?.id || 'default'}`;
    const existing = deduped.get(key);
    if (existing) {
      existing.quantity = Math.min(
        existing.quantity + qty,
        Math.max(1, maxStock || qty),
        BILLING_CONFIG.maxQuantityPerItem
      );
    } else {
      deduped.set(key, {
        product,
        selectedVariant: matchedVariant,
        quantity: qty,
      });
    }
  }

  return Array.from(deduped.values());
};
