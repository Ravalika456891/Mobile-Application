import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { Icon } from '../components/Icon';
import { QuantityControl } from '../components/QuantityControl';
import { useApp } from '../context/AppContext';
import {
  filterAndSortPersonalCare,
  getPersonalCareBrands,
  getPersonalCareDiscountPercent,
  PERSONAL_CARE_PRODUCTS,
  PERSONAL_CARE_SUBCATEGORIES,
  PersonalCareFilterState,
  PersonalCareProduct,
  PersonalCareSortOption,
  PersonalCareSubcategoryId,
} from '../data/personalCare';

const DEFAULT_FILTERS: PersonalCareFilterState = {
  subcategoryId: 'all',
  searchQuery: '',
  brand: 'all',
  maxPrice: null,
  minDiscount: 0,
  inStockOnly: false,
  sortBy: 'popularity',
};

const SORT_OPTIONS: { key: PersonalCareSortOption; label: string }[] = [
  { key: 'popularity', label: 'Popular' },
  { key: 'price-asc', label: 'Price: Low-High' },
  { key: 'price-desc', label: 'Price: High-Low' },
  { key: 'discount-desc', label: 'Top Discount' },
];

export const PersonalCareScreen: React.FC = () => {
  const {
    addToCart,
    removeFromCart,
    getItemQuantity,
    toggleWishlist,
    isInWishlist,
    setActiveTab,
    showToast,
  } = useApp();

  const [filters, setFilters] = useState<PersonalCareFilterState>(DEFAULT_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [loadingSubcat, setLoadingSubcat] = useState(false);
  const [detailProduct, setDetailProduct] = useState<PersonalCareProduct | null>(null);

  // 250ms debounced search
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((prev) => ({ ...prev, searchQuery: searchInput }));
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const brands = useMemo(() => {
    const scoped =
      filters.subcategoryId === 'all'
        ? PERSONAL_CARE_PRODUCTS
        : PERSONAL_CARE_PRODUCTS.filter((p) => p.subcategoryId === filters.subcategoryId);
    return getPersonalCareBrands(scoped);
  }, [filters.subcategoryId]);

  const filteredProducts = useMemo(
    () => filterAndSortPersonalCare(PERSONAL_CARE_PRODUCTS, filters),
    [filters]
  );

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.brand !== 'all') n++;
    if (filters.maxPrice !== null) n++;
    if (filters.minDiscount > 0) n++;
    if (filters.inStockOnly) n++;
    return n;
  }, [filters]);

  const handleSelectSubcategory = (subId: PersonalCareSubcategoryId | 'all') => {
    setLoadingSubcat(true);
    setFilters((prev) => ({ ...prev, subcategoryId: subId, brand: 'all' }));
    setTimeout(() => setLoadingSubcat(false), 120);
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setFilters(DEFAULT_FILTERS);
  };

  const handleAddProduct = (prod: PersonalCareProduct) => {
    if (!prod.inStock || prod.stockCount <= 0) {
      showToast(`${prod.name} is currently out of stock.`);
      return;
    }
    const currentQty = getItemQuantity(prod.id);
    if (currentQty >= prod.stockCount) {
      showToast(`Only ${prod.stockCount} unit(s) available in stock.`);
      return;
    }
    addToCart(prod);
  };

  const selectedSubcatMeta = PERSONAL_CARE_SUBCATEGORIES.find(
    (s) => s.id === filters.subcategoryId
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Top Bar: Back to Categories + Title */}
      <View style={styles.topRow}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('categories')}
          activeOpacity={0.75}
        >
          <Icon name="arrow-back" size={18} color="#059669" />
          <Text style={styles.backText}>Categories</Text>
        </TouchableOpacity>
        <View style={styles.countPill}>
          <Text style={styles.countPillText}>{filteredProducts.length} Items</Text>
        </View>
      </View>

      <Text style={styles.screenTitle}>Personal Care</Text>
      <Text style={styles.screenSubtitle}>
        {selectedSubcatMeta
          ? selectedSubcatMeta.description
          : 'Bath & Body, Hair, Oral, Skin, Fragrances, Men’s Grooming, Feminine & Personal Hygiene'}
      </Text>

      {/* Search + Filter Toggle */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Icon name="search" size={17} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search soaps, shampoo, toothpaste, sunscreen..."
            placeholderTextColor="#94A3B8"
          />
          {searchInput.length > 0 && (
            <TouchableOpacity onPress={() => setSearchInput('')}>
              <Icon name="close-circle" size={17} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          style={[styles.filterBtn, (showFilters || activeFilterCount > 0) && styles.filterBtnActive]}
          onPress={() => setShowFilters((v) => !v)}
        >
          <Text
            style={[
              styles.filterBtnText,
              (showFilters || activeFilterCount > 0) && styles.filterBtnTextActive,
            ]}
          >
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Image-Based 8 Subcategory Cards */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.subcatScroll}>
        <TouchableOpacity
          style={[
            styles.subcatCard,
            filters.subcategoryId === 'all' && styles.subcatCardActive,
          ]}
          onPress={() => handleSelectSubcategory('all')}
          activeOpacity={0.85}
        >
          <View style={[styles.subcatAllCircle, { backgroundColor: '#ECFDF5' }]}>
            <Icon name="sparkles" size={24} color="#059669" />
          </View>
          <Text
            style={[
              styles.subcatName,
              filters.subcategoryId === 'all' && styles.subcatNameActive,
            ]}
            numberOfLines={2}
          >
            All Personal Care
          </Text>
          <Text style={styles.subcatCount}>{PERSONAL_CARE_PRODUCTS.length} items</Text>
        </TouchableOpacity>

        {PERSONAL_CARE_SUBCATEGORIES.map((sub) => {
          const active = filters.subcategoryId === sub.id;
          const subCount = PERSONAL_CARE_PRODUCTS.filter((p) => p.subcategoryId === sub.id).length;
          return (
            <TouchableOpacity
              key={sub.id}
              style={[styles.subcatCard, active && styles.subcatCardActive]}
              onPress={() => handleSelectSubcategory(sub.id)}
              activeOpacity={0.85}
            >
              <Image source={{ uri: sub.image }} style={styles.subcatImg} />
              <Text
                style={[styles.subcatName, active && styles.subcatNameActive]}
                numberOfLines={2}
              >
                {sub.name}
              </Text>
              <Text style={styles.subcatCount}>{subCount} items</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Expandable Filter Panel (Brand, Price, Discount, Availability) */}
      {showFilters && (
        <View style={styles.filterPanel}>
          <View style={styles.filterHeaderRow}>
            <Text style={styles.filterSectionLabel}>Filter Products</Text>
            <TouchableOpacity onPress={handleResetFilters}>
              <Text style={styles.resetText}>Reset All</Text>
            </TouchableOpacity>
          </View>

          {/* Price Filter */}
          <Text style={styles.filterLabel}>Max Price</Text>
          <View style={styles.chipRow}>
            {[
              { label: 'Any Price', val: null },
              { label: 'Under ₹150', val: 150 },
              { label: 'Under ₹250', val: 250 },
              { label: 'Under ₹500', val: 500 },
            ].map((opt) => {
              const active = filters.maxPrice === opt.val;
              return (
                <TouchableOpacity
                  key={opt.label}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setFilters((prev) => ({ ...prev, maxPrice: opt.val }))}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Discount Filter */}
          <Text style={styles.filterLabel}>Minimum Discount</Text>
          <View style={styles.chipRow}>
            {[0, 10, 15, 20].map((d) => {
              const active = filters.minDiscount === d;
              return (
                <TouchableOpacity
                  key={d}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setFilters((prev) => ({ ...prev, minDiscount: d }))}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {d === 0 ? 'All' : `${d}%+ OFF`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Availability Filter */}
          <Text style={styles.filterLabel}>Availability</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              style={[styles.chip, filters.inStockOnly && styles.chipActive]}
              onPress={() =>
                setFilters((prev) => ({ ...prev, inStockOnly: !prev.inStockOnly }))
              }
            >
              <Text style={[styles.chipText, filters.inStockOnly && styles.chipTextActive]}>
                In Stock Only
              </Text>
            </TouchableOpacity>
          </View>

          {/* Brand Filter */}
          <Text style={styles.filterLabel}>Brand</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.chipRow}>
              <TouchableOpacity
                style={[styles.chip, filters.brand === 'all' && styles.chipActive]}
                onPress={() => setFilters((prev) => ({ ...prev, brand: 'all' }))}
              >
                <Text style={[styles.chipText, filters.brand === 'all' && styles.chipTextActive]}>
                  All Brands
                </Text>
              </TouchableOpacity>
              {brands.map((b) => {
                const active = filters.brand === b;
                return (
                  <TouchableOpacity
                    key={b}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setFilters((prev) => ({ ...prev, brand: b }))}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{b}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>
      )}

      {/* Sort Row */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.sortScroll}>
        {SORT_OPTIONS.map((opt) => {
          const active = filters.sortBy === opt.key;
          return (
            <TouchableOpacity
              key={opt.key}
              style={[styles.sortPill, active && styles.sortPillActive]}
              onPress={() => setFilters((prev) => ({ ...prev, sortBy: opt.key }))}
            >
              <Text style={[styles.sortPillText, active && styles.sortPillTextActive]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Loading Indicator */}
      {loadingSubcat ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color="#059669" />
          <Text style={styles.loadingText}>Loading Personal Care products...</Text>
        </View>
      ) : filteredProducts.length === 0 ? (
        /* Empty State */
        <View style={styles.emptyBox}>
          <Icon name="search" size={32} color="#94A3B8" />
          <Text style={styles.emptyTitle}>No matching Personal Care items</Text>
          <Text style={styles.emptySub}>
            Try clearing a brand, price, or discount filter to view more products.
          </Text>
          <TouchableOpacity style={styles.emptyResetBtn} onPress={handleResetFilters}>
            <Text style={styles.emptyResetText}>Reset All Filters</Text>
          </TouchableOpacity>
        </View>
      ) : (
        /* 2-Column Blinkit/Zepto Product Grid */
        <View style={styles.productGrid}>
          {filteredProducts.map((item) => {
            const qty = getItemQuantity(item.id);
            const discount = getPersonalCareDiscountPercent(item);
            const fav = isInWishlist(item.id);
            const outOfStock = !item.inStock || item.stockCount <= 0;

            return (
              <TouchableOpacity
                key={item.id}
                style={[styles.productCard, outOfStock && styles.productCardOos]}
                onPress={() => setDetailProduct(item)}
                activeOpacity={0.9}
              >
                <View style={styles.imgWrap}>
                  <Image
                    source={{ uri: item.image }}
                    style={[styles.prodImg, outOfStock && { opacity: 0.5 }]}
                  />
                  {discount > 0 && (
                    <View style={styles.discountBadge}>
                      <Text style={styles.discountBadgeText}>{discount}% OFF</Text>
                    </View>
                  )}
                  <TouchableOpacity
                    style={styles.wishlistBtn}
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      toggleWishlist(item.id);
                    }}
                  >
                    <Icon
                      name={fav ? 'heart' : 'heart-outline'}
                      size={16}
                      color={fav ? '#EF4444' : '#64748B'}
                    />
                  </TouchableOpacity>
                </View>

                <Text style={styles.brandText} numberOfLines={1}>
                  {item.brand}
                </Text>
                <Text style={styles.prodName} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.packText}>{item.weightOrSize}</Text>

                {/* Stock availability badge */}
                <Text
                  style={[
                    styles.stockLabel,
                    outOfStock
                      ? styles.stockOos
                      : item.stockCount <= 10
                      ? styles.stockLow
                      : styles.stockOk,
                  ]}
                >
                  {outOfStock
                    ? 'Out of Stock'
                    : item.stockCount <= 10
                    ? `Only ${item.stockCount} left`
                    : 'In Stock'}
                </Text>

                {/* Price & Cart Controls */}
                <View style={styles.cardBottomRow}>
                  <View>
                    <Text style={styles.sellingPrice}>₹{item.price}</Text>
                    {item.originalPrice && item.originalPrice > item.price && (
                      <Text style={styles.mrpText}>₹{item.originalPrice}</Text>
                    )}
                  </View>

                  <QuantityControl product={item} size="sm" />
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Detailed Product Modal (Description, Ingredients, Usage, Expiry) */}
      <Modal
        visible={Boolean(detailProduct)}
        animationType="slide"
        transparent
        onRequestClose={() => setDetailProduct(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            {detailProduct && (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.modalTop}>
                  <Text style={styles.modalBrand}>{detailProduct.brand}</Text>
                  <TouchableOpacity onPress={() => setDetailProduct(null)}>
                    <Icon name="close" size={22} color="#334155" />
                  </TouchableOpacity>
                </View>

                <Image source={{ uri: detailProduct.image }} style={styles.modalImg} />

                <Text style={styles.modalName}>{detailProduct.name}</Text>
                <Text style={styles.modalPack}>
                  {detailProduct.subcategory} • {detailProduct.weightOrSize}
                </Text>

                <View style={styles.modalPriceRow}>
                  <Text style={styles.modalPrice}>₹{detailProduct.price}</Text>
                  {detailProduct.originalPrice && detailProduct.originalPrice > detailProduct.price && (
                    <Text style={styles.modalMrp}>MRP ₹{detailProduct.originalPrice}</Text>
                  )}
                  {getPersonalCareDiscountPercent(detailProduct) > 0 && (
                    <View style={styles.modalDiscountPill}>
                      <Text style={styles.modalDiscountText}>
                        {getPersonalCareDiscountPercent(detailProduct)}% OFF
                      </Text>
                    </View>
                  )}
                </View>

                <Text style={styles.modalSectionHead}>Description</Text>
                <Text style={styles.modalBody}>{detailProduct.description}</Text>

                <Text style={styles.modalSectionHead}>Key Ingredients</Text>
                <Text style={styles.modalBody}>{detailProduct.ingredients}</Text>

                <Text style={styles.modalSectionHead}>Usage Instructions</Text>
                <Text style={styles.modalBody}>{detailProduct.usageInstructions}</Text>

                <Text style={styles.modalSectionHead}>Expiry &amp; Shelf Life</Text>
                <Text style={styles.modalBody}>{detailProduct.expiryInfo}</Text>

                <View style={styles.modalFooter}>
                  <TouchableOpacity
                    style={styles.modalWishBtn}
                    onPress={() => toggleWishlist(detailProduct.id)}
                  >
                    <Icon
                      name={isInWishlist(detailProduct.id) ? 'heart' : 'heart-outline'}
                      size={20}
                      color={isInWishlist(detailProduct.id) ? '#EF4444' : '#475569'}
                    />
                  </TouchableOpacity>

                  <QuantityControl product={detailProduct} size="lg" showLabel />
                </View>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 14, paddingBottom: 110 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  backText: { fontSize: 13, fontWeight: '700', color: '#059669' },
  countPill: { backgroundColor: '#ECFDF5', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  countPillText: { fontSize: 11, fontWeight: '800', color: '#047857' },
  screenTitle: { fontSize: 22, fontWeight: '900', color: '#0F172A' },
  screenSubtitle: { fontSize: 12, color: '#64748B', marginTop: 2, marginBottom: 12, lineHeight: 17 },
  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 10,
    height: 42,
  },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A' },
  filterBtn: {
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  filterBtnActive: { backgroundColor: '#059669', borderColor: '#059669' },
  filterBtnText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  filterBtnTextActive: { color: '#FFFFFF' },
  subcatScroll: { marginBottom: 12 },
  subcatCard: {
    width: 96,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    padding: 8,
    marginRight: 8,
    alignItems: 'center',
  },
  subcatCardActive: { borderColor: '#059669', backgroundColor: '#ECFDF5' },
  subcatImg: { width: 58, height: 58, borderRadius: 12, marginBottom: 6, backgroundColor: '#F1F5F9' },
  subcatAllCircle: {
    width: 58,
    height: 58,
    borderRadius: 12,
    marginBottom: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subcatName: { fontSize: 11, fontWeight: '700', color: '#1E293B', textAlign: 'center', minHeight: 28 },
  subcatNameActive: { color: '#065F46' },
  subcatCount: { fontSize: 10, color: '#64748B', marginTop: 2 },
  filterPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 12,
  },
  filterHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  filterSectionLabel: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  resetText: { fontSize: 12, fontWeight: '700', color: '#DC2626' },
  filterLabel: { fontSize: 11, fontWeight: '700', color: '#475569', marginTop: 8, marginBottom: 5 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#F8FAFC',
  },
  chipActive: { backgroundColor: '#059669', borderColor: '#059669' },
  chipText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  chipTextActive: { color: '#FFFFFF' },
  sortScroll: { marginBottom: 12 },
  sortPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  sortPillActive: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  sortPillText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  sortPillTextActive: { color: '#FFFFFF' },
  loadingBox: { paddingVertical: 40, alignItems: 'center', gap: 8 },
  loadingText: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center' },
  emptyResetBtn: { backgroundColor: '#059669', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10, marginTop: 4 },
  emptyResetText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  productCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginBottom: 12,
  },
  productCardOos: { backgroundColor: '#F8FAFC' },
  imgWrap: { position: 'relative', marginBottom: 8 },
  prodImg: { width: '100%', height: 112, borderRadius: 12, backgroundColor: '#F1F5F9' },
  discountBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: '#DC2626',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  discountBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  wishlistBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: { fontSize: 10, fontWeight: '800', color: '#059669', textTransform: 'uppercase' },
  prodName: { fontSize: 12, fontWeight: '800', color: '#0F172A', marginTop: 2, minHeight: 32 },
  packText: { fontSize: 11, color: '#64748B', marginTop: 2 },
  stockLabel: { fontSize: 10, fontWeight: '700', marginTop: 4 },
  stockOk: { color: '#059669' },
  stockLow: { color: '#D97706' },
  stockOos: { color: '#DC2626' },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginTop: 8,
  },
  sellingPrice: { fontSize: 15, fontWeight: '900', color: '#0F172A' },
  mrpText: { fontSize: 11, color: '#94A3B8', textDecorationLine: 'line-through' },
  addBtn: {
    borderWidth: 1.5,
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 8,
  },
  addBtnText: { color: '#059669', fontSize: 12, fontWeight: '900' },
  oosBtn: {
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  oosBtnText: { color: '#64748B', fontSize: 11, fontWeight: '700' },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#059669',
    borderRadius: 8,
    overflow: 'hidden',
  },
  stepBtn: { paddingHorizontal: 9, paddingVertical: 5 },
  stepBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  stepQty: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', paddingHorizontal: 4 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, maxHeight: '88%' },
  modalTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  modalBrand: { fontSize: 12, fontWeight: '800', color: '#059669', textTransform: 'uppercase' },
  modalImg: { width: '100%', height: 180, borderRadius: 14, backgroundColor: '#F1F5F9', marginBottom: 12 },
  modalName: { fontSize: 18, fontWeight: '900', color: '#0F172A' },
  modalPack: { fontSize: 12, color: '#64748B', marginTop: 3 },
  modalPriceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, marginBottom: 8 },
  modalPrice: { fontSize: 20, fontWeight: '900', color: '#0F172A' },
  modalMrp: { fontSize: 13, color: '#94A3B8', textDecorationLine: 'line-through' },
  modalDiscountPill: { backgroundColor: '#FEE2E2', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  modalDiscountText: { fontSize: 11, fontWeight: '800', color: '#DC2626' },
  modalSectionHead: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 10, marginBottom: 3 },
  modalBody: { fontSize: 12, color: '#334155', lineHeight: 18 },
  modalFooter: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  modalWishBtn: {
    width: 46,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCtaBtn: {
    flex: 1,
    backgroundColor: '#059669',
    height: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCtaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  modalStepperWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#059669',
    height: 46,
    borderRadius: 12,
    paddingHorizontal: 14,
  },
  modalStepBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  modalStepText: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  modalStepQty: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
