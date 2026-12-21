/**
 * QuickMart Real-Time Order Tracking & Optional GPS Module (Phase 8 — Tasks 2, 3, 8, 9)
 *
 * - Real-time Firestore listeners on `orders/{orderId}`, `orders/{orderId}/statusHistory`,
 *   and `deliveryAssignments/{orderId}`.
 * - Handles loading, offline (`fromCache`), and error states gracefully.
 * - Optional GPS module is DISABLED by default (`GPS_TRACKING_ENABLED = false`) until a
 *   real delivery partner app exists; NEVER generates fake coordinates or uses paid maps.
 * - Automatically terminates location access once order is Delivered or Cancelled.
 */

import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import {
  DeliveryLocationSnapshot,
  DeliveryPartnerAssignment,
  OrderStatusEvent,
  TrackingOrderStatus,
} from '../types';

// Keep GPS tracking explicitly disabled until a real authorized delivery partner app is connected (Task 9)
export const GPS_TRACKING_ENABLED = false;
const GPS_STALE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

export const TRACKING_TIMELINE_STEPS: {
  status: TrackingOrderStatus;
  title: string;
  subtitle: string;
  icon: string;
}[] = [
  {
    status: 'Order Placed',
    title: 'Order Placed',
    subtitle: 'Your order has been received by QuickMart',
    icon: 'cube',
  },
  {
    status: 'Order Confirmed',
    title: 'Order Confirmed',
    subtitle: 'Store has verified items and confirmed your order',
    icon: 'checkmark-circle',
  },
  {
    status: 'Picking',
    title: 'Picking Products',
    subtitle: 'Warehouse staff are selecting verified fresh items',
    icon: 'sparkles',
  },
  {
    status: 'Packing',
    title: 'Packing Completed',
    subtitle: 'Items are sealed and quality checked',
    icon: 'gift',
  },
  {
    status: 'Ready for Dispatch',
    title: 'Ready for Dispatch',
    subtitle: 'Assigned to pickup bay for courier handoff',
    icon: 'person',
  },
  {
    status: 'Out for Delivery',
    title: 'Out for Delivery',
    subtitle: 'Your order is on the way to your delivery address',
    icon: 'bicycle',
  },
  {
    status: 'Delivered',
    title: 'Delivered',
    subtitle: 'Order delivered to your address',
    icon: 'checkmark-circle',
  },
];

export const normalizeTrackingStatus = (raw?: string | null): TrackingOrderStatus => {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'ORDER PLACED' || s === 'PENDING' || s === 'PLACED') return 'Order Placed';
  if (s === 'AWAITING PAYMENT' || s === 'AWAITING_PAYMENT') return 'Awaiting Payment';
  if (s === 'ORDER CONFIRMED' || s === 'CONFIRMED') return 'Order Confirmed';
  if (s === 'PICKING' || s === 'PREPARING') return 'Picking';
  if (s === 'PACKING' || s === 'PACKED') return 'Packing';
  if (s === 'READY FOR DISPATCH' || s === 'READY_FOR_DISPATCH' || s === 'DELIVERY PARTNER ASSIGNED' || s === 'RIDER_ASSIGNED') {
    return 'Ready for Dispatch';
  }
  if (s === 'OUT FOR DELIVERY' || s === 'OUT_FOR_DELIVERY' || s === 'ARRIVING') {
    return 'Out for Delivery';
  }
  if (s === 'DELIVERED') return 'Delivered';
  if (s === 'DELIVERY FAILED' || s === 'DELIVERY_FAILED') return 'Delivery Failed';
  if (s === 'PARTIALLY FULFILLED' || s === 'PARTIALLY_FULFILLED') return 'Partially Fulfilled';
  if (s === 'CANCELLATION REQUESTED' || s === 'CANCELLATION_REQUESTED') {
    return 'Cancellation Requested';
  }
  if (s === 'CANCELLED') return 'Cancelled';
  return 'Order Placed';
};

const toIso = (val: any): string => {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return '';
    }
  }
  return '';
};

export interface LiveOrderTrackingState {
  loading: boolean;
  isOfflineCache: boolean;
  error: string | null;
  orderStatus: TrackingOrderStatus;
  paymentStatus: string;
  estimatedDeliveryTime: string | null;
  customerDeliveryCode: string | null;
  statusHistory: OrderStatusEvent[];
  assignment: DeliveryPartnerAssignment | null;
}

/**
 * Subscribe to real-time updates for a specific customer order, its immutable `statusHistory`,
 * and its authorized `deliveryAssignments` document.
 */
