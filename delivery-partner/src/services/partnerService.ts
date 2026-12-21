import { Linking, Platform } from 'react-native';
import {
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from '@react-native-firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from '@react-native-firebase/firestore';
import { httpsCallable } from '@react-native-firebase/functions';
import { getPartnerAuth, getPartnerDb, getPartnerFunctions } from './firebase';
import {
  CodCollectionRecord,
  DeliveryAssignmentItem,
  DeliveryEarningRecord,
  DeliveryIssueCategory,
  DeliveryPartnerProfile,
  DeliverySettlementRecord,
  DeliveryWorkflowStatus,
  PartnerNotification,
} from '../types';

export const DELIVERY_ISSUE_CATEGORIES: DeliveryIssueCategory[] = [
  'Customer unavailable',
  'Incorrect address',
  'Damaged groceries',
  'Payment collection issue',
  'Vehicle breakdown',
  'Delivery cancellation',
];

const toIso = (val: any): string => {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return '';
    }
  }
  return '';
};

export const loginDeliveryPartner = async (email: string, password: string) => {
  const auth = getPartnerAuth();
  if (!auth) return { success: false, error: 'Firebase Auth not initialized.' };
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const tokenRes = await cred.user.getIdTokenResult(true);
    if (tokenRes.claims?.deliveryPartner !== true) {
      await signOut(auth);
      return {
        success: false,
        error:
          'This account does not have an approved Delivery Partner claim. Ask your administrator to approve your account.',
      };
    }
    return { success: true, uid: cred.user.uid };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Sign-in failed.' };
  }
};

