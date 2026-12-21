/**
 * QuickMart — Trusted Pharmacy, FEFO Batch Inventory & Pharmacist Prescription Verification Core
 *
 * Security, Privacy & Regulatory Controls:
 * 1. Separate Pharmacist Role (`pharmacist: true`) from general Administrator permissions.
 *    General admins CANNOT approve or reject prescriptions; ONLY verified pharmacists can.
 * 2. Zero AI/OCR auto-approval: every prescription enters `Verification Pending` and requires explicit pharmacist action.
 * 3. FEFO (First-Expiry-First-Out) atomic batch allocation: automatically selects the earliest non-expired,
 *    non-recalled batch with sufficient stock and rejects expired, recalled, or controlled/restricted medicines.
 * 4. Discreet delivery privacy: strips medical/medicine names from delivery partner assignment summaries.
 * 5. Immutable prescription approval/rejection audit logs (`prescriptionReviews` & `auditLogs`) with zero medical PII in logs.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { AdminActor, assertAdminRole, writeAuditLogCore } from './adminCore';

export const REAL_MEDICINE_SALES_ENABLED_SERVER = false;

export interface PharmacistActor {
  uid: string;
  email: string;
  isPharmacist: boolean;
  licenseNumber?: string;
}

export interface MedicineBatchDoc {
  batchId: string;
  medicineId: string;
  pharmacyId: string;
  batchNumber: string;
  manufacturingDate: string;
  expiryDate: string;
  quantityAvailable: number;
  lowStockThreshold: number;
  storageRequirement: string;
  isRecalled: boolean;
  recallReason?: string;
}

export function assertPharmacistRole(actor: PharmacistActor | null | undefined): void {
  if (!actor || !actor.uid || actor.isPharmacist !== true) {
    throw new Error(
      'PHARMACIST_ROLE_REQUIRED: Only authorized licensed pharmacists may review or approve prescriptions.'
    );
  }
}

/**
 * FEFO (First-Expiry-First-Out) Batch Selector
 * - Filters out recalled batches, zero-stock batches, and expired batches (expiryDate <= now).
 * - Sorts remaining eligible batches ascending by earliest expiryDate.
 */
export function selectFefoBatches(
  batches: MedicineBatchDoc[],
  requestedQty: number,
  nowMs: number = Date.now()
): { allocations: { batch: MedicineBatchDoc; deductQty: number }[]; totalAvailable: number } {
  const eligible = batches
    .filter((b) => {
      if (b.isRecalled) return false;
      if (Number(b.quantityAvailable || 0) <= 0) return false;
      const expMs = Date.parse(b.expiryDate);
      if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
      return true;
    })
    .sort((a, b) => Date.parse(a.expiryDate) - Date.parse(b.expiryDate));

  const totalAvailable = eligible.reduce((sum, b) => sum + Math.floor(b.quantityAvailable), 0);
  if (totalAvailable < requestedQty) {
    throw new Error(
      `INSUFFICIENT_VALID_BATCH_STOCK: Requested ${requestedQty}, only ${totalAvailable} non-expired/non-recalled unit(s) available.`
    );
  }

  let remaining = requestedQty;
  const allocations: { batch: MedicineBatchDoc; deductQty: number }[] = [];
  for (const batch of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, Math.floor(batch.quantityAvailable));
    allocations.push({ batch, deductQty: take });
    remaining -= take;
  }

  return { allocations, totalAvailable };
}

/**
 * Customer submits a protected prescription reference -> ALWAYS `Verification Pending`.
 * Rejects public HTTP/HTTPS URLs to guarantee prescription documents are never stored publicly.
 */
