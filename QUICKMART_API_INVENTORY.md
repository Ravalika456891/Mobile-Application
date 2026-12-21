# QuickMart Complete API Inventory

> Audited across the Customer Application (`QuickMart/src/`, `App.tsx`), Admin Portal (`QuickMart/admin-dashboard/src/`), NestJS + Prisma Backend (`QuickMart/backend-api/src/`), PostgreSQL 16 (`quickmart_prod`), Cloud Firestore / Firebase Auth / FCM (`quickmart-9d228`), and local SQLite (`quickmart_local.db`) / SecureStore storage.
> All credentials, tokens, database passwords, and private customer PII are omitted.

---

## 1. Architecture & Connection Configuration Summary

| Layer | Role in Current Implementation | Configuration / Authority |
|---|---|---|
| **Firebase Auth & Cloud Firestore (`quickmart-9d228`)** | Customer identity (`@react-native-firebase/auth`), live catalog sync (`products` 447 docs, `categories` 28 docs), real-time customer subtree (`users/{uid}/addresses`, `cart`, `orders`, `notifications`, `devices`), `prescriptions`, `medicineReminders`, `supportTickets`, `reviews` | Initialized in [firebase.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/firebase.ts), governed by [firestore.rules](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/firestore.rules) |
| **NestJS + PostgreSQL 16 Backend API (`backend-api`)** | Authoritative commerce, RBAC, checkout paise billing, coupons, Razorpay payment verification & webhook ingestion, inventory reservation, delivery slots/OTP, returns, reconciliation, analytics, and PostgreSQL audit logs (46 Prisma models, **100 REST endpoints** across 16 controllers) | Base URL `EXPO_PUBLIC_API_BASE_URL` / `VITE_API_BASE_URL` -> `/api/v1` (`0.0.0.0:4000`, CORS `http://localhost:5173`, `http://localhost:8081`, Swagger at `/api/docs` in non-prod, global `ThrottlerGuard` 120 req/min/IP) |
| **SQLite (`expo-sqlite` / Web `localStorage`) & SecureStore** | Local persistence (`kv_store` table in `quickmart_local.db`), JWT token storage (`expo-secure-store` native, `sessionStorage` web), offline guest cart, local smart-shopping records (`qm_budget_*`, `qm_kitchen_*`, `qm_alerts_*`, `qm_lists_*`, etc.) | Implemented in [localStorageService.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/localStorageService.ts), [localStorageService.web.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/localStorageService.web.ts), and [database.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/database.ts) |
| **Static JSON / TS Catalog** | Bundled catalog (**536** customer-app products across 10 departments / 80 Master categories, `multilingualAliases.json`, `testCoupons.json`, recipes, sample pharmacy & print-store fixtures) | **Conflicting Source Warning**: Cloud Firestore has 447 products, the customer bundle has 536 products, while PostgreSQL has 110 seeded products (`seed.ts`) |
| **Platform Connectivity Note** | `.env` and `eas.json` (`development`) set `http://localhost:4000/api/v1` without `Platform.OS` host translation | Works directly on Web and on Android via `adb reverse tcp:4000 tcp:4000`; fails (`status: 0`) on unreversed physical mobile devices unless configured with a LAN/HTTPS host |

---

## 2. Backend REST API Endpoints (`100` Unique Endpoints / `16` Controllers)

### 2.1 Health & Infrastructure (`HealthController`)
| Method | Endpoint | Auth / Guard | Caller(s) | Prisma Models / Notes | Status |
|---|---|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Infra / Audit | `$queryRaw SELECT 1` | **PASS** (Client wrapper unused) |
| `GET` | `/api/v1/health/live` | Public | Readiness / Staging | None | **PASS** |
| `GET` | `/api/v1/health/ready` | Public | Load balancer / Audit | `$queryRaw SELECT 1` | **PASS** |

