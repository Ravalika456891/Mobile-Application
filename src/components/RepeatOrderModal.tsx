import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Alert,
  Image,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import { Order, Product } from '../types';
import { formatPaise, toPaise } from '../services/billingService';
import { buildRepeatOrderPreview, RepeatOrderLinePreview } from '../services/reorderService';
import { resolveProductImageSource } from '../utils/imageRegistry';

interface RepeatOrderModalProps {
  visible: boolean;
  order: Order | null;
  onClose: () => void;
}

export const RepeatOrderModal: React.FC<RepeatOrderModalProps> = ({ visible, order, onClose }) => {
  const { products, cart, addToCart, clearCart, setActiveTab, showToast } = useApp();

  const preview = useMemo(
    () => (order ? buildRepeatOrderPreview(order, products) : null),
    [order, products]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [altSwapMap, setAltSwapMap] = useState<Record<string, Product>>({});

  useEffect(() => {
    if (!visible || !preview) return;
    const initialSelected: string[] = [];
    const initialQty: Record<string, number> = {};
    preview.lines.forEach((line) => {
      initialQty[line.lineId] = line.previousQty;
      if (line.availability === 'in_stock') {
        initialSelected.push(line.lineId);
      }
    });
    setSelectedIds(initialSelected);
    setQtyMap(initialQty);
    setAltSwapMap({});
  }, [visible, preview?.orderId]);

  if (!order || !preview) return null;

  const getChosenProduct = (line: RepeatOrderLinePreview): Product | null =>
    altSwapMap[line.lineId] || (line.availability === 'in_stock' ? line.liveProduct : null);

  const getQty = (line: RepeatOrderLinePreview): number => {
    const prod = getChosenProduct(line);
    const maxStock = prod ? Math.max(1, prod.stockCount || 1) : 10;
    return Math.max(1, Math.min(qtyMap[line.lineId] || line.previousQty, maxStock, 20));
  };

  const toggleLine = (lineId: string) => {
    setSelectedIds((prev) =>
      prev.includes(lineId) ? prev.filter((id) => id !== lineId) : [...prev, lineId]
    );
  };

  const eligibleLineIds = preview.lines
    .filter((l) => Boolean(getChosenProduct(l)))
    .map((l) => l.lineId);

  const allEligibleSelected =
    eligibleLineIds.length > 0 && eligibleLineIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    if (allEligibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(eligibleLineIds);
    }
  };

  const selectedEntries = preview.lines
    .filter((l) => selectedIds.includes(l.lineId))
    .map((l) => ({ line: l, product: getChosenProduct(l), qty: getQty(l) }))
    .filter((e): e is { line: RepeatOrderLinePreview; product: Product; qty: number } => Boolean(e.product));

  const updatedEstimatedTotalPaise = selectedEntries.reduce(
    (s, e) => s + toPaise(e.product.price) * e.qty,
    0
  );

  const commitSelectionToCart = (replaceExisting: boolean) => {
    if (replaceExisting) {
      clearCart();
    }
    let totalUnits = 0;
    selectedEntries.forEach(({ product, qty }) => {
      for (let i = 0; i < qty; i += 1) {
        addToCart(product);
        totalUnits += 1;
      }
    });
    onClose();
    showToast(`Added ${totalUnits} item(s) at live catalog prices`);
    setActiveTab('cart');
  };

  const handleConfirmAdd = () => {
    if (selectedEntries.length === 0) {
      showToast('Select at least one available item to repeat');
      return;
    }

    if (cart.length > 0) {
      if (Platform.OS === 'web') {
        const merge =
          typeof window !== 'undefined' &&
          window.confirm(
            `You already have ${cart.length} item(s) in your cart. Click OK to merge these ${selectedEntries.length} items into your Cart, or Cancel to stay here.`
          );
        if (merge) commitSelectionToCart(false);
        return;
      }

      Alert.alert(
        'Update Your Cart?',
        `Your cart currently has ${cart.length} item(s). Choose whether to merge or replace your current cart (new total ${formatPaise(updatedEstimatedTotalPaise)} at live prices).`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Replace Cart',
            style: 'destructive',
            onPress: () => commitSelectionToCart(true),
          },
          {
            text: 'Merge with Cart',
            onPress: () => commitSelectionToCart(false),
          },
        ]
      );
      return;
    }

    commitSelectionToCart(false);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Repeat Order #{preview.orderId}</Text>
              <Text style={styles.sub}>
                Review current prices, stock &amp; quantities before adding to Cart
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Icon name="close" size={20} color="#475569" />
            </TouchableOpacity>
          </View>

          <View style={styles.summaryStrip}>
            <TouchableOpacity onPress={toggleSelectAll} style={styles.selectAllBtn}>
              <Icon
                name={allEligibleSelected ? 'checkbox' : 'square-outline'}
                size={16}
                color="#059669"
              />
              <Text style={styles.selectAllText}>
                {allEligibleSelected ? 'Deselect All' : `Select All (${eligibleLineIds.length})`}
              </Text>
            </TouchableOpacity>
            <Text style={styles.metaText}>
              {preview.unavailableCount > 0 ? `${preview.unavailableCount} unavailable • ` : ''}
              {preview.priceChangedCount} price updates
            </Text>
          </View>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            {preview.lines.map((line) => {
              const swapped = altSwapMap[line.lineId];
              const activeProd = getChosenProduct(line);
              const isSelected = selectedIds.includes(line.lineId) && Boolean(activeProd);
              const qty = getQty(line);

              return (
                <View key={line.lineId} style={styles.lineCard}>
                  <TouchableOpacity
                    style={styles.checkWrap}
                    disabled={!activeProd}
                    onPress={() => toggleLine(line.lineId)}
                  >
                    <Icon
                      name={isSelected ? 'checkbox' : 'square-outline'}
                      size={18}
                      color={activeProd ? '#059669' : '#CBD5E1'}
                    />
                  </TouchableOpacity>

                  <Image
                    source={resolveProductImageSource(activeProd?.image || line.productImage)}
                    style={styles.thumb}
                  />

                  <View style={{ flex: 1 }}>
                    <Text style={styles.lineName} numberOfLines={2}>
                      {activeProd ? activeProd.name : line.productName}
                    </Text>
                    <Text style={styles.lineMeta}>
                      Prev: {line.previousQty}× @ ₹{line.previousPriceRupees}
                      {activeProd ? ` → Now ₹${activeProd.price}` : ''}
                    </Text>

                    {swapped && (
                      <Text style={styles.swappedText}>
                        Swapped with eligible alternative: {swapped.name}
                      </Text>
                    )}

                    {!activeProd && (
                      <View style={{ marginTop: 4, gap: 4 }}>
                        <Text style={styles.unavailBadge}>
                          {line.availability === 'discontinued' ? 'Discontinued' : 'Out of Stock'}
                          {line.isRxRestricted ? ' (Rx cannot auto-substitute)' : ''}
                        </Text>
                        {line.suggestedAlternative && (
                          <TouchableOpacity
                            style={styles.altBtn}
                            onPress={() => {
                              setAltSwapMap((prev) => ({
                                ...prev,
                                [line.lineId]: line.suggestedAlternative!,
                              }));
                              setSelectedIds((prev) =>
                                prev.includes(line.lineId) ? prev : [...prev, line.lineId]
                              );
                            }}
                          >
                            <Text style={styles.altBtnText}>
                              Use Alt: {line.suggestedAlternative.name} (₹{line.suggestedAlternative.price})
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}

                    {line.priceDeltaRupees !== 0 && activeProd && !swapped && (
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '700',
                          color: line.priceDeltaRupees > 0 ? '#D97706' : '#059669',
                          marginTop: 2,
                        }}
                      >
                        {line.priceDeltaRupees > 0
                          ? `Price +₹${line.priceDeltaRupees} vs previous order`
                          : `Price -₹${Math.abs(line.priceDeltaRupees)} lower today`}
                      </Text>
                    )}
                  </View>

                  {activeProd && (
                    <View style={styles.qtyBox}>
                      <TouchableOpacity
                        style={styles.qtyBtn}
                        onPress={() =>
                          setQtyMap((prev) => ({ ...prev, [line.lineId]: Math.max(1, qty - 1) }))
                        }
                      >
                        <Text style={styles.qtyBtnText}>−</Text>
                      </TouchableOpacity>
                      <Text style={styles.qtyVal}>{qty}</Text>
                      <TouchableOpacity
                        style={styles.qtyBtn}
                        onPress={() =>
                          setQtyMap((prev) => ({
                            ...prev,
                            [line.lineId]: Math.min(activeProd.stockCount || 10, qty + 1),
                          }))
                        }
                      >
                        <Text style={styles.qtyBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>

          <View style={styles.footer}>
            <View>
              <Text style={styles.totalLabel}>Updated Est. Total ({selectedEntries.length} items)</Text>
              <Text style={styles.totalVal}>{formatPaise(updatedEstimatedTotalPaise)}</Text>
            </View>
            <TouchableOpacity
              style={[styles.confirmBtn, selectedEntries.length === 0 && styles.confirmBtnDisabled]}
              disabled={selectedEntries.length === 0}
              onPress={handleConfirmAdd}
            >
              <Text style={styles.confirmBtnText}>Add Selected to Cart</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '86%',
    padding: 16,
  },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  title: { fontSize: 16, fontWeight: '900', color: '#0F172A' },
  sub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  closeBtn: { padding: 6 },
  summaryStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  selectAllBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  selectAllText: { fontSize: 12, fontWeight: '800', color: '#065F46' },
  metaText: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  scroll: { maxHeight: 380 },
  lineCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  checkWrap: { padding: 2 },
  thumb: { width: 42, height: 42, borderRadius: 8, backgroundColor: '#F1F5F9' },
  lineName: { fontSize: 12.5, fontWeight: '800', color: '#0F172A' },
  lineMeta: { fontSize: 11, color: '#475569', marginTop: 2 },
  swappedText: { fontSize: 10.5, fontWeight: '700', color: '#059669', marginTop: 2 },
  unavailBadge: { fontSize: 10.5, fontWeight: '800', color: '#DC2626' },
  altBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  altBtnText: { fontSize: 10.5, fontWeight: '800', color: '#065F46' },
  qtyBox: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  qtyBtn: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: { fontSize: 14, fontWeight: '900', color: '#0F172A' },
  qtyVal: { fontSize: 12.5, fontWeight: '800', color: '#0F172A', minWidth: 16, textAlign: 'center' },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  totalLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  totalVal: { fontSize: 16, fontWeight: '900', color: '#0F172A' },
  confirmBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
  },
  confirmBtnDisabled: { backgroundColor: '#94A3B8' },
  confirmBtnText: { fontSize: 13, fontWeight: '900', color: '#FFFFFF' },
});
