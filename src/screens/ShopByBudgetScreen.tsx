import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { CategoryId, Product } from '../types';
import { resolveProductImageSource, DEFAULT_FALLBACK_IMAGE } from '../utils/imageRegistry';
import { formatPaise, fromPaise, toPaise } from '../services/billingService';
import {
  QUICK_BUDGET_PRESETS,
  HouseholdSize,
  BudgetBasketItem,
  MonthlyPlanHorizon,
  StoragePreference,
  evaluateBudgetAlert,
  generateMonthlyGroceryPlan,
  DEFAULT_CATEGORY_BUDGET_WEIGHTS,
  generateBudgetBasket,
  evaluateBudgetBasket,
  revalidateBudgetBasket,
  computeUnitPrice,
  findCheaperAlternative,
  isBudgetEligibleProduct,
  optimizeCurrentBasket,
} from '../services/budgetService';
import {
  ConsumptionIntensity,
  QUANTITY_CALC_CATEGORIES,
  QuantityCalcCategoryId,
  ShoppingDuration,
  calculateHouseholdQuantities,
  formatQuantityPlanAsShoppingList,
} from '../services/quantityCalculatorService';
import {
  getBudgetPreferenceDB,
  saveBudgetPreferenceDB,
  getDietaryPreferencesDB,
  getKitchenInventoryDB,
  getMonthlyPlanPrefsDB,
  saveMonthlyPlanPrefsDB,
  getQuantityCalculatorPrefsDB,
  saveQuantityCalculatorPrefsDB,
  saveScannedListDB,
} from '../services/database';
import { DietaryPreferences } from '../services/healthyService';
import { KitchenInventoryItem } from '../services/kitchenService';

const HOUSEHOLD_OPTIONS: { id: HouseholdSize; label: string }[] = [
  { id: '1', label: '1 Person' },
  { id: '2', label: '2 People' },
  { id: '3-4', label: '3–4 Family' },
  { id: '5+', label: '5+ Large' },
];

