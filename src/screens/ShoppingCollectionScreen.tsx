import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { ProductCard } from '../components/ProductCard';
import { useApp } from '../context/AppContext';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { formatPaise, toPaise } from '../services/billingService';
import { saveScannedListDB } from '../services/database';
import {
  buildCollectionTemplates,
  getCollectionById,
  getOfficeReorderSuggestions,
  getProductsForCollection,
} from '../services/shoppingCollectionsService';

const PRICE_FILTERS = [
  { id: 'all', label: 'All Prices', maxPrice: null },
  { id: 'p100', label: 'Under ₹100', maxPrice: 100 },
  { id: 'p250', label: 'Under ₹250', maxPrice: 250 },
  { id: 'p500', label: 'Under ₹500', maxPrice: 500 },
];

export const ShoppingCollectionScreen: React.FC = () => {
  const { productCardWidth: cardWidth } = useResponsiveLayout();
  const {
    currentUser,
    activeCollectionId,
    setActiveCollectionId,
    products,
    ordersList,
    addToCart,
    addMultipleToCart,
    openAddressModal,
    setActiveTab,
    showToast,
  } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const collection = getCollectionById(activeCollectionId) || getCollectionById('campus-essentials')!;
  const isCampus = collection.collectionId === 'campus-essentials';

  const [subTab, setSubTab] = useState<'browse' | 'templates'>('browse');
  const [selectedSubId, setSelectedSubId] = useState<string>('all');
  const [priceCap, setPriceCap] = useState<number | null>(null);
  const [inStockOnly, setInStockOnly] = useState<boolean>(true);
  const [searchText, setSearchText] = useState<string>('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [templateQuantities, setTemplateQuantities] = useState<Record<string, number>>({});

  const filteredProducts = useMemo(
    () =>
      getProductsForCollection({
        collectionId: collection.collectionId,
        products,
        subCollectionId: selectedSubId,
        maxPriceRupees: priceCap,
        inStockOnly,
        searchQuery: searchText,
      }),
    [collection.collectionId, products, selectedSubId, priceCap, inStockOnly, searchText]
  );

  const templates = useMemo(
    () => buildCollectionTemplates(isCampus ? 'campus-essentials' : 'office-essentials', products),
    [isCampus, products]
  );

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0] || null,
    [templates, selectedTemplateId]
  );

  const officeReorders = useMemo(
    () => (isCampus ? [] : getOfficeReorderSuggestions(ordersList, products)),
    [isCampus, ordersList, products]
  );

  const getQtyForTplItem = (tplId: string, prodId: string, baseQty: number) => {
    const key = `${tplId}_${prodId}`;
    return templateQuantities[key] !== undefined ? templateQuantities[key] : baseQty;
  };

  const adjustTplQty = (tplId: string, prodId: string, baseQty: number, delta: number) => {
    const key = `${tplId}_${prodId}`;
    const cur = getQtyForTplItem(tplId, prodId, baseQty);
    const next = Math.max(0, Math.min(20, cur + delta));
    setTemplateQuantities((prev) => ({ ...prev, [key]: next }));
  };

  const handleConfirmAddTemplateToCart = () => {
    if (!activeTemplate) return;
    const chosen = activeTemplate.items
      .map((it) => ({
        ...it,
        qty: getQtyForTplItem(activeTemplate.id, it.product.id, it.quantity),
      }))
      .filter((x) => x.qty > 0 && x.product.inStock);

    if (chosen.length === 0) {
      showToast('Select at least one item with quantity > 0');
      return;
    }

    const totalPaise = chosen.reduce(
      (sum, x) => sum + toPaise(x.product.price) * x.qty,
      0
    );

    Alert.alert(
      `Add ${activeTemplate.title}?`,
      `Confirm adding ${chosen.length} customized item(s) (${formatPaise(totalPaise)}) to your existing QuickMart Cart?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm & Add',
          onPress: () => {
            chosen.forEach((x) => {
              addMultipleToCart(x.product, x.qty, undefined, { silent: true });
            });
            showToast(`Added ${chosen.length} template item(s) to cart`);
          },
        },
      ]
    );
  };

  const handleSaveTemplateAsList = async () => {
    if (!activeTemplate) return;
    const chosen = activeTemplate.items
      .map((it) => ({
        ...it,
        qty: getQtyForTplItem(activeTemplate.id, it.product.id, it.quantity),
      }))
      .filter((x) => x.qty > 0);
    if (chosen.length === 0) {
      showToast('No items selected to save');
      return;
    }
    await saveScannedListDB(customerKey, {
      title: activeTemplate.title,
      rawText: chosen.map((c) => `${c.qty} ${c.product.name}`).join('\n'),
      matchedItems: chosen.map((c) => ({
        productId: c.product.id,
        productName: c.product.name,
        quantity: c.qty,
        price: c.product.price,
      })),
      unmatchedItems: [],
    });
    showToast(`Saved "${activeTemplate.title}" to Voice & Scan Lists`);
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => setActiveTab('categories')}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#065F46" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>{collection.collectionName}</Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {isCampus ? 'Student & hostel shopping' : 'Workplace pantry, stationery & supplies'}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.switchPill}
          onPress={() => {
            setActiveCollectionId(isCampus ? 'office-essentials' : 'campus-essentials');
            setSelectedSubId('all');
            setPriceCap(null);
            setSearchText('');
          }}
        >
          <Text style={styles.switchPillText}>{isCampus ? 'Office →' : 'Campus →'}</Text>
        </TouchableOpacity>
      </View>

      {/* Quick Integration Bar */}
      <View style={styles.quickActionRow}>
        <TouchableOpacity
          style={styles.quickBtn}
          onPress={() => openAddressModal('list')}
        >
          <Icon name="location-outline" size={14} color="#065F46" />
          <Text style={styles.quickBtnText}>
            {isCampus ? 'Hostel Address' : 'Work Address'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.quickBtn}
          onPress={() => setActiveTab('budget')}
        >
          <Icon name="card-outline" size={14} color="#065F46" />
          <Text style={styles.quickBtnText}>Budget Planner</Text>
        </TouchableOpacity>
        {!isCampus && (
          <TouchableOpacity
            style={styles.quickBtn}
            onPress={() => setActiveTab('subscriptions')}
          >
            <Icon name="refresh" size={14} color="#065F46" />
            <Text style={styles.quickBtnText}>Subscriptions</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Sub-Tabs */}
      <View style={styles.tabBar}>
        {[
          { id: 'browse' as const, label: 'Browse Products' },
          { id: 'templates' as const, label: 'Templates & Lists' },
        ].map((t) => {
          const active = subTab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={[styles.tabPill, active && styles.tabPillActive]}
              onPress={() => setSubTab(t.id)}
            >
              <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                {t.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Honest Scope Notice */}
        <View style={styles.noticeBox}>
          <Icon name="shield-checkmark-outline" size={15} color="#065F46" />
          <Text style={styles.noticeText}>
            {isCampus
              ? 'Uses unified QuickMart catalogue prices & shared Cart. No student ID collected or unapproved student-only discounts claimed.'
              : 'Uses unified QuickMart catalogue & your single Cart. No corporate credit accounts or separate business billing enabled.'}
          </Text>
        </View>

        {subTab === 'browse' ? (
          <>
            {/* Search & Filters */}
            <View style={styles.filterCard}>
              <View style={styles.searchBar}>
                <Icon name="search" size={16} color="#64748B" />
                <TextInput
                  style={styles.searchInput}
                  placeholder={`Search in ${collection.collectionName}...`}
                  placeholderTextColor="#9CA3AF"
                  value={searchText}
                  onChangeText={setSearchText}
                />
                {searchText.length > 0 && (
                  <TouchableOpacity onPress={() => setSearchText('')}>
                    <Icon name="close-circle" size={16} color="#9CA3AF" />
                  </TouchableOpacity>
                )}
              </View>

              {/* 8 Sub-Collections */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                <TouchableOpacity
                  style={[styles.chip, selectedSubId === 'all' && styles.chipActive]}
                  onPress={() => setSelectedSubId('all')}
                >
                  <Text style={[styles.chipText, selectedSubId === 'all' && styles.chipTextActive]}>
                    All ({collection.subCollections.length})
                  </Text>
                </TouchableOpacity>
                {collection.subCollections.map((sc) => {
                  const active = selectedSubId === sc.id;
                  return (
                    <TouchableOpacity
                      key={sc.id}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setSelectedSubId(sc.id)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {sc.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Price & Availability Filters */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {PRICE_FILTERS.map((pf) => {
                  const active = priceCap === pf.maxPrice;
                  return (
                    <TouchableOpacity
                      key={pf.id}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setPriceCap(pf.maxPrice)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {pf.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  style={[styles.chip, inStockOnly && styles.chipActive]}
                  onPress={() => setInStockOnly((v) => !v)}
                >
                  <Text style={[styles.chipText, inStockOnly && styles.chipTextActive]}>
                    In Stock Only
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            </View>

            {/* Office Buy Again Integration */}
            {!isCampus && officeReorders.length > 0 && (
              <View style={styles.reorderStrip}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>Office Buy Again ({officeReorders.length})</Text>
                  <TouchableOpacity onPress={() => setActiveTab('buy-again')}>
                    <Text style={styles.linkText}>Open Buy Again →</Text>
                  </TouchableOpacity>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                  {officeReorders.map((p) => (
                    <TouchableOpacity
                      key={p.id}
                      style={styles.reorderChip}
                      onPress={() => {
                        addToCart(p);
                      }}
                    >
                      <Text style={styles.reorderChipText} numberOfLines={1}>
                        + {p.name} (₹{p.price})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* Product Grid Reusing Existing ProductCard */}
            {filteredProducts.length === 0 ? (
              <View style={styles.emptyBox}>
                <Icon name="search-outline" size={28} color="#9CA3AF" />
                <Text style={styles.emptyTitle}>No products match these filters</Text>
                <TouchableOpacity
                  style={styles.resetBtn}
                  onPress={() => {
                    setSelectedSubId('all');
                    setPriceCap(null);
                    setInStockOnly(false);
                    setSearchText('');
                  }}
                >
                  <Text style={styles.resetBtnText}>Reset Collection Filters</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.grid}>
                {filteredProducts.slice(0, 30).map((product) => (
                  <ProductCard key={product.id} product={product} customWidth={cardWidth} />
                ))}
              </View>
            )}
          </>
        ) : (
          /* TEMPLATES & LISTS TAB */
          <View style={{ gap: 10 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {templates.map((t) => {
                const active = activeTemplate?.id === t.id;
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setSelectedTemplateId(t.id)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {t.title}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {activeTemplate && (
              <View style={styles.templateCard}>
                <Text style={styles.templateTitle}>{activeTemplate.title}</Text>
                <Text style={styles.templateDesc}>{activeTemplate.description}</Text>

                {activeTemplate.items.map((it) => {
                  const qty = getQtyForTplItem(activeTemplate.id, it.product.id, it.quantity);
                  return (
                    <View key={it.product.id} style={styles.tplRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tplName} numberOfLines={1}>
                          {it.product.name}
                        </Text>
                        <Text style={styles.tplMeta}>
                          ₹{it.product.price} • {it.product.weightOrSize}
                          {it.unitLabel ? ` (${it.unitLabel})` : ''}
                        </Text>
                      </View>
                      <View style={styles.qtyControl}>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => adjustTplQty(activeTemplate.id, it.product.id, it.quantity, -1)}
                        >
                          <Icon name="remove" size={14} color="#059669" />
                        </TouchableOpacity>
                        <Text style={styles.qtyVal}>{qty}</Text>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => adjustTplQty(activeTemplate.id, it.product.id, it.quantity, 1)}
                        >
                          <Icon name="add" size={14} color="#059669" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}

                <View style={styles.tplFooter}>
                  <Text style={styles.tplTotalText}>
                    Est. Selected:{' '}
                    {formatPaise(
                      activeTemplate.items.reduce(
                        (sum, it) =>
                          sum +
                          toPaise(it.product.price) *
                            getQtyForTplItem(activeTemplate.id, it.product.id, it.quantity),
                        0
                      )
                    )}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                    <TouchableOpacity
                      style={[styles.secondaryOutlineBtn, { flex: 1 }]}
                      onPress={handleSaveTemplateAsList}
                    >
                      <Text style={styles.secondaryOutlineText}>Save as Reusable List</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1 }]}
                      onPress={handleConfirmAddTemplateToCart}
                    >
                      <Text style={styles.primaryBtnText}>Review &amp; Add to Cart</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            )}
          </View>
        )}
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
  switchPill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  switchPillText: { fontSize: 11.5, fontWeight: '800', color: '#065F46' },
  quickActionRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  quickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  quickBtnText: { fontSize: 11, fontWeight: '700', color: '#065F46' },
  tabBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  tabPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  tabPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  tabPillText: { fontSize: 12, fontWeight: '700', color: '#065F46' },
  tabPillTextActive: { color: '#FFFFFF' },
  scrollContent: { padding: 14, paddingBottom: 36, gap: 10 },
  noticeBox: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    padding: 10,
  },
  noticeText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 15 },
  filterCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
  },
  searchInput: { flex: 1, fontSize: 12.5, color: '#0F172A', paddingVertical: 0 },
  chipsRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  chip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  chipActive: { backgroundColor: '#059669', borderColor: '#059669' },
  chipText: { fontSize: 11.5, fontWeight: '600', color: '#334155' },
  chipTextActive: { color: '#FFFFFF', fontWeight: '700' },
  reorderStrip: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 6,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontSize: 12.5, fontWeight: '800', color: '#065F46' },
  linkText: { fontSize: 11.5, fontWeight: '700', color: '#059669' },
  reorderChip: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  reorderChipText: { fontSize: 11.5, fontWeight: '700', color: '#065F46', maxWidth: 180 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  emptyTitle: { fontSize: 13.5, fontWeight: '800', color: '#334155' },
  resetBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  resetBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  templateCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  templateTitle: { fontSize: 14, fontWeight: '800', color: '#065F46' },
  templateDesc: { fontSize: 11.5, color: '#64748B' },
  tplRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  tplName: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  tplMeta: { fontSize: 11, color: '#64748B' },
  qtyControl: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyVal: { fontSize: 13, fontWeight: '800', color: '#0F172A', minWidth: 18, textAlign: 'center' },
  tplFooter: {
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingTop: 10,
    marginTop: 4,
  },
  tplTotalText: { fontSize: 13, fontWeight: '800', color: '#065F46' },
  primaryBtn: {
    backgroundColor: '#059669',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  secondaryOutlineBtn: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#059669',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryOutlineText: { color: '#065F46', fontSize: 12, fontWeight: '700' },
});