### 2.2 Authentication & Customer Identity (`AuthController`, `CustomersController`)
| Method | Endpoint | Auth / Throttle | Caller(s) | Prisma Models / Notes | Status |
|---|---|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public (10/min) | `QuickMartBackendApi.register` ← `AppContext` | `User, Role, CustomerPreference, RefreshToken, AuditLog` | **PASS** |
| `POST` | `/api/v1/auth/login` | Public (15/min) | Backend tests / direct | `User, RefreshToken, AuditLog` (portal inferred from role) | **PASS** |
| `POST` | `/api/v1/auth/customer/login` | Public (15/min) | `QuickMartBackendApi.login` ← `AppContext` | Blocks admin roles (`403`) | **PASS** |
| `POST` | `/api/v1/auth/admin/login` | Public (15/min) | `loginAdminApi` ← Admin `AuthContext` | Blocks customers (`403`) | **PASS** |
| `POST` | `/api/v1/auth/firebase/exchange` | Public (20/min) | `exchangeFirebaseToken` ← `apiClient.ensureBackendSessionFromFirebase` | Verifies RS256 Google X.509 certs; blocks admin claims | **PASS** |
| `POST` | `/api/v1/auth/refresh` | Public (20/min) | `rotateAccessToken` (Customer) / `tryRefreshSession` (Admin) | Rotates opaque refresh token; revokes family on reuse | **PASS** |
| `POST` | `/api/v1/auth/logout` | `JwtAuthGuard` | `QuickMartBackendApi.logout`, `logoutAdminApi` | Revokes refresh token(s) | **PASS** |
| `POST` | `/api/v1/auth/forgot-password` | Public (5/min) | `QuickMartBackendApi.forgotPassword` | In-memory token; fixed `BUG-001` dev-only reset token return | **PASS** |
| `POST` | `/api/v1/auth/reset-password` | Public (5/min) | `QuickMartBackendApi.resetPassword` | Resets bcrypt hash + revokes refresh tokens | **PASS** |
| `GET` | `/api/v1/auth/me` | `JwtAuthGuard` | `QuickMartBackendApi.getMe` ← `AppContext` startup | `User, Role, Permission` | **PASS** |
| `GET` | `/api/v1/customers/me` | `JwtAuthGuard` | `QuickMartBackendApi.getProfile` (**Unused in UI**) | `User, CustomerPreference` | **PASS** |
| `PATCH` | `/api/v1/customers/me` | `JwtAuthGuard` | `QuickMartBackendApi.updateProfile` ← `AppContext` | Updates `fullName` only (`phone` ignored in UI path) | **PASS** |
| `DELETE` | `/api/v1/customers/me` | `JwtAuthGuard` | `QuickMartBackendApi.deleteAccount` ← `ProfileScreen` | Anonymizes PII; requires password + no active orders | **PASS** |
| `GET` | `/api/v1/customers/me/preferences` | `JwtAuthGuard` | Direct backend API (no frontend wrapper) | `CustomerPreference` | Verified via unit/schema |
| `PUT` | `/api/v1/customers/me/preferences` | `JwtAuthGuard` | Direct backend API (no frontend wrapper) | `CustomerPreference` | Verified via unit/schema |

### 2.3 Homepage, Categories, Products, Search & Filters (`CatalogController`)
| Method | Endpoint | Auth | Caller(s) | Prisma Models / Notes | Status |
|---|---|---|---|---|---|
| `GET` | `/api/v1/categories` | Public | `QuickMartBackendApi.getCategories` (**Unused in UI**) | `Category, Subcategory` (`Cache-Control: no-store`) | **PASS** |
| `GET` | `/api/v1/products` | Public | `QuickMartBackendApi.getProducts` ← `ExploreScreen` | Department/category/price/stock/sort (`BUG-004` fixed) | **PASS** |
| `GET` | `/api/v1/products/:id` | Public | No frontend wrapper | `Product, ProductVariant, Inventory` | **PASS** |
| `GET` | `/api/v1/products/:id/compare` | Public | No frontend wrapper | Unit-price comparison | **PASS** |
| `GET` | `/api/v1/search` | Public | `QuickMartBackendApi.searchCatalog` ← `HomeScreen` | Unicode/Indic + category/barcode search (PG 110-item scope) | **PASS** |

