# QuickMart — Cross-Platform Quick Commerce Platform

QuickMart is a full-stack quick-commerce grocery and essentials platform supporting **Android, iOS, and Web**, paired with a dedicated **NestJS + PostgreSQL (Prisma)** backend API and a separate **Admin Portal**.

> **Status Notes**
> - **Razorpay Payment Gateway**: Integrated in Test Mode architecture and currently **on hold** pending merchant onboarding & approval before live activation.
> - **Firebase**: Existing configuration kept **on hold**; PostgreSQL + NestJS JWT backend is the active core API.
> - **SMTP Email Sending**: Branded HTML templates, non-blocking event logging, and notification APIs are active; live Gmail STARTTLS socket delivery awaits approval to install `nodemailer` and real `SMTP_*` credentials.
> - **Public Policies**: Draft policy pages (`/privacy-policy`, `/terms`, `/refund-policy`, `/cancellation-policy`, `/shipping-policy`, `/account-deletion`, `/contact`, `/grievance-redressal`) are wired publicly pending owner confirmation of business details.

---

## 1. Technology Stack

| Layer | Technology |
| --- | --- |
| **Customer App (Android / iOS / Web)** | React Native, Expo SDK, TypeScript, local SQLite cache |
| **Backend API** | NestJS, TypeScript, Prisma ORM, PostgreSQL 16, JWT + Refresh Token Auth, RBAC |
| **Admin Portal** | React + Vite + TypeScript (hosted separately from the customer app) |
| **CI/CD** | GitHub Actions ([`.github/workflows/release-pipeline.yml`](.github/workflows/release-pipeline.yml)) |
| **Payments (On Hold)** | Razorpay (`react-native-razorpay` native SDK / Standard Checkout web, server-side signature verification) |
| **Notifications** | In-app `NotificationEvent` feed, read/unread state, opt-out preferences, HTML/text email templates |

---

## 2. Application Features

### Customer App (5 Primary Bottom Navigation Tabs)
1. **Home**: Delivery location selector, promotional banners, department tabs, Featured, Deals, Best Sellers, Fresh Arrivals, Healthy Shopping, Specialized Stores.
2. **Categories**: Parent/child category filtering, search, dietary/brand/price filters, sorting.
3. **Cart**: Persistent cart with quantity controls, coupon engine, PIN serviceability check, checkout validation.
4. **Live Track**: Order stages (`Confirmed` → `Packing` → `Ready for Dispatch` → `Out for Delivery` → `Delivered`), history, cancellation & return requests.
5. **Account**: Profile management, saved addresses, notification center & preferences, Smart Shopping modules, Help & Support, self-service **Delete Account**, and **Legal & Policies**.

### Public Business Policy Pages (No Login Required)
- `/privacy-policy`, `/terms`, `/refund-policy`, `/cancellation-policy`, `/shipping-policy`, `/account-deletion`, `/contact`, `/grievance-redressal`
- Payment Policy draft is held separately until Razorpay onboarding is finalized.

### Separate Admin Portal (`admin-dashboard/`)
- Dedicated staff login (`/auth/admin/login`), RBAC roles (`super_admin`, `store_manager`, `order_manager`, `customer_support`, etc.), catalog, inventory, warehouse, order management, analytics, and notification delivery logs.

---

## 3. System Architecture

```text
[ Customer App (Expo: Android / iOS / Web) ] ──┐
                                               ├──► [ NestJS REST API (/api/v1) ] ──► [ PostgreSQL 16 (Prisma) ]
[ Admin Portal (React + Vite, separate host) ] ┘         │
                                                         ├──► NotificationsModule (In-app + SMTP Templates)
                                                         ├──► PaymentsModule (Razorpay Test Mode — On Hold)
                                                         └──► AuditService / SystemEvent Logs
```

---

## 4. Installation Instructions

### Prerequisites
- Node.js 20+ (CI uses Node 22)
- npm (preserve committed `package-lock.json` lockfiles)
- PostgreSQL 16 (local or managed)
- Android Studio / JDK 17 (for local Android release APK builds)

### Install Dependencies
```bash
# Customer App
npm ci

# Backend API
cd backend-api && npm ci

# Admin Portal
cd ../admin-dashboard && npm ci
```

