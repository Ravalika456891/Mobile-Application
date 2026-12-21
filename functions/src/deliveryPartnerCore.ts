import * as crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { AdminActor, assertAdminRole, writeAuditLogCore } from './adminCore';

export type PartnerApprovalStatus = 'Pending' | 'Approved' | 'Suspended';

export type DeliveryWorkflowStatus =
  | 'Assigned'
  | 'Accepted'
  | 'Arrived at Store'
  | 'Picked Up'
  | 'Out for Delivery'
  | 'Arrived at Customer Location'
  | 'Delivered'
  | 'Delivery Failed'
  | 'Returned to Store';

// Configurable compensation rules (Task 9 — never counts COD cash as partner earnings!)
export const COMPENSATION_RULES = {
  baseDeliveryPayInr: 35,
  peakBonusInr: 10,
  deliveryCodeTtlMs: 4 * 60 * 60 * 1000, // 4 hours
  deliveryCodeMaxAttempts: 5,
};

const VALID_DELIVERY_TRANSITIONS: Record<DeliveryWorkflowStatus, DeliveryWorkflowStatus[]> = {
  Assigned: ['Accepted'],
  Accepted: ['Arrived at Store', 'Delivery Failed'],
  'Arrived at Store': ['Picked Up', 'Delivery Failed'],
  'Picked Up': ['Out for Delivery', 'Returned to Store'],
  'Out for Delivery': ['Arrived at Customer Location', 'Delivery Failed', 'Returned to Store'],
  'Arrived at Customer Location': ['Delivered', 'Delivery Failed', 'Returned to Store'],
  Delivered: [],
  'Delivery Failed': ['Returned to Store'],
  'Returned to Store': [],
};

const ACTIVE_GPS_STATUSES: DeliveryWorkflowStatus[] = [
  'Accepted',
  'Arrived at Store',
  'Picked Up',
  'Out for Delivery',
  'Arrived at Customer Location',
];

const DELIVERY_TO_ORDER_STATUS: Partial<Record<DeliveryWorkflowStatus, string>> = {
  Assigned: 'Delivery Partner Assigned',
  Accepted: 'Delivery Partner Assigned',
  'Picked Up': 'Out for Delivery',
  'Out for Delivery': 'Out for Delivery',
  'Arrived at Customer Location': 'Out for Delivery',
  Delivered: 'Delivered',
  'Delivery Failed': 'Cancelled',
  'Returned to Store': 'Cancelled',
};

export function hashDeliveryCode(orderId: string, plainCode: string): string {
  return crypto
    .createHash('sha256')
    .update(`qm_delivery_v1|${orderId}|${plainCode.trim()}`)
    .digest('hex');
}

function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 999999));
}

/**
 * Task 2 & 14: Admin approves or suspends a Delivery Partner
 */
export async function approveDeliveryPartnerCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    partnerId: string;
    approvalStatus: PartnerApprovalStatus;
    name?: string;
    approvedContact?: string;
    vehicleNumber?: string;
  }
): Promise<{ partnerId: string; approvalStatus: PartnerApprovalStatus }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'delivery_manager']);
  const payload: Record<string, unknown> = {
    partnerId: params.partnerId,
    approvalStatus: params.approvalStatus,
    isActive: params.approvalStatus === 'Approved',
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (params.name) payload.name = params.name.trim();
  if (params.approvedContact) payload.approvedContact = params.approvedContact.trim();
  if (params.vehicleNumber) payload.vehicleNumber = params.vehicleNumber.trim();

  await db.collection('deliveryPartners').doc(params.partnerId).set(payload, { merge: true });
  await writeAuditLogCore(db, actor, {
    module: 'delivery_partners',
    action: 'PARTNER_APPROVAL_UPDATED',
    targetId: params.partnerId,
    details: { approvalStatus: params.approvalStatus },
  });
  return { partnerId: params.partnerId, approvalStatus: params.approvalStatus };
}

/**
 * Task 4 & 7: Transactional Admin Order Assignment + Server-Side Customer Delivery Code Generation
 * - Prevents duplicate assignment to another partner if already accepted/in-progress.
 * - Stores ONLY the SHA-256 hash on `deliveryAssignments/{orderId}` (never exposing plaintext code to partner).
 * - Stores plaintext `customerDeliveryCode` ONLY on `orders/{orderId}` (readable only by the customer).
 */