export const ShopByBudgetScreen: React.FC = () => {
  const {
    currentUser,
    products,
    categories,
    cart,
    ordersList,
    selectedAddressServiceability,
    addMultipleToCart,
    deleteFromCart,
    setActiveTab,
    setSelectedProduct,
    setAuthScreen,
    setInitialLoginMode,
    showToast,
  } = useApp();

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [budgetInput, setBudgetInput] = useState('500');
  const [selectedCategories, setSelectedCategories] = useState<CategoryId[]>([]);
  const [householdSize, setHouseholdSize] = useState<HouseholdSize>('2');
  const [requiredIds, setRequiredIds] = useState<string[]>([]);
  const [preferredBrands, setPreferredBrands] = useState<string[]>([]);
  const [requiredSearch, setRequiredSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const [basketItems, setBasketItems] = useState<BudgetBasketItem[]>([]);
  const [unfulfilled, setUnfulfilled] = useState<ReturnType<typeof generateBudgetBasket>['unfulfilled']>([]);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});

  // Phase 7 Part A: Monthly Grocery Planner + Phase 11A Optimize + Phase 11C Smart Quantity Calculator
  const [plannerMode, setPlannerMode] = useState<'quick' | 'monthly' | 'optimize' | 'calculator'>('quick');
  const [dietaryPref, setDietaryPref] = useState<DietaryPreferences | null>(null);
  const [acceptedSwaps, setAcceptedSwaps] = useState<Record<string, boolean>>({});
  const [monthlyBudgetInput, setMonthlyBudgetInput] = useState('4000');
  const [planHorizon, setPlanHorizon] = useState<MonthlyPlanHorizon>('monthly');
  const [kitchenItems, setKitchenItems] = useState<KitchenInventoryItem[]>([]);
  const [categoryWeights, setCategoryWeights] = useState<Record<string, number>>({
    ...DEFAULT_CATEGORY_BUDGET_WEIGHTS,
  });

  // Phase 11C: Smart Quantity Calculator state
  const [calcHouseholdCount, setCalcHouseholdCount] = useState<number>(2);
  const [calcDuration, setCalcDuration] = useState<ShoppingDuration>('monthly');
  const [calcIntensity, setCalcIntensity] = useState<ConsumptionIntensity>('moderate');
  const [calcStoragePref, setCalcStoragePref] = useState<StoragePreference>('standard');
  const [calcBudgetInput, setCalcBudgetInput] = useState<string>('4000');
  const [calcDeductKitchen, setCalcDeductKitchen] = useState<boolean>(true);
  const [calcShowAssumptions, setCalcShowAssumptions] = useState<boolean>(false);
  const [calcSelectedCategories, setCalcSelectedCategories] = useState<QuantityCalcCategoryId[]>([
    'rice',
    'atta',
    'dal-pulses',
    'vegetables',
    'fruits',
    'milk-dairy',
    'cooking-oil',
    'breakfast',
  ]);
  const [calcCustomRates, setCalcCustomRates] = useState<Partial<Record<QuantityCalcCategoryId, number>>>({});
  const [calcManualOverrides, setCalcManualOverrides] = useState<Partial<Record<QuantityCalcCategoryId, number>>>({});
  const [calcPreferredOptions, setCalcPreferredOptions] = useState<Partial<Record<QuantityCalcCategoryId, string>>>({});
  const [calcExcludedCategories, setCalcExcludedCategories] = useState<Record<string, boolean>>({});

  const numericBudget = useMemo(() => {
    const parsed = parseFloat(budgetInput.replace(/[^0-9.]/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 100000) : 0;
  }, [budgetInput]);

  // Top available brands dynamically derived from real catalogue
  const availableBrands = useMemo(() => {
    const counts = new Map<string, number>();
    products.forEach((p) => {
      if (p.brand && isBudgetEligibleProduct(p)) {
        counts.set(p.brand, (counts.get(p.brand) || 0) + 1);
      }
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([brand]) => brand);
  }, [products]);

  // Eligible categories for budget shopping (excludes pharmacy/Rx)
  const eligibleCategories = useMemo(
    () =>
      categories
        .filter((c) => c.id !== 'all' && String(c.id) !== 'pharmacy-healthcare' && String(c.id) !== 'pharmacy')
        .slice(0, 14),
    [categories]
  );

  // Required product quick search matches
  const requiredSearchMatches = useMemo(() => {
    const q = requiredSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    return products
      .filter(
        (p) =>
          isBudgetEligibleProduct(p) &&
          (p.name.toLowerCase().includes(q) ||
            (p.brand || '').toLowerCase().includes(q) ||
            p.subcategory.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [products, requiredSearch]);

  // Load saved customer-isolated budget & monthly planner preferences on mount
  useEffect(() => {
    let mounted = true;
    Promise.all([
      getBudgetPreferenceDB(customerKey),
      getMonthlyPlanPrefsDB(customerKey),
      currentUser ? getKitchenInventoryDB(customerKey) : Promise.resolve([]),
      getDietaryPreferencesDB(customerKey),
      currentUser ? getQuantityCalculatorPrefsDB(customerKey) : Promise.resolve(null),
    ])
      .then(([pref, mPref, kitchen, dPref, calcPref]) => {
        if (!mounted) return;
        setDietaryPref(dPref || null);
        if (pref) {
          setBudgetInput(String(pref.budgetRupees));
          setSelectedCategories(pref.selectedCategories || []);
          setHouseholdSize(pref.householdSize || '2');
          setRequiredIds(pref.requiredProductIds || []);
          setPreferredBrands(pref.preferredBrands || []);
        }
        if (mPref) {
          setMonthlyBudgetInput(String(mPref.monthlyBudgetRupees));
          setPlanHorizon(mPref.horizon);
          setCategoryWeights(mPref.categoryWeights || { ...DEFAULT_CATEGORY_BUDGET_WEIGHTS });
        }
        if (calcPref) {
          setCalcHouseholdCount(calcPref.householdSize || 2);
          setCalcDuration(calcPref.duration || 'monthly');
          setCalcIntensity(calcPref.consumptionIntensity || 'moderate');
          setCalcStoragePref(calcPref.storagePreference || 'standard');
          setCalcBudgetInput(String(calcPref.budgetRupees || 4000));
          setCalcDeductKitchen(Boolean(calcPref.deductKitchenInventory));
          if (calcPref.selectedCategories?.length) {
            setCalcSelectedCategories(calcPref.selectedCategories);
          }
          setCalcCustomRates(calcPref.customRatesPerPersonPerWeek || {});
        }
        setKitchenItems(kitchen || []);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const numericMonthlyBudget = useMemo(() => {
    const parsed = parseFloat(monthlyBudgetInput.replace(/[^0-9.]/g, ''));
    return Number.isFinite(parsed) && parsed >= 500 ? Math.min(parsed, 200000) : 4000;
  }, [monthlyBudgetInput]);

  const basketOptimization = useMemo(
    () =>
      optimizeCurrentBasket({
        cart,
        liveProducts: products,
        budgetRupees: numericBudget,
        preferredBrands,
        avoidAllergens: dietaryPref?.avoidAllergens || [],
        dietaryCollections: dietaryPref?.preferredCollections || [],
        serviceability: selectedAddressServiceability,
      }),
    [cart, products, numericBudget, preferredBrands, dietaryPref, selectedAddressServiceability]
  );

  useEffect(() => {
    const defaults: Record<string, boolean> = {};
    basketOptimization.suggestions.forEach((s) => {
      if (s.suggestedProduct) defaults[s.cartItemKey] = true;
    });
    setAcceptedSwaps(defaults);
  }, [basketOptimization]);

  const monthlyPlan = useMemo(
    () =>
      generateMonthlyGroceryPlan({
        monthlyBudgetRupees: numericMonthlyBudget,
        horizon: planHorizon,
        householdSize,
        categoryWeights,
        products,
        kitchenItems,
        orders: ordersList,
      }),
    [numericMonthlyBudget, planHorizon, householdSize, categoryWeights, products, kitchenItems, ordersList]
  );

  useEffect(() => {
    saveMonthlyPlanPrefsDB(customerKey, {
      monthlyBudgetRupees: numericMonthlyBudget,
      horizon: planHorizon,
      householdSize,
      categoryWeights,
    }).catch(() => {});
  }, [customerKey, numericMonthlyBudget, planHorizon, householdSize, categoryWeights]);

  // Generate recommended basket whenever inputs change
  useEffect(() => {
    const rec = generateBudgetBasket({
      budgetRupees: numericBudget,
      products,
      selectedCategories,
      householdSize,
      requiredProductIds: requiredIds,
      preferredBrands,
    });
    setBasketItems(rec.items);
    setUnfulfilled(rec.unfulfilled);

    if (numericBudget > 0) {
      saveBudgetPreferenceDB({
        customerId: customerKey,
        budgetRupees: numericBudget,
        selectedCategories,
        householdSize,
        requiredProductIds: requiredIds,
        preferredBrands,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
  }, [numericBudget, products, selectedCategories, householdSize, requiredIds, preferredBrands, customerKey]);

  // Live summary recalculated from current (possibly user-edited) basketItems
  const summary = useMemo(
    () => evaluateBudgetBasket(numericBudget, basketItems, unfulfilled),
    [numericBudget, basketItems, unfulfilled]
  );

  const toggleCategory = (catId: CategoryId) => {
    setSelectedCategories((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const toggleBrand = (brand: string) => {
    setPreferredBrands((prev) =>
      prev.includes(brand) ? prev.filter((b) => b !== brand) : [...prev, brand]
    );
  };

  const toggleRequiredProduct = (productId: string) => {
    setRequiredIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const handleUpdateQty = (productId: string, delta: number) => {
    setBasketItems((prev) => {
      const next: BudgetBasketItem[] = [];
      for (const item of prev) {
        if (item.product.id !== productId) {
          next.push(item);
          continue;
        }
        const newQty = item.quantity + delta;
        if (newQty <= 0) continue;
        const maxStock = Math.max(1, item.product.stockCount || 1);
        const clampedQty = Math.min(newQty, maxStock);
        const unitPaise = toPaise(item.product.price);
        const origPaise =
          item.product.originalPrice && item.product.originalPrice > item.product.price
            ? toPaise(item.product.originalPrice)
            : unitPaise;
        next.push({
          ...item,
          quantity: clampedQty,
          lineTotalPaise: unitPaise * clampedQty,
          savingsPaise: Math.max(0, origPaise - unitPaise) * clampedQty,
        });
      }
      return next;
    });
  };

  const handleSwapAlternative = (oldProductId: string, alt: Product) => {
    setBasketItems((prev) => {
      const existingIds = new Set(prev.map((i) => i.product.id));
      existingIds.delete(oldProductId);
      existingIds.add(alt.id);

      return prev.map((item) => {
        if (item.product.id !== oldProductId) return item;
        const unitPaise = toPaise(alt.price);
        const origPaise =
          alt.originalPrice && alt.originalPrice > alt.price
            ? toPaise(alt.originalPrice)
            : unitPaise;
        return {
          product: alt,
          quantity: 1,
          lineTotalPaise: unitPaise,
          savingsPaise: Math.max(0, origPaise - unitPaise),
          unitPrice: computeUnitPrice(alt),
          isRequired: item.isRequired,
          cheaperAlternative: findCheaperAlternative(alt, products, existingIds),
        };
      });
    });
    showToast(`Swapped to ${alt.name} (₹${alt.price})`);
  };

  const handleAddBasketToCart = () => {
    if (basketItems.length === 0) {
      showToast('Select at least one product to add to cart');
      return;
    }

    // Revalidate live stock & prices before adding to existing cart
    const { result, removedForStock, priceChangedCount } = revalidateBudgetBasket(
      numericBudget,
      basketItems,
      products,
      unfulfilled
    );

    if (removedForStock.length > 0 || priceChangedCount > 0) {
      setBasketItems(result.items);
      const notices: string[] = [];
      if (removedForStock.length > 0) {
        notices.push(`Removed out-of-stock: ${removedForStock.join(', ')}`);
      }
      if (priceChangedCount > 0) {
        notices.push(`Updated latest prices for ${priceChangedCount} item(s).`);
      }
      Alert.alert('Basket Revalidated', `${notices.join('\n')}\n\nPlease review and tap Add to Cart again.`);
      return;
    }

    let totalUnits = 0;
    result.items.forEach((item) => {
      addMultipleToCart(item.product, item.quantity, undefined, { silent: true });
      totalUnits += item.quantity;
    });

    showToast(`Added ${totalUnits} budget item(s) to your cart`);
    setActiveTab('cart');
  };

  const numericCalcBudget = useMemo(() => {
    const parsed = parseFloat(calcBudgetInput.replace(/[^0-9.]/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 200000) : 0;
  }, [calcBudgetInput]);

  const calcResult = useMemo(
    () =>
      calculateHouseholdQuantities({
        householdSize: calcHouseholdCount,
        duration: calcDuration,
        selectedCategories: calcSelectedCategories,
        consumptionIntensity: calcIntensity,
        customRatesPerPersonPerWeek: calcCustomRates,
        manualQuantityOverrides: calcManualOverrides,
        preferredOptionIds: calcPreferredOptions,
        storagePreference: calcStoragePref,
        budgetRupees: numericCalcBudget,
        deductKitchenInventory: Boolean(currentUser) && calcDeductKitchen,
        kitchenItems: currentUser ? kitchenItems : [],
        liveProducts: products,
      }),
    [
      calcHouseholdCount,
      calcDuration,
      calcSelectedCategories,
      calcIntensity,
      calcCustomRates,
      calcManualOverrides,
      calcPreferredOptions,
      calcStoragePref,
      numericCalcBudget,
      currentUser,
      calcDeductKitchen,
      kitchenItems,
      products,
    ]
  );

  useEffect(() => {
    if (!currentUser || plannerMode !== 'calculator') return;
    saveQuantityCalculatorPrefsDB(customerKey, {
      customerId: customerKey,
      householdSize: calcHouseholdCount,
      duration: calcDuration,
      selectedCategories: calcSelectedCategories,
      consumptionIntensity: calcIntensity,
      customRatesPerPersonPerWeek: calcCustomRates,
      storagePreference: calcStoragePref,
      budgetRupees: numericCalcBudget,
      deductKitchenInventory: calcDeductKitchen,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
  }, [
    currentUser,
    customerKey,
    plannerMode,
    calcHouseholdCount,
    calcDuration,
    calcSelectedCategories,
    calcIntensity,
    calcCustomRates,
    calcStoragePref,
    numericCalcBudget,
    calcDeductKitchen,
  ]);

  const handleSaveCalcToShoppingList = async () => {
    const plan = formatQuantityPlanAsShoppingList(calcResult);
    if (!plan.rawText.trim()) {
      showToast('No additional items required right now');
      return;
    }
    const matched = calcResult.requirements
      .filter((r) => !calcExcludedCategories[r.categoryId] && r.additionalRequiredQty > 0 && r.matchedProduct)
      .map((r) => ({
        productId: r.selectedOption?.product.id || r.matchedProduct!.id,
        productName: r.selectedOption?.product.name || r.matchedProduct!.name,
        quantity: Math.max(1, r.packsToBuy),
        price: r.selectedOption ? fromPaise(r.selectedOption.pricePaise) : r.matchedProduct!.price,
      }));
    const unmatched = calcResult.requirements
      .filter((r) => !calcExcludedCategories[r.categoryId] && r.additionalRequiredQty > 0 && !r.matchedProduct)
      .map((r) => ({ rawLine: r.label, quantity: r.additionalRequiredQty, unit: r.unit }));

    await saveScannedListDB(customerKey, {
      title: plan.title,
      rawText: plan.rawText,
      matchedItems: matched,
      unmatchedItems: unmatched,
    });
    showToast(`Saved "${plan.title}" to Smart Shopping Lists`);
    setActiveTab('voice-scan');
  };

  const handleAddCalcToCart = () => {
    const chosen = calcResult.requirements.filter(
      (r) => !calcExcludedCategories[r.categoryId] && r.additionalRequiredQty > 0 && r.matchedProduct
    );
    if (chosen.length === 0) {
      showToast('Select at least one needed item to add to cart');
      return;
    }
    const totalRupees = Math.round(
      chosen.reduce((s, r) => s + r.estimatedCostPaise, 0) / 100
    );
    Alert.alert(
      `Confirm Adding ${chosen.length} Household Item(s)`,
      `${chosen
        .map(
          (r) =>
            `• ${(r.selectedOption?.product || r.matchedProduct!).name} (${r.selectedOption?.variantSizeLabel || r.matchedProduct!.weightOrSize}) × ${r.packsToBuy}`
        )
        .join('\n')}\n\nEstimated Total: ₹${totalRupees}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm & Add to Cart',
          onPress: () => {
            chosen.forEach((r) => {
              const targetProd = r.selectedOption?.product || r.matchedProduct!;
              addMultipleToCart(targetProd, Math.max(1, r.packsToBuy), undefined, { silent: true });
            });
            showToast(`Added ${chosen.length} calculated household item(s) to Cart`);
            setActiveTab('cart');
          },
        },
      ]
    );
  };

  const statusHex =
    summary.statusColor === 'red'
      ? '#DC2626'
      : summary.statusColor === 'orange'
      ? '#D97706'
      : '#059669';

  const statusBg =
    summary.statusColor === 'red'
      ? '#FEF2F2'
      : summary.statusColor === 'orange'
      ? '#FFFBEB'
      : '#ECFDF5';

  const barWidthPct = Math.min(100, Math.max(0, summary.utilizationPercent));

  return (
    <View style={styles.root}>
      {/* Compact Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('home')}
          activeOpacity={0.7}
          accessibilityLabel="Back to Home"
        >
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Smart Budget &amp; Grocery Planner</Text>
          <Text style={styles.headerSub}>Quick budget basket + weekly/monthly planning</Text>
        </View>
        {plannerMode === 'quick' ? (
          <TouchableOpacity
            style={styles.filterToggleBtn}
            onPress={() => setShowFilters((v) => !v)}
            activeOpacity={0.75}
          >
            <Icon name="grid-outline" size={16} color="#059669" />
            <Text style={styles.filterToggleText}>{showFilters ? 'Hide' : 'Customize'}</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.filterToggleBtn}
            onPress={() => setActiveTab('spending-savings')}
            activeOpacity={0.75}
          >
            <Text style={styles.filterToggleText}>Savings Report</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Mode Switcher: Quick Basket vs Monthly Grocery Planner */}
      <View
        style={{
          flexDirection: 'row',
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 9,
          backgroundColor: '#FFFFFF',
          borderBottomWidth: 1,
          borderBottomColor: '#E5E7EB',
        }}
      >
        {[
          { id: 'quick' as const, label: 'Quick Basket' },
          { id: 'monthly' as const, label: 'Monthly' },
          { id: 'calculator' as const, label: 'Qty Calc' },
          { id: 'optimize' as const, label: `Optimize (${cart.length})` },
        ].map((tab) => {
          const active = plannerMode === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              style={{
                flex: 1,
                paddingVertical: 8,
                paddingHorizontal: 3,
                borderRadius: 10,
                backgroundColor: active ? '#059669' : '#ECFDF5',
                borderWidth: 1,
                borderColor: active ? '#059669' : '#A7F3D0',
                alignItems: 'center',
              }}
              onPress={() => setPlannerMode(tab.id)}
            >
              <Text style={{ fontSize: 11, fontWeight: '800', color: active ? '#FFFFFF' : '#065F46' }} numberOfLines={1}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {plannerMode === 'monthly' ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Monthly Grocery Budget &amp; Horizon</Text>
            <View style={styles.budgetInputRow}>
              <Text style={styles.currencySymbol}>₹</Text>
              <TextInput
                style={styles.budgetTextInput}
                value={monthlyBudgetInput}
                onChangeText={(txt) => setMonthlyBudgetInput(txt.replace(/[^0-9]/g, ''))}
                keyboardType="numeric"
                placeholder="4000"
                maxLength={6}
              />
            </View>

            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              {(['daily', 'weekly', 'monthly'] as MonthlyPlanHorizon[]).map((h) => {
                const active = planHorizon === h;
                return (
                  <TouchableOpacity
                    key={h}
                    style={[styles.presetChip, { flex: 1, alignItems: 'center' }, active && styles.presetChipActive]}
                    onPress={() => setPlanHorizon(h)}
                  >
                    <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                      {h === 'daily' ? 'Daily' : h === 'weekly' ? 'Weekly' : 'Monthly'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <TouchableOpacity
                style={[styles.presetChip, { flex: 1, alignItems: 'center', backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}
                onPress={() => setActiveTab('recommended-meals')}
              >
                <Text style={[styles.presetChipText, { color: '#065F46' }]}>Meal Planner →</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.presetChip, { flex: 1, alignItems: 'center', backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}
                onPress={() => setActiveTab('voice-scan')}
              >
                <Text style={[styles.presetChipText, { color: '#065F46' }]}>Shopping Lists →</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.cardLabel, { marginTop: 12 }]}>Household Size</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {HOUSEHOLD_OPTIONS.map((opt) => {
                const active = householdSize === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.presetChip, active && styles.presetChipActive]}
                    onPress={() => setHouseholdSize(opt.id)}
                  >
                    <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          <View style={[styles.summaryCard, { borderColor: monthlyPlan.remainingMonthlyBudgetPaise < 0 ? '#DC2626' : '#059669' }]}>
            <View style={styles.summaryTopRow}>
              <View>
                <Text style={styles.summaryCaption}>Monthly Spend</Text>
                <Text style={styles.summaryBigNum}>{formatPaise(monthlyPlan.completedMonthSpendPaise)}</Text>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Text style={styles.summaryCaption}>Est. Plan Cost</Text>
                <Text style={styles.summaryBigNum}>{formatPaise(monthlyPlan.estimatedPlanExpensePaise)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.summaryCaption}>
                  {monthlyPlan.remainingMonthlyBudgetPaise < 0 ? 'Over Budget' : 'Month Left'}
                </Text>
                <Text style={[styles.summaryBigNum, { color: monthlyPlan.remainingMonthlyBudgetPaise < 0 ? '#DC2626' : '#059669' }]}>
                  {formatPaise(Math.abs(monthlyPlan.remainingMonthlyBudgetPaise))}
                </Text>
              </View>
            </View>
            <Text style={{ fontSize: 11.5, color: '#047857', fontWeight: '600' }}>
              My Kitchen covered {monthlyPlan.coveredByKitchen.length} item(s) • {monthlyPlan.requiredGroceries.length} required to buy
            </Text>
            {(() => {
              const alertState = evaluateBudgetAlert({
                budgetPaise: monthlyPlan.monthlyBudgetPaise,
                spentPaise: monthlyPlan.completedMonthSpendPaise,
              });
              const toneColor =
                alertState.level === 'exceeded'
                  ? '#DC2626'
                  : alertState.level === 'warning'
                  ? '#D97706'
                  : '#065F46';
              return (
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: toneColor, marginTop: 4 }}>
                  {alertState.message}
                </Text>
              );
            })()}
          </View>

          {/* Category-wise Budget Allocations */}
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Category-Wise Budget Allocation</Text>
            {monthlyPlan.allocations.map((al) => (
              <View key={al.categoryId} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#F1F5F9' }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#0F172A' }}>
                    {al.label} ({al.percent}%)
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: '#059669' }}>
                    Est {formatPaise(al.estimatedSpendPaise)} / {formatPaise(al.allocatedPaise)}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* Required Groceries List */}
          <View style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={[styles.cardLabel, { marginBottom: 0 }]}>
                Required Groceries ({monthlyPlan.requiredGroceries.length})
              </Text>
              <TouchableOpacity
                onPress={async () => {
                  const raw = monthlyPlan.requiredGroceries
                    .map((r) => `${r.recommendedQty} ${r.product.name}`)
                    .join('\n');
                  if (!raw) return;
                  await saveScannedListDB(customerKey, {
                    title: `${planHorizon === 'monthly' ? 'Monthly' : 'Weekly'} Grocery Plan`,
                    rawText: raw,
                    matchedItems: monthlyPlan.requiredGroceries.map((r) => ({
                      productId: r.product.id,
                      productName: r.product.name,
                      quantity: r.recommendedQty,
                      price: r.product.price,
                    })),
                    unmatchedItems: [],
                  });
                  showToast('Generated list saved to Voice & Scan Lists');
                }}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#059669' }}>Save List</Text>
              </TouchableOpacity>
            </View>
            {monthlyPlan.requiredGroceries.map((item) => (
              <View
                key={item.product.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingVertical: 8,
                  borderTopWidth: 1,
                  borderTopColor: '#F1F5F9',
                  gap: 8,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#0F172A' }}>
                    {item.recommendedQty} × {item.product.name}
                  </Text>
                  <Text style={{ fontSize: 11, color: '#64748B' }}>
                    {formatPaise(item.lineCostPaise)} • {item.reason}
                  </Text>
                </View>
                <TouchableOpacity
                  style={{ backgroundColor: '#059669', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                  onPress={() => {
                    addMultipleToCart(item.product, item.recommendedQty, undefined, { silent: true });
                    showToast(`Added ${item.recommendedQty} × ${item.product.name} to cart`);
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#FFFFFF' }}>+ Add</Text>
                </TouchableOpacity>
              </View>
            ))}
            {monthlyPlan.requiredGroceries.length > 0 && (
              <TouchableOpacity
                style={[styles.addCartBtn, { marginTop: 10, justifyContent: 'center' }]}
                onPress={() => {
                  let count = 0;
                  monthlyPlan.requiredGroceries.forEach((it) => {
                    addMultipleToCart(it.product, it.recommendedQty, undefined, { silent: true });
                    count += it.recommendedQty;
                  });
                  showToast(`Added ${count} planned unit(s) to cart`);
                }}
              >
                <Icon name="cart-outline" size={18} color="#FFFFFF" />
                <Text style={styles.addCartBtnText}>Add All Planned Items to Cart</Text>
              </TouchableOpacity>
            )}
          </View>
          <View style={{ height: 30 }} />
        </ScrollView>
      ) : plannerMode === 'optimize' ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {cart.length === 0 ? (
            <View style={styles.emptyBox}>
              <Icon name="cart-outline" size={34} color="#94A3B8" />
              <Text style={styles.emptyTitle}>Your Cart is Empty</Text>
              <Text style={styles.emptySub}>
                Add items to your Shopping Cart first, then return here to review budget-friendly compatible replacements while preserving your exact quantities.
              </Text>
              <TouchableOpacity
                style={{
                  marginTop: 6,
                  backgroundColor: '#059669',
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  borderRadius: 12,
                }}
                onPress={() => setActiveTab('home')}
              >
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>Browse Groceries</Text>
              </TouchableOpacity>
            </View>
          ) : (() => {
            const acceptedList = basketOptimization.suggestions.filter(
              (s) => s.suggestedProduct && acceptedSwaps[s.cartItemKey]
            );
            const activeSavingsPaise = acceptedList.reduce((sum, s) => sum + s.lineSavingsPaise, 0);
            const previewTotalPaise = Math.max(
              0,
              basketOptimization.originalTotalPaise - activeSavingsPaise
            );

            const handleApplyAcceptedSwaps = () => {
              if (acceptedList.length === 0) {
                showToast('Accept at least one replacement to update your cart');
                return;
              }
              const applyNow = () => {
                acceptedList.forEach((s) => {
                  if (!s.suggestedProduct) return;
                  deleteFromCart(s.originalProduct.id, s.originalVariantId);
                  addMultipleToCart(s.suggestedProduct, s.quantity, undefined, { silent: true });
                });
                showToast(
                  `Applied ${acceptedList.length} cart optimization(s) • Saved ${formatPaise(activeSavingsPaise)}`
                );
                setActiveTab('cart');
              };
              if (Platform.OS === 'web') {
                if (typeof window === 'undefined' || window.confirm(`Apply ${acceptedList.length} accepted product swap(s) to save ${formatPaise(activeSavingsPaise)} while preserving all quantities?`)) {
                  applyNow();
                }
                return;
              }
              Alert.alert(
                'Confirm Cart Optimization',
                `Replace ${acceptedList.length} item(s) in your Cart while keeping exact quantities? Estimated savings: ${formatPaise(activeSavingsPaise)}.`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Apply to Cart', onPress: applyNow },
                ]
              );
            };

            return (
              <View style={{ gap: 10 }}>
                <View style={styles.card}>
                  <Text style={styles.cardLabel}>Current Cart Optimization Preview</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                    <View>
                      <Text style={{ fontSize: 11, fontWeight: '600', color: '#64748B' }}>Original Cart Total</Text>
                      <Text style={styles.summaryBigNum}>{formatPaise(basketOptimization.originalTotalPaise)}</Text>
                    </View>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={{ fontSize: 11, fontWeight: '600', color: '#64748B' }}>Accepted Savings</Text>
                      <Text style={[styles.summaryBigNum, { color: '#059669' }]}>
                        {formatPaise(activeSavingsPaise)}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={{ fontSize: 11, fontWeight: '600', color: '#64748B' }}>Optimized Total</Text>
                      <Text style={styles.summaryBigNum}>{formatPaise(previewTotalPaise)}</Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 11, color: '#475569' }}>
                    Exact quantities are preserved on all swaps. Delivery: {formatPaise(basketOptimization.originalDeliveryFeePaise)} → {formatPaise(basketOptimization.suggestedDeliveryFeePaise)}. Rx/pharmacy items are excluded.
                  </Text>
                </View>

                <View style={styles.card}>
                  <Text style={styles.cardLabel}>
                    Suggested Replacements ({basketOptimization.actionableCount} found)
                  </Text>
                  {basketOptimization.suggestions.map((s) => {
                    const isAccepted = Boolean(acceptedSwaps[s.cartItemKey]);
                    return (
                      <View
                        key={s.cartItemKey}
                        style={{
                          paddingVertical: 10,
                          borderTopWidth: 1,
                          borderTopColor: '#F1F5F9',
                          gap: 4,
                        }}
                      >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A', flex: 1 }}>
                            {s.originalProduct.name} ({s.quantity}×)
                          </Text>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: '#475569' }}>
                            {formatPaise(s.originalLinePaise)}
                          </Text>
                        </View>
                        {s.suggestedProduct ? (
                          <View style={{ backgroundColor: isAccepted ? '#ECFDF5' : '#F8FAFC', borderRadius: 10, padding: 8, gap: 4 }}>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#065F46' }}>
                              Swap → {s.suggestedProduct.name} ({s.suggestedProduct.weightOrSize}) • {formatPaise(s.suggestedLinePaise)}
                            </Text>
                            <Text style={{ fontSize: 11, color: '#047857' }}>
                              {s.reason}{s.unitPriceComparisonText ? ` • ${s.unitPriceComparisonText}` : ''}
                            </Text>
                            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                              <TouchableOpacity
                                style={{
                                  flex: 1,
                                  paddingVertical: 6,
                                  borderRadius: 8,
                                  backgroundColor: isAccepted ? '#059669' : '#FFFFFF',
                                  borderWidth: 1,
                                  borderColor: '#059669',
                                  alignItems: 'center',
                                }}
                                onPress={() => setAcceptedSwaps((prev) => ({ ...prev, [s.cartItemKey]: true }))}
                              >
                                <Text style={{ fontSize: 11, fontWeight: '800', color: isAccepted ? '#FFFFFF' : '#059669' }}>
                                  {isAccepted ? '✓ Accepted' : 'Accept Swap'}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={{
                                  flex: 1,
                                  paddingVertical: 6,
                                  borderRadius: 8,
                                  backgroundColor: !isAccepted ? '#EF4444' : '#FFFFFF',
                                  borderWidth: 1,
                                  borderColor: !isAccepted ? '#EF4444' : '#CBD5E1',
                                  alignItems: 'center',
                                }}
                                onPress={() => setAcceptedSwaps((prev) => ({ ...prev, [s.cartItemKey]: false }))}
                              >
                                <Text style={{ fontSize: 11, fontWeight: '800', color: !isAccepted ? '#FFFFFF' : '#475569' }}>
                                  Keep Original
                                </Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        ) : (
                          <Text style={{ fontSize: 11, color: s.isRxLocked ? '#B45309' : '#64748B' }}>
                            {s.reason}
                          </Text>
                        )}
                      </View>
                    );
                  })}

                  {basketOptimization.actionableCount > 0 && (
                    <TouchableOpacity
                      style={[styles.addCartBtn, { marginTop: 12, justifyContent: 'center' }]}
                      onPress={handleApplyAcceptedSwaps}
                    >
                      <Icon name="checkmark-circle" size={17} color="#FFFFFF" />
                      <Text style={styles.addCartBtnText}>
                        Apply {acceptedList.length} Accepted Swap(s) to Cart
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })()}
          <View style={{ height: 30 }} />
        </ScrollView>
      ) : plannerMode === 'calculator' ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* General Household Estimation Disclaimer */}
          <View style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 12, padding: 10 }}>
            <Text style={{ fontSize: 11, color: '#92400E', lineHeight: 16 }}>
              {calcResult.disclaimer}
            </Text>
          </View>

          {/* Household Configuration */}
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Smart Household Quantity Calculator</Text>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#0F172A' }}>
                Household Size ({calcHouseholdCount} {calcHouseholdCount === 1 ? 'person' : 'people'})
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <TouchableOpacity
                  style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
                  onPress={() => setCalcHouseholdCount((n) => Math.max(1, n - 1))}
                >
                  <Text style={{ fontWeight: '800' }}>-</Text>
                </TouchableOpacity>
                <Text style={{ fontWeight: '800', fontSize: 14, minWidth: 20, textAlign: 'center' }}>
                  {calcHouseholdCount}
                </Text>
                <TouchableOpacity
                  style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center' }}
                  onPress={() => setCalcHouseholdCount((n) => Math.min(12, n + 1))}
                >
                  <Text style={{ fontWeight: '800', color: '#059669' }}>+</Text>
                </TouchableOpacity>
              </View>
            </View>

            <Text style={[styles.cardLabel, { marginTop: 12 }]}>Shopping Duration</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {([
                { id: 'weekly' as const, label: 'Weekly (7d)' },
                { id: 'fortnightly' as const, label: 'Fortnightly (14d)' },
                { id: 'monthly' as const, label: 'Monthly (30d)' },
              ]).map((d) => {
                const active = calcDuration === d.id;
                return (
                  <TouchableOpacity
                    key={d.id}
                    style={[styles.presetChip, { flex: 1, alignItems: 'center' }, active && styles.presetChipActive]}
                    onPress={() => setCalcDuration(d.id)}
                  >
                    <Text style={[styles.presetChipText, active && styles.presetChipTextActive]} numberOfLines={1}>
                      {d.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.cardLabel, { marginTop: 12 }]}>Consumption Level &amp; Storage</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {(['light', 'moderate', 'heavy'] as ConsumptionIntensity[]).map((lv) => {
                const active = calcIntensity === lv;
                return (
                  <TouchableOpacity
                    key={lv}
                    style={[styles.presetChip, { flex: 1, alignItems: 'center' }, active && styles.presetChipActive]}
                    onPress={() => setCalcIntensity(lv)}
                  >
                    <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                      {lv.charAt(0).toUpperCase() + lv.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
              {([
                { id: 'compact' as const, label: 'Compact Storage' },
                { id: 'standard' as const, label: 'Standard Packs' },
                { id: 'bulk_ok' as const, label: 'Bulk Value OK' },
              ]).map((sp) => {
                const active = calcStoragePref === sp.id;
                return (
                  <TouchableOpacity
                    key={sp.id}
                    style={[styles.presetChip, { flex: 1, alignItems: 'center' }, active && styles.presetChipActive]}
                    onPress={() => setCalcStoragePref(sp.id)}
                  >
                    <Text style={[styles.presetChipText, active && styles.presetChipTextActive]} numberOfLines={1}>
                      {sp.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.cardLabel, { marginTop: 12 }]}>Available Shopping Budget (₹)</Text>
            <View style={styles.budgetInputRow}>
              <Text style={styles.currencySymbol}>₹</Text>
              <TextInput
                style={styles.budgetTextInput}
                value={calcBudgetInput}
                onChangeText={(txt) => setCalcBudgetInput(txt.replace(/[^0-9]/g, ''))}
                keyboardType="numeric"
                placeholder="4000"
                maxLength={6}
              />
            </View>

            {/* Authenticated My Kitchen Deduction Toggle */}
            <View style={{ marginTop: 10 }}>
              {currentUser ? (
                <TouchableOpacity
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}
                  onPress={() => setCalcDeductKitchen((v) => !v)}
                >
                  <Icon
                    name={calcDeductKitchen ? 'checkmark-circle' : 'ellipse-outline'}
                    size={18}
                    color={calcDeductKitchen ? '#059669' : '#64748B'}
                  />
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A', flex: 1 }}>
                    Subtract confirmed usable My Kitchen stock ({kitchenItems.length} item(s))
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 9 }}
                  onPress={() => {
                    setInitialLoginMode('customer');
                    setAuthScreen('login');
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#059669' }}>
                    Guest Mode: Log in to deduct existing My Kitchen household stock →
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Selected Categories */}
            <Text style={[styles.cardLabel, { marginTop: 12 }]}>Selected Grocery Categories</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {QUANTITY_CALC_CATEGORIES.map((cat) => {
                const picked = calcSelectedCategories.includes(cat.id);
                return (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.presetChip, picked && styles.presetChipActive]}
                    onPress={() =>
                      setCalcSelectedCategories((prev) =>
                        prev.includes(cat.id)
                          ? prev.length > 1
                            ? prev.filter((id) => id !== cat.id)
                            : prev
                          : [...prev, cat.id]
                      )
                    }
                  >
                    <Text style={[styles.presetChipText, picked && styles.presetChipTextActive]}>
                      {cat.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Editable Per-Person Weekly Assumptions */}
            <TouchableOpacity
              style={{ marginTop: 10 }}
              onPress={() => setCalcShowAssumptions((v) => !v)}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: '#059669' }}>
                {calcShowAssumptions ? 'Hide Editable Assumptions ↑' : 'Edit Consumption Assumptions ↓'}
              </Text>
            </TouchableOpacity>
            {calcShowAssumptions && (
              <View style={{ marginTop: 8, gap: 6, borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 8 }}>
                {QUANTITY_CALC_CATEGORIES.filter((c) => calcSelectedCategories.includes(c.id)).map((c) => {
                  const val = calcCustomRates[c.id] ?? c.basePerPersonPerWeek;
                  return (
                    <View key={c.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 11.5, color: '#334155', flex: 1 }}>
                        {c.label} (per person/week)
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <TouchableOpacity
                          style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
                          onPress={() =>
                            setCalcCustomRates((prev) => ({
                              ...prev,
                              [c.id]: Math.max(0.1, Math.round((val - 0.1) * 10) / 10),
                            }))
                          }
                        >
                          <Text>-</Text>
                        </TouchableOpacity>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', minWidth: 54, textAlign: 'center' }}>
                          {val} {c.unit}
                        </Text>
                        <TouchableOpacity
                          style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center' }}
                          onPress={() =>
                            setCalcCustomRates((prev) => ({
                              ...prev,
                              [c.id]: Math.round((val + 0.1) * 10) / 10,
                            }))
                          }
                        >
                          <Text style={{ color: '#059669' }}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Budget & Cost Summary */}
          <View style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <View>
                <Text style={{ fontSize: 11, color: '#64748B' }}>Estimated Purchase Cost</Text>
                <Text style={styles.summaryBigNum}>{formatPaise(calcResult.estimatedTotalCostPaise)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontSize: 11, color: '#64748B' }}>Remaining Budget</Text>
                <Text
                  style={[
                    styles.summaryBigNum,
                    { color: calcResult.remainingBudgetPaise < 0 ? '#DC2626' : '#059669' },
                  ]}
                >
                  {calcResult.remainingBudgetPaise < 0
                    ? `Over ${formatPaise(Math.abs(calcResult.remainingBudgetPaise))}`
                    : formatPaise(calcResult.remainingBudgetPaise)}
                </Text>
              </View>
            </View>
            {calcResult.wasteAndStorageNotes.slice(0, 2).map((note, idx) => (
              <Text key={idx} style={{ fontSize: 10.5, color: '#B45309', marginTop: 4 }}>
                • {note}
              </Text>
            ))}
          </View>

          {/* Per-Category Calculated Breakdown */}
          {calcResult.requirements.map((req) => {
            const included = !calcExcludedCategories[req.categoryId];
            return (
              <View key={req.categoryId} style={styles.card}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}
                    onPress={() =>
                      setCalcExcludedCategories((prev) => ({
                        ...prev,
                        [req.categoryId]: !prev[req.categoryId],
                      }))
                    }
                  >
                    <Icon
                      name={included ? 'checkmark-circle' : 'ellipse-outline'}
                      size={18}
                      color={included ? '#059669' : '#94A3B8'}
                    />
                    <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                      {req.label}
                    </Text>
                  </TouchableOpacity>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#059669' }}>
                    {formatPaise(req.estimatedCostPaise)}
                  </Text>
                </View>

                <Text style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>
                  Estimated Need: {req.estimatedRequiredQty} {req.unit} • In Kitchen: {req.existingHouseholdQty} {req.unit} • Additional: {req.additionalRequiredQty} {req.unit}
                </Text>

                {/* Manual Quantity Override Stepper */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                  <Text style={{ fontSize: 11, color: '#64748B' }}>Adjust Additional Qty:</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <TouchableOpacity
                      style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
                      onPress={() =>
                        setCalcManualOverrides((prev) => ({
                          ...prev,
                          [req.categoryId]: Math.max(0, Math.round((req.additionalRequiredQty - 0.5) * 10) / 10),
                        }))
                      }
                    >
                      <Text>-</Text>
                    </TouchableOpacity>
                    <Text style={{ fontSize: 12, fontWeight: '800' }}>
                      {req.additionalRequiredQty} {req.unit}
                    </Text>
                    <TouchableOpacity
                      style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center' }}
                      onPress={() =>
                        setCalcManualOverrides((prev) => ({
                          ...prev,
                          [req.categoryId]: Math.round((req.additionalRequiredQty + 0.5) * 10) / 10,
                        }))
                      }
                    >
                      <Text style={{ color: '#059669' }}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {req.selectedOption ? (
                  <View style={{ marginTop: 6, gap: 4 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#065F46' }}>
                      Suggested: {req.selectedOption.product.name} ({req.selectedOption.variantSizeLabel}) × {req.packsToBuy} ({req.selectedOption.unitRateLabel})
                    </Text>
                    <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                      Shelf Life: {req.selectedOption.shelfLifeLabel} • {req.shelfLifeGuidance}
                    </Text>
                    {req.wasteWarning && (
                      <Text style={{ fontSize: 10.5, color: '#B45309', fontWeight: '600' }}>
                        {req.wasteWarning}
                      </Text>
                    )}
                    {req.alternativeOptions.length > 1 && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 4 }}>
                        {req.alternativeOptions.map((opt) => {
                          const selected = opt.optionId === req.selectedOption?.optionId;
                          return (
                            <TouchableOpacity
                              key={opt.optionId}
                              style={[styles.presetChip, selected && styles.presetChipActive]}
                              onPress={() =>
                                setCalcPreferredOptions((prev) => ({
                                  ...prev,
                                  [req.categoryId]: opt.optionId,
                                }))
                              }
                            >
                              <Text style={[styles.presetChipText, selected && styles.presetChipTextActive]}>
                                {opt.variantSizeLabel} × {opt.packsNeeded} ({formatPaise(opt.totalCostForNeedPaise)})
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    )}
                  </View>
                ) : req.additionalRequiredQty <= 0 ? (
                  <Text style={{ fontSize: 11, color: '#059669', marginTop: 4 }}>
                    Fully covered by existing household stock / manual setting.
                  </Text>
                ) : (
                  <Text style={{ fontSize: 11, color: '#64748B', marginTop: 4 }}>
                    No in-stock catalog variant matched automatically — saved as custom checklist item.
                  </Text>
                )}
              </View>
            );
          })}

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              style={[styles.presetChip, { flex: 1, alignItems: 'center', paddingVertical: 12, backgroundColor: '#FFFFFF', borderColor: '#059669' }]}
              onPress={handleSaveCalcToShoppingList}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: '#065F46' }}>
                Save to Shopping Lists
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.addCartBtn, { flex: 1, justifyContent: 'center' }]}
              onPress={handleAddCalcToCart}
            >
              <Icon name="cart-outline" size={16} color="#FFFFFF" />
              <Text style={styles.addCartBtnText}>Add Selected to Cart</Text>
            </TouchableOpacity>
          </View>
          <View style={{ height: 30 }} />
        </ScrollView>
      ) : (
      <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Budget Input & Quick Presets */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>Your Shopping Budget</Text>
          <View style={styles.budgetInputRow}>
            <Text style={styles.currencySymbol}>₹</Text>
            <TextInput
              style={styles.budgetTextInput}
              value={budgetInput}
              onChangeText={(txt) => setBudgetInput(txt.replace(/[^0-9]/g, ''))}
              keyboardType="numeric"
              placeholder="Enter budget (e.g. 500)"
              placeholderTextColor="#94A3B8"
              maxLength={6}
            />
            {budgetInput.length > 0 && (
              <TouchableOpacity onPress={() => setBudgetInput('')}>
                <Icon name="close-circle" size={18} color="#94A3B8" />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.presetsRow}
          >
            {QUICK_BUDGET_PRESETS.map((amt) => {
              const active = numericBudget === amt;
              return (
                <TouchableOpacity
                  key={amt}
                  style={[styles.presetChip, active && styles.presetChipActive]}
                  onPress={() => setBudgetInput(String(amt))}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                    ₹{amt.toLocaleString('en-IN')}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* 2. Live Budget Utilization Summary Card */}
        <View style={[styles.summaryCard, { borderColor: statusHex }]}>
          <View style={styles.summaryTopRow}>
            <View>
              <Text style={styles.summaryCaption}>Selected Budget</Text>
              <Text style={styles.summaryBigNum}>{formatPaise(summary.budgetPaise)}</Text>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Text style={styles.summaryCaption}>Basket Value</Text>
              <Text style={styles.summaryBigNum}>{formatPaise(summary.basketSubtotalPaise)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.summaryCaption}>
                {summary.remainingBudgetPaise < 0 ? 'Over Budget' : 'Remaining'}
              </Text>
              <Text style={[styles.summaryBigNum, { color: statusHex }]}>
                {formatPaise(Math.abs(summary.remainingBudgetPaise))}
              </Text>
            </View>
          </View>

          {/* Progress Bar */}
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${barWidthPct}%` as any, backgroundColor: statusHex },
              ]}
            />
          </View>

          <View style={styles.summaryMetaRow}>
            <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
              <Text style={[styles.statusPillText, { color: statusHex }]}>
                {summary.utilizationPercent}% used •{' '}
                {summary.statusColor === 'red'
                  ? 'Exceeds budget'
                  : summary.statusColor === 'orange'
                  ? 'Approaching limit'
                  : 'Within budget'}
              </Text>
            </View>
            {summary.estimatedSavingsPaise > 0 && (
              <Text style={styles.savingsText}>
                Save {formatPaise(summary.estimatedSavingsPaise)}
              </Text>
            )}
          </View>

          <View style={styles.feesRow}>
            <Text style={styles.feesText}>
              Est. Delivery: {summary.estimatedDeliveryPaise === 0 ? 'FREE' : formatPaise(summary.estimatedDeliveryPaise)}
              {'  •  '}
              Handling: {summary.estimatedHandlingPaise === 0 ? 'FREE' : formatPaise(summary.estimatedHandlingPaise)}
            </Text>
          </View>
        </View>

        {/* 3. Optional Preferences Drawer (Household, Categories, Required Items, Brands) */}
        {showFilters && (
          <View style={styles.card}>
            <Text style={styles.sectionMiniTitle}>Household Size</Text>
            <View style={styles.chipWrap}>
              {HOUSEHOLD_OPTIONS.map((opt) => {
                const active = householdSize === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() => setHouseholdSize(opt.id)}
                  >
                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.sectionMiniTitle, { marginTop: 12 }]}>Preferred Categories</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetsRow}>
              {eligibleCategories.map((cat) => {
                const active = selectedCategories.includes(cat.id);
                return (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() => toggleCategory(cat.id)}
                  >
                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <Text style={[styles.sectionMiniTitle, { marginTop: 12 }]}>Must-Have Products</Text>
            <View style={styles.miniSearchBox}>
              <Icon name="search" size={15} color="#64748B" />
              <TextInput
                style={styles.miniSearchInput}
                value={requiredSearch}
                onChangeText={setRequiredSearch}
                placeholder="Search to pin required items (e.g. Milk, Rice)..."
                placeholderTextColor="#94A3B8"
              />
            </View>
            {requiredSearchMatches.length > 0 && (
              <View style={styles.searchResultsBox}>
                {requiredSearchMatches.map((p) => {
                  const pinned = requiredIds.includes(p.id);
                  return (
                    <TouchableOpacity
                      key={p.id}
                      style={styles.searchResultRow}
                      onPress={() => toggleRequiredProduct(p.id)}
                    >
                      <Text style={styles.searchResultName} numberOfLines={1}>
                        {p.name} ({p.weightOrSize}) — ₹{p.price}
                      </Text>
                      <Text style={[styles.pinAction, pinned && { color: '#DC2626' }]}>
                        {pinned ? 'Remove' : '+ Pin'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {availableBrands.length > 0 && (
              <>
                <Text style={[styles.sectionMiniTitle, { marginTop: 12 }]}>Preferred Brands</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetsRow}>
                  {availableBrands.map((brand) => {
                    const active = preferredBrands.includes(brand);
                    return (
                      <TouchableOpacity
                        key={brand}
                        style={[styles.filterChip, active && styles.filterChipActive]}
                        onPress={() => toggleBrand(brand)}
                      >
                        <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                          {brand}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </>
            )}
          </View>
        )}

        {/* 4. Unfulfilled Requirements Warning */}
        {unfulfilled.length > 0 && (
          <View style={styles.unfulfilledBox}>
            <View style={styles.unfulfilledHeader}>
              <Icon name="alert-circle" size={16} color="#B45309" />
              <Text style={styles.unfulfilledTitle}>
                {unfulfilled.length} Required Item(s) Could Not Be Included
              </Text>
            </View>
            {unfulfilled.map((u) => (
              <Text key={u.productId} style={styles.unfulfilledItem}>
                • {u.productName} ({u.reason === 'out_of_stock' ? 'Currently out of stock' : `₹${u.priceRupees} exceeds remaining budget`})
              </Text>
            ))}
          </View>
        )}

        {/* 5. Recommended Basket List */}
        <View style={styles.listHeaderRow}>
          <Text style={styles.listTitle}>
            Recommended Basket ({basketItems.length} items)
          </Text>
          {selectedCategories.length > 0 && (
            <TouchableOpacity onPress={() => setSelectedCategories([])}>
              <Text style={styles.clearLink}>Reset Filters</Text>
            </TouchableOpacity>
          )}
        </View>

        {numericBudget <= 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Enter a valid budget above ₹0</Text>
            <Text style={styles.emptySub}>Choose a quick preset or type any custom amount.</Text>
          </View>
        ) : basketItems.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No matching items fit ₹{numericBudget}</Text>
            <Text style={styles.emptySub}>
              Try increasing your budget slightly or clearing category filters.
            </Text>
          </View>
        ) : (
          basketItems.map((item) => {
            const p = item.product;
            const hasDiscount = p.originalPrice && p.originalPrice > p.price;
            return (
              <View key={p.id} style={styles.itemCard}>
                <TouchableOpacity
                  style={styles.itemMainRow}
                  onPress={() => setSelectedProduct(p)}
                  activeOpacity={0.8}
                >
                  <Image
                    source={
                      imgErrors[p.id]
                        ? { uri: DEFAULT_FALLBACK_IMAGE }
                        : resolveProductImageSource(p.image)
                    }
                    style={styles.itemImg}
                    onError={() => setImgErrors((prev) => ({ ...prev, [p.id]: true }))}
                  />
                  <View style={styles.itemInfo}>
                    <View style={styles.itemTitleRow}>
                      <Text style={styles.itemName} numberOfLines={2}>
                        {p.name}
                      </Text>
                      {item.isRequired && (
                        <View style={styles.reqBadge}>
                          <Text style={styles.reqBadgeText}>Required</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.itemMeta}>
                      {p.weightOrSize}
                      {item.unitPrice ? ` • ${item.unitPrice.unitLabel}` : ''}
                    </Text>
                    <View style={styles.itemPriceRow}>
                      <Text style={styles.itemPrice}>{formatPaise(item.lineTotalPaise)}</Text>
                      {hasDiscount && (
                        <Text style={styles.itemMrp}>₹{p.originalPrice! * item.quantity}</Text>
                      )}
                    </View>
                  </View>

                  <View style={styles.qtyCol}>
                    <View style={styles.qtyStepper}>
                      <TouchableOpacity
                        style={styles.qtyBtn}
                        onPress={() => handleUpdateQty(p.id, -1)}
                      >
                        <Icon name="remove" size={14} color="#059669" />
                      </TouchableOpacity>
                      <Text style={styles.qtyVal}>{item.quantity}</Text>
                      <TouchableOpacity
                        style={styles.qtyBtn}
                        onPress={() => handleUpdateQty(p.id, 1)}
                      >
                        <Icon name="add" size={14} color="#059669" />
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleUpdateQty(p.id, -item.quantity)}
                      style={{ marginTop: 4 }}
                    >
                      <Text style={styles.removeText}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>

                {/* Lower-priced alternative suggestion */}
                {item.cheaperAlternative && (
                  <TouchableOpacity
                    style={styles.altBanner}
                    onPress={() => handleSwapAlternative(p.id, item.cheaperAlternative!)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.altText} numberOfLines={1}>
                      Save ₹{p.price - item.cheaperAlternative.price}: Swap to{' '}
                      <Text style={{ fontWeight: '800' }}>{item.cheaperAlternative.name}</Text> (₹
                      {item.cheaperAlternative.price})
                    </Text>
                    <Text style={styles.swapCta}>Swap</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}

        <View style={{ height: 90 }} />
      </ScrollView>

      {/* Sticky Bottom CTA */}
      <View style={styles.footerBar}>
        <View>
          <Text style={styles.footerLabel}>{basketItems.length} items selected</Text>
          <Text style={styles.footerTotal}>{formatPaise(summary.basketSubtotalPaise)}</Text>
        </View>
        <TouchableOpacity
          style={[
            styles.addCartBtn,
            basketItems.length === 0 && { backgroundColor: '#94A3B8' },
          ]}
          onPress={handleAddBasketToCart}
          disabled={basketItems.length === 0}
          activeOpacity={0.85}
        >
          <Icon name="cart-outline" size={18} color="#FFFFFF" />
          <Text style={styles.addCartBtnText}>Add Selected Products to Cart</Text>
        </TouchableOpacity>
      </View>
      </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'ios' ? 10 : 12,
    paddingBottom: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  headerSub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  filterToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  filterToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  cardLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 8,
  },
  budgetInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#059669',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    gap: 6,
  },
  currencySymbol: {
    fontSize: 18,
    fontWeight: '800',
    color: '#059669',
  },
  budgetTextInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    padding: 0,
  },
  presetsRow: {
    paddingTop: 10,
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  presetChipActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  presetChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
  },
  presetChipTextActive: {
    color: '#FFFFFF',
  },
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
  },
  summaryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  summaryCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  summaryBigNum: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
    marginTop: 2,
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  summaryMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 9,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  savingsText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#059669',
  },
  feesRow: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  feesText: {
    fontSize: 11.5,
    color: '#64748B',
    fontWeight: '500',
  },
  sectionMiniTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterChipActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#059669',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  filterChipTextActive: {
    color: '#059669',
    fontWeight: '700',
  },
  miniSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    height: 38,
    gap: 6,
  },
  miniSearchInput: {
    flex: 1,
    fontSize: 12.5,
    color: '#0F172A',
    padding: 0,
  },
  searchResultsBox: {
    marginTop: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  searchResultRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  searchResultName: {
    flex: 1,
    fontSize: 12,
    color: '#0F172A',
    marginRight: 8,
  },
  pinAction: {
    fontSize: 12,
    fontWeight: '800',
    color: '#059669',
  },
  unfulfilledBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
  },
  unfulfilledHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  unfulfilledTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#92400E',
  },
  unfulfilledItem: {
    fontSize: 11.5,
    color: '#92400E',
    marginTop: 2,
  },
  listHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  listTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  clearLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  emptySub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
  },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
  },
  itemMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    gap: 10,
  },
  itemImg: {
    width: 60,
    height: 60,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
  },
  itemInfo: {
    flex: 1,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  reqBadge: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  reqBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#059669',
  },
  itemMeta: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  itemPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  itemPrice: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  itemMrp: {
    fontSize: 11,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  qtyCol: {
    alignItems: 'center',
  },
  qtyStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#059669',
    borderRadius: 8,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 6,
  },
  qtyBtn: {
    padding: 3,
  },
  qtyVal: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#059669',
    minWidth: 16,
    textAlign: 'center',
  },
  removeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#DC2626',
  },
  altBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: '#DCFCE7',
    gap: 8,
  },
  altText: {
    flex: 1,
    fontSize: 11,
    color: '#065F46',
  },
  swapCta: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  footerBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  footerLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  footerTotal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  addCartBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#059669',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    gap: 6,
  },
  addCartBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
