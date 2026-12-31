import React, { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Image,
  TextInput,
  LayoutChangeEvent,
  ActivityIndicator,
  Keyboard,
} from 'react-native';
import { Icon } from '../components/Icon';
import { ProductCard } from '../components/ProductCard';
import { useApp } from '../context/AppContext';
import {
  CATEGORY_GRID_GAP,
  MAX_CONTENT_WIDTH,
  computeCategoryGridLayout,
  useResponsiveLayout,
} from '../hooks/useResponsiveLayout';
import { HEALTHCARE_CATEGORIES, SAMPLE_MEDICINES } from '../data/samplePharmacyData';
import {
  MASTER_80_CATEGORIES,
  MASTER_DEPARTMENTS,
  MASTER_PROMO_BANNERS,
  MasterCategory80,
  MasterDepartmentId,
} from '../data/masterCatalog';
import { matchesProductCategory } from '../services/categoryFilterService';
import { searchProductsMultilingual } from '../services/multilingualSearchService';
import { isBackendConfigured, QuickMartBackendApi } from '../services/apiClient';
import { Product } from '../types';

export const ExploreScreen: React.FC = () => {
  const { viewportWidth, contentWidth, horizontalPadding, isMobile, productColumns } = useResponsiveLayout();
  const { products, categories, setSelectedCategory, setActiveTab } = useApp();

  const [selectedDept, setSelectedDept] = useState<MasterDepartmentId | 'all'>('all');
  const [catSearch, setCatSearch] = useState('');
  const [measuredGridWidth, setMeasuredGridWidth] = useState(0);
  const [deptProductLimit, setDeptProductLimit] = useState(12);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptError, setDeptError] = useState<string | null>(null);
  const [deptRetryTick, setDeptRetryTick] = useState(0);
  const [remoteDeptIds, setRemoteDeptIds] = useState<string[] | null>(null);
  const deptReqSeqRef = useRef(0);
  const deptCacheRef = useRef<Map<string, string[]>>(new Map());
  const searchInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const effectiveGridWidth =
    measuredGridWidth > 0
      ? measuredGridWidth
      : Math.max(240, contentWidth - horizontalPadding * 2);
  const { tileWidth, gap: tileGap } = computeCategoryGridLayout(
    effectiveGridWidth,
    viewportWidth,
    CATEGORY_GRID_GAP
  );
  const deptCardWidth = Math.max(
    136,
    Math.floor((effectiveGridWidth - (productColumns - 1) * 10 - 0.5) / productColumns)
  );
  const tileHeight = isMobile ? 126 : 140;
  const tileImageHeight = isMobile ? 68 : 78;

  const handleGridLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - measuredGridWidth) >= 1) {
      setMeasuredGridWidth(nextWidth);
    }
  };

  // Reset pagination & fetch department-specific products from backend with separate cache & AbortController
  useEffect(() => {
    setDeptProductLimit(12);
    if (!isBackendConfigured()) {
      setDeptLoading(false);
      setDeptError(null);
      setRemoteDeptIds(null);
      return;
    }

    const cleanQ = catSearch.trim();
    const cacheKey = `${selectedDept}::${cleanQ.toLowerCase()}`;
    const cached = deptCacheRef.current.get(cacheKey);
    if (cached) {
      setRemoteDeptIds(cached);
      setDeptLoading(false);
      setDeptError(null);
      return;
    }

    const reqId = ++deptReqSeqRef.current;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setDeptLoading(true);
    setDeptError(null);

    const timer = setTimeout(() => {
      QuickMartBackendApi.getProducts(
        {
          department: selectedDept,
          q: cleanQ || undefined,
          limit: 60,
        },
        controller?.signal,
        2500
      ).then((res) => {
        if (reqId !== deptReqSeqRef.current || res.aborted) return;
        setDeptLoading(false);
        if (!res.ok) {
          if (res.status === 0) {
            setDeptError(res.error || 'Unable to connect to catalog server.');
          }
          return;
        }
        const ids = Array.isArray(res.data) ? res.data.map((p: any) => String(p.id)) : [];
        deptCacheRef.current.set(cacheKey, ids);
        setRemoteDeptIds(ids);
      });
    }, cleanQ ? 250 : 40);

    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, [selectedDept, catSearch, deptRetryTick]);

  const activeDepartmentMeta = useMemo(
    () => MASTER_DEPARTMENTS.find((d) => d.id === selectedDept) || null,
    [selectedDept]
  );

  // Authoritative Department + Search Filtered Products (All shows cross-department mix; Grocery shows ONLY Grocery)
  const departmentProducts = useMemo(() => {
    const cleanQ = catSearch.trim();
    let scoped: Product[];

    if (cleanQ) {
      const searched = searchProductsMultilingual(products, cleanQ, categories).map(
        (r) => r.product
      );
      scoped = searched.filter((p) => matchesProductCategory(p, selectedDept));
    } else if (selectedDept === 'all') {
      // Interleave products across categories/departments so All is clearly cross-department
      const buckets = new Map<string, Product[]>();
      for (const p of products) {
        const key = p.category || 'other';
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(p);
      }
      const mixed: Product[] = [];
      const iterators = Array.from(buckets.values());
      let round = 0;
      while (mixed.length < products.length) {
        let addedInRound = false;
        for (const list of iterators) {
          if (round < list.length) {
            mixed.push(list[round]);
            addedInRound = true;
          }
        }
        if (!addedInRound) break;
        round += 1;
      }
      scoped = mixed;
    } else {
      scoped = products.filter((p) => matchesProductCategory(p, selectedDept));
    }

    if (remoteDeptIds && remoteDeptIds.length > 0 && selectedDept !== 'all') {
      const remoteSet = new Set(remoteDeptIds);
      const localMap = new Map(scoped.map((p) => [p.id, p]));
      const orderedRemote = remoteDeptIds
        .map((id) => localMap.get(id))
        .filter(Boolean) as Product[];
      const localOnly = scoped.filter((p) => !remoteSet.has(p.id));
      return [...orderedRemote, ...localOnly];
    }

    return scoped;
  }, [products, categories, selectedDept, catSearch, remoteDeptIds]);

  const visibleDepartments = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return MASTER_DEPARTMENTS.filter((d) => selectedDept === 'all' || d.id === selectedDept)
      .map((dept) => {
        const cats = MASTER_80_CATEGORIES.filter((c) => {
          if (c.departmentId !== dept.id) return false;
          if (!q) return true;
          return (
            c.name.toLowerCase().includes(q) ||
            c.subcategories.some((s) => s.toLowerCase().includes(q))
          );
        });
        return { dept, cats };
      })
      .filter((group) => group.cats.length > 0);
  }, [selectedDept, catSearch]);

  const handleOpenCategory = (cat: MasterCategory80) => {
    if (cat.specialModule === 'pharmacy') {
      setActiveTab('pharmacy');
      return;
    }
    if (cat.specialModule === 'personal-care') {
      setActiveTab('personal-care');
      return;
    }
    if (cat.specialModule === 'cafe-services') {
      setActiveTab('cafe-services');
      return;
    }
    // Preserve specific master category ID when needed, or authoritative mapped ID
    if (cat.legacyId === 'vegetables' || cat.legacyId === 'snacks') {
      setSelectedCategory(cat.legacyId);
    } else {
      setSelectedCategory((cat.id || cat.legacyId || 'all') as any);
    }
    setActiveTab('home');
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingHorizontal: horizontalPadding }]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Categories</Text>
        <Text style={styles.headerSubtitle}>
          Groceries, Café, Pharmacy, Personal Care, Electronics, Fashion &amp; more
        </Text>
      </View>

      {/* Instant Category & Subcategory Search */}
      <Pressable
        style={styles.searchBox}
        onPress={() => searchInputRef.current?.focus()}
      >
        <Icon name="search" size={17} color="#64748B" />
        <TextInput
          ref={searchInputRef}
          style={styles.searchInput}
          value={catSearch}
          onChangeText={setCatSearch}
          placeholder="Search categories and subcategories..."
          placeholderTextColor="#94A3B8"
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          returnKeyType="search"
          underlineColorAndroid="transparent"
          accessibilityLabel="Search categories and products"
          onSubmitEditing={() => Keyboard.dismiss()}
        />
        {catSearch.length > 0 && (
          <TouchableOpacity onPress={() => setCatSearch('')}>
            <Icon name="close-circle" size={17} color="#94A3B8" />
          </TouchableOpacity>
        )}
      </Pressable>

      {/* Promotional Service Banners */}
      <TouchableOpacity
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: '#ECFDF5',
          borderWidth: 1,
          borderColor: '#A7F3D0',
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 10,
          marginBottom: 10,
          gap: 10,
        }}
        onPress={() => setActiveTab('healthy')}
        activeOpacity={0.85}
      >
        <Icon name="leaf" size={20} color="#059669" />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#065F46' }}>
            Healthy Shopping
          </Text>
          <Text style={{ fontSize: 11.5, color: '#047857' }}>
            High Protein, Low Sugar, Vegan, Organic &amp; Whole Grains
          </Text>
        </View>
        <Icon name="chevron-forward" size={16} color="#059669" />
      </TouchableOpacity>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bannerScroll}>
        {MASTER_PROMO_BANNERS.map((bnr) => (
          <TouchableOpacity
            key={bnr.id}
            style={[styles.promoCard, { backgroundColor: bnr.bg }]}
            onPress={() => setActiveTab(bnr.targetRoute)}
            activeOpacity={0.9}
          >
            <Text style={styles.promoBadge}>{bnr.badge}</Text>
            <Text style={styles.promoTitle}>{bnr.title}</Text>
            <Text style={styles.promoSub} numberOfLines={2}>
              {bnr.subtitle}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Department Filter Pills */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.deptScroll}
      >
        <TouchableOpacity
          style={[styles.deptPill, selectedDept === 'all' && styles.deptPillActive]}
          onPress={() => setSelectedDept('all')}
        >
          <Text style={[styles.deptPillText, selectedDept === 'all' && styles.deptPillTextActive]}>
            All
          </Text>
        </TouchableOpacity>
        {MASTER_DEPARTMENTS.map((dept) => {
          const active = selectedDept === dept.id;
          return (
            <TouchableOpacity
              key={dept.id}
              style={[styles.deptPill, active && { backgroundColor: dept.color, borderColor: dept.color }]}
              onPress={() => setSelectedDept(dept.id)}
            >
              <Text style={[styles.deptPillText, active && styles.deptPillTextActive]}>
                {dept.shortName}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Authoritative Department Scope Summary & Error/Loading State */}
      <View
        style={[
          styles.deptScopeBanner,
          activeDepartmentMeta && {
            borderColor: `${activeDepartmentMeta.color}44`,
            backgroundColor: '#FFFFFF',
          },
        ]}
      >
        <View style={{ flex: 1 }}>
          <Text style={styles.deptScopeTitle}>
            {selectedDept === 'all'
              ? `All ${MASTER_DEPARTMENTS.length} Departments (${departmentProducts.length} products)`
              : `${activeDepartmentMeta?.name || selectedDept} (${departmentProducts.length} products)`}
          </Text>
          <Text style={styles.deptScopeSub}>
            {selectedDept === 'all'
              ? 'Cross-department catalog mix across groceries, electronics, fashion, care & more'
              : `Filtered exclusively to ${activeDepartmentMeta?.shortName || selectedDept} subcategories & products`}
          </Text>
        </View>
        {deptLoading && <ActivityIndicator size="small" color="#059669" />}
      </View>

      {deptError && departmentProducts.length === 0 && (
        <View style={styles.deptErrorBox}>
          <Text style={styles.deptErrorText}>
            Live server unavailable — displaying local catalog for {activeDepartmentMeta?.shortName || 'All'}.
          </Text>
          <TouchableOpacity
            style={styles.deptRetryBtn}
            onPress={() => setDeptRetryTick((t) => t + 1)}
          >
            <Text style={styles.deptRetryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Live Department-Filtered Products Section (Distinguishes All vs Grocery vs Electronics...) */}
      <View style={styles.deptProductsSection}>
        <View style={styles.deptHeaderRow}>
          <View
            style={[
              styles.deptAccentDot,
              { backgroundColor: activeDepartmentMeta?.color || '#059669' },
            ]}
          />
          <Text style={styles.deptHeading}>
            {selectedDept === 'all'
              ? 'Featured Across All Departments'
              : `${activeDepartmentMeta?.shortName || 'Department'} Products`}
          </Text>
          <Text style={styles.deptCount}>{departmentProducts.length}</Text>
        </View>

        {departmentProducts.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>
              No matching products in {activeDepartmentMeta?.name || 'this department'}
            </Text>
            <TouchableOpacity
              style={styles.resetBtn}
              onPress={() => {
                setCatSearch('');
                setSelectedDept('all');
              }}
            >
              <Text style={styles.resetBtnText}>Browse All Departments</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={styles.deptProdGrid}>
              {departmentProducts.slice(0, deptProductLimit).map((product) => (
                <ProductCard
                  key={`dept-${selectedDept}-${product.id}`}
                  product={product}
                  customWidth={deptCardWidth}
                />
              ))}
            </View>
            {departmentProducts.length > deptProductLimit && (
              <TouchableOpacity
                style={styles.deptLoadMoreBtn}
                onPress={() => setDeptProductLimit((n) => n + 12)}
                activeOpacity={0.8}
              >
                <Text style={styles.deptLoadMoreText}>
                  Show More {activeDepartmentMeta?.shortName || 'All'} Products (
                  {departmentProducts.length - deptProductLimit} left)
                </Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </View>

      {/* Grouped Department & Category Grid */}
      <View style={styles.gridMeasureHost} onLayout={handleGridLayout}>
        {visibleDepartments.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No matching categories found</Text>
            <TouchableOpacity
              style={styles.resetBtn}
              onPress={() => {
                setCatSearch('');
                setSelectedDept('all');
              }}
            >
              <Text style={styles.resetBtnText}>Show All Categories</Text>
            </TouchableOpacity>
          </View>
        ) : (
          visibleDepartments.map(({ dept, cats }) => (
            <View key={dept.id} style={styles.deptBlock}>
              <View style={styles.deptHeaderRow}>
                <View style={[styles.deptAccentDot, { backgroundColor: dept.color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.deptHeading}>{dept.name}</Text>
                  <Text style={styles.deptTagline}>{dept.tagline}</Text>
                </View>
                <Text style={styles.deptCount}>{cats.length}</Text>
              </View>

              <View style={[styles.tileGrid, { rowGap: tileGap, columnGap: tileGap }]}>
                {cats.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.catTile, { width: tileWidth, height: tileHeight }]}
                    onPress={() => handleOpenCategory(cat)}
                    activeOpacity={0.85}
                  >
                    <Image
                      source={{ uri: cat.image }}
                      style={[styles.catTileImg, { height: tileImageHeight }]}
                      resizeMode="cover"
                    />
                    <View style={styles.catTileLabelWrap}>
                      <Text style={styles.catTileName} numberOfLines={2} ellipsizeMode="tail">
                        {cat.name}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ))
        )}
      </View>

      {/* Dedicated Pharmacy & Healthcare Showcase Card (Placed at bottom of Categories) */}
      {selectedDept === 'all' && !catSearch.trim() && (
        <View style={styles.pharmacySectionCard}>
          <TouchableOpacity
            style={styles.pharmacyHeaderBar}
            onPress={() => setActiveTab('pharmacy')}
            activeOpacity={0.9}
          >
            <View style={styles.pharmacyHeaderLeft}>
              <View style={styles.pharmacyIconWrap}>
                <Icon name="stethoscope" size={22} color="#0F766E" />
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.pharmacyTitleRow}>
                  <Text style={styles.pharmacyTitle}>Pharmacy &amp; Healthcare</Text>
                  <View style={styles.pharmacyRxPill}>
                    <Text style={styles.pharmacyRxText}>Rx + OTC</Text>
                  </View>
                </View>
                <Text style={styles.pharmacyHeaderSub}>
                  {HEALTHCARE_CATEGORIES.length} healthcare categories • {SAMPLE_MEDICINES.length} sample products
                </Text>
              </View>
            </View>
            <View style={styles.pharmacySpeedPill}>
              <Icon name="time" size={11} color="#CCFBF1" />
              <Text style={styles.pharmacySpeedText}>20-30m</Text>
            </View>
          </TouchableOpacity>

          <View style={styles.pharmacyMiniGrid}>
            {HEALTHCARE_CATEGORIES.slice(0, 6).map((hCat) => (
              <TouchableOpacity
                key={hCat.id}
                style={styles.pharmacyMiniTile}
                onPress={() => setActiveTab('pharmacy')}
                activeOpacity={0.8}
              >
                <View style={[styles.pharmacyMiniIcon, { backgroundColor: `${hCat.color}18` }]}>
                  <Icon name={hCat.icon} size={18} color={hCat.color} />
                </View>
                <Text style={styles.pharmacyMiniLabel} numberOfLines={2}>
                  {hCat.name}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.pharmacyFooterRow}>
            <TouchableOpacity
              style={styles.pharmacyRxActionBtn}
              onPress={() => setActiveTab('pharmacy')}
              activeOpacity={0.85}
            >
              <Icon name="document-text-outline" size={15} color="#0F766E" />
              <Text style={styles.pharmacyRxActionText}>Upload Rx</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.pharmacyExploreBtn}
              onPress={() => setActiveTab('pharmacy')}
              activeOpacity={0.85}
            >
              <Text style={styles.pharmacyExploreText}>Explore All 12 Categories</Text>
              <Icon name="arrow-forward" size={14} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: {
    paddingTop: 14,
    paddingBottom: 110,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  gridMeasureHost: { width: '100%' },
  header: { paddingTop: 4, marginBottom: 12 },
  headerTitle: { fontSize: 21, fontWeight: '900', color: '#0F172A', letterSpacing: -0.3 },
  headerSubtitle: { fontSize: 12, color: '#64748B', marginTop: 3, lineHeight: 17 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    minHeight: 40,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 0,
    textAlignVertical: 'center',
    includeFontPadding: false,
  },
  bannerScroll: { marginBottom: 14 },
  promoCard: { width: 230, borderRadius: 16, padding: 14, marginRight: 10 },
  promoBadge: { color: '#FDE68A', fontSize: 10, fontWeight: '900', letterSpacing: 0.4 },
  promoTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '900', marginTop: 4 },
  promoSub: { color: 'rgba(255,255,255,0.9)', fontSize: 11, marginTop: 3, lineHeight: 15 },
  pharmacySectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#99F6E4',
    overflow: 'hidden',
    marginBottom: 16,
  },
  pharmacyHeaderBar: {
    backgroundColor: '#0F766E',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pharmacyHeaderLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  pharmacyIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pharmacyTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  pharmacyTitle: { fontSize: 15, fontWeight: '800', color: '#FFFFFF' },
  pharmacyRxPill: { backgroundColor: '#14B8A6', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  pharmacyRxText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  pharmacyHeaderSub: { fontSize: 11, color: '#CCFBF1', marginTop: 2 },
  pharmacySpeedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  pharmacySpeedText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  pharmacyMiniGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
  pharmacyMiniTile: {
    width: '31.5%',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 9,
    paddingHorizontal: 6,
    alignItems: 'center',
    marginBottom: 8,
  },
  pharmacyMiniIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 5 },
  pharmacyMiniLabel: { fontSize: 11, fontWeight: '700', color: '#1E293B', textAlign: 'center', lineHeight: 14 },
  pharmacyFooterRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 12, paddingTop: 4 },
  pharmacyRxActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#5EEAD4',
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  pharmacyRxActionText: { fontSize: 12, fontWeight: '800', color: '#0F766E' },
  pharmacyExploreBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0F766E',
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  pharmacyExploreText: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
  deptScroll: { marginBottom: 14 },
  deptPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
    marginRight: 8,
  },
  deptPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  deptPillText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  deptPillTextActive: { color: '#FFFFFF' },
  deptBlock: { marginBottom: 18 },
  deptHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  deptAccentDot: { width: 8, height: 24, borderRadius: 4 },
  deptHeading: { fontSize: 15, fontWeight: '900', color: '#0F172A' },
  deptTagline: { fontSize: 11, color: '#64748B', marginTop: 1 },
  deptCount: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  tileGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: CATEGORY_GRID_GAP,
    columnGap: CATEGORY_GRID_GAP,
  },
  catTile: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 7,
    alignItems: 'center',
    overflow: 'hidden',
  },
  catTileImg: { width: '100%', height: 68, borderRadius: 10, backgroundColor: '#F1F5F9', marginBottom: 6 },
  catTileLabelWrap: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  catTileName: { fontSize: 11, fontWeight: '700', color: '#1E293B', textAlign: 'center', lineHeight: 14 },
  emptyBox: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 24, alignItems: 'center', gap: 10 },
  emptyTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  resetBtn: { backgroundColor: '#059669', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  resetBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  deptScopeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    gap: 10,
  },
  deptScopeTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  deptScopeSub: { fontSize: 11, color: '#475569', marginTop: 2 },
  deptErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 12,
    gap: 8,
  },
  deptErrorText: { flex: 1, fontSize: 11.5, color: '#92400E', fontWeight: '600' },
  deptRetryBtn: { backgroundColor: '#D97706', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  deptRetryText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  deptProductsSection: { marginBottom: 18 },
  deptProdGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  deptLoadMoreBtn: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    alignItems: 'center',
  },
  deptLoadMoreText: { fontSize: 12.5, fontWeight: '800', color: '#059669' },
});
