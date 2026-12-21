/**
 * QuickMart — Pharmacy, Prescription & Medicine Reminders Client Service
 *
 * Security & Compliance:
 * - Validates prescription file types (JPEG, PNG, PDF) and max size (5 MB).
 * - Never generates public URLs for prescription documents; uses protected development fixture refs.
 * - Never auto-approves prescriptions via AI/OCR; always submits as `Verification Pending`.
 * - Enforces Rx approval check, expiry check, recall check, controlled-substance exclusion, and pharmacy PIN check.
 * - Never logs medical details or prescription contents in diagnostic logs.
 */

import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  serverTimestamp,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import {
  MedicineProduct,
  MedicineReminder,
  PrescriptionFileType,
  PrescriptionRecord,
  ReminderFrequency,
} from '../types/pharmacy';
import {
  PHARMACY_SERVICEABLE_PINS,
  REAL_MEDICINE_SALES_ENABLED,
  SAMPLE_MEDICINES,
} from '../data/samplePharmacyData';
import { Product } from '../types';

export const ALLOWED_PRESCRIPTION_TYPES: PrescriptionFileType[] = [
  'image/jpeg',
  'image/png',
  'application/pdf',
];
export const MAX_PRESCRIPTION_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

// In-memory dev fallback stores (scoped per userId) when offline or running without live writes
const localPrescriptions: PrescriptionRecord[] = [];
const localReminders: MedicineReminder[] = [];

export function validatePrescriptionFile(params: {
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
}): { valid: boolean; error?: string } {
  const cleanName = String(params.fileName || '').trim();
  if (!cleanName || cleanName.length > 140) {
    return { valid: false, error: 'Please provide a valid file name.' };
  }
  const lower = cleanName.toLowerCase();
  const extOk = lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.pdf');
  if (!extOk || !ALLOWED_PRESCRIPTION_TYPES.includes(params.fileType as PrescriptionFileType)) {
    return {
      valid: false,
      error: 'Only JPEG, PNG, or PDF prescription files are accepted.',
    };
  }
  if (!Number.isFinite(params.fileSizeBytes) || params.fileSizeBytes <= 0) {
    return { valid: false, error: 'Prescription file appears to be empty.' };
  }
  if (params.fileSizeBytes > MAX_PRESCRIPTION_FILE_BYTES) {
    return {
      valid: false,
      error: 'Prescription file exceeds the 5 MB limit.',
    };
  }
  return { valid: true };
}

export function isMedicineExpired(expiryDateIso: string, nowMs: number = Date.now()): boolean {
  const expMs = Date.parse(expiryDateIso);
  if (!Number.isFinite(expMs)) return true;
  return expMs <= nowMs;
}

export function isPharmacyPinServiceable(pinCode: string): boolean {
  return PHARMACY_SERVICEABLE_PINS.includes(String(pinCode || '').trim());
}

/**
 * Converts a MedicineProduct into a QuickMart cart-compatible Product while tagging
 * pharmacy metadata so Cart & Checkout distinguish grocery vs pharmacy items cleanly.
 */
export function medicineToCartProduct(med: MedicineProduct): Product {
  return {
    id: med.id,
    name: med.name,
    category: 'health-wellness',
    subcategory: med.categoryId,
    weightOrSize: med.packSize,
    price: med.price,
    originalPrice: med.originalPrice,
    unit: med.packSize,
    image: med.image,
    rating: 4.7,
    reviewsCount: 0,
    deliveryTimeMins: 25,
    deliveryEligibility: 'pharmacy',
    inStock: !med.isRecalled && !isMedicineExpired(med.earliestExpiryDate) && med.availableStock > 0,
    stockCount: med.availableStock,
    description: med.approvedProductInfo,
    brand: med.brand,
    tags: [
      'pharmacy',
      med.prescriptionRequired ? 'rx_required' : 'otc',
      med.scheduleType,
      `exp:${med.earliestExpiryDate}`,
      `maxQty:${med.maxQtyPerOrder}`,
      ...(med.isRecalled ? ['recalled'] : []),
    ],
  };
}

export function isPharmacyCartProduct(product: Product): boolean {
  return (
    String(product.id || '').startsWith('med_') ||
    (Array.isArray(product.tags) && product.tags.includes('pharmacy'))
  );
}

export function requiresPrescriptionForProduct(product: Product): boolean {
  if (Array.isArray(product.tags) && product.tags.includes('rx_required')) {
    return true;
  }
  const med = SAMPLE_MEDICINES.find((m) => m.id === product.id);
  return Boolean(med?.prescriptionRequired);
}

