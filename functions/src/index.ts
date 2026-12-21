import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { loadRazorpayServerConfig, redactSensitiveData } from './security';
import { RazorpayRestClient } from './razorpayClient';
import {
  createPaymentOrderCore,
  initiateRefundCore,
  processWebhookCore,
  verifyPaymentCore,
} from './paymentCore';
import {
  assignDeliveryPartnerCore,
  IMessagingSender,
  TrackingStatus,
  updateOrderStatusCore,
} from './trackingAndNotificationsCore';
import {
  adjustInventoryCore,
  AdminActor,
  AdminRole,
  confirmCodCollectionCore,
  setCustomerAccountStatusCore,
  transitionOrderStatusAdminCore,
  updateSupportTicketAdminCore,
} from './adminCore';
import {
  approveDeliveryPartnerCore,
  assignOrderToPartnerCore,
  DeliveryWorkflowStatus,
  publishDeliveryLocationCore,
  reconcileCodCollectionAdminCore,
  reportCodCollectionByPartnerCore,
  respondToAssignmentCore,
  transitionDeliveryStatusCore,
  verifyDeliveryCodeAndCompleteCore,
} from './deliveryPartnerCore';
import {
  PharmacistActor,
  recallMedicineBatchCore,
  reviewPrescriptionPharmacistCore,
  submitPrescriptionCore,
  validateAndReservePharmacyOrderCore,
} from './pharmacyCore';
import {
  deleteKitchenInventoryItemCore,
  evaluateBestCouponServerCore,
  getBudgetPreferenceCore,
  recordKitchenConsumptionCore,
  saveBudgetPreferenceCore,
  saveDietaryPreferencesCore,
  saveExpiryReminderPrefCore,
  upsertKitchenInventoryItemCore,
  validateSmartReorderCore,
} from './smartShoppingCore';

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const adminMessagingSender: IMessagingSender = {
  async sendMulticast({ tokens, title, body, channelId, data }) {
    const resp = await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title, body },
      data,
      android: {
        priority: 'high',
        notification: { channelId, visibility: 'private' },
      },
      apns: {
        payload: { aps: { sound: 'default' } },
      },
    });
    const invalidTokens: string[] = [];
    resp.responses.forEach((r, idx) => {
      if (
        !r.success &&
        (r.error?.code === 'messaging/registration-token-not-registered' ||
          r.error?.code === 'messaging/invalid-registration-token')
      ) {
        invalidTokens.push(tokens[idx]);
      }
    });
    return {
      successCount: resp.successCount,
      failureCount: resp.failureCount,
      invalidTokens,
    };
  },
};

/**
 * Callable Function: Create QuickMart Order + Razorpay Server Order (Test Mode)
 */
export const createPaymentOrder = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    const config = loadRazorpayServerConfig();
    const gateway = new RazorpayRestClient(config);
    return await createPaymentOrderCore(db, gateway, config, {
      userId: request.auth.uid,
      addressSnapshot: request.data?.addressSnapshot,
      couponCode: request.data?.couponCode || null,
      deliveryInstructions: request.data?.deliveryInstructions || '',
      paymentMethod: request.data?.paymentMethod || 'RAZORPAY',
      idempotencyKey: String(request.data?.idempotencyKey || ''),
      cartItemsOverride: request.data?.cartItemsOverride,
    });
  } catch (err: any) {
    console.error('[createPaymentOrder] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('failed-precondition', err?.message || 'Unable to create payment order.');
  }
});

/**
 * Callable Function: Server-Side HMAC SHA-256 + Razorpay Capture Verification
 */
export const verifyRazorpayPayment = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    const config = loadRazorpayServerConfig();
    const gateway = new RazorpayRestClient(config);
    return await verifyPaymentCore(db, gateway, config, {
      userId: request.auth.uid,
      orderId: String(request.data?.orderId || ''),
      paymentId: String(request.data?.paymentId || ''),
      razorpayPaymentId: String(request.data?.razorpayPaymentId || ''),
      razorpaySignature: String(request.data?.razorpaySignature || ''),
    });
  } catch (err: any) {
    console.error('[verifyRazorpayPayment] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('failed-precondition', err?.message || 'Payment verification failed.');
  }
});

