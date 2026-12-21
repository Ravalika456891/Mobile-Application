import { FieldValue } from 'firebase-admin/firestore';

export type OrderNotificationEventType =
  | 'order_placed'
  | 'payment_confirmed'
  | 'payment_failed'
  | 'order_confirmed'
  | 'order_preparing'
  | 'order_packed'
  | 'delivery_partner_assigned'
  | 'out_for_delivery'
  | 'order_delivered'
  | 'order_cancelled'
  | 'refund_initiated'
  | 'refund_completed';

export type TrackingStatus =
  | 'Order Placed'
  | 'Order Confirmed'
  | 'Preparing'
  | 'Packed'
  | 'Delivery Partner Assigned'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled';

export interface IMessagingSender {
  sendMulticast(payload: {
    tokens: string[];
    title: string;
    body: string;
    channelId: string;
    data: Record<string, string>;
  }): Promise<{ successCount: number; failureCount: number; invalidTokens: string[] }>;
}

// Privacy-safe lock-screen templates (no full address, phone, or sensitive payment info)
const NOTIFICATION_TEMPLATES: Record<
  OrderNotificationEventType,
  {
    category: 'order' | 'payment';
    channelId: string;
    title: string;
    body: (orderId: string) => string;
  }
> = {
  order_placed: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Order Placed',
    body: (id) => `Your QuickMart order #${id} has been received.`,
  },
  payment_confirmed: {
    category: 'payment',
    channelId: 'quickmart_payment_alerts',
    title: 'Payment Confirmed',
    body: (id) => `Payment for order #${id} has been verified.`,
  },
  payment_failed: {
    category: 'payment',
    channelId: 'quickmart_payment_alerts',
    title: 'Payment Failed',
    body: (id) => `Payment for order #${id} could not be completed. Tap to retry safely.`,
  },
  order_confirmed: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Order Confirmed',
    body: (id) => `Order #${id} is confirmed and queued for preparation.`,
  },
  order_preparing: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Preparing Your Order',
    body: (id) => `Fresh items for order #${id} are being picked and checked.`,
  },
  order_packed: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Order Packed',
    body: (id) => `Order #${id} is packed and ready for pickup.`,
  },
  delivery_partner_assigned: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Delivery Partner Assigned',
    body: (id) => `A delivery partner has been assigned to order #${id}.`,
  },
  out_for_delivery: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Out for Delivery',
    body: (id) => `Order #${id} is on the way. Tap to track live status.`,
  },
  order_delivered: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Order Delivered',
    body: (id) => `Order #${id} has been delivered. Rate your experience in QuickMart!`,
  },
  order_cancelled: {
    category: 'order',
    channelId: 'quickmart_order_updates',
    title: 'Order Cancelled',
    body: (id) => `Order #${id} has been cancelled.`,
  },
  refund_initiated: {
    category: 'payment',
    channelId: 'quickmart_payment_alerts',
    title: 'Refund Initiated',
    body: (id) => `A refund for order #${id} has been initiated.`,
  },
  refund_completed: {
    category: 'payment',
    channelId: 'quickmart_payment_alerts',
    title: 'Refund Completed',
    body: (id) => `Your refund for order #${id} has been confirmed by Razorpay.`,
  },
};

const STATUS_TO_EVENT: Record<TrackingStatus, OrderNotificationEventType> = {
  'Order Placed': 'order_placed',
  'Order Confirmed': 'order_confirmed',
  Preparing: 'order_preparing',
  Packed: 'order_packed',
  'Delivery Partner Assigned': 'delivery_partner_assigned',
  'Out for Delivery': 'out_for_delivery',
  Delivered: 'order_delivered',
  Cancelled: 'order_cancelled',
};

/**
 * Task 5: Trusted Backend Order/Payment Notification Dispatcher
 * - Deduplicates via deterministic `users/{uid}/notifications/notif_{orderId}_{eventType}`
 * - Sends FCM push to all registered devices under `users/{uid}/devices`
 * - Cleans up stale/invalid FCM tokens automatically
 */
