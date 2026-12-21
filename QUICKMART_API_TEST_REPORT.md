# QuickMart API Test Report

> Comprehensive live HTTP, database (PostgreSQL 16 + Cloud Firestore `quickmart-9d228` + SQLite), security, and unit regression report executed on `2026-12-07`. All tokens, secrets, passwords, and real customer PII have been sanitized/omitted.

---

## 1. Execution Coverage & Suite Summary

- **Total Discovered Backend REST Endpoints**: `100` across `16` controllers (`46` directly exercised via live HTTP/DB in `verify_complete_api_suite.js`, `verify_phase10a_infrastructure.js`, `verify_phase10b_release_readiness.js`, `verify_razorpay_payments.js`, `verify_separate_logins.js`, and `verify_a_to_z_qa.js`; additional `Fulfillment`, `Delivery`, `Returns`, `Operations`, and `Analytics` logic verified via NestJS service unit suites).
- **Direct REST Endpoint Live Execution Coverage**: `46 / 100` unique HTTP endpoints executed live (`46.0%`), with `166` executed suite assertions across the post-fix verification run:
  - **Executed Suite Cases Passed**: `165 / 166` (`99.40%` pass rate of executed suite checks)
  - **Executed Suite Cases Failed**: `1` (`verify_firestore_product.js`: doc `101` stored `"id": "101"` as string while script asserted number `101`)
  - **Blocked Cases**: Cloud Functions `httpsCallable('createOrder')` (`EXPO_PUBLIC_USE_FIREBASE_FUNCTIONS` unset), iOS / iPadOS simulator & device execution (Windows host), live Razorpay gateway network settlements (intentionally blocked in Test Mode), `firebase deploy --only firestore:rules` (pending user publish), and live Firebase Auth email/OTP SDK flows (SMS OTP stubbed; physical push notification delivery `NOT TESTED`).

---

## 2. Suite-by-Suite Execution Matrix (Latest Results After Final Edits)

