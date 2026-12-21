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

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return { Platform: { OS: 'android' }, Alert: { alert: () => {} } };
  }
  if (request.startsWith('expo-') || request.startsWith('@react-native-firebase/')) {
    return {};
  }
  return origLoad.call(this, request, parent, isMain);
};

const recSvc = require(path.join(repoRoot, 'src', 'services', 'recommendationEngine.ts'));
const calcSvc = require(path.join(repoRoot, 'src', 'services', 'quantityCalculatorService.ts'));
const dbSvc = require(path.join(repoRoot, 'src', 'services', 'database.ts'));
const { PRODUCTS } = require(path.join(repoRoot, 'src', 'data', 'products.ts'));

const readSrc = (relPath) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

async function runTests() {
  let passed = 0;
  const refDate = new Date('2026-12-01T10:00:00.000Z');

  // Build test household kitchen inventory with fresh, expiring-soon, expired, and allergen items
  const testKitchen = [
    {
      id: 'k-onion',
      customerId: 'cust-11c',
      productName: 'Fresh Red Onions',
      category: 'fruits-vegetables',
      purchasedQuantity: 1,
      availableQuantity: 0.5, // 500 g
      unit: 'kg',
      purchaseDate: '2026-11-28',
      expiryDate: '2026-12-10',
      expirySource: 'customer_estimate',
      minStockThreshold: 0.2,
      storageLocation: 'Pantry',
      lastUpdatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'k-tomato-expiring',
      customerId: 'cust-11c',
      productName: 'Tomato Hybrid',
      category: 'fruits-vegetables',
      purchasedQuantity: 1,
      availableQuantity: 400,
      unit: 'g',
      purchaseDate: '2026-11-26',
      expiryDate: '2026-12-02', // expiring soon!
      expirySource: 'customer_estimate',
      minStockThreshold: 200,
      storageLocation: 'Fridge',
      lastUpdatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'k-paneer-expired',
      customerId: 'cust-11c',
      productName: 'Expired Paneer',
      category: 'milk-dairy',
      purchasedQuantity: 200,
      availableQuantity: 200,
      unit: 'g',
      purchaseDate: '2026-11-10',
      expiryDate: '2026-11-25', // expired!
      expirySource: 'manufacturer_use_by',
      minStockThreshold: 100,
      storageLocation: 'Fridge',
      lastUpdatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'k-oil-bottle',
      customerId: 'cust-11c',
      productName: 'Sunflower Cooking Oil',
      category: 'cooking-oils-ghee',
      purchasedQuantity: 1,
      availableQuantity: 1,
      unit: 'bottle',
      purchaseDate: '2026-11-15',
      minStockThreshold: 1,
      storageLocation: 'Kitchen Shelf',
      lastUpdatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'k-rice',
      customerId: 'cust-11c',
      productName: 'Basmati Rice',
      category: 'rice-atta-grains',
      purchasedQuantity: 2,
      availableQuantity: 2,
      unit: 'kg',
      purchaseDate: '2026-11-10',
      expiryDate: '2027-06-01',
      expirySource: 'best_before',
      minStockThreshold: 0.5,
      storageLocation: 'Pantry',
      lastUpdatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'k-milk',
      customerId: 'cust-11c',
      productName: 'Toned Milk',
      category: 'milk-dairy',
      purchasedQuantity: 2,
      availableQuantity: 1,
      unit: 'L',
      purchaseDate: '2026-11-30',
      expiryDate: '2026-12-04',
      expirySource: 'manufacturer_use_by',
      minStockThreshold: 1,
      storageLocation: 'Fridge',
      lastUpdatedAt: '2026-12-01T09:00:00Z',
    },
  ];

  // Suite 1: Cook with What You Have — Matching, Quantities, Missing & Serving Adjustments
  const usable = recSvc.getUsableKitchenIngredients(testKitchen, [], refDate);
  assert(!usable.some((u) => u.item.id === 'k-paneer-expired'), 'Expired item must NEVER be usable');
  assert.strictEqual(usable[0].item.id, 'k-tomato-expiring', 'Expiring soon item must sort first');

  const suggestions2Serv = recSvc.getCookWithWhatYouHaveSuggestions({
    kitchenItems: testKitchen,
    liveProducts: PRODUCTS,
    selectedKitchenItemIds: ['k-tomato-expiring'],
    servings: 2,
    referenceDate: refDate,
  });
  assert(suggestions2Serv.length > 0, 'Should suggest compatible leftover recipes');
  assert(suggestions2Serv[0].usesExpiringIngredients, 'Expiring-soon tomato recipes must be prioritized');
  assert(suggestions2Serv[0].matchedSelectedCount >= 1);

  const suggestions4Serv = recSvc.getCookWithWhatYouHaveSuggestions({
    kitchenItems: testKitchen,
    liveProducts: PRODUCTS,
    selectedKitchenItemIds: ['k-tomato-expiring'],
    servings: 4,
    referenceDate: refDate,
  });
  const s2Target = suggestions2Serv.find((m) => m.recipe.id === suggestions4Serv[0].recipe.id) || suggestions2Serv[0];
  const s4Target = suggestions4Serv.find((m) => m.recipe.id === s2Target.recipe.id);
  assert(s4Target, 'Recipe should still exist at 4 servings');
  assert.strictEqual(
    s4Target.ingredients[0].requiredQuantity,
    s2Target.ingredients[0].requiredQuantity * 2,
    'Serving adjustment 2 -> 4 must scale required quantities evenly'
  );

  // Check unit honesty when oil is stored as bottle vs ml
  const anyOilIng = suggestions2Serv
    .flatMap((m) => m.ingredients)
    .find((i) => i.kitchenItemId === 'k-oil-bottle');
  assert(anyOilIng && anyOilIng.coverageStatus === 'check_unit', 'Incompatible bottle vs ml unit should report check_unit honestly');
  console.log('PASS Suite 1: Leftover Recipe Matching, Quantities, Serving Scaling & Missing Items');
  passed++;

  // Suite 2: Food Safety, Spoiled Exclusions, Allergen Filtering & No Auto-Deduction
  assert(recSvc.FOOD_SAFETY_REMINDER.toLowerCase().includes('do not assume food is safe based only on an expiry date'));
  const usableNoSpoiled = recSvc.getUsableKitchenIngredients(testKitchen, ['k-tomato-expiring'], refDate);
  assert(!usableNoSpoiled.some((u) => u.item.id === 'k-tomato-expiring'), 'User-excluded spoiled item must be filtered out');

  // Allergen preference: avoid Dairy and Peanuts
  const safeAllergenSuggestions = recSvc.getCookWithWhatYouHaveSuggestions({
    kitchenItems: testKitchen,
    liveProducts: PRODUCTS,
    avoidAllergens: ['Dairy', 'Peanuts'],
    referenceDate: refDate,
  });
  for (const s of safeAllergenSuggestions) {
    const hay = `${s.recipe.allergens.join(' ')} ${s.ingredients.map((i) => i.name).join(' ')}`.toLowerCase();
    assert(!hay.includes('dairy') && !hay.includes('peanuts') && !hay.includes('paneer') && !hay.includes('butter'), 'Recipes conflicting with avoidAllergens must be excluded');
  }
  const hasUnverifiedFlagged = safeAllergenSuggestions.some((s) => s.hasUnverifiedAllergenInfo && s.allergenNotice);
  assert(hasUnverifiedFlagged, 'Missing/unverified allergen info must be surfaced clearly');

  // Ensure household inventory was NOT modified automatically
  assert.strictEqual(testKitchen.find((k) => k.id === 'k-onion').availableQuantity, 0.5);
  const draft = recSvc.buildConsumptionConfirmationDraft(suggestions2Serv[0], testKitchen);
  assert(draft.length > 0 && draft.every((d) => d.suggestedDeduct > 0), 'Manual consumption confirmation draft should be built cleanly');
  console.log('PASS Suite 2: Food Safety, Allergen Filtering, Unverified Notice & Manual Consumption');
  passed++;

  // Suite 3: Smart Quantity Calculator — Household Size, Weekly/Fortnightly/Monthly & Editable Assumptions
  const weeklyCalc = calcSvc.calculateHouseholdQuantities({
    householdSize: 2,
    duration: 'weekly',
    selectedCategories: ['rice', 'atta', 'dal-pulses', 'vegetables', 'fruits', 'milk-dairy', 'cooking-oil', 'breakfast', 'household-essentials'],
    deductKitchenInventory: false,
    liveProducts: PRODUCTS,
    budgetRupees: 2500,
    referenceDate: refDate,
  });
  const fortnightCalc = calcSvc.calculateHouseholdQuantities({
    householdSize: 2,
    duration: 'fortnightly',
    selectedCategories: ['rice', 'atta', 'dal-pulses', 'vegetables', 'fruits', 'milk-dairy', 'cooking-oil', 'breakfast', 'household-essentials'],
    deductKitchenInventory: false,
    liveProducts: PRODUCTS,
    budgetRupees: 4500,
    referenceDate: refDate,
  });
  const monthlyCalc = calcSvc.calculateHouseholdQuantities({
    householdSize: 2,
    duration: 'monthly',
    selectedCategories: ['rice', 'atta', 'dal-pulses', 'vegetables', 'fruits', 'milk-dairy', 'cooking-oil', 'breakfast', 'household-essentials'],
    deductKitchenInventory: false,
    liveProducts: PRODUCTS,
    budgetRupees: 6000,
    referenceDate: refDate,
  });
  assert.strictEqual(weeklyCalc.requirements.length, 9, 'All 9 essential categories supported');
  const riceW = weeklyCalc.requirements.find((r) => r.categoryId === 'rice').estimatedRequiredQty;
  const riceF = fortnightCalc.requirements.find((r) => r.categoryId === 'rice').estimatedRequiredQty;
  const riceM = monthlyCalc.requirements.find((r) => r.categoryId === 'rice').estimatedRequiredQty;
  assert(riceW === 2.4 && riceF === 4.8 && riceM > riceF, 'Weekly (7d) < Fortnightly (14d) < Monthly (30d)');

  const customAssumptionCalc = calcSvc.calculateHouseholdQuantities({
    householdSize: 4,
    duration: 'weekly',
    selectedCategories: ['rice', 'milk-dairy'],
    customRatesPerPersonPerWeek: { rice: 2.0 },
    manualQuantityOverrides: { 'milk-dairy': 3.5 },
    deductKitchenInventory: false,
    liveProducts: PRODUCTS,
    referenceDate: refDate,
  });
  assert.strictEqual(customAssumptionCalc.requirements.find((r) => r.categoryId === 'rice').estimatedRequiredQty, 8.0);
  assert.strictEqual(customAssumptionCalc.requirements.find((r) => r.categoryId === 'milk-dairy').additionalRequiredQty, 3.5);
  assert(customAssumptionCalc.disclaimer.toLowerCase().includes('not personalized medical or nutritional advice'));
  console.log('PASS Suite 3: Quantity Calculations, Durations, Custom Assumptions & Overrides');
  passed++;

  // Suite 4: Household Inventory Deduction (Confirmed Non-Expired Only)
  const deductedCalc = calcSvc.calculateHouseholdQuantities({
    householdSize: 2,
    duration: 'weekly',
    selectedCategories: ['rice', 'milk-dairy', 'vegetables'],
    deductKitchenInventory: true,
    kitchenItems: testKitchen,
    liveProducts: PRODUCTS,
    referenceDate: refDate,
  });
  const riceDed = deductedCalc.requirements.find((r) => r.categoryId === 'rice');
  // rice need = 2 * 1.2 = 2.4 kg; testKitchen has 2 kg rice -> additional = 0.4 kg
  assert.strictEqual(riceDed.estimatedRequiredQty, 2.4);
  assert.strictEqual(riceDed.existingHouseholdQty, 2);
  assert.strictEqual(riceDed.additionalRequiredQty, 0.4);
  const milkDed = deductedCalc.requirements.find((r) => r.categoryId === 'milk-dairy');
  // testKitchen has 1 L non-expired milk; expired paneer (200g) must NOT be counted
  assert.strictEqual(milkDed.existingHouseholdQty, 1);
  console.log('PASS Suite 4: Confirmed Kitchen Deduction & Expired Stock Exclusion');
  passed++;

  // Suite 5: Waste-Aware Package Recommendations & Budget Calculation (Never Blind Bulk Perishables)
  const bulkCatalog = [
    {
      id: 'veg-tom-500g',
      name: 'Fresh Tomatoes',
      category: 'fruits-vegetables',
      subcategory: 'Vegetables',
      weightOrSize: '500 g',
      price: 30, // ₹60/kg
      inStock: true,
      stockCount: 20,
      shelfLife: '4 Days',
      variants: [
        { id: 'v-500g', size: '500 g', price: 30, stock: 20 },
        { id: 'v-5kg', size: '5 kg', price: 220, stock: 10 }, // lower unit price ₹44/kg, huge excess waste for 1 kg need!
      ],
    },
  ];
  const wasteAware = calcSvc.calculateHouseholdQuantities({
    householdSize: 1,
    duration: 'monthly',
    selectedCategories: ['vegetables'],
    manualQuantityOverrides: { vegetables: 1.0 },
    storagePreference: 'bulk_ok', // Even with bulk_ok, perishable vegetables >7d must NOT pick oversized 5kg pack!
    deductKitchenInventory: false,
    liveProducts: bulkCatalog,
    budgetRupees: 1000,
    referenceDate: refDate,
  });
  const vegReq = wasteAware.requirements[0];
  assert(vegReq.selectedOption, 'Should match vegetable pack');
  assert.notStrictEqual(vegReq.selectedOption.variantSizeLabel, '5 kg', 'Must NOT auto-select oversized perishable pack solely for lower unit price');
  assert(vegReq.wasteWarning, 'Perishable monthly planning should display waste warning');
  assert.strictEqual(
    wasteAware.remainingBudgetPaise,
    wasteAware.budgetPaise - wasteAware.estimatedTotalCostPaise
  );
  console.log('PASS Suite 5: Waste-Aware Pack Sizing & Budget Math');
  passed++;

  // Suite 6: Shopping Lists, Guest Kitchen Isolation, Auth Gates, 5 Tabs & Admin Separation
  const listExport = calcSvc.formatQuantityPlanAsShoppingList(monthlyCalc);
  assert(listExport.rawText.length > 10 && listExport.matchedCount > 0);
  assert(listExport.title.includes('Monthly Household Plan'));

  // DB isolation: 'guest' must NEVER read or save household inventory or calc prefs
  assert.deepStrictEqual(await dbSvc.getKitchenInventoryDB('guest'), []);
  assert.strictEqual(await dbSvc.getQuantityCalculatorPrefsDB('guest'), null);

  const mealsSrc = readSrc('src/screens/RecommendedMealsScreen.tsx');
  assert(mealsSrc.includes('Cook What You Have'));
  assert(mealsSrc.includes('Login to Cook with What You Have'));
  assert(mealsSrc.includes('Confirm & Add to Cart'));
  assert(mealsSrc.includes('Confirm Used Household Ingredients'));

  const kitchenSrc = readSrc('src/screens/MyKitchenScreen.tsx');
  assert(kitchenSrc.includes('Login to Access My Kitchen'));
  assert(kitchenSrc.includes('Cook What You Have'));

  const budgetSrc = readSrc('src/screens/ShopByBudgetScreen.tsx');
  assert(budgetSrc.includes('Qty Calc'));
  assert(budgetSrc.includes('Save to Shopping Lists'));
  assert(budgetSrc.includes('Confirm & Add to Cart'));

  const bottomNavSrc = readSrc('src/components/BottomNav.tsx');
  assert(/id:\s*'home'[\s\S]*?label:\s*'Home'/.test(bottomNavSrc));
  assert(/id:\s*'categories'[\s\S]*?label:\s*'Categories'/.test(bottomNavSrc));
  assert(/id:\s*'cart'[\s\S]*?label:\s*'Cart'/.test(bottomNavSrc));
  assert(/id:\s*'tracking'[\s\S]*?label:\s*'Live Track'/.test(bottomNavSrc));
  assert(/id:\s*'profile'[\s\S]*?label:\s*'Account'/.test(bottomNavSrc));

  const appCtxSrc = readSrc('src/context/AppContext.tsx');
  assert(appCtxSrc.includes('Administrative access is strictly separated and unavailable in the customer app.'));
  console.log('PASS Suite 6: Shopping List, Cart Confirm, Guest Privacy, 5 Tabs & Admin Separation');
  passed++;

  console.log(`\nALL PHASE 11C VERIFICATION SUITES PASSED (${passed}/6)`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
