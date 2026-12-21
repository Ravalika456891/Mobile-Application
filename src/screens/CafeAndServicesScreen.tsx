import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
} from 'react-native';
import { Icon } from '../components/Icon';
import { QuantityControl } from '../components/QuantityControl';
import { useApp } from '../context/AppContext';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { MASTER_CATALOG_PRODUCTS } from '../data/masterCatalog';
import { Product } from '../types';

type ServiceTab = 'cafe' | 'print' | 'gifting';

export const CafeAndServicesScreen: React.FC = () => {
  const { productCardWidth: cardWidth } = useResponsiveLayout();
  const {
    addToCart,
    removeFromCart,
    getItemQuantity,
    setActiveTab,
    showToast,
  } = useApp();

  const [activeSubTab, setActiveSubTab] = useState<ServiceTab>('cafe');

  // Blinkit-style Print Store Configurator (Protected Dev Fixture Mode)
  const [printFileName, setPrintFileName] = useState('study_notes_sample.pdf');
  const [pageCount, setPageCount] = useState('5');
  const [copies, setCopies] = useState('1');
  const [colorMode, setColorMode] = useState<'bw' | 'color'>('bw');
  const [printSides, setPrintSides] = useState<'single' | 'double'>('single');
  const [paperSize, setPaperSize] = useState<'A4' | 'A3'>('A4');
  const [spiralBinding, setSpiralBinding] = useState(false);

  const cafeItems = useMemo(
    () => MASTER_CATALOG_PRODUCTS.filter((p) => p.departmentId === 'cafe-special-services'),
    []
  );

  const giftingItems = useMemo(
    () => MASTER_CATALOG_PRODUCTS.filter((p) => p.departmentId === 'festivals-gifting'),
    []
  );

  const parsedPages = Math.max(1, Math.min(200, parseInt(pageCount, 10) || 1));
  const parsedCopies = Math.max(1, Math.min(50, parseInt(copies, 10) || 1));
  const perPageRate =
    colorMode === 'color'
      ? paperSize === 'A3'
        ? 18
        : 10
      : paperSize === 'A3'
      ? 6
      : 3;
  const bindingFee = spiralBinding ? 35 : 0;
  const printTotal = parsedPages * parsedCopies * perPageRate + bindingFee;

  const handleAddPrintOrderToCart = () => {
    const cleanFile = printFileName.trim();
    if (!cleanFile || !/\.(pdf|png|jpg|jpeg)$/i.test(cleanFile)) {
      showToast('Enter a valid .pdf, .jpg, or .png file name.');
      return;
    }
    const fileSlug = cleanFile
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 24);
    const printProduct: Product = {
      id: `print_${fileSlug}_${colorMode}_${paperSize}_${printSides}_${parsedPages}p_${parsedCopies}c${spiralBinding ? '_bind' : ''}`,
      name: `Print Store: ${cleanFile} (${parsedPages}p × ${parsedCopies})`,
      category: 'stationery-office',
      subcategory: 'Print Store',
      weightOrSize: `${paperSize} • ${colorMode === 'color' ? 'Color' : 'B&W'} • ${printSides === 'double' ? '2-Sided' : '1-Sided'}${spiralBinding ? ' + Binding' : ''}`,
      unit: `${parsedPages * parsedCopies} pages`,
      price: printTotal,
      originalPrice: printTotal + 10,
      inStock: true,
      stockCount: 50,
      rating: 4.9,
      reviewsCount: 120,
      deliveryTimeMins: 15,
      brand: 'QuickMart Print Store',
      image: 'https://images.unsplash.com/photo-1562564055-71e051d33c19?w=400&auto=format&fit=crop&q=80',
      description:
        'Development fixture print job. Sensitive customer document uploads require production encrypted storage before live launch.',
      tags: ['print-store', 'dev-fixture'],
    };
    addToCart(printProduct);
  };

  const renderProductGrid = (items: Product[]) => (
    <View style={styles.grid}>
      {items.map((item) => {
        const qty = getItemQuantity(item.id);
        const discount =
          item.originalPrice && item.originalPrice > item.price
            ? Math.round(((item.originalPrice - item.price) / item.originalPrice) * 100)
            : 0;
        return (
          <View key={item.id} style={[styles.card, { width: cardWidth }]}>
            <View style={styles.imgWrap}>
              <Image source={{ uri: item.image }} style={styles.cardImg} />
              {discount > 0 && (
                <View style={styles.discBadge}>
                  <Text style={styles.discBadgeText}>{discount}% OFF</Text>
                </View>
              )}
            </View>
            <Text style={styles.brandText}>{item.brand}</Text>
            <Text style={styles.prodName} numberOfLines={2}>
              {item.name}
            </Text>
            <Text style={styles.packText}>{item.weightOrSize}</Text>
            <View style={styles.cardFooter}>
              <View>
                <Text style={styles.priceText}>₹{item.price}</Text>
                {item.originalPrice && item.originalPrice > item.price && (
                  <Text style={styles.mrpText}>₹{item.originalPrice}</Text>
                )}
              </View>
              <QuantityControl product={item} size="sm" />
            </View>
          </View>
        );
      })}
    </View>
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <TouchableOpacity
        style={styles.backRow}
        onPress={() => setActiveTab('categories')}
        activeOpacity={0.75}
      >
        <Icon name="arrow-back" size={18} color="#059669" />
        <Text style={styles.backText}>Back to Categories</Text>
      </TouchableOpacity>

      <Text style={styles.title}>Café, Print Store &amp; Gifting</Text>
      <Text style={styles.subtitle}>
        Express fresh café bites, doorstep document printing &amp; curated seasonal hampers
      </Text>

      {/* Module Switcher */}
      <View style={styles.tabRow}>
        {(
          [
            { key: 'cafe', label: 'QuickMart Café' },
            { key: 'print', label: 'Print Store' },
            { key: 'gifting', label: 'Gifts & Seasonal' },
          ] as const
        ).map((t) => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tabPill, activeSubTab === t.key && styles.tabPillActive]}
            onPress={() => setActiveSubTab(t.key)}
          >
            <Text style={[styles.tabText, activeSubTab === t.key && styles.tabTextActive]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {activeSubTab === 'cafe' && (
        <>
          <View style={[styles.heroBanner, { backgroundColor: '#7C2D12' }]}>
            <Text style={styles.heroBadge}>BREWED FRESH • 12 MINS</Text>
            <Text style={styles.heroTitle}>QuickMart Café</Text>
            <Text style={styles.heroSub}>
              Vietnamese Cold Coffee, Adrak Masala Chai, hot Samosas &amp; artisanal baked snacks
            </Text>
          </View>
          {renderProductGrid(cafeItems)}
        </>
      )}

      {activeSubTab === 'print' && (
        <View style={styles.printCard}>
          <View style={styles.printNotice}>
            <Icon name="shield-checkmark" size={16} color="#1D4ED8" />
            <Text style={styles.printNoticeText}>
              Development Fixture Mode — Encrypted cloud document upload &amp; auto-deletion will be enabled before live launch.
            </Text>
          </View>

          <Text style={styles.printTitle}>Instant Print Store Configurator</Text>

          <Text style={styles.inputLabel}>Document Name (.pdf, .jpg, .png)</Text>
          <TextInput
            style={styles.input}
            value={printFileName}
            onChangeText={setPrintFileName}
            placeholder="assignment.pdf"
          />

          <View style={styles.twoColRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.inputLabel}>Pages (1–200)</Text>
              <TextInput
                style={styles.input}
                value={pageCount}
                onChangeText={setPageCount}
                keyboardType="number-pad"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.inputLabel}>Copies (1–50)</Text>
              <TextInput
                style={styles.input}
                value={copies}
                onChangeText={setCopies}
                keyboardType="number-pad"
              />
            </View>
          </View>

          <Text style={styles.inputLabel}>Print Color</Text>
          <View style={styles.optRow}>
            <TouchableOpacity
              style={[styles.optChip, colorMode === 'bw' && styles.optChipActive]}
              onPress={() => setColorMode('bw')}
            >
              <Text style={[styles.optText, colorMode === 'bw' && styles.optTextActive]}>
                Black &amp; White ({paperSize === 'A3' ? '₹6/pg' : '₹3/pg'})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.optChip, colorMode === 'color' && styles.optChipActive]}
              onPress={() => setColorMode('color')}
            >
              <Text style={[styles.optText, colorMode === 'color' && styles.optTextActive]}>
                Full Color ({paperSize === 'A3' ? '₹18/pg' : '₹10/pg'})
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.inputLabel}>Paper &amp; Sides</Text>
          <View style={styles.optRow}>
            {(['A4', 'A3'] as const).map((sz) => (
              <TouchableOpacity
                key={sz}
                style={[styles.optChip, paperSize === sz && styles.optChipActive]}
                onPress={() => setPaperSize(sz)}
              >
                <Text style={[styles.optText, paperSize === sz && styles.optTextActive]}>
                  {sz} Sheet
                </Text>
              </TouchableOpacity>
            ))}
            {(['single', 'double'] as const).map((sd) => (
              <TouchableOpacity
                key={sd}
                style={[styles.optChip, printSides === sd && styles.optChipActive]}
                onPress={() => setPrintSides(sd)}
              >
                <Text style={[styles.optText, printSides === sd && styles.optTextActive]}>
                  {sd === 'single' ? 'Single-Sided' : 'Double-Sided'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <TouchableOpacity
            style={[styles.optChip, { marginTop: 10, alignSelf: 'flex-start' }, spiralBinding && styles.optChipActive]}
            onPress={() => setSpiralBinding((v) => !v)}
          >
            <Text style={[styles.optText, spiralBinding && styles.optTextActive]}>
              {spiralBinding ? '✓ Spiral Binding Added (+₹35)' : '+ Add Spiral Binding (₹35)'}
            </Text>
          </TouchableOpacity>

          <View style={styles.printSummaryRow}>
            <View>
              <Text style={styles.printSummaryLabel}>Estimated Print Total</Text>
              <Text style={styles.printSummaryValue}>₹{printTotal}</Text>
            </View>
            <TouchableOpacity style={styles.printCtaBtn} onPress={handleAddPrintOrderToCart}>
              <Text style={styles.printCtaText}>Add Print Job to Cart</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {activeSubTab === 'gifting' && (
        <>
          <View style={[styles.heroBanner, { backgroundColor: '#BE123C' }]}>
            <Text style={styles.heroBadge}>CELEBRATE EVERY MOMENT</Text>
            <Text style={styles.heroTitle}>Gifts, Florals &amp; Festivals</Text>
            <Text style={styles.heroSub}>
              Curated dry-fruit hampers, fresh rose bouquets &amp; complete festive pooja kits
            </Text>
          </View>
          {renderProductGrid(giftingItems)}
        </>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 14, paddingBottom: 110 },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  backText: { fontSize: 13, fontWeight: '700', color: '#059669' },
  title: { fontSize: 22, fontWeight: '900', color: '#0F172A' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 2, marginBottom: 14 },
  tabRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tabPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  tabPillActive: { backgroundColor: '#059669', borderColor: '#059669' },
  tabText: { fontSize: 12, fontWeight: '800', color: '#334155' },
  tabTextActive: { color: '#FFFFFF' },
  heroBanner: { borderRadius: 18, padding: 16, marginBottom: 14 },
  heroBadge: { color: '#FDE68A', fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  heroTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '900', marginTop: 4 },
  heroSub: { color: 'rgba(255,255,255,0.9)', fontSize: 12, marginTop: 4, lineHeight: 17 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
  },
  imgWrap: { position: 'relative', marginBottom: 8 },
  cardImg: { width: '100%', height: 112, borderRadius: 12, backgroundColor: '#F1F5F9' },
  discBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: '#DC2626',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  discBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  brandText: { fontSize: 10, fontWeight: '800', color: '#059669', textTransform: 'uppercase' },
  prodName: { fontSize: 12, fontWeight: '800', color: '#0F172A', marginTop: 2, minHeight: 32 },
  packText: { fontSize: 11, color: '#64748B', marginTop: 2 },
  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 8 },
  priceText: { fontSize: 15, fontWeight: '900', color: '#0F172A' },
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
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#059669', borderRadius: 8 },
  stepBtn: { paddingHorizontal: 9, paddingVertical: 5 },
  stepText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  stepQty: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', paddingHorizontal: 4 },
  printCard: { backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  printNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  printNoticeText: { flex: 1, fontSize: 11, color: '#1E40AF', fontWeight: '600' },
  printTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 6 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#334155', marginTop: 10, marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  twoColRow: { flexDirection: 'row', gap: 10 },
  optRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  optChip: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#F8FAFC',
  },
  optChipActive: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  optText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  optTextActive: { color: '#FFFFFF' },
  printSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    marginTop: 16,
    paddingTop: 14,
  },
  printSummaryLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  printSummaryValue: { fontSize: 22, fontWeight: '900', color: '#0F172A' },
  printCtaBtn: { backgroundColor: '#1D4ED8', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12 },
  printCtaText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
});