export const sendPartnerPasswordReset = async (email: string) => {
  const auth = getPartnerAuth();
  if (!auth || !email.trim()) return { success: false, message: 'Enter your email address first.' };
  try {
    await sendPasswordResetEmail(auth, email.trim());
    return { success: true, message: `Password reset link sent to ${email.trim()}.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Could not send reset email.' };
  }
};

export const logoutDeliveryPartner = async () => {
  const auth = getPartnerAuth();
  if (auth) await signOut(auth).catch(() => {});
};

export const togglePartnerAvailability = async (partnerId: string, isAvailable: boolean) => {
  const db = getPartnerDb();
  if (!db) return;
  await updateDoc(doc(db, 'deliveryPartners', partnerId), {
    isAvailable,
    updatedAt: serverTimestamp(),
  });
};

export const subscribePartnerData = (
  partnerUid: string,
  callbacks: {
    onProfile: (p: DeliveryPartnerProfile | null) => void;
    onAssignments: (list: DeliveryAssignmentItem[]) => void;
    onEarnings: (list: DeliveryEarningRecord[]) => void;
    onSettlements: (list: DeliverySettlementRecord[]) => void;
    onCodCollections: (list: CodCollectionRecord[]) => void;
    onNotifications: (list: PartnerNotification[]) => void;
  }
): (() => void) => {
  const db = getPartnerDb();
  if (!db || !partnerUid) return () => {};

  const u1 = onSnapshot(doc(db, 'deliveryPartners', partnerUid), (snap: any) => {
    if (!snap.exists()) {
      callbacks.onProfile(null);
      return;
    }
    const d = snap.data() || {};
    callbacks.onProfile({
      partnerId: String(d.partnerId || partnerUid),
      name: String(d.name || 'Delivery Partner'),
      email: String(d.email || ''),
      approvedContact: String(d.approvedContact || ''),
      vehicleType: d.vehicleType ? String(d.vehicleType) : '2-Wheeler',
      vehicleNumber: d.vehicleNumber ? String(d.vehicleNumber) : '',
      approvalStatus: d.approvalStatus || 'Pending',
      isAvailable: Boolean(d.isAvailable),
      isActive: d.isActive !== false,
    });
  });

  const u2 = onSnapshot(
    query(collection(db, 'deliveryAssignments'), where('partnerId', '==', partnerUid)),
    (snap: any) => {
      const list: DeliveryAssignmentItem[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          assignmentId: String(d.assignmentId || dSnap.id),
          orderId: String(d.orderId || dSnap.id),
          userId: String(d.userId || ''),
          partnerId: String(d.partnerId || partnerUid),
          partnerName: String(d.partnerName || ''),
          deliveryStatus: (d.deliveryStatus || 'Assigned') as DeliveryWorkflowStatus,
          pickupStoreName: String(d.pickupStoreName || 'QuickMart Hub'),
          pickupAddress: String(d.pickupAddress || ''),
          pickupLat: typeof d.pickupLat === 'number' ? d.pickupLat : null,
          pickupLng: typeof d.pickupLng === 'number' ? d.pickupLng : null,
          customerName: d.customerName ? String(d.customerName) : undefined,
          customerPhone: d.customerPhone ? String(d.customerPhone) : undefined,
          deliveryAddress: d.deliveryAddress ? String(d.deliveryAddress) : undefined,
          deliveryPin: d.deliveryPin ? String(d.deliveryPin) : undefined,
          deliveryInstructions: d.deliveryInstructions ? String(d.deliveryInstructions) : undefined,
          itemsSummary: Array.isArray(d.itemsSummary) ? d.itemsSummary : [],
          orderAmount: Number(d.orderAmount || 0),
          paymentMethod: String(d.paymentMethod || 'COD'),
          codAmountToCollect: Number(d.codAmountToCollect || 0),
          codCollectionStatus: d.codCollectionStatus || 'None',
          acceptedAt: toIso(d.acceptedAt),
          deliveredAt: toIso(d.deliveredAt),
          durationMinutes: typeof d.durationMinutes === 'number' ? d.durationMinutes : undefined,
          earningAmount: typeof d.earningAmount === 'number' ? d.earningAmount : undefined,
          updatedAt: toIso(d.updatedAt),
        });
      });
      callbacks.onAssignments(list);
    }
  );

  const u3 = onSnapshot(
    query(collection(db, 'deliveryEarnings'), where('partnerId', '==', partnerUid)),
    (snap: any) => {
      const list: DeliveryEarningRecord[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          earningId: String(d.earningId || dSnap.id),
          partnerId: partnerUid,
          orderId: String(d.orderId || ''),
          basePay: Number(d.basePay || 0),
          incentive: Number(d.incentive || 0),
          adjustment: Number(d.adjustment || 0),
          totalEarning: Number(d.totalEarning || 0),
          settlementStatus: d.settlementStatus === 'Settled' ? 'Settled' : 'Pending',
          createdAt: toIso(d.createdAt),
        });
      });
      callbacks.onEarnings(list);
    }
  );

  const u4 = onSnapshot(
    query(collection(db, 'deliverySettlements'), where('partnerId', '==', partnerUid)),
    (snap: any) => {
      const list: DeliverySettlementRecord[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          settlementId: String(d.settlementId || dSnap.id),
          partnerId: partnerUid,
          amount: Number(d.amount || 0),
          status: d.status === 'Completed' ? 'Completed' : 'Pending',
          reference: d.reference ? String(d.reference) : undefined,
          createdAt: toIso(d.createdAt),
        });
      });
      callbacks.onSettlements(list);
    }
  );

  const u5 = onSnapshot(
    query(collection(db, 'codCollections'), where('partnerId', '==', partnerUid)),
    (snap: any) => {
      const list: CodCollectionRecord[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          collectionId: String(d.collectionId || dSnap.id),
          orderId: String(d.orderId || ''),
          partnerId: partnerUid,
          expectedAmount: Number(d.expectedAmount || 0),
          reportedAmount: Number(d.reportedAmount || 0),
          status: d.status || 'Reported_Pending_Reconciliation',
          reportedAt: toIso(d.reportedAt),
          reconciledAt: toIso(d.reconciledAt),
        });
      });
      callbacks.onCodCollections(list);
    }
  );

  const u6 = onSnapshot(
    collection(db, 'users', partnerUid, 'notifications'),
    (snap: any) => {
      const list: PartnerNotification[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          notificationId: String(d.notificationId || dSnap.id),
          type: d.type || 'new_assignment',
          title: String(d.title || 'QuickMart Partner Alert'),
          body: String(d.body || ''),
          orderId: d.orderId ? String(d.orderId) : undefined,
          isRead: Boolean(d.isRead),
          createdAt: toIso(d.createdAt),
        });
      });
      callbacks.onNotifications(list);
    }
  );

  return () => {
    u1();
    u2();
    u3();
    u4();
    u5();
    u6();
  };
};

// Trusted Cloud Function Callers
export const callPartnerBackend = async (fnName: string, payload: Record<string, any>) => {
  const fns = getPartnerFunctions();
  if (!fns) throw new Error('Firebase Functions not initialized.');
  const callable = httpsCallable(fns, fnName);
  const res: any = await callable(payload);
  return res?.data;
};

/**
 * Task 6: Foreground-Only Real GPS Retrieval (never fabricates coordinates!)
 */
export const captureForegroundPartnerLocation = async (): Promise<{
  success: boolean;
  latitude?: number;
  longitude?: number;
  error?: string;
}> => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Location = require('expo-location');
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      return {
        success: false,
        error: 'Foreground location permission denied. Use manual navigation fallback.',
      };
    }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return {
      success: true,
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Unable to retrieve GPS coordinates right now.',
    };
  }
};

/**
 * Open external navigation app (Google Maps / Apple Maps) without paid map APIs
 */
export const openExternalMapsNavigation = async (destinationAddress: string): Promise<boolean> => {
  const encoded = encodeURIComponent(destinationAddress);
  const url =
    Platform.OS === 'ios'
      ? `http://maps.apple.com/?daddr=${encoded}`
      : `https://www.google.com/maps/dir/?api=1&destination=${encoded}`;
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
};

/**
 * Task 12: Report Delivery Issue (creates tracked support ticket)
 */
export const reportDeliveryIssue = async (params: {
  partnerId: string;
  orderId: string;
  category: DeliveryIssueCategory;
  description: string;
}) => {
  const db = getPartnerDb();
  if (!db) throw new Error('Firestore not initialized');
  const ticketId = `DLV-${Date.now().toString(36).toUpperCase()}`;
  await setDoc(doc(db, 'supportTickets', ticketId), {
    ticketId,
    orderId: params.orderId,
    userId: params.partnerId,
    source: 'delivery_partner',
    category: params.category,
    description: params.description.trim().slice(0, 1000),
    status: 'Open',
    autoRefundApproved: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ticketId;
};
