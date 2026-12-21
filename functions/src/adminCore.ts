import { FieldValue } from 'firebase-admin/firestore';

export type AdminRole =
  | 'super_admin'
  | 'store_manager'
  | 'inventory_manager'
  | 'order_manager'
  | 'customer_support'
  | 'delivery_manager';

export interface AdminActor {
  uid: string;
  email: string;
  role: AdminRole;
}

const VALID_ORDER_TRANSITIONS: Record<string, string[]> = {
  Pending: ['Confirmed', 'Order Confirmed', 'Cancelled'],
  'Order Placed': ['Confirmed', 'Order Confirmed', 'Cancelled'],
  Confirmed: ['Preparing', 'Cancelled'],
  'Order Confirmed': ['Preparing', 'Cancelled'],
  Preparing: ['Packed', 'Cancelled'],
  Packed: ['Delivery Partner Assigned', 'Out for Delivery', 'Cancelled'],
  'Delivery Partner Assigned': ['Out for Delivery', 'Cancelled'],
  'Out for Delivery': ['Delivered', 'Cancelled'],
  Delivered: [],
  Cancelled: [],
};

export function assertAdminRole(actor: AdminActor | null | undefined, allowed: AdminRole[]): void {
  if (!actor || !actor.uid || !allowed.includes(actor.role)) {
    throw new Error(
      `PERMISSION_DENIED: Role "${actor?.role || 'none'}" is not authorized for this operation.`
    );
  }
}

/**
 * Immutable administrator audit log entry (`auditLogs/{logId}`)
 */
export async function writeAuditLogCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    module: string;
    action: string;
    targetId: string;
    details: Record<string, unknown>;
  }
): Promise<string> {
  const logId = `aud_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  await db.collection('auditLogs').doc(logId).set({
    logId,
    adminUid: actor.uid,
    adminEmail: actor.email,
    adminRole: actor.role,
    module: params.module,
    action: params.action,
    targetId: params.targetId,
    details: params.details,
    createdAt: FieldValue.serverTimestamp(),
  });
  return logId;
}

/**
 * Task 6: Transactional Inventory Adjustment (prevents negative inventory + records movement & audit log)
 */
export async function adjustInventoryCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    productId: string;
    delta: number;
    reason: string;
    lowStockThreshold?: number;
  }
): Promise<{ previousStock: number; newStock: number; transactionId: string }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'inventory_manager']);
  const delta = Math.trunc(Number(params.delta));
  const cleanReason = String(params.reason || '').trim();
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error('INVALID_ARGUMENT: Stock adjustment delta must be a non-zero integer.');
  }
  if (cleanReason.length < 3) {
    throw new Error('INVALID_ARGUMENT: A clear reason is required for every stock adjustment.');
  }

  const prodRef = db.collection('products').doc(params.productId);
  const transactionId = `inv_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const txDocRef = db.collection('inventoryTransactions').doc(transactionId);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(prodRef);
    if (!snap.exists) {
      throw new Error(`PRODUCT_NOT_FOUND: Product "${params.productId}" does not exist.`);
    }
    const pData = snap.data()!;
    const currentStock = Math.floor(Number(pData.stock ?? pData.stockCount ?? 0));
    const nextStock = currentStock + delta;
    if (nextStock < 0) {
      throw new Error(
        `NEGATIVE_INVENTORY_PREVENTED: Cannot reduce stock below 0 (current: ${currentStock}, delta: ${delta}).`
      );
    }

    const updatePayload: Record<string, unknown> = {
      stock: nextStock,
      stockCount: nextStock,
      inStock: nextStock > 0,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (typeof params.lowStockThreshold === 'number' && params.lowStockThreshold >= 0) {
      updatePayload.lowStockThreshold = Math.floor(params.lowStockThreshold);
    }

    tx.update(prodRef, updatePayload);
    tx.set(txDocRef, {
      transactionId,
      productId: params.productId,
      productName: String(pData.name || params.productId),
      previousStock: currentStock,
      delta,
      newStock: nextStock,
      reason: cleanReason.slice(0, 250),
      adminUid: actor.uid,
      adminEmail: actor.email,
      adminRole: actor.role,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { previousStock: currentStock, newStock: nextStock };
  });

  await writeAuditLogCore(db, actor, {
    module: 'inventory',
    action: 'STOCK_ADJUSTMENT',
    targetId: params.productId,
    details: {
      transactionId,
      previousStock: result.previousStock,
      delta,
      newStock: result.newStock,
      reason: cleanReason,
    },
  });

  return { ...result, transactionId };
}

/**
 * Task 7: Validated Admin Order Status Transition + Status History + Audit Log
 */
export async function transitionOrderStatusAdminCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    orderId: string;
    nextStatus: string;
    note?: string;
  }
): Promise<{ previousStatus: string; nextStatus: string; eventId: string }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'order_manager', 'delivery_manager']);

  const orderRef = db.collection('orders').doc(params.orderId);
  const eventId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const historyRef = orderRef.collection('statusHistory').doc(eventId);

  const prevStatus = await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new Error(`ORDER_NOT_FOUND: "${params.orderId}"`);
    const current = String(snap.data()!.orderStatus || 'Pending');
    const allowedNext = VALID_ORDER_TRANSITIONS[current] || [];
    if (!allowedNext.includes(params.nextStatus)) {
      throw new Error(
        `INVALID_STATUS_TRANSITION: Cannot transition order from "${current}" to "${params.nextStatus}".`
      );
    }

    // Do NOT automatically mark COD order as paid on delivery! (Task 8 safeguard)
    tx.update(orderRef, {
      orderStatus: params.nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(historyRef, {
      eventId,
      orderId: params.orderId,
      status: params.nextStatus,
      note: String(params.note || `Updated by ${actor.role}`).slice(0, 250),
      updatedByRole: 'admin',
      adminUid: actor.uid,
      timestamp: FieldValue.serverTimestamp(),
    });
    return current;
  });

  await writeAuditLogCore(db, actor, {
    module: 'orders',
    action: 'ORDER_STATUS_TRANSITION',
    targetId: params.orderId,
    details: { previousStatus: prevStatus, nextStatus: params.nextStatus, note: params.note || '' },
  });

  return { previousStatus: prevStatus, nextStatus: params.nextStatus, eventId };
}