/**
 * Callable Function: Fetch Authoritative Payment & Order Status (App Restart / Delayed Confirmation Reconciliation)
 */
export const getPaymentStatus = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  const paymentId = String(request.data?.paymentId || '');
  if (!paymentId) throw new HttpsError('invalid-argument', 'paymentId is required.');

  const pSnap = await db.collection('payments').doc(paymentId).get();
  if (!pSnap.exists) throw new HttpsError('not-found', 'Payment record not found.');
  const pData = pSnap.data()!;
  if (pData.userId !== request.auth.uid && request.auth.token?.admin !== true) {
    throw new HttpsError('permission-denied', 'Unauthorized payment access.');
  }

  const oSnap = await db.collection('orders').doc(String(pData.orderId)).get();
  return {
    paymentId: pData.paymentId,
    orderId: pData.orderId,
    paymentStatus: pData.paymentStatus,
    verificationStatus: pData.verificationStatus,
    refundStatus: pData.refundStatus,
    amountInPaise: pData.amountInPaise,
    currency: pData.currency,
    orderStatus: oSnap.exists ? oSnap.data()!.orderStatus : 'Pending',
  };
});

/**
 * HTTP Function: Secure Razorpay Webhook Receiver (Raw Body HMAC SHA-256 Verification)
 * Local emulator testing only — do not expose publicly until explicitly approved.
 */
export const razorpayWebhook = onRequest({ region: 'asia-south1' }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  try {
    const config = loadRazorpayServerConfig();
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const eventId = req.headers['x-razorpay-event-id']
      ? String(req.headers['x-razorpay-event-id'])
      : undefined;
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');

    const result = await processWebhookCore(db, config, {
      rawBody,
      providedSignature: signature,
      eventIdHeader: eventId,
    });
    res.status(200).json(result);
  } catch (err: any) {
    const msg = String(err?.message || '');
    const status = msg.includes('INVALID_WEBHOOK_SIGNATURE') ? 401 : 400;
    console.error('[razorpayWebhook] error:', redactSensitiveData({ status, message: msg }));
    res.status(status).json({ error: msg });
  }
});

/**
 * Callable Function: Authorized Admin Refund Initiation (Full / Partial)
 */
export const initiateRefund = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid || request.auth.token?.admin !== true) {
    throw new HttpsError('permission-denied', 'Only administrators may initiate refunds.');
  }
  try {
    const config = loadRazorpayServerConfig();
    const gateway = new RazorpayRestClient(config);
    return await initiateRefundCore(db, gateway, {
      isAdminCaller: true,
      paymentId: String(request.data?.paymentId || ''),
      amountInPaise: request.data?.amountInPaise,
      reason: String(request.data?.reason || 'Admin initiated refund'),
      restoreInventory: request.data?.restoreInventory !== false,
    });
  } catch (err: any) {
    console.error('[initiateRefund] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('failed-precondition', err?.message || 'Refund initiation failed.');
  }
});

/**
 * Callable Function: Authorized Order Status Update + Automatic Notification (Phase 8 — Tasks 2 & 5)
 */
export const updateOrderStatus = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  try {
    return await updateOrderStatusCore(db, adminMessagingSender, {
      callerUid: request.auth.uid,
      isAdminCaller: request.auth.token?.admin === true,
      orderId: String(request.data?.orderId || ''),
      newStatus: request.data?.newStatus as TrackingStatus,
      note: request.data?.note ? String(request.data.note) : '',
      estimatedDeliveryTime: request.data?.estimatedDeliveryTime,
    });
  } catch (err: any) {
    console.error('[updateOrderStatus] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('permission-denied', err?.message || 'Unable to update order status.');
  }
});

/**
 * Callable Function: Authorized Delivery Partner Assignment (Phase 8 — Task 8)
 */