export const subscribeToOrderTracking = (
  orderId: string,
  fallbackStatus: string,
  fallbackPaymentStatus: string,
  onUpdate: (state: LiveOrderTrackingState) => void
): (() => void) => {
  const db = getFirebaseFirestore();
  let currentState: LiveOrderTrackingState = {
    loading: Boolean(db && orderId),
    isOfflineCache: false,
    error: null,
    orderStatus: normalizeTrackingStatus(fallbackStatus),
    paymentStatus: fallbackPaymentStatus || 'Pending',
    estimatedDeliveryTime: null,
    customerDeliveryCode: null,
    statusHistory: [],
    assignment: null,
  };

  const emit = (patch: Partial<LiveOrderTrackingState>) => {
    currentState = { ...currentState, ...patch };
    onUpdate(currentState);
  };

  if (!db || !orderId) {
    emit({ loading: false });
    return () => {};
  }

  emit({ loading: true });

  const unsubOrder = onSnapshot(
    doc(db, 'orders', orderId),
    { includeMetadataChanges: true },
    (snap: any) => {
      if (snap.exists()) {
        const d = snap.data() || {};
        emit({
          loading: false,
          isOfflineCache: Boolean(snap.metadata?.fromCache),
          error: null,
          orderStatus: normalizeTrackingStatus(d.orderStatus || d.status),
          paymentStatus: String(d.paymentStatus || fallbackPaymentStatus || 'Pending'),
          estimatedDeliveryTime: d.estimatedDeliveryTime ? String(d.estimatedDeliveryTime) : null,
          customerDeliveryCode: d.customerDeliveryCode ? String(d.customerDeliveryCode) : null,
        });
      } else {
        // Local dev-simulated order not stored in Firestore
        emit({
          loading: false,
          isOfflineCache: true,
          error: null,
        });
      }
    },
    (err: any) => {
      emit({
        loading: false,
        isOfflineCache: true,
        error: err?.message || 'Unable to sync live order updates right now.',
      });
    }
  );

  const historyQuery = query(
    collection(db, 'orders', orderId, 'statusHistory'),
    orderBy('timestamp', 'asc')
  );
  const unsubHistory = onSnapshot(
    historyQuery,
    (snap: any) => {
      const events: OrderStatusEvent[] = [];
      snap.forEach((docSnap: any) => {
        const d = docSnap.data() || {};
        events.push({
          eventId: String(d.eventId || docSnap.id),
          orderId,
          status: normalizeTrackingStatus(d.status),
          note: d.note ? String(d.note) : undefined,
          timestamp: toIso(d.timestamp),
          updatedByRole: d.updatedByRole || 'system',
        });
      });
      emit({ statusHistory: events });
    },
    () => {
      // Non-fatal if order is local-only or has no status history yet
    }
  );

  const unsubAssign = onSnapshot(
    doc(db, 'deliveryAssignments', orderId),
    (snap: any) => {
      if (snap.exists()) {
        const d = snap.data() || {};
        emit({
          assignment: {
            assignmentId: String(d.assignmentId || snap.id),
            orderId: String(d.orderId || orderId),
            userId: String(d.userId || ''),
            partnerId: String(d.partnerId || ''),
            partnerName: String(d.partnerName || ''),
            approvedContact: String(d.approvedContact || ''),
            pickupStatus: d.pickupStatus === 'Picked Up' ? 'Picked Up' : 'Pending',
            deliveryStatus: d.deliveryStatus || 'Assigned',
            estimatedDeliveryTime: d.estimatedDeliveryTime
              ? String(d.estimatedDeliveryTime)
              : null,
            updatedAt: toIso(d.updatedAt),
          },
        });
      } else {
        emit({ assignment: null });
      }
    },
    () => {
      // Unassigned or unauthorized
    }
  );

  return () => {
    unsubOrder();
    unsubHistory();
    unsubAssign();
  };
};

/**
 * Optional GPS Delivery Tracking Module (Task 9)
 * - Disabled by default until an authorized delivery partner app publishes real coordinates.
 * - Stops customer access immediately after Delivered or Cancelled.
 * - Handles stale or unavailable location cleanly without fabricating coordinates.
 */
export const subscribeToAuthorizedDeliveryLocation = (
  orderId: string,
  orderStatus: TrackingOrderStatus,
  onLocation: (snapshot: DeliveryLocationSnapshot) => void
): (() => void) => {
  if (!GPS_TRACKING_ENABLED) {
    onLocation({
      enabled: false,
      available: false,
      latitude: null,
      longitude: null,
      updatedAt: null,
      isStale: false,
      statusMessage:
        'Live GPS map tracking is disabled until a real delivery partner app is connected.',
    });
    return () => {};
  }

  // Stop customer access to delivery location after delivery or cancellation
  if (orderStatus === 'Delivered' || orderStatus === 'Cancelled') {
    onLocation({
      enabled: true,
      available: false,
      latitude: null,
      longitude: null,
      updatedAt: null,
      isStale: false,
      statusMessage: `Delivery location sharing ended (${orderStatus}).`,
    });
    return () => {};
  }

  const db = getFirebaseFirestore();
  if (!db || !orderId) return () => {};

  return onSnapshot(
    doc(db, 'deliveryAssignments', orderId),
    (snap: any) => {
      if (!snap.exists()) {
        onLocation({
          enabled: true,
          available: false,
          latitude: null,
          longitude: null,
          updatedAt: null,
          isStale: false,
          statusMessage: 'Waiting for delivery partner assignment.',
        });
        return;
      }
      const d = snap.data() || {};
      const lat = typeof d.partnerLatitude === 'number' ? d.partnerLatitude : null;
      const lng = typeof d.partnerLongitude === 'number' ? d.partnerLongitude : null;
      const updatedIso = toIso(d.locationUpdatedAt);
      const updatedMs = updatedIso ? Date.parse(updatedIso) : 0;
      const isStale = Boolean(updatedMs && Date.now() - updatedMs > GPS_STALE_THRESHOLD_MS);

      if (lat === null || lng === null) {
        onLocation({
          enabled: true,
          available: false,
          latitude: null,
          longitude: null,
          updatedAt: null,
          isStale: false,
          statusMessage: 'Partner GPS coordinates are currently unavailable.',
        });
        return;
      }

      onLocation({
        enabled: true,
        available: !isStale,
        latitude: lat,
        longitude: lng,
        updatedAt: updatedIso,
        isStale,
        statusMessage: isStale
          ? 'Partner location signal is stale (>5 mins old).'
          : 'Live location received from authorized delivery partner.',
      });
    },
    () => {
      onLocation({
        enabled: true,
        available: false,
        latitude: null,
        longitude: null,
        updatedAt: null,
        isStale: false,
        statusMessage: 'Location unavailable.',
      });
    }
  );
};
