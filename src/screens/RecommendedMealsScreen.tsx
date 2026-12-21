import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Alert,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { KitchenInventoryItem } from '../services/kitchenService';
import { HealthyCollectionId } from '../services/healthyService';
import {
  ConsumptionDraftItem,
  CookWithWhatYouHaveResult,
  FOOD_SAFETY_REMINDER,
  MEAL_DAYS,
  MEAL_SLOTS,
  MealDay,
  MealSlot,
  RECIPES_CATALOG,
  RecommendedMealResult,
  WeeklyMealPlanEntry,
  buildConsumptionConfirmationDraft,
  computeWeeklyMealPlanGroceryNeeds,
  getCookWithWhatYouHaveSuggestions,
  getIntelligentMealRecommendations,
  getUsableKitchenIngredients,
} from '../services/recommendationEngine';
import {
  getDietaryPreferencesDB,
  getKitchenInventoryDB,
  getRecommendationPrefsDB,
  getWeeklyMealPlanDB,
  recordKitchenConsumptionDB,
  saveRecommendationPrefsDB,
  saveScannedListDB,
  saveWeeklyMealPlanDB,
  upsertKitchenItemDB,
} from '../services/database';

const MEAL_FILTERS = [
  'All',
  'Available Ingredients',
  'Budget-Friendly',
  'High Protein',
  'Vegetarian',
  'Quick Breakfast',
  'Lunch & Dinner',
  'South Indian',
  'North Indian',
  'Fewest Extra Items',
];

const SERVING_OPTIONS = [1, 2, 4, 6];

