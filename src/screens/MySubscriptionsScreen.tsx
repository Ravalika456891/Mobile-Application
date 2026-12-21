import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { Product } from '../types';
import { formatFullAddressLine } from '../services/addressService';
import {
  GrocerySubscription,
  SUBSCRIPTION_FREQUENCIES,
  SubscriptionFrequency,
  UpcomingSubscriptionDelivery,
  cancelSubscription,
  createGrocerySubscription,
  getUpcomingSubscriptionDeliveries,
  isSubscriptionEligibleProduct,
  pauseSubscription,
  resumeSubscription,
  skipNextSubscriptionDate,
} from '../services/subscriptionService';
import { getSubscriptionsDB, saveSubscriptionsDB } from '../services/database';

type SubTab = 'upcoming' | 'manage' | 'history';

const DELIVERY_SLOTS = [
  'Early Morning (6 AM – 8 AM)',
  'Morning (8 AM – 10 AM)',
  'Evening (5 PM – 7 PM)',
];

export const MySubscriptionsScreen: React.FC = () => {
  const {
    currentUser,
    products,
    selectedDeliveryAddress,
    addToCart,
    setActiveTab,
    showToast,
  } = useApp();

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [subs, setSubs] = useState<GrocerySubscription[]>([]);
  const [subTab, setSubTab] = useState<SubTab>('upcoming');

  // Create Subscription Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [chosenProduct, setChosenProduct] = useState<Product | null>(null);
  const [frequency, setFrequency] = useState<SubscriptionFrequency>('daily');
  const [customDays, setCustomDays] = useState('5');
  const [qty, setQty] = useState('1');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [deliverySlot, setDeliverySlot] = useState(DELIVERY_SLOTS[0]);

  useEffect(() => {
    let mounted = true;
    getSubscriptionsDB(customerKey)
      .then((list) => {
        if (mounted) setSubs(list);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const upcomingDeliveries = useMemo(
    () => getUpcomingSubscriptionDeliveries({ subscriptions: subs, liveProducts: products }),
    [subs, products]
  );

  const activeOrPaused = useMemo(
    () => subs.filter((s) => s.status === 'active' || s.status === 'paused'),
    [subs]
  );

  const historySubs = useMemo(
    () => subs.filter((s) => s.status === 'cancelled' || s.status === 'completed' || s.confirmedDates.length > 0),
    [subs]
  );

  const eligibleCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter(isSubscriptionEligibleProduct);
    if (q.length < 2) return list.slice(0, 10);
    return list
      .filter((p) => p.name.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q))
      .slice(0, 10);
  }, [products, searchQuery]);

  const persistSubs = async (next: GrocerySubscription[]) => {
    const saved = await saveSubscriptionsDB(customerKey, next);
    setSubs(saved);
  };

  const handleCreateSubscription = async () => {
    if (!chosenProduct) {
      Alert.alert('Select a Product', 'Choose an eligible grocery product first.');
      return;
    }
    const parsedQty = Math.max(1, parseInt(qty || '1', 10) || 1);
    const parsedMaxPrice = maxPrice.trim() ? parseFloat(maxPrice) : undefined;
    const addrText = selectedDeliveryAddress
      ? formatFullAddressLine(selectedDeliveryAddress) || selectedDeliveryAddress.address
      : 'Default Delivery Address';

    const created = createGrocerySubscription({
      customerId: customerKey,
      product: chosenProduct,
      quantity: parsedQty,
      frequency,
      customIntervalDays: parseInt(customDays || '5', 10) || 5,
      startDate,
      endDate: endDate.trim() || undefined,
      preferredDeliverySlot: deliverySlot,
      deliveryAddressSummary: addrText,
      maxAcceptablePriceRupees: parsedMaxPrice,
    });

    await persistSubs([created, ...subs]);
    setCreateOpen(false);
    setChosenProduct(null);
    setQty('1');
    setMaxPrice('');
    setEndDate('');
    showToast(`Subscribed to ${created.productName} (${frequency.replace(/_/g, ' ')})`);
  };

  const handleConfirmAddUpcomingToCart = (entry: UpcomingSubscriptionDelivery) => {
    if (!entry.available || !entry.liveProduct) {
      if (entry.suggestedAlternative) {
        Alert.alert(
          'Product Unavailable',
          `${entry.subscription.productName} is currently out of stock. Would you like to add ${entry.suggestedAlternative.name} (₹${entry.suggestedAlternative.price}) instead?`,
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Approve Alternative',
              onPress: () => {
                addToCart(entry.suggestedAlternative!);
                showToast(`Added approved alternative: ${entry.suggestedAlternative!.name}`);
                setActiveTab('cart');
              },
            },
          ]
        );
      } else {
        Alert.alert('Unavailable', `${entry.subscription.productName} is currently out of stock.`);
      }
      return;
    }

    const notices: string[] = [
      `Product: ${entry.liveProduct.name} × ${entry.subscription.quantity}`,
      `Current Price: ₹${entry.liveProduct.price * entry.subscription.quantity}`,
      `Scheduled Date: ${entry.scheduledDate}`,
    ];
    if (entry.priceChanged) {
      notices.push(
        `Price updated since subscription setup: ₹${entry.subscription.lastRecordedPriceRupees} → ₹${entry.liveProduct.price}`
      );
    }
    if (entry.exceedsMaxPrice) {
      notices.push(
        `Notice: Current price exceeds your max acceptable price (₹${entry.subscription.maxAcceptablePriceRupees}).`
      );
    }

    Alert.alert('Confirm Scheduled Purchase', notices.join('\n\n'), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Add to Cart',
        onPress: async () => {
          for (let i = 0; i < entry.subscription.quantity; i += 1) {
            addToCart(entry.liveProduct!);
          }
          const next = subs.map((s) =>
            s.id === entry.subscription.id
              ? {
                  ...s,
                  lastRecordedPriceRupees: entry.liveProduct!.price,
                  confirmedDates: Array.from(new Set([...s.confirmedDates, entry.scheduledDate])),
                  updatedAt: new Date().toISOString(),
                }
              : s
          );
          await persistSubs(next);
          showToast(`Added ${entry.liveProduct!.name} to Cart`);
          setActiveTab('cart');
        },
      },
    ]);
  };

  const handleTogglePause = async (sub: GrocerySubscription) => {
    const next = subs.map((s) =>
      s.id === sub.id ? (s.status === 'paused' ? resumeSubscription(s) : pauseSubscription(s)) : s
    );
    await persistSubs(next);
    showToast(sub.status === 'paused' ? 'Subscription resumed' : 'Subscription paused');
  };

  const handleSkipNext = async (sub: GrocerySubscription) => {
    const { updated, skippedDate } = skipNextSubscriptionDate(sub);
    if (!skippedDate) {
      showToast('No upcoming scheduled date to skip');
      return;
    }
    await persistSubs(subs.map((s) => (s.id === sub.id ? updated : s)));
    showToast(`Skipped scheduled purchase on ${skippedDate}`);
  };

  const handleCancelSub = (sub: GrocerySubscription) => {
    Alert.alert('Cancel Subscription', `Cancel recurring schedule for "${sub.productName}"?`, [
      { text: 'Keep Active', style: 'cancel' },
      {
        text: 'Cancel Subscription',
        style: 'destructive',
        onPress: async () => {
          await persistSubs(subs.map((s) => (s.id === sub.id ? cancelSubscription(s) : s)));
          showToast('Subscription cancelled');
        },
      },
    ]);
  };

  const handleAdjustSubQty = async (sub: GrocerySubscription, delta: number) => {
    const nextQty = Math.max(1, Math.min(sub.quantity + delta, 20));
    await persistSubs(
      subs.map((s) =>
        s.id === sub.id ? { ...s, quantity: nextQty, updatedAt: new Date().toISOString() } : s
      )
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
          <Text style={styles.headerTitle}>My Subscriptions</Text>
          <Text style={styles.headerSub}>Recurring schedules for daily &amp; weekly essentials</Text>
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={() => setCreateOpen(true)}>
          <Icon name="add" size={16} color="#FFFFFF" />
          <Text style={styles.addBtnText}>New</Text>
        </TouchableOpacity>
      </View>

      {/* Sub-Tabs */}
      <View style={styles.tabsBar}>
        {[
          { id: 'upcoming' as SubTab, label: `Upcoming (${upcomingDeliveries.length})` },
          { id: 'manage' as SubTab, label: `Active (${activeOrPaused.length})` },
          { id: 'history' as SubTab, label: `History (${historySubs.length})` },
        ].map((t) => (
          <TouchableOpacity
            key={t.id}
            style={[styles.tabPill, subTab === t.id && styles.tabPillActive]}
            onPress={() => setSubTab(t.id)}
          >
            <Text style={[styles.tabPillText, subTab === t.id && { color: '#FFFFFF' }]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Local Prototype Notice */}
        <View style={styles.protoBanner}>
          <Icon name="shield-checkmark" size={15} color="#065F46" />
          <Text style={styles.protoText}>
            Local Subscription Prototype — Schedules generate reminders only. No automatic orders or automatic payments occur; you confirm each purchase before adding to Cart.
          </Text>
        </View>

        {subTab === 'upcoming' && (
          upcomingDeliveries.length === 0 ? (
            <View style={styles.emptyBox}>
              <Icon name="alarm-outline" size={34} color="#94A3B8" />
              <Text style={styles.emptyTitle}>No Upcoming Scheduled Purchases</Text>
              <Text style={styles.emptySub}>
                Subscribe to Milk, Bread, Eggs, Fruits, Vegetables, or Atta to get timely reminders and 1-tap cart confirmation.
              </Text>
              <TouchableOpacity style={styles.primaryBtn} onPress={() => setCreateOpen(true)}>
                <Text style={styles.primaryBtnText}>Create Subscription</Text>
              </TouchableOpacity>
            </View>
          ) : (
            upcomingDeliveries.map((entry) => (
              <View key={entry.subscription.id} style={styles.itemCard}>
                <View style={styles.rowSpread}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>
                      {entry.subscription.productName} × {entry.subscription.quantity}
                    </Text>
                    <Text style={styles.itemMeta}>
                      Next: {entry.scheduledDate} ({entry.daysAway === 0 ? 'Today' : `in ${entry.daysAway}d`}) • {entry.subscription.preferredDeliverySlot}
                    </Text>
                    {entry.priceChanged && entry.liveProduct && (
                      <Text style={{ fontSize: 11, color: '#B45309', fontWeight: '700', marginTop: 2 }}>
                        Price updated: ₹{entry.subscription.lastRecordedPriceRupees} → ₹{entry.liveProduct.price}
                      </Text>
                    )}
                  </View>
                  <TouchableOpacity
                    style={styles.confirmBtn}
                    onPress={() => handleConfirmAddUpcomingToCart(entry)}
                  >
                    <Text style={styles.confirmBtnText}>
                      {entry.available ? 'Add to Cart' : 'Unavailable'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )
        )}

        {subTab === 'manage' && (
          activeOrPaused.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No Active Subscriptions</Text>
              <Text style={styles.emptySub}>Tap "+ New" above to schedule your recurring groceries.</Text>
            </View>
          ) : (
            activeOrPaused.map((sub) => (
              <View key={sub.id} style={styles.itemCard}>
                <View style={styles.rowSpread}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName}>{sub.productName}</Text>
                    <Text style={styles.itemMeta}>
                      {sub.frequency.replace(/_/g, ' ')} • Qty {sub.quantity} • Starts {sub.startDate}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: sub.status === 'active' ? '#ECFDF5' : '#FFFBEB' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        { color: sub.status === 'active' ? '#059669' : '#D97706' },
                      ]}
                    >
                      {sub.status.toUpperCase()}
                    </Text>
                  </View>
                </View>

                <View style={styles.controlsRow}>
                  <View style={styles.qtyStepper}>
                    <TouchableOpacity onPress={() => handleAdjustSubQty(sub, -1)} style={styles.qtyBtn}>
                      <Icon name="remove" size={13} color="#059669" />
                    </TouchableOpacity>
                    <Text style={styles.qtyVal}>{sub.quantity}</Text>
                    <TouchableOpacity onPress={() => handleAdjustSubQty(sub, 1)} style={styles.qtyBtn}>
                      <Icon name="add" size={13} color="#059669" />
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity style={styles.ctrlPill} onPress={() => handleTogglePause(sub)}>
                    <Text style={styles.ctrlPillText}>{sub.status === 'paused' ? 'Resume' : 'Pause'}</Text>
                  </TouchableOpacity>

                  {sub.status === 'active' && (
                    <TouchableOpacity style={styles.ctrlPill} onPress={() => handleSkipNext(sub)}>
                      <Text style={styles.ctrlPillText}>Skip Next</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity style={styles.cancelPill} onPress={() => handleCancelSub(sub)}>
                    <Text style={styles.cancelPillText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )
        )}

        {subTab === 'history' && (
          historySubs.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No Subscription History Yet</Text>
              <Text style={styles.emptySub}>Confirmed, cancelled, or completed subscriptions appear here.</Text>
            </View>
          ) : (
            historySubs.map((sub) => (
              <View key={sub.id} style={styles.itemCard}>
                <Text style={styles.itemName}>{sub.productName}</Text>
                <Text style={styles.itemMeta}>
                  Status: {sub.status} • Confirmed deliveries: {sub.confirmedDates.length} • Skipped: {sub.skippedDates.length}
                </Text>
              </View>
            ))
          )
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* CREATE SUBSCRIPTION MODAL */}
      <Modal visible={createOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Grocery Subscription</Text>
              <TouchableOpacity onPress={() => setCreateOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              {!chosenProduct ? (
                <View style={{ gap: 8 }}>
                  <TextInput
                    style={styles.formInput}
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search Milk, Bread, Eggs, Fruits, Atta..."
                    placeholderTextColor="#94A3B8"
                  />
                  {eligibleCatalog.map((p) => (
                    <TouchableOpacity
                      key={p.id}
                      style={styles.catalogRow}
                      onPress={() => setChosenProduct(p)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemName} numberOfLines={1}>{p.name}</Text>
                        <Text style={styles.itemMeta}>{p.weightOrSize} • ₹{p.price}</Text>
                      </View>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#059669' }}>Select</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : (
                <View style={{ gap: 10 }}>
                  <View style={styles.selectedProdBox}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemName}>{chosenProduct.name}</Text>
                      <Text style={styles.itemMeta}>{chosenProduct.weightOrSize} • ₹{chosenProduct.price}</Text>
                    </View>
                    <TouchableOpacity onPress={() => setChosenProduct(null)}>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#059669' }}>Change</Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.fieldLabel}>Frequency</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {SUBSCRIPTION_FREQUENCIES.map((f) => (
                      <TouchableOpacity
                        key={f.id}
                        style={[styles.freqPill, frequency === f.id && styles.freqPillActive]}
                        onPress={() => setFrequency(f.id)}
                      >
                        <Text style={[styles.freqPillText, frequency === f.id && { color: '#FFFFFF' }]}>
                          {f.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>

                  {frequency === 'custom' && (
                    <TextInput
                      style={styles.formInput}
                      value={customDays}
                      onChangeText={(t) => setCustomDays(t.replace(/[^0-9]/g, ''))}
                      keyboardType="numeric"
                      placeholder="Repeat every N days"
                    />
                  )}

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>Quantity</Text>
                      <TextInput
                        style={[styles.formInput, { marginTop: 4 }]}
                        value={qty}
                        onChangeText={(t) => setQty(t.replace(/[^0-9]/g, ''))}
                        keyboardType="numeric"
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>Max Price ₹ (optional)</Text>
                      <TextInput
                        style={[styles.formInput, { marginTop: 4 }]}
                        value={maxPrice}
                        onChangeText={(t) => setMaxPrice(t.replace(/[^0-9.]/g, ''))}
                        keyboardType="numeric"
                        placeholder={`e.g. ${chosenProduct.price + 10}`}
                        placeholderTextColor="#94A3B8"
                      />
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>Start Date</Text>
                      <TextInput
                        style={[styles.formInput, { marginTop: 4 }]}
                        value={startDate}
                        onChangeText={setStartDate}
                        placeholder="YYYY-MM-DD"
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>End Date (optional)</Text>
                      <TextInput
                        style={[styles.formInput, { marginTop: 4 }]}
                        value={endDate}
                        onChangeText={setEndDate}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor="#94A3B8"
                      />
                    </View>
                  </View>

                  <Text style={styles.fieldLabel}>Preferred Delivery Slot</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {DELIVERY_SLOTS.map((slot) => (
                      <TouchableOpacity
                        key={slot}
                        style={[styles.freqPill, deliverySlot === slot && styles.freqPillActive]}
                        onPress={() => setDeliverySlot(slot)}
                      >
                        <Text style={[styles.freqPillText, deliverySlot === slot && { color: '#FFFFFF' }]}>
                          {slot}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>

                  <TouchableOpacity style={styles.primaryBtnFull} onPress={handleCreateSubscription}>
                    <Text style={styles.primaryBtnText}>Save Subscription Schedule</Text>
                  </TouchableOpacity>
                </View>
              )}
            </ScrollView>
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
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#059669', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  addBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  tabsBar: { flexDirection: 'row', backgroundColor: '#FFFFFF', paddingHorizontal: 12, paddingVertical: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  tabPill: { flex: 1, paddingVertical: 7, borderRadius: 999, backgroundColor: '#F1F5F9', alignItems: 'center' },
  tabPillActive: { backgroundColor: '#059669' },
  tabPillText: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  protoBanner: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 10, gap: 8 },
  protoText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  itemCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  rowSpread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  itemName: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  itemMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  confirmBtn: { backgroundColor: '#059669', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9 },
  confirmBtnText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  statusBadgeText: { fontSize: 10, fontWeight: '800' },
  controlsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  qtyStepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#F0FDF4', borderRadius: 8, paddingHorizontal: 4, paddingVertical: 2, gap: 6 },
  qtyBtn: { padding: 2 },
  qtyVal: { fontSize: 12, fontWeight: '800', color: '#059669', minWidth: 14, textAlign: 'center' },
  ctrlPill: { backgroundColor: '#F1F5F9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  ctrlPillText: { fontSize: 11.5, fontWeight: '700', color: '#0F172A' },
  cancelPill: { backgroundColor: '#FEF2F2', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  cancelPillText: { fontSize: 11.5, fontWeight: '700', color: '#DC2626' },
  emptyBox: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  emptyTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  primaryBtn: { backgroundColor: '#059669', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, marginTop: 4 },
  primaryBtnFull: { backgroundColor: '#059669', paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginTop: 4 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: Platform.OS === 'ios' ? 28 : 18 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  formInput: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 12, height: 42, fontSize: 13, color: '#0F172A' },
  catalogRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', gap: 8 },
  selectedProdBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ECFDF5', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#A7F3D0' },
  fieldLabel: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  freqPill: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#E2E8F0' },
  freqPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  freqPillText: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
});
