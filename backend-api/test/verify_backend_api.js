const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const distDir = path.join(__dirname, '..', 'dist');
const money = require(path.join(distDir, 'common', 'money.util.js'));
const security = require(path.join(distDir, 'common', 'security.util.js'));
const { RolesGuard } = require(path.join(distDir, 'common', 'guards', 'roles.guard.js'));
const { PaymentsService } = require(path.join(distDir, 'payments', 'payments.service.js'));
const { CommerceService } = require(path.join(distDir, 'commerce', 'commerce.service.js'));
const { AuthService } = require(path.join(distDir, 'auth', 'auth.service.js'));
const { SmartLivingService } = require(path.join(distDir, 'smart-living', 'smart-living.service.js'));

async function runTests() {
  // 1. MoneyUtil: Integer-paise conversion & free threshold + Express + Gift Wrap + Plus Membership
  assert.strictEqual(money.toPaise(149.99), 14999, 'Rupee-to-paise rounding must be exact integer');
  const expressBill = money.computeAuthoritativeBill({
    subtotalPaise: 20000, // ₹200 (< ₹299 free threshold)
    warehouseDeliveryFeePaise: 2500,
    warehouseFreeThresholdPaise: 29900,
    deliveryType: 'express',
    containsRxItems: false,
    couponDiscountPaise: 5000, // ₹50 off -> ₹150 taxable goods
    isGift: true,
    giftWrapEnabled: true,
  });
  assert.strictEqual(expressBill.deliveryFeePaise, 2500 + 2900, 'Express fee = ₹25 base + ₹29 priority');
  assert.strictEqual(expressBill.handlingFeePaise, 500, 'Handling fee applies below waiver threshold');
  assert.strictEqual(expressBill.giftFeePaise, 1900, 'Gift wrap applies ONLY when isGift & giftWrapEnabled');
  assert.strictEqual(expressBill.taxPaise, Math.round((15000 * 500) / 10000), '5% GST on net goods');

  // 2. Rx Pharmacy blocks Express delivery & surcharge bypass
  const rxBill = money.computeAuthoritativeBill({
    subtotalPaise: 40000, // >= ₹299 free delivery
    warehouseDeliveryFeePaise: 2500,
    warehouseFreeThresholdPaise: 29900,
    deliveryType: 'express',
    containsRxItems: true,
  });
  assert.strictEqual(rxBill.effectiveDeliveryType, 'standard', 'Rx carts must downgrade express -> standard');
  assert.strictEqual(rxBill.deliveryFeePaise, 0, 'Rx downgrade removes express surcharge cleanly');

  // 3. SecurityUtil: Strong password policy & OTP/CVV/PAN leak blocking
  assert.strictEqual(security.validateStrongPassword('weak123').valid, false);
  assert.strictEqual(security.validateStrongPassword('QuickMart@2026').valid, true);
  assert.strictEqual(security.containsSensitivePaymentSecret('My CVV is 451 for order'), true);
  assert.strictEqual(security.containsSensitivePaymentSecret('My OTP 894123 failed'), true);
  assert.strictEqual(security.containsSensitivePaymentSecret('Tomatoes arrived bruised'), false);

  // 4. PaymentsService: Timing-safe HMAC SHA-256 verification
  const paySvc = new PaymentsService({}, { log: async () => {} });
  const testSecret = 'rzp_test_secret_12345';
  const orderId = 'order_ABC123';
  const payId = 'pay_XYZ789';
  const validSig = crypto
    .createHmac('sha256', testSecret)
    .update(`${orderId}|${payId}`)
    .digest('hex');
  assert.strictEqual(paySvc.verifyRazorpayHmacSignature(orderId, payId, validSig, testSecret), true);
  assert.strictEqual(paySvc.verifyRazorpayHmacSignature(orderId, payId, 'tampered_sig', testSecret), false);

  // 5. RolesGuard: Blocks customer role from Admin endpoints & permits authorized roles
  const reflectorMock = { getAllAndOverride: () => ['super_admin', 'store_manager'] };
  const rolesGuard = new RolesGuard(reflectorMock);
  assert.throws(
    () =>
      rolesGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => ({ user: { roles: ['customer'] } }) }),
      }),
    /Insufficient permissions/
  );
  assert.strictEqual(
    rolesGuard.canActivate({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => ({ user: { roles: ['store_manager'] } }) }),
    }),
    true
  );

  // 6. AuthService: Registration hashes password with bcrypt & strictly enforces customer role
  let capturedUserData = null;
  const authPrismaMock = {
    user: {
      findFirst: async () => null,
      create: async ({ data }) => {
        capturedUserData = data;
        return {
          id: 'u-1',
          fullName: data.fullName,
          email: data.email,
          phoneE164: data.phoneE164,
          emailVerified: false,
        };
      },
    },
    role: { upsert: async () => ({ id: 'role-cust', code: 'customer' }) },
    refreshToken: { create: async () => ({ id: 'rt-1' }) },
  };
  const jwtMock = { signAsync: async () => 'signed.jwt.token' };
  const authSvc = new AuthService(authPrismaMock, jwtMock, { log: async () => {} });
  const regRes = await authSvc.register({
    fullName: 'Ravalika <script>',
    email: 'Ravalika@Example.com',
    phoneE164: '+919876543210',
    password: 'QuickMart@2026',
  });
  assert.deepStrictEqual(regRes.user.roles, ['customer'], 'Registration forces customer role only');
  assert(capturedUserData.passwordHash.startsWith('$2'), 'Password must be bcrypt-hashed');
  assert(!capturedUserData.fullName.includes('<script>'), 'XSS tag stripped from fullName');

  // 7. CommerceService: Idempotency deduplication returns original order
  const commerceDedupeMock = {
    order: {
      findUnique: async () => ({ id: 'ord-existing', orderNumber: 'QM-EXISTING', totalPaise: 25000 }),
    },
  };
  const commerceSvc1 = new CommerceService(commerceDedupeMock, { log: async () => {} });
  const dedupeRes = await commerceSvc1.createOrder('u-1', { items: [], addressId: 'a1', deliveryType: 'standard', paymentMethod: 'COD' }, 'idem-key-12345');
  assert.strictEqual(dedupeRes.deduplicated, true, 'Duplicate Idempotency-Key returns existing order cleanly');

  // 8. CommerceService: Atomic inventory transaction rejects insufficient warehouse stock
  const commerceStockMock = {
    address: { findUnique: async () => ({ id: 'a1', userId: 'u-1', postalCode: '560100' }) },
    warehouse: { findMany: async () => [{ id: 'wh-1', serviceablePincodes: ['560100'], deliveryFeePaise: 2500, freeThresholdPaise: 29900 }] },
    productVariant: { findMany: async () => [{ id: 'v1', productId: 'p1', weightLabel: '1 kg', pricePaise: 10000, mrpPaise: 12000, product: { name: 'Rice', isActive: true, requiresPrescription: false } }] },
    order: { findUnique: async () => null },
    $transaction: async (cb) =>
      cb({
        inventory: {
          findUnique: async () => ({ id: 'inv-1', stockAvailable: 1, stockReserved: 0 }),
        },
      }),
  };
  const commerceSvc2 = new CommerceService(commerceStockMock, { log: async () => {} });
  await assert.rejects(
    () =>
      commerceSvc2.createOrder(
        'u-1',
        { items: [{ variantId: 'v1', quantity: 3 }], addressId: 'a1', deliveryType: 'standard', paymentMethod: 'COD' },
        'idem-key-stock-check'
      ),
    /Insufficient stock/
  );

  // 9. SmartLivingService: Rejects unowned orderId feedback & sensitive secrets in support
  const smartSvc = new SmartLivingService({
    order: { findUnique: async () => ({ id: 'ord-other', userId: 'other-user' }) },
  });
  await assert.rejects(
    () => smartSvc.submitFeedback('u-1', { orderId: 'ord-other', category: 'Delivery', rating: 5, comment: 'Great' }),
    /your own orders/
  );
  await assert.rejects(
    () => smartSvc.createSupportRequest('u-1', { requestType: 'ticket', summary: 'My OTP 123456 failed' }),
    /card numbers, CVV, PIN, or OTP/
  );

  // 10. Prisma schema contains all 29 required entities + idempotency constraint
  const schemaSrc = fs.readFileSync(path.join(__dirname, '..', 'prisma', 'schema.prisma'), 'utf8');
  [
    'model User', 'model Role', 'model Permission', 'model Address',
    'model Product', 'model Category', 'model Subcategory', 'model ProductVariant',
    'model Warehouse', 'model Inventory', 'model InventoryBatch', 'model Supplier', 'model Vendor',
    'model Cart', 'model CartItem', 'model Order', 'model OrderItem', 'model Payment', 'model Refund',
    'model Delivery', 'model Coupon', 'model RewardTransaction', 'model ShoppingList',
    'model HouseholdInventory', 'model MealPlan', 'model ProductAlert',
    'model CustomerFeedback', 'model SupportRequest', 'model AuditLog',
  ].forEach((m) => assert(schemaSrc.includes(m), `Missing Prisma model: ${m}`));
  assert(schemaSrc.includes('@@unique([userId, idempotencyKey])'), 'Order idempotency unique key required');

  console.log('ALL_BACKEND_API_TESTS_PASSED (10/10 security, commerce, payment & schema suites)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
