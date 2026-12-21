/**
 * QuickMart Firebase Cloud Messaging & Notification Center Service (Phase 8 — Tasks 4, 6, 12)
 *
 * - Safe dynamic integration with `@react-native-firebase/messaging`.
 * - Multi-device FCM token registration at `users/{uid}/devices/{deviceId}`.
 * - Token refresh handling & automatic token cleanup on logout.
 * - Foreground, background-click, and quit-state click handlers with ownership checks.
 * - Notification Center real-time feed at `users/{uid}/notifications/{notificationId}`.
 * - Customer notification preferences (including promotional opt-out).
 */

import { PermissionsAndroid, Platform } from 'react-native';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  getDocs,
  where,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import { loadLocalRecord, saveLocalRecord } from './localStorageService';
import { CustomerNotification, NotificationPreferences } from '../types';

export const ANDROID_NOTIFICATION_CHANNELS = {
  ORDER_UPDATES: 'quickmart_order_updates',
  PAYMENT_ALERTS: 'quickmart_payment_alerts',
  PROMOTIONS: 'quickmart_promotions',
};

const DEFAULT_PREFS: NotificationPreferences = {
  orderUpdates: true,
  paymentUpdates: true,
  promotionalOffers: true,
};

let cachedDeviceId: string | null = null;
const FCM_DEVICE_ID_KEY = 'qm_fcm_device_id';

export const getStableDeviceId = (): string => {
  if (!cachedDeviceId) {
    cachedDeviceId = `${Platform.OS}_device_${Math.random().toString(36).slice(2, 10)}`;
  }
  return cachedDeviceId;
};

export const getPersistentDeviceId = async (): Promise<string> => {
  if (cachedDeviceId) return cachedDeviceId;
  const saved = await loadLocalRecord<string>(FCM_DEVICE_ID_KEY);
  if (saved && typeof saved === 'string' && saved.trim().length > 0) {
    cachedDeviceId = saved.trim();
    return cachedDeviceId;
  }
  const generated = getStableDeviceId();
  await saveLocalRecord(FCM_DEVICE_ID_KEY, generated).catch(() => {});
  return generated;
};

const loadMessagingSdk = (): any | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('@react-native-firebase/messaging');
    if (mod && typeof mod.getMessaging === 'function') return mod;
    return null;
  } catch {
    return null;
  }
};

/**
 * Request notification permission on Android 13+ (POST_NOTIFICATIONS) and iOS (APNs).
 */
export const requestNotificationPermission = async (): Promise<boolean> => {
  try {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        {
          title: 'QuickMart Order Notifications',
          message: 'Allow QuickMart to send real-time order and delivery status updates.',
          buttonPositive: 'Allow',
          buttonNegative: 'Not Now',
        }
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) return false;
    }

    const mod = loadMessagingSdk();
    if (!mod) return false;
    const messagingInstance = mod.getMessaging();
    const authStatus = await mod.requestPermission(messagingInstance);
    const AUTHORIZED = mod.AuthorizationStatus?.AUTHORIZED ?? 1;
    const PROVISIONAL = mod.AuthorizationStatus?.PROVISIONAL ?? 2;
    return authStatus === AUTHORIZED || authStatus === PROVISIONAL;
  } catch {
    return false;
  }
};

/**
 * Register current device's FCM token under `users/{uid}/devices/{deviceId}` (multi-device support)
 * and listen for token refreshes.
 */
