import { registerRootComponent } from 'expo';
import { LogBox } from 'react-native';

LogBox.ignoreAllLogs(true);

// Register FCM background/quit-state message handler at root entry point (Phase 8 — Task 4)
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const messagingMod = require('@react-native-firebase/messaging');
  const getMessaging = messagingMod?.getMessaging;
  const setBackgroundMessageHandler = messagingMod?.setBackgroundMessageHandler;
  if (typeof getMessaging === 'function' && typeof setBackgroundMessageHandler === 'function') {
    setBackgroundMessageHandler(getMessaging(), async (remoteMessage: any) => {
      // Avoid logging sensitive customer data; only record safe event metadata
      const safeType = remoteMessage?.data?.type || 'unknown';
      const safeOrderId = remoteMessage?.data?.orderId || '';
      console.log(`[FCM Background] Received notification type=${safeType} orderId=${safeOrderId}`);
    });
  }
} catch {
  // Native messaging module not yet linked in current binary; safely ignored until rebuild
}

import App from './App';

registerRootComponent(App);