/**
 * Validates whether a customer's cart pharmacy items pass all client-side pre-checks
 * (mirrored and strictly enforced on the trusted backend `validatePharmacyCartCore`).
 */
export function validatePharmacyCartClient(params: {
  items: { product: Product; quantity: number }[];
  postalCode?: string;
  approvedPrescriptions: PrescriptionRecord[];
  nowMs?: number;
}): {
  hasPharmacyItems: boolean;
  hasGroceryItems: boolean;
  requiresSeparateFulfillment: boolean;
  rxMedicineIds: string[];
  blockingErrors: string[];
} {
  const nowMs = params.nowMs ?? Date.now();
  const pharmacyItems = params.items.filter((i) => isPharmacyCartProduct(i.product));
  const groceryItems = params.items.filter((i) => !isPharmacyCartProduct(i.product));
  const blockingErrors: string[] = [];
  const rxMedicineIds: string[] = [];

  if (pharmacyItems.length === 0) {
    return {
      hasPharmacyItems: false,
      hasGroceryItems: groceryItems.length > 0,
      requiresSeparateFulfillment: false,
      rxMedicineIds: [],
      blockingErrors: [],
    };
  }

  if (params.postalCode && !isPharmacyPinServiceable(params.postalCode)) {
    blockingErrors.push(
      `Pharmacy delivery is not yet serviceable at PIN ${params.postalCode}.`
    );
  }

  for (const item of pharmacyItems) {
    const med = SAMPLE_MEDICINES.find((m) => m.id === item.product.id);
    if (med?.scheduleType === 'CONTROLLED_RESTRICTED') {
      blockingErrors.push(`${item.product.name} is restricted and excluded from checkout.`);
      continue;
    }
    if (med?.isRecalled) {
      blockingErrors.push(`${item.product.name} has been recalled and cannot be purchased.`);
      continue;
    }
    if (med && isMedicineExpired(med.earliestExpiryDate, nowMs)) {
      blockingErrors.push(`${item.product.name} is expired and cannot be purchased.`);
      continue;
    }
    const maxQty = med?.maxQtyPerOrder ?? 5;
    if (item.quantity > maxQty) {
      blockingErrors.push(
        `${item.product.name} exceeds the maximum allowed quantity of ${maxQty} per order.`
      );
    }
    if (med && item.quantity > med.availableStock) {
      blockingErrors.push(
        `${item.product.name} only has ${med.availableStock} unit(s) available.`
      );
    }
    if (requiresPrescriptionForProduct(item.product)) {
      rxMedicineIds.push(item.product.id);
    }
  }

  if (rxMedicineIds.length > 0) {
    const validApproved = params.approvedPrescriptions.filter(
      (rx) =>
        rx.status === 'Approved' &&
        (!rx.validUntil || Date.parse(rx.validUntil) > nowMs)
    );
    const covered = rxMedicineIds.every((mid) =>
      validApproved.some(
        (rx) => rx.linkedMedicineIds.length === 0 || rx.linkedMedicineIds.includes(mid)
      )
    );
    if (!covered) {
      blockingErrors.push(
        'One or more prescription-required medicines need an active pharmacist-approved prescription before checkout.'
      );
    }
  }

  return {
    hasPharmacyItems: true,
    hasGroceryItems: groceryItems.length > 0,
    requiresSeparateFulfillment: pharmacyItems.length > 0 && groceryItems.length > 0,
    rxMedicineIds,
    blockingErrors,
  };
}