| Verification Suite | Mode | Executed | Result | Notes |
|---|---|---:|---|---|
| [verify_complete_api_suite.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_complete_api_suite.js) | Live HTTP + PG + Local KV | `32` | **PASS (32/32)** | Pre-fix was `21/26`; post-fix `BUG-001`–`BUG-014` live run `32/32` |
| [verify_backend_api.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_backend_api.js) | Unit (built dist) | `10` | **PASS (10/10)** | Security utils, RolesGuard, Payments, Commerce, Auth, SmartLiving |
| [verify_phase8d_backend.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_phase8d_backend.js) | Unit (built dist) | `12` | **PASS (12/12)** | Order lifecycle, FEFO, COD/refund caps, delivery OTP/slots, reconciliation (mock `findFirst` synced) |
| [verify_phase8e_backend.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_phase8e_backend.js) | Unit (built dist) | `15` | **PASS (15/15)** | Expenses, P&L/sales analytics, promos, referrals, subscription governance |
| [verify_phase9a_security.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_phase9a_security.js) | Unit (built dist) | `13` | **PASS (13/13)** | Secret fail-fast, symmetric portal guard, warehouse/batch scoping, JwtStrategy, HttpExceptionFilter |
| [verify_admin_staff_rbac.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_admin_staff_rbac.js) | Unit (built dist) | `6` | **PASS (6/6)** | 7 admin roles, custom/default RBAC, super_admin self-protection |
| [verify_separate_logins.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_separate_logins.js) | Live HTTP + PG | `5` | **PASS (5/5)** | Customer vs Admin portal separation (`403` cross-portal blocks) |
| [verify_razorpay_payments.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/backend-api/test/verify_razorpay_payments.js) | Live HTTP + PG | `13` | **PASS (13/13)** | Order intent, HMAC verify, invalid sig reject, webhook dedupe, refunds |
| `verify_phase10a_infrastructure.js` | Live HTTP + PG | `1` (+50 load) | **PASS** | DB counts (`9` roles, `5` warehouses, `88` cats, `110` products, `134` variants, `634` inventory, `5` coupons), 50/50 burst |
| `verify_phase10b_release_readiness.js` | Live HTTP + PG | `1` | **PASS** | Account deletion (`401`/`200`/`409`/`403`) & release config audit |
| [verify_search_cart_category_fix.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_search_cart_category_fix.js) | Live HTTP + Frontend TS | `2` | **PASS (2/2)** | All=100, Grocery=38, Elec=6, PC=50/47, Cafe=9; frontend search & cart math |
| [verify_auth_fix.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_auth_fix.js) | Live HTTP + Frontend | `4` | **PASS (4/4)** | API normalization, sanitization, registration/login/reset/logout |
| [verify_checkout_auth_fix.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_checkout_auth_fix.js) | Live HTTP + RS256 Unit | `12` | **PASS (12/12)** | Firebase token bridge, draft preservation, checkout SKU resolution |
| [verify_a_to_z_qa.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_a_to_z_qa.js) | Live HTTP + Offline + Security | `3` (43 HTTP calls) | **PASS (3/3)** | Avg `43.2ms`, catalog/search/billing/Rx/IDOR/deletion |
| `verify_phase11a.js` / `verify_phase11c.js` / `verify_cross_platform.js` | Frontend Unit | `20` | **PASS (20/20)** | Smart kitchen, recipes, budget, responsive web/mobile compatibility |
| [verify_firestore_catalog.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_firestore_catalog.js) | Live Firestore Admin SDK | `6` | **PASS (6/6)** | `28` categories, `447` products, doc `101`, category/featured queries |
| [verify_firestore_product.js](file:///c:/Users/illur/OneDrive/Desktop/my%20projects/mobile%20app%20both%20IOS%20AND%20ANDROID/QuickMart/scripts/verify_firestore_product.js) | Live Firestore Admin SDK | `12` checks | **FAIL (11/12)** | Live doc `101` (`Apple`, ₹180) exists, `"id": "101"` is string vs script number assertion |
| TypeScript (`tsc --noEmit` + Vite build) | Static (`QuickMart`, `backend-api`, `admin-dashboard`) | `3` | **PASS (3/3)** | Zero errors after `BUG-014` edits; strict CSP preserved in `dist/index.html` |

---

## 3. Detailed `verify_complete_api_suite.js` Cases (Post-Fix Live Run)

| Case ID | Group | Operation & Assertions | Pre-Fix | Post-Fix |
|---|---|---|---|---|
| `TC-HLTH-01` | Health | `GET /health`, `/health/live`, `/health/ready` (`db=connected`) | PASS | **PASS** (`42.6ms`) |
| `TC-CORS-01` | Config | `OPTIONS` `http://localhost:5173` allowed; evil origin rejected | PASS | **PASS** |
| `TC-AUTH-01` | Authentication | `POST /auth/register` (Customers A, B + isolated Admin test user) | PASS | **PASS** (`309.3ms`) |
| `TC-AUTH-02` | Authentication | `POST /auth/customer/login` & `/admin/login` cross-portal `403` checks | PASS | **PASS** (`282.4ms`) |
| `TC-AUTH-03` | Profile | `GET /auth/me`, `GET /customers/me`, `PATCH /customers/me` | PASS | **PASS** (`6.6ms`) |
| `TC-AUTH-04` | Authentication | `POST /auth/refresh` token rotation + old refresh reuse `401` | PASS | **PASS** (`17.4ms`) |
| `TC-AUTH-05` | Authentication | `POST /auth/forgot-password`, `/reset-password`, old pw `401` | PASS | **PASS** |
| `TC-AUTH-06` | Authentication | Missing/invalid JWT & invalid Firebase exchange rejected (`401`) | PASS | **PASS** |
| `TC-CAT-01` | Categories | `All=100`, `Grocery=38`, `Elec=6`, `PC=47`, `Cafe=9`, `Unknown=0` | PASS | **PASS** |
| `TC-PROD-01` | Products | `GET /products/:id`, `/compare`, missing ID `404` | PASS | **PASS** |
| `TC-PROD-02` | Filters/Sorting | Cross-page `sort=price_asc` (`p1Max=7500 <= p2Min=7500`) | **FAIL (`BUG-004`)** | **PASS** |
| `TC-FILT-01` | Filters/Sorting | `minPricePaise=2000&maxPricePaise=15000&inStockOnly=true` | PASS | **PASS** |
| `TC-SRCH-01` | Search | Exact, partial, case, whitespace, brand, subcat, no-match (`0`), long query (`0`), `grocery+apple` (`>0`), `electronics+apple` (`0`) | PASS | **PASS** (`10/10`) |
| `TC-CART-01` | Cart | Add, qty `2`, negative `400`, over-stock `400`, concurrent `PUT`, qty `0` remove, `/cart/merge-guest`, `DELETE /cart` | PASS | **PASS** |
| `TC-ADDR-01` | Addresses | Add, list, invalid PIN `400`, Customer B IDOR `PATCH`/`DELETE` `403` | PASS | **PASS** (`24.4ms`) |
| `TC-CHK-01` | Checkout/Coupons | Authoritative preview (`36000` paise), `totalPaise` tamper `400`, `TESTFLAT50` valid, `TESTEXPIRED`/`FAKE` rejected | PASS | **PASS** |
| `TC-CPN-RACE` | Coupons/Concur | Concurrent orders on coupon `usageLimit=1` enforce `usedCount=1` | **FAIL (`BUG-003`)** | **PASS** |
| `TC-ORD-01` | Orders | COD order, `Idempotency-Key` dedupe, Customer B `GET` `403`, cancel | PASS | **PASS** |
| `TC-PAY-01` | Payments | Razorpay order, bad sig `401`, HMAC verify `Captured`, webhook bad-sig `401` & duplicate `eventId` dedupe | PASS | **PASS** |
| `TC-SMART-01` | Smart Living | All 10 Smart Living endpoints (`17/17` calls: kitchen, lists, meal-plans, alerts, rewards, spending-savings, family, subscriptions, feedback, tickets) | PASS | **PASS** |
| `TC-LOCAL-01` | SQLite Local | `upsertProductAlertDB`, `toggleProductAlertPauseDB`, `deleteProductAlertDB` KV persistence | **FAIL (`BUG-006`)** | **PASS** |
| `TC-ADM-01` | Admin/RBAC | Guest `401`, Customer `403`, all `23` Admin GET routes `200` | PASS | **PASS** |
| `TC-JRN-06` | Tracking/Lifecycle | Admin `PATCH /admin/orders/:id/status` (`Picking`), Customer `GET /orders/:id` sees `Picking`, invalid transitions `400` | PASS (after DTO key align) | **PASS** |
| `TC-RBAC-CUSTOM` | Admin RBAC | Revoking `orders` on `order_manager` clears `orders[]` in `GET /admin/dashboard-data` | **FAIL (`BUG-002`)** | **PASS** |
| `TC-BUG014-DASH` | Admin Portal `BUG-014` | `GET /admin/dashboard-data` returns live `inventoryTx` (`2`) and `announcements` (`1`) | — | **PASS** |
| `TC-BUG014-SUP` | Admin Portal `BUG-014` | `PATCH /admin/support/requests/:id/status` persists `reply` into `SupportMessage` & `dashboard-data` | — | **PASS** |
| `TC-BUG014-ORD-RBAC` | Admin Portal `BUG-014` | Legacy `Preparing` returns `400`, `store_manager` `PUT /settings/default` returns `403`, UI aligned | — | **PASS** |
| `TC-SEC-PORTAL` | Security | Admin JWT blocked (`403`) on customer-only cart/profile/smart/checkout routes (`4/4`) | — | **PASS** |
| `TC-SEC-FB-DEL` | Security | `DELETE /customers/me` rejects invalid `firebaseIdToken` (`401`) | — | **PASS** |
| `TC-SEC-RULES` | Security | `firestore.rules` removes wildcard role bypass, blocks self-verify, deterministic reviews & immutable deletes | — | **PASS** |
| `TC-PERF-BURST` | Performance | 5-request parallel catalog/search burst (`wall=18.6ms`) | PASS | **PASS** |
| `TC-AUTH-07` | Authentication | `POST /auth/logout` revokes refresh token (`401` on replay) | PASS | **PASS** |

---

## 4. Database Query Verification Summary

- **PostgreSQL 16 (`quickmart_prod`, Prisma 6.19.3)**:
  - **PASS**: Parameterized Prisma ORM queries across `User`, `Role`, `RolePermission`, `Category`, `Subcategory`, `Product`, `ProductVariant`, `Inventory`, `Cart`, `CartItem`, `Address`, `Order`, `OrderItem`, `Payment`, `PaymentWebhookEvent`, `Coupon`, `AuditLog`, and Smart Living models.
  - **PASS**: Atomic `$transaction` inventory decrement + `Idempotency-Key` deduplication + atomic `usedCount < usageLimit` coupon enforcement (`BUG-003` fixed).
  - **PASS**: Clean isolated `apitest_*` setup & teardown verified (`check_db.js` confirmed exact `110` seeded products & `5` seeded coupons preserved).
- **Cloud Firestore (`quickmart-9d228`, Admin SDK)**:
  - **PASS**: `categories` (`28` docs) and `products` (`447` docs) live queries & schema types (`verify_firestore_catalog.js` `6/6`).
  - **FAIL**: Doc `products/101` field `id` is string `"101"` (`verify_firestore_product.js` `11/12`).
- **SQLite (`quickmart_local.db` `kv_store`)**:
  - **PASS**: `upsertProductAlertDB`, `toggleProductAlertPauseDB`, and `deleteProductAlertDB` verified persisting cleanly after `BUG-006` fix (`TC-LOCAL-01`).

---

## 5. E2E Journey & Cross-Platform Coverage Status

| Journey / Platform | Classification | Notes |
|---|---|---|
| **Journey 1** (Register → Login → Profile Retrieve/Update) | **PASS** | Verified live via `TC-AUTH-01`, `TC-AUTH-03`, `verify_auth_fix.js` |
| **Journey 2** (All vs Grocery vs Category Search) | **PASS** | Live PG API `TC-CAT-01`/`TC-SRCH-01` **PASS** + Android device verified (`All=536` vs `Grocery=251`, `"milk"` search `32` items) |
| **Journey 3** (Add → `+` → `−` → Cart Sync & Subtotal) | **PASS** | Live API `TC-CART-01` **PASS** + Android device verified (`ADD +` → `1` → `2` / `₹432` → `View Cart` → `ADD +` / `₹364`) |
| **Journey 4** (Auth → Address → Checkout Validation → Test Payment/COD → Order Confirmation) | **PASS** | Verified live via `TC-CHK-01`, `TC-ORD-01`, `TC-PAY-01`, `verify_razorpay_payments.js` |
| **Journey 5** (Guest Browse/Cart → Auth Required → Auth → Cart Merge → Checkout) | **PASS** | Verified live via `TC-CART-01` (`/cart/merge-guest`) & `verify_checkout_auth_fix.js --live` (`12/12`) |
| **Journey 6** (Customer Test Order → Admin Order Status Update → Customer Tracking) | **PASS** | Verified live via `TC-JRN-06` |
| **Journey 7** (Cross-Device / Web + Android Shared Account Cart) | **PARTIAL / BLOCKED** | Customer account sync UI (`"Cart synced with your account"`) observed on Android `93856498`; simultaneous two-device real-time Playwright+ADB test `NOT TESTED` here |
| **Android Physical Device (`93856498` / `CPH2455`)** | **PASS (via ADB reverse)** | ADB connected, `adb reverse tcp:4000 tcp:4000` verified; unreversed physical mobile network `BLOCKED` by `localhost` `.env` (`BUG-011`) |
| **Web (Node/Browser HTTP)** | **PASS / NOT TESTED IN BROWSER** | CORS & REST endpoints verified; Admin Portal `npm run typecheck` **PASS**; interactive browser click-through skipped for Admin/Web after API fixes |
| **iOS / iPad / Android Tablet** | **BLOCKED / NOT TESTED** | Unavailable on Windows host without macOS/Xcode or tablet hardware |
| **Payment Gateways (Live Financial Transactions)** | **NOT APPLICABLE** | Intentionally blocked in Test Mode (`rzp_live_*` disallowed) |

---

## 6. Sanitized Request & Response Evidence

### Validated Checkout Preview (`POST /api/v1/checkout/preview`)
- **Request**: `{ "items": [{ "variantId": "<variantId>", "quantity": 2 }], "addressId": "<addressId>", "deliveryType": "standard" }` (Header: `Authorization: Bearer <redacted>`)
- **Response (`201 Created`)**: `{ "warehouseId": "WH-BLR-01", "postalCode": "560001", "containsRxItems": false, "bill": { "subtotalPaise": 36000, ... } }`

### Client Price-Tampering Rejection (`POST /api/v1/checkout/preview`)
- **Request**: `{ ..., "totalPaise": 1 }`
- **Response (`400 Bad Request`)**: `ValidationPipe` (`forbidNonWhitelisted: true`) rejects unwhitelisted field `property totalPaise should not exist`.

### Concurrent Coupon `usageLimit=1` Atomic Enforcement (`TC-CPN-RACE`, Post-Fix)
- **Action**: Two simultaneous `POST /api/v1/orders` requests using coupon code (`usageLimit: 1`, `usedCount: 0`).
- **Result**: One order returned `201 Created`; the competing transaction returned `409 Conflict` (`Coupon usage limit reached or unavailable during checkout.`); final `usedCount = 1`.
