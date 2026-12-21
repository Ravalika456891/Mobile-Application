/**
 * QuickMart — Delivery Address, Firestore Sync & PIN Serviceability Service (Phase 5)
 *
 * - Stores customer addresses under `users/{uid}/addresses/{addressId}` in Cloud Firestore.
 * - Uses Firebase Authentication UID (`userId`), `serverTimestamp()`, and `writeBatch()`
 *   atomic operations to guarantee at most ONE `isDefault: true` address per customer.
 * - Parses configurable PIN code serviceability JSON (`serviceabilityConfig.json`),
 *   explicitly identifying sample service areas and displaying estimated delivery ONLY when configured.
 */

import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  writeBatch,
  deleteDoc,
  serverTimestamp,
  QueryDocumentSnapshot,
  DocumentData,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import {
  AddressTypeLabel,
  CustomerAddress,
  DeliveryAddress,
  ServiceabilityEvaluation,
} from '../types';
import { normalizeIndianPhone, extractTenDigitPhone } from './authService';
import serviceabilityConfig from '../data/serviceabilityConfig.json';

export const USERS_COLLECTION = 'users';
export const ADDRESSES_SUBCOLLECTION = 'addresses';

export const INDIAN_PIN_REGEX = /^[1-9][0-9]{5}$/;
export const INDIAN_MOBILE_REGEX = /^[6-9][0-9]{9}$/;

export interface AddressFormInput {
  customerName: string;
  phoneNumber: string;
  houseNumber: string;
  buildingName: string;
  street: string;
  locality: string;
  landmark: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude?: number | null;
  longitude?: number | null;
  addressType: AddressTypeLabel;
  isDefault: boolean;
}

export const isValidIndianPinCode = (pin: string): boolean => {
  return INDIAN_PIN_REGEX.test(pin.trim());
};

export const isValidIndianMobile = (phone: string): boolean => {
  const ten = extractTenDigitPhone(phone);
  return INDIAN_MOBILE_REGEX.test(ten);
};

/**
 * Validates all required fields, Indian 10-digit mobile number, and 6-digit Indian PIN code.
 */
export const validateAddressInput = (
  input: AddressFormInput
): { valid: boolean; error?: string } => {
  if (!input.customerName || input.customerName.trim().length < 2) {
    return { valid: false, error: 'Please enter the customer name (at least 2 characters).' };
  }
  if (!isValidIndianMobile(input.phoneNumber)) {
    return { valid: false, error: 'Please enter a valid 10-digit Indian mobile number.' };
  }
  if (!input.houseNumber || input.houseNumber.trim().length < 1) {
    return { valid: false, error: 'Please enter House / Flat / Door number.' };
  }
  if (!input.street || input.street.trim().length < 2) {
    return { valid: false, error: 'Please enter Street name.' };
  }
  if (!input.locality || input.locality.trim().length < 2) {
    return { valid: false, error: 'Please enter Area or Locality.' };
  }
  if (!input.city || input.city.trim().length < 2) {
    return { valid: false, error: 'Please enter City.' };
  }
  if (!input.state || input.state.trim().length < 2) {
    return { valid: false, error: 'Please enter State.' };
  }
  const cleanPin = (input.postalCode || '').trim();
  if (!isValidIndianPinCode(cleanPin)) {
    return {
      valid: false,
      error: 'Please enter a valid 6-digit Indian PIN code (cannot start with 0).',
    };
  }
  if (!input.country || input.country.trim().length < 2) {
    return { valid: false, error: 'Please enter Country.' };
  }
  if (!['Home', 'Work', 'Hostel', 'Family', 'Gift', 'Other'].includes(input.addressType)) {
    return { valid: false, error: 'Please select a valid address type.' };
  }
  return { valid: true };
};