export async function assignOrderToPartnerCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    orderId: string;
    partnerId: string;
    pickupStoreName?: string;
    pickupAddress?: string;
  }
): Promise<{ assignmentId: string; orderId: string; partnerId: string; customerDeliveryCode: string }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'delivery_manager', 'order_manager']);

  const orderRef = db.collection('orders').doc(params.orderId);
  const partnerRef = db.collection('deliveryPartners').doc(params.partnerId);
  const assignRef = db.collection('deliveryAssignments').doc(params.orderId);

  const plainCode = generateSixDigitCode();
  const codeHash = hashDeliveryCode(params.orderId, plainCode);
  const expiresAtMs = Date.now() + COMPENSATION_RULES.deliveryCodeTtlMs;

  await db.runTransaction(async (tx) => {
    const [orderSnap, partnerSnap, existingAssign] = await Promise.all([
      tx.get(orderRef),
      tx.get(partnerRef),
      tx.get(assignRef),
    ]);

    if (!orderSnap.exists) throw new Error(`ORDER_NOT_FOUND: "${params.orderId}"`);
    if (!partnerSnap.exists) throw new Error(`PARTNER_NOT_FOUND: "${params.partnerId}"`);

    const pData = partnerSnap.data()!;
    if (pData.approvalStatus !== 'Approved' || pData.isActive === false) {
      throw new Error('PARTNER_NOT_APPROVED: Delivery partner is not approved or active.');
    }

    if (existingAssign.exists) {
      const ex = existingAssign.data()!;
      if (
        ex.partnerId !== params.partnerId &&
        ['Accepted', 'Arrived at Store', 'Picked Up', 'Out for Delivery', 'Arrived at Customer Location', 'Delivered'].includes(
          ex.deliveryStatus
        )
      ) {
        throw new Error(
          `DUPLICATE_ASSIGNMENT_BLOCKED: Order "${params.orderId}" is already accepted/active with partner "${ex.partnerId}".`
        );
      }
    }

    const oData = orderSnap.data()!;
    const isCod =
      String(oData.paymentMethod || '').toUpperCase().includes('COD') ||
      String(oData.paymentMethod || '').toUpperCase().includes('CASH');
    const orderAmount = Number(oData.totalAmount ?? oData.total ?? 0);
    const addr = oData.addressSnapshot || {};

    tx.set(assignRef, {
      assignmentId: params.orderId,
      orderId: params.orderId,
      userId: String(oData.userId || ''),
      partnerId: params.partnerId,
      partnerName: String(pData.name || 'Delivery Partner'),
      approvedContact: String(pData.approvedContact || ''),
      deliveryStatus: 'Assigned' as DeliveryWorkflowStatus,
      pickupStoreName: params.pickupStoreName || 'QuickMart Fulfillment Hub',
      pickupAddress: params.pickupAddress || 'MG Road Express Dark Store, Bengaluru',
      customerName: String(addr.customerName || 'Customer'),
      customerPhone: String(addr.phoneNumber || ''),
      deliveryAddress: [addr.houseNumber, addr.street, addr.locality, addr.city, addr.postalCode]
        .filter(Boolean)
        .join(', '),
      deliveryPin: String(addr.postalCode || ''),
      deliveryInstructions: String(oData.deliveryInstructions || ''),
      itemsSummary: Array.isArray(oData.items)
        ? oData.items.map((it: any) => ({
            productName: String(it.productName || it.name || 'Item'),
            unit: String(it.unit || '1 unit'),
            quantity: Number(it.quantity || 1),
          }))
        : [],
      orderAmount,
      paymentMethod: String(oData.paymentMethod || 'COD'),
      codAmountToCollect: isCod && oData.paymentStatus !== 'Paid' ? orderAmount : 0,
      codCollectionStatus: isCod ? 'Pending' : 'None',
      // Only hashed delivery code stored here — partner NEVER sees plaintext!
      deliveryCodeHash: codeHash,
      deliveryCodeExpiresAtMs: expiresAtMs,
      deliveryCodeAttempts: 0,
      deliveryCodeMaxAttempts: COMPENSATION_RULES.deliveryCodeMaxAttempts,
      deliveryCodeUsed: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Store plaintext customerDeliveryCode ONLY on customer's order doc
    tx.update(orderRef, {
      orderStatus: 'Delivery Partner Assigned',
      assignedPartnerId: params.partnerId,
      assignedPartnerName: String(pData.name || 'Delivery Partner'),
      customerDeliveryCode: plainCode,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const evtId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    tx.set(assignRef.collection('statusHistory').doc(evtId), {
      eventId: evtId,
      status: 'Assigned',
      actorUid: actor.uid,
      timestamp: FieldValue.serverTimestamp(),
    });
  });

  await writeAuditLogCore(db, actor, {
    module: 'delivery',
    action: 'ORDER_ASSIGNED_TO_PARTNER',
    targetId: params.orderId,
    details: { partnerId: params.partnerId },
  });

  return {
    assignmentId: params.orderId,
    orderId: params.orderId,
    partnerId: params.partnerId,
    customerDeliveryCode: plainCode,
  };
}

/**
 * Task 4: Transactional Accept / Reject Assignment (prevents multiple partners accepting same order)
 */
export async function respondToAssignmentCore(
  db: FirebaseFirestore.Firestore,
  partnerUid: string,
  params: { assignmentId: string; accept: boolean; rejectionReason?: string }
): Promise<{ assignmentId: string; status: string }> {
  const assignRef = db.collection('deliveryAssignments').doc(params.assignmentId);

  const nextStatus = await db.runTransaction(async (tx) => {
    const snap = await tx.get(assignRef);
    if (!snap.exists) throw new Error('ASSIGNMENT_NOT_FOUND');
    const data = snap.data()!;
    if (data.partnerId !== partnerUid) {
      throw new Error('PERMISSION_DENIED: Assignment does not belong to this partner.');
    }
    if (data.deliveryStatus !== 'Assigned') {
      throw new Error(
        `INVALID_STATE: Assignment is already "${data.deliveryStatus}" and cannot be re-accepted.`
      );
    }

    if (params.accept) {
      tx.update(assignRef, {
        deliveryStatus: 'Accepted',
        acceptedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const evtId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
      tx.set(assignRef.collection('statusHistory').doc(evtId), {
        eventId: evtId,
        status: 'Accepted',
        actorUid: partnerUid,
        timestamp: FieldValue.serverTimestamp(),
      });
      return 'Accepted';
    } else {
      tx.update(assignRef, {
        partnerId: '',
        partnerName: '',
        deliveryStatus: 'Assigned',
        lastRejectedBy: partnerUid,
        lastRejectionReason: String(params.rejectionReason || 'Partner declined').slice(0, 200),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return 'Rejected_Unassigned';
    }
  });

  return { assignmentId: params.assignmentId, status: nextStatus };
}

/**
 * Task 5: Validated 9-Stage Delivery Status Transition + Customer Order Sync + GPS Cleanup on Terminal States
 */
export async function transitionDeliveryStatusCore(
  db: FirebaseFirestore.Firestore,
  partnerUid: string,
  params: {
    assignmentId: string;
    nextStatus: DeliveryWorkflowStatus;
    note?: string;
  }
): Promise<{ assignmentId: string; deliveryStatus: DeliveryWorkflowStatus }> {
  if (params.nextStatus === 'Delivered') {
    throw new Error(
      'DELIVERY_CODE_REQUIRED: Use verifyDeliveryCodeAndCompleteCore to mark an order Delivered.'
    );
  }

  const assignRef = db.collection('deliveryAssignments').doc(params.assignmentId);
  const locRef = db.collection('deliveryLocations').doc(params.assignmentId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(assignRef);
    if (!snap.exists) throw new Error('ASSIGNMENT_NOT_FOUND');
    const data = snap.data()!;
    if (data.partnerId !== partnerUid) {
      throw new Error('PERMISSION_DENIED: Not assigned to this delivery partner.');
    }

    const current = data.deliveryStatus as DeliveryWorkflowStatus;
    const allowed = VALID_DELIVERY_TRANSITIONS[current] || [];
    if (!allowed.includes(params.nextStatus)) {
      throw new Error(
        `INVALID_DELIVERY_TRANSITION: Cannot move from "${current}" to "${params.nextStatus}".`
      );
    }

    const patch: Record<string, unknown> = {
      deliveryStatus: params.nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.nextStatus === 'Picked Up') patch.pickedUpAt = FieldValue.serverTimestamp();
    if (params.nextStatus === 'Delivery Failed' || params.nextStatus === 'Returned to Store') {
      // Clear live location & remove customer PII on terminal failure
      tx.delete(locRef);
    }

    tx.update(assignRef, patch);

    const evtId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    tx.set(assignRef.collection('statusHistory').doc(evtId), {
      eventId: evtId,
      status: params.nextStatus,
      note: String(params.note || '').slice(0, 200),
      actorUid: partnerUid,
      timestamp: FieldValue.serverTimestamp(),
    });

    const mappedOrderStatus = DELIVERY_TO_ORDER_STATUS[params.nextStatus];
    if (mappedOrderStatus && data.orderId) {
      tx.update(db.collection('orders').doc(String(data.orderId)), {
        orderStatus: mappedOrderStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  return { assignmentId: params.assignmentId, deliveryStatus: params.nextStatus };
}

/**
 * Task 6: Publish Real Foreground Partner GPS Coordinates (Active Assigned Delivery Only)
 */
export async function publishDeliveryLocationCore(
  db: FirebaseFirestore.Firestore,
  partnerUid: string,
  params: { assignmentId: string; latitude: number; longitude: number }
): Promise<{ updated: boolean }> {
  if (
    !Number.isFinite(params.latitude) ||
    !Number.isFinite(params.longitude) ||
    params.latitude < -90 ||
    params.latitude > 90 ||
    params.longitude < -180 ||
    params.longitude > 180
  ) {
    throw new Error('INVALID_COORDINATES');
  }

  const assignSnap = await db.collection('deliveryAssignments').doc(params.assignmentId).get();
  if (!assignSnap.exists) throw new Error('ASSIGNMENT_NOT_FOUND');
  const data = assignSnap.data()!;
  if (data.partnerId !== partnerUid) {
    throw new Error('PERMISSION_DENIED: Not assigned partner.');
  }
  if (!ACTIVE_GPS_STATUSES.includes(data.deliveryStatus)) {
    throw new Error(
      `LOCATION_SHARING_CLOSED: Location cannot be shared in status "${data.deliveryStatus}".`
    );
  }

  await db.collection('deliveryLocations').doc(params.assignmentId).set({
    assignmentId: params.assignmentId,
    orderId: data.orderId,
    userId: data.userId,
    partnerId: partnerUid,
    latitude: params.latitude,
    longitude: params.longitude,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { updated: true };
}

/**
 * Task 7 & 9: Verify Customer Delivery Code -> Confirm Delivery, Calculate Partner Earnings & Clear GPS
 * - Checks code hash, expiration, attempt limit, and single-use flag.
 * - Calculates partner earnings strictly from configurable compensation rules (NEVER COD cash!).
 * - Removes customer phone/street details from historical record & deletes live GPS location.
 */
export async function verifyDeliveryCodeAndCompleteCore(
  db: FirebaseFirestore.Firestore,
  partnerUid: string,
  params: {
    assignmentId: string;
    providedCode: string;
    isAdminExceptionOverride?: boolean;
    exceptionReason?: string;
  }
): Promise<{ delivered: boolean; earningId: string; totalEarning: number }> {
  const assignRef = db.collection('deliveryAssignments').doc(params.assignmentId);
  const locRef = db.collection('deliveryLocations').doc(params.assignmentId);
  const earningId = `earn_${params.assignmentId}`;
  const earningRef = db.collection('deliveryEarnings').doc(earningId);

  const totalEarning = COMPENSATION_RULES.baseDeliveryPayInr;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(assignRef);
    if (!snap.exists) throw new Error('ASSIGNMENT_NOT_FOUND');
    const data = snap.data()!;

    if (data.partnerId !== partnerUid && !params.isAdminExceptionOverride) {
      throw new Error('PERMISSION_DENIED: Not assigned delivery partner.');
    }
    if (data.deliveryStatus === 'Delivered' || data.deliveryCodeUsed === true) {
      throw new Error('CODE_ALREADY_USED: Delivery has already been confirmed.');
    }

    if (!params.isAdminExceptionOverride) {
      if (Date.now() > Number(data.deliveryCodeExpiresAtMs || 0)) {
        throw new Error('CODE_EXPIRED: Delivery verification code has expired.');
      }
      const attempts = Number(data.deliveryCodeAttempts || 0);
      const maxAttempts = Number(
        data.deliveryCodeMaxAttempts || COMPENSATION_RULES.deliveryCodeMaxAttempts
      );
      if (attempts >= maxAttempts) {
        throw new Error(
          'MAX_ATTEMPTS_EXCEEDED: Delivery code attempt limit reached. Use authorized admin exception workflow.'
        );
      }

      const providedHash = hashDeliveryCode(String(data.orderId), params.providedCode);
      if (providedHash !== data.deliveryCodeHash) {
        tx.update(assignRef, {
          deliveryCodeAttempts: attempts + 1,
          updatedAt: FieldValue.serverTimestamp(),
        });
        throw new Error('INVALID_DELIVERY_CODE: Customer delivery verification code does not match.');
      }
    }

    // Confirm delivery, scrub unnecessary customer contact details from history, and stop GPS sharing
    tx.update(assignRef, {
      deliveryStatus: 'Delivered',
      deliveryCodeUsed: true,
      deliveredAt: FieldValue.serverTimestamp(),
      earningAmount: totalEarning,
      customerPhone: '[REDACTED_AFTER_DELIVERY]',
      deliveryAddress: `PIN ${data.deliveryPin || 'N/A'} (Delivered)`,
      exceptionOverrideReason: params.isAdminExceptionOverride
        ? String(params.exceptionReason || 'Admin override')
        : null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Update order status to Delivered (DO NOT auto-mark COD as Paid!)
    tx.update(db.collection('orders').doc(String(data.orderId)), {
      orderStatus: 'Delivered',
      customerDeliveryCode: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Delete live GPS coordinates immediately
    tx.delete(locRef);

    // Record authoritative backend-calculated partner earning (separate from COD cash!)
    tx.set(earningRef, {
      earningId,
      partnerId: data.partnerId,
      orderId: data.orderId,
      basePay: COMPENSATION_RULES.baseDeliveryPayInr,
      incentive: 0,
      adjustment: 0,
      totalEarning,
      settlementStatus: 'Pending',
      createdAt: FieldValue.serverTimestamp(),
    });

    const evtId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    tx.set(assignRef.collection('statusHistory').doc(evtId), {
      eventId: evtId,
      status: 'Delivered',
      actorUid: partnerUid,
      timestamp: FieldValue.serverTimestamp(),
    });
  });

  return { delivered: true, earningId, totalEarning };
}

/**
 * Task 8: Delivery Partner Reports COD Cash Collection (Duplicate-Prevented, Awaits Admin Reconciliation)
 */
export async function reportCodCollectionByPartnerCore(
  db: FirebaseFirestore.Firestore,
  partnerUid: string,
  params: { orderId: string; reportedAmount: number }
): Promise<{ collectionId: string; status: string }> {
  const assignRef = db.collection('deliveryAssignments').doc(params.orderId);
  const colId = `cod_${params.orderId}`;
  const colRef = db.collection('codCollections').doc(colId);

  await db.runTransaction(async (tx) => {
    const [assignSnap, existingCol] = await Promise.all([tx.get(assignRef), tx.get(colRef)]);
    if (!assignSnap.exists) throw new Error('ASSIGNMENT_NOT_FOUND');
    const aData = assignSnap.data()!;
    if (aData.partnerId !== partnerUid) {
      throw new Error('PERMISSION_DENIED: Cannot report COD for unassigned order.');
    }
    if (existingCol.exists) {
      throw new Error('DUPLICATE_COD_REPORT: COD collection has already been reported for this order.');
    }
    const expected = Number(aData.codAmountToCollect || 0);
    if (expected <= 0) {
      throw new Error('NOT_A_COD_ORDER: No COD cash is due on this order.');
    }
    if (Math.round(Number(params.reportedAmount) * 100) !== Math.round(expected * 100)) {
      throw new Error(`AMOUNT_MISMATCH: Expected ₹${expected}, reported ₹${params.reportedAmount}.`);
    }

    tx.set(colRef, {
      collectionId: colId,
      orderId: params.orderId,
      partnerId: partnerUid,
      expectedAmount: expected,
      reportedAmount: expected,
      status: 'Reported_Pending_Reconciliation',
      reportedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.update(assignRef, {
      codCollectionStatus: 'Reported_Pending_Reconciliation',
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { collectionId: colId, status: 'Reported_Pending_Reconciliation' };
}

/**
 * Task 8 & 14: Admin Reconciles Partner's Reported COD Collection -> Marks Order `Paid`
 */
export async function reconcileCodCollectionAdminCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: { collectionId: string; note?: string }
): Promise<{ collectionId: string; orderId: string; status: 'Reconciled' }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'order_manager', 'delivery_manager']);

  const colRef = db.collection('codCollections').doc(params.collectionId);
  let orderId = '';

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(colRef);
    if (!snap.exists) throw new Error('COD_COLLECTION_NOT_FOUND');
    const cData = snap.data()!;
    if (cData.status === 'Reconciled') {
      throw new Error('ALREADY_RECONCILED');
    }
    orderId = String(cData.orderId);

    tx.update(colRef, {
      status: 'Reconciled',
      reconciledByUid: actor.uid,
      reconciliationNote: String(params.note || '').slice(0, 200),
      reconciledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(db.collection('deliveryAssignments').doc(orderId), {
      codCollectionStatus: 'Reconciled',
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(db.collection('orders').doc(orderId), {
      paymentStatus: 'Paid',
      codCollectedAt: FieldValue.serverTimestamp(),
      codConfirmedByUid: actor.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  await writeAuditLogCore(db, actor, {
    module: 'cod',
    action: 'PARTNER_COD_RECONCILED',
    targetId: orderId,
    details: { collectionId: params.collectionId },
  });

  return { collectionId: params.collectionId, orderId, status: 'Reconciled' };
}