export const assignDeliveryPartner = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid || request.auth.token?.admin !== true) {
    throw new HttpsError('permission-denied', 'Only administrators can assign delivery partners.');
  }
  try {
    return await assignDeliveryPartnerCore(db, adminMessagingSender, {
      isAdminCaller: true,
      orderId: String(request.data?.orderId || ''),
      partnerId: String(request.data?.partnerId || ''),
      estimatedDeliveryTime: request.data?.estimatedDeliveryTime || null,
    });
  } catch (err: any) {
    console.error('[assignDeliveryPartner] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('failed-precondition', err?.message || 'Partner assignment failed.');
  }
});

const extractAdminActor = (auth: any): AdminActor => {
  if (!auth?.uid || auth.token?.admin !== true) {
    throw new HttpsError('permission-denied', 'Administrator custom claim is required.');
  }
  return {
    uid: auth.uid,
    email: String(auth.token?.email || ''),
    role: (auth.token?.role || 'super_admin') as AdminRole,
  };
};

export const adminAdjustInventory = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await adjustInventoryCore(db, actor, {
      productId: String(request.data?.productId || ''),
      delta: Number(request.data?.delta || 0),
      reason: String(request.data?.reason || ''),
      lowStockThreshold: request.data?.lowStockThreshold,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Inventory adjustment failed.');
  }
});

export const adminTransitionOrderStatus = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await transitionOrderStatusAdminCore(db, actor, {
      orderId: String(request.data?.orderId || ''),
      nextStatus: String(request.data?.nextStatus || ''),
      note: request.data?.note ? String(request.data.note) : '',
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Order status transition failed.');
  }
});

export const adminConfirmCodCollection = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await confirmCodCollectionCore(db, actor, {
      orderId: String(request.data?.orderId || ''),
      collectedAmount: Number(request.data?.collectedAmount || 0),
      collectedByPartnerId: request.data?.collectedByPartnerId,
      reconciliationNote: request.data?.reconciliationNote,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'COD confirmation failed.');
  }
});

export const adminSetCustomerAccountStatus = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await setCustomerAccountStatusCore(db, actor, {
      customerUid: String(request.data?.customerUid || ''),
      suspended: Boolean(request.data?.suspended),
      reason: String(request.data?.reason || ''),
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Account update failed.');
  }
});

export const adminUpdateSupportTicket = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await updateSupportTicketAdminCore(db, actor, {
      ticketId: String(request.data?.ticketId || ''),
      status: request.data?.status,
      assignedTo: request.data?.assignedTo,
      adminResponse: request.data?.adminResponse,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Ticket update failed.');
  }
});

// Phase 10: Delivery Partner Callable Functions
const requirePartnerUid = (auth: any): string => {
  if (!auth?.uid || auth.token?.deliveryPartner !== true) {
    throw new HttpsError('permission-denied', 'Approved delivery partner claim is required.');
  }
  return String(auth.uid);
};

export const adminApproveDeliveryPartner = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await approveDeliveryPartnerCore(db, actor, {
      partnerId: String(request.data?.partnerId || ''),
      approvalStatus: request.data?.approvalStatus,
      name: request.data?.name,
      approvedContact: request.data?.approvedContact,
      vehicleNumber: request.data?.vehicleNumber,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Partner approval failed.');
  }
});

export const adminAssignOrderToPartner = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    const res = await assignOrderToPartnerCore(db, actor, {
      orderId: String(request.data?.orderId || ''),
      partnerId: String(request.data?.partnerId || ''),
      pickupStoreName: request.data?.pickupStoreName,
      pickupAddress: request.data?.pickupAddress,
    });
    // Never return customerDeliveryCode in admin response logs
    return { assignmentId: res.assignmentId, orderId: res.orderId, partnerId: res.partnerId };
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Assignment failed.');
  }
});

