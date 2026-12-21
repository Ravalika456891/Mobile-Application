import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Modal,
} from 'react-native';
import { Icon } from '../components/Icon';
import { QuantityControl } from '../components/QuantityControl';
import { useApp } from '../context/AppContext';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import {
  MULTI_PLATFORM_PRODUCTS,
  MultiPlatformPillar,
  MultiPlatformProduct,
} from '../data/multiPlatform';

const PILLARS: { key: MultiPlatformPillar; label: string; color: string; sub: string }[] = [
  { key: 'ecommerce', label: 'Electronics & Appliances', color: '#4F46E5', sub: 'Specs, Warranty & Compare' },
  { key: 'fashion', label: 'Fashion & Lifestyle', color: '#9333EA', sub: 'Sizes, Colors & 14-Day Exchange' },
  { key: 'beauty', label: 'Beauty & Makeup', color: '#DB2777', sub: 'Skin/Hair Type & Shades' },
  { key: 'bulk', label: 'Monthly Bulk Packs', color: '#059669', sub: 'Scheduled Value Delivery' },
];

export const MultiPlatformStoreScreen: React.FC = () => {
  const { productCardWidth: cardWidth } = useResponsiveLayout();
  const { addToCart, removeFromCart, getItemQuantity, toggleWishlist, isInWishlist, setActiveTab, showToast } =
    useApp();

  const [activePillar, setActivePillar] = useState<MultiPlatformPillar>('ecommerce');
  const [genderFilter, setGenderFilter] = useState<'All' | 'Men' | 'Women' | 'Kids' | 'Unisex'>('All');
  const [beautyFilter, setBeautyFilter] = useState<string>('All');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [detailProd, setDetailProd] = useState<MultiPlatformProduct | null>(null);
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [selectedShade, setSelectedShade] = useState<string>('');

  const visibleProducts = useMemo(() => {
    return MULTI_PLATFORM_PRODUCTS.filter((p) => {
      if (p.pillar !== activePillar) return false;
      if (activePillar === 'fashion' && genderFilter !== 'All' && p.gender !== genderFilter) {
        return false;
      }
      if (
        activePillar === 'beauty' &&
        beautyFilter !== 'All' &&
        !(p.skinType?.includes(beautyFilter) || p.hairType?.includes(beautyFilter) || p.beautyConcern?.includes(beautyFilter))
      ) {
        return false;
      }
      return true;
    });
  }, [activePillar, genderFilter, beautyFilter]);

  const comparedProducts = useMemo(
    () => MULTI_PLATFORM_PRODUCTS.filter((p) => compareIds.includes(p.id)),
    [compareIds]
  );

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) {
        showToast('You can compare up to 3 products side by side.');
        return prev;
      }
      return [...prev, id];
    });
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <TouchableOpacity style={styles.backRow} onPress={() => setActiveTab('categories')}>
        <Icon name="arrow-back" size={18} color="#059669" />
        <Text style={styles.backText}>Back to Categories</Text>
      </TouchableOpacity>

      <Text style={styles.title}>QuickMart Superstore</Text>
      <Text style={styles.subtitle}>
        Electronics &amp; Appliances (Standard/Scheduled), Fashion, Beauty Shades &amp; Monthly Bulk Packs
      </Text>

      {/* 4 Multi-Platform Pillar Tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.pillarScroll}>
        {PILLARS.map((pl) => {
          const active = activePillar === pl.key;
          return (
            <TouchableOpacity
              key={pl.key}
              style={[
                styles.pillarChip,
                active && { backgroundColor: pl.color, borderColor: pl.color },
              ]}
              onPress={() => setActivePillar(pl.key)}
            >
              <Text style={[styles.pillarChipTitle, active && { color: '#FFFFFF' }]}>{pl.label}</Text>
              <Text style={[styles.pillarChipSub, active && { color: 'rgba(255,255,255,0.88)' }]}>
                {pl.sub}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Pillar-Specific Filters: Fashion Gender Filter (Myntra) */}
      {activePillar === 'fashion' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
          {(['All', 'Men', 'Women', 'Kids', 'Unisex'] as const).map((g) => (
            <TouchableOpacity
              key={g}
              style={[styles.filterPill, genderFilter === g && styles.filterPillActive]}
              onPress={() => setGenderFilter(g)}
            >
              <Text style={[styles.filterText, genderFilter === g && styles.filterTextActive]}>
                {g}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Pillar-Specific Filters: Beauty Skin/Hair/Concern Filter (Nykaa) */}
      {activePillar === 'beauty' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
          {['All', 'Oily', 'All Skin', 'Thinning', 'Acne', 'Long-Wear'].map((bf) => (
            <TouchableOpacity
              key={bf}
              style={[styles.filterPill, beautyFilter === bf && styles.filterPillActive]}
              onPress={() => setBeautyFilter(bf)}
            >
              <Text style={[styles.filterText, beautyFilter === bf && styles.filterTextActive]}>
                {bf}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Floating Compare Bar (Amazon / Flipkart) */}
      {activePillar === 'ecommerce' && compareIds.length > 0 && (
        <View style={styles.compareBar}>
          <Text style={styles.compareBarText}>
            {compareIds.length} product(s) selected for comparison
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity onPress={() => setCompareIds([])}>
              <Text style={styles.compareClear}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.compareBtn}
              onPress={() => setCompareModalOpen(true)}
            >
              <Text style={styles.compareBtnText}>Compare Now</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Responsive Product Grid */}
      <View style={styles.grid}>
        {visibleProducts.map((item) => {
          const qty = getItemQuantity(item.id);
          const fav = isInWishlist(item.id);
          const isCompared = compareIds.includes(item.id);
          const discount =
            item.originalPrice && item.originalPrice > item.price
              ? Math.round(((item.originalPrice - item.price) / item.originalPrice) * 100)
              : 0;

          return (
            <TouchableOpacity
              key={item.id}
              style={[styles.card, { width: cardWidth }]}
              onPress={() => {
                setDetailProd(item);
                setSelectedSize(item.variants?.[0]?.size || '');
                setSelectedShade(item.shadeOptions?.[0]?.name || '');
              }}
              activeOpacity={0.9}
            >
              <View style={styles.imgWrap}>
                <Image source={{ uri: item.image }} style={styles.cardImg} />
                {discount > 0 && (
                  <View style={styles.discBadge}>
                    <Text style={styles.discText}>{discount}% OFF</Text>
                  </View>
                )}
                <TouchableOpacity
                  style={styles.wishBtn}
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    toggleWishlist(item.id);
                  }}
                >
                  <Icon
                    name={fav ? 'heart' : 'heart-outline'}
                    size={15}
                    color={fav ? '#EF4444' : '#64748B'}
                  />
                </TouchableOpacity>
              </View>

              <Text style={styles.brandText}>{item.brand}</Text>
              <Text style={styles.nameText} numberOfLines={2}>
                {item.name}
              </Text>

              {/* Delivery Eligibility Badge (Never forces heavy appliances into 10-min delivery) */}
              <View style={styles.deliveryTag}>
                <Text style={styles.deliveryTagText} numberOfLines={1}>
                  {item.deliveryEstimateLabel || 'Standard Delivery'}
                </Text>
              </View>

              {/* Shade / Color Swatches preview */}
              {item.shadeOptions && item.shadeOptions.length > 0 && (
                <View style={styles.swatchRow}>
                  {item.shadeOptions.slice(0, 4).map((sh) => (
                    <View
                      key={sh.name}
                      style={[styles.swatchDot, { backgroundColor: sh.hex }]}
                    />
                  ))}
                </View>
              )}

              {activePillar === 'ecommerce' && (
                <TouchableOpacity
                  style={[styles.compareCheck, isCompared && styles.compareCheckActive]}
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    toggleCompare(item.id);
                  }}
                >
                  <Text
                    style={[
                      styles.compareCheckText,
                      isCompared && { color: '#FFFFFF' },
                    ]}
                  >
                    {isCompared ? '✓ Comparing' : '+ Compare'}
                  </Text>
                </TouchableOpacity>
              )}

              <View style={styles.footerRow}>
                <View>
                  <Text style={styles.priceText}>₹{item.price.toLocaleString('en-IN')}</Text>
                  {item.originalPrice && item.originalPrice > item.price && (
                    <Text style={styles.mrpText}>
                      ₹{item.originalPrice.toLocaleString('en-IN')}
                    </Text>
                  )}
                </View>
                <QuantityControl product={item} size="sm" />
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Side-by-Side Product Comparison Modal (Amazon / Flipkart) */}
      <Modal
        visible={compareModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setCompareModalOpen(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <View style={styles.modalTop}>
              <Text style={styles.modalTitle}>Side-by-Side Comparison</Text>
              <TouchableOpacity onPress={() => setCompareModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {comparedProducts.map((cp) => (
                <View key={cp.id} style={styles.compareCol}>
                  <Image source={{ uri: cp.image }} style={styles.compareImg} />
                  <Text style={styles.brandText}>{cp.brand}</Text>
                  <Text style={styles.compareName} numberOfLines={2}>
                    {cp.name}
                  </Text>
                  <Text style={styles.compareRow}>Price: ₹{cp.price.toLocaleString('en-IN')}</Text>
                  <Text style={styles.compareRow}>Rating: ★ {cp.rating} ({cp.reviewsCount})</Text>
                  <Text style={styles.compareRow}>Delivery: {cp.deliveryEstimateLabel}</Text>
                  <Text style={styles.compareRow}>Warranty: {cp.warrantyInfo || 'N/A'}</Text>
                  <Text style={styles.compareRow}>Returns: {cp.returnPolicy || '7 Days'}</Text>
                  {cp.specifications?.map((sp) => (
                    <Text key={sp.name} style={styles.compareRow}>
                      {sp.name}: {sp.value}
                    </Text>
                  ))}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Rich Product Detail Modal (Variants, Shades, Size Chart, Specs, Warranty, Return Policy) */}
      <Modal
        visible={Boolean(detailProd)}
        animationType="slide"
        transparent
        onRequestClose={() => setDetailProd(null)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            {detailProd && (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.modalTop}>
                  <Text style={styles.brandText}>
                    {detailProd.brand} • SKU {detailProd.sku}
                  </Text>
                  <TouchableOpacity onPress={() => setDetailProd(null)}>
                    <Icon name="close" size={22} color="#334155" />
                  </TouchableOpacity>
                </View>

                <Image source={{ uri: detailProd.image }} style={styles.detailImg} />
                <Text style={styles.modalTitle}>{detailProd.name}</Text>
                <Text style={styles.detailPrice}>
                  ₹{detailProd.price.toLocaleString('en-IN')}{' '}
                  {detailProd.originalPrice && (
                    <Text style={styles.mrpText}>
                      ₹{detailProd.originalPrice.toLocaleString('en-IN')}
                    </Text>
                  )}
                </Text>

                <Text style={styles.detailMeta}>
                  Fulfillment: {detailProd.deliveryEstimateLabel}
                </Text>
                {detailProd.returnPolicy && (
                  <Text style={styles.detailMeta}>Returns: {detailProd.returnPolicy}</Text>
                )}
                {detailProd.warrantyInfo && (
                  <Text style={styles.detailMeta}>Warranty: {detailProd.warrantyInfo}</Text>
                )}
                {detailProd.countryOfOrigin && (
                  <Text style={styles.detailMeta}>
                    Origin: {detailProd.countryOfOrigin} • {detailProd.manufacturer}
                  </Text>
                )}

                {/* Size / Variant Selector */}
                {detailProd.variants && detailProd.variants.length > 0 && (
                  <>
                    <Text style={styles.sectionHead}>Select Size / Variant</Text>
                    <View style={styles.optRow}>
                      {detailProd.variants.map((v) => {
                        const label = v.size || v.name || '';
                        const active = selectedSize === label;
                        return (
                          <TouchableOpacity
                            key={v.id || label}
                            style={[styles.filterPill, active && styles.filterPillActive]}
                            onPress={() => setSelectedSize(label)}
                          >
                            <Text style={[styles.filterText, active && styles.filterTextActive]}>
                              {label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}

                {detailProd.sizeChart && (
                  <Text style={styles.detailMeta}>Size Chart: {detailProd.sizeChart}</Text>
                )}

                {/* Shade / Color Selector */}
                {detailProd.shadeOptions && detailProd.shadeOptions.length > 0 && (
                  <>
                    <Text style={styles.sectionHead}>Select Shade / Colour</Text>
                    <View style={styles.optRow}>
                      {detailProd.shadeOptions.map((sh) => {
                        const active = selectedShade === sh.name;
                        return (
                          <TouchableOpacity
                            key={sh.name}
                            style={[styles.filterPill, active && styles.filterPillActive, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}
                            onPress={() => setSelectedShade(sh.name)}
                          >
                            <View style={[styles.swatchDot, { backgroundColor: sh.hex }]} />
                            <Text style={[styles.filterText, active && styles.filterTextActive]}>
                              {sh.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}

                <Text style={styles.sectionHead}>Description</Text>
                <Text style={styles.bodyText}>{detailProd.description}</Text>

                {detailProd.fabricCare && (
                  <>
                    <Text style={styles.sectionHead}>Fabric &amp; Care</Text>
                    <Text style={styles.bodyText}>{detailProd.fabricCare}</Text>
                  </>
                )}

                {(detailProd.skinType || detailProd.hairType || detailProd.beautyConcern) && (
                  <>
                    <Text style={styles.sectionHead}>Suitability &amp; Concern</Text>
                    <Text style={styles.bodyText}>
                      {[detailProd.skinType, detailProd.hairType, detailProd.beautyConcern]
                        .filter(Boolean)
                        .join(' • ')}
                    </Text>
                  </>
                )}

                {detailProd.specifications && detailProd.specifications.length > 0 && (
                  <>
                    <Text style={styles.sectionHead}>Technical Specifications</Text>
                    {detailProd.specifications.map((sp) => (
                      <Text key={sp.name} style={styles.bodyText}>
                        • {sp.name}: {sp.value}
                      </Text>
                    ))}
                  </>
                )}

                <TouchableOpacity
                  style={styles.ctaBtn}
                  onPress={() => {
                    const matchedBase = selectedSize
                      ? detailProd.variants?.find((v) => (v.size || v.name || '') === selectedSize)
                      : detailProd.variants?.[0];
                    const shadeSlug = selectedShade
                      ? selectedShade.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
                      : '';
                    const chosenVariant = matchedBase
                      ? {
                          ...matchedBase,
                          id: shadeSlug ? `${matchedBase.id || selectedSize}_${shadeSlug}` : matchedBase.id,
                          name: [matchedBase.size || matchedBase.name, selectedShade].filter(Boolean).join(' • '),
                          shade: selectedShade || matchedBase.shade,
                        }
                      : selectedShade
                        ? {
                            id: `${detailProd.id}_${shadeSlug}`,
                            name: selectedShade,
                            shade: selectedShade,
                            price: detailProd.price,
                            stockCount: detailProd.stockCount,
                          }
                        : undefined;
                    addToCart(detailProd, chosenVariant);
                    setDetailProd(null);
                  }}
                >
                  <Text style={styles.ctaBtnText}>
                    Add to Cart • ₹{detailProd.price.toLocaleString('en-IN')}
                  </Text>
                </TouchableOpacity>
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
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  backText: { fontSize: 13, fontWeight: '700', color: '#059669' },
  title: { fontSize: 22, fontWeight: '900', color: '#0F172A' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 2, marginBottom: 12 },
  pillarScroll: { marginBottom: 12 },
  pillarChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 9,
    marginRight: 8,
  },
  pillarChipTitle: { fontSize: 12, fontWeight: '800', color: '#0F172A' },
  pillarChipSub: { fontSize: 10, color: '#64748B', marginTop: 2 },
  filterScroll: { marginBottom: 12 },
  filterPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  filterPillActive: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  filterText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  filterTextActive: { color: '#FFFFFF' },
  compareBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  compareBarText: { fontSize: 12, fontWeight: '700', color: '#3730A3' },
  compareClear: { fontSize: 12, fontWeight: '700', color: '#DC2626', paddingVertical: 4 },
  compareBtn: { backgroundColor: '#4F46E5', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 8 },
  compareBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
  },
  imgWrap: { position: 'relative', marginBottom: 8 },
  cardImg: { width: '100%', height: 116, borderRadius: 12, backgroundColor: '#F1F5F9' },
  discBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: '#DC2626',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  discText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  wishBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: { fontSize: 10, fontWeight: '800', color: '#4F46E5', textTransform: 'uppercase' },
  nameText: { fontSize: 12, fontWeight: '800', color: '#0F172A', marginTop: 2, minHeight: 32 },
  deliveryTag: { backgroundColor: '#F1F5F9', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, marginTop: 4 },
  deliveryTagText: { fontSize: 10, fontWeight: '700', color: '#334155' },
  swatchRow: { flexDirection: 'row', gap: 5, marginTop: 6 },
  swatchDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: '#CBD5E1' },
  compareCheck: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#4F46E5',
    borderRadius: 6,
    paddingVertical: 3,
    alignItems: 'center',
  },
  compareCheckActive: { backgroundColor: '#4F46E5' },
  compareCheckText: { fontSize: 10, fontWeight: '800', color: '#4F46E5' },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 8 },
  priceText: { fontSize: 14, fontWeight: '900', color: '#0F172A' },
  mrpText: { fontSize: 11, color: '#94A3B8', textDecorationLine: 'line-through' },
  addBtn: {
    borderWidth: 1.5,
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
  },
  addBtnText: { color: '#059669', fontSize: 11, fontWeight: '900' },
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#059669', borderRadius: 8 },
  stepBtn: { paddingHorizontal: 8, paddingVertical: 5 },
  stepText: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  stepQty: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', paddingHorizontal: 3 },
  modalBg: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, maxHeight: '88%' },
  modalTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  modalTitle: { fontSize: 17, fontWeight: '900', color: '#0F172A' },
  compareCol: { width: 200, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, padding: 10, marginRight: 10 },
  compareImg: { width: '100%', height: 100, borderRadius: 10, marginBottom: 6, backgroundColor: '#F1F5F9' },
  compareName: { fontSize: 12, fontWeight: '800', color: '#0F172A', marginBottom: 6 },
  compareRow: { fontSize: 11, color: '#334155', marginTop: 4 },
  detailImg: { width: '100%', height: 170, borderRadius: 14, backgroundColor: '#F1F5F9', marginBottom: 10 },
  detailPrice: { fontSize: 20, fontWeight: '900', color: '#0F172A', marginTop: 4 },
  detailMeta: { fontSize: 11, color: '#475569', marginTop: 4, fontWeight: '600' },
  sectionHead: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 10, marginBottom: 4 },
  optRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  bodyText: { fontSize: 12, color: '#334155', lineHeight: 18 },
  ctaBtn: { backgroundColor: '#059669', borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 16 },
  ctaBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