### 2.4 Cart & Addresses (`CartController`, `CustomersController`)
| Method | Endpoint | Auth | Caller(s) | Prisma Models / Notes | Status |
|---|---|---|---|---|---|
| `GET` | `/api/v1/cart` | `JwtAuthGuard` | `QuickMartBackendApi.getCart` ← `AppContext` | `Cart, CartItem, ProductVariant, Inventory` | **PASS** |
| `PUT` | `/api/v1/cart/items` | `JwtAuthGuard` | `QuickMartBackendApi.upsertCartItem` ← `AppContext` | Resolves `variantId/sku/productId`, stock limit enforced | **PASS** |
| `DELETE` | `/api/v1/cart/items/:variantId` | `JwtAuthGuard` | Not called (UI uses `PUT` with `quantity: 0`) | Removes single cart line | Tested via unit suite |
| `DELETE` | `/api/v1/cart` | `JwtAuthGuard` | `QuickMartBackendApi.clearCart` ← `AppContext.clearCart` | Clears cart lines | **PASS** |
| `POST` | `/api/v1/cart/merge-guest` | `JwtAuthGuard` | No frontend wrapper (`AppContext` loops `upsertCartItem`) | Merges guest items up to available stock | **PASS** |
| `GET` | `/api/v1/customers/me/addresses` | `JwtAuthGuard` | `QuickMartBackendApi.listAddresses` (checkout only) | `Address, Warehouse` serviceability annotation | **PASS** |
| `POST` | `/api/v1/customers/me/addresses` | `JwtAuthGuard` | `QuickMartBackendApi.createAddress` (checkout sync) | 6-digit Indian PIN validation | **PASS** |
| `PATCH` | `/api/v1/customers/me/addresses/:id` | `JwtAuthGuard` | Not wired in UI | Cross-customer `403` IDOR verified | **PASS** |
| `DELETE` | `/api/v1/customers/me/addresses/:id` | `JwtAuthGuard` | Not wired in UI | `403` IDOR + `409` if referenced by order | **PASS** |

### 2.5 Checkout, Coupons, Payments, Orders & Returns (`CommerceController`, `PaymentsController`, `ReturnsController`)
| Method | Endpoint | Auth / Guard | Caller(s) | Notes | Status |
|---|---|---|---|---|---|
| `POST` | `/api/v1/checkout/preview` | `JwtAuthGuard` | `QuickMartBackendApi.previewCheckout` (**Unused in UI**) | Authoritative paise billing + tamper rejection (`400`) | **PASS** |
| `POST` | `/api/v1/checkout/validate-coupon` | `JwtAuthGuard` | No frontend wrapper | Validates `code` + `subtotalPaise` | **PASS** |
| `POST` | `/api/v1/orders` | `JwtAuthGuard` (15/min) | `QuickMartBackendApi.createOrder` ← `AppContext`, `razorpayService` | `Idempotency-Key` dedupe + atomic coupon guard (`BUG-003` fixed) | **PASS** |
| `GET` | `/api/v1/orders` | `JwtAuthGuard` | `QuickMartBackendApi.listOrders` (**Unused in UI**) | Customer-owned orders | **PASS** |
| `GET` | `/api/v1/orders/:id` | `JwtAuthGuard` | Direct backend / Journey 6 test | Cross-customer `403` IDOR verified | **PASS** |
| `POST` | `/api/v1/orders/:id/cancel` | `JwtAuthGuard` | No frontend wrapper | Customer cancel + stock restore | **PASS** |
| `POST` | `/api/v1/orders/:id/cancellation-request` | `JwtAuthGuard` | Phase 8D API (no UI caller) | Creates `CancellationRequest` | Tested via unit (`8D`) |
| `POST` | `/api/v1/orders/:id/returns` | `JwtAuthGuard` | Phase 8D API (no UI caller) | Delivered-only; `restockProhibited` for perishables/Rx | Tested via unit (`8D`) |
| `POST` | `/api/v1/payments/razorpay/order` | `JwtAuthGuard` | `QuickMartBackendApi.createRazorpayOrder` ← `razorpayService` | Test-mode gate (`rzp_live_*` blocked) | **PASS** |
| `POST` | `/api/v1/payments/razorpay/verify` | `JwtAuthGuard` | `QuickMartBackendApi.verifyRazorpayPayment` ← `razorpayService` | `timingSafeEqual` HMAC-SHA256 | **PASS** |
| `GET` | `/api/v1/orders/:id/payment-status` | `JwtAuthGuard` | `QuickMartBackendApi.getOrderPaymentStatus` ← `razorpayService` | Ownership verified | **PASS** |
| `POST` | `/api/v1/webhooks/razorpay` | Public + HMAC Header | Webhook endpoint | HMAC + event deduplication (`PaymentWebhookEvent`) | **PASS** |