export const partnerRespondToAssignment = onCall({ region: 'asia-south1' }, async (request) => {
  const uid = requirePartnerUid(request.auth);
  try {
    return await respondToAssignmentCore(db, uid, {
      assignmentId: String(request.data?.assignmentId || ''),
      accept: Boolean(request.data?.accept),
      rejectionReason: request.data?.rejectionReason,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Unable to respond to assignment.');
  }
});

export const partnerTransitionDeliveryStatus = onCall({ region: 'asia-south1' }, async (request) => {
  const uid = requirePartnerUid(request.auth);
  try {
    return await transitionDeliveryStatusCore(db, uid, {
      assignmentId: String(request.data?.assignmentId || ''),
      nextStatus: request.data?.nextStatus as DeliveryWorkflowStatus,
      note: request.data?.note,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Status update failed.');
  }
});

export const partnerPublishLocation = onCall({ region: 'asia-south1' }, async (request) => {
  const uid = requirePartnerUid(request.auth);
  try {
    return await publishDeliveryLocationCore(db, uid, {
      assignmentId: String(request.data?.assignmentId || ''),
      latitude: Number(request.data?.latitude),
      longitude: Number(request.data?.longitude),
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Location update failed.');
  }
});

export const partnerVerifyDeliveryCode = onCall({ region: 'asia-south1' }, async (request) => {
  const uid = requirePartnerUid(request.auth);
  try {
    return await verifyDeliveryCodeAndCompleteCore(db, uid, {
      assignmentId: String(request.data?.assignmentId || ''),
      providedCode: String(request.data?.providedCode || ''),
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Delivery confirmation failed.');
  }
});

export const partnerReportCodCollection = onCall({ region: 'asia-south1' }, async (request) => {
  const uid = requirePartnerUid(request.auth);
  try {
    return await reportCodCollectionByPartnerCore(db, uid, {
      orderId: String(request.data?.orderId || ''),
      reportedAmount: Number(request.data?.reportedAmount || 0),
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'COD report failed.');
  }
});

export const adminReconcileCodCollection = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await reconcileCodCollectionAdminCore(db, actor, {
      collectionId: String(request.data?.collectionId || ''),
      note: request.data?.note,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'COD reconciliation failed.');
  }
});

// ============================================================================
// PHARMACY & HEALTHCARE MODULE CALLABLES
// ============================================================================

function requirePharmacistActor(auth: any): PharmacistActor {
  if (!auth?.uid || auth?.token?.pharmacist !== true) {
    throw new HttpsError(
      'permission-denied',
      'Authorized licensed pharmacist custom claim (pharmacist=true) is required.'
    );
  }
  return {
    uid: String(auth.uid),
    email: String(auth.token?.email || ''),
    isPharmacist: true,
    licenseNumber: String(auth.token?.pharmacistLicense || ''),
  };
}

export const submitCustomerPrescription = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await submitPrescriptionCore(db, request.auth.uid, {
      fileName: String(request.data?.fileName || ''),
      fileType: String(request.data?.fileType || ''),
      fileSizeBytes: Number(request.data?.fileSizeBytes || 0),
      protectedFixtureRef: String(request.data?.protectedFixtureRef || ''),
      linkedMedicineIds: Array.isArray(request.data?.linkedMedicineIds)
        ? request.data.linkedMedicineIds
        : [],
      notes: request.data?.notes,
    });
  } catch (err: any) {
    console.error('[submitCustomerPrescription] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('failed-precondition', err?.message || 'Prescription submission failed.');
  }
});

export const pharmacistReviewPrescription = onCall({ region: 'asia-south1' }, async (request) => {
  const pharmacist = requirePharmacistActor(request.auth);
  try {
    return await reviewPrescriptionPharmacistCore(db, pharmacist, {
      prescriptionId: String(request.data?.prescriptionId || ''),
      decision: request.data?.decision,
      rejectionReason: request.data?.rejectionReason,
      validDays: request.data?.validDays,
      approvedMedicineIds: request.data?.approvedMedicineIds,
    });
  } catch (err: any) {
    console.error('[pharmacistReviewPrescription] error:', redactSensitiveData({ message: err?.message }));
    throw new HttpsError('failed-precondition', err?.message || 'Prescription review failed.');
  }
});

export const validateAndReservePharmacyOrder = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await validateAndReservePharmacyOrderCore(db, {
      userId: request.auth.uid,
      items: Array.isArray(request.data?.items) ? request.data.items : [],
      postalCode: String(request.data?.postalCode || ''),
      prescriptionId: request.data?.prescriptionId || null,
      pharmacyId: request.data?.pharmacyId,
      allowDevSampleOrder: Boolean(request.data?.allowDevSampleOrder),
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Pharmacy validation failed.');
  }
});

export const adminRecallMedicineBatch = onCall({ region: 'asia-south1' }, async (request) => {
  const actor = extractAdminActor(request.auth);
  try {
    return await recallMedicineBatchCore(db, actor, {
      batchId: String(request.data?.batchId || ''),
      medicineId: String(request.data?.medicineId || ''),
      recallReason: String(request.data?.recallReason || ''),
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Batch recall failed.');
  }
});

// ============================================================
// PHASE 2 & PHASE 3: SMART SHOPPING & HOUSEHOLD BACKEND CALLABLES
// ============================================================

export const saveBudgetPreference = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await saveBudgetPreferenceCore(db, request.auth.uid, {
      budgetRupees: Number(request.data?.budgetRupees || 0),
      selectedCategories: request.data?.selectedCategories,
      householdSize: request.data?.householdSize,
      requiredProductIds: request.data?.requiredProductIds,
      preferredBrands: request.data?.preferredBrands,
    });
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Failed to save budget preference.');
  }
});

export const getBudgetPreference = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  return await getBudgetPreferenceCore(db, request.auth.uid);
});

export const upsertKitchenInventoryItem = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await upsertKitchenInventoryItemCore(db, request.auth.uid, request.data || {});
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Failed to save kitchen inventory item.');
  }
});

