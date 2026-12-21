# QuickMart API Bug Report

> Defects identified and verified during the QuickMart complete API audit (backend NestJS/Prisma, Admin Portal, Customer Mobile/Web app, Cloud Firestore, and SQLite persistence).

---

## Summary Matrix

| Bug ID | Severity | Area | Status | Summary |
|---|---|---|---|---|
| **BUG-001** | **P1** | Backend Auth (`forgotPassword`) | **FIXED & VERIFIED** | Returned `devResetToken` whenever `NODE_ENV !== 'production'`, risking leak in staging (`APP_ENV=staging`) |
| **BUG-002** | **P1** | Admin RBAC (`getDashboardData`) | **FIXED & VERIFIED** | Ignored custom `RolePermission` overrides from PostgreSQL, leaking module slices |
| **BUG-003** | **P0** | Commerce Coupons (`createOrder`) | **FIXED & VERIFIED** | Concurrent checkouts bypassed `coupon.usageLimit` (`usedCount=2` on limit `1`) |
| **BUG-004** | **P2** | Catalog Pagination (`listProducts`) | **FIXED & VERIFIED** | `price_asc`/`price_desc` and `inStockOnly` applied after DB `take`/`skip`, breaking page ordering |
| **BUG-005** | **P2** | Mobile API Client (`apiClient.ts`) | **FIXED & VERIFIED (TSC/Code)** | `rotateAccessToken` lacked timeout; internal timeout set `aborted: true`, leaving Home/Explore spinners hung |
| **BUG-006** | **P2** | Local Storage (`database.ts`) | **FIXED & VERIFIED** | `toggleProductAlertPauseDB` & `deleteProductAlertDB` mutated memory without calling `saveLocalRecord` |
| **BUG-007** | **P3** | Checkout UI (`CheckoutModal.tsx`) | **FIXED & VERIFIED (TSC/Code)** | Hardcoded `"COD (Dev Simulation)"` even on real NestJS COD orders |
| **BUG-008** | **P2** | Cart Timer Cleanup (`AppContext.tsx`) | **FIXED & VERIFIED (TSC/Code)** | `logout()` did not cancel pending 200ms `cartSyncTimersRef` writes |
| **BUG-009** | **P2** | FCM Device Registry (`notificationService.ts`) | **FIXED & VERIFIED (TSC/Code)** | Generated random in-memory device ID every launch, orphaning `users/{uid}/devices/*` docs |
| **BUG-010** | **P1** | Catalog Authority Split (`PG` vs `Firestore`) | **OPEN (Data/Infra Approval)** | PG holds 110 products (`seed.ts` omits `products.ts`), missing Milk/Tomato/Rice vs 447 in Firestore & 536 in app bundle |
| **BUG-011** | **P1** | Mobile `localhost` Default (`.env`, `eas.json`) | **OPEN (Config/Env)** | `EXPO_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1` fails on physical mobile without `adb reverse` / LAN IP |
| **BUG-012** | **P0** | Firestore Rules (`firestore.rules`) | **FIXED & VERIFIED (Local Rules; Deploy Pending)** | Removed legacy `!('role' in token)` admin bypass, blocked self-setting `emailVerified`, scoped admin writes by role, enforced deterministic `rev_{orderId}_{uid}` reviews & field whitelists |
| **BUG-013** | **P1** | Backend Warehouse & Staff Security | **FIXED & VERIFIED** (`failedAttempts`/`reset` maps open) | Enforced symmetric `RolesGuard` portal isolation on all customer routes, server-side `staff_warehouse_assignments` + batch warehouse check, and `firebaseIdToken` re-auth on `DELETE /customers/me` |
| **BUG-014** | **P1** | Admin Portal Contracts & Unwired Screens | **FIXED & VERIFIED** | Aligned `SettingsPage` (`super_admin` write gate + read-only UI banner), `OrdersPage` (`ALLOWED_ORDER_TRANSITIONS`), and `AdminUpdateOrderStatusDto` (`ORDER_STATUSES`); added `inventoryTx`, `announcements`, & `lastAdminResponse` to `dashboard-data`; persisted `SupportMessage` replies in `PATCH /admin/support/requests/:id/status`; wired live reconciliation, analytics, promotions, subscriptions, product-requests, monitoring & backup APIs (`PharmacyPage` remains explicit Sample Mode; `PickingPackingPage`/`DeliveryOpsPage` local triage tables) |
| **BUG-015** | **P2** | Cancellation & Stock Accounting (`CommerceService`/`AdminService`) | **OPEN (Business Logic)** | `createOrder` decrements `stockAvailable` while `FulfillmentService` also increments `stockReserved`; `cancelOrder` skips `OrderStatusHistory`/refund/reward reversal; `AdminService.updateOrderStatus('Cancelled')` skips stock restore |
| **BUG-016** | **P2** | Frontend Auth Startup Race & Unused Wrappers | **OPEN (Frontend Auth/Sync)** | `init()` vs `onAuthStateChanged` can leak 7 Firestore listeners; `ensureBackendSessionFromFirebase` accepts cached token without verifying matching UID; backend-only users never load `/orders` or `Profile` `/addresses` and `updateProfile` omits phone |