export const RecommendedMealsScreen: React.FC = () => {
  const {
    currentUser,
    products,
    addToCart,
    setActiveTab,
    setAuthScreen,
    setInitialLoginMode,
    showToast,
  } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [kitchenItems, setKitchenItems] = useState<KitchenInventoryItem[]>([]);
  const [dietaryCols, setDietaryCols] = useState<HealthyCollectionId[]>([]);
  const [avoidAllergens, setAvoidAllergens] = useState<string[]>([]);
  const [savedRecipeIds, setSavedRecipeIds] = useState<string[]>([]);
  const [servings, setServings] = useState(2);
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [excludedAtHome, setExcludedAtHome] = useState<Record<string, boolean>>({});
  const [plannerTab, setPlannerTab] = useState<'recipes' | 'cook' | 'weekly'>('recipes');
  const [selectedDay, setSelectedDay] = useState<MealDay>('Mon');
  const [weeklyEntries, setWeeklyEntries] = useState<WeeklyMealPlanEntry[]>([]);
  const [selectedKitchenIds, setSelectedKitchenIds] = useState<string[]>([]);
  const [excludedSpoiledIds, setExcludedSpoiledIds] = useState<string[]>([]);
  const [consumptionModalMeal, setConsumptionModalMeal] = useState<CookWithWhatYouHaveResult | null>(null);
  const [consumptionDraft, setConsumptionDraft] = useState<ConsumptionDraftItem[]>([]);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      currentUser ? getKitchenInventoryDB(customerKey) : Promise.resolve([]),
      getDietaryPreferencesDB(customerKey),
      getRecommendationPrefsDB(customerKey),
      getWeeklyMealPlanDB(customerKey),
    ])
      .then(([inv, diet, recPrefs, wkPlan]) => {
        if (!mounted) return;
        setKitchenItems(inv);
        setDietaryCols(diet?.preferredCollections || []);
        setAvoidAllergens(diet?.avoidAllergens || []);
        setSavedRecipeIds(recPrefs.savedRecipeIds || []);
        setWeeklyEntries(wkPlan || []);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [currentUser, customerKey]);

  const usableKitchenIngredients = useMemo(
    () => (currentUser ? getUsableKitchenIngredients(kitchenItems, excludedSpoiledIds) : []),
    [currentUser, kitchenItems, excludedSpoiledIds]
  );

  const cookSuggestions = useMemo(
    () =>
      currentUser
        ? getCookWithWhatYouHaveSuggestions({
            kitchenItems,
            liveProducts: products,
            selectedKitchenItemIds: selectedKitchenIds,
            excludedSpoiledIds,
            servings,
            dietaryCollections: dietaryCols,
            avoidAllergens,
          })
        : [],
    [currentUser, kitchenItems, products, selectedKitchenIds, excludedSpoiledIds, servings, dietaryCols, avoidAllergens]
  );

  const toggleSelectKitchenIngredient = (itemId: string) => {
    setSelectedKitchenIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const toggleExcludeSpoiled = (itemId: string) => {
    setExcludedSpoiledIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
    setSelectedKitchenIds((prev) => prev.filter((id) => id !== itemId));
  };

  const handleOpenConsumptionConfirm = (meal: CookWithWhatYouHaveResult) => {
    const draft = buildConsumptionConfirmationDraft(meal, kitchenItems);
    if (draft.length === 0) {
      showToast('No matched My Kitchen stock quantities to deduct');
      return;
    }
    setConsumptionDraft(draft);
    setConsumptionModalMeal(meal);
  };

  const handleConfirmConsumptionDeduction = async () => {
    if (!currentUser || consumptionDraft.length === 0) {
      setConsumptionModalMeal(null);
      return;
    }
    let updatedList = [...kitchenItems];
    for (const d of consumptionDraft) {
      if (d.suggestedDeduct <= 0) continue;
      const target = updatedList.find((k) => k.id === d.inventoryItemId);
      if (!target) continue;
      const nextAvail = Math.max(0, Math.round((target.availableQuantity - d.suggestedDeduct) * 100) / 100);
      updatedList = await upsertKitchenItemDB(customerKey, {
        ...target,
        availableQuantity: nextAvail,
      });
      await recordKitchenConsumptionDB({
        customerId: customerKey,
        inventoryItemId: target.id,
        productName: target.productName,
        deltaQuantity: -d.suggestedDeduct,
        reason: 'consumed',
      });
    }
    setKitchenItems(updatedList);
    setConsumptionModalMeal(null);
    showToast('Confirmed ingredient usage updated in My Kitchen');
  };

  const weeklySummary = useMemo(
    () =>
      computeWeeklyMealPlanGroceryNeeds({
        entries: weeklyEntries,
        kitchenItems,
        liveProducts: products,
      }),
    [weeklyEntries, kitchenItems, products]
  );

  const handleAssignWeeklySlot = async (slot: MealSlot, recipeId: string) => {
    const filtered = weeklyEntries.filter(
      (e) => !(e.day === selectedDay && e.slot === slot)
    );
    const next = recipeId
      ? [...filtered, { day: selectedDay, slot, recipeId, servings }]
      : filtered;
    setWeeklyEntries(next);
    await saveWeeklyMealPlanDB(customerKey, next);
  };

  const meals = useMemo(
    () =>
      getIntelligentMealRecommendations({
        kitchenItems,
        liveProducts: products,
        servings,
        categoryFilter,
        dietaryCollections: dietaryCols,
      }),
    [kitchenItems, products, servings, categoryFilter, dietaryCols]
  );

  const toggleSaveRecipe = async (recipeId: string) => {
    const next = savedRecipeIds.includes(recipeId)
      ? savedRecipeIds.filter((id) => id !== recipeId)
      : [...savedRecipeIds, recipeId];
    setSavedRecipeIds(next);
    await saveRecommendationPrefsDB(customerKey, { savedRecipeIds: next });
    showToast(savedRecipeIds.includes(recipeId) ? 'Removed saved recipe' : 'Recipe saved');
  };

  const toggleHaveAtHome = (recipeId: string, ingName: string) => {
    const key = `${recipeId}:${ingName}`;
    setExcludedAtHome((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleAddMissingToCart = (meal: RecommendedMealResult) => {
    const toBuy = meal.ingredients.filter((ing) => {
      const key = `${meal.recipe.id}:${ing.name}`;
      const markedAtHome =
        excludedAtHome[key] !== undefined ? excludedAtHome[key] : ing.availableInKitchen;
      return !markedAtHome && Boolean(ing.matchedProduct);
    });

    if (toBuy.length === 0) {
      Alert.alert(
        'Nothing to Buy',
        'All matched ingredients are already marked as available at home.'
      );
      return;
    }

    const totalRupees = toBuy.reduce((sum, i) => sum + (i.matchedProduct?.price || 0), 0);
    Alert.alert(
      `Add Missing Ingredients (${toBuy.length})`,
      `${toBuy.map((i) => `• ${i.matchedProduct!.name} (₹${i.matchedProduct!.price})`).join('\n')}\n\nEstimated Total: ₹${totalRupees}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add to Cart',
          onPress: () => {
            toBuy.forEach((i) => i.matchedProduct && addToCart(i.matchedProduct));
            showToast(`Added ${toBuy.length} recipe ingredient(s) to Cart`);
            setActiveTab('cart');
          },
        },
      ]
    );
  };

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity style={styles.backBtn} onPress={() => setActiveTab('profile')}>
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Recipes &amp; Meal Planner</Text>
          <Text style={styles.headerSub}>Weekly plan, recipes &amp; My Kitchen stock match</Text>
        </View>
      </View>

      {/* Top Mode Switcher: Browse Recipes vs Cook with What You Have vs Weekly Meal Plan */}
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
        {[
          { id: 'recipes' as const, label: 'Recipes' },
          { id: 'cook' as const, label: 'Cook What You Have' },
          { id: 'weekly' as const, label: `Weekly (${weeklyEntries.length})` },
        ].map((t) => {
          const active = plannerTab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={{ flex: 1, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 10, backgroundColor: active ? '#059669' : '#ECFDF5', borderWidth: 1, borderColor: active ? '#059669' : '#A7F3D0', alignItems: 'center' }}
              onPress={() => setPlannerTab(t.id)}
            >
              <Text style={{ fontSize: 11, fontWeight: '800', color: active ? '#FFFFFF' : '#065F46' }} numberOfLines={1}>
                {t.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {plannerTab === 'cook' ? (
          !currentUser ? (
            <View style={styles.emptyBox}>
              <Icon name="lock-closed-outline" size={34} color="#059669" />
              <Text style={styles.emptyTitle}>Login to Cook with What You Have</Text>
              <Text style={styles.emptySub}>
                Using confirmed My Kitchen inventory and leftover ingredients requires an authenticated customer account.
              </Text>
              <TouchableOpacity
                style={{ backgroundColor: '#059669', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 22, marginTop: 8 }}
                onPress={() => {
                  setInitialLoginMode('customer');
                  setAuthScreen('login');
                }}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13 }}>Login</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 18, marginTop: 4 }}
                onPress={() => setAuthScreen('register')}
              >
                <Text style={{ color: '#065F46', fontWeight: '700', fontSize: 12.5 }}>Create Account</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {/* Food Safety Disclaimer */}
              <View style={[styles.noticeBanner, { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' }]}>
                <Icon name="alert-circle" size={16} color="#B45309" />
                <Text style={[styles.noticeText, { color: '#92400E' }]}>
                  {FOOD_SAFETY_REMINDER}
                </Text>
              </View>

              {/* Servings Selector */}
              <View style={styles.servingsRow}>
                <Text style={styles.servingsLabel}>Adjust Servings:</Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {SERVING_OPTIONS.map((s) => (
                    <TouchableOpacity
                      key={s}
                      style={[styles.servingsPill, servings === s && styles.servingsPillActive]}
                      onPress={() => setServings(s)}
                    >
                      <Text style={[styles.servingsPillText, servings === s && { color: '#FFFFFF' }]}>
                        {s}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Select Usable Household Ingredients */}
              <View style={{ backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                    Usable Kitchen Ingredients ({usableKitchenIngredients.length})
                  </Text>
                  <TouchableOpacity onPress={() => setActiveTab('kitchen')}>
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#059669' }}>Open My Kitchen →</Text>
                  </TouchableOpacity>
                </View>
                <Text style={{ fontSize: 11, color: '#64748B' }}>
                  Expired items are automatically excluded. Tap ingredients you want to use now, or mark any spoiled/questionable item to exclude it.
                </Text>

                {usableKitchenIngredients.length === 0 ? (
                  <View style={{ paddingVertical: 12, alignItems: 'center' }}>
                    <Text style={{ fontSize: 12, color: '#64748B', textAlign: 'center' }}>
                      No confirmed usable ingredients found in My Kitchen yet. Add items in My Kitchen to unlock leftover suggestions.
                    </Text>
                  </View>
                ) : (
                  <View style={{ gap: 6 }}>
                    {usableKitchenIngredients.map((entry) => {
                      const picked = selectedKitchenIds.includes(entry.item.id);
                      return (
                        <View
                          key={entry.item.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: 9,
                            borderRadius: 10,
                            backgroundColor: picked ? '#ECFDF5' : '#F8FAFC',
                            borderWidth: 1,
                            borderColor: picked ? '#059669' : entry.prioritizeUseSoon ? '#FDE68A' : '#E2E8F0',
                            gap: 8,
                          }}
                        >
                          <TouchableOpacity
                            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                            onPress={() => toggleSelectKitchenIngredient(entry.item.id)}
                          >
                            <Icon
                              name={picked ? 'checkmark-circle' : 'ellipse-outline'}
                              size={18}
                              color={picked ? '#059669' : '#64748B'}
                            />
                            <View style={{ flex: 1 }}>
                              <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>
                                {entry.item.productName} ({entry.item.availableQuantity} {entry.item.unit})
                              </Text>
                              <Text style={{ fontSize: 10.5, color: entry.prioritizeUseSoon ? '#B45309' : '#64748B' }}>
                                {entry.safetyNote}
                              </Text>
                            </View>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => toggleExcludeSpoiled(entry.item.id)}
                            style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: '#FEF2F2' }}
                          >
                            <Text style={{ fontSize: 10, fontWeight: '700', color: '#DC2626' }}>Exclude</Text>
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                    {excludedSpoiledIds.length > 0 && (
                      <TouchableOpacity onPress={() => setExcludedSpoiledIds([])}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#059669' }}>
                          Restore {excludedSpoiledIds.length} excluded item(s)
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>

              {/* Compatible Leftover Recipes */}
              {cookSuggestions.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Icon name="fast-food-outline" size={30} color="#94A3B8" />
                  <Text style={styles.emptyTitle}>No compatible recipes matched</Text>
                  <Text style={styles.emptySub}>
                    Try selecting different ingredients or adjusting dietary/allergen filters.
                  </Text>
                </View>
              ) : (
                cookSuggestions.map((meal) => {
                  const r = meal.recipe;
                  const isExp = expandedId === `cook_${r.id}`;
                  return (
                    <View key={`cook_${r.id}`} style={styles.mealCard}>
                      <TouchableOpacity
                        style={styles.mealTopRow}
                        onPress={() => setExpandedId(isExp ? null : `cook_${r.id}`)}
                        activeOpacity={0.85}
                      >
                        <Image source={{ uri: r.image }} style={styles.mealImg} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.mealName} numberOfLines={1}>{r.name}</Text>
                          <Text style={styles.mealMeta}>
                            {meal.servings} serving(s) • {r.prepMins + r.cookMins} mins • {r.dietary}
                          </Text>
                          <View style={styles.badgeRow}>
                            <View style={styles.availPill}>
                              <Text style={styles.availPillText}>
                                {meal.compatibilityPercent}% Match ({meal.availableCount}/{meal.ingredients.length})
                              </Text>
                            </View>
                            {meal.usesExpiringIngredients && (
                              <View style={styles.expPill}>
                                <Text style={styles.expPillText}>Prioritized: Use Soon</Text>
                              </View>
                            )}
                            <Text style={styles.costText}>
                              Extra: ₹{meal.estimatedAdditionalCostRupees}
                            </Text>
                          </View>
                        </View>
                      </TouchableOpacity>

                      {isExp && (
                        <View style={styles.expandedBody}>
                          <Text style={styles.descText}>{r.description}</Text>
                          {meal.allergenNotice && (
                            <Text style={[styles.allergenText, meal.hasUnverifiedAllergenInfo && { color: '#DC2626' }]}>
                              {meal.allergenNotice}
                            </Text>
                          )}

                          <Text style={styles.subHeading}>
                            Ingredients Required ({meal.servings} serving(s)) vs My Kitchen Stock:
                          </Text>
                          {meal.ingredients.map((ing) => (
                            <View key={ing.name} style={[styles.ingRow, { alignItems: 'flex-start' }]}>
                              <Icon
                                name={
                                  ing.coverageStatus === 'sufficient'
                                    ? 'checkmark-circle'
                                    : ing.coverageStatus === 'partial' || ing.coverageStatus === 'check_unit'
                                      ? 'alert-circle'
                                      : 'ellipse-outline'
                                }
                                size={17}
                                color={
                                  ing.coverageStatus === 'sufficient'
                                    ? '#059669'
                                    : ing.coverageStatus === 'missing'
                                      ? '#DC2626'
                                      : '#D97706'
                                }
                              />
                              <View style={{ flex: 1 }}>
                                <Text style={styles.ingName}>
                                  {ing.name} — Need {ing.requiredQuantity} {ing.requiredUnit}
                                </Text>
                                <Text style={{ fontSize: 10.5, color: '#475569' }}>
                                  {ing.kitchenItemName
                                    ? `In Kitchen: ${ing.availableQuantityLabel} (${ing.kitchenItemName})${ing.missingQuantityLabel ? ` • ${ing.missingQuantityLabel}` : ''}`
                                    : `Missing from My Kitchen${ing.matchedProduct ? ` → ${ing.matchedProduct.name}` : ''}`}
                                </Text>
                                {(ing.allergenWarning || ing.hasUnverifiedAllergenInfo) && (
                                  <Text style={{ fontSize: 10, color: '#B45309', fontWeight: '700' }}>
                                    {ing.allergenWarning || 'Allergen info unverified — check label'}
                                  </Text>
                                )}
                              </View>
                              <Text style={styles.ingPrice}>
                                {ing.coverageStatus === 'sufficient'
                                  ? 'Covered'
                                  : ing.matchedProduct
                                    ? `₹${ing.matchedProduct.price}`
                                    : 'Manual'}
                              </Text>
                            </View>
                          ))}

                          <Text style={[styles.subHeading, { marginTop: 8 }]}>Preparation Steps:</Text>
                          {r.steps.map((st, idx) => (
                            <Text key={idx} style={styles.stepText}>
                              {idx + 1}. {st}
                            </Text>
                          ))}

                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                            <TouchableOpacity
                              style={[styles.addMissingBtn, { flex: 1, marginTop: 0 }]}
                              onPress={() => {
                                const missingProducts = meal.ingredients
                                  .filter((i) => (i.coverageStatus === 'missing' || i.coverageStatus === 'partial') && Boolean(i.matchedProduct))
                                  .map((i) => i.matchedProduct!);
                                if (missingProducts.length === 0) {
                                  Alert.alert('Nothing to Buy', 'No missing catalog products needed for this recipe.');
                                  return;
                                }
                                const total = missingProducts.reduce((s, p) => s + p.price, 0);
                                Alert.alert(
                                  `Add ${missingProducts.length} Missing Ingredient(s)`,
                                  `${missingProducts.map((p) => `• ${p.name} (₹${p.price})`).join('\n')}\n\nEstimated Total: ₹${total}`,
                                  [
                                    { text: 'Cancel', style: 'cancel' },
                                    {
                                      text: 'Confirm & Add to Cart',
                                      onPress: () => {
                                        missingProducts.forEach((p) => addToCart(p));
                                        showToast(`Added ${missingProducts.length} missing ingredient(s) to Cart`);
                                        setActiveTab('cart');
                                      },
                                    },
                                  ]
                                );
                              }}
                            >
                              <Text style={styles.addMissingText}>Add Missing (₹{meal.estimatedAdditionalCostRupees})</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.addMissingBtn, { flex: 1, marginTop: 0, backgroundColor: '#0F172A' }]}
                              onPress={() => handleOpenConsumptionConfirm(meal)}
                            >
                              <Text style={styles.addMissingText}>Confirm Used Stock</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          )
        ) : plannerTab === 'weekly' ? (
          <View style={{ gap: 10 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {MEAL_DAYS.map((day) => {
                const active = selectedDay === day;
                return (
                  <TouchableOpacity
                    key={day}
                    style={[styles.filterPill, active && styles.filterPillActive]}
                    onPress={() => setSelectedDay(day)}
                  >
                    <Text style={[styles.filterPillText, active && { color: '#FFFFFF' }]}>{day}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {MEAL_SLOTS.map((slot) => {
              const current = weeklyEntries.find((e) => e.day === selectedDay && e.slot === slot);
              const curRecipe = RECIPES_CATALOG.find((r) => r.id === current?.recipeId);
              return (
                <View key={slot} style={{ backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 6 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#065F46' }}>
                      {selectedDay} • {slot}
                    </Text>
                    {current && (
                      <TouchableOpacity onPress={() => handleAssignWeeklySlot(slot, '')}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#EF4444' }}>Clear</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <Text style={{ fontSize: 12, color: curRecipe ? '#0F172A' : '#64748B', fontWeight: curRecipe ? '700' : '400' }}>
                    {curRecipe ? `${curRecipe.name} (${current?.servings || 2} servings)` : 'Not scheduled yet — tap a recipe below:'}
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {RECIPES_CATALOG.slice(0, 6).map((r) => {
                      const picked = current?.recipeId === r.id;
                      return (
                        <TouchableOpacity
                          key={r.id}
                          style={[styles.filterPill, picked && styles.filterPillActive]}
                          onPress={() => handleAssignWeeklySlot(slot, r.id)}
                        >
                          <Text style={[styles.filterPillText, picked && { color: '#FFFFFF' }]}>
                            {r.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })}

            <View style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 12, gap: 6 }}>
              <Text style={{ fontSize: 13, fontWeight: '800', color: '#065F46' }}>
                Weekly Grocery Summary ({weeklySummary.totalPlannedMeals} meal(s))
              </Text>
              <Text style={{ fontSize: 11.5, color: '#047857' }}>
                {weeklySummary.coveredCount} ingredient(s) verified in My Kitchen • {weeklySummary.missingIngredients.length} needed (Est. ₹{Math.round(weeklySummary.estimatedMissingCostPaise / 100)})
              </Text>
              {weeklySummary.missingIngredients.slice(0, 8).map((ing) => (
                <Text key={ing.key} style={{ fontSize: 11.5, color: '#0F172A' }}>
                  • {ing.name} ({ing.totalQuantity} {ing.unit}) {ing.matchedProduct ? `→ ${ing.matchedProduct.name} (₹${ing.matchedProduct.price})` : '— Custom item'}
                </Text>
              ))}
              {weeklySummary.missingIngredients.length > 0 && (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#059669', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}
                    onPress={async () => {
                      const matched = weeklySummary.missingIngredients.filter((m) => m.matchedProduct);
                      await saveScannedListDB(customerKey, {
                        title: 'Weekly Meal Plan List',
                        rawText: weeklySummary.missingIngredients.map((m) => `${m.totalQuantity} ${m.name}`).join('\n'),
                        matchedItems: matched.map((m) => ({
                          productId: m.matchedProduct!.id,
                          productName: m.matchedProduct!.name,
                          quantity: 1,
                          price: m.matchedProduct!.price,
                        })),
                        unmatchedItems: weeklySummary.missingIngredients
                          .filter((m) => !m.matchedProduct)
                          .map((u) => ({ rawLine: u.name, quantity: u.totalQuantity, unit: u.unit })),
                      });
                      showToast('Weekly ingredients saved to Smart Shopping Lists');
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#065F46' }}>Save Shopping List</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#059669', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}
                    onPress={() => {
                      const matched = weeklySummary.missingIngredients
                        .map((m) => m.matchedProduct)
                        .filter((p): p is NonNullable<typeof p> => Boolean(p));
                      if (matched.length === 0) {
                        showToast('No matched missing catalogue items to add');
                        return;
                      }
                      Alert.alert(
                        'Add Missing Meal Ingredients',
                        `Add ${matched.length} missing ingredient product(s) to your QuickMart Cart?`,
                        [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Confirm & Add',
                            onPress: () => {
                              matched.forEach((p) => addToCart(p));
                              showToast(`Added ${matched.length} weekly meal item(s) to Cart`);
                            },
                          },
                        ]
                      );
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#FFFFFF' }}>Add Missing to Cart</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>
        ) : (
        <>
        {/* Safety & Estimated Nutrition Notice */}
        <View style={styles.noticeBanner}>
          <Icon name="shield-checkmark" size={15} color="#065F46" />
          <Text style={styles.noticeText}>
            Verify freshness of home items &amp; physical packaging for allergens. Expired kitchen items are excluded; nutrition numbers per serving are estimates.
          </Text>
        </View>

        {/* Servings Selector */}
        <View style={styles.servingsRow}>
          <Text style={styles.servingsLabel}>Servings:</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {SERVING_OPTIONS.map((s) => (
              <TouchableOpacity
                key={s}
                style={[styles.servingsPill, servings === s && styles.servingsPillActive]}
                onPress={() => setServings(s)}
              >
                <Text style={[styles.servingsPillText, servings === s && { color: '#FFFFFF' }]}>
                  {s}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Category Pills */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {MEAL_FILTERS.map((f) => {
            const active = categoryFilter === f;
            return (
              <TouchableOpacity
                key={f}
                style={[styles.filterPill, active && styles.filterPillActive]}
                onPress={() => setCategoryFilter(f)}
              >
                <Text style={[styles.filterPillText, active && { color: '#FFFFFF' }]}>{f}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Recipe Cards */}
        {meals.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="fast-food-outline" size={32} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No matching recipes found</Text>
            <Text style={styles.emptySub}>Try clearing dietary or category filters to view more meals.</Text>
          </View>
        ) : (
          meals.map((meal) => {
            const r = meal.recipe;
            const isExpanded = expandedId === r.id;
            const isSaved = savedRecipeIds.includes(r.id);

            return (
              <View key={r.id} style={styles.mealCard}>
                <TouchableOpacity
                  style={styles.mealTopRow}
                  onPress={() => setExpandedId(isExpanded ? null : r.id)}
                  activeOpacity={0.85}
                >
                  <Image source={{ uri: r.image }} style={styles.mealImg} />
                  <View style={{ flex: 1 }}>
                    <View style={styles.titleRow}>
                      <Text style={styles.mealName} numberOfLines={1}>{r.name}</Text>
                      <TouchableOpacity onPress={() => toggleSaveRecipe(r.id)}>
                        <Icon
                          name={isSaved ? 'heart' : 'heart-outline'}
                          size={18}
                          color={isSaved ? '#EF4444' : '#64748B'}
                        />
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.mealMeta}>
                      {r.prepMins + r.cookMins} mins • {r.difficulty} • Est. {r.estimatedCaloriesPerServing} kcal / {r.estimatedProteinPerServingG}g protein
                    </Text>
                    <View style={styles.badgeRow}>
                      <View style={styles.availPill}>
                        <Text style={styles.availPillText}>
                          {meal.availableCount}/{meal.ingredients.length} in Kitchen
                        </Text>
                      </View>
                      {meal.usesExpiringIngredients && (
                        <View style={styles.expPill}>
                          <Text style={styles.expPillText}>Uses expiring items</Text>
                        </View>
                      )}
                      {meal.missingCount > 0 && (
                        <Text style={styles.costText}>
                          +₹{meal.estimatedAdditionalCostRupees} to buy
                        </Text>
                      )}
                    </View>
                  </View>
                </TouchableOpacity>

                {isExpanded && (
                  <View style={styles.expandedBody}>
                    <Text style={styles.descText}>{r.description}</Text>
                    {r.allergens.length > 0 && (
                      <Text style={styles.allergenText}>
                        Common allergens: {r.allergens.join(', ')}
                      </Text>
                    )}

                    <Text style={styles.subHeading}>
                      Ingredients for {meal.servings} serving(s) (tap to toggle at home):
                    </Text>
                    {meal.ingredients.map((ing) => {
                      const key = `${r.id}:${ing.name}`;
                      const atHome =
                        excludedAtHome[key] !== undefined
                          ? excludedAtHome[key]
                          : ing.availableInKitchen;
                      return (
                        <TouchableOpacity
                          key={ing.name}
                          style={styles.ingRow}
                          onPress={() => toggleHaveAtHome(r.id, ing.name)}
                        >
                          <Icon
                            name={atHome ? 'checkmark-circle' : 'ellipse-outline'}
                            size={18}
                            color={atHome ? '#059669' : '#94A3B8'}
                          />
                          <Text style={styles.ingName}>
                            {ing.name} — {ing.scaledQuantity} {ing.unit}
                          </Text>
                          <Text style={styles.ingPrice}>
                            {atHome
                              ? 'At Home'
                              : ing.matchedProduct
                              ? `₹${ing.matchedProduct.price}`
                              : 'Unavailable'}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}

                    <Text style={[styles.subHeading, { marginTop: 8 }]}>Steps:</Text>
                    {r.steps.map((st, idx) => (
                      <Text key={idx} style={styles.stepText}>
                        {idx + 1}. {st}
                      </Text>
                    ))}

                    <TouchableOpacity
                      style={styles.addMissingBtn}
                      onPress={() => handleAddMissingToCart(meal)}
                    >
                      <Icon name="cart-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.addMissingText}>Add Missing Ingredients to Cart</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })
        )}
        </>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* Manual Consumption Confirmation Modal (never auto-deducts My Kitchen) */}
      <Modal
        visible={Boolean(consumptionModalMeal)}
        transparent
        animationType="fade"
        onRequestClose={() => setConsumptionModalMeal(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, padding: 18, gap: 10 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
              Confirm Used Household Ingredients
            </Text>
            <Text style={{ fontSize: 12, color: '#475569' }}>
              {consumptionModalMeal?.recipe.name}: Adjust quantities below before deducting from My Kitchen inventory.
            </Text>
            {consumptionDraft.map((d, idx) => (
              <View
                key={d.inventoryItemId}
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#0F172A' }}>{d.productName}</Text>
                  <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                    Available: {d.currentAvailable} {d.unit}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
                    onPress={() =>
                      setConsumptionDraft((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, suggestedDeduct: Math.max(0, Math.round((item.suggestedDeduct - 0.5) * 10) / 10) }
                            : item
                        )
                      )
                    }
                  >
                    <Text style={{ fontWeight: '800' }}>-</Text>
                  </TouchableOpacity>
                  <Text style={{ fontSize: 12.5, fontWeight: '800', minWidth: 52, textAlign: 'center' }}>
                    {d.suggestedDeduct} {d.unit}
                  </Text>
                  <TouchableOpacity
                    style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center' }}
                    onPress={() =>
                      setConsumptionDraft((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                suggestedDeduct: Math.min(
                                  item.currentAvailable,
                                  Math.round((item.suggestedDeduct + 0.5) * 10) / 10
                                ),
                              }
                            : item
                        )
                      )
                    }
                  >
                    <Text style={{ fontWeight: '800', color: '#059669' }}>+</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                onPress={() => setConsumptionModalMeal(null)}
              >
                <Text style={{ fontWeight: '700', color: '#475569' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#059669', alignItems: 'center' }}
                onPress={handleConfirmConsumptionDeduction}
              >
                <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>Confirm Deduction</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
  topHeader: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'ios' ? 10 : 12, paddingBottom: 12, paddingHorizontal: 14,
    borderBottomWidth: 1, borderBottomColor: '#E5E7EB', gap: 10,
  },
  backBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  noticeBanner: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 10, gap: 8 },
  noticeText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  servingsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFFFFF', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#E5E7EB' },
  servingsLabel: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  servingsPill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: '#F1F5F9' },
  servingsPillActive: { backgroundColor: '#059669' },
  servingsPillText: { fontSize: 12, fontWeight: '800', color: '#334155' },
  filterPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  filterPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  filterPillText: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  mealCard: { backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E5E7EB', overflow: 'hidden' },
  mealTopRow: { flexDirection: 'row', padding: 10, gap: 10, alignItems: 'center' },
  mealImg: { width: 68, height: 68, borderRadius: 10, backgroundColor: '#F1F5F9' },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  mealName: { fontSize: 14.5, fontWeight: '800', color: '#0F172A', flex: 1 },
  mealMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 5 },
  availPill: { backgroundColor: '#ECFDF5', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  availPillText: { fontSize: 10, fontWeight: '800', color: '#059669' },
  expPill: { backgroundColor: '#FFFBEB', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  expPillText: { fontSize: 10, fontWeight: '800', color: '#B45309' },
  costText: { fontSize: 11, fontWeight: '800', color: '#0F172A' },
  expandedBody: { padding: 12, borderTopWidth: 1, borderTopColor: '#F1F5F9', gap: 5 },
  descText: { fontSize: 12, color: '#475569', marginBottom: 4 },
  allergenText: { fontSize: 11, fontWeight: '700', color: '#B45309' },
  subHeading: { fontSize: 12, fontWeight: '800', color: '#0F172A', marginTop: 4 },
  ingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  ingName: { flex: 1, fontSize: 12, color: '#0F172A' },
  ingPrice: { fontSize: 11.5, fontWeight: '700', color: '#059669' },
  stepText: { fontSize: 11.5, color: '#334155', lineHeight: 17 },
  addMissingBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#059669', paddingVertical: 11, borderRadius: 10, gap: 6, marginTop: 10 },
  addMissingText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  emptyBox: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB', gap: 6 },
  emptyTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center' },
});
