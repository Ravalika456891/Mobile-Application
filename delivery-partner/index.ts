import { registerRootComponent } from 'expo';

// Register FCM background message handler for Delivery Partner assignments
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = require('@react-native-firebase/messaging');
  if (typeof mod?.getMessaging === 'function' && typeof mod?.setBackgroundMessageHandler === 'function') {
    mod.setBackgroundMessageHandler(mod.getMessaging(), async (remoteMessage: any) => {
      console.log(`[Partner FCM Background] type=${remoteMessage?.data?.type || 'update'}`);
    });
  }
} catch {
  // Native messaging module linked during native dev build
}

import App from './App';
registerRootComponent(App);