---

## Fixed Defects (With Root Causes & Retest Evidence)

### BUG-001 — Password Reset Token Exposure Outside Development (`P1`)
- **Affected Function & Endpoint**: `AuthService.forgotPassword` — `POST /api/v1/auth/forgot-password`
- **File**: [auth.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/auth/auth.service.ts#L441-L449)
- **Root Cause**: Returned `devResetToken` whenever `process.env.NODE_ENV !== 'production'`, ignoring `APP_ENV=staging` (which uses `resolveAppEnv()`).
- **Correction**: Gated `devResetToken` behind `process.env.NODE_ENV !== 'production' && resolveAppEnv(process.env) === 'development'`.
- **Retest**: `TC-AUTH-05` (`verify_complete_api_suite.js`) **PASS** in development (`NODE_ENV=development`), `npx tsc --noEmit` & `verify_phase9a_security.js` **PASS**.

### BUG-002 — Custom Role Permissions Ignored in Admin Dashboard Payload (`P1`)
- **Affected Function & Endpoint**: `AdminService.getDashboardData` — `GET /api/v1/admin/dashboard-data`
- **File**: [admin.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/admin/admin.service.ts#L627-L645)
- **Original Reproduction**: Revoking `orders` module from `order_manager` via `PUT /admin/roles-permissions/order_manager` still returned `19` orders in `GET /admin/dashboard-data` (`TC-RBAC-CUSTOM` **FAIL** pre-fix).
- **Root Cause**: Passed only `actorRoles` to `resolveEffectiveAdminAccess(actorRoles)` without loading custom `RolePermission` rows from PostgreSQL.
- **Correction**: Queried PostgreSQL `role.findMany({ where: { code: { in: [...ADMIN_ROLE_CODES] } }, include: { permissions: { include: { permission: true } } } })` and passed `customModulesByRole` to `resolveEffectiveAdminAccess(actorRoles, customModulesByRole)`.
- **Retest**: `TC-RBAC-CUSTOM` **PASS** (`orders=[]` when `orders` module revoked from `order_manager`).

### BUG-003 — Concurrent Checkout Coupon `usageLimit` Race Condition (`P0`)
- **Affected Function & Endpoint**: `CommerceService.createOrder` — `POST /api/v1/orders`
- **File**: [commerce.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/commerce/commerce.service.ts#L285-L300)
- **Original Reproduction**: Two concurrent `POST /orders` requests using a test coupon with `usageLimit: 1` both returned `201 Created`, incrementing `usedCount` to `2` (`TC-CPN-RACE` **FAIL** pre-fix).
- **Root Cause**: `usedCount < usageLimit` was checked before `$transaction`, while `tx.coupon.updateMany` only filtered `{ code, isActive: true }`.
- **Correction**: Propagated `couponUsageLimit` from `evaluatePreview` and added `usedCount: { lt: evalRes.couponUsageLimit }` inside the atomic `tx.coupon.updateMany` `where` condition.
- **Retest**: `TC-CPN-RACE` **PASS** — under concurrent `Promise.all` checkout, only 1 order succeeds and `usedCount=1`.

### BUG-004 — Broken Cross-Page Price Sorting & `inStockOnly` Pagination (`P2`)
- **Affected Function & Endpoint**: `CatalogService.listProducts` — `GET /api/v1/products`
- **File**: [catalog.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/catalog/catalog.service.ts#L258-L299)
- **Original Reproduction**: `GET /products?category=grocery&sort=price_asc&limit=5&offset=0` returned max price `89900` paise while `offset=5` returned min price `5500` paise (`TC-PROD-02` **FAIL** pre-fix).
- **Root Cause**: DB `findMany` ordered by `name asc` with `take`/`skip` before in-memory variant `pricePaise` sorting and `inStockOnly` filtering.
- **Correction**: When sorting by price or filtering `inStockOnly`, fetches matched candidates (`take: 500`, `skip: 0`), filters net stock and sorts by price across the matched set, then slices `[offset, offset + limit]`.
- **Retest**: `TC-PROD-02` **PASS** (`p1Max=7500 <= p2Min=7500`).

### BUG-005 — Refresh Fetch Without Timeout & Spinner Hang on Request Timeout (`P2`)
- **Affected Functions**: `rotateAccessToken`, `apiRequest`
- **File**: [apiClient.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/apiClient.ts#L55-L200)
- **Root Cause**: `rotateAccessToken` called `fetch('/auth/refresh')` with no timeout; `apiRequest` flagged timer-triggered aborts with `aborted: true`, causing `HomeScreen` / `ExploreScreen` to return early without clearing `searchLoading` / `deptLoading`.
- **Correction**: Added a 10s `AbortController` timeout to `rotateAccessToken`, tracked `timedOut`, and returned `{ ok: false, status: 0, error: 'Request timed out. Please try again.' }` without `aborted: true` on internal timeouts.
- **Retest**: TypeScript (`npx tsc --noEmit`) **PASS** (`verify_search_cart_category_fix.js --live` **PASS**).

### BUG-006 — Alert Pause/Delete Not Persisted to SQLite (`P2`)
- **Affected Functions**: `toggleProductAlertPauseDB`, `deleteProductAlertDB`
- **File**: [database.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/database.ts#L2029-L2060)
- **Original Reproduction**: Calling `toggleProductAlertPauseDB` updated in-memory `productAlertsStore`, leaving `qm_alerts_<key>` in SQLite KV at `'active'` (`TC-LOCAL-01` **FAIL** pre-fix).
- **Correction**: Added `await saveLocalRecord(\`qm_alerts_${key}\`, updated);` in both functions.
- **Retest**: `TC-LOCAL-01` **PASS** (paused status & deletion persisted cleanly to KV store).

### BUG-007 — Real Backend COD Orders Labeled "Dev Simulation" (`P3`)
- **Affected Component**: `CheckoutModal`
- **File**: [CheckoutModal.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/components/CheckoutModal.tsx#L404-L423)
- **Correction**: Switched confirmation reference/message dynamically using `Boolean((res.order as any)?.isSimulatedDevOrder)`.
- **Retest**: TypeScript (`npx tsc --noEmit`) **PASS**.

### BUG-008 — Pending Debounced Cart Writes Not Cancelled on Logout (`P2`)
- **Affected Function**: `AppProvider.logout`
- **File**: [AppContext.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/context/AppContext.tsx#L1954-L1958)
- **Correction**: Cleared all timers in `cartSyncTimersRef.current` at the top of `logout()`.
- **Retest**: TypeScript (`npx tsc --noEmit`) & `verify_auth_fix.js --live` **PASS**.

### BUG-009 — Ephemeral FCM Device ID Orphaned `users/{uid}/devices` Docs (`P2`)
- **Affected Functions**: `registerAndSyncFcmDeviceToken`, `cleanupDeviceTokenOnLogout`, `updatePromotionalOptInOnDevice`
- **File**: [notificationService.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/src/services/notificationService.ts#L42-L67)
- **Correction**: Added `getPersistentDeviceId()` persisted in SQLite (`qm_fcm_device_id`), keeping `getStableDeviceId()` exported for compatibility.
- **Retest**: TypeScript (`npx tsc --noEmit`) **PASS**.

### Test Fixture Fix — `verify_phase8d_backend.js` Unit Mock Update
- **File**: [verify_phase8d_backend.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_phase8d_backend.js#L118-L165)
- **Root Cause**: Unit mocks for `confirmCodCollection` and `createRefund` only stubbed `prisma.order.findUnique`, whereas `PaymentsService` was updated to call `prisma.order.findFirst`.
- **Correction**: Added `findFirst` stubs matching `findUnique` in both unit test cases; suite now passes `12/12`.

### BUG-012 — Firestore Security Rules Wildcard Role, Self-Verify & Unscoped Admin Writes (`P0`)
- **Affected Resource**: [firestore.rules](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/firestore.rules)
- **Root Cause**: `hasAdminRole` permitted admin tokens missing a `role` claim; `isValidCustomerProfile` let users set `emailVerified: true` arbitrarily; `products`, `categories`, `coupons`, `orders`, `payments`, `supportTickets`, and `reviews` used coarse `isAdmin()` or lacked deterministic duplicate-review and field whitelist checks.
- **Correction (Local Only — Not Deployed)**:
  - Required explicit `request.auth.token.role is string && request.auth.token.role in allowedRoles` in `hasAdminRole`.
  - Gated `emailVerified == true` on `request.auth.token.email_verified == true`.
  - Scoped admin read/write permissions by role across `notifications`, `products`, `categories`, `coupons`, `orders`, `deliveryAssignments`, `supportTickets`, `reviews`, and `payments`.
  - Added field whitelists (`hasOnly(...)`) on `devices`, `supportTickets`, `reviews`, `prescriptions`, and `medicineReminders`; restricted prescription deletion to `'Verification Pending'`; enforced deterministic `reviewId == 'rev_' + orderId + '_' + uid`.
- **Retest**: `TC-SEC-RULES` in `verify_complete_api_suite.js` **PASS**. Manual publish command when ready: `firebase deploy --only firestore:rules`.

### BUG-013 — Backend Staff/Customer Portal Isolation, Warehouse Scoping & Firebase Account Deletion (`P1`)
- **Affected Files**: [roles.guard.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/common/guards/roles.guard.ts), [customers.controller.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/customers/customers.controller.ts), [cart.controller.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/cart/cart.controller.ts), [commerce.controller.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/commerce/commerce.controller.ts), [smart-living.controller.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/smart-living/smart-living.controller.ts), [payments.controller.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/payments/payments.controller.ts), [fulfillment.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/fulfillment/fulfillment.service.ts), [customer.dto.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/customers/dto/customer.dto.ts), [customers.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/customers/customers.service.ts)
- **Root Cause**: Customer controllers accepted `admin` portal tokens; `verifyPickingAndPacking` trusted caller-supplied `dto.staffWarehouseId` and skipped batch warehouse checks; `DELETE /customers/me` required a password that Firebase-exchanged users do not hold.
- **Correction**:
  - Updated `RolesGuard` to block `portal === 'admin'` on customer-only routes (`403 Customer portal authentication is required.`) and applied `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles('customer')` across customer endpoints.
  - Added server-side `BusinessSetting('staff_warehouse_assignments')` lookup and `batch.warehouseId !== order.warehouseId` check in `FulfillmentService.verifyPickingAndPacking`.
  - Added optional `firebaseIdToken` verification via `verifyFirebaseIdToken` in `DELETE /api/v1/customers/me` while preserving password verification.
- **Retest**: `TC-SEC-PORTAL` **PASS** (`4/4` admin calls to customer routes returned `403`), `TC-SEC-FB-DEL` **PASS** (`401`), `verify_phase9a_security.js` **13/13 PASS**, `verify_separate_logins.js` **5/5 PASS**, `verify_phase10b_release_readiness.js` **PASS**.

### BUG-014 — Admin Portal RBAC/Status Mismatches, Missing Dashboard Slices, Dropped Support Replies & Unwired Analytics (`P1`)
- **Affected Files**:
  - Backend: [admin.dto.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/admin/dto/admin.dto.ts), [operations.dto.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/operations/dto/operations.dto.ts), [operations.controller.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/operations/operations.controller.ts), [operations.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/operations/operations.service.ts), [admin.service.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/src/admin/admin.service.ts)
  - Admin Portal: [App.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/admin-dashboard/src/App.tsx), [adminApi.ts](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/admin-dashboard/src/services/adminApi.ts), [OrdersPage.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/admin-dashboard/src/pages/OrdersPage.tsx), [GovernancePages.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/admin-dashboard/src/pages/GovernancePages.tsx), [Phase8DOperationsPages.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/admin-dashboard/src/pages/Phase8DOperationsPages.tsx), [Phase8EAnalyticsPages.tsx](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/admin-dashboard/src/pages/Phase8EAnalyticsPages.tsx)
- **Root Causes**:
  1. `AdminUpdateOrderStatusDto` permitted legacy labels (`Preparing`, `Order Placed`, `Packed`, etc.) while `OrdersPage` offered `Confirmed -> Preparing` and `Out for Delivery -> Cancelled` transitions rejected (`400`) by `assertValidOrderTransition`.
  2. `SettingsPage` rendered editable controls to `store_manager` while `PUT /admin/settings/:key` restricts writes to `@Roles('super_admin')` (`403`).
  3. `AdminService.getDashboardData` omitted `inventoryTx`, `announcements`, and persisted `SupportMessage` replies, and `UpdateSupportStatusDto`/`updateSupportRequestStatus` dropped `reply`.
  4. Admin `FinancialReconciliationPage` and `Phase8EAnalyticsPages` computed purely from client arrays instead of calling `/admin/reconciliation/summary`, `/admin/analytics/*`, `/admin/promotions`, `/admin/subscriptions`, `/admin/product-requests`, `/admin/monitoring/events`, and `/admin/backups/policy`.
- **Corrections**:
  - Synchronized `AdminUpdateOrderStatusDto` (`@IsIn(ORDER_STATUSES)`) and `OrdersPage` `ALLOWED_NEXT` strictly with `ALLOWED_ORDER_TRANSITIONS` (keeping only legacy Firestore key read compatibility).
  - Enforced `adminUser.role === 'super_admin'` read-only UI guard & banner in `SettingsPage`.
  - Added optional `reply` to `UpdateSupportStatusDto` persisting `SupportMessage` rows in PostgreSQL, and returned `inventoryTx`, `announcements`, and `tickets[].lastAdminResponse` (RBAC-gated) in `GET /api/v1/admin/dashboard-data`, consumed by `App.tsx` + `SupportPage`.
  - Added typed API clients in `adminApi.ts` and wired `FinancialReconciliationPage` and all 6 sections of `Phase8EAnalyticsPages.tsx` cleanly in PostgreSQL mode (`!isFirebaseWebConfigured`) with role guards (`delivery` analytics, `backups/policy`) while preserving Firebase fallback mode.
- **Retest**: `TC-BUG014-DASH`, `TC-BUG014-SUP`, `TC-BUG014-ORD-RBAC` (`32/32 PASS` in `verify_complete_api_suite.js`), `admin-dashboard` `npm run build` **PASS** (strict CSP preserved), `backend-api` `tsc --noEmit && npm run build` **PASS**, `verify_separate_logins.js` (**5/5**), `verify_phase9a_security.js` (**13/13**), `verify_admin_staff_rbac.js` (**6/6**), `verify_phase8e_backend.js` (**15/15**), `verify_phase10b_release_readiness.js` (**PASS**).

---

## Remaining Open Defects (Architecture / Multi-Instance / Feature Gaps)

1. **BUG-010 (P1 — Data Split)**: PostgreSQL has 110 seeded products (`seed.ts` omits `src/data/products.ts`), while Firestore has 447 and the mobile bundle has 536. `GET /api/v1/search?q=milk` returns `0` rows from PostgreSQL; UI displays `32` results via client-side merge with local/Firestore products.
2. **BUG-011 (P1 — Mobile Config)**: `.env` & `eas.json` (`development`) point to `http://localhost:4000/api/v1` without emulator/LAN host logic; staging/prod examples use placeholder `.example` domains.
3. **BUG-013B (P2 — Process-Local Auth State)**: `AuthService.failedAttempts` and `passwordResetTokens` remain in-memory `Map`s (would reset on restart and are not shared across multiple replicas; Redis store recommended before multi-instance prod scaling).
4. **BUG-015 (P2 — Cancellation/Inventory Consistency)**: `createOrder` decrements `stockAvailable` while `FulfillmentService.reserveStockForCheckout` increments `stockReserved`; `cancelOrder` and `AdminService.updateOrderStatus('Cancelled')` handle stock/history/refunds inconsistently.
5. **BUG-016 (P2 — Client Auth Race & Persistence Gaps)**: `AppContext` `init()` vs `onAuthStateChanged` can race; `ensureBackendSessionFromFirebase` does not validate matching UID on cached tokens; 6 Smart Living backend wrappers and `listOrders`/`getCategories`/`previewCheckout` are unused; `database.ts` keeps rewards/referrals/membership/family/subscriptions/wishlist/recentSearches in-memory only; Firestore `products/101` stores `id: "101"` as string while `verify_firestore_product.js` asserts number `101`.
