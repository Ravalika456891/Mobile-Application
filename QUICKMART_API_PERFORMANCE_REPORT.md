# QuickMart API Performance Report

> Measured against live NestJS Backend API (`http://127.0.0.1:4000/api/v1`) backed by local PostgreSQL 16 (`quickmart_prod`) on 2026-12-07. Cold = first invocation in test session; Warm = mean of subsequent 2 invocations.

---

## 1. Live Endpoint Latency & Payload Size

| Endpoint | Method | HTTP Status | Cold Latency (ms) | Warm Latency (ms) | Response Size (bytes) | Assessment |
|---|---|---:|---:|---:|---:|---|
| `GET /api/v1/health` | `GET` | `200` | `42.62` | `11.09` | `158` | Fast lightweight DB liveness check |
| `GET /api/v1/categories` | `GET` | `200` | `27.55` | `13.40` | `62,919` | `62.9 KB` payload (`88` categories + subcategories); acceptable on load, should stay cached when idle |
| `GET /api/v1/products?limit=100` | `GET` | `200` | `45.23` | `34.00` | `241,834` | **Heavy payload (`241.8 KB`)**; includes nested category, subcategory, variants & all warehouse inventories for 100 items |
| `GET /api/v1/products?category=grocery&limit=100` | `GET` | `200` | `27.58` | `22.12` | `86,759` | Filtered `38` products (`86.8 KB`), ~64% smaller than unfiltered `All` |
| `GET /api/v1/search?q=almond&limit=20` | `GET` | `200` | `24.07` | `22.69` | `19,319` | Fast indexed filter + in-memory multilingual scoring |
| `GET /api/v1/cart` | `GET` | `200` | `10.75` | `16.83` | `401` | Very fast compact JSON |
| `POST /api/v1/checkout/preview` | `POST` | `201` | `17.46` | `13.60` | `535` | Fast server-side paise calculation |
| `GET /api/v1/admin/dashboard-data` | `GET` | `200` | `52.38` | `46.45` | `177,715` | **Heavy query & payload (`177.7 KB`)**; runs 10-table `Promise.all` unconditionally (`2,124.43ms` cold observed under earlier module warm-up in prior run; `52.38ms` warm runtime) |
| `GET /api/v1/admin/analytics/sales` | `GET` | `200` | `48.05` | `14.39` | `808` | Fast in dev; **unbounded `Order` query risk** in large prod DBs (`AnalyticsService.loadNormalizedOrders`) |

---

## 2. Controlled Concurrency & Load Measurements

| Benchmark | Parameters | Result |
|---|---|---|
| **5-Request Catalog/Search Burst (`TC-PERF-BURST`)** | 5 parallel requests (`/products?limit=20`, `/products?category=grocery&limit=20`, `/search?q=milk`, `/search?q=rice`, `/categories`) | **Wall Time: `14.74 ms`** (`5/5` HTTP `200`) |
| **50-Request Concurrent Load Test (`verify_phase10a_infrastructure.js`)** | 50 concurrent API calls in baseline run | **`50/50` succeeded**, Wall Time: **`2,259 ms`**, Throughput: **`22.1 req/s`**, Avg: **`1,081.5 ms`**, p50: **`77.6 ms`**, p95: **`2,248.7 ms`** |
| **Rate Limit (`ThrottlerGuard`) Verification** | Burst across consecutive E2E auth/order test runs within 60s window | Enforced **`429 Too Many Requests`** cleanly when exceeding global `120 req/min` or endpoint limits (`10/min` register, `15/min` orders) |

---

## 3. Duplicate Calls, Unnecessary Fetches & Bottlenecks Identified

1. **Duplicate Startup Product Listener (`AppContext.tsx:508, 526, 543`)**:
   - On mount, `AppProvider` calls `fetchProductFromServerVerified('101')`, subscribes to the full `products` collection (`subscribeToProducts`), AND opens a redundant listener on `products/101` (`subscribeToProduct('101')`).
2. **Duplicate Post-Auth Sync (`AppContext.tsx:1152-1234, 1646-1662, 1815-1831`)**:
   - Firebase login/register flows manually trigger `ensureBackendSessionFromFirebase` + `completeCustomerPostAuth` while `onAuthStateChanged` fires the same exchange and cart merge in parallel.
3. **Admin Dashboard Over-Fetching (`AdminService.getDashboardData`)**:
   - Executes all 10 Prisma queries (categories, products+variants+inventories, up to 250 orders+items+address, all customers, coupons, delivery partners, warehouses, support tickets, audit logs, settings) on every call before filtering out unauthorized arrays at serialization (`AdminService.getDashboardData`). A `pharmacist` or `customer_support` session still causes the DB to read products/orders/customers on every refresh.
4. **Redundant & Unbounded Analytics Queries (`AnalyticsService`)**:
   - `AnalyticsService.loadNormalizedOrders` (`analytics.service.ts:38-66`) fetches all orders in the date window with 7 nested joins and no `take` limit.
   - `AnalyticsService.getProductAndWarehouseAnalytics` (`analytics.service.ts:230-240`) issues two separate full-table `prisma.inventory.findMany` queries in parallel.
   - `ReconciliationService.runReconciliation` fetches top 500 `orders` (desc) alongside 500 unordered `payments` and `refunds`, which does not correlate once >500 orders exist.
5. **Catalog Response Size (`GET /api/v1/products`)**:
   - Returns **`241.8 KB`** for 100 products because every variant includes full multi-warehouse `inventories[]` rows even on list views; pagination (`limit=20..40`) or leaner list projections is recommended for mobile cellular links.
6. **Price Sorting Query Bounds (`CatalogService.listProducts`)**:
   - Following the `BUG-004` fix, `price_asc`/`price_desc` and `inStockOnly` queries pull up to `500` matching rows so cross-page sorting is accurate across all 110 seeded products. If the PostgreSQL catalog later grows past 500 items, denormalizing `minPricePaise` / `netStock` onto `Product` or computing SQL aggregation via Prisma raw/indexed views will be needed for O(1) DB pagination.

---

## 4. Client Network Timeout & Debounce Behaviour

- **Home & Categories Search Debounce**: `Header.tsx` uses a `300 ms` input debounce with `lastCommittedQueryRef` protection + `AbortController` (`timeoutMs: 2500`) in `HomeScreen.tsx` & `ExploreScreen.tsx`, preventing stale keystroke responses from overwriting newer searches.
- **Timeout Recovery (`BUG-005` Fixed)**: Internal request timeouts (`apiClient.ts`) now set `{ ok: false, status: 0, error: 'Request timed out. Please try again.' }` instead of `aborted: true`, allowing UI retry states to appear and clearing loading spinners; `rotateAccessToken()` now enforces a 10s `AbortController` timeout.
