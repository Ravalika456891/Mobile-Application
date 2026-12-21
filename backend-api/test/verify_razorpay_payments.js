const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const BASE_URL = 'http://localhost:4000/api/v1';
const KEY_SECRET = 'qm_test_razorpay_secret_local_only';
const WEBHOOK_SECRET = 'qm_test_razorpay_webhook_local_only';

const backendRoot = path.join(__dirname, '..');
const repoRoot = path.join(backendRoot, '..');
const paymentsMod = require(path.join(backendRoot, 'dist', 'payments', 'payments.service.js'));

async function http(route, options = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.rawBody !== undefined ? options.rawBody : options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

function signRazorpayPayment(gatewayOrderId, gatewayPaymentId, secret = KEY_SECRET) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${gatewayOrderId}|${gatewayPaymentId}`)
    .digest('hex');
}

function signRazorpayWebhook(rawBody, secret = WEBHOOK_SECRET) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function runTests() {
  const prisma = new PrismaClient();
  const createdOrderIds = [];
  const createdUserEmails = [];

  try {
    // 1. Live Backend Health Check
    const health = await http('/health');
    assert.strictEqual(health.status, 200, 'Backend API /health must be reachable on localhost:4000');

    // 2. Guest / Unauthenticated Access Blocks
    for (const check of [
      http('/orders', { method: 'POST', body: {} }),
      http('/payments/razorpay/order', { method: 'POST', body: { orderId: 'x' } }),
      http('/payments/razorpay/verify', { method: 'POST', body: {} }),
      http('/orders/x/payment-status'),
      http('/admin/payments'),
    ]) {
      const r = await check;
      assert.strictEqual(r.status, 401, 'Unauthenticated payment/order endpoints must reject with 401');
    }

    // 3. Test-Mode Key Enforcement & Authorized-vs-Captured Separation
    assert.strictEqual(paymentsMod.assertTestModeKeyOnly('rzp_live_blocked').valid, false);
    assert.strictEqual(paymentsMod.assertTestModeKeyOnly('rzp_test_allowed').valid, true);
    assert.strictEqual(paymentsMod.isTerminalOrCapturedPaymentStatus('Authorized'), false);
    assert.strictEqual(paymentsMod.isTerminalOrCapturedPaymentStatus('Captured'), true);
    assert.strictEqual(paymentsMod.isTerminalOrCapturedPaymentStatus('Partially Refunded'), true);
    assert.strictEqual(paymentsMod.isTerminalOrCapturedPaymentStatus('Refunded'), true);

    // 4. Register Customer 1, Customer 2 & Admin Test Account
    const ts = Date.now();
    const pass = 'QuickMart@2026';
    const cust1Email = `pay_cust1_${ts}@quickmart.local`;
    const cust2Email = `pay_cust2_${ts}@quickmart.local`;
    const admEmail = `pay_admin_${ts}@quickmart.local`;
    createdUserEmails.push(cust1Email, cust2Email, admEmail);

    const reg1 = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Payment Test Customer', email: cust1Email, phoneE164: '+919876543210', password: pass },
    });
    assert.strictEqual(reg1.status, 201, `Customer 1 registration failed: ${JSON.stringify(reg1.json)}`);
    const cust1Token = reg1.json.accessToken;

    const reg2 = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Second Customer', email: cust2Email, phoneE164: '+919876543211', password: pass },
    });
    assert.strictEqual(reg2.status, 201);
    const cust2Token = reg2.json.accessToken;

    await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Payment Admin', email: admEmail, phoneE164: '+919876543212', password: pass },
    });
    const admUser = await prisma.user.findUnique({ where: { email: admEmail } });
    const orderMgrRole = await prisma.role.upsert({
      where: { code: 'order_manager' },
      update: {},
      create: { code: 'order_manager', displayName: 'Order & Refund Manager' },
    });
    await prisma.userRole.create({ data: { userId: admUser.id, roleId: orderMgrRole.id } });
    const admLogin = await http('/auth/login', {
      method: 'POST',
      body: { email: admEmail, password: pass },
    });
    assert.ok(admLogin.ok && (admLogin.status === 200 || admLogin.status === 201));
    const adminToken = admLogin.json.accessToken;

    // 5. Locate stocked non-Rx variant & serviceable warehouse PIN
    const inv = await prisma.inventory.findFirst({
      where: {
        stockAvailable: { gte: 10 },
        variant: { isActive: true, pricePaise: { gte: 5000 }, product: { isActive: true, requiresPrescription: false } },
        warehouse: { isActive: true },
      },
      include: { warehouse: true, variant: { include: { product: true } } },
    });
    assert.ok(inv && inv.warehouse.serviceablePincodes.length > 0, 'Seeded stocked non-Rx warehouse item required');
    const pin = inv.warehouse.serviceablePincodes[0];
    const variantId = inv.variantId;
    const unitPricePaise = inv.variant.pricePaise;

    // Save serviceable address for Customer 1
    const addrRes = await http('/customers/me/addresses', {
      method: 'POST',
      token: cust1Token,
      body: {
        labelType: 'home',
        contactName: 'Payment Test Customer',
        phoneNumber: '+919876543210',
        houseLine: 'Flat 101',
        streetLine: '12th Main Indiranagar',
        city: inv.warehouse.city || 'Bengaluru',
        state: inv.warehouse.state || 'Karnataka',
        postalCode: pin,
        isDefault: true,
      },
    });
    assert.strictEqual(addrRes.status, 201, `Address create failed: ${JSON.stringify(addrRes.json)}`);
    const addressId = addrRes.json.id;

    // 6. Payment Method Gate: Reject WALLET; Reject COD above ₹5,000; Allow UPI/DEBIT_CARD/CREDIT_CARD/NET_BANKING/COD
    const walletAttempt = await http('/orders', {
      method: 'POST',
      token: cust1Token,
      headers: { 'Idempotency-Key': `idem_wallet_${ts}` },
      body: {
        items: [{ variantId, quantity: 1 }],
        addressId,
        deliveryType: 'standard',
        paymentMethod: 'WALLET',
      },
    });
    assert.strictEqual(walletAttempt.status, 400, 'WALLET payment method must be rejected');

    const overCodQty = Math.min(99, Math.max(10, Math.ceil(510000 / Math.max(1, unitPricePaise))));
    if (overCodQty * unitPricePaise > 500000 && inv.stockAvailable >= overCodQty) {
      const codTooHigh = await http('/orders', {
        method: 'POST',
        token: cust1Token,
        headers: { 'Idempotency-Key': `idem_cod_high_${ts}` },
        body: {
          items: [{ variantId, quantity: overCodQty }],
          addressId,
          deliveryType: 'standard',
          paymentMethod: 'COD',
        },
      });
      assert.strictEqual(codTooHigh.status, 400, 'COD above ₹5,000 must be rejected');
    }

    // 7. Create UPI Order & Razorpay Test Mode Gateway Order (with deduplication & cross-user isolation)
    const upiOrderRes = await http('/orders', {
      method: 'POST',
      token: cust1Token,
      headers: { 'Idempotency-Key': `idem_upi_${ts}` },
      body: {
        items: [{ variantId, quantity: 2 }],
        addressId,
        deliveryType: 'standard',
        paymentMethod: 'UPI',
      },
    });
    assert.strictEqual(upiOrderRes.status, 201, `UPI order create failed: ${JSON.stringify(upiOrderRes.json)}`);
    const upiOrder = upiOrderRes.json.order;
    createdOrderIds.push(upiOrder.id);
    assert.strictEqual(upiOrder.status, 'Pending');
    assert.strictEqual(upiOrder.paymentStatus, 'Pending');

    // Cross-customer isolation
    const crossCustomerGw = await http('/payments/razorpay/order', {
      method: 'POST',
      token: cust2Token,
      body: { orderId: upiOrder.id },
    });
    assert.strictEqual(crossCustomerGw.status, 403, 'Customer 2 must not access Customer 1 payment intent');

    const gw1 = await http('/payments/razorpay/order', {
      method: 'POST',
      token: cust1Token,
      body: { orderId: upiOrder.id },
    });
    assert.strictEqual(gw1.status, 201, `Gateway order creation failed: ${JSON.stringify(gw1.json)}`);
    assert.strictEqual(gw1.json.isTestMode, true);
    assert.ok(String(gw1.json.keyId).startsWith('rzp_test_'));
    assert.strictEqual(gw1.json.amountPaise, upiOrder.totalPaise);
    assert.strictEqual(gw1.json.currency, 'INR');
    assert.strictEqual(gw1.json.deduplicated, false);

    // Duplicate payment intent request reuses exact same gatewayOrderId
    const gw1Dup = await http('/payments/razorpay/order', {
      method: 'POST',
      token: cust1Token,
      body: { orderId: upiOrder.id },
    });
    assert.strictEqual(gw1Dup.status, 201);
    assert.strictEqual(gw1Dup.json.deduplicated, true);
    assert.strictEqual(gw1Dup.json.gatewayOrderId, gw1.json.gatewayOrderId);

    // 8. Verify Payment Security: Invalid Signature -> 401; Amount Mismatch -> 400; Valid HMAC -> 201 + Idempotent Replay
    const fakePayId = `pay_test_${ts}_1`;
    const badSigVerify = await http('/payments/razorpay/verify', {
      method: 'POST',
      token: cust1Token,
      body: {
        orderId: upiOrder.id,
        razorpayOrderId: gw1.json.gatewayOrderId,
        razorpayPaymentId: fakePayId,
        razorpaySignature: 'tampered_hex_signature',
      },
    });
    assert.strictEqual(badSigVerify.status, 401, 'Invalid Razorpay signature must be rejected with 401');

    const validSig1 = signRazorpayPayment(gw1.json.gatewayOrderId, fakePayId);
    const badAmountVerify = await http('/payments/razorpay/verify', {
      method: 'POST',
      token: cust1Token,
      body: {
        orderId: upiOrder.id,
        razorpayOrderId: gw1.json.gatewayOrderId,
        razorpayPaymentId: fakePayId,
        razorpaySignature: validSig1,
        expectedAmountPaise: upiOrder.totalPaise + 500,
      },
    });
    assert.strictEqual(badAmountVerify.status, 400, 'Amount mismatch must be rejected');

    const okVerify = await http('/payments/razorpay/verify', {
      method: 'POST',
      token: cust1Token,
      body: {
        orderId: upiOrder.id,
        razorpayOrderId: gw1.json.gatewayOrderId,
        razorpayPaymentId: fakePayId,
        razorpaySignature: validSig1,
        expectedAmountPaise: upiOrder.totalPaise,
        paymentMethod: 'UPI',
      },
    });
    assert.strictEqual(okVerify.status, 201, `Valid payment verify failed: ${JSON.stringify(okVerify.json)}`);
    assert.strictEqual(okVerify.json.verified, true);
    assert.strictEqual(okVerify.json.payment.status, 'Captured');
    assert.strictEqual(okVerify.json.orderStatus, 'Confirmed');

    // Duplicate verification replay is idempotent
    const okVerifyReplay = await http('/payments/razorpay/verify', {
      method: 'POST',
      token: cust1Token,
      body: {
        orderId: upiOrder.id,
        razorpayOrderId: gw1.json.gatewayOrderId,
        razorpayPaymentId: fakePayId,
        razorpaySignature: validSig1,
      },
    });
    assert.strictEqual(okVerifyReplay.status, 201);
    assert.strictEqual(okVerifyReplay.json.verified, true);
    assert.strictEqual(okVerifyReplay.json.deduplicated, true);

    // 9. Customer Order Payment Status Reconciliation + Zero Secret Exposure
    const statusRes = await http(`/orders/${upiOrder.id}/payment-status`, { token: cust1Token });
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(statusRes.json.verified, true);
    assert.strictEqual(statusRes.json.paymentStatus, 'Captured');
    assert.strictEqual(statusRes.json.orderStatus, 'Confirmed');
    assert.strictEqual(statusRes.json.latestPayment.gatewayPaymentId, fakePayId);
    assert.ok(!JSON.stringify(statusRes.json).includes(KEY_SECRET));
    assert.ok(!JSON.stringify(statusRes.json).includes(WEBHOOK_SECRET));

    // 10. Webhooks: Invalid Signature -> 401; Valid Capture -> Captured; Duplicate -> duplicate:true; Out-of-order delayed failed -> Ignored
    const cardOrderRes = await http('/orders', {
      method: 'POST',
      token: cust1Token,
      headers: { 'Idempotency-Key': `idem_card_${ts}` },
      body: { items: [{ variantId, quantity: 1 }], addressId, deliveryType: 'standard', paymentMethod: 'CREDIT_CARD' },
    });
    assert.strictEqual(cardOrderRes.status, 201);
    const cardOrder = cardOrderRes.json.order;
    createdOrderIds.push(cardOrder.id);

    const gw2 = await http('/payments/razorpay/order', {
      method: 'POST',
      token: cust1Token,
      body: { orderId: cardOrder.id },
    });
    assert.strictEqual(gw2.status, 201);

    const cardPayId = `pay_test_${ts}_2`;
    const whCaptureBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: cardPayId, order_id: gw2.json.gatewayOrderId, amount: cardOrder.totalPaise } } },
    });

    const badWh = await http('/webhooks/razorpay', {
      method: 'POST',
      rawBody: whCaptureBody,
      headers: { 'x-razorpay-signature': 'invalid_wh_sig', 'x-razorpay-event-id': `evt_bad_${ts}` },
    });
    assert.strictEqual(badWh.status, 401, 'Invalid webhook signature must return 401');

    const whSig = signRazorpayWebhook(whCaptureBody);
    const okWh = await http('/webhooks/razorpay', {
      method: 'POST',
      rawBody: whCaptureBody,
      headers: { 'x-razorpay-signature': whSig, 'x-razorpay-event-id': `evt_cap_${ts}` },
    });
    assert.strictEqual(okWh.status, 201);
    assert.strictEqual(okWh.json.duplicate, false);

    const dupWh = await http('/webhooks/razorpay', {
      method: 'POST',
      rawBody: whCaptureBody,
      headers: { 'x-razorpay-signature': whSig, 'x-razorpay-event-id': `evt_cap_${ts}` },
    });
    assert.strictEqual(dupWh.status, 201);
    assert.strictEqual(dupWh.json.duplicate, true, 'Duplicate webhook event must not reprocess');

    // Out-of-order delayed payment.failed must NOT downgrade Captured payment
    const whLateFailedBody = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: cardPayId, order_id: gw2.json.gatewayOrderId } } },
    });
    await http('/webhooks/razorpay', {
      method: 'POST',
      rawBody: whLateFailedBody,
      headers: {
        'x-razorpay-signature': signRazorpayWebhook(whLateFailedBody),
        'x-razorpay-event-id': `evt_late_fail_${ts}`,
      },
    });
    const postLateFailStatus = await http(`/orders/${cardOrder.id}/payment-status`, { token: cust1Token });
    assert.strictEqual(postLateFailStatus.json.paymentStatus, 'Captured', 'Out-of-order failure must never downgrade Captured payment');

    // 11. Admin RBAC, Admin Payment Ledger, Partial/Idempotent/Excess/Full Refunds
    const custAdminPay = await http('/admin/payments', { token: cust1Token });
    assert.strictEqual(custAdminPay.status, 403, 'Customers must not access GET /admin/payments');

    const custRefund = await http(`/admin/orders/${upiOrder.id}/refunds`, {
      method: 'POST',
      token: cust1Token,
      body: { amountPaise: 500, reason: 'Unauthorized attempt' },
    });
    assert.strictEqual(custRefund.status, 403, 'Customers must not initiate refunds');

    const admPayments = await http('/admin/payments', { token: adminToken });
    assert.strictEqual(admPayments.status, 200);
    assert.ok(admPayments.json.items.some((p) => p.orderId === upiOrder.id && p.paymentStatus === 'Captured'));

    // Partial refund + idempotency key + over-refund block + remaining full refund
    const partAmt = Math.min(500, upiOrder.totalPaise - 100);
    const refKey = `adm_ref_idem_${ts}`;
    const ref1 = await http(`/admin/orders/${upiOrder.id}/refunds`, {
      method: 'POST',
      token: adminToken,
      body: { amountPaise: partAmt, reason: 'Partial test refund', idempotencyKey: refKey },
    });
    assert.strictEqual(ref1.status, 201, `Partial refund failed: ${JSON.stringify(ref1.json)}`);

    const ref1Dup = await http(`/admin/orders/${upiOrder.id}/refunds`, {
      method: 'POST',
      token: adminToken,
      body: { amountPaise: partAmt, reason: 'Duplicate partial refund', idempotencyKey: refKey },
    });
    assert.strictEqual(ref1Dup.status, 201);
    assert.strictEqual(ref1Dup.json.deduplicated, true);

    const refExcess = await http(`/admin/orders/${upiOrder.id}/refunds`, {
      method: 'POST',
      token: adminToken,
      body: { amountPaise: upiOrder.totalPaise, reason: 'Excess refund blocked' },
    });
    assert.strictEqual(refExcess.status, 400, 'Excess refund above remaining captured balance must fail');

    const remainingAmt = upiOrder.totalPaise - partAmt;
    if (remainingAmt >= 100) {
      const refFull = await http(`/admin/orders/${upiOrder.id}/refunds`, {
        method: 'POST',
        token: adminToken,
        body: { amountPaise: remainingAmt, reason: 'Complete refund' },
      });
      assert.strictEqual(refFull.status, 201);
      const afterFull = await http(`/orders/${upiOrder.id}/payment-status`, { token: cust1Token });
      assert.strictEqual(afterFull.json.paymentStatus, 'Refunded');
    }

    // 12. COD Flow: Unpaid until explicit cash collection + blocks gateway checkout
    const codOrderRes = await http('/orders', {
      method: 'POST',
      token: cust1Token,
      headers: { 'Idempotency-Key': `idem_cod_ok_${ts}` },
      body: { items: [{ variantId, quantity: 1 }], addressId, deliveryType: 'standard', paymentMethod: 'COD' },
    });
    assert.strictEqual(codOrderRes.status, 201);
    const codOrder = codOrderRes.json.order;
    createdOrderIds.push(codOrder.id);
    assert.strictEqual(codOrder.paymentStatus, 'Pending');

    const codViaRz = await http('/payments/razorpay/order', {
      method: 'POST',
      token: cust1Token,
      body: { orderId: codOrder.id },
    });
    assert.strictEqual(codViaRz.status, 400, 'COD orders must not launch Razorpay order creation');

    const codBadAmt = await http(`/admin/orders/${codOrder.id}/cod-confirm`, {
      method: 'POST',
      token: adminToken,
      body: { collectedPaise: codOrder.totalPaise - 100 },
    });
    assert.strictEqual(codBadAmt.status, 400);

    const codOk = await http(`/admin/orders/${codOrder.id}/cod-confirm`, {
      method: 'POST',
      token: adminToken,
      body: { collectedPaise: codOrder.totalPaise },
    });
    assert.strictEqual(codOk.status, 201);
    assert.strictEqual(codOk.json.paymentStatus, 'Captured');

    const codDup = await http(`/admin/orders/${codOrder.id}/cod-confirm`, {
      method: 'POST',
      token: adminToken,
      body: { collectedPaise: codOrder.totalPaise },
    });
    assert.strictEqual(codDup.status, 409, 'Duplicate COD confirmation must be rejected with 409');

    // 13. Static Mobile Client Security & Scope Assertions
    const mobileRazorpaySrc = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'razorpayService.ts'), 'utf8');
    assert.ok(!mobileRazorpaySrc.includes("'WALLET'"), 'Mobile service must not include WALLET option');
    assert.ok(!mobileRazorpaySrc.includes('@react-native-firebase/functions'), 'Mobile service must not depend on Firebase functions');
    assert.ok(mobileRazorpaySrc.includes("startsWith('rzp_live_')"), 'Mobile client must retain Test Mode live-key guard');

    const clientFiles = [
      path.join(repoRoot, 'src', 'services', 'razorpayService.ts'),
      path.join(repoRoot, 'src', 'services', 'apiClient.ts'),
      path.join(repoRoot, 'src', 'components', 'CheckoutModal.tsx'),
      path.join(repoRoot, 'src', 'components', 'PaymentResultModal.tsx'),
    ];
    for (const f of clientFiles) {
      const content = fs.readFileSync(f, 'utf8');
      assert.ok(!content.includes('process.env.RAZORPAY_KEY_SECRET'), `${path.basename(f)} must never read RAZORPAY_KEY_SECRET`);
      assert.ok(!content.includes('process.env.RAZORPAY_WEBHOOK_SECRET'), `${path.basename(f)} must never read RAZORPAY_WEBHOOK_SECRET`);
      assert.ok(!content.includes(KEY_SECRET), `${path.basename(f)} must never contain test key secret`);
      assert.ok(!content.includes(WEBHOOK_SECRET), `${path.basename(f)} must never contain webhook secret`);
    }

    console.log('ALL_RAZORPAY_PAYMENT_TESTS_PASSED (13/13 scenarios verified)');
  } finally {
    // Cleanup synthetic test orders & users
    if (createdOrderIds.length > 0) {
      await prisma.inventory.updateMany({
        data: {},
      }).catch(() => {});
      for (const oid of createdOrderIds) {
        await prisma.refund.deleteMany({ where: { orderId: oid } }).catch(() => {});
        await prisma.payment.deleteMany({ where: { orderId: oid } }).catch(() => {});
        await prisma.order.deleteMany({ where: { id: oid } }).catch(() => {});
      }
    }
    for (const email of createdUserEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error('RAZORPAY_PAYMENT_TEST_FAILED:', err);
  process.exit(1);
});
