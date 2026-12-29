/**
 * TEMPORARY Option A configuration (phase87-sdk58-align-apk preview APK build only).
 *
 * Firebase is ON HOLD in QuickMart — all active auth, catalog, categories, inventory,
 * coupons, cart, and COD checkout run on the Azure NestJS + PostgreSQL backend.
 *
 * Why excluded: @react-native-firebase/auth ^27.2.0 pulls firebase-auth-25.0.0,
 * compiled with Kotlin 2.4.0, which conflicts with Expo SDK 58's Kotlin 2.2.0 Gradle compiler.
 *
 * How to restore Firebase later:
 *   1. Delete this file (react-native.config.js)
 *   2. Re-add "@react-native-firebase/app" and "@react-native-firebase/auth" to app.json plugins
 *   3. Configure compatible Kotlin 2.4.0 (via expo-build-properties) or Kotlin-2.2-compatible Firebase versions.
 */
module.exports = {
  dependencies: {
    '@react-native-firebase/app': { platforms: { android: null } },
    '@react-native-firebase/auth': { platforms: { android: null } },
    '@react-native-firebase/firestore': { platforms: { android: null } },
    '@react-native-firebase/functions': { platforms: { android: null } },
    '@react-native-firebase/messaging': { platforms: { android: null } },
  },
};