---

## 5. Backend & Database Configuration

```bash
cd backend-api
cp .env.example .env
# Edit .env with your local PostgreSQL DATABASE_URL and random 64-char JWT secrets

npx prisma generate
npx prisma migrate deploy   # Apply committed migrations without resetting data
npm run build
npm run start               # Listens on 0.0.0.0:4000/api/v1 (Swagger: /api/docs)
```

---

## 6. Environment Variable Instructions

Never commit real `.env` files, API keys, service account JSONs, keystores, or CSV key exports. Copy each template:
- Customer App: [`.env.example`](.env.example) → `.env.development` / `.env.staging` / `.env.production`
- Backend API: [`backend-api/.env.example`](backend-api/.env.example) → `backend-api/.env`
- Admin Portal: `admin-dashboard/.env.example` → `admin-dashboard/.env`
- Functions (if used): `functions/.env.example` → `functions/.env`

**Physical mobile devices**: Use your computer's LAN IP (e.g., `http://192.168.1.x:4000/api/v1`) or an HTTPS staging URL — never `localhost`.

---

## 7. API Documentation

When the backend is running locally:
- **Swagger / OpenAPI**: `http://127.0.0.1:4000/api/docs`
- **Health Check**: `GET /api/v1/health` and `GET /api/v1/health/ready`
- **Auth**: `/api/v1/auth/register`, `/api/v1/auth/customer/login`, `/api/v1/auth/admin/login`, `/api/v1/auth/forgot-password`
- **Notifications**: `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`, `PUT /api/v1/notifications/preferences`
- **Admin Notification Logs**: `GET /api/v1/admin/notifications/delivery-logs`
- Full endpoint inventory: [`QUICKMART_API_INVENTORY.md`](QUICKMART_API_INVENTORY.md)

---

## 8. Testing Instructions

```bash
# Customer App Typecheck & Static Verification
npx tsc --noEmit
node scripts/verify_policies.js
node scripts/verify_phase11a.js
node scripts/verify_phase11c.js

# Backend Typecheck, Build & Suites
cd backend-api
npm run build
node test/verify_separate_logins.js
node test/verify_phase8d_backend.js
node test/verify_phase8e_backend.js
node test/verify_phase9a_security.js
node test/verify_admin_staff_rbac.js
node test/verify_notifications_and_email.js
```

---

## 9. Android APK Generation

```bash
# Option A: Local Gradle Release APK (after configuring signing keystore outside Git)
cd android && ./gradlew assembleRelease

# Option B: EAS Build (Expo)
eas build --platform android --profile preview
```

Never commit `*.jks`, `*.keystore`, or generated `*.apk` / `*.aab` files to Git.

---

## 10. Deployment & Future Azure CI/CD Readiness

- **GitHub Actions CI**: Runs typecheck, Prisma generation, secret hygiene scan, builds, and unit/security tests on pushes/PRs to `main` and `staging`.
- **Azure Deployment Target (Future)**:
  - Host `backend-api` as a Dockerized service on **Azure App Service / Azure Container Apps** with **Azure Database for PostgreSQL Flexible Server**.
  - Store all secrets (`DATABASE_URL`, `JWT_*`, `SMTP_*`, `RAZORPAY_*`) in **Azure Key Vault / GitHub Actions Environment Secrets** (never in source code).
  - Host `admin-dashboard` separately via **Azure Static Web Apps** (or Vercel) with separate CORS & auth rules.
  - Probe `GET /api/v1/health/ready` as the deployment readiness gate and run `npx prisma migrate deploy` after taking a pre-deploy database snapshot.

---

## 11. Recommended Branch Strategy & Protection

- **`main`**: Production-ready branch. Protected (require PR, 1+ reviewer approval, passing `ci-verify` workflow, block force-push & deletion).
- **`staging`**: Pre-production integration & QA branch.
- **`feature/<short-name>`** / **`fix/<short-name>`**: Short-lived branches merged into `staging` (then promoted to `main`) via Pull Requests.
- Keep the GitHub repository **Private** until business owner explicitly approves visibility changes.
