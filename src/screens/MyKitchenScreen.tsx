import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  Modal,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { Product } from '../types';
import { resolveProductImageSource, DEFAULT_FALLBACK_IMAGE } from '../utils/imageRegistry';
import {
  KITCHEN_CATEGORIES,
  KitchenCategoryId,
  KitchenInventoryItem,
  MeasurementUnit,
  MEASUREMENT_UNITS,
  StorageLocation,
  STORAGE_LOCATIONS,
  computeKitchenSummary,
  createKitchenInventoryItem,
  evaluateInventoryStatus,
  getCompletedOrderImportCandidates,
  getReplenishmentCandidates,
  isValidIsoDate,
  mapProductCategoryToKitchen,
  sanitizeQuantity,
} from '../services/kitchenService';
import {
  deleteKitchenItemDB,
  getKitchenInventoryDB,
  recordKitchenConsumptionDB,
  upsertKitchenItemDB,
} from '../services/database';
import { buildExpiryDashboard } from '../services/expiryReminderService';

type StatusFilter = 'all' | 'available' | 'running_low' | 'out_of_stock' | 'expiring_soon' | 'expired';

export const MyKitchenScreen: React.FC = () => {
  const {
    currentUser,
    products,
    ordersList,
    addToCart,
    setActiveTab,
    setAuthScreen,
    setInitialLoginMode,
    showToast,
  } = useApp();

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [items, setItems] = useState<KitchenInventoryItem[]>([]);
  const [kitchenMode, setKitchenMode] = useState<'inventory' | 'expiry'>('inventory');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<KitchenCategoryId | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});

  // Add / Import Modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addMode, setAddMode] = useState<'catalog' | 'manual' | 'orders'>('catalog');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualBrand, setManualBrand] = useState('');
  const [manualCategory, setManualCategory] = useState<KitchenCategoryId>('fruits-vegetables');
  const [manualQty, setManualQty] = useState('1');
  const [manualUnit, setManualUnit] = useState<MeasurementUnit>('pack');
  const [manualMinThreshold, setManualMinThreshold] = useState('1');
  const [manualStorage, setManualStorage] = useState<StorageLocation>('Pantry');
  const [manualExpiry, setManualExpiry] = useState('');
  const [manualOutside, setManualOutside] = useState(true);

  // Edit Item Modal state
  const [editingItem, setEditingItem] = useState<KitchenInventoryItem | null>(null);
  const [editAvailQty, setEditAvailQty] = useState('');
  const [editMinThreshold, setEditMinThreshold] = useState('');
  const [editExpiry, setEditExpiry] = useState('');
  const [editStorage, setEditStorage] = useState<StorageLocation>('Pantry');

  // Replenish Modal state
  const [replenishModalOpen, setReplenishModalOpen] = useState(false);
  const [selectedReplenishIds, setSelectedReplenishIds] = useState<string[]>([]);

  useEffect(() => {
    if (!currentUser) {
      setItems([]);
      return;
    }
    let mounted = true;
    getKitchenInventoryDB(customerKey)
      .then((list) => {
        if (mounted) setItems(list);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [currentUser, customerKey]);

  const summary = useMemo(() => computeKitchenSummary(items), [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
      if (q) {
        const matchName = item.productName.toLowerCase().includes(q);
        const matchBrand = (item.brand || '').toLowerCase().includes(q);
        const matchStorage = item.storageLocation.toLowerCase().includes(q);
        if (!matchName && !matchBrand && !matchStorage) return false;
      }
      if (statusFilter !== 'all') {
        const ev = evaluateInventoryStatus(item);
        if (statusFilter === 'available' && ev.stockStatus !== 'available') return false;
        if (statusFilter === 'running_low' && ev.stockStatus !== 'running_low') return false;
        if (statusFilter === 'out_of_stock' && ev.stockStatus !== 'out_of_stock') return false;
        if (statusFilter === 'expiring_soon' && ev.expiryStatus !== 'expiring_soon') return false;
        if (statusFilter === 'expired' && ev.expiryStatus !== 'expired') return false;
      }
      return true;
    });
  }, [items, searchQuery, selectedCategory, statusFilter]);

  const catalogMatches = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const list = q.length < 2
      ? products.slice(0, 10)
      : products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.brand || '').toLowerCase().includes(q) ||
            p.subcategory.toLowerCase().includes(q)
        );
    return list.slice(0, 12);
  }, [products, catalogSearch]);

  const orderImportCandidates = useMemo(
    () => getCompletedOrderImportCandidates(ordersList, items),
    [ordersList, items]
  );

  const replenishmentCandidates = useMemo(
    () => getReplenishmentCandidates(items, products),
    [items, products]
  );

  const handleAddFromCatalog = async (prod: Product) => {
    const newItem = createKitchenInventoryItem({
      customerId: customerKey,
      productId: prod.id,
      productName: prod.name,
      productImage: prod.image,
      category: mapProductCategoryToKitchen(String(prod.category), prod.subcategory),
      brand: prod.brand,
      purchasedQuantity: 1,
      availableQuantity: 1,
      unit: 'pack',
      minStockThreshold: 1,
      storageLocation:
        String(prod.category).includes('dairy') || String(prod.category).includes('fruit')
          ? 'Fridge'
          : String(prod.category).includes('frozen')
          ? 'Freezer'
          : 'Pantry',
    });
    const updated = await upsertKitchenItemDB(customerKey, newItem);
    setItems(updated);
    showToast(`Added ${prod.name} to My Kitchen`);
  };

  const handleAddManual = async () => {
    const trimmed = manualName.trim();
    if (!trimmed) {
      Alert.alert('Product Name Required', 'Please enter a product name.');
      return;
    }
    const qty = parseFloat(manualQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      Alert.alert('Invalid Quantity', 'Enter a quantity greater than 0.');
      return;
    }
    const minT = parseFloat(manualMinThreshold);
    const trimmedExp = manualExpiry.trim();
    if (trimmedExp && !isValidIsoDate(trimmedExp)) {
      Alert.alert('Invalid Expiry Date', 'Please use YYYY-MM-DD format (e.g. 2026-12-31) or leave blank.');
      return;
    }

    const newItem = createKitchenInventoryItem({
      customerId: customerKey,
      productName: trimmed,
      brand: manualBrand.trim() || undefined,
      category: manualCategory,
      purchasedQuantity: qty,
      availableQuantity: qty,
      unit: manualUnit,
      minStockThreshold: Number.isFinite(minT) && minT >= 0 ? minT : 1,
      storageLocation: manualStorage,
      expiryDate: trimmedExp || undefined,
      expirySource: trimmedExp ? 'customer_estimate' : 'unknown',
      purchasedOutsideQuickMart: manualOutside,
    });

    const updated = await upsertKitchenItemDB(customerKey, newItem);
    setItems(updated);
    setManualName('');
    setManualBrand('');
    setManualQty('1');
    setManualExpiry('');
    setAddModalOpen(false);
    showToast(`Saved ${trimmed} in My Kitchen`);
  };

  const handleImportOrderItem = async (cand: ReturnType<typeof getCompletedOrderImportCandidates>[number]) => {
    if (cand.alreadyImported) {
      showToast('This order item was already imported');
      return;
    }
    const newItem = createKitchenInventoryItem({
      customerId: customerKey,
      productId: cand.productId,
      productName: cand.productName,
      productImage: cand.productImage,
      category: cand.category,
      brand: cand.brand,
      purchasedQuantity: cand.quantity,
      availableQuantity: cand.quantity,
      unit: 'pack',
      purchaseDate: cand.orderDate,
      minStockThreshold: 1,
      sourceOrderId: cand.orderId,
      storageLocation: cand.category === 'milk-dairy' || cand.category === 'fruits-vegetables' ? 'Fridge' : 'Pantry',
    });
    const updated = await upsertKitchenItemDB(customerKey, newItem);
    setItems(updated);
    showToast(`Imported ${cand.productName} (${cand.quantity})`);
  };

  const handleAdjustStock = async (item: KitchenInventoryItem, delta: number) => {
    const nextQty = sanitizeQuantity(item.availableQuantity + delta);
    if (nextQty === item.availableQuantity) return;

    const updated = await upsertKitchenItemDB(customerKey, {
      ...item,
      availableQuantity: nextQty,
    });
    setItems(updated);

    await recordKitchenConsumptionDB({
      inventoryItemId: item.id,
      customerId: customerKey,
      productName: item.productName,
      deltaQuantity: delta,
      reason: delta < 0 ? 'consumed' : 'restocked',
    });
  };

  const openEditModal = (item: KitchenInventoryItem) => {
    setEditingItem(item);
    setEditAvailQty(String(item.availableQuantity));
    setEditMinThreshold(String(item.minStockThreshold));
    setEditExpiry(item.expiryDate || '');
    setEditStorage(item.storageLocation);
  };

  const handleSaveEdit = async () => {
    if (!editingItem) return;
    const qty = parseFloat(editAvailQty);
    const minT = parseFloat(editMinThreshold);
    if (!Number.isFinite(qty) || qty < 0) {
      Alert.alert('Invalid Quantity', 'Available quantity cannot be negative.');
      return;
    }
    const trimmedExp = editExpiry.trim();
    if (trimmedExp && !isValidIsoDate(trimmedExp)) {
      Alert.alert('Invalid Expiry Date', 'Use YYYY-MM-DD format or leave empty.');
      return;
    }
    const updated = await upsertKitchenItemDB(customerKey, {
      ...editingItem,
      availableQuantity: sanitizeQuantity(qty),
      minStockThreshold: Number.isFinite(minT) && minT >= 0 ? sanitizeQuantity(minT) : 1,
      expiryDate: trimmedExp || undefined,
      expirySource: trimmedExp ? editingItem.expirySource || 'customer_estimate' : 'unknown',
      storageLocation: editStorage,
    });
    setItems(updated);
    setEditingItem(null);
    showToast('Updated stock details');
  };

  const handleDeleteItem = (item: KitchenInventoryItem) => {
    Alert.alert('Remove Item', `Remove "${item.productName}" from My Kitchen?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const updated = await deleteKitchenItemDB(customerKey, item.id);
          setItems(updated);
          if (editingItem?.id === item.id) setEditingItem(null);
          showToast('Item removed from My Kitchen');
        },
      },
    ]);
  };

  const handleOpenReplenish = () => {
    const matchedIds = replenishmentCandidates
      .filter((c) => c.matchedProduct)
      .map((c) => c.inventoryItem.id);
    setSelectedReplenishIds(matchedIds);
    setReplenishModalOpen(true);
  };

  const handleConfirmReplenishToCart = () => {
    const chosen = replenishmentCandidates.filter(
      (c) => c.matchedProduct && selectedReplenishIds.includes(c.inventoryItem.id)
    );
    if (chosen.length === 0) {
      showToast('Select at least one available product to replenish');
      return;
    }
    chosen.forEach((c) => {
      if (c.matchedProduct) addToCart(c.matchedProduct);
    });
    setReplenishModalOpen(false);
    showToast(`Added ${chosen.length} replenishment item(s) to Cart`);
    setActiveTab('cart');
  };

  const getStatusVisual = (item: KitchenInventoryItem) => {
    const ev = evaluateInventoryStatus(item);
    if (ev.primaryStatus === 'out_of_stock') {
      return { label: 'Out of Stock', bg: '#FEF2F2', color: '#DC2626' };
    }
    if (ev.primaryStatus === 'expired') {
      return { label: 'Expired', bg: '#FEF2F2', color: '#B91C1C' };
    }
    if (ev.primaryStatus === 'expiring_soon') {
      return {
        label: `Expiring in ${ev.daysUntilExpiry}d`,
        bg: '#FFFBEB',
        color: '#D97706',
      };
    }
    if (ev.primaryStatus === 'running_low') {
      return { label: 'Running Low', bg: '#FFF7ED', color: '#C2410C' };
    }
    return { label: 'Available', bg: '#ECFDF5', color: '#059669' };
  };

  if (!currentUser) {
    return (
      <View style={styles.root}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => setActiveTab('profile')}
            activeOpacity={0.7}
          >
            <Icon name="arrow-back" size={20} color="#0F172A" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>My Kitchen</Text>
            <Text style={styles.headerSub}>Login required to access household inventory</Text>
          </View>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <Icon name="lock-closed-outline" size={44} color="#059669" />
          <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A', marginTop: 12 }}>
            Login to Access My Kitchen
          </Text>
          <Text style={{ fontSize: 13, color: '#475569', textAlign: 'center', marginTop: 8, marginBottom: 18 }}>
            Your household pantry stock, expiry tracking, and leftover recipe matches are private customer records. Please log in or create an account to continue.
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#059669', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 26, marginBottom: 10 }}
            onPress={() => {
              setInitialLoginMode('customer');
              setAuthScreen('login');
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>Login</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, paddingVertical: 11, paddingHorizontal: 22 }}
            onPress={() => setAuthScreen('register')}
          >
            <Text style={{ color: '#065F46', fontWeight: '700', fontSize: 13.5 }}>Create Account</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{ marginTop: 12, paddingVertical: 6 }}
            onPress={() => setActiveTab('home')}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: '#64748B' }}>Continue Shopping</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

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
          <Text style={styles.headerTitle}>My Kitchen</Text>
          <Text style={styles.headerSub}>Track home stock, expiry & quick replenishment</Text>
        </View>
        <TouchableOpacity
          style={styles.addHeaderBtn}
          onPress={() => setAddModalOpen(true)}
          activeOpacity={0.8}
        >
          <Icon name="add" size={16} color="#FFFFFF" />
          <Text style={styles.addHeaderBtnText}>Add</Text>
        </TouchableOpacity>
      </View>

      {/* Consolidated Mode Switcher: Inventory vs Low Stock & Expiry Reminders */}
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' }}>
        {[
          { id: 'inventory' as const, label: `Inventory (${items.length})` },
          { id: 'expiry' as const, label: `Low Stock & Expiry (${summary.expiringSoonCount + summary.runningLowCount})` },
        ].map((t) => {
          const active = kitchenMode === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={{ flex: 1, paddingVertical: 8, borderRadius: 10, backgroundColor: active ? '#059669' : '#ECFDF5', borderWidth: 1, borderColor: active ? '#059669' : '#A7F3D0', alignItems: 'center' }}
              onPress={() => setKitchenMode(t.id)}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: active ? '#FFFFFF' : '#065F46' }}>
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
        {kitchenMode === 'expiry' ? (() => {
          const dash = buildExpiryDashboard({ items, liveProducts: products, windowOption: 7 });
          const expiryItems = [...dash.expired, ...dash.expiringSoon];
          return (
            <View style={{ gap: 10 }}>
              <View style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 12, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#065F46' }}>
                  Household Freshness &amp; Restock Overview
                </Text>
                <Text style={{ fontSize: 11.5, color: '#047857' }}>
                  Expired items ({dash.expired.length}) are never suggested for recipes. Expiring within 7 days: {dash.expiringSoon.length}.
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#059669', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}
                    onPress={() => setActiveTab('recommended-meals')}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#065F46' }}>Recipes &amp; Meals →</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#059669', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}
                    onPress={() => setActiveTab('buy-again')}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#FFFFFF' }}>Open Buy Again →</Text>
                  </TouchableOpacity>
                </View>
              </View>
              {expiryItems.length === 0 ? (
                <Text style={styles.emptySub}>No household items expiring within the next 7 days.</Text>
              ) : (
                expiryItems.map((entry) => (
                  <View key={entry.item.id} style={{ backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 3 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                      {entry.item.productName}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: entry.daysUntilExpiry !== null && entry.daysUntilExpiry < 0 ? '#DC2626' : '#B45309', fontWeight: '700' }}>
                      {entry.item.expiryDate ? `Expiry: ${entry.item.expiryDate}` : 'No expiry date'} • Qty: {entry.item.availableQuantity} {entry.item.unit}
                    </Text>
                  </View>
                ))
              )}
              <TouchableOpacity
                style={[styles.replenishBtn, { marginTop: 4 }]}
                onPress={() => setActiveTab('expiry-reminders')}
              >
                <Text style={styles.emptyCtaText}>Open Full Expiry Settings</Text>
              </TouchableOpacity>
            </View>
          );
        })() : (
        <>
        {/* Inventory Dashboard Metrics */}
        <View style={styles.metricsGrid}>
          {[
            { key: 'all' as StatusFilter, label: 'Total', count: summary.totalItems, color: '#0F172A' },
            { key: 'available' as StatusFilter, label: 'Available', count: summary.availableCount, color: '#059669' },
            { key: 'running_low' as StatusFilter, label: 'Low Stock', count: summary.runningLowCount, color: '#D97706' },
            { key: 'out_of_stock' as StatusFilter, label: 'Out', count: summary.outOfStockCount, color: '#DC2626' },
            { key: 'expiring_soon' as StatusFilter, label: 'Expiring', count: summary.expiringSoonCount, color: '#B45309' },
          ].map((m) => {
            const active = statusFilter === m.key;
            return (
              <TouchableOpacity
                key={m.key}
                style={[styles.metricTile, active && styles.metricTileActive]}
                onPress={() => setStatusFilter(m.key)}
                activeOpacity={0.75}
              >
                <Text style={[styles.metricNum, { color: m.color }]}>{m.count}</Text>
                <Text style={styles.metricLabel} numberOfLines={1}>
                  {m.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Action Strip: Replenish Low Stock + Shop by Budget */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.replenishBtn}
            onPress={handleOpenReplenish}
            activeOpacity={0.85}
          >
            <Icon name="cart-outline" size={16} color="#FFFFFF" />
            <Text style={styles.replenishBtnText}>
              Replenish Items ({replenishmentCandidates.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => setActiveTab('recommended-meals')}
            activeOpacity={0.8}
          >
            <Icon name="fast-food-outline" size={15} color="#059669" />
            <Text style={styles.secondaryActionText}>Cook What You Have</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => setActiveTab('expiry-reminders')}
            activeOpacity={0.8}
          >
            <Icon name="alarm-outline" size={15} color="#059669" />
            <Text style={styles.secondaryActionText}>Expiry</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => setActiveTab('buy-again')}
            activeOpacity={0.8}
          >
            <Icon name="refresh" size={15} color="#059669" />
            <Text style={styles.secondaryActionText}>Buy Again</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => setActiveTab('budget')}
            activeOpacity={0.8}
          >
            <Icon name="card-outline" size={15} color="#059669" />
            <Text style={styles.secondaryActionText}>Budget</Text>
          </TouchableOpacity>
        </View>

        {/* Search Bar */}
        <View style={styles.searchBox}>
          <Icon name="search" size={16} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search kitchen items, brands or storage..."
            placeholderTextColor="#94A3B8"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Icon name="close-circle" size={16} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>

        {/* Category Filter Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.catScroll}
        >
          <TouchableOpacity
            style={[styles.catPill, selectedCategory === 'all' && styles.catPillActive]}
            onPress={() => setSelectedCategory('all')}
          >
            <Text style={[styles.catPillText, selectedCategory === 'all' && styles.catPillTextActive]}>
              All Categories
            </Text>
          </TouchableOpacity>
          {KITCHEN_CATEGORIES.map((c) => {
            const active = selectedCategory === c.id;
            return (
              <TouchableOpacity
                key={c.id}
                style={[styles.catPill, active && styles.catPillActive]}
                onPress={() => setSelectedCategory(c.id)}
              >
                <Text style={[styles.catPillText, active && styles.catPillTextActive]}>
                  {c.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Inventory Items List */}
        {filteredItems.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="home-outline" size={34} color="#94A3B8" />
            <Text style={styles.emptyTitle}>
              {items.length === 0 ? 'Your Kitchen Inventory is Empty' : 'No matching kitchen items'}
            </Text>
            <Text style={styles.emptySub}>
              {items.length === 0
                ? 'Add groceries from QuickMart, import completed orders, or enter household items manually.'
                : 'Try clearing your search or category filter.'}
            </Text>
            <TouchableOpacity
              style={styles.emptyCtaBtn}
              onPress={() => setAddModalOpen(true)}
              activeOpacity={0.85}
            >
              <Icon name="add" size={16} color="#FFFFFF" />
              <Text style={styles.emptyCtaText}>Add First Product</Text>
            </TouchableOpacity>
          </View>
        ) : (
          filteredItems.map((item) => {
            const visual = getStatusVisual(item);
            const ev = evaluateInventoryStatus(item);
            return (
              <View key={item.id} style={styles.itemCard}>
                <View style={styles.itemTopRow}>
                  <Image
                    source={
                      item.productImage && !imgErrors[item.id]
                        ? resolveProductImageSource(item.productImage)
                        : { uri: DEFAULT_FALLBACK_IMAGE }
                    }
                    style={styles.itemImg}
                    onError={() => setImgErrors((prev) => ({ ...prev, [item.id]: true }))}
                  />
                  <View style={{ flex: 1 }}>
                    <View style={styles.nameBadgeRow}>
                      <Text style={styles.itemName} numberOfLines={1}>
                        {item.productName}
                      </Text>
                      <View style={[styles.statusBadge, { backgroundColor: visual.bg }]}>
                        <Text style={[styles.statusBadgeText, { color: visual.color }]}>
                          {visual.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.itemMeta}>
                      {item.storageLocation}
                      {item.brand ? ` • ${item.brand}` : ''}
                      {item.purchasedOutsideQuickMart ? ' • Outside Store' : ''}
                    </Text>
                    <Text style={styles.itemExpiryLine}>
                      {item.expiryDate
                        ? `Expiry: ${item.expiryDate}${ev.daysUntilExpiry !== null && ev.daysUntilExpiry >= 0 ? ` (${ev.daysUntilExpiry}d left)` : ''}`
                        : 'Expiry Unknown — tap Update Stock to add'}
                    </Text>
                  </View>
                </View>

                <View style={styles.itemFooterRow}>
                  <View style={styles.qtyInfo}>
                    <Text style={styles.qtyMain}>
                      {item.availableQuantity} {item.unit}
                    </Text>
                    <Text style={styles.qtySub}>Min: {item.minStockThreshold}</Text>
                  </View>

                  <View style={styles.itemControls}>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => handleAdjustStock(item, -1)}
                      activeOpacity={0.75}
                    >
                      <Icon name="remove" size={14} color="#059669" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => handleAdjustStock(item, 1)}
                      activeOpacity={0.75}
                    >
                      <Icon name="add" size={14} color="#059669" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.updateBtn}
                      onPress={() => openEditModal(item)}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.updateBtnText}>Update Stock</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            );
          })
        )}
        </>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* ADD / IMPORT PRODUCT MODAL */}
      <Modal visible={addModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add to My Kitchen</Text>
              <TouchableOpacity onPress={() => setAddModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>

            {/* 3 Mode Tabs */}
            <View style={styles.modeTabRow}>
              {[
                { id: 'catalog' as const, label: 'QuickMart' },
                { id: 'manual' as const, label: 'Manual' },
                { id: 'orders' as const, label: 'From Orders' },
              ].map((t) => (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.modeTab, addMode === t.id && styles.modeTabActive]}
                  onPress={() => setAddMode(t.id)}
                >
                  <Text style={[styles.modeTabText, addMode === t.id && styles.modeTabTextActive]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {addMode === 'catalog' && (
                <View style={{ gap: 8 }}>
                  <View style={styles.searchBox}>
                    <Icon name="search" size={15} color="#64748B" />
                    <TextInput
                      style={styles.searchInput}
                      value={catalogSearch}
                      onChangeText={setCatalogSearch}
                      placeholder="Search QuickMart catalogue..."
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                  {catalogMatches.map((p) => (
                    <View key={p.id} style={styles.catalogRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.catalogName} numberOfLines={1}>
                          {p.name}
                        </Text>
                        <Text style={styles.catalogSub}>
                          {p.weightOrSize} • ₹{p.price}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.smallAddBtn}
                        onPress={() => handleAddFromCatalog(p)}
                      >
                        <Text style={styles.smallAddBtnText}>+ Add</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {addMode === 'manual' && (
                <View style={{ gap: 10 }}>
                  <TextInput
                    style={styles.formInput}
                    value={manualName}
                    onChangeText={setManualName}
                    placeholder="Product Name (e.g. Toor Dal, Milk)*"
                    placeholderTextColor="#94A3B8"
                  />
                  <TextInput
                    style={styles.formInput}
                    value={manualBrand}
                    onChangeText={setManualBrand}
                    placeholder="Brand (optional)"
                    placeholderTextColor="#94A3B8"
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      style={[styles.formInput, { flex: 1 }]}
                      value={manualQty}
                      onChangeText={(t) => setManualQty(t.replace(/[^0-9.]/g, ''))}
                      keyboardType="numeric"
                      placeholder="Quantity"
                      placeholderTextColor="#94A3B8"
                    />
                    <TextInput
                      style={[styles.formInput, { flex: 1 }]}
                      value={manualMinThreshold}
                      onChangeText={(t) => setManualMinThreshold(t.replace(/[^0-9.]/g, ''))}
                      keyboardType="numeric"
                      placeholder="Min Alert Qty"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                  <Text style={styles.fieldLabel}>Unit</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {MEASUREMENT_UNITS.map((u) => (
                      <TouchableOpacity
                        key={u}
                        style={[styles.catPill, manualUnit === u && styles.catPillActive]}
                        onPress={() => setManualUnit(u)}
                      >
                        <Text style={[styles.catPillText, manualUnit === u && styles.catPillTextActive]}>
                          {u}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  <Text style={styles.fieldLabel}>Category</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {KITCHEN_CATEGORIES.map((c) => (
                      <TouchableOpacity
                        key={c.id}
                        style={[styles.catPill, manualCategory === c.id && styles.catPillActive]}
                        onPress={() => setManualCategory(c.id)}
                      >
                        <Text style={[styles.catPillText, manualCategory === c.id && styles.catPillTextActive]}>
                          {c.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  <Text style={styles.fieldLabel}>Storage Location</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {STORAGE_LOCATIONS.map((loc) => (
                      <TouchableOpacity
                        key={loc}
                        style={[styles.catPill, manualStorage === loc && styles.catPillActive]}
                        onPress={() => setManualStorage(loc)}
                      >
                        <Text style={[styles.catPillText, manualStorage === loc && styles.catPillTextActive]}>
                          {loc}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  <TextInput
                    style={styles.formInput}
                    value={manualExpiry}
                    onChangeText={setManualExpiry}
                    placeholder="Expiry Date YYYY-MM-DD (optional)"
                    placeholderTextColor="#94A3B8"
                  />
                  <TouchableOpacity
                    style={styles.primaryModalBtn}
                    onPress={handleAddManual}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.primaryModalBtnText}>Save to My Kitchen</Text>
                  </TouchableOpacity>
                </View>
              )}

              {addMode === 'orders' && (
                <View style={{ gap: 8 }}>
                  {orderImportCandidates.length === 0 ? (
                    <Text style={styles.emptySub}>
                      No completed orders found yet. Completed QuickMart orders appear here for one-tap import.
                    </Text>
                  ) : (
                    orderImportCandidates.map((cand) => (
                      <View key={`${cand.orderId}-${cand.productId}`} style={styles.catalogRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.catalogName} numberOfLines={1}>
                            {cand.productName}
                          </Text>
                          <Text style={styles.catalogSub}>
                            Qty: {cand.quantity} • Order #{cand.orderId} ({cand.orderDate})
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={[
                            styles.smallAddBtn,
                            cand.alreadyImported && { backgroundColor: '#E2E8F0' },
                          ]}
                          onPress={() => handleImportOrderItem(cand)}
                          disabled={cand.alreadyImported}
                        >
                          <Text
                            style={[
                              styles.smallAddBtnText,
                              cand.alreadyImported && { color: '#64748B' },
                            ]}
                          >
                            {cand.alreadyImported ? 'Imported' : 'Import'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* UPDATE STOCK MODAL */}
      <Modal visible={Boolean(editingItem)} animationType="fade" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                Update: {editingItem?.productName}
              </Text>
              <TouchableOpacity onPress={() => setEditingItem(null)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <View style={{ gap: 10 }}>
              <Text style={styles.fieldLabel}>Available Quantity ({editingItem?.unit})</Text>
              <TextInput
                style={styles.formInput}
                value={editAvailQty}
                onChangeText={(t) => setEditAvailQty(t.replace(/[^0-9.]/g, ''))}
                keyboardType="numeric"
              />
              <Text style={styles.fieldLabel}>Minimum Stock Alert Threshold</Text>
              <TextInput
                style={styles.formInput}
                value={editMinThreshold}
                onChangeText={(t) => setEditMinThreshold(t.replace(/[^0-9.]/g, ''))}
                keyboardType="numeric"
              />
              <Text style={styles.fieldLabel}>Expiry Date (YYYY-MM-DD, optional)</Text>
              <TextInput
                style={styles.formInput}
                value={editExpiry}
                onChangeText={setEditExpiry}
                placeholder="e.g. 2026-12-15"
                placeholderTextColor="#94A3B8"
              />
              <Text style={styles.fieldLabel}>Storage Location</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {STORAGE_LOCATIONS.map((loc) => (
                  <TouchableOpacity
                    key={loc}
                    style={[styles.catPill, editStorage === loc && styles.catPillActive]}
                    onPress={() => setEditStorage(loc)}
                  >
                    <Text style={[styles.catPillText, editStorage === loc && styles.catPillTextActive]}>
                      {loc}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                <TouchableOpacity
                  style={[styles.primaryModalBtn, { flex: 1 }]}
                  onPress={handleSaveEdit}
                >
                  <Text style={styles.primaryModalBtnText}>Save Changes</Text>
                </TouchableOpacity>
                {editingItem && (
                  <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={() => handleDeleteItem(editingItem)}
                  >
                    <Text style={styles.deleteBtnText}>Delete</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>
        </View>
      </Modal>

      {/* REPLENISH ITEMS MODAL */}
      <Modal visible={replenishModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Replenish Low-Stock Items</Text>
              <TouchableOpacity onPress={() => setReplenishModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 340 }}>
              {replenishmentCandidates.length === 0 ? (
                <Text style={styles.emptySub}>
                  All your kitchen items are well-stocked! Items at or below their minimum threshold appear here.
                </Text>
              ) : (
                replenishmentCandidates.map((cand) => {
                  const checked = selectedReplenishIds.includes(cand.inventoryItem.id);
                  return (
                    <TouchableOpacity
                      key={cand.inventoryItem.id}
                      style={styles.catalogRow}
                      onPress={() => {
                        if (!cand.matchedProduct) return;
                        setSelectedReplenishIds((prev) =>
                          prev.includes(cand.inventoryItem.id)
                            ? prev.filter((id) => id !== cand.inventoryItem.id)
                            : [...prev, cand.inventoryItem.id]
                        );
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.catalogName}>{cand.inventoryItem.productName}</Text>
                        <Text style={styles.catalogSub}>
                          {cand.matchedProduct
                            ? `Matched: ${cand.matchedProduct.name} • ₹${cand.matchedProduct.price}`
                            : 'No matching in-stock QuickMart product found'}
                        </Text>
                      </View>
                      {cand.matchedProduct && (
                        <Icon
                          name={checked ? 'checkmark-circle' : 'ellipse-outline'}
                          size={22}
                          color={checked ? '#059669' : '#94A3B8'}
                        />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
            {replenishmentCandidates.some((c) => c.matchedProduct) && (
              <TouchableOpacity
                style={[styles.primaryModalBtn, { marginTop: 12 }]}
                onPress={handleConfirmReplenishToCart}
              >
                <Text style={styles.primaryModalBtnText}>
                  Add Selected ({selectedReplenishIds.length}) to Cart
                </Text>
              </TouchableOpacity>
            )}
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
  addHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#059669',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  addHeaderBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  metricsGrid: { flexDirection: 'row', gap: 6 },
  metricTile: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  metricTileActive: {
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
  },
  metricNum: { fontSize: 16, fontWeight: '900' },
  metricLabel: { fontSize: 10, fontWeight: '700', color: '#64748B', marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 8 },
  replenishBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#059669',
    paddingVertical: 11,
    borderRadius: 12,
    gap: 6,
  },
  replenishBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 14,
    borderRadius: 12,
    gap: 5,
  },
  secondaryActionText: { color: '#059669', fontSize: 12.5, fontWeight: '800' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A', padding: 0 },
  catScroll: { gap: 6, paddingVertical: 2 },
  catPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  catPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  catPillText: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  catPillTextActive: { color: '#FFFFFF' },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 6,
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', textAlign: 'center' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  emptyCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#059669',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    gap: 6,
    marginTop: 8,
  },
  emptyCtaText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 10,
  },
  itemTopRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  itemImg: { width: 54, height: 54, borderRadius: 10, backgroundColor: '#F8FAFC' },
  nameBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  itemName: { fontSize: 14, fontWeight: '800', color: '#0F172A', flex: 1 },
  statusBadge: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 999 },
  statusBadgeText: { fontSize: 10, fontWeight: '800' },
  itemMeta: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  itemExpiryLine: { fontSize: 11, color: '#475569', marginTop: 2, fontWeight: '500' },
  itemFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  qtyInfo: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  qtyMain: { fontSize: 14, fontWeight: '900', color: '#0F172A' },
  qtySub: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  itemControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    justifyContent: 'center',
    alignItems: 'center',
  },
  updateBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  updateBtnText: { fontSize: 11.5, fontWeight: '700', color: '#0F172A' },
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
  modeTabRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  modeTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  modeTabActive: { backgroundColor: '#059669' },
  modeTabText: { fontSize: 12.5, fontWeight: '700', color: '#475569' },
  modeTabTextActive: { color: '#FFFFFF' },
  catalogRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 10,
  },
  catalogName: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  catalogSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  smallAddBtn: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  smallAddBtnText: { fontSize: 12, fontWeight: '800', color: '#059669' },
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
  fieldLabel: { fontSize: 11.5, fontWeight: '700', color: '#475569' },
  primaryModalBtn: {
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryModalBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  deleteBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteBtnText: { color: '#DC2626', fontSize: 13, fontWeight: '800' },
});
