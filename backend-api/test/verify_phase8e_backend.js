const assert = require('assert');
const fs = require('fs');
const path = require('path');

const distDir = path.join(__dirname, '..', 'dist');
const analytics = require(path.join(distDir, 'analytics', 'analytics.util.js'));
const ops = require(path.join(distDir, 'operations', 'operations.util.js'));

function runTests() {
  const refDate = new Date('2026-11-30T12:00:00.000Z');

  // 1. All 14 Business Expense Categories
  assert.strictEqual(analytics.EXPENSE_CATEGORIES.length, 14, 'Expected 14 Phase 8E expense categories');

  // 2. Timeframe Bounds Resolution
  for (const tf of ['today', 'weekly', 'monthly', 'quarterly', 'annual']) {
    const b = analytics.resolveTimeframeBounds({ timeframe: tf, referenceDate: refDate });
    assert.ok(b.startMs <= b.endMs, `Timeframe ${tf} must produce valid bounds`);
  }
  const customB = analytics.resolveTimeframeBounds({
    timeframe: 'custom',
    fromDate: '2026-11-01',
    toDate: '2026-11-15',
  });
  assert.ok(customB.endMs > customB.startMs, 'Custom date range must parse cleanly');

  // 3. Sales & Revenue Engine: Excludes test/cancelled/failed/uncollected COD & separates tax
  const sampleOrders = [
    {
      id: 'o1',
      userId: 'u1',
      warehouseId: 'wh-hyd',
      city: 'Hyderabad',
      status: 'Delivered',
      paymentMethod: 'UPI',
      paymentStatus: 'Captured',
      subtotalPaise: 100000,
      discountPaise: 10000,
      deliveryFeePaise: 2500,
      giftFeePaise: 0,
      taxPaise: 4500,
      totalPaise: 97000,
      refundedPaise: 0,
      capturedPaise: 97000,
      settledPaise: 95000,
      channelType: 'standard',
      isTestOrder: false,
      createdAt: '2026-11-30T08:00:00.000Z',
      deliveredAt: '2026-11-30T08:20:00.000Z',
      promisedMins: 25,
      items: [
        {
          productId: 'p1',
          productName: 'Fresh Milk 1L',
          categoryId: 'dairy',
          quantity: 2,
          unitPricePaise: 50000,
          mrpPaise: 52000,
          cogsUnitPaise: 35000,
        },
      ],
    },
    {
      id: 'o2',
      userId: 'u1',
      warehouseId: 'wh-hyd',
      city: 'Hyderabad',
      status: 'Delivered',
      paymentMethod: 'UPI',
      paymentStatus: 'Captured',
      subtotalPaise: 20000,
      discountPaise: 0,
      deliveryFeePaise: 0,
      giftFeePaise: 0,
      taxPaise: 1000,
      totalPaise: 21000,
      refundedPaise: 0,
      channelType: 'cafe',
      isTestOrder: false,
      createdAt: '2026-11-30T09:00:00.000Z',
      deliveredAt: '2026-11-30T09:15:00.000Z',
      promisedMins: 25,
      items: [
        {
          productId: 'p2',
          productName: 'Cold Brew',
          categoryId: 'cafe',
          quantity: 1,
          unitPricePaise: 20000,
          mrpPaise: 20000,
          cogsUnitPaise: 8000,
        },
      ],
    },
    {
      id: 'o-test',
      userId: 'u-test',
      warehouseId: 'wh-hyd',
      status: 'Delivered',
      paymentMethod: 'UPI',
      paymentStatus: 'Captured',
      subtotalPaise: 500000,
      discountPaise: 0,
      deliveryFeePaise: 0,
      giftFeePaise: 0,
      taxPaise: 0,
      totalPaise: 500000,
      isTestOrder: true,
      createdAt: '2026-11-30T09:05:00.000Z',
      items: [],
    },
    {
      id: 'o-cod-unpaid',
      userId: 'u2',
      warehouseId: 'wh-hyd',
      status: 'Out for Delivery',
      paymentMethod: 'COD',
      paymentStatus: 'Pending',
      subtotalPaise: 30000,
      discountPaise: 0,
      deliveryFeePaise: 0,
      giftFeePaise: 0,
      taxPaise: 1500,
      totalPaise: 31500,
      isTestOrder: false,
      createdAt: '2026-11-30T09:10:00.000Z',
      items: [],
    },
    {
      id: 'o-cancelled',
      userId: 'u3',
      warehouseId: 'wh-hyd',
      status: 'Cancelled',
      paymentMethod: 'UPI',
      paymentStatus: 'Refunded',
      subtotalPaise: 40000,
      discountPaise: 0,
      deliveryFeePaise: 0,
      giftFeePaise: 0,
      taxPaise: 2000,
      totalPaise: 42000,
      isTestOrder: false,
      createdAt: '2026-11-30T09:15:00.000Z',
      items: [{ productId: 'p1', productName: 'Fresh Milk 1L', categoryId: 'dairy', quantity: 1, unitPricePaise: 40000, mrpPaise: 40000 }],
    },
  ];

  const sales = analytics.computeSalesAndRevenueReport(sampleOrders, {
    timeframe: 'today',
    referenceDate: refDate,
  });
  assert.strictEqual(sales.completedOrderCount, 2, 'Only realized non-test paid orders counted');
  assert.strictEqual(sales.taxesCollectedPaise, 5500, 'Taxes separated cleanly as liability');
  assert.strictEqual(sales.netSalesPaise, 112500, 'Net sales = (100000-10000+2500) + 20000 = 112500 paise');
  assert.strictEqual(sales.outstandingCodPaise, 31500, 'Uncollected COD tracked separately from realized sales');
  assert.strictEqual(sales.cafeSalesPaise, 20000, 'QuickMart Cafe sales separated cleanly');
  assert.strictEqual(sales.soldCogsPaise, 78000, 'Sold COGS = 2*35000 + 1*8000');

  // 4. Profit & Loss Accounting + Zero-Revenue Safety
  const pnl = analytics.computeProfitAndLossReport({
    netSalesPaise: sales.netSalesPaise,
    cogsPaise: sales.soldCogsPaise,
    expenses: [
      { categoryCode: 'warehouse_rent', amountPaise: 15000, approvalStatus: 'approved' },
      { categoryCode: 'marketing_expenses', amountPaise: 5000, approvalStatus: 'pending' }, // ignored until approved
    ],
  });
  assert.strictEqual(pnl.grossProfitPaise, 34500);
  assert.strictEqual(pnl.operatingExpensesPaise, 15000, 'Only approved expenses counted in P&L');
  assert.strictEqual(pnl.operatingProfitPaise, 19500);

  const zeroPnl = analytics.computeProfitAndLossReport({
    netSalesPaise: 0,
    cogsPaise: 0,
    expenses: [],
  });
  assert.strictEqual(zeroPnl.operatingProfitMarginPercent, 0, 'Zero-revenue margin must be 0, never NaN');

  // 5. Privacy-Safe Customer Analytics
  const custAnalytics = analytics.computePrivacySafeCustomerAnalytics({
    totalRegisteredCustomers: 50,
    newCustomerIdsInPeriod: ['u1', 'u2'],
    completedOrders: sampleOrders.slice(0, 2),
    averageRating: 4.8,
  });
  assert.strictEqual(custAnalytics.activePurchasingCustomers, 1);
  assert.strictEqual(custAnalytics.returningCustomers, 1);
  assert.strictEqual(custAnalytics.repeatPurchaseRatePercent, 100);
  assert.ok(custAnalytics.privacyNotice.includes('private shopping lists'), 'Must state private module exclusion');

  // 6. Product & Delivery Analytics (Honest Nulls for Missing Durations)
  const prodReport = analytics.computeProductPerformanceReport({
    orders: sampleOrders,
    stockByProduct: new Map([['p1', 10], ['p2', 5]]),
  });
  assert.strictEqual(prodReport.totalTrackedProducts, 2);
  const delivReport = analytics.computeDeliveryPerformanceReport(sampleOrders);
  assert.strictEqual(delivReport.completedDeliveries, 2);
  assert.strictEqual(delivReport.cancelledDeliveries, 1);
  const emptyDeliv = analytics.computeDeliveryPerformanceReport([]);
  assert.strictEqual(emptyDeliv.averageDeliveryDurationMins, null, 'Empty delivery dataset returns null average, never fake number');

  // 7. Promotions & Coupons: Limits, Duplicate & Stacking Block
  const promo = {
    id: 'pr1',
    couponCode: 'FRESH10',
    discountType: 'percentage',
    discountValue: 10,
    minOrderPaise: 20000,
    maxDiscountPaise: 5000,
    usageLimit: 100,
    perCustomerLimit: 1,
    usedCount: 5,
    allowStacking: false,
    startsAt: new Date('2026-01-01T00:00:00Z'),
    endsAt: new Date('2026-12-31T23:59:59Z'),
    status: 'active',
  };
  const okPromo = ops.evaluatePromotionEligibility({
    promotion: promo,
    orderSubtotalPaise: 100000,
    customerRedemptionCount: 0,
    alreadyAppliedPromotionIds: [],
    now: refDate,
  });
  assert.strictEqual(okPromo.eligible, true);
  assert.strictEqual(okPromo.discountPaise, 5000, 'Max discount cap enforced cleanly');

  const blockedStack = ops.evaluatePromotionEligibility({
    promotion: promo,
    orderSubtotalPaise: 100000,
    customerRedemptionCount: 0,
    alreadyAppliedPromotionIds: ['other-promo'],
    now: refDate,
  });
  assert.strictEqual(blockedStack.eligible, false, 'Unapproved coupon stacking blocked');

  const blockedLimit = ops.evaluatePromotionEligibility({
    promotion: promo,
    orderSubtotalPaise: 100000,
    customerRedemptionCount: 1,
    alreadyAppliedPromotionIds: [],
    now: refDate,
  });
  assert.strictEqual(blockedLimit.eligible, false, 'Per-customer limit enforced');

  // 8. Referral Anti-Fraud Rules
  const selfRef = ops.evaluateReferralEligibility({
    referrerUserId: 'u1',
    referredUserId: 'u1',
    firstOrderStatus: 'Delivered',
    firstOrderPaymentStatus: 'Captured',
    existingReferralCountForReferredUser: 0,
  });
  assert.strictEqual(selfRef.status, 'blocked_fraud', 'Self-referral must be blocked');

  const dupRef = ops.evaluateReferralEligibility({
    referrerUserId: 'u1',
    referredUserId: 'u2',
    firstOrderStatus: 'Delivered',
    firstOrderPaymentStatus: 'Captured',
    existingReferralCountForReferredUser: 1,
  });
  assert.strictEqual(dupRef.status, 'blocked_fraud', 'Duplicate referral must be blocked');

  const pendingRef = ops.evaluateReferralEligibility({
    referrerUserId: 'u1',
    referredUserId: 'u2',
    firstOrderStatus: 'Pending',
    firstOrderPaymentStatus: 'Pending',
    existingReferralCountForReferredUser: 0,
  });
  assert.strictEqual(pendingRef.status, 'pending', 'Incomplete order awaits completion');

  // 9. Subscriptions & Plus Tier Governance
  assert.strictEqual(ops.PAID_PLUS_ENABLED, false, 'Paid QuickMart Plus membership must be inactive');
  const autoCharge = ops.evaluateSubscriptionGovernance({
    currentStatus: 'active',
    requestedAction: 'auto_charge_attempt',
    explicitPaymentAuthorization: false,
  });
  assert.strictEqual(autoCharge.allowed, false, 'Unapproved auto-charge blocked cleanly');

  // 10. Support Workflow (6 Statuses) + Product Requests Never Auto-Add
  assert.strictEqual(ops.SUPPORT_STATUSES.length, 6, 'Must define all 6 support lifecycle statuses');
  const demand = ops.groupProductRequestsByDemand([
    { id: 'r1', summary: 'Almond Butter 500g', userId: 'u1', status: 'Open' },
    { id: 'r2', summary: 'almond butter 500g ', userId: 'u2', status: 'Open' },
  ]);
  assert.strictEqual(demand.length, 1);
  assert.strictEqual(demand[0].demandCount, 2);
  assert.strictEqual(demand[0].autoAddedToCatalogue, false, 'Product requests never auto-add to catalogue');

  // 11. Notification Governance: Opt-out, Dedupe, Secret Strip
  const optOutRes = ops.canDispatchNotification({
    channelType: 'promotional',
    promotionalOptIn: false,
    dedupeKey: 'k1',
    alreadySentDedupeKeys: new Set(),
    body: 'Weekend offer 10% off',
  });
  assert.strictEqual(optOutRes.status, 'suppressed_opt_out');

  const secretBlock = ops.canDispatchNotification({
    channelType: 'transactional',
    promotionalOptIn: true,
    dedupeKey: 'k2',
    alreadySentDedupeKeys: new Set(),
    body: 'Your secret OTP token is 123456',
  });
  assert.strictEqual(secretBlock.status, 'blocked_sensitive');

  // 12. System Monitoring Severities & Backup Policy RPO/RTO
  assert.deepStrictEqual([...ops.SYSTEM_EVENT_SEVERITIES], ['Critical', 'High', 'Medium', 'Low']);
  assert.strictEqual(ops.BACKUP_POLICY_SPEC.rpoTargetHours, 24);
  assert.strictEqual(ops.BACKUP_POLICY_SPEC.rtoTargetHours, 4);
  assert.strictEqual(ops.BACKUP_POLICY_SPEC.liveCloudBackupsConfigured, false);

  // 13. Prisma Schema Contains All 13 New Phase 8E Models
  const schemaText = fs.readFileSync(path.join(__dirname, '..', 'prisma', 'schema.prisma'), 'utf8');
  for (const modelName of [
    'ExpenseCategory',
    'BusinessExpense',
    'Promotion',
    'PromotionRule',
    'CouponRedemption',
    'ReferralRecord',
    'SubscriptionEvent',
    'SupportMessage',
    'NotificationCampaign',
    'NotificationEvent',
    'BusinessSetting',
    'SystemEvent',
    'BackupRecord',
  ]) {
    assert.ok(schemaText.includes(`model ${modelName} `), `Prisma schema missing model ${modelName}`);
  }

  // 14. Strict Customer/Admin Separation in Mobile App & 5 Bottom Tabs
  const rootDir = path.join(__dirname, '..', '..');
  const appTsx = fs.readFileSync(path.join(rootDir, 'App.tsx'), 'utf8');
  const profileTsx = fs.readFileSync(path.join(rootDir, 'src', 'screens', 'ProfileScreen.tsx'), 'utf8');
  const loginTsx = fs.readFileSync(path.join(rootDir, 'src', 'screens', 'LoginScreen.tsx'), 'utf8');
  const bottomNavTsx = fs.readFileSync(path.join(rootDir, 'src', 'components', 'BottomNav.tsx'), 'utf8');

  assert.ok(!appTsx.includes('AdminDashboardScreen'), 'Customer App.tsx must not import or render AdminDashboardScreen');
  assert.ok(!appTsx.includes('Switch to Admin'), 'Customer App.tsx must not show Switch to Admin bar');
  assert.ok(!profileTsx.includes('Store Manager / Admin Portal'), 'ProfileScreen must not expose Admin Portal menu item');
  assert.ok(!loginTsx.includes('Store Admin'), 'LoginScreen must not expose Store Admin login tab');
  assert.ok(
    ['Home', 'Categories', 'Cart', 'Live Track', 'Account'].every((tab) => bottomNavTsx.includes(tab)),
    'BottomNav must preserve exact 5 customer tabs'
  );

  // 15. Separate Admin Portal Section 23 Grouped Navigation & Privacy-Safe Pages
  const layoutTsx = fs.readFileSync(path.join(rootDir, 'admin-dashboard', 'src', 'components', 'Layout.tsx'), 'utf8');
  for (const grp of [
    'Dashboard',
    'Orders & Delivery',
    'Finance',
    'Marketing & Promotions',
    'Customer Management',
    'Reports & Analytics',
    'Administration',
  ]) {
    assert.ok(layoutTsx.includes(`'${grp}'`), `Admin Layout missing Section 23 group '${grp}'`);
  }

  console.log('PASSED: All 15 QuickMart Phase 8E backend, accounting, security, separation & admin checks passed.');
}

runTests();