### 2.6 Delivery, Fulfillment & Smart Living Backend (`DeliveryController`, `FulfillmentController`, `SmartLivingController`)
| Domain | Endpoints | Auth / Roles | Frontend Client Wiring | Status |
|---|---|---|---|---|
| **Fulfillment** | `POST /fulfillment/reservations`, `POST /fulfillment/reservations/release-expired`, `POST /fulfillment/orders/:id/pick-pack-verify` | `JwtAuthGuard` + `RolesGuard` | Unwired in mobile & Admin `PickingPackingPage` | Tested via unit (`8D`, `9A`) |
| **Delivery** | `GET /delivery/partners`, `POST /delivery/partners`, `POST /delivery/assign`, `POST /delivery/slots/reserve`, `POST /delivery/assignments/:id/otp`, `POST /delivery/verify-otp`, `POST /delivery/assignments/:id/failed` | `JwtAuthGuard` + `RolesGuard` | Only `POST /delivery/partners` wired in Admin `DeliveryPage` | `GET /delivery/partners` **PASS**; delivery OTP/slot tested via unit (`8D`, `9A`) |
| **Smart Living** | `GET/POST /kitchen`, `GET/POST /lists`, `GET/PUT /meal-plans`, `GET/PUT /alerts`, `GET /rewards/summary`, `GET /spending-savings`, `GET/POST /family`, `POST /family/:id/members`, `GET/POST /subscriptions`, `POST /support/feedback`, `GET/POST /support/tickets` | `JwtAuthGuard` (owner-scoped) | Customer app has 4 unused wrappers (`listKitchen`, `addKitchenItem`, `listShoppingLists`, `createShoppingList`, `getRewardsSummary`, `getSpendingSavings` = 6 methods) while screens use local SQLite/in-memory stores | **PASS** (All 17 live calls in `TC-SMART-01`) |

### 2.7 Administrative, RBAC, Reconciliation, Analytics & Operations (`AdminController`, `StaffRbacController`, `PaymentsController` Admin, `ReturnsController` Admin, `ReconciliationController`, `AnalyticsController`, `OperationsController`)
- **42 Admin endpoints total**, all protected by `JwtAuthGuard` + `RolesGuard`.
- **Live verified in `TC-ADM-01` & `TC-RBAC-CUSTOM` (23 GET + `PATCH /admin/orders/:id/status` + `PUT /admin/roles-permissions/:roleCode`)**:
  - `GET /admin/my-access`, `GET /admin/dashboard-data` (`BUG-002` fixed), `GET /admin/staff`, `GET /admin/roles-permissions`, `PUT /admin/roles-permissions/:roleCode`, `GET /admin/payments`, `GET /admin/reconciliation/summary`, `GET /admin/analytics/{summary,sales,pnl,customers,products,delivery}`, `GET /admin/{expenses,promotions,subscriptions,support/requests,product-requests,notifications/campaigns,settings,monitoring/events,backups/policy,audit-logs}`, `PATCH /admin/orders/:id/status`.
- **Additional Admin mutation endpoints** (`POST/PATCH /admin/products`, `/admin/categories`, `/admin/inventory/adjust*`, `/admin/coupons`, `/admin/staff*`, `/admin/orders/:id/cod-confirm`, `/admin/orders/:id/refunds`, `/admin/cancellations/:id/process`, `/admin/returns/:id/review`, `/admin/expenses`, `/admin/promotions*`, `/admin/referrals/validate`, `/admin/subscriptions/:id/govern`, `/admin/support/requests/:id/status`, `/admin/notifications/campaigns`, `/admin/settings/:key`, `/admin/analytics/export-audit`): verified across unit suites (`verify_backend_api`, `verify_phase8d_backend`, `verify_phase8e_backend`, `verify_admin_staff_rbac`, `verify_razorpay_payments`).