export async function submitPrescriptionCore(
  db: FirebaseFirestore.Firestore,
  customerUid: string,
  params: {
    fileName: string;
    fileType: string;
    fileSizeBytes: number;
    protectedFixtureRef: string;
    linkedMedicineIds: string[];
    notes?: string;
  }
): Promise<{ prescriptionId: string; status: 'Verification Pending' }> {
  if (!customerUid) {
    throw new Error('UNAUTHENTICATED: Customer login required.');
  }
  const allowedTypes = ['image/jpeg', 'image/png', 'application/pdf'];
  if (!allowedTypes.includes(params.fileType)) {
    throw new Error('INVALID_FILE_TYPE: Only JPEG, PNG, and PDF prescriptions are allowed.');
  }
  if (!Number.isFinite(params.fileSizeBytes) || params.fileSizeBytes <= 0 || params.fileSizeBytes > 5 * 1024 * 1024) {
    throw new Error('INVALID_FILE_SIZE: Prescription file must be between 1 byte and 5 MB.');
  }
  if (/^https?:\/\//i.test(String(params.protectedFixtureRef || '').trim())) {
    throw new Error('PUBLIC_URL_FORBIDDEN: Prescription documents must never be stored at public URLs.');
  }

  const prescriptionId = `rx_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  await db.collection('prescriptions').doc(prescriptionId).set({
    prescriptionId,
    userId: customerUid,
    fileName: String(params.fileName || '').trim().slice(0, 140),
    fileType: params.fileType,
    fileSizeBytes: Math.floor(params.fileSizeBytes),
    protectedFixtureRef: String(params.protectedFixtureRef || '').trim(),
    linkedMedicineIds: Array.isArray(params.linkedMedicineIds)
      ? params.linkedMedicineIds.map((id) => String(id).trim()).filter(Boolean)
      : [],
    status: 'Verification Pending',
    submittedAt: new Date().toISOString(),
    notes: String(params.notes || '').trim().slice(0, 200),
    isDevelopmentFixture: true,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { prescriptionId, status: 'Verification Pending' };
}

/**
 * Pharmacist-ONLY Prescription Review (Approve / Reject)
 * - Strictly requires `pharmacist: true` (general admins are rejected!).
 * - Rejection requires an explicit rejectionReason.
 * - Approval sets `validUntil` ISO date and writes an immutable `prescriptionReviews` audit record.
 */
export async function reviewPrescriptionPharmacistCore(
  db: FirebaseFirestore.Firestore,
  pharmacist: PharmacistActor,
  params: {
    prescriptionId: string;
    decision: 'Approved' | 'Rejected';
    rejectionReason?: string;
    validDays?: number;
    approvedMedicineIds?: string[];
  }
): Promise<{ prescriptionId: string; status: 'Approved' | 'Rejected'; reviewId: string }> {
  assertPharmacistRole(pharmacist);

  if (params.decision !== 'Approved' && params.decision !== 'Rejected') {
    throw new Error('INVALID_DECISION: Decision must be Approved or Rejected.');
  }
  const cleanReason = String(params.rejectionReason || '').trim();
  if (params.decision === 'Rejected' && cleanReason.length < 5) {
    throw new Error('REJECTION_REASON_REQUIRED: Pharmacist must provide a clear rejection reason.');
  }

  const rxRef = db.collection('prescriptions').doc(params.prescriptionId);
  const reviewId = `rxrev_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const reviewRef = db.collection('prescriptionReviews').doc(reviewId);

  const validDays = Math.min(Math.max(Math.floor(Number(params.validDays || 30)), 1), 180);
  const validUntil = new Date(Date.now() + validDays * 86_400_000).toISOString();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rxRef);
    if (!snap.exists) {
      throw new Error('PRESCRIPTION_NOT_FOUND');
    }
    const rx = snap.data()!;
    if (rx.status !== 'Verification Pending') {
      throw new Error(`INVALID_RX_STATE: Prescription is already "${rx.status}".`);
    }

    const patch: Record<string, unknown> = {
      status: params.decision,
      reviewedByPharmacistUid: pharmacist.uid,
      reviewedAt: new Date().toISOString(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.decision === 'Approved') {
      patch.validUntil = validUntil;
      if (Array.isArray(params.approvedMedicineIds) && params.approvedMedicineIds.length > 0) {
        patch.linkedMedicineIds = params.approvedMedicineIds;
      }
    } else {
      patch.rejectionReason = cleanReason.slice(0, 300);
    }

    tx.update(rxRef, patch);
    tx.set(reviewRef, {
      reviewId,
      prescriptionId: params.prescriptionId,
      customerUid: rx.userId,
      pharmacistUid: pharmacist.uid,
      decision: params.decision,
      rejectionReason: params.decision === 'Rejected' ? cleanReason.slice(0, 300) : null,
      validUntil: params.decision === 'Approved' ? validUntil : null,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return { prescriptionId: params.prescriptionId, status: params.decision, reviewId };
}

/**
 * Trusted Backend Pharmacy Checkout Validator & FEFO Batch Inventory Reservation
 * Enforces:
 * - Controlled/restricted medicine exclusion
 * - Recalled & expired medicine block
 * - Max quantity per order enforcement
 * - Pharmacy PIN serviceability
 * - Valid non-expired Pharmacist-Approved prescription for all Rx items
 * - FEFO atomic batch deduction
 * - Discreet delivery label (never exposes medicine names to delivery partners!)
 */
export async function validateAndReservePharmacyOrderCore(
  db: FirebaseFirestore.Firestore,
  params: {
    userId: string;
    items: { medicineId: string; quantity: number }[];
    postalCode: string;
    prescriptionId?: string | null;
    pharmacyId?: string;
    allowDevSampleOrder?: boolean;
    nowMs?: number;
  }
): Promise<{
  orderType: 'pharmacy';
  discreetDeliveryLabel: string;
  allocatedBatches: { medicineId: string; batchId: string; batchNumber: string; expiryDate: string; quantity: number }[];
  totalAmountInr: number;
  requiresPrescription: boolean;
}> {
  const nowMs = params.nowMs ?? Date.now();
  if (!REAL_MEDICINE_SALES_ENABLED_SERVER && !params.allowDevSampleOrder) {
    throw new Error(
      'LIVE_MEDICINE_SALES_DISABLED: Real medicine sales are disabled until pharmacy licensing & regulatory compliance are verified.'
    );
  }
  if (!params.userId) {
    throw new Error('UNAUTHENTICATED: Customer login required.');
  }
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new Error('INVALID_ARGUMENT: Pharmacy order must include at least one item.');
  }

  const pharmacyId = params.pharmacyId || 'pharm_blr_01';
  const pharmSnap = await db.collection('pharmacies').doc(pharmacyId).get();
  if (!pharmSnap.exists || pharmSnap.data()?.isActive === false) {
    throw new Error('PHARMACY_UNAVAILABLE: Assigned pharmacy hub is inactive.');
  }
  const serviceablePins: string[] = pharmSnap.data()?.serviceablePincodes || [];
  if (!serviceablePins.includes(String(params.postalCode || '').trim())) {
    throw new Error(`PHARMACY_PIN_UNSERVICEABLE: PIN ${params.postalCode} is outside pharmacy coverage.`);
  }

  let totalPaise = 0;
  let requiresPrescription = false;
  const rxMedicineIds: string[] = [];
  const allocatedBatches: {
    medicineId: string;
    batchId: string;
    batchNumber: string;
    expiryDate: string;
    quantity: number;
  }[] = [];

  await db.runTransaction(async (tx) => {
    const medDocs: {
      medRef: FirebaseFirestore.DocumentReference;
      medData: FirebaseFirestore.DocumentData;
      quantity: number;
      batches: MedicineBatchDoc[];
    }[] = [];

    for (const reqItem of params.items) {
      const qty = Math.floor(Number(reqItem.quantity));
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('INVALID_QUANTITY: Medicine quantity must be a positive integer.');
      }
      const medRef = db.collection('medicines').doc(reqItem.medicineId);
      const medSnap = await tx.get(medRef);
      if (!medSnap.exists) {
        throw new Error(`MEDICINE_NOT_FOUND: "${reqItem.medicineId}" does not exist.`);
      }
      const medData = medSnap.data()!;
      if (medData.scheduleType === 'CONTROLLED_RESTRICTED') {
        throw new Error(`RESTRICTED_MEDICINE_BLOCKED: "${medData.name}" is excluded from release.`);
      }
      if (medData.isRecalled === true) {
        throw new Error(`RECALLED_MEDICINE_BLOCKED: "${medData.name}" has been recalled.`);
      }
      const maxQty = Number(medData.maxQtyPerOrder || 5);
      if (qty > maxQty) {
        throw new Error(`QUANTITY_LIMIT_EXCEEDED: Max ${maxQty} unit(s) permitted for "${medData.name}".`);
      }
      if (medData.prescriptionRequired === true) {
        requiresPrescription = true;
        rxMedicineIds.push(reqItem.medicineId);
      }

      // Load candidate batches for FEFO selection
      const batchSnap = await db
        .collection('medicineBatches')
        .where('medicineId', '==', reqItem.medicineId)
        .get();
      const batches: MedicineBatchDoc[] = batchSnap.docs.map((d) => d.data() as MedicineBatchDoc);
      medDocs.push({ medRef, medData, quantity: qty, batches });
    }

    // Enforce valid pharmacist-approved prescription for Rx-required medicines
    if (requiresPrescription) {
      if (!params.prescriptionId) {
        throw new Error(
          'PRESCRIPTION_REQUIRED: A pharmacist-approved prescription is mandatory for Rx medicines.'
        );
      }
      const rxSnap = await tx.get(db.collection('prescriptions').doc(params.prescriptionId));
      if (!rxSnap.exists) {
        throw new Error('PRESCRIPTION_NOT_FOUND');
      }
      const rxData = rxSnap.data()!;
      if (rxData.userId !== params.userId) {
        throw new Error('UNAUTHORIZED_PRESCRIPTION_ACCESS: Prescription belongs to another customer.');
      }
      if (rxData.status !== 'Approved') {
        throw new Error(
          `PRESCRIPTION_NOT_APPROVED: Prescription status is "${rxData.status}". Pharmacist approval is required.`
        );
      }
      const validUntilMs = Date.parse(String(rxData.validUntil || ''));
      if (!Number.isFinite(validUntilMs) || validUntilMs <= nowMs) {
        throw new Error('PRESCRIPTION_EXPIRED: Approved prescription validity period has ended.');
      }
      const linked: string[] = Array.isArray(rxData.linkedMedicineIds) ? rxData.linkedMedicineIds : [];
      if (linked.length > 0 && !rxMedicineIds.every((mid) => linked.includes(mid))) {
        throw new Error('PRESCRIPTION_MISMATCH: Approved prescription does not cover all Rx medicines in cart.');
      }
    }

    // Perform FEFO batch deduction atomically
    for (const entry of medDocs) {
      const { allocations, totalAvailable } = selectFefoBatches(entry.batches, entry.quantity, nowMs);
      for (const alloc of allocations) {
        const bRef = db.collection('medicineBatches').doc(alloc.batch.batchId);
        tx.update(bRef, {
          quantityAvailable: Math.floor(alloc.batch.quantityAvailable) - alloc.deductQty,
          updatedAt: FieldValue.serverTimestamp(),
        });
        allocatedBatches.push({
          medicineId: entry.medData.id,
          batchId: alloc.batch.batchId,
          batchNumber: alloc.batch.batchNumber,
          expiryDate: alloc.batch.expiryDate,
          quantity: alloc.deductQty,
        });
      }
      const nextStock = totalAvailable - entry.quantity;
      tx.update(entry.medRef, {
        availableStock: nextStock,
        updatedAt: FieldValue.serverTimestamp(),
      });
      totalPaise += Math.round(Number(entry.medData.price || 0) * 100) * entry.quantity;
    }
  });

  return {
    orderType: 'pharmacy',
    // Privacy: delivery partners NEVER see medicine names or prescription info
    discreetDeliveryLabel: 'QuickMart Sealed Healthcare Package (Discreet)',
    allocatedBatches,
    totalAmountInr: Math.round(totalPaise) / 100,
    requiresPrescription,
  };
}

/**
 * Admin / Inventory Manager Recall Action (immediately blocks batch & medicine sales)
 */
export async function recallMedicineBatchCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: { batchId: string; medicineId: string; recallReason: string }
): Promise<{ batchId: string; recalled: true }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'inventory_manager']);
  const reason = String(params.recallReason || '').trim();
  if (reason.length < 5) {
    throw new Error('RECALL_REASON_REQUIRED: Provide a clear regulatory or safety recall reason.');
  }

  await db.collection('medicineBatches').doc(params.batchId).update({
    isRecalled: true,
    recallReason: reason.slice(0, 300),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await writeAuditLogCore(db, actor, {
    module: 'pharmacy_inventory',
    action: 'MEDICINE_BATCH_RECALLED',
    targetId: params.batchId,
    details: { medicineId: params.medicineId, recallReason: reason.slice(0, 120) },
  });

  return { batchId: params.batchId, recalled: true };
}