export async function dispatchOrderNotificationCore(
  db: FirebaseFirestore.Firestore,
  sender: IMessagingSender,
  params: {
    userId: string;
    orderId: string;
    eventType: OrderNotificationEventType;
    dedupeSuffix?: string;
  }
): Promise<{ sent: boolean; duplicate: boolean; notificationId: string; deliveredDevices: number }> {
  const tpl = NOTIFICATION_TEMPLATES[params.eventType];
  if (!tpl) {
    throw new Error(`INVALID_EVENT_TYPE: Unsupported notification event "${params.eventType}".`);
  }

  const cleanOrder = params.orderId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const suffix = params.dedupeSuffix ? `_${params.dedupeSuffix.replace(/[^a-zA-Z0-9_-]/g, '_')}` : '';
  const notificationId = `notif_${cleanOrder}_${params.eventType}${suffix}`;
  const notifRef = db.collection('users').doc(params.userId).collection('notifications').doc(notificationId);

  const title = tpl.title;
  const body = tpl.body(params.orderId);

  // Atomic deduplication check
  const isDuplicate = await db.runTransaction(async (tx) => {
    const snap = await tx.get(notifRef);
    if (snap.exists) return true;
    tx.set(notifRef, {
      notificationId,
      userId: params.userId,
      category: tpl.category,
      eventType: params.eventType,
      title,
      body,
      orderId: params.orderId,
      isRead: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    return false;
  });

  if (isDuplicate) {
    return { sent: false, duplicate: true, notificationId, deliveredDevices: 0 };
  }

  // Fan-out to all active user devices
  const devicesSnap = await db.collection('users').doc(params.userId).collection('devices').get();
  const tokens: string[] = [];
  const docByToken = new Map<string, FirebaseFirestore.DocumentReference>();

  devicesSnap.forEach((d) => {
    const data = d.data() || {};
    if (data.notificationsEnabled !== false && typeof data.token === 'string' && data.token.length > 10) {
      tokens.push(data.token);
      docByToken.set(data.token, d.ref);
    }
  });

  if (tokens.length === 0) {
    return { sent: true, duplicate: false, notificationId, deliveredDevices: 0 };
  }

  const sendRes = await sender.sendMulticast({
    tokens,
    title,
    body,
    channelId: tpl.channelId,
    data: {
      type: params.eventType,
      category: tpl.category,
      orderId: params.orderId,
      notificationId,
    },
  });

  // Clean up invalid/expired FCM tokens automatically
  if (sendRes.invalidTokens.length > 0) {
    const batch = db.batch();
    for (const badToken of sendRes.invalidTokens) {
      const ref = docByToken.get(badToken);
      if (ref) batch.delete(ref);
    }
    await batch.commit();
  }

  return {
    sent: true,
    duplicate: false,
    notificationId,
    deliveredDevices: sendRes.successCount,
  };
}

/**
 * Task 2 & 7: Authorized Order Status Update + Immutable `orders/{orderId}/statusHistory/{eventId}`
 */
export async function updateOrderStatusCore(
  db: FirebaseFirestore.Firestore,
  sender: IMessagingSender,
  params: {
    callerUid: string;
    isAdminCaller: boolean;
    orderId: string;
    newStatus: TrackingStatus;
    note?: string;
    estimatedDeliveryTime?: string | null;
  }
): Promise<{ updated: boolean; eventId: string; notificationId: string }> {
  const orderRef = db.collection('orders').doc(params.orderId);
  const assignRef = db.collection('deliveryAssignments').doc(params.orderId);

  const [orderSnap, assignSnap] = await Promise.all([orderRef.get(), assignRef.get()]);
  if (!orderSnap.exists) {
    throw new Error(`ORDER_NOT_FOUND: Order "${params.orderId}" does not exist.`);
  }
  const orderData = orderSnap.data()!;

  const isAssignedPartner =
    assignSnap.exists && assignSnap.data()?.partnerId === params.callerUid;

  if (!params.isAdminCaller && !isAssignedPartner) {
    throw new Error(
      'PERMISSION_DENIED: Only authorized administrators or assigned delivery partners can update order status.'
    );
  }

  const eventId = `evt_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const historyRef = orderRef.collection('statusHistory').doc(eventId);

  const batch = db.batch();
  const orderPatch: Record<string, unknown> = {
    orderStatus: params.newStatus,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (params.estimatedDeliveryTime !== undefined) {
    orderPatch.estimatedDeliveryTime = params.estimatedDeliveryTime;
  }
  batch.update(orderRef, orderPatch);

  batch.set(historyRef, {
    eventId,
    orderId: params.orderId,
    status: params.newStatus,
    note: String(params.note || '').slice(0, 250),
    updatedByRole: params.isAdminCaller ? 'admin' : 'delivery_partner',
    timestamp: FieldValue.serverTimestamp(),
  });

  if (assignSnap.exists) {
    const assignPatch: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.newStatus === 'Out for Delivery') {
      assignPatch.pickupStatus = 'Picked Up';
      assignPatch.deliveryStatus = 'Out for Delivery';
    } else if (params.newStatus === 'Delivered') {
      assignPatch.pickupStatus = 'Picked Up';
      assignPatch.deliveryStatus = 'Delivered';
      assignPatch.deliveredAt = FieldValue.serverTimestamp();
      // Clear partner coordinates on delivery completion (Task 9 privacy)
      assignPatch.partnerLatitude = null;
      assignPatch.partnerLongitude = null;
    } else if (params.newStatus === 'Cancelled') {
      assignPatch.deliveryStatus = 'Cancelled';
      assignPatch.partnerLatitude = null;
      assignPatch.partnerLongitude = null;
    }
    batch.update(assignRef, assignPatch);
  }

  await batch.commit();

  const notifRes = await dispatchOrderNotificationCore(db, sender, {
    userId: String(orderData.userId),
    orderId: params.orderId,
    eventType: STATUS_TO_EVENT[params.newStatus],
  });

  return { updated: true, eventId, notificationId: notifRes.notificationId };
}

/**
 * Task 8: Authorized Delivery Partner Assignment (`deliveryPartners` -> `deliveryAssignments`)
 */
export async function assignDeliveryPartnerCore(
  db: FirebaseFirestore.Firestore,
  sender: IMessagingSender,
  params: {
    isAdminCaller: boolean;
    orderId: string;
    partnerId: string;
    estimatedDeliveryTime?: string | null;
  }
): Promise<{ assignmentId: string; partnerName: string }> {
  if (!params.isAdminCaller) {
    throw new Error('PERMISSION_DENIED: Only administrators may assign delivery partners.');
  }

  const [orderSnap, partnerSnap] = await Promise.all([
    db.collection('orders').doc(params.orderId).get(),
    db.collection('deliveryPartners').doc(params.partnerId).get(),
  ]);

  if (!orderSnap.exists) throw new Error('ORDER_NOT_FOUND');
  if (!partnerSnap.exists) throw new Error('DELIVERY_PARTNER_NOT_FOUND');

  const orderData = orderSnap.data()!;
  const partnerData = partnerSnap.data()!;
  if (partnerData.isActive === false) {
    throw new Error('PARTNER_INACTIVE: Selected delivery partner is not active.');
  }

  const assignmentId = params.orderId;
  await db.collection('deliveryAssignments').doc(assignmentId).set({
    assignmentId,
    orderId: params.orderId,
    userId: String(orderData.userId),
    partnerId: params.partnerId,
    partnerName: String(partnerData.name || 'Delivery Partner'),
    approvedContact: String(partnerData.approvedContact || ''),
    pickupStatus: 'Pending',
    deliveryStatus: 'Assigned',
    estimatedDeliveryTime: params.estimatedDeliveryTime || null,
    partnerLatitude: null,
    partnerLongitude: null,
    locationUpdatedAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await updateOrderStatusCore(db, sender, {
    callerUid: 'admin',
    isAdminCaller: true,
    orderId: params.orderId,
    newStatus: 'Delivery Partner Assigned',
    note: `Assigned to ${partnerData.name}`,
    estimatedDeliveryTime: params.estimatedDeliveryTime || null,
  });

  return { assignmentId, partnerName: String(partnerData.name || 'Delivery Partner') };
}
