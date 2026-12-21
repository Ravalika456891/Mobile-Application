import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import {
  deleteProductAlertDB,
  getExpiryReminderPrefDB,
  getProductAlertsDB,
  saveExpiryReminderPrefDB,
  saveProductAlertsDB,
  toggleProductAlertPauseDB,
  upsertProductAlertDB,
} from '../services/database';
import {
  REMINDER_WINDOW_OPTIONS,
  ReminderWindowOption,
} from '../services/expiryReminderService';
import {
  ALERTS_HONEST_DISCLOSURE,
  AlertType,
  evaluateProductAlerts,
  ProductAlertRecord,
  TriggeredAlertEvent,
} from '../services/savingsAndAlertsService';

export const MyAlertsScreen: React.FC = () => {
  const {
    currentUser,
    products,
    notificationPreferences,
    togglePromotionalNotifications,
    setSelectedProduct,
    addToCart,
    setActiveTab,
    showToast,
  } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [alerts, setAlerts] = useState<ProductAlertRecord[]>([]);
  const [events, setEvents] = useState<TriggeredAlertEvent[]>([]);
  const [searchText, setSearchText] = useState('');
  const [selectedType, setSelectedType] = useState<AlertType>('price_drop');
  const [expiryWindow, setExpiryWindow] = useState<ReminderWindowOption>(7);

  const refreshAlerts = useCallback(async () => {
    const stored = await getProductAlertsDB(customerKey);
    const evaluated = evaluateProductAlerts(stored, products);
    setAlerts(evaluated.updatedAlerts);
    if (evaluated.newEvents.length > 0) {
      setEvents((prev) => [...evaluated.newEvents, ...prev]);
      await saveProductAlertsDB(customerKey, evaluated.updatedAlerts);
    }
  }, [customerKey, products]);

  useEffect(() => {
    refreshAlerts().catch(() => {});
    getExpiryReminderPrefDB(customerKey)
      .then((p) => p && setExpiryWindow(p.windowOption))
      .catch(() => {});
  }, [refreshAlerts, customerKey]);

  const quickSearchResults =
    searchText.trim().length >= 2
      ? products
          .filter((p) => {
            const q = searchText.toLowerCase();
            return (
              p.name.toLowerCase().includes(q) ||
              (p.brand || '').toLowerCase().includes(q) ||
              p.subcategory.toLowerCase().includes(q)
            );
          })
          .slice(0, 5)
      : [];

  const handleTrackProduct = async (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    const isInStock = Boolean(prod.inStock && (prod.stockCount ?? 0) > 0);
    const updated = await upsertProductAlertDB(customerKey, {
      productId: prod.id,
      productName: prod.name,
      type: selectedType,
      status: 'active',
      lastKnownInStock: isInStock,
      lastKnownPrice: prod.price,
      notifiedEventKey: null,
    });
    setAlerts(updated);
    setSearchText('');
    showToast(`Tracking ${prod.name} (${selectedType === 'back_in_stock' ? 'Restock' : 'Price Drop'})`);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => setActiveTab('profile')}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#065F46" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>My Alerts</Text>
          <Text style={styles.headerSubtitle}>
            Back-in-stock &amp; price drop alerts
          </Text>
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={() => {
            refreshAlerts();
            showToast('Checked live catalogue stock & prices');
          }}
        >
          <Icon name="refresh" size={16} color="#065F46" />
          <Text style={styles.refreshText}>Check</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Honest Disclosure */}
        <View style={styles.infoBanner}>
          <Icon name="alert-circle" size={16} color="#92400E" />
          <Text style={styles.infoBannerText}>{ALERTS_HONEST_DISCLOSURE}</Text>
        </View>

        {/* Triggered In-App Alert Events */}
        {events.length > 0 && (
          <View style={styles.triggeredCard}>
            <Text style={styles.triggeredTitle}>New Detected Updates ({events.length})</Text>
            {events.map((ev, idx) => {
              const prod = products.find((p) => p.id === ev.productId);
              return (
                <View key={`${ev.eventKey}_${idx}`} style={styles.eventRow}>
                  <Text style={styles.eventText}>{ev.message}</Text>
                  {prod && prod.inStock && (
                    <TouchableOpacity
                      style={styles.smallAddBtn}
                      onPress={() => {
                        addToCart(prod);
                        showToast(`Added ${prod.name} to cart`);
                      }}
                    >
                      <Text style={styles.smallAddText}>Add</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {/* Quick Add Price Drop / Restock Tracker */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Track a Product Alert</Text>
          <View style={styles.typeToggleRow}>
            {[
              { id: 'price_drop' as AlertType, label: 'Price Drop' },
              { id: 'back_in_stock' as AlertType, label: 'Back in Stock' },
            ].map((t) => {
              const active = selectedType === t.id;
              return (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.typeChip, active && styles.typeChipActive]}
                  onPress={() => setSelectedType(t.id)}
                >
                  <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TextInput
            style={styles.input}
            placeholder="Search QuickMart product to track..."
            placeholderTextColor="#9CA3AF"
            value={searchText}
            onChangeText={setSearchText}
          />
          {quickSearchResults.map((p) => (
            <TouchableOpacity
              key={p.id}
              style={styles.searchPickRow}
              onPress={() => handleTrackProduct(p.id)}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.pickName}>{p.name}</Text>
                <Text style={styles.pickMeta}>
                  ₹{p.price} • {p.inStock ? 'In Stock' : 'Out of Stock'}
                </Text>
              </View>
              <Text style={styles.trackActionText}>+ Track</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Saved Tracked Alerts */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Tracked Products ({alerts.length})</Text>
          {alerts.length === 0 ? (
            <Text style={styles.emptyText}>
              No alerts tracked yet. Search a product above or tap &ldquo;Notify Me&rdquo; on any unavailable product.
            </Text>
          ) : (
            alerts.map((al) => {
              const live = products.find((p) => p.id === al.productId);
              const isPaused = al.status === 'paused';
              return (
                <View key={al.id} style={styles.alertRow}>
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    onPress={() => live && setSelectedProduct(live)}
                  >
                    <Text style={styles.alertTitle}>
                      {al.productName}
                      {al.variantLabel ? ` (${al.variantLabel})` : ''}
                    </Text>
                    <Text style={styles.alertMeta}>
                      {al.type === 'back_in_stock' ? 'Back in Stock' : 'Price Drop'} •{' '}
                      {isPaused ? 'Paused' : 'Active'} • Tracked @ ₹{al.lastKnownPrice}
                      {live ? ` • Live: ₹${live.price} (${live.inStock ? 'In Stock' : 'OOS'})` : ''}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.iconAction}
                    onPress={async () => {
                      const next = await toggleProductAlertPauseDB(customerKey, al.id);
                      setAlerts(next);
                      showToast(isPaused ? 'Alert resumed' : 'Alert paused');
                    }}
                  >
                    <Icon
                      name={isPaused ? 'notifications-outline' : 'notifications-off-outline'}
                      size={17}
                      color={isPaused ? '#059669' : '#D97706'}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.iconAction}
                    onPress={async () => {
                      const next = await deleteProductAlertDB(customerKey, al.id);
                      setAlerts(next);
                      showToast('Alert removed');
                    }}
                  >
                    <Icon name="close-circle" size={18} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              );
            })
          )}
        </View>

        {/* Reminder & Notification Preferences (Module 8 Unified Control) */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Reminder &amp; Notification Preferences</Text>
          <Text style={styles.emptyText}>
            Household My Kitchen expiry warning window:
          </Text>
          <View style={styles.typeToggleRow}>
            {REMINDER_WINDOW_OPTIONS.filter((opt) => opt.value !== 'custom').map((opt) => {
              const active = expiryWindow === opt.value;
              return (
                <TouchableOpacity
                  key={String(opt.value)}
                  style={[styles.typeChip, active && styles.typeChipActive]}
                  onPress={async () => {
                    setExpiryWindow(opt.value);
                    await saveExpiryReminderPrefDB({
                      customerId: customerKey,
                      windowOption: opt.value,
                      updatedAt: new Date().toISOString(),
                    });
                    showToast(`Kitchen expiry alerts set to ${opt.label}`);
                  }}
                >
                  <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TouchableOpacity
            style={styles.searchPickRow}
            onPress={() => {
              const next = !notificationPreferences.promotionalOffers;
              togglePromotionalNotifications(next);
              showToast(next ? 'Promotional alerts enabled' : 'Promotional alerts paused');
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.pickName}>Promotional Deal Notifications</Text>
              <Text style={styles.pickMeta}>Order &amp; security notifications always remain active</Text>
            </View>
            <Text style={styles.trackActionText}>
              {notificationPreferences.promotionalOffers ? 'ON' : 'OFF'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.searchPickRow}
            onPress={() => setActiveTab('kitchen')}
          >
            <Text style={styles.pickName}>View Household Low-Stock &amp; Expiry in My Kitchen →</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F6F9' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? 42 : 52,
    paddingBottom: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#064E3B' },
  headerSubtitle: { fontSize: 11.5, color: '#64748B' },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  refreshText: { fontSize: 11.5, fontWeight: '800', color: '#065F46' },
  scrollContent: { padding: 14, paddingBottom: 32, gap: 10 },
  infoBanner: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 11,
  },
  infoBannerText: { flex: 1, fontSize: 11, color: '#92400E', lineHeight: 16 },
  triggeredCard: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#059669',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  triggeredTitle: { fontSize: 13, fontWeight: '800', color: '#065F46' },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#A7F3D0',
    paddingTop: 6,
  },
  eventText: { flex: 1, fontSize: 12, fontWeight: '700', color: '#064E3B' },
  smallAddBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  smallAddText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  sectionTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  typeToggleRow: { flexDirection: 'row', gap: 8 },
  typeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  typeChipActive: { backgroundColor: '#059669', borderColor: '#059669' },
  typeChipText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  typeChipTextActive: { color: '#FFFFFF' },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
  },
  searchPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  pickName: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  pickMeta: { fontSize: 11, color: '#64748B' },
  trackActionText: { fontSize: 12, fontWeight: '800', color: '#059669' },
  alertRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  alertTitle: { fontSize: 12.5, fontWeight: '800', color: '#0F172A' },
  alertMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  iconAction: { padding: 4 },
  emptyText: { fontSize: 12, color: '#64748B', fontStyle: 'italic' },
});