export const registerAndSyncFcmDeviceToken = async (
  uid: string,
  preferences: NotificationPreferences = DEFAULT_PREFS
): Promise<{ registered: boolean; cleanup: () => void }> => {
  const mod = loadMessagingSdk();
  const db = getFirebaseFirestore();
  if (!mod || !db || !uid) {
    return { registered: false, cleanup: () => {} };
  }

  try {
    const allowed = await requestNotificationPermission();
    if (!allowed) {
      return { registered: false, cleanup: () => {} };
    }

    const messagingInstance = mod.getMessaging();
    const token = await mod.getToken(messagingInstance);
    const deviceId = await getPersistentDeviceId();

    const saveToken = async (fcmToken: string) => {
      if (!fcmToken) return;
      await setDoc(
        doc(db, 'users', uid, 'devices', deviceId),
        {
          deviceId,
          token: fcmToken,
          platform: Platform.OS,
          notificationsEnabled: true,
          promotionalOptIn: preferences.promotionalOffers,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    };

    if (token) {
      await saveToken(token);
    }

    const unsubRefresh = mod.onTokenRefresh(messagingInstance, (newToken: string) => {
      saveToken(newToken).catch(() => {});
    });

    return {
      registered: Boolean(token),
      cleanup: () => {
        if (typeof unsubRefresh === 'function') unsubRefresh();
      },
    };
  } catch (err) {
    console.warn('[FCM] Device token registration skipped:', err);
    return { registered: false, cleanup: () => {} };
  }
};

/**
 * Remove the current device's FCM token from `users/{uid}/devices/{deviceId}` during logout
 * so another user logging in on the same phone never receives the previous customer's notifications.
 */
export const cleanupDeviceTokenOnLogout = async (uid?: string | null): Promise<void> => {
  if (!uid) return;
  try {
    const db = getFirebaseFirestore();
    const deviceId = await getPersistentDeviceId().catch(() => cachedDeviceId);
    if (db && deviceId) {
      await deleteDoc(doc(db, 'users', uid, 'devices', deviceId)).catch(() => {});
    }
    const mod = loadMessagingSdk();
    if (mod) {
      const messagingInstance = mod.getMessaging();
      if (typeof mod.deleteToken === 'function') {
        await mod.deleteToken(messagingInstance).catch(() => {});
      }
    }
  } catch {
    // Non-fatal cleanup
  }
};

/**
 * Subscribe to foreground messages + background/quit-state notification taps.
 */
export const subscribeToFcmInteractions = (callbacks: {
  onForegroundMessage: (title: string, body: string, data?: Record<string, any>) => void;
  onNotificationOpenOrder: (orderId: string) => void;
}): (() => void) => {
  const mod = loadMessagingSdk();
  if (!mod) return () => {};

  try {
    const messagingInstance = mod.getMessaging();

    const unsubForeground = mod.onMessage(messagingInstance, (remoteMessage: any) => {
      const title = remoteMessage?.notification?.title || 'QuickMart Update';
      const body = remoteMessage?.notification?.body || '';
      callbacks.onForegroundMessage(title, body, remoteMessage?.data);
    });

    const unsubOpened = mod.onNotificationOpenedApp(messagingInstance, (remoteMessage: any) => {
      const orderId = remoteMessage?.data?.orderId;
      if (orderId) {
        callbacks.onNotificationOpenOrder(String(orderId));
      }
    });

    mod
      .getInitialNotification(messagingInstance)
      .then((initialMessage: any) => {
        const orderId = initialMessage?.data?.orderId;
        if (orderId) {
          callbacks.onNotificationOpenOrder(String(orderId));
        }
      })
      .catch(() => {});

    return () => {
      if (typeof unsubForeground === 'function') unsubForeground();
      if (typeof unsubOpened === 'function') unsubOpened();
    };
  } catch {
    return () => {};
  }
};

const toIso = (val: any): string => {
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
 * Real-time listener for Notification Center (`users/{uid}/notifications`).
 */
export const subscribeToCustomerNotifications = (
  uid: string,
  onNotifications: (items: CustomerNotification[]) => void
): (() => void) => {
  const db = getFirebaseFirestore();
  if (!db || !uid) {
    onNotifications([]);
    return () => {};
  }

  const q = query(
    collection(db, 'users', uid, 'notifications'),
    orderBy('createdAt', 'desc')
  );

  return onSnapshot(
    q,
    (snap: any) => {
      const list: CustomerNotification[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          notificationId: String(d.notificationId || dSnap.id),
          userId: String(d.userId || uid),
          category:
            d.category === 'payment' || d.category === 'promotional' ? d.category : 'order',
          eventType: String(d.eventType || 'order_update'),
          title: String(d.title || 'QuickMart Update'),
          body: String(d.body || ''),
          orderId: d.orderId ? String(d.orderId) : null,
          isRead: Boolean(d.isRead),
          createdAt: toIso(d.createdAt),
        });
      });
      onNotifications(list);
    },
    () => {
      // Offline or permission fallback
    }
  );
};

export const markNotificationAsReadInFirestore = async (
  uid: string,
  notificationId: string
): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid || !notificationId) return;
  await updateDoc(doc(db, 'users', uid, 'notifications', notificationId), {
    isRead: true,
    readAt: serverTimestamp(),
  });
};

export const markAllNotificationsAsReadInFirestore = async (uid: string): Promise<void> => {
  const db = getFirebaseFirestore();
  if (!db || !uid) return;
  const q = query(
    collection(db, 'users', uid, 'notifications'),
    where('isRead', '==', false)
  );
  const snap = await getDocs(q);
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.forEach((d: any) => {
    batch.update(d.ref, { isRead: true, readAt: serverTimestamp() });
  });
  await batch.commit();
};

export const updatePromotionalOptInOnDevice = async (
  uid: string,
  promotionalOptIn: boolean
): Promise<void> => {
  const db = getFirebaseFirestore();
  const deviceId = await getPersistentDeviceId().catch(() => cachedDeviceId);
  if (!db || !uid || !deviceId) return;
  await setDoc(
    doc(db, 'users', uid, 'devices', deviceId),
    {
      deviceId,
      promotionalOptIn,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  ).catch(() => {});
};
