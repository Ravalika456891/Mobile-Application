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
import { Product } from '../types';
import { formatPaise } from '../services/billingService';
import {
  FamilyCartItem,
  FamilyMember,
  FamilyProfile,
  addOrMergeFamilyCartItem,
  canMemberApprovePurchases,
  computeFamilyCartSummary,
  createDefaultFamilyProfile,
  transitionFamilyCartApproval,
  validateApprovedFamilyCartForCheckout,
} from '../services/familyService';
import {
  getFamilyCartDB,
  getFamilyProfileDB,
  saveFamilyCartDB,
  saveFamilyProfileDB,
} from '../services/database';

export const FamilyCartScreen: React.FC = () => {
  const { currentUser, products, addToCart, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [profile, setProfile] = useState<FamilyProfile>(() =>
    createDefaultFamilyProfile(customerKey, currentUser?.name)
  );
  const [cartItems, setCartItems] = useState<FamilyCartItem[]>([]);
  const [activeMemberId, setActiveMemberId] = useState<string>('');
  const [requireApproval, setRequireApproval] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let mounted = true;
    Promise.all([getFamilyProfileDB(customerKey), getFamilyCartDB(customerKey)])
      .then(async ([savedProf, savedCart]) => {
        if (!mounted) return;
        const prof = savedProf || createDefaultFamilyProfile(customerKey, currentUser?.name);
        if (!savedProf) await saveFamilyProfileDB(customerKey, prof);
        setProfile(prof);
        setActiveMemberId(prof.members[0]?.id || '');
        setCartItems(savedCart);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey, currentUser?.name]);

  const activeMember: FamilyMember =
    profile.members.find((m) => m.id === activeMemberId) || profile.members[0];
  const isOwner = canMemberApprovePurchases(activeMember);

  const summary = useMemo(
    () => computeFamilyCartSummary(cartItems, profile.householdBudgetRupees),
    [cartItems, profile.householdBudgetRupees]
  );

  const catalogMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const eligible = products.filter((p) => p.inStock && (p.stockCount ?? 0) > 0 && !(p as any).prescriptionRequired);
    if (q.length < 2) return eligible.slice(0, 10);
    return eligible
      .filter((p) => p.name.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q))
      .slice(0, 10);
  }, [products, searchQuery]);

  const handleAddProduct = async (prod: Product) => {
    const res = addOrMergeFamilyCartItem(cartItems, {
      product: prod,
      quantity: 1,
      member: activeMember,
      requireApproval,
    });
    if (res.error) {
      Alert.alert('Permission Restricted', res.error);
      return;
    }
    const saved = await saveFamilyCartDB(customerKey, res.items);
    setCartItems(saved);
    showToast(
      res.merged
        ? `Merged quantity for ${prod.name}`
        : `Added ${prod.name} (${activeMember.role === 'owner' || !requireApproval ? 'Approved' : 'Pending Approval'})`
    );
  };

  const handleApproval = async (itemId: string, decision: 'approved' | 'rejected') => {
    const res = transitionFamilyCartApproval(cartItems, itemId, activeMember, decision);
    if (!res.success) {
      Alert.alert('Owner Approval Required', res.error || 'Only Family Owner can approve.');
      return;
    }
    const saved = await saveFamilyCartDB(customerKey, res.items);
    setCartItems(saved);
    showToast(decision === 'approved' ? 'Purchase request approved' : 'Purchase request rejected');
  };

  const handleAdjustQty = async (itemId: string, delta: number) => {
    if (activeMember.role === 'viewer') return;
    const next = cartItems
      .map((it) => (it.id === itemId ? { ...it, quantity: it.quantity + delta } : it))
      .filter((it) => it.quantity > 0);
    const saved = await saveFamilyCartDB(customerKey, next);
    setCartItems(saved);
  };

  const handleTransferApprovedToCheckout = () => {
    const validation = validateApprovedFamilyCartForCheckout(cartItems, products);
    if (validation.validItems.length === 0) {
      Alert.alert(
        'No Approved Items Ready',
        'Approve pending household items first (as Family Owner) before moving them to checkout.'
      );
      return;
    }

    const lines = [
      `Approved items: ${validation.validItems.length}`,
      `Estimated Payable: ${formatPaise(validation.estimatedPayablePaise)} (Delivery: ${
        validation.estimatedDeliveryPaise === 0 ? 'FREE' : formatPaise(validation.estimatedDeliveryPaise)
      })`,
    ];
    if (validation.priceChanges.length > 0) {
      lines.push(
        `Price updates: ${validation.priceChanges
          .map((c) => `${c.name} ₹${c.previousPrice}→₹${c.currentPrice}`)
          .join(', ')}`
      );
    }
    if (validation.skippedItems.length > 0) {
      lines.push(`Skipped (${validation.skippedItems.length}): pending or out-of-stock items.`);
    }

    Alert.alert('Move Approved Items to Cart', lines.join('\n\n'), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Add to Cart',
        onPress: async () => {
          let units = 0;
          validation.validItems.forEach((v) => {
            for (let i = 0; i < v.quantity; i += 1) {
              addToCart(v.product);
              units += 1;
            }
          });
          const movedIds = new Set(validation.validItems.map((v) => v.familyItemId));
          const updated = cartItems.map((it) =>
            movedIds.has(it.id) ? { ...it, approvalStatus: 'added_to_cart' as const } : it
          );
          const saved = await saveFamilyCartDB(customerKey, updated);
          setCartItems(saved);
          showToast(`Transferred ${units} approved item(s) to Cart`);
          setActiveTab('cart');
        },
      },
    ]);
  };

  const getStatusBadge = (st: FamilyCartItem['approvalStatus']) => {
    switch (st) {
      case 'approved':
        return { label: 'Approved', bg: '#ECFDF5', color: '#059669' };
      case 'pending_approval':
      case 'requested':
        return { label: 'Pending Approval', bg: '#FFFBEB', color: '#D97706' };
      case 'rejected':
        return { label: 'Rejected', bg: '#FEF2F2', color: '#DC2626' };
      case 'added_to_cart':
        return { label: 'In Cart', bg: '#EFF6FF', color: '#2563EB' };
      default:
        return { label: 'Purchased', bg: '#F1F5F9', color: '#475569' };
    }
  };

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity style={styles.backBtn} onPress={() => setActiveTab('profile')}>
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>My Family Cart</Text>
          <Text style={styles.headerSub}>{profile.familyName} • Combined household cart</Text>
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={() => setAddModalOpen(true)}>
          <Icon name="add" size={16} color="#FFFFFF" />
          <Text style={styles.addBtnText}>Add</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Local Prototype Notice */}
        <View style={styles.protoBanner}>
          <Icon name="shield-checkmark" size={15} color="#065F46" />
          <Text style={styles.protoText}>
            Local Shared-Cart Prototype — Household profiles run locally without cross-device sync. Approved items transfer to the existing checkout; no automatic orders or charges occur.
          </Text>
        </View>

        {/* Active Member Switcher + Approval Toggle */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {profile.members.map((m) => {
            const active = m.id === activeMember?.id;
            return (
              <TouchableOpacity
                key={m.id}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setActiveMemberId(m.id)}
              >
                <Text style={[styles.chipText, active && { color: '#FFFFFF' }]}>
                  {m.name} ({m.role})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Combined Budget & Member Subtotals */}
        <View style={styles.summaryCard}>
          <View style={styles.rowSpread}>
            <View>
              <Text style={styles.summaryLbl}>Combined Family Total</Text>
              <Text style={styles.summaryVal}>{formatPaise(summary.totalPaise)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.summaryLbl}>Household Budget ({formatPaise(summary.budgetPaise)})</Text>
              <Text
                style={[
                  styles.summaryVal,
                  { color: summary.remainingBudgetPaise < 0 ? '#DC2626' : '#059669' },
                ]}
              >
                {summary.remainingBudgetPaise < 0
                  ? `Over ${formatPaise(Math.abs(summary.remainingBudgetPaise))}`
                  : `${formatPaise(summary.remainingBudgetPaise)} left`}
              </Text>
            </View>
          </View>

          {summary.memberSubtotals.length > 0 && (
            <View style={styles.subtotalsWrap}>
              {summary.memberSubtotals.map((ms) => (
                <View key={ms.memberId} style={styles.memberSubPill}>
                  <Text style={styles.memberSubText}>
                    {ms.memberName}: {formatPaise(ms.subtotalPaise)} ({ms.itemCount})
                  </Text>
                </View>
              ))}
            </View>
          )}

          <TouchableOpacity
            style={styles.approvalToggleRow}
            onPress={() => setRequireApproval((v) => !v)}
          >
            <Icon name={requireApproval ? 'checkmark-circle' : 'ellipse-outline'} size={17} color="#059669" />
            <Text style={styles.approvalToggleText}>
              Require Family Owner approval for member requests
            </Text>
          </TouchableOpacity>
        </View>

        {/* Cart Items */}
        {cartItems.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="cart-outline" size={34} color="#94A3B8" />
            <Text style={styles.emptyTitle}>Family Cart is Empty</Text>
            <Text style={styles.emptySub}>
              Add products under any household member or send items directly from Family Shopping Lists.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <TouchableOpacity style={styles.primaryBtn} onPress={() => setAddModalOpen(true)}>
                <Text style={styles.primaryBtnText}>Add Product</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.outlineBtn} onPress={() => setActiveTab('family-lists')}>
                <Text style={styles.outlineBtnText}>Open Lists</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          cartItems.map((item) => {
            const badge = getStatusBadge(item.approvalStatus);
            const isPending = item.approvalStatus === 'pending_approval' || item.approvalStatus === 'requested';
            return (
              <View key={item.id} style={styles.itemCard}>
                <View style={styles.rowSpread}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>{item.productName}</Text>
                    <Text style={styles.itemMeta}>
                      Requested by {item.requestedByMemberName} • ₹{item.unitPriceRupees * item.quantity} ({item.quantity}x)
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.badgeText, { color: badge.color }]}>{badge.label}</Text>
                  </View>
                </View>

                <View style={styles.itemFooterRow}>
                  {activeMember.role !== 'viewer' && (
                    <View style={styles.qtyStepper}>
                      <TouchableOpacity onPress={() => handleAdjustQty(item.id, -1)} style={styles.qtyBtn}>
                        <Icon name="remove" size={13} color="#059669" />
                      </TouchableOpacity>
                      <Text style={styles.qtyVal}>{item.quantity}</Text>
                      <TouchableOpacity onPress={() => handleAdjustQty(item.id, 1)} style={styles.qtyBtn}>
                        <Icon name="add" size={13} color="#059669" />
                      </TouchableOpacity>
                    </View>
                  )}

                  {isPending && isOwner && (
                    <View style={{ flexDirection: 'row', gap: 6, marginLeft: 'auto' }}>
                      <TouchableOpacity
                        style={styles.approveBtn}
                        onPress={() => handleApproval(item.id, 'approved')}
                      >
                        <Text style={styles.approveBtnText}>Approve</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.rejectBtn}
                        onPress={() => handleApproval(item.id, 'rejected')}
                      >
                        <Text style={styles.rejectBtnText}>Reject</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              </View>
            );
          })
        )}

        <View style={{ height: 85 }} />
      </ScrollView>

      {/* Sticky Transfer to Checkout Footer */}
      {cartItems.length > 0 && (
        <View style={styles.footerBar}>
          <View>
            <Text style={styles.footerLbl}>{summary.approvedCount} approved item(s)</Text>
            <Text style={styles.footerTotal}>{formatPaise(summary.approvedTotalPaise)}</Text>
          </View>
          <TouchableOpacity
            style={styles.checkoutBtn}
            onPress={handleTransferApprovedToCheckout}
            activeOpacity={0.85}
          >
            <Icon name="cart-outline" size={17} color="#FFFFFF" />
            <Text style={styles.checkoutBtnText}>Move Approved to Checkout</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ADD PRODUCT MODAL */}
      <Modal visible={addModalOpen} animationType="slide" transparent>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add to Family Cart as {activeMember?.name}</Text>
              <TouchableOpacity onPress={() => setAddModalOpen(false)}>
                <Icon name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={[styles.formInput, { marginBottom: 8 }]}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search QuickMart products..."
              placeholderTextColor="#94A3B8"
            />
            <ScrollView style={{ maxHeight: 280 }}>
              {catalogMatches.map((p) => (
                <View key={p.id} style={styles.catalogRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>{p.name}</Text>
                    <Text style={styles.itemMeta}>{p.weightOrSize} • ₹{p.price}</Text>
                  </View>
                  <TouchableOpacity style={styles.outlineBtn} onPress={() => handleAddProduct(p)}>
                    <Text style={styles.outlineBtnText}>+ Add</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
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
  backBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#059669', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  addBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  protoBanner: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 10, gap: 8 },
  protoText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  chipActive: { backgroundColor: '#059669', borderColor: '#059669' },
  chipText: { fontSize: 11.5, fontWeight: '700', color: '#334155' },
  summaryCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 14, borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  rowSpread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  summaryLbl: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  summaryVal: { fontSize: 17, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  subtotalsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  memberSubPill: { backgroundColor: '#F1F5F9', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  memberSubText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  approvalToggleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  approvalToggleText: { fontSize: 11.5, color: '#475569', fontWeight: '600' },
  itemCard: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  itemName: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  itemMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  itemFooterRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyStepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#F0FDF4', borderRadius: 8, paddingHorizontal: 4, paddingVertical: 2, gap: 6 },
  qtyBtn: { padding: 2 },
  qtyVal: { fontSize: 12, fontWeight: '800', color: '#059669', minWidth: 14, textAlign: 'center' },
  approveBtn: { backgroundColor: '#059669', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7 },
  approveBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  rejectBtn: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7 },
  rejectBtnText: { color: '#DC2626', fontSize: 11, fontWeight: '800' },
  emptyBox: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB', gap: 8 },
  emptyTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  primaryBtn: { backgroundColor: '#059669', paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  outlineBtn: { borderWidth: 1, borderColor: '#059669', backgroundColor: '#ECFDF5', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9 },
  outlineBtnText: { color: '#059669', fontSize: 12, fontWeight: '800' },
  footerBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E5E7EB',
    paddingHorizontal: 14, paddingVertical: 10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
  },
  footerLbl: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  footerTotal: { fontSize: 16, fontWeight: '900', color: '#0F172A' },
  checkoutBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#059669', paddingVertical: 11, borderRadius: 12, gap: 6 },
  checkoutBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: Platform.OS === 'ios' ? 28 : 18 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', flex: 1 },
  formInput: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 12, height: 42, fontSize: 13, color: '#0F172A' },
  catalogRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', gap: 8 },
});