---

## 3. Customer App REST Wrapper (`QuickMartBackendApi` — `31` Functions) & Discrepancies

- **Active REST wrappers (20)**: `register`, `login`, `exchangeFirebaseToken`, `getMe`, `listAddresses`, `createAddress`, `logout`, `forgotPassword`, `resetPassword`, `updateProfile`, `deleteAccount`, `getProducts`, `searchCatalog`, `getCart`, `upsertCartItem`, `clearCart`, `createOrder`, `createRazorpayOrder`, `verifyRazorpayPayment`, `getOrderPaymentStatus`.
- **Unused `QuickMartBackendApi` wrappers (11)**: `health`, `getProfile`, `getCategories`, `previewCheckout`, `listOrders`, `listKitchen`, `addKitchenItem`, `listShoppingLists`, `createShoppingList`, `getRewardsSummary`, `getSpendingSavings`.
- **Admin Portal `adminApi.ts` functions (39)**: Dual-mode (`adminApi.ts` when `!isFirebaseWebConfigured`, otherwise direct Firestore `adminFirestore.ts`). Wired (`BUG-014`): `FinancialReconciliationPage`, `SalesAndRevenuePage` (including `export-audit`), `ProfitLossExpensesPage`, `MarketingLoyaltyPage` (`promotions` + `subscriptions/govern`), `CustomerAndProductAnalyticsPage` (`customers`, `products`, role-gated `delivery`), `ProductRequestsPage`, and `MonitoringAndBackupPage` (`monitoring/events`, `super_admin`-gated `backups/policy`). Sample/local-triage-only Admin views: `PharmacyPage.tsx` (explicit Sample Mode; real Rx sales disabled), `PickingPackingPage`, and `DeliveryOpsPage`.

---

## 4. Firebase Auth, Cloud Firestore & FCM SDK Operations (`42` Client Functions + `5` Init Helpers)

