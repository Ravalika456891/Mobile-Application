/**
 * Conditional Option A compatibility stub for @react-native-firebase/* on Android preview builds
 * where native Firebase autolinking is excluded via `react-native.config.js`.
 *
 * Design guarantees:
 * - Never touches `NativeRNFBTurboApp` at module load time (prevents startup SIGABRT crash).
 * - Preserves all original Firebase source files under `src/services/` untouched.
 * - Fails explicitly on unavailable Firebase operations (never returns fake success).
 * - Automatically bypassed as soon as `react-native.config.js` is removed to restore Firebase.
 */

const DISABLED_MESSAGE =
  '[QuickMart Option A] Firebase native module is disabled in this Android staging preview build. Azure REST API is authoritative.';

function makeDisabledError(apiName) {
  const err = new Error(`${DISABLED_MESSAGE} (${apiName})`);
  err.code = 'firebase/native-disabled';
  return err;
}

function rejectDisabled(apiName) {
  return Promise.reject(makeDisabledError(apiName));
}

function throwDisabled(apiName) {
  throw makeDisabledError(apiName);
}

// @react-native-firebase/app
export const getApps = () => [];
export const getApp = () => throwDisabled('getApp');
export const initializeApp = () => throwDisabled('initializeApp');

// @react-native-firebase/auth
export const getAuth = () => throwDisabled('getAuth');
export const createUserWithEmailAndPassword = () => rejectDisabled('createUserWithEmailAndPassword');
export const signInWithEmailAndPassword = () => rejectDisabled('signInWithEmailAndPassword');
export const signOut = () => rejectDisabled('signOut');
export const sendEmailVerification = () => rejectDisabled('sendEmailVerification');
export const sendPasswordResetEmail = () => rejectDisabled('sendPasswordResetEmail');
export const updateProfile = () => rejectDisabled('updateProfile');
export const reload = () => rejectDisabled('reload');
export const getIdToken = () => rejectDisabled('getIdToken');
export const getIdTokenResult = () => rejectDisabled('getIdTokenResult');
export const onAuthStateChanged = (_auth, callback) => {
  if (typeof callback === 'function') {
    try {
      callback(null);
    } catch {
      // Do not crash startup listeners during cleanup
    }
  }
  return () => {};
};

// @react-native-firebase/firestore
export const getFirestore = () => throwDisabled('getFirestore');
export const collection = () => ({ __firebaseDisabled: true });
export const doc = () => ({ __firebaseDisabled: true });
export const query = () => ({ __firebaseDisabled: true });
export const where = () => ({ __firebaseDisabled: true });
export const limit = () => ({ __firebaseDisabled: true });
export const orderBy = () => ({ __firebaseDisabled: true });
export const serverTimestamp = () => null;
export const getDoc = () => rejectDisabled('getDoc');
export const getDocFromServer = () => rejectDisabled('getDocFromServer');
export const getDocs = () => rejectDisabled('getDocs');
export const getDocsFromServer = () => rejectDisabled('getDocsFromServer');
export const setDoc = () => rejectDisabled('setDoc');
export const updateDoc = () => rejectDisabled('updateDoc');
export const deleteDoc = () => rejectDisabled('deleteDoc');
export const writeBatch = () => ({
  set: () => throwDisabled('writeBatch.set'),
  update: () => throwDisabled('writeBatch.update'),
  delete: () => throwDisabled('writeBatch.delete'),
  commit: () => rejectDisabled('writeBatch.commit'),
});
export const onSnapshot = (...args) => {
  // Support (ref, onNext, onError) and (ref, options, onNext, onError)
  const fnArgs = args.filter((a) => typeof a === 'function');
  const onError = fnArgs.length >= 2 ? fnArgs[1] : null;
  if (onError) {
    try {
      onError(makeDisabledError('onSnapshot'));
    } catch {
      // Avoid uncaught listener exceptions
    }
  }
  return () => {};
};

// @react-native-firebase/functions
export const getFunctions = () => throwDisabled('getFunctions');
export const httpsCallable = () => () => rejectDisabled('httpsCallable');

// @react-native-firebase/messaging (default export compat)
export default function messagingStub() {
  return {
    requestPermission: () => rejectDisabled('messaging.requestPermission'),
    getToken: () => rejectDisabled('messaging.getToken'),
    onMessage: () => () => {},
    onNotificationOpenedApp: () => () => {},
    getInitialNotification: () => Promise.resolve(null),
    setBackgroundMessageHandler: () => {},
  };
}
