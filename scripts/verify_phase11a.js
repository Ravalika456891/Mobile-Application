const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const repoRoot = path.join(__dirname, '..');

// In-memory TypeScript loader using existing repo TypeScript compiler (zero new deps)
require.extensions['.ts'] = function compileTs(mod, filename) {
  const src = fs.readFileSync(filename, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
    fileName: filename,
  });
  return mod._compile(transpiled.outputText, filename);
};
require.extensions['.tsx'] = require.extensions['.ts'];

// Stub React Native / Expo native requires when executing pure TypeScript services in Node
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return { Platform: { OS: 'android' }, Alert: { alert: () => {} } };
  }
  if (request.startsWith('expo-')) {
    return {};
  }
  return origLoad.call(this, request, parent, isMain);
};

const budgetSvc = require(path.join(repoRoot, 'src', 'services', 'budgetService.ts'));
const reorderSvc = require(path.join(repoRoot, 'src', 'services', 'reorderService.ts'));
const voiceSvc = require(path.join(repoRoot, 'src', 'services', 'voiceAndScanService.ts'));
const reviewSvc = require(path.join(repoRoot, 'src', 'services', 'productReviewService.ts'));
const subSvc = require(path.join(repoRoot, 'src', 'services', 'substitutionService.ts'));
const dbSvc = require(path.join(repoRoot, 'src', 'services', 'database.ts'));