/**
 * Task 8: Authorized Cash on Delivery (COD) Payment Collection Confirmation
 * - Never auto-marks orders as paid on creation or delivery.
 * - Requires explicit authorized confirmation + records audit trail.
 */
export async function confirmCodCollectionCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    orderId: string;
    collectedAmount: number;
    collectedByPartnerId?: string;
    reconciliationNote?: string;
  }
): Promise<{ confirmed: boolean; orderId: string; collectedAmount: number }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'order_manager', 'delivery_manager']);

  const orderRef = db.collection('orders').doc(params.orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new Error(`ORDER_NOT_FOUND: "${params.orderId}"`);
    const oData = snap.data()!;
    const method = String(oData.paymentMethod || '').toUpperCase();
    if (!method.includes('COD') && !method.includes('CASH')) {
      throw new Error('INVALID_PAYMENT_METHOD: Order is not a Cash on Delivery order.');
    }
    if (oData.paymentStatus === 'Paid' || oData.paymentStatus === 'Captured') {
      throw new Error('ALREADY_COLLECTED: COD payment for this order has already been confirmed.');
    }
    const expectedAmount = Number(oData.totalAmount ?? oData.total ?? 0);
    if (Math.round(Number(params.collectedAmount) * 100) !== Math.round(expectedAmount * 100)) {
      throw new Error(
        `AMOUNT_MISMATCH: Collected ₹${params.collectedAmount} does not match expected ₹${expectedAmount}.`
      );
    }

    tx.update(orderRef, {
      paymentStatus: 'Paid',
      codCollectedAt: FieldValue.serverTimestamp(),
      codConfirmedByUid: actor.uid,
      codCollectedByPartnerId: params.collectedByPartnerId || null,
      codReconciliationNote: String(params.reconciliationNote || '').slice(0, 250),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  await writeAuditLogCore(db, actor, {
    module: 'cod',
    action: 'COD_COLLECTION_CONFIRMED',
    targetId: params.orderId,
    details: {
      collectedAmount: params.collectedAmount,
      collectedByPartnerId: params.collectedByPartnerId || null,
      reconciliationNote: params.reconciliationNote || '',
    },
  });

  return { confirmed: true, orderId: params.orderId, collectedAmount: params.collectedAmount };
}

/**
 * Task 9: Authorized Customer Account Suspension / Reactivation
 */
export async function setCustomerAccountStatusCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    customerUid: string;
    suspended: boolean;
    reason: string;
  }
): Promise<{ customerUid: string; accountStatus: 'Active' | 'Suspended' }> {
  assertAdminRole(actor, ['super_admin', 'store_manager']);
  const nextStatus = params.suspended ? 'Suspended' : 'Active';

  await db.collection('users').doc(params.customerUid).set(
    {
      accountStatus: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeAuditLogCore(db, actor, {
    module: 'customers',
    action: params.suspended ? 'CUSTOMER_SUSPENDED' : 'CUSTOMER_REACTIVATED',
    targetId: params.customerUid,
    details: { reason: String(params.reason || '').slice(0, 250), accountStatus: nextStatus },
  });

  return { customerUid: params.customerUid, accountStatus: nextStatus };
}

/**
 * Task 13: Support Ticket Update (Open / In Progress / Resolved / Closed) — never auto-approves refunds
 */
export async function updateSupportTicketAdminCore(
  db: FirebaseFirestore.Firestore,
  actor: AdminActor,
  params: {
    ticketId: string;
    status: 'Open' | 'In Progress' | 'Resolved' | 'Closed';
    assignedTo?: string;
    adminResponse?: string;
  }
): Promise<{ ticketId: string; status: string }> {
  assertAdminRole(actor, ['super_admin', 'store_manager', 'customer_support']);
  const allowedStatuses = ['Open', 'In Progress', 'Resolved', 'Closed'];
  if (!allowedStatuses.includes(params.status)) {
    throw new Error(`INVALID_TICKET_STATUS: "${params.status}"`);
  }

  const ref = db.collection('supportTickets').doc(params.ticketId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error(`TICKET_NOT_FOUND: "${params.ticketId}"`);

  const patch: Record<string, unknown> = {
    status: params.status,
    autoRefundApproved: false,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (params.assignedTo !== undefined) patch.assignedTo = params.assignedTo;
  if (params.adminResponse && params.adminResponse.trim()) {
    patch.lastAdminResponse = params.adminResponse.trim().slice(0, 1000);
    patch.responses = FieldValue.arrayUnion({
      adminEmail: actor.email,
      message: params.adminResponse.trim().slice(0, 1000),
      createdAt: new Date().toISOString(),
    });
  }

  await ref.update(patch);

  await writeAuditLogCore(db, actor, {
    module: 'support',
    action: 'TICKET_UPDATED',
    targetId: params.ticketId,
    details: { status: params.status, assignedTo: params.assignedTo || null },
  });

  return { ticketId: params.ticketId, status: params.status };
}
