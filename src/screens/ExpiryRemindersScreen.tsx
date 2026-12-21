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
import {
  ExpiryDateSource,
  KitchenInventoryItem,
  isValidIsoDate,
} from '../services/kitchenService';
import {
  REMINDER_WINDOW_OPTIONS,
  ReminderWindowOption,
  ExpiryReminderItem,
  buildExpiryDashboard,
} from '../services/expiryReminderService';
import {
  deleteKitchenItemDB,
  getExpiryReminderPrefDB,
  getKitchenInventoryDB,
  recordKitchenConsumptionDB,
  saveExpiryReminderPrefDB,
  upsertKitchenItemDB,
} from '../services/database';

const SOURCE_OPTIONS: { id: ExpiryDateSource; label: string }[] = [
  { id: 'manufacturer_use_by', label: 'Use-By (Manufacturer)' },
  { id: 'best_before', label: 'Best-Before' },
  { id: 'customer_estimate', label: 'My Freshness Estimate' },
];

export const ExpiryRemindersScreen: React.FC = () => {
  const { currentUser, products, addToCart, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [items, setItems] = useState<KitchenInventoryItem[]>([]);
  const [windowOption, setWindowOption] = useState<ReminderWindowOption>(7);
  const [customDate, setCustomDate] = useState('');

  // Inline Edit Expiry Modal
  const [editingItem, setEditingItem] = useState<KitchenInventoryItem | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editSource, setEditSource] = useState<ExpiryDateSource>('manufacturer_use_by');

  useEffect(() => {
    let mounted = true;
    Promise.all([
      getKitchenInventoryDB(customerKey),
      getExpiryReminderPrefDB(customerKey),
    ])
      .then(([inv, pref]) => {
        if (!mounted) return;
        setItems(inv);
        if (pref) {
          setWindowOption(pref.windowOption);
          if (pref.customReminderDate) setCustomDate(pref.customReminderDate);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const handleChangeWindow = async (opt: ReminderWindowOption) => {
    setWindowOption(opt);
    await saveExpiryReminderPrefDB({
      customerId: customerKey,
      windowOption: opt,
      customReminderDate: customDate || undefined,
      updatedAt: new Date().toISOString(),
    });
  };

  const buckets = useMemo(
    () =>
      buildExpiryDashboard({
        items,
        liveProducts: products,
        windowOption,
        customReminderDate: customDate,
      }),
    [items, products, windowOption, customDate]
  );

  const handleMarkConsumed = async (item: KitchenInventoryItem) => {
    const updated = await upsertKitchenItemDB(customerKey, {
      ...item,
      availableQuantity: 0,
    });
    setItems(updated);
    await recordKitchenConsumptionDB({
      inventoryItemId: item.id,
      customerId: customerKey,
      productName: item.productName,
      deltaQuantity: -item.availableQuantity,
      reason: 'consumed',
    });
    showToast(`Marked "${item.productName}" as consumed`);
  };

  const handleMarkDiscarded = (item: KitchenInventoryItem) => {
    Alert.alert(
      'Discard & Remove Item',
      `Mark "${item.productName}" as discarded and remove from active household inventory?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: async () => {
            await recordKitchenConsumptionDB({
              inventoryItemId: item.id,
              customerId: customerKey,
              productName: item.productName,
              deltaQuantity: -item.availableQuantity,
              reason: 'discarded',
            });
            const updated = await deleteKitchenItemDB(customerKey, item.id);
            setItems(updated);
            showToast(`Removed "${item.productName}"`);
          },
        },
      ]
    );
  };

  const handleReplaceInCart = (entry: ExpiryReminderItem) => {
    if (!entry.matchedReplacement) {
      showToast('No matching in-stock replacement found');
      return;
    }
    Alert.alert(
      'Add Replacement to Cart',
      `Add ${entry.matchedReplacement.name} (₹${entry.matchedReplacement.price}) to your cart?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add to Cart',
          onPress: () => {
            addToCart(entry.matchedReplacement!);
            showToast(`Added ${entry.matchedReplacement!.name} to Cart`);
          },
        },
      ]
    );
  };

  const openEditExpiry = (item: KitchenInventoryItem) => {
    setEditingItem(item);
    setEditDate(item.expiryDate || '');
    setEditSource(
      item.expirySource && item.expirySource !== 'unknown'
        ? item.expirySource
        : 'manufacturer_use_by'
    );
  };

  const handleSaveExpiry = async () => {
    if (!editingItem) return;
    const trimmed = editDate.trim();
    if (trimmed && !isValidIsoDate(trimmed)) {
      Alert.alert('Invalid Date', 'Please enter expiry date as YYYY-MM-DD (e.g. 2026-12-20).');
      return;
    }
    const updated = await upsertKitchenItemDB(customerKey, {
      ...editingItem,
      expiryDate: trimmed || undefined,
      expirySource: trimmed ? editSource : 'unknown',
    });
    setItems(updated);
    setEditingItem(null);
    showToast('Expiry date updated');
  };

  const renderCard = (entry: ExpiryReminderItem, isExpired = false) => {
    const { item } = entry;
    return (
      <View
        key={item.id}
        style={[
          styles.itemCard,
          isExpired && { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' },
        ]}
      >
        <View style={styles.cardTopRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.itemName} numberOfLines={1}>
              {item.productName}
            </Text>
            <Text style={styles.itemMeta}>
              {item.availableQuantity} {item.unit} • {item.storageLocation} • {entry.expirySourceLabel}
            </Text>
            <Text
              style={[
                styles.expiryDateLine,
                isExpired ? { color: '#B91C1C' } : entry.bucket === 'expiring_soon' ? { color: '#B45309' } : {},
              ]}
            >
              {isExpired
                ? `Expired on ${item.expiryDate} (${Math.abs(entry.daysUntilExpiry || 0)}d ago) — Do not consume past safety date`
                : item.expiryDate
                ? `Expires ${item.expiryDate} (${entry.daysUntilExpiry}d remaining)`
                : 'Expiry Unknown — tap Set Date to record'}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.dateBtn}
            onPress={() => openEditExpiry(item)}
          >
            <Text style={styles.dateBtnText}>{item.expiryDate ? 'Edit' : 'Set Date'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.cardActionsRow}>
          {!isExpired && (
            <TouchableOpacity
              style={styles.actionPillGreen}
              onPress={() => handleMarkConsumed(item)}
            >
              <Text style={styles.actionPillGreenText}>Consumed</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.actionPillRed}
            onPress={() => handleMarkDiscarded(item)}
          >
            <Text style={styles.actionPillRedText}>Discard</Text>
          </TouchableOpacity>
          {entry.matchedReplacement && (
            <TouchableOpacity
              style={styles.actionPillOutline}
              onPress={() => handleReplaceInCart(entry)}
            >
              <Text style={styles.actionPillOutlineText}>
                + Replace (₹{entry.matchedReplacement.price})
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  const totalActive =
    buckets.expired.length +
    buckets.expiringSoon.length +
    buckets.fresh.length +
    buckets.expiryUnknown.length;

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('kitchen')}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Expiry Reminders</Text>
          <Text style={styles.headerSub}>In-app freshness &amp; expiry tracker for My Kitchen</Text>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Reminder Window Selector */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Remind Me Before Expiry</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, marginTop: 8 }}
          >
            {REMINDER_WINDOW_OPTIONS.map((opt) => {
              const active = windowOption === opt.value;
              return (
                <TouchableOpacity
                  key={String(opt.value)}
                  style={[styles.windowPill, active && styles.windowPillActive]}
                  onPress={() => handleChangeWindow(opt.value)}
                >
                  <Text style={[styles.windowPillText, active && styles.windowPillTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {windowOption === 'custom' && (
            <TextInput
              style={[styles.formInput, { marginTop: 8 }]}
              value={customDate}
              onChangeText={setCustomDate}
              placeholder="Custom reminder cutoff YYYY-MM-DD"
              placeholderTextColor="#94A3B8"
            />
          )}
        </View>

        {totalActive === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="alarm-outline" size={34} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No Active Kitchen Batches Yet</Text>
            <Text style={styles.emptySub}>
              Add items in My Kitchen and record their Use-By or Best-Before dates to track upcoming expiries here.
            </Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => setActiveTab('kitchen')}
            >
              <Text style={styles.primaryBtnText}>Go to My Kitchen</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {buckets.expired.length > 0 && (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionHeading, { color: '#B91C1C' }]}>
                  Expired ({buckets.expired.length})
                </Text>
                {buckets.expired.map((e) => renderCard(e, true))}
              </View>
            )}

            {buckets.expiringSoon.length > 0 && (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionHeading, { color: '#B45309' }]}>
                  Approaching Expiry ({buckets.expiringSoon.length})
                </Text>
                {buckets.expiringSoon.map((e) => renderCard(e, false))}
              </View>
            )}

            {buckets.expiryUnknown.length > 0 && (
              <View style={styles.sectionBlock}>
                <Text style={styles.sectionHeading}>
                  Expiry Unknown ({buckets.expiryUnknown.length})
                </Text>
                {buckets.expiryUnknown.map((e) => renderCard(e, false))}
              </View>
            )}

            {buckets.fresh.length > 0 && (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionHeading, { color: '#059669' }]}>
                  Fresh &amp; Safe ({buckets.fresh.length})
                </Text>
                {buckets.fresh.map((e) => renderCard(e, false))}
              </View>
            )}
          </>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* Edit Expiry Date & Source Modal */}
      <Modal
        visible={Boolean(editingItem)}
        animationType="fade"
        transparent
        onRequestClose={() => setEditingItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                Expiry: {editingItem?.productName}
              </Text>
              <TouchableOpacity onPress={() => setEditingItem(null)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <Text style={styles.fieldLabel}>Expiry / Best-Before Date (YYYY-MM-DD)</Text>
            <TextInput
              style={[styles.formInput, { marginTop: 6, marginBottom: 10 }]}
              value={editDate}
              onChangeText={setEditDate}
              placeholder="e.g. 2026-12-15"
              placeholderTextColor="#94A3B8"
            />
            <Text style={styles.fieldLabel}>Date Type</Text>
            <View style={{ gap: 6, marginTop: 6, marginBottom: 14 }}>
              {SOURCE_OPTIONS.map((opt) => {
                const active = editSource === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    style={[styles.sourceOption, active && styles.sourceOptionActive]}
                    onPress={() => setEditSource(opt.id)}
                  >
                    <Text style={[styles.sourceOptionText, active && { color: '#059669', fontWeight: '800' }]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity style={styles.primaryBtnFull} onPress={handleSaveExpiry}>
              <Text style={styles.primaryBtnText}>Save Expiry Date</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  cardTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  windowPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  windowPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  windowPillText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  windowPillTextActive: { color: '#FFFFFF' },
  sectionBlock: { gap: 8 },
  sectionHeading: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 10,
  },
  cardTopRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  itemName: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  itemMeta: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  expiryDateLine: { fontSize: 11.5, fontWeight: '700', color: '#334155', marginTop: 4 },
  dateBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  dateBtnText: { fontSize: 11.5, fontWeight: '700', color: '#0F172A' },
  cardActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  actionPillGreen: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  actionPillGreenText: { fontSize: 11.5, fontWeight: '800', color: '#059669' },
  actionPillRed: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  actionPillRedText: { fontSize: 11.5, fontWeight: '800', color: '#DC2626' },
  actionPillOutline: {
    borderWidth: 1,
    borderColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  actionPillOutlineText: { fontSize: 11.5, fontWeight: '800', color: '#059669' },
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
  primaryBtnFull: {
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  formInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 13,
    color: '#0F172A',
  },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: '#475569' },
  sourceOption: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  sourceOptionActive: { borderColor: '#059669', backgroundColor: '#ECFDF5' },
  sourceOptionText: { fontSize: 12.5, color: '#334155' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    paddingBottom: Platform.OS === 'ios' ? 28 : 18,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', flex: 1 },
});