export const recordKitchenConsumption = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await recordKitchenConsumptionCore(db, request.auth.uid, {
      inventoryItemId: String(request.data?.inventoryItemId || ''),
      deltaQuantity: Number(request.data?.deltaQuantity || 0),
      reason: request.data?.reason || 'consumed',
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Failed to record stock update.');
  }
});

export const deleteKitchenInventoryItem = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await deleteKitchenInventoryItemCore(db, request.auth.uid, String(request.data?.itemId || ''));
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Failed to delete kitchen item.');
  }
});

export const saveExpiryReminderPreference = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await saveExpiryReminderPrefCore(db, request.auth.uid, {
      windowOption: request.data?.windowOption,
      customReminderDate: request.data?.customReminderDate,
    });
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Failed to save expiry reminder preference.');
  }
});

export const saveDietaryPreferences = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await saveDietaryPreferencesCore(db, request.auth.uid, {
      preferredCollections: request.data?.preferredCollections,
      avoidAllergens: request.data?.avoidAllergens,
    });
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Failed to save dietary preferences.');
  }
});

export const validateSmartReorder = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await validateSmartReorderCore(
      db,
      request.auth.uid,
      Array.isArray(request.data?.items) ? request.data.items : []
    );
  } catch (err: any) {
    throw new HttpsError('invalid-argument', err?.message || 'Smart reorder validation failed.');
  }
});

export const evaluateBestCoupon = onCall({ region: 'asia-south1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Customer authentication is required.');
  }
  try {
    return await evaluateBestCouponServerCore(db, request.auth.uid, {
      items: Array.isArray(request.data?.items) ? request.data.items : [],
      deliveryFeePaise: Number(request.data?.deliveryFeePaise || 0),
      handlingFeePaise: Number(request.data?.handlingFeePaise || 0),
      taxPaise: Number(request.data?.taxPaise || 0),
      paymentMethod: request.data?.paymentMethod,
    });
  } catch (err: any) {
    throw new HttpsError('failed-precondition', err?.message || 'Coupon evaluation failed.');
  }
});
