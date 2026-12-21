# QuickMart — Requirements Traceability Matrix (Phase 13)

| Req ID | Requirement Area | Implementation Artifact(s) | Test Case(s) | Status |
| :--- | :--- | :--- | :--- | :---: |
| **REQ-01** | Customer Auth, Strong Password Policy & Suspension Check | `src/services/authService.ts`, `src/screens/LoginScreen.tsx`, `src/screens/RegisterScreen.tsx` | `SEC-01`, `SEC-04` | **Passed** |
| **REQ-02** | Product Catalog, Categories, Search Debounce & Local Fallback | `src/screens/HomeScreen.tsx`, `ExploreScreen.tsx`, `src/components/Header.tsx` | `SEC-11`, `BLD-01` | **Passed** |
| **REQ-03** | Shopping Cart Sync (SQLite Guest + Firestore Authenticated) | `src/services/cartSyncService.ts`, `src/screens/CartScreen.tsx` | `E2E-01`, `NEG-01` | **Passed** |
| **REQ-04** | Delivery Address & PIN Code Serviceability Validation | `src/services/addressService.ts`, `src/data/serviceabilityConfig.json` | `E2E-01`, `NEG-02` | **Passed** |
| **REQ-05** | Integer-Paise Billing, Coupons & Trusted COD Order Creation | `src/services/billingService.ts`, `backend/trustedOrderEngine.js` | `E2E-01`, `NEG-04`, `NEG-05`, `NEG-07` | **Passed** |
| **REQ-06** | Atomic Inventory Reservation, Concurrency & Cancel Restock | `backend/trustedOrderEngine.js`, `functions/src/adminCore.ts` | `E2E-01`, `NEG-03`, `NEG-06`, `NEG-10` | **Passed** |
| **REQ-07** | Real-Time Order Tracking, Notifications, Support & Reviews | `src/screens/TrackingScreen.tsx`, `src/services/trackingService.ts`, `functions/src/trackingAndNotificationsCore.ts` | `E2E-02`, `E2E-04`, `BLD-01` | **Passed** |
| **REQ-08** | Admin Web Dashboard (14 Modules, 6-Role RBAC, CSP, CSV Safety) | `admin-dashboard/src/**`, `firebase.json`, `functions/src/adminCore.ts` | `E2E-02`, `E2E-05`, `NEG-09`, `SEC-03..06`, `BLD-01` | **Passed** (Manual cross-browser `Not Tested`) |
| **REQ-09** | Delivery Partner App & Server-Side Hashed Delivery Code + COD | `delivery-partner/src/**`, `functions/src/deliveryPartnerCore.ts` | `E2E-03`, `E2E-04`, `E2E-05`, `NEG-08`, `BLD-01` | **Passed (Logic)** / **Blocked (Native Android)** |
| **REQ-10** | Razorpay Online Payments (Test/Live) | `functions/src/paymentCore.ts`, `src/services/razorpayService.ts` | `NEG-07` (disabled guard), `SEC-09` (key isolation) | **Postponed** (Excluded from completion %) |
| **REQ-11** | Android Native Release Build & Physical Device Verification | `QuickMart/android/**`, `delivery-partner/app.json` | `AND-01`, `AND-02` | **Blocked** |
| **REQ-12** | iOS Native Build, Firebase Plist & Physical iPhone Testing | `QuickMart/app.json`, `delivery-partner/app.json` | `IOS-01` | **Blocked (Windows Host)** |