export const findDuplicateAddress = (
  input: Pick<AddressFormInput, 'houseNumber' | 'street' | 'postalCode'>,
  existingAddresses: DeliveryAddress[],
  editingId?: string
): DeliveryAddress | null => {
  const norm = (v?: string | null) => String(v || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const h = norm(input.houseNumber);
  const s = norm(input.street);
  const p = norm(input.postalCode);
  if (!h || !p) return null;

  return (
    existingAddresses.find((addr) => {
      if (editingId && addr.id === editingId) return false;
      const ah = norm(addr.houseNumber || addr.flat);
      const as = norm(addr.street);
      const ap = norm(addr.postalCode || addr.pincode);
      return ah === h && ap === p && (as === s || as.startsWith(s) || s.startsWith(as));
    }) || null
  );
};

/**
 * Configurable PIN code serviceability evaluator using parsed JSON configuration.
 * - Clearly identifies sample service areas.
 * - Displays estimated delivery ONLY when configured in `serviceabilityConfig.json`.
 */
export const evaluatePinServiceability = (rawPin?: string | null): ServiceabilityEvaluation => {
  const cleanPin = String(rawPin || '').trim();

  if (!isValidIndianPinCode(cleanPin)) {
    return {
      postalCode: cleanPin,
      isValidFormat: false,
      isServiceable: false,
      isSampleArea: false,
      areaName: '',
      city: '',
      state: '',
      estimatedDelivery: null,
      deliveryFee: 25,
      freeDeliveryThreshold: 299,
      statusMessage: cleanPin
        ? `Invalid Indian PIN code "${cleanPin}". Must be 6 digits (1–9 followed by 5 digits).`
        : 'Select or enter a 6-digit Indian PIN code to check delivery availability.',
    };
  }

  const matchedZone = (serviceabilityConfig.serviceableZones || []).find(
    (z) => z.postalCode === cleanPin && z.isSupported
  );

  if (!matchedZone) {
    return {
      postalCode: cleanPin,
      isValidFormat: true,
      isServiceable: false,
      isSampleArea: Boolean(serviceabilityConfig.isSampleConfiguration),
      areaName: '',
      city: '',
      state: '',
      estimatedDelivery: null,
      deliveryFee: 0,
      freeDeliveryThreshold: 299,
      statusMessage: `Delivery is not currently available at PIN ${cleanPin} (Unconfigured / Unsupported Zone).`,
    };
  }

  const sampleTag = matchedZone.isSampleArea ? ' [Sample Service Area]' : '';
  const etaSegment = matchedZone.estimatedDelivery
    ? ` • Est. ${matchedZone.estimatedDelivery}`
    : '';

  return {
    postalCode: cleanPin,
    isValidFormat: true,
    isServiceable: true,
    isSampleArea: Boolean(matchedZone.isSampleArea),
    areaName: matchedZone.areaName,
    city: matchedZone.city,
    state: matchedZone.state,
    estimatedDelivery: matchedZone.estimatedDelivery || null,
    deliveryFee: matchedZone.deliveryFee ?? 25,
    freeDeliveryThreshold: matchedZone.freeDeliveryThreshold ?? 299,
    statusMessage: `Delivery available in ${matchedZone.areaName}, ${matchedZone.city}${etaSegment}${sampleTag}`,
  };
};

export const getSampleServiceablePinSummary = (): string => {
  return (serviceabilityConfig.serviceableZones || [])
    .filter((z) => z.isSupported)
    .map((z) => `${z.postalCode} (${z.city})`)
    .slice(0, 6)
    .join(', ');
};

const formatTimestamp = (val: any): string => {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  if (typeof val?.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString();
  }
  return new Date().toISOString();
};

export const normalizeAddressType = (raw?: string | null): AddressTypeLabel => {
  const lower = String(raw || 'Home').toLowerCase();
  if (lower === 'work' || lower === 'office') return 'Work';
  if (lower === 'hostel') return 'Hostel';
  if (lower === 'family') return 'Family';
  if (lower === 'gift') return 'Gift';
  if (lower === 'other') return 'Other';
  return 'Home';
};

export const formatFullAddressLine = (addr: {
  houseNumber?: string;
  buildingName?: string;
  flat?: string;
  street?: string;
  locality?: string;
  landmark?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  pincode?: string;
  country?: string;
}): string => {
  const houseAndBuilding = [addr.houseNumber || addr.flat, addr.buildingName]
    .filter((s) => s && s.trim().length > 0)
    .join(', ');
  const parts = [
    houseAndBuilding,
    addr.street,
    addr.locality,
    addr.landmark ? `Near ${addr.landmark}` : '',
    addr.city,
    addr.state,
  ].filter((s) => s && String(s).trim().length > 0);
  const pin = addr.postalCode || addr.pincode || '';
  const base = parts.join(', ');
  return pin ? `${base} - ${pin}` : base;
};

/**
 * Converts a Firestore `CustomerAddress` into the unified `DeliveryAddress` UI object.
 */
export const toDeliveryAddress = (c: CustomerAddress): DeliveryAddress => {
  const fullLine = formatFullAddressLine(c);
  const flatCombined = [c.houseNumber, c.buildingName].filter(Boolean).join(', ');
  const streetCombined = [c.street, c.locality].filter(Boolean).join(', ');
  return {
    id: c.addressId,
    addressId: c.addressId,
    userId: c.userId,
    type: c.addressType.toLowerCase(),
    addressType: c.addressType,
    title: c.addressType,
    name: c.customerName,
    customerName: c.customerName,
    phoneNumber: c.phoneNumber,
    phone: c.phoneNumber,
    houseNumber: c.houseNumber,
    buildingName: c.buildingName,
    flat: flatCombined || c.houseNumber,
    street: streetCombined || c.street,
    locality: c.locality,
    landmark: c.landmark,
    city: c.city,
    state: c.state,
    postalCode: c.postalCode,
    pincode: c.postalCode,
    country: c.country || 'India',
    latitude: c.latitude,
    longitude: c.longitude,
    address: fullLine,
    isDefault: c.isDefault,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
};

/**
 * Creates an immutable `CustomerAddress` snapshot from any `DeliveryAddress` (for Order snapshotting & editing).
 */
export const toCustomerAddressSnapshot = (
  addr: DeliveryAddress,
  fallbackUserId = 'guest'
): CustomerAddress => {
  const now = new Date().toISOString();
  const addressId = String(addr.addressId || addr.id || `addr_${Date.now()}`);
  const addressType = normalizeAddressType(addr.addressType || addr.type || addr.title);
  const postalCode = String(addr.postalCode || addr.pincode || '').trim();
  const phone = normalizeIndianPhone(addr.phoneNumber || addr.phone || '');

  return {
    addressId,
    userId: String(addr.userId || fallbackUserId),
    customerName: String(addr.customerName || addr.name || 'Customer').trim(),
    phoneNumber: phone,
    houseNumber: String(addr.houseNumber || addr.flat || '').trim(),
    buildingName: String(addr.buildingName || '').trim(),
    street: String(addr.street || '').trim(),
    locality: String(addr.locality || '').trim(),
    landmark: String(addr.landmark || '').trim(),
    city: String(addr.city || '').trim(),
    state: String(addr.state || '').trim(),
    postalCode,
    country: String(addr.country || 'India').trim(),
    latitude: typeof addr.latitude === 'number' ? addr.latitude : null,
    longitude: typeof addr.longitude === 'number' ? addr.longitude : null,
    addressType,
    isDefault: Boolean(addr.isDefault),
    createdAt: addr.createdAt || now,
    updatedAt: now,
  };
};

const mapFirestoreDocToCustomerAddress = (
  docId: string,
  uid: string,
  data: any
): CustomerAddress => {
  return {
    addressId: String(data?.addressId || docId),
    userId: String(data?.userId || uid),
    customerName: String(data?.customerName || ''),
    phoneNumber: String(data?.phoneNumber || ''),
    houseNumber: String(data?.houseNumber || ''),
    buildingName: String(data?.buildingName || ''),
    street: String(data?.street || ''),
    locality: String(data?.locality || ''),
    landmark: String(data?.landmark || ''),
    city: String(data?.city || ''),
    state: String(data?.state || ''),
    postalCode: String(data?.postalCode || ''),
    country: String(data?.country || 'India'),
    latitude: typeof data?.latitude === 'number' ? data.latitude : null,
    longitude: typeof data?.longitude === 'number' ? data.longitude : null,
    addressType: normalizeAddressType(data?.addressType),
    isDefault: Boolean(data?.isDefault),
    createdAt: formatTimestamp(data?.createdAt),
    updatedAt: formatTimestamp(data?.updatedAt),
  };
};

/**
 * Real-time listener on `users/{uid}/addresses` ordered with default address first.
 */
export const subscribeToCustomerAddresses = (
  uid: string,
  onUpdate: (addresses: DeliveryAddress[]) => void,
  onError?: (err: Error) => void
): (() => void) => {
  try {
    const db = getFirebaseFirestore();
    if (!db || !uid) return () => {};

    const collRef = collection(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION);
    return onSnapshot(
      collRef,
      (snapshot) => {
        if (!snapshot || snapshot.empty) {
          onUpdate([]);
          return;
        }
        const items = snapshot.docs
          .map((d: QueryDocumentSnapshot<DocumentData>) =>
            toDeliveryAddress(mapFirestoreDocToCustomerAddress(d.id, uid, d.data()))
          )
          .sort((a, b) => (a.isDefault === b.isDefault ? 0 : a.isDefault ? -1 : 1));
        onUpdate(items);
      },
      (err) => {
        console.warn('[AddressService] Customer addresses listener error:', err);
        if (onError) onError(err);
      }
    );
  } catch (e: any) {
    console.warn('[AddressService] Failed to attach address listener:', e);
    return () => {};
  }
};

/**
 * Adds a new address to `users/{uid}/addresses/{addressId}` using an atomic `writeBatch`
 * so if `isDefault` is true (or if it is the customer's first address), all other addresses
 * have `isDefault` cleared atomically.
 */
export const addCustomerAddressToFirestore = async (
  uid: string,
  input: AddressFormInput
): Promise<DeliveryAddress> => {
  const validation = validateAddressInput(input);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const db = getFirebaseFirestore();
  if (!db || !uid) {
    throw new Error('Firebase Firestore is unavailable.');
  }

  const collRef = collection(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION);
  const existingSnap = await getDocs(collRef);
  const shouldBeDefault = Boolean(input.isDefault || existingSnap.empty);

  const newDocRef = doc(collRef);
  const addressId = newDocRef.id;
  const formattedPhone = normalizeIndianPhone(input.phoneNumber);

  const batch = writeBatch(db);
  if (shouldBeDefault && !existingSnap.empty) {
    existingSnap.docs.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
      if (d.data()?.isDefault) {
        batch.update(d.ref, { isDefault: false, updatedAt: serverTimestamp() });
      }
    });
  }

  batch.set(newDocRef, {
    addressId,
    userId: uid,
    customerName: input.customerName.trim(),
    phoneNumber: formattedPhone,
    houseNumber: input.houseNumber.trim(),
    buildingName: (input.buildingName || '').trim(),
    street: input.street.trim(),
    locality: input.locality.trim(),
    landmark: (input.landmark || '').trim(),
    city: input.city.trim(),
    state: input.state.trim(),
    postalCode: input.postalCode.trim(),
    country: (input.country || 'India').trim(),
    latitude: typeof input.latitude === 'number' ? input.latitude : null,
    longitude: typeof input.longitude === 'number' ? input.longitude : null,
    addressType: input.addressType,
    isDefault: shouldBeDefault,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
  console.log(`[AddressVerify] Saved address users/${uid}/addresses/${addressId} (default=${shouldBeDefault})`);

  const nowIso = new Date().toISOString();
  return toDeliveryAddress({
    addressId,
    userId: uid,
    customerName: input.customerName.trim(),
    phoneNumber: formattedPhone,
    houseNumber: input.houseNumber.trim(),
    buildingName: (input.buildingName || '').trim(),
    street: input.street.trim(),
    locality: input.locality.trim(),
    landmark: (input.landmark || '').trim(),
    city: input.city.trim(),
    state: input.state.trim(),
    postalCode: input.postalCode.trim(),
    country: (input.country || 'India').trim(),
    latitude: typeof input.latitude === 'number' ? input.latitude : null,
    longitude: typeof input.longitude === 'number' ? input.longitude : null,
    addressType: input.addressType,
    isDefault: shouldBeDefault,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
};

/**
 * Updates an existing address in `users/{uid}/addresses/{addressId}` atomically.
 */
export const updateCustomerAddressInFirestore = async (
  uid: string,
  addressId: string,
  input: AddressFormInput
): Promise<void> => {
  const validation = validateAddressInput(input);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const db = getFirebaseFirestore();
  if (!db || !uid || !addressId) {
    throw new Error('Invalid user or address reference.');
  }

  const collRef = collection(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION);
  const targetRef = doc(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION, addressId);
  const formattedPhone = normalizeIndianPhone(input.phoneNumber);

  const batch = writeBatch(db);
  if (input.isDefault) {
    const existingSnap = await getDocs(collRef);
    existingSnap.docs.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
      if (d.id !== addressId && d.data()?.isDefault) {
        batch.update(d.ref, { isDefault: false, updatedAt: serverTimestamp() });
      }
    });
  }

  batch.update(targetRef, {
    customerName: input.customerName.trim(),
    phoneNumber: formattedPhone,
    houseNumber: input.houseNumber.trim(),
    buildingName: (input.buildingName || '').trim(),
    street: input.street.trim(),
    locality: input.locality.trim(),
    landmark: (input.landmark || '').trim(),
    city: input.city.trim(),
    state: input.state.trim(),
    postalCode: input.postalCode.trim(),
    country: (input.country || 'India').trim(),
    latitude: typeof input.latitude === 'number' ? input.latitude : null,
    longitude: typeof input.longitude === 'number' ? input.longitude : null,
    addressType: input.addressType,
    isDefault: Boolean(input.isDefault),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
  console.log(`[AddressVerify] Updated address users/${uid}/addresses/${addressId}`);
};

/**
 * Atomically marks a single address as `isDefault: true` and clears `isDefault` on all others.
 */
export const setDefaultCustomerAddressInFirestore = async (
  uid: string,
  addressId: string
): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid || !addressId) return;

  const collRef = collection(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION);
  const snap = await getDocs(collRef);
  const batch = writeBatch(db);

  snap.docs.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
    const isTarget = d.id === addressId;
    if (Boolean(d.data()?.isDefault) !== isTarget) {
      batch.update(d.ref, {
        isDefault: isTarget,
        updatedAt: serverTimestamp(),
      });
    }
  });

  await batch.commit();
  console.log(`[AddressVerify] Set default address users/${uid}/addresses/${addressId}`);
};

/**
 * Deletes an address from `users/{uid}/addresses/{addressId}`.
 * If the deleted address was the default and other addresses remain, promotes one to default.
 */
export const deleteCustomerAddressFromFirestore = async (
  uid: string,
  addressId: string
): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid || !addressId) return;

  const collRef = collection(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION);
  const snap = await getDocs(collRef);
  const targetDoc = snap.docs.find((d: QueryDocumentSnapshot<DocumentData>) => d.id === addressId);
  const wasDefault = Boolean(targetDoc?.data()?.isDefault);

  const targetRef = doc(db, USERS_COLLECTION, uid, ADDRESSES_SUBCOLLECTION, addressId);
  await deleteDoc(targetRef);

  if (wasDefault) {
    const remaining = snap.docs.filter(
      (d: QueryDocumentSnapshot<DocumentData>) => d.id !== addressId
    );
    if (remaining.length > 0) {
      const batch = writeBatch(db);
      batch.update(remaining[0].ref, {
        isDefault: true,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }
  }
  console.log(`[AddressVerify] Deleted address users/${uid}/addresses/${addressId}`);
};
