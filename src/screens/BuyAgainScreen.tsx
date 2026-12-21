import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { RepeatOrderModal } from '../components/RepeatOrderModal';
import { useApp } from '../context/AppContext';
import { Order, Product } from '../types';
import { resolveProductImageSource, DEFAULT_FALLBACK_IMAGE } from '../utils/imageRegistry';
import { formatPaise, toPaise } from '../services/billingService';
import { getKitchenInventoryDB, getRecommendationPrefsDB, getSubscriptionsDB, saveRecommendationPrefsDB, saveScannedListDB } from '../services/database';
import { KitchenInventoryItem } from '../services/kitchenService';
import { GrocerySubscription } from '../services/subscriptionService';
import {
  ReorderRecommendation,
  buildReorderRecommendations,
  validateReorderSelection,
} from '../services/reorderService';
import { predictHouseholdGroceries, GroceryPredictionItem } from '../services/recommendationEngine';

type BuyAgainTab = 'suggested' | 'predictions' | 'frequent' | 'recent' | 'orders';

export const BuyAgainScreen: React.FC = () => {
  const {
    currentUser,
    ordersList,
    products,
    addToCart,
    reorderFromOrder,
    setActiveTab,
    setSelectedProduct,
    showToast,
  } = useApp();

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [activeSubTab, setActiveSubTab] = useState<BuyAgainTab>('suggested');
  const [kitchenItems, setKitchenItems] = useState<KitchenInventoryItem[]>([]);
  const [subscriptions, setSubscriptions] = useState<GrocerySubscription[]>([]);
  const [dismissedPredIds, setDismissedPredIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [repeatModalOrder, setRepeatModalOrder] = useState<Order | null>(null);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      getKitchenInventoryDB(customerKey),
      getSubscriptionsDB(customerKey),
      getRecommendationPrefsDB(customerKey),
    ])
      .then(([inv, subs, prefs]) => {
        if (!mounted) return;
        setKitchenItems(inv);
        setSubscriptions(subs);
        setDismissedPredIds(prefs.dismissedPredictionIds || []);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const predictionReport = useMemo(
    () =>
      predictHouseholdGroceries({
        orders: ordersList,
        liveProducts: products,
        kitchenItems,
        subscriptions,
        dismissedProductIds: dismissedPredIds,
      }),
    [ordersList, products, kitchenItems, subscriptions, dismissedPredIds]
  );

  const handleDismissPrediction = async (productId: string) => {
    const next = Array.from(new Set([...dismissedPredIds, productId]));
    setDismissedPredIds(next);
    await saveRecommendationPrefsDB(customerKey, { dismissedPredictionIds: next });
    showToast('Prediction dismissed');
  };

  const handleConfirmPredictionToCart = (pred: GroceryPredictionItem) => {
    if (!pred.liveProduct) return;
    Alert.alert(
      'Confirm Replenishment',
      `Add ${pred.liveProduct.name} (₹${pred.liveProduct.price}) to your Cart?\n\n${pred.reason}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add to Cart',
          onPress: () => {
            addToCart(pred.liveProduct!);
            showToast(`Added ${pred.liveProduct!.name} to Cart`);
          },
        },
      ]
    );
  };

  const allRecommendations = useMemo(
    () =>
      buildReorderRecommendations({
        orders: ordersList,
        liveProducts: products,
        kitchenItems,
      }),
    [ordersList, products, kitchenItems]
  );

  const completedOrders = useMemo(
    () =>
      ordersList.filter((o) => {
        const st = String(o.orderStatus || o.status || '').toUpperCase();
        return st === 'DELIVERED' || st === 'COMPLETED';
      }),
    [ordersList]
  );

  const visibleList = useMemo(() => {
    if (activeSubTab === 'suggested') {
      const flagged = allRecommendations.filter((r) => r.needsReplenishment);
      return flagged.length > 0 ? flagged : allRecommendations;
    }
    if (activeSubTab === 'frequent') {
      return [...allRecommendations].sort((a, b) => b.purchaseCount - a.purchaseCount);
    }
    if (activeSubTab === 'recent') {
      return [...allRecommendations].sort((a, b) => a.daysSinceLastPurchase - b.daysSinceLastPurchase);
    }
    return [];
  }, [activeSubTab, allRecommendations]);

  const getQty = (rec: ReorderRecommendation) => qtyMap[rec.productId] || rec.lastPurchasedQty || 1;

  const toggleSelect = (productId: string) => {
    setSelectedIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const adjustQty = (rec: ReorderRecommendation, delta: number) => {
    const current = getQty(rec);
    const maxAllowed = rec.liveProduct ? Math.max(1, rec.liveProduct.stockCount) : 10;
    const next = Math.max(1, Math.min(current + delta, maxAllowed));
    setQtyMap((prev) => ({ ...prev, [rec.productId]: next }));
  };

  const addValidatedItems = (recs: ReorderRecommendation[]) => {
    const validation = validateReorderSelection(
      recs.map((r) => ({ recommendation: r, quantity: getQty(r) })),
      products
    );

    if (validation.validItems.length === 0) {
      Alert.alert(
        'Items Unavailable',
        'The selected items are currently out of stock or discontinued. Try selecting an available alternative.'
      );
      return;
    }

    const commitToCart = () => {
      let units = 0;
      validation.validItems.forEach((v) => {
        for (let i = 0; i < v.quantity; i += 1) {
          addToCart(v.product);
          units += 1;
        }
      });
      setSelectedIds([]);
      showToast(`Added ${units} item(s) to Cart`);
      setActiveTab('cart');
    };

    if (validation.priceChanges.length > 0 || validation.skippedUnavailable.length > 0) {
      const lines: string[] = [];
      if (validation.priceChanges.length > 0) {
        lines.push(
          'Price updates:\n' +
            validation.priceChanges
              .map((c) => `• ${c.productName}: ₹${c.previousPrice} → ₹${c.currentPrice}`)
              .join('\n')
        );
      }
      if (validation.skippedUnavailable.length > 0) {
        lines.push(
          'Skipped (unavailable):\n' +
            validation.skippedUnavailable.map((s) => `• ${s.productName}`).join('\n')
        );
      }
      Alert.alert('Confirm Reorder', lines.join('\n\n'), [
        { text: 'Cancel', style: 'cancel' },
        { text: `Add ${validation.validItems.length} to Cart`, onPress: commitToCart },
      ]);
      return;
    }

    commitToCart();
  };

  const handleAddAlternative = (alt: Product) => {
    addToCart(alt);
    showToast(`Added alternative: ${alt.name}`);
  };

  const handleRecreateOrder = (order: Order) => {
    setRepeatModalOrder(order);
  };

  const selectedRecs = allRecommendations.filter(
    (r) => selectedIds.includes(r.productId) && r.availability === 'in_stock'
  );

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('profile')}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Buy Again</Text>
          <Text style={styles.headerSub}>Smart reorder suggestions from your completed orders</Text>
        </View>
        <TouchableOpacity
          style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12 }}
          onPress={async () => {
            const list = predictionReport.predictions.slice(0, 8);
            if (list.length === 0) {
              showToast('No predicted replenishment items yet');
              return;
            }
            await saveScannedListDB(customerKey, {
              title: 'Buy Again Replenishment List',
              rawText: list.map((p) => `1 ${p.productName}`).join('\n'),
              matchedItems: list.map((p) => ({
                productId: p.liveProduct?.id || p.productId,
                productName: p.productName,
                quantity: 1,
                price: p.liveProduct?.price || 0,
              })),
              unmatchedItems: [],
            });
            showToast(`Saved ${list.length} items to Smart Shopping Lists`);
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '800', color: '#065F46' }}>Save List</Text>
        </TouchableOpacity>
      </View>

      {/* Sub-Tabs */}
      <View style={styles.tabsBar}>
        {[
          { id: 'suggested' as BuyAgainTab, label: 'Suggested' },
          { id: 'predictions' as BuyAgainTab, label: 'Predict' },
          { id: 'frequent' as BuyAgainTab, label: 'Frequent' },
          { id: 'recent' as BuyAgainTab, label: 'Recent' },
          { id: 'orders' as BuyAgainTab, label: `Orders (${completedOrders.length})` },
        ].map((t) => {
          const active = activeSubTab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={[styles.tabPill, active && styles.tabPillActive]}
              onPress={() => setActiveSubTab(t.id)}
              activeOpacity={0.75}
            >
              <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                {t.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {activeSubTab === 'predictions' ? (
          <View style={{ gap: 10 }}>
            {predictionReport.insufficientHistoryNotice && (
              <View style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 12, padding: 12 }}>
                <Text style={{ fontSize: 12, color: '#92400E', fontWeight: '600', lineHeight: 17 }}>
                  {predictionReport.insufficientHistoryNotice}
                </Text>
              </View>
            )}
            {predictionReport.predictions.length === 0 ? (
              <View style={styles.emptyBox}>
                <Icon name="sparkles" size={34} color="#94A3B8" />
                <Text style={styles.emptyTitle}>No Replenishment Predictions Yet</Text>
                <Text style={styles.emptySub}>
                  Predict My Groceries uses your completed orders, purchase intervals, and My Kitchen inventory to estimate upcoming needs.
                </Text>
              </View>
            ) : (
              predictionReport.predictions.map((pred) => (
                <View key={pred.productId} style={styles.itemCard}>
                  <View style={styles.itemMainRow}>
                    <Image
                      source={
                        pred.productImage && !imgErrors[pred.productId]
                          ? resolveProductImageSource(pred.productImage)
                          : { uri: DEFAULT_FALLBACK_IMAGE }
                      }
                      style={styles.itemImg}
                      onError={() => setImgErrors((p) => ({ ...p, [pred.productId]: true }))}
                    />
                    <View style={{ flex: 1 }}>
                      <View style={{ backgroundColor: '#ECFDF5', alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 3 }}>
                        <Text style={{ fontSize: 10, fontWeight: '800', color: '#059669' }}>{pred.indicator}</Text>
                      </View>
                      <Text style={styles.itemName} numberOfLines={1}>{pred.productName}</Text>
                      <Text style={{ fontSize: 11, color: '#64748B', marginTop: 1 }}>{pred.reason}</Text>
                      {pred.estimatedNextPurchaseDate && (
                        <Text style={{ fontSize: 10.5, color: '#065F46', fontWeight: '700', marginTop: 2 }}>
                          Est. next purchase: {pred.estimatedNextPurchaseDate}
                        </Text>
                      )}
                    </View>
                    <View style={{ gap: 6, alignItems: 'flex-end' }}>
                      <TouchableOpacity
                        style={styles.singleAddBtn}
                        onPress={() => handleConfirmPredictionToCart(pred)}
                      >
                        <Text style={styles.singleAddText}>+ Cart</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDismissPrediction(pred.productId)}>
                        <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }}>Dismiss</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              ))
            )}
          </View>
        ) : activeSubTab === 'orders' ? (
          completedOrders.length === 0 ? (
            <View style={styles.emptyBox}>
              <Icon name="cart-outline" size={34} color="#94A3B8" />
              <Text style={styles.emptyTitle}>No Completed Orders Yet</Text>
              <Text style={styles.emptySub}>
                Once you complete a QuickMart order, you can recreate it here with one tap.
              </Text>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => setActiveTab('home')}
              >
                <Text style={styles.primaryBtnText}>Start Shopping</Text>
              </TouchableOpacity>
            </View>
          ) : (
            completedOrders.map((order) => (
              <View key={order.id} style={styles.orderCard}>
                <View style={styles.orderTopRow}>
                  <View>
                    <Text style={styles.orderIdText}>Order #{order.orderId || order.id}</Text>
                    <Text style={styles.orderMeta}>
                      {order.items?.length || 0} items • {formatPaise(toPaise(order.totalAmount || order.total || 0))}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.recreateBtn}
                    onPress={() => handleRecreateOrder(order)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.recreateBtnText}>Reorder All</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )
        ) : visibleList.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="sparkles" size={34} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No Previous Purchases Found</Text>
            <Text style={styles.emptySub}>
              Complete your first order to unlock personalized Buy Again suggestions and frequency insights.
            </Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => setActiveTab('home')}
            >
              <Text style={styles.primaryBtnText}>Browse Groceries</Text>
            </TouchableOpacity>
          </View>
        ) : (
          visibleList.map((rec) => {
            const isSelected = selectedIds.includes(rec.productId);
            const inStock = rec.availability === 'in_stock' && Boolean(rec.liveProduct);
            const qty = getQty(rec);

            return (
              <View key={rec.productId} style={styles.itemCard}>
                <View style={styles.itemMainRow}>
                  {inStock && (
                    <TouchableOpacity
                      onPress={() => toggleSelect(rec.productId)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Icon
                        name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                        size={22}
                        color={isSelected ? '#059669' : '#CBD5E1'}
                      />
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    onPress={() => rec.liveProduct && setSelectedProduct(rec.liveProduct)}
                    activeOpacity={0.8}
                  >
                    <Image
                      source={
                        rec.productImage && !imgErrors[rec.productId]
                          ? resolveProductImageSource(rec.productImage)
                          : { uri: DEFAULT_FALLBACK_IMAGE }
                      }
                      style={styles.itemImg}
                      onError={() => setImgErrors((p) => ({ ...p, [rec.productId]: true }))}
                    />
                  </TouchableOpacity>

                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={2}>
                      {rec.productName}
                    </Text>
                    <Text style={styles.reasonText} numberOfLines={1}>
                      {rec.suggestionReason}
                    </Text>

                    <View style={styles.priceRow}>
                      {rec.currentPriceRupees !== null ? (
                        <Text style={styles.currentPrice}>₹{rec.currentPriceRupees}</Text>
                      ) : (
                        <Text style={styles.unavailText}>Discontinued</Text>
                      )}
                      {rec.priceDeltaRupees !== 0 && rec.currentPriceRupees !== null && (
                        <View
                          style={[
                            styles.deltaPill,
                            { backgroundColor: rec.priceDeltaRupees < 0 ? '#ECFDF5' : '#FFFBEB' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.deltaText,
                              { color: rec.priceDeltaRupees < 0 ? '#059669' : '#B45309' },
                            ]}
                          >
                            {rec.priceDeltaRupees < 0
                              ? `₹${Math.abs(rec.priceDeltaRupees)} lower`
                              : `+₹${rec.priceDeltaRupees} vs last`}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {inStock ? (
                    <View style={{ alignItems: 'center', gap: 6 }}>
                      <View style={styles.qtyStepper}>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => adjustQty(rec, -1)}
                        >
                          <Icon name="remove" size={13} color="#059669" />
                        </TouchableOpacity>
                        <Text style={styles.qtyVal}>{qty}</Text>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => adjustQty(rec, 1)}
                        >
                          <Icon name="add" size={13} color="#059669" />
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity
                        style={styles.singleAddBtn}
                        onPress={() => addValidatedItems([rec])}
                      >
                        <Text style={styles.singleAddText}>Add</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={styles.oosBadge}>
                      <Text style={styles.oosBadgeText}>
                        {rec.availability === 'discontinued' ? 'Discontinued' : 'Out of Stock'}
                      </Text>
                    </View>
                  )}
                </View>

                {!inStock && rec.suggestedAlternative && (
                  <TouchableOpacity
                    style={styles.altRow}
                    onPress={() => handleAddAlternative(rec.suggestedAlternative!)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.altText} numberOfLines={1}>
                      Alternative: <Text style={{ fontWeight: '800' }}>{rec.suggestedAlternative.name}</Text> (₹
                      {rec.suggestedAlternative.price})
                    </Text>
                    <Text style={styles.altCta}>+ Add</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}

        <View style={{ height: 90 }} />
      </ScrollView>

      {selectedRecs.length > 0 && (
        <View style={styles.footerBar}>
          <Text style={styles.footerText}>{selectedRecs.length} product(s) selected</Text>
          <TouchableOpacity
            style={styles.batchBtn}
            onPress={() => addValidatedItems(selectedRecs)}
            activeOpacity={0.85}
          >
            <Icon name="cart-outline" size={17} color="#FFFFFF" />
            <Text style={styles.batchBtnText}>Add Selected to Cart</Text>
          </TouchableOpacity>
        </View>
      )}

      <RepeatOrderModal
        visible={Boolean(repeatModalOrder)}
        order={repeatModalOrder}
        onClose={() => setRepeatModalOrder(null)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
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
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  tabsBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  tabPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabPillActive: { backgroundColor: '#059669' },
  tabPillText: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  tabPillTextActive: { color: '#FFFFFF' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  primaryBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    marginTop: 6,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  orderCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  orderTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  orderIdText: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  orderMeta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  recreateBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  recreateBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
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
  itemImg: { width: 56, height: 56, borderRadius: 10, backgroundColor: '#F8FAFC' },
  itemName: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  reasonText: { fontSize: 11, color: '#059669', fontWeight: '600', marginTop: 2 },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  currentPrice: { fontSize: 14, fontWeight: '900', color: '#0F172A' },
  unavailText: { fontSize: 12, fontWeight: '700', color: '#DC2626' },
  deltaPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  deltaText: { fontSize: 10, fontWeight: '700' },
  qtyStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#F0FDF4',
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 6,
  },
  qtyBtn: { padding: 2 },
  qtyVal: { fontSize: 12, fontWeight: '800', color: '#059669', minWidth: 14, textAlign: 'center' },
  singleAddBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 8,
  },
  singleAddText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  oosBadge: {
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  oosBadgeText: { fontSize: 10.5, fontWeight: '700', color: '#DC2626' },
  altRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: '#DCFCE7',
    gap: 8,
  },
  altText: { flex: 1, fontSize: 11, color: '#065F46' },
  altCta: { fontSize: 11.5, fontWeight: '800', color: '#059669' },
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
  footerText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  batchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#059669',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 6,
  },
  batchBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
});
