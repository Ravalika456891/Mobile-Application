import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { ProductCard } from '../components/ProductCard';
import { useApp } from '../context/AppContext';
import { Product } from '../types';
import {
  HEALTHY_COLLECTIONS,
  HealthyCollectionId,
  extractVerifiedNutrition,
  filterHealthyProducts,
  formatNutritionValue,
} from '../services/healthyService';
import {
  getDietaryPreferencesDB,
  saveDietaryPreferencesDB,
} from '../services/database';

export const HealthyShoppingScreen: React.FC = () => {
  const { currentUser, products, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [selectedCollections, setSelectedCollections] = useState<HealthyCollectionId[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [compareItems, setCompareItems] = useState<Product[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);

  // Load saved customer dietary preferences
  useEffect(() => {
    let mounted = true;
    getDietaryPreferencesDB(customerKey)
      .then((pref) => {
        if (mounted && pref?.preferredCollections?.length) {
          setSelectedCollections(pref.preferredCollections);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const toggleCollection = (id: HealthyCollectionId) => {
    setSelectedCollections((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
  };

  const handleSaveDietaryPreferences = async () => {
    await saveDietaryPreferencesDB({
      customerId: customerKey,
      preferredCollections: selectedCollections,
      avoidAllergens: [],
      updatedAt: new Date().toISOString(),
    });
    showToast(
      selectedCollections.length > 0
        ? `Saved ${selectedCollections.length} dietary preference(s)`
        : 'Cleared saved dietary preferences'
    );
  };

  const filteredProducts = useMemo(
    () =>
      filterHealthyProducts({
        products,
        collections: selectedCollections,
        searchQuery,
      }),
    [products, selectedCollections, searchQuery]
  );

  const toggleCompareProduct = (prod: Product) => {
    setCompareItems((prev) => {
      if (prev.some((p) => p.id === prod.id)) {
        return prev.filter((p) => p.id !== prod.id);
      }
      if (prev.length >= 2) {
        return [prev[1], prod];
      }
      return [...prev, prod];
    });
  };

  const compareNutrition = useMemo(
    () => compareItems.map((p) => ({ product: p, nutrition: extractVerifiedNutrition(p) })),
    [compareItems]
  );

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('categories')}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Healthy Shopping</Text>
          <Text style={styles.headerSub}>Nutrition & dietary discovery from verified catalogue data</Text>
        </View>
        <TouchableOpacity
          style={styles.savePrefBtn}
          onPress={handleSaveDietaryPreferences}
          activeOpacity={0.8}
        >
          <Icon name="checkmark-circle" size={14} color="#059669" />
          <Text style={styles.savePrefText}>Save</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Search Bar */}
        <View style={styles.searchBox}>
          <Icon name="search" size={16} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search oats, paneer, organic, gluten-free..."
            placeholderTextColor="#94A3B8"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Icon name="close-circle" size={16} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>

        {/* 11 Healthy Collections Carousel */}
        <View>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Healthy Collections</Text>
            {selectedCollections.length > 0 && (
              <TouchableOpacity onPress={() => setSelectedCollections([])}>
                <Text style={styles.clearLink}>Clear ({selectedCollections.length})</Text>
              </TouchableOpacity>
            )}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.collectionsScroll}
          >
            {HEALTHY_COLLECTIONS.map((col) => {
              const active = selectedCollections.includes(col.id);
              return (
                <TouchableOpacity
                  key={col.id}
                  style={[
                    styles.collectionCard,
                    active && { backgroundColor: '#059669', borderColor: '#059669' },
                  ]}
                  onPress={() => toggleCollection(col.id)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.collectionTitle, active && { color: '#FFFFFF' }]}
                    numberOfLines={1}
                  >
                    {col.label}
                  </Text>
                  <Text
                    style={[styles.collectionDesc, active && { color: '#D1FAE5' }]}
                    numberOfLines={1}
                  >
                    {col.shortDesc}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Verified Info & Allergen Safety Notice */}
        <View style={styles.noticeBanner}>
          <Icon name="shield-checkmark" size={16} color="#059669" />
          <Text style={styles.noticeText}>
            Only verified catalogue labels are shown. Unavailable nutrition values are marked "Not listed". Always check physical packaging for allergen safety.
          </Text>
        </View>

        {/* Nutrition Compare Bar */}
        {compareItems.length > 0 && (
          <View style={styles.compareBar}>
            <Text style={styles.compareBarText} numberOfLines={1}>
              Nutrition Compare: {compareItems.map((p) => p.name).join(' vs ')}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {compareItems.length === 2 && (
                <TouchableOpacity
                  style={styles.compareNowBtn}
                  onPress={() => setCompareModalOpen(true)}
                >
                  <Text style={styles.compareNowText}>Compare</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => setCompareItems([])}>
                <Icon name="close-circle" size={18} color="#64748B" />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Results Header + Shop by Budget Link */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>
            Matching Products ({filteredProducts.length})
          </Text>
          <TouchableOpacity onPress={() => setActiveTab('budget')}>
            <Text style={styles.clearLink}>Shop by Budget →</Text>
          </TouchableOpacity>
        </View>

        {/* Filtered Products Grid */}
        {filteredProducts.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="leaf" size={32} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No matching healthy products</Text>
            <Text style={styles.emptySub}>
              We only show products with verified matching attributes. Try removing one filter to see more options.
            </Text>
          </View>
        ) : (
          <View style={styles.grid}>
            {filteredProducts.slice(0, 24).map((prod) => {
              const inCompare = compareItems.some((c) => c.id === prod.id);
              return (
                <View key={prod.id} style={styles.gridItemWrap}>
                  <ProductCard product={prod} />
                  <TouchableOpacity
                    style={[styles.compareTagBtn, inCompare && styles.compareTagBtnActive]}
                    onPress={() => toggleCompareProduct(prod)}
                  >
                    <Text style={[styles.compareTagText, inCompare && { color: '#FFFFFF' }]}>
                      {inCompare ? 'Selected for Compare' : '+ Compare Nutrition'}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* Side-by-Side Nutrition Comparison Modal */}
      <Modal
        visible={compareModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setCompareModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Nutrition Comparison</Text>
              <TouchableOpacity onPress={() => setCompareModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>

            {compareNutrition.length === 2 && (
              <ScrollView style={{ maxHeight: 420 }}>
                <View style={styles.compRowHeader}>
                  <Text style={styles.compAttrCol}>Attribute</Text>
                  <Text style={styles.compValCol} numberOfLines={2}>
                    {compareNutrition[0].product.name}
                  </Text>
                  <Text style={styles.compValCol} numberOfLines={2}>
                    {compareNutrition[1].product.name}
                  </Text>
                </View>
                {[
                  {
                    label: 'Price',
                    v1: `₹${compareNutrition[0].product.price} (${compareNutrition[0].product.weightOrSize})`,
                    v2: `₹${compareNutrition[1].product.price} (${compareNutrition[1].product.weightOrSize})`,
                  },
                  {
                    label: 'Diet',
                    v1: compareNutrition[0].nutrition.dietaryLabel,
                    v2: compareNutrition[1].nutrition.dietaryLabel,
                  },
                  {
                    label: 'Basis',
                    v1: compareNutrition[0].nutrition.basisLabel,
                    v2: compareNutrition[1].nutrition.basisLabel,
                  },
                  {
                    label: 'Calories',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.caloriesKcal, 'kcal'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.caloriesKcal, 'kcal'),
                  },
                  {
                    label: 'Protein',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.proteinG, 'g'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.proteinG, 'g'),
                  },
                  {
                    label: 'Carbs',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.carbsG, 'g'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.carbsG, 'g'),
                  },
                  {
                    label: 'Total Sugar',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.totalSugarG, 'g'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.totalSugarG, 'g'),
                  },
                  {
                    label: 'Fibre',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.fibreG, 'g'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.fibreG, 'g'),
                  },
                  {
                    label: 'Total Fat',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.totalFatG, 'g'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.totalFatG, 'g'),
                  },
                  {
                    label: 'Sodium',
                    v1: formatNutritionValue(compareNutrition[0].nutrition.sodiumMg, 'mg'),
                    v2: formatNutritionValue(compareNutrition[1].nutrition.sodiumMg, 'mg'),
                  },
                ].map((row) => (
                  <View key={row.label} style={styles.compRow}>
                    <Text style={styles.compAttrCol}>{row.label}</Text>
                    <Text style={styles.compValCol}>{row.v1}</Text>
                    <Text style={styles.compValCol}>{row.v2}</Text>
                  </View>
                ))}
              </ScrollView>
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
  headerSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
  savePrefBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  savePrefText: { fontSize: 12, fontWeight: '800', color: '#059669' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 12 },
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
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  clearLink: { fontSize: 12, fontWeight: '700', color: '#059669' },
  collectionsScroll: { gap: 8, paddingVertical: 2 },
  collectionCard: {
    width: 144,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  collectionTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  collectionDesc: { fontSize: 10.5, color: '#64748B', marginTop: 2 },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  noticeText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  compareBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#059669',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  compareBarText: { flex: 1, fontSize: 12, fontWeight: '700', color: '#0F172A' },
  compareNowBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  compareNowText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 6,
  },
  emptyTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  gridItemWrap: { marginBottom: 8 },
  compareTagBtn: {
    marginTop: -6,
    marginBottom: 4,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  compareTagBtnActive: { backgroundColor: '#059669' },
  compareTagText: { fontSize: 10.5, fontWeight: '700', color: '#334155' },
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
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  compRowHeader: {
    flexDirection: 'row',
    paddingVertical: 8,
    borderBottomWidth: 1.5,
    borderBottomColor: '#E2E8F0',
  },
  compRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  compAttrCol: { width: 92, fontSize: 12, fontWeight: '700', color: '#475569' },
  compValCol: { flex: 1, fontSize: 12, fontWeight: '600', color: '#0F172A', paddingLeft: 6 },
});