| Module | Functions | SDK Operations & Paths | Status |
|---|---|---|---|
| **Firebase Init (`firebase.ts`)** | `getFirebaseApp`, `getFirebaseAuth`, `getFirebaseFirestore`, `getFirebaseFunctions`, `getFirebaseStatus` | `@react-native-firebase/{app,auth,firestore,functions}` for `quickmart-9d228` | Native runtime `NOT TESTED` here (code-verified; Admin SDK verified live) |
| **Auth (`authService.ts`)** | `fetchCustomerProfileFromFirestore`, `subscribeToCustomerProfile`, `registerCustomerWithFirebase`, `loginCustomerWithFirebase`, `sendCustomerPasswordReset`, `resendCustomerVerificationEmail`, `refreshCustomerEmailVerification`, `updateCustomerProfileInFirestore`, `logoutFirebaseCustomer`, `subscribeToAuthChanges`, `getCurrentFirebaseIdToken`, `requestPreparedMobileOtp` (**stub**) | Firebase Auth + `users/{uid}` (`getDocFromServer`, `onSnapshot`, `setDoc`, `updateDoc`) | Live `POST /auth/firebase/exchange` tested (`401` on invalid token); native Firebase UI sign-in `NOT TESTED` in script |
| **Catalog (`productService.ts`)** | Active: `fetchCategoriesFromFirestore`, `fetchProductFromServerVerified`, `subscribeToProducts`, `subscribeToProduct`, `subscribeToCategories`, `getAllProductsWithFirestore`. Unused: `fetchProductsFromFirestore`, `fetchAvailableProductsFromFirestore`, `fetchProductByIdFromFirestore`, `fetchProductsByCategoryFromFirestore`, `fetchFeaturedProductsFromFirestore`, `searchProductsByNameFromFirestore` | `products`, `products/101`, `categories` | **Live Admin SDK Verified**: `28` categories, `447` products, doc `101` (`verify_firestore_catalog.js` PASS; `verify_firestore_product.js` caught string `"101"` id mismatch) |
| **Cart Sync (`cartSyncService.ts`)** | `subscribeToUserCart`, `syncCartItemToFirestore`, `removeCartItemFromFirestore`, `clearUserCartInFirestore`, `mergeGuestCartIntoFirestore` | `users/{uid}/cart/{productId}` | Verified live on Android device `93856498` (`"Cart synced with your account"`) |
| **Addresses (`addressService.ts`)** | `subscribeToCustomerAddresses`, `addCustomerAddressToFirestore`, `updateCustomerAddressInFirestore`, `setDefaultCustomerAddressInFirestore`, `deleteCustomerAddressFromFirestore` | `users/{uid}/addresses/{addressId}` | Verified synced customer address display in Cart UI on device `93856498` |
| **Orders/Tracking (`orderBackendService.ts`, `trackingService.ts`)** | `fetchCouponsFromFirestore`, `subscribeToCustomerOrders`, `submitOrderWithTrustedInterface` (Cloud Function gated off -> dev COD simulation), `subscribeToOrderTracking` (3 listeners), `subscribeToAuthorizedDeliveryLocation` (`GPS_TRACKING_ENABLED=false`) | `coupons`, `orders`, `orders/{id}/statusHistory`, `deliveryAssignments/{id}` | Source & rules verified (`BLOCKED` Cloud Function since `EXPO_PUBLIC_USE_FIREBASE_FUNCTIONS` is unset) |
| **Notifications (`notificationService.ts`)** | `requestNotificationPermission`, `registerAndSyncFcmDeviceToken`, `cleanupDeviceTokenOnLogout`, `subscribeToFcmInteractions`, `subscribeToCustomerNotifications`, `markNotificationAsReadInFirestore`, `markAllNotificationsAsReadInFirestore`, `updatePromotionalOptInOnDevice`, `getStableDeviceId`, `getPersistentDeviceId` (added in `BUG-009`) | `@react-native-firebase/messaging` + `users/{uid}/devices/{deviceId}`, `users/{uid}/notifications` | Local/typecheck verified; physical push receipt `NOT TESTED` |
| **Support/Reviews/Pharmacy (`supportReviewService.ts`, `pharmacyService.ts`)** | `createSupportTicketInFirestore`, `subscribeToCustomerSupportTickets`, `submitOrderReviewInFirestore`, `subscribeToCustomerReviews`, `submitPrescriptionFixture`, `fetchUserPrescriptions`, `saveMedicineReminder`, `fetchUserMedicineReminders`, `deleteMedicineReminder` | `supportTickets`, `reviews`, `prescriptions`, `medicineReminders` | Typecheck verified; `SAMPLE_MEDICINES` active (`REAL_MEDICINE_SALES_ENABLED=false`) |

---

## 5. SQLite / Local Storage / Smart Shopping & External Integrations

- **Local Persistence (`localStorageService.ts`, `database.ts`, `orderOperationsService.ts`)**: `kv_store` table in `quickmart_local.db` persists guest/account carts, addresses, orders, budget, kitchen, dietary, expiry, lists, monthly plan, alerts (`BUG-006` fixed), saved-for-later, substitution prefs, quantity calculator prefs, returns, and pending payment recovery (`qm_pending_payment_*`). Meanwhile, **rewards, referrals, membership, family profiles/lists/carts, subscriptions, voice/assistant histories, feedback drafts, wishlist, recentlyViewed, and recentSearches** remain in-memory only (`lost on app restart`).
- **Offline Smart-Shopping Engines (26 modules)**: All 12 smart-shopping modules, AI assistant (`deterministic_rule_based`), support FAQ bot, and voice/OCR/barcode scanner (`voice_stt`, `handwritten_ocr`, `visual_search`, `generative_ai` all `pending_approval`) execute deterministically offline over local JSON/SQLite state — **none call external AI/LLM/STT/Vision APIs**.
- **External Integrations**:
  - **Razorpay**: Test Mode ONLY (`rzp_live_*` blocked on client & server). Web injects `https://checkout.razorpay.com/v1/checkout.js`; native uses `react-native-razorpay`.
  - **GPS / Geocoding**: `expo-location` foreground GPS + OS reverse geocoder (`navigator.geolocation` on Web without reverse geocoding). Live delivery rider GPS map is gated off (`GPS_TRACKING_ENABLED = false`).