async function runTests() {
  const sampleCatalog = [
    {
      id: 'rice-premium-1kg',
      name: 'Royal Aged Basmati Rice',
      brand: 'RoyalHeritage',
      category: 'atta-rice-dal-grains',
      subcategory: 'Basmati Rice',
      weightOrSize: '1 kg',
      price: 160,
      originalPrice: 180,
      inStock: true,
      stockCount: 25,
      shelfLife: '12 Months',
      volumeOptions: [
        { size: '1 kg', price: 160 },
        { size: '5 kg', price: 600 },
        { size: '10 kg', price: 1150 },
      ],
    },
    {
      id: 'rice-value-1kg',
      name: 'DailyChoice Basmati Rice',
      brand: 'DailyChoice',
      category: 'atta-rice-dal-grains',
      subcategory: 'Basmati Rice',
      weightOrSize: '1 kg',
      price: 115,
      originalPrice: 130,
      inStock: true,
      stockCount: 40,
      shelfLife: '12 Months',
    },
    {
      id: 'almond-spread-allergy',
      name: 'Budget Almond Nut Spread',
      brand: 'DailyChoice',
      category: 'sauces-spreads',
      subcategory: 'Spreads',
      weightOrSize: '500 g',
      price: 110,
      inStock: true,
      stockCount: 20,
      ingredients: 'Roasted Almonds (Tree Nuts), Peanut Oil',
    },
    {
      id: 'seed-spread-safe',
      name: 'Sunflower Seed Spread',
      brand: 'PureSeeds',
      category: 'sauces-spreads',
      subcategory: 'Spreads',
      weightOrSize: '500 g',
      price: 190,
      inStock: true,
      stockCount: 20,
      ingredients: 'Roasted Sunflower Seeds',
    },
    {
      id: 'milk-1l',
      name: 'Fresh Toned Milk',
      brand: 'FarmDairy',
      category: 'dairy-bread-eggs',
      subcategory: 'Milk',
      weightOrSize: '1 L',
      price: 58,
      inStock: true,
      stockCount: 30,
    },
    {
      id: 'milk-alt-1l',
      name: 'DailyDairy Toned Milk',
      brand: 'DailyDairy',
      category: 'dairy-bread-eggs',
      subcategory: 'Milk',
      weightOrSize: '1 L',
      price: 54,
      inStock: true,
      stockCount: 30,
    },
    {
      id: 'tomato-1kg',
      name: 'Farm Fresh Tomatoes',
      brand: 'LocalFarm',
      category: 'fruits-vegetables',
      subcategory: 'Tomatoes',
      weightOrSize: '1 kg',
      price: 42,
      inStock: true,
      stockCount: 50,
    },
    {
      id: 'eggs-12',
      name: 'Brown Farm Eggs',
      brand: 'PoultryFresh',
      category: 'dairy-bread-eggs',
      subcategory: 'Eggs',
      weightOrSize: '12 pcs',
      price: 96,
      inStock: true,
      stockCount: 20,
    },
    {
      id: 'bread-1pk',
      name: 'Whole Wheat Bread',
      brand: 'BakeHouse',
      category: 'dairy-bread-eggs',
      subcategory: 'Bread',
      weightOrSize: '1 pack',
      price: 48,
      inStock: true,
      stockCount: 25,
    },
    {
      id: 'toor-dal-500g',
      name: 'Organic Toor Dal',
      brand: 'QuickMart',
      category: 'atta-rice-dal-grains',
      subcategory: 'Dals & Pulses',
      weightOrSize: '500 g',
      price: 88,
      inStock: true,
      stockCount: 30,
    },
    {
      id: 'rx-antibiotic',
      name: 'Amoxicillin 500mg Capsules',
      brand: 'MedLife',
      category: 'pharmacy-healthcare',
      subcategory: 'Prescription',
      weightOrSize: '10 pcs',
      price: 140,
      inStock: true,
      stockCount: 15,
      prescriptionRequired: true,
    },
    {
      id: 'rx-cheaper-antibiotic',
      name: 'Generic Amoxicillin 500mg',
      brand: 'GenMed',
      category: 'pharmacy-healthcare',
      subcategory: 'Prescription',
      weightOrSize: '10 pcs',
      price: 70,
      inStock: true,
      stockCount: 15,
      prescriptionRequired: true,
    },
  ];

  // 1. SMART BASKET OPTIMIZATION
  const optRes = budgetSvc.optimizeCurrentBasket({
    cart: [
      { product: sampleCatalog[0], quantity: 2 }, // ₹320 -> swaps to ₹230 (qty 2 preserved)
      { product: sampleCatalog[3], quantity: 1 }, // Seed Spread ₹190 -> must NOT swap to cheaper Almond Spread if nuts avoided!
      { product: sampleCatalog[10], quantity: 1 }, // Rx medicine -> must NEVER swap to cheaper Rx!
    ],
    liveProducts: sampleCatalog,
    budgetRupees: 600,
    preferredBrands: ['DailyChoice'],
    avoidAllergens: ['tree nuts', 'peanuts', 'almond'],
  });
  assert.strictEqual(optRes.suggestions.length, 3);
  const riceSug = optRes.suggestions[0];
  assert.strictEqual(riceSug.suggestedProduct.id, 'rice-value-1kg');
  assert.strictEqual(riceSug.quantity, 2, 'Required quantity must be strictly preserved');
  assert.strictEqual(riceSug.quantityDifference, 0, 'Quantity difference must remain 0');
  assert.strictEqual(riceSug.lineSavingsPaise, (160 - 115) * 2 * 100);
  const spreadSug = optRes.suggestions[1];
  assert.strictEqual(spreadSug.suggestedProduct, null, 'Must block cheaper replacement with avoided allergen');
  const rxSug = optRes.suggestions[2];
  assert.strictEqual(rxSug.suggestedProduct, null, 'Must lock Rx medicines from basket swap');
  assert.strictEqual(rxSug.isRxLocked, true);

  // 2. REPEAT ENTIRE ORDER
  const fakePrevOrder = {
    id: 'ORD-1001',
    orderId: 'ORD-1001',
    status: 'Delivered',
    orderStatus: 'Delivered',
    items: [
      { product: { ...sampleCatalog[0], price: 140 }, quantity: 2 }, // price increased 140 -> 160
      { product: { id: 'discontinued-item', name: 'Old Rice', category: 'atta-rice-dal-grains', subcategory: 'Basmati Rice', price: 120 }, quantity: 1 },
      { product: sampleCatalog[10], quantity: 1 }, // Rx item cannot auto-substitute if discontinued
    ],
  };
  const repeatPreview = reorderSvc.buildRepeatOrderPreview(fakePrevOrder, sampleCatalog);
  assert.strictEqual(repeatPreview.availableCount, 2);
  assert.strictEqual(repeatPreview.unavailableCount, 1);
  assert.strictEqual(repeatPreview.priceChangedCount, 1);
  assert.strictEqual(repeatPreview.lines[0].priceDeltaRupees, 20);
  assert.ok(repeatPreview.lines[1].suggestedAlternative, 'Unavailable non-Rx item gets eligible alternative');
  assert.strictEqual(repeatPreview.estimatedTotalPaise, (160 * 2 + 140) * 100);

  // 3. SAVE CART FOR LATER & CUSTOMER ISOLATION
  const savedItems = await dbSvc.saveSavedForLaterDB('cust-A', [
    {
      id: 'sfl_rice_default',
      productId: 'rice-premium-1kg',
      variantKey: 'default',
      productSnapshot: sampleCatalog[0],
      quantity: 2,
      savedPriceRupees: 150,
      savedAt: '2026-12-01T10:00:00.000Z',
    },
  ]);
  assert.strictEqual(savedItems.length, 1);
  assert.strictEqual((await dbSvc.getSavedForLaterDB('cust-A')).length, 1);
  assert.strictEqual((await dbSvc.getSavedForLaterDB('cust-B')).length, 0, 'Saved cart isolated per customer');
  await dbSvc.clearPrivateUserCacheDB();
  // Hydrate again won't leak into wrong user; in-memory cleared cleanly

  // 4. SHOPPING LIST IMPORT (WhatsApp/Notes/SMS Plain Text + Multilingual + Invalid/Unmatched + Rx Block)
  const imported = voiceSvc.parseMultilineShoppingList(
    'Rice 5 kg\nMilk 2 litres\nTomatoes 1 kg\nEggs 12\nBread 1 packet\nToor Dal 500 g\nAmoxicillin 1 pack\nUnicorn Dust 2 kg',
    sampleCatalog
  );
  assert.ok(imported.matchedItems.length >= 6, 'All 6 standard grocery items must match');
  const riceLine = imported.matchedItems.find((m) => m.product.subcategory === 'Basmati Rice');
  assert.ok(riceLine && riceLine.hasMultipleMatches, 'Basmati Rice should expose multiple matching brands');
  assert.strictEqual(riceLine.quantity, 5);
  assert.strictEqual(riceLine.unit, 'kg');
  assert.ok(
    imported.unmatchedItems.some((u) => u.rawLine.toLowerCase().includes('unicorn')),
    'Unknown item must stay in unmatchedItems'
  );
  assert.ok(
    !imported.matchedItems.some((m) => m.product.id === 'rx-antibiotic'),
    'Rx product must NEVER auto-match in pasted shopping list'
  );
  assert.ok(imported.totalEstimatedPaise > 0);

  // 5. SMART PACKAGE SIZE RECOMMENDATION
  const packBulkOk = budgetSvc.recommendPackageSizes({
    target: sampleCatalog[0], // 1kg=₹160, 5kg=₹600 (₹120/kg), 10kg=₹1150 (₹115/kg)
    allProducts: [sampleCatalog[0]],
    requiredMultiplier: 4, // Needs 4 kg: 4x1kg=₹640, 1x5kg=₹600 (+1kg), 1x10kg=₹1150 (+6kg)
    storagePreference: 'standard',
  });
  assert.strictEqual(packBulkOk.eligible, true);
  assert.strictEqual(packBulkOk.lowestImmediateCostOption.variantSizeLabel, '1 kg');
  assert.strictEqual(packBulkOk.lowestUnitPriceOption.variantSizeLabel, '10 kg');
  assert.strictEqual(
    packBulkOk.recommendedOption.variantSizeLabel,
    '5 kg',
    'Standard storage for 4kg need should pick 5kg (₹600, +1kg excess) rather than 10kg (+6kg waste!)'
  );
  const packAcrossPeers = budgetSvc.recommendPackageSizes({
    target: sampleCatalog[0],
    allProducts: sampleCatalog,
    requiredMultiplier: 1,
    storagePreference: 'standard',
  });
  assert.strictEqual(
    packAcrossPeers.lowestUnitPriceOption.product.id,
    'rice-value-1kg',
    'Cross-brand subcategory comparison identifies ₹115/kg as lowest unit rate'
  );
  const packCompact = budgetSvc.recommendPackageSizes({
    target: sampleCatalog[0],
    allProducts: [sampleCatalog[0]],
    requiredMultiplier: 1, // Needs 1 kg, compact storage
    storagePreference: 'compact',
  });
  assert.strictEqual(
    packCompact.recommendedOption.variantSizeLabel,
    '1 kg',
    'Compact storage for 1kg need must pick 1kg with 0% excess rather than 10kg!'
  );
  assert.strictEqual(packCompact.recommendedOption.excessBaseQty, 0);
  const rxPack = budgetSvc.recommendPackageSizes({
    target: sampleCatalog[10],
    allProducts: sampleCatalog,
  });
  assert.strictEqual(rxPack.eligible, false, 'Rx package advice disabled');

  // 6. PRODUCT REVIEWS & RATINGS (Verified Purchase + PII Protection + No Fake Reviews)
  assert.strictEqual(reviewSvc.PRODUCT_REVIEWS_BACKEND_ACTIVE, false);
  assert.strictEqual(
    reviewSvc.formatAnonymizedReviewerName('Ravalika Devi 9876543210 ravalika@gmail.com'),
    'Ravalika D.',
    'Phone and email must be stripped from reviewer display name'
  );
  const emptySummary = reviewSvc.summarizeProductReviews([]);
  assert.strictEqual(emptySummary.averageRating, null);
  assert.strictEqual(emptySummary.totalCount, 0);
  const eligNoOrder = reviewSvc.checkVerifiedPurchaseEligibility({
    productId: 'rice-premium-1kg',
    orders: [],
    existingReviews: [],
  });
  assert.strictEqual(eligNoOrder.eligible, false);
  const eligWithOrder = reviewSvc.checkVerifiedPurchaseEligibility({
    productId: 'rice-premium-1kg',
    orders: [fakePrevOrder],
    existingReviews: [],
  });
  assert.strictEqual(eligWithOrder.eligible, true);
  const eligDuplicate = reviewSvc.checkVerifiedPurchaseEligibility({
    productId: 'rice-premium-1kg',
    orders: [fakePrevOrder],
    existingReviews: [
      {
        reviewId: 'r1',
        productId: 'rice-premium-1kg',
        orderId: 'ORD-1001',
        reviewerDisplayName: 'Ravalika D.',
        rating: 5,
        comment: 'Fresh aged grain',
        verifiedPurchase: true,
        moderationStatus: 'approved',
        createdAt: '2026-12-01T10:00:00Z',
      },
    ],
  });
  assert.strictEqual(eligDuplicate.eligible, false);
  assert.strictEqual(eligDuplicate.alreadyReviewedForOrder, true);

  // 7. PRODUCT SUBSTITUTION PREFERENCES (Rx Lock + Allergen Lock + Price Ceiling + Persistence)
  assert.strictEqual(subSvc.LIVE_POST_ORDER_SUBSTITUTION_ACTIVE, false);
  assert.strictEqual(subSvc.isSubstitutionProhibitedForProduct(sampleCatalog[10]), true);
  const subSaved = await dbSvc.saveSubstitutionPreferencesDB('cust-sub-1', {
    defaultPolicy: 'allow_within_limit',
    maxReplacementPriceRupees: 200,
    avoidAllergens: ['tree nuts', 'peanuts', 'almond'],
  });
  assert.strictEqual(subSaved.defaultPolicy, 'allow_within_limit');
  const blockedRxSub = subSvc.validateCandidateSubstitution({
    original: sampleCatalog[10],
    candidate: sampleCatalog[11],
    prefs: subSaved,
  });
  assert.strictEqual(blockedRxSub.allowed, false);
  const blockedAllergenSub = subSvc.validateCandidateSubstitution({
    original: sampleCatalog[3],
    candidate: sampleCatalog[2], // Almond spread
    prefs: subSaved,
  });
  assert.strictEqual(blockedAllergenSub.allowed, false);
  const allowedMilkSub = subSvc.validateCandidateSubstitution({
    original: sampleCatalog[4],
    candidate: sampleCatalog[5],
    prefs: subSaved,
  });
  assert.strictEqual(allowedMilkSub.allowed, true);

  // 8. CUSTOMER / ADMIN SEPARATION & EXACT 5 BOTTOM TABS
  const bottomNavSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BottomNav.tsx'), 'utf8');
  ['Home', 'Categories', 'Cart', 'Live Track', 'Account'].forEach((t) =>
    assert.ok(bottomNavSrc.includes(t), `Missing bottom nav tab: ${t}`)
  );
  const mobileAppSrc = fs.readFileSync(path.join(repoRoot, 'App.tsx'), 'utf8');
  assert.ok(!mobileAppSrc.includes('AdminDashboardScreen'));

  console.log('PASSED: All 8 QuickMart Phase 11A functional, safety & separation verification suites passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
