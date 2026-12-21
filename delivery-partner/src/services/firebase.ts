import { getApp, getApps } from '@react-native-firebase/app';
import { getAuth } from '@react-native-firebase/auth';
import { getFirestore } from '@react-native-firebase/firestore';
import { getFunctions } from '@react-native-firebase/functions';

export const PARTNER_FIREBASE_CONFIG = {
  projectId: 'quickmart-9d228',
  androidPackage: 'com.mygroceries.delivery',
  iosBundleId: 'com.mygroceries.delivery',
};

export const getPartnerApp = () => {
  try {
    return getApps().length > 0 ? getApp() : getApp();
  } catch {
    return null;
  }
};

export const getPartnerAuth = () => {
  try {
    const app = getPartnerApp();
    return app ? getAuth(app) : getAuth();
  } catch {
    return null;
  }
};

export const getPartnerDb = () => {
  try {
    const app = getPartnerApp();
    return app ? getFirestore(app) : getFirestore();
  } catch {
    return null;
  }
};

export const getPartnerFunctions = () => {
  try {
    const app = getPartnerApp();
    return app ? getFunctions(app, 'asia-south1') : getFunctions(undefined, 'asia-south1');
  } catch {
    return null;
  }
};