export async function submitPrescriptionFixture(params: {
  userId: string;
  fileName: string;
  fileType: PrescriptionFileType;
  fileSizeBytes: number;
  linkedMedicineIds: string[];
  notes?: string;
}): Promise<{ success: boolean; prescription?: PrescriptionRecord; error?: string }> {
  if (!params.userId) {
    return { success: false, error: 'Please sign in to upload a prescription.' };
  }
  const check = validatePrescriptionFile(params);
  if (!check.valid) {
    return { success: false, error: check.error };
  }

  const prescriptionId = `rx_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const nowIso = new Date().toISOString();
  const record: PrescriptionRecord = {
    prescriptionId,
    userId: params.userId,
    fileName: params.fileName.trim(),
    fileType: params.fileType,
    fileSizeBytes: params.fileSizeBytes,
    // Protected private fixture reference — NEVER a public URL
    protectedFixtureRef: `private-fixture://prescriptions/${params.userId}/${prescriptionId}`,
    linkedMedicineIds: params.linkedMedicineIds,
    status: 'Verification Pending',
    submittedAt: nowIso,
    notes: String(params.notes || '').trim().slice(0, 200),
    isDevelopmentFixture: true,
  };

  localPrescriptions.unshift(record);

  try {
    const db = getFirebaseFirestore();
    if (db) {
      await setDoc(doc(db, 'prescriptions', prescriptionId), {
        ...record,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Keep protected local dev record if offline or rules not yet deployed
  }

  return { success: true, prescription: record };
}

export async function fetchUserPrescriptions(userId: string): Promise<PrescriptionRecord[]> {
  if (!userId) return [];
  const merged = new Map<string, PrescriptionRecord>();
  for (const r of localPrescriptions) {
    if (r.userId === userId) merged.set(r.prescriptionId, r);
  }
  try {
    const db = getFirebaseFirestore();
    if (db) {
      const snap = await getDocs(
        query(collection(db, 'prescriptions'), where('userId', '==', userId))
      );
      snap.docs.forEach((d: any) => {
        const data = d.data() as PrescriptionRecord;
        if (data?.prescriptionId) merged.set(data.prescriptionId, data);
      });
    }
  } catch {
    // Offline fallback
  }
  return Array.from(merged.values()).sort((a, b) =>
    String(b.submittedAt).localeCompare(String(a.submittedAt))
  );
}

export async function saveMedicineReminder(params: {
  userId: string;
  medicineName: string;
  reminderTime: string;
  frequency: ReminderFrequency;
  startDate: string;
  endDate: string;
  notificationsEnabled: boolean;
}): Promise<{ success: boolean; reminder?: MedicineReminder; error?: string }> {
  const cleanName = params.medicineName.trim().slice(0, 100);
  if (cleanName.length < 2) {
    return { success: false, error: 'Enter the medicine name for your reminder.' };
  }
  if (!params.reminderTime.trim()) {
    return { success: false, error: 'Enter a reminder time (e.g. 08:00 AM).' };
  }
  const reminderId = `rem_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;
  const reminder: MedicineReminder = {
    reminderId,
    userId: params.userId || 'guest_local',
    medicineName: cleanName,
    reminderTime: params.reminderTime.trim(),
    frequency: params.frequency,
    startDate: params.startDate.trim() || new Date().toISOString().slice(0, 10),
    endDate: params.endDate.trim() || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    notificationsEnabled: Boolean(params.notificationsEnabled),
    createdAt: new Date().toISOString(),
  };

  localReminders.unshift(reminder);

  if (params.userId) {
    try {
      const db = getFirebaseFirestore();
      if (db) {
        await setDoc(doc(db, 'medicineReminders', reminderId), {
          ...reminder,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Offline fallback
    }
  }
  return { success: true, reminder };
}

export async function fetchUserMedicineReminders(userId?: string): Promise<MedicineReminder[]> {
  const uid = userId || 'guest_local';
  const merged = new Map<string, MedicineReminder>();
  for (const r of localReminders) {
    if (r.userId === uid) merged.set(r.reminderId, r);
  }
  if (userId) {
    try {
      const db = getFirebaseFirestore();
      if (db) {
        const snap = await getDocs(
          query(collection(db, 'medicineReminders'), where('userId', '==', userId))
        );
        snap.docs.forEach((d: any) => {
          const data = d.data() as MedicineReminder;
          if (data?.reminderId) merged.set(data.reminderId, data);
        });
      }
    } catch {
      // Offline fallback
    }
  }
  return Array.from(merged.values());
}

export async function deleteMedicineReminder(reminderId: string, userId?: string): Promise<void> {
  const idx = localReminders.findIndex((r) => r.reminderId === reminderId);
  if (idx >= 0) localReminders.splice(idx, 1);
  if (userId) {
    try {
      const db = getFirebaseFirestore();
      if (db) {
        await deleteDoc(doc(db, 'medicineReminders', reminderId));
      }
    } catch {
      // Ignore offline delete error
    }
  }
}

export function getRealMedicineSalesStatus(): { enabled: boolean; bannerText: string } {
  return {
    enabled: REAL_MEDICINE_SALES_ENABLED,
    bannerText: REAL_MEDICINE_SALES_ENABLED
      ? 'Licensed Pharmacy Active'
      : 'Development Sample Catalog — Real medicine sales are disabled until pharmacy licensing & regulatory verification.',
  };
}
