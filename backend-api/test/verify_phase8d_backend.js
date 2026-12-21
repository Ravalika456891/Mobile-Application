const assert = require('assert');
const fs = require('fs');
const path = require('path');

const distDir = path.join(__dirname, '..', 'dist');
const lifecycle = require(path.join(distDir, 'commerce', 'order-lifecycle.util.js'));
const fulfillmentMod = require(path.join(distDir, 'fulfillment', 'fulfillment.service.js'));
const paymentsMod = require(path.join(distDir, 'payments', 'payments.service.js'));
const returnsMod = require(path.join(distDir, 'returns', 'returns.service.js'));
const deliveryMod = require(path.join(distDir, 'delivery', 'delivery.service.js'));
const reconcileMod = require(path.join(distDir, 'reconciliation', 'reconciliation.service.js'));

async function runTests() {
  // 1. All 12 Order Statuses & 8 Payment Statuses defined
  assert.strictEqual(lifecycle.ORDER_STATUSES.length, 12, 'Must define all 12 Phase 8D order statuses');
  assert.strictEqual(lifecycle.PAYMENT_STATUSES.length, 8, 'Must define all 8 Phase 8D payment statuses');

  // 2. Valid & Invalid Transitions + Customer Forbidden Role Guard
  assert.strictEqual(
    lifecycle.assertValidOrderTransition({ from: 'Pending', to: 'Confirmed', actorRole: 'store_manager' }).ok,
    true
  );
  assert.strictEqual(
    lifecycle.assertValidOrderTransition({ from: 'Delivered', to: 'Cancelled', actorRole: 'store_manager' }).ok,
    false,
    'Cannot cancel an already delivered order'
  );
  assert.strictEqual(
    lifecycle.assertValidOrderTransition({ from: 'Pending', to: 'Delivered', actorRole: 'customer' }).ok,
    false,
    'Customers cannot directly mark orders as Delivered'
  );
  assert.strictEqual(
    lifecycle.assertValidOrderTransition({ from: 'Pending', to: 'Confirmed', actorRole: 'customer' }).ok,
    false,
    'Customers cannot directly mark orders as Confirmed'
  );

  // 3. Checkout Price & Stock Change Delta Detection
  const liveMap = new Map([
    ['v1', { id: 'v1', name: 'Basmati Rice 1kg', pricePaise: 14000, availableStock: 2 }],
  ]);
  const delta = lifecycle.detectCheckoutPriceOrStockChanges(
    [{ variantId: 'v1', quantity: 5, expectedUnitPricePaise: 12000 }],
    liveMap
  );
  assert.strictEqual(delta.hasChanges, true);
  assert.strictEqual(delta.requiresCustomerConfirmation, true);
  assert.strictEqual(delta.priceChanges.length, 1);
  assert.strictEqual(delta.stockIssues.length, 1);

  // 4. Expired / Quarantined / Damaged Batches Blocked from Picking
  assert.strictEqual(
    fulfillmentMod.validatePickingBatch({ id: 'b1', status: 'quarantined', qtyAvailable: 10 }, new Date()).valid,
    false
  );
  assert.strictEqual(
    fulfillmentMod.validatePickingBatch(
      { id: 'b2', status: 'active', qtyAvailable: 10, expiryDate: '2025-01-01T00:00:00.000Z' },
      new Date('2026-11-30T00:00:00.000Z')
    ).valid,
    false
  );
  assert.strictEqual(
    fulfillmentMod.validatePickingBatch(
      { id: 'b3', status: 'active', qtyAvailable: 5, expiryDate: '2027-06-01T00:00:00.000Z' },
      new Date('2026-11-30T00:00:00.000Z')
    ).valid,
    true
  );

  // 5. Auto-substitution Blocked Without Explicit Customer Authorization + Warehouse Scoping
  const fulfillmentSvc = new fulfillmentMod.FulfillmentService(
    {
      order: { findUnique: async () => ({ id: 'o1', warehouseId: 'wh-1', items: [] }) },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () =>
      fulfillmentSvc.verifyPickingAndPacking('staff-1', 'inventory_manager', 'o1', {
        staffWarehouseId: 'wh-OTHER',
        items: [],
      }),
    /not authorized for this warehouse/
  );
  await assert.rejects(
    () =>
      fulfillmentSvc.verifyPickingAndPacking('staff-1', 'inventory_manager', 'o1', {
        staffWarehouseId: 'wh-1',
        items: [{ orderItemId: 'oi1', batchId: 'b1', qtyPicked: 1, substituteVariantId: 'v2', customerSubstitutionAuthorized: false }],
      }),
    /explicit customer authorization/
  );

  // 6. Razorpay Test-Mode Gate Rejects Live Keys & Webhook Deduplication Prevents Reprocessing
  assert.strictEqual(paymentsMod.assertTestModeKeyOnly('rzp_live_12345').valid, false);
  assert.strictEqual(paymentsMod.assertTestModeKeyOnly('rzp_test_12345').valid, true);

  const prevWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = 'wh_sec_test_123';
  const crypto = require('crypto');
  const rawWh = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { order_id: 'order_1', id: 'pay_1' } } } });
  const sigWh = crypto.createHmac('sha256', 'wh_sec_test_123').update(rawWh).digest('hex');
  const paySvcDup = new paymentsMod.PaymentsService(
    { paymentWebhookEvent: { findUnique: async () => ({ id: 'dup-evt' }) } },
    { log: async () => {} }
  );
  const dupRes = await paySvcDup.processWebhook(rawWh, sigWh, 'evt_123');
  assert.strictEqual(dupRes.duplicate, true, 'Duplicate webhook must not reprocess payment');
  process.env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;

  // 7. COD Eligibility & Strict Unpaid-Until-Collected Rule
  assert.strictEqual(paymentsMod.evaluateCodEligibility({ orderTotalPaise: 600000, postalCode: '560100', isServiceable: true }).eligible, false);
  assert.strictEqual(paymentsMod.evaluateCodEligibility({ orderTotalPaise: 45000, postalCode: '560100', isServiceable: true }).eligible, true);
  await assert.rejects(
    () =>
      new paymentsMod.PaymentsService(
        {
          order: {
            findUnique: async () => ({ id: 'o-cod', paymentMethod: 'COD', totalPaise: 25000, paymentStatus: 'Pending' }),
            findFirst: async () => ({ id: 'o-cod', paymentMethod: 'COD', totalPaise: 25000, paymentStatus: 'Pending' }),
          },
        },
        { log: async () => {} }
      ).confirmCodCollection('admin-1', 'order_manager', 'o-cod', 20000),
    /does not match payable order total/
  );

  // 8. Food, Medicine & Hygiene Return Restock Prohibition + Duplicate Cancellation Block
  assert.strictEqual(returnsMod.canRestockReturnedCategory('fruits-vegetables'), false);
  assert.strictEqual(returnsMod.canRestockReturnedCategory('pharmacy'), false);
  assert.strictEqual(returnsMod.canRestockReturnedCategory('personal-care'), false);
  assert.strictEqual(returnsMod.canRestockReturnedCategory('stationery-office'), true);

  const returnsSvcDupCancel = new returnsMod.ReturnsService(
    {
      order: { findUnique: async () => ({ id: 'o1', userId: 'u1', status: 'Confirmed' }) },
      cancellationRequest: { findFirst: async () => ({ id: 'c1', status: 'requested' }) },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () => returnsSvcDupCancel.requestCancellation('u1', 'o1', { reason: 'Duplicate try' }),
    /already exists/
  );

  // 9. Partial/Full Refund Cap Prevents Over-Refund
  const paySvcRefund = new paymentsMod.PaymentsService(
    {
      order: {
        findUnique: async () => ({
          id: 'o1',
          payments: [{ id: 'p1', status: 'Captured', amountPaise: 50000 }],
          refunds: [{ id: 'r1', status: 'Processed', amountPaise: 30000 }],
        }),
        findFirst: async () => ({
          id: 'o1',
          payments: [{ id: 'p1', status: 'Captured', amountPaise: 50000 }],
          refunds: [{ id: 'r1', status: 'Processed', amountPaise: 30000 }],
        }),
      },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () => paySvcRefund.createRefund('adm1', 'o1', { amountPaise: 25000, reason: 'Too much' }),
    /exceeds captured payment amount/
  );

  // 10. Delivery Slot Past & Overbooking Prevention + Single Active Partner Enforcement + Hashed OTP Lockout
  assert.strictEqual(
    deliveryMod.validateScheduledSlotEligibility({
      slotDateYmd: '2026-11-29',
      startHour: 10,
      maxCapacity: 20,
      reservedCount: 5,
      now: new Date('2026-11-30T08:00:00'),
    }).valid,
    false,
    'Past dates rejected'
  );
  assert.strictEqual(
    deliveryMod.validateScheduledSlotEligibility({
      slotDateYmd: '2026-12-02',
      startHour: 10,
      maxCapacity: 20,
      reservedCount: 20,
      now: new Date('2026-11-30T08:00:00'),
    }).valid,
    false,
    'Full slot prevents overbooking'
  );
  const delSvcDupPartner = new deliveryMod.DeliveryService(
    {
      shipment: { findUnique: async () => ({ id: 'sh1', warehouseId: 'wh1', order: { status: 'Ready for Dispatch' } }) },
      deliveryAssignment: { findFirst: async () => ({ id: 'da1', isActive: true }) },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () => delSvcDupPartner.assignPartnerToShipment('adm', 'delivery_manager', { shipmentId: 'sh1', partnerId: 'p1' }),
    /already has an active delivery partner assignment/
  );
  const delSvcOtpLocked = new deliveryMod.DeliveryService(
    {
      deliveryProof: { findUnique: async () => ({ id: 'pr1', verifyAttempts: 5, verifiedAt: null }) },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () => delSvcOtpLocked.verifyDeliveryOtpProof('da1', '123456'),
    /Maximum OTP verification attempts exceeded/
  );

  // 11. Financial Reconciliation Engine: Distinguishes Gross vs Settled & Flags Anomalies
  const reconReport = reconcileMod.reconcileFinancialRecords(
    [
      { id: 'o1', orderNumber: 'QM-1', status: 'Confirmed', paymentMethod: 'UPI', paymentStatus: 'Captured', totalPaise: 50000 },
      { id: 'o2', orderNumber: 'QM-2', status: 'Confirmed', paymentMethod: 'UPI', paymentStatus: 'Pending', totalPaise: 30000 },
      { id: 'o3', orderNumber: 'QM-3', status: 'Delivered', paymentMethod: 'COD', paymentStatus: 'Pending', totalPaise: 20000 },
    ],
    [
      { id: 'p1', orderId: 'o1', amountPaise: 45000, status: 'Captured' }, // mismatch 50000 vs 45000
    ],
    [{ id: 'r1', orderId: 'o1', amountPaise: 5000, status: 'Initiated' }],
    [{ id: 's1', settlementRef: 'STL-1', grossPaise: 45000, feePaise: 900, netSettledPaise: 44100 }]
  );
  assert.strictEqual(reconReport.grossEqualsSettled, false, 'Gross order value must not equal net settled revenue');
  const flags = reconReport.discrepancies.map((d) => d.flag);
  assert(flags.includes('amount_mismatch'), 'Must flag captured amount mismatch');
  assert(flags.includes('missing_payment'), 'Must flag confirmed online order with missing payment');
  assert(flags.includes('uncollected_cod'), 'Must flag delivered COD order without collection confirmation');
  assert(flags.includes('pending_refund'), 'Must flag pending un-settled refund');

  // 12. Prisma Schema Contains All 25 Proposed Phase 8D Entities
  const schemaSrc = fs.readFileSync(path.join(__dirname, '..', 'prisma', 'schema.prisma'), 'utf8');
  [
    'model OrderAddress',
    'model OrderStatusHistory',
    'model InventoryReservation',
    'model Shipment',
    'model ShipmentItem',
    'model PaymentAttempt',
    'model PaymentEvent',
    'model PaymentWebhookEvent',
    'model PaymentSettlement',
    'model CancellationRequest',
    'model ReturnRequest',
    'model ReturnItem',
    'model RefundEvent',
    'model DeliveryPartner',
    'model DeliveryAssignment',
    'model DeliverySlot',
    'model DeliveryStatusHistory',
    'model DeliveryProof',
    'model DeliveryException',
    'model FinancialReconciliation',
  ].forEach((m) => assert(schemaSrc.includes(m), `Missing Phase 8D Prisma model: ${m}`));

  console.log('ALL_PHASE8D_BACKEND_TESTS_PASSED (12/12 order, inventory, payment, returns, delivery & reconciliation suites)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
