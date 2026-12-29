import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  Platform,
  Alert,
} from 'react-native';
import { Icon } from '../components/Icon';
import { QuantityControl } from '../components/QuantityControl';
import { useApp } from '../context/AppContext';
import { resolveProductImageSource } from '../utils/imageRegistry';
import { formatFullAddressLine, normalizeAddressType } from '../services/addressService';
import { formatPaise, toPaise } from '../services/billingService';
import {
  fetchUserPrescriptions,
  validatePharmacyCartClient,
} from '../services/pharmacyService';
import { PrescriptionRecord } from '../types/pharmacy';
import { analyzeCartFulfillmentBuckets } from '../data/multiPlatform';
import { getBudgetPreferenceDB, getAppliedRewardRedemptionDB, setAppliedRewardRedemptionDB, getMembershipDB } from '../services/database';
import { BudgetPreference } from '../services/budgetService';
import { analyzeBestCoupon } from '../services/smartCouponService';
import { AppliedRewardRedemption, REWARDS_CONFIG } from '../services/rewardsService';
import { CustomerMembership, evaluateMembershipCartBenefits } from '../services/membershipService';
import { getIntelligentProductAlternatives } from '../services/recommendationEngine';
import { computeCartNutritionSummary } from '../services/healthyService';

export const CartScreen: React.FC = () => {
  const {
    currentUser,
    cart,
    savedForLater,
    billBreakdown,
    cartSyncStatus,
    availableCoupons,
    addToCart,
    removeFromCart,
    deleteFromCart,
    saveCartItemForLater,
    moveSavedItemToCart,
    removeSavedForLaterItem,
    clearCart,
    appliedCoupon,
    applyCoupon,
    removeCoupon,
    selectedDeliveryAddress,
    selectedAddressServiceability,
    openAddressModal,
    openCheckoutModal,
    openCheckoutAuthPrompt,
    products,
    setActiveTab,
    showToast,
  } = useApp();

  const [couponInput, setCouponInput] = useState('');
  const [showAllCoupons, setShowAllCoupons] = useState(false);
  const [showNutritionSummary, setShowNutritionSummary] = useState(false);
  const [userPrescriptions, setUserPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [savedBudgetPref, setSavedBudgetPref] = useState<BudgetPreference | null>(null);
  const [appliedReward, setAppliedReward] = useState<AppliedRewardRedemption | null>(null);
  const [membership, setMembership] = useState<CustomerMembership | null>(null);

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  useEffect(() => {
    getBudgetPreferenceDB(customerKey)
      .then(setSavedBudgetPref)
      .catch(() => setSavedBudgetPref(null));
    getAppliedRewardRedemptionDB(customerKey)
      .then(setAppliedReward)
      .catch(() => setAppliedReward(null));
    getMembershipDB(customerKey)
      .then(setMembership)
      .catch(() => setMembership(null));
  }, [customerKey, cart.length]);

  useEffect(() => {
    if (currentUser?.uid) {
      fetchUserPrescriptions(currentUser.uid).then(setUserPrescriptions).catch(() => { });
    } else {
      setUserPrescriptions([]);
    }
  }, [currentUser?.uid, cart.length]);

  const pharmacyCheck = validatePharmacyCartClient({
    items: cart,
    postalCode: selectedDeliveryAddress?.postalCode || selectedDeliveryAddress?.pincode,
    approvedPrescriptions: userPrescriptions,
  });

  const fulfillmentPlan = analyzeCartFulfillmentBuckets(cart);

  const hasAddress = Boolean(selectedDeliveryAddress);
  const isLocationServiceable = hasAddress && selectedAddressServiceability.isServiceable;
  const addressTypeLabel = selectedDeliveryAddress
    ? normalizeAddressType(
      selectedDeliveryAddress.addressType ||
      selectedDeliveryAddress.type ||
      selectedDeliveryAddress.title
    )
    : null;

  const hasStockConflict = cart.some((item) => {
    const liveProd = products.find((p) => p.id === item.product.id) || item.product;
    const maxStock = item.selectedVariant
      ? (item.selectedVariant.stock ?? item.selectedVariant.stockCount ?? liveProd.stockCount ?? 0)
      : (liveProd.stockCount ?? 0);
    return liveProd.inStock === false || maxStock < item.quantity;
  });

  const handleConfirmClearCart = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (window.confirm('Remove all items from your cart?')) {
        clearCart();
      }
      return;
    }
    Alert.alert(
      'Clear Shopping Cart',
      'Remove all items from your cart?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cart',
          style: 'destructive',
          onPress: () => clearCart(),
        },
      ]
    );
  };

  const handleProceedToCheckout = () => {
    if (!currentUser) {
      openCheckoutAuthPrompt('checkout');
      return;
    }
    if (hasStockConflict) {
      showToast('Please update or remove out-of-stock items before checkout');
      return;
    }
    if (pharmacyCheck.blockingErrors.length > 0) {
      Alert.alert(
        'Pharmacy Verification Required',
        pharmacyCheck.blockingErrors.join('\n\n'),
        [
          { text: 'Open Pharmacy & Rx', onPress: () => setActiveTab('pharmacy') },
          { text: 'OK', style: 'cancel' },
        ]
      );
      return;
    }
    if (!selectedDeliveryAddress) {
      showToast('Please select or add a delivery address first 📍');
      openAddressModal('list');
      return;
    }
    if (!selectedAddressServiceability.isServiceable) {
      showToast(selectedAddressServiceability.statusMessage);
      openAddressModal('list');
      return;
    }
    openCheckoutModal();
  };

  if (cart.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <View style={styles.emptyIconCircle}>
          <Icon name="cart-outline" size={54} color="#9CA3AF" />
        </View>
        <Text style={styles.emptyTitle}>Your Cart is Empty</Text>
        <Text style={styles.emptySubtitle}>
          Add fresh fruits, vegetables, dairy, snacks, or essentials from QuickMart to get started.
        </Text>
        <TouchableOpacity
          style={styles.browseStoreBtn}
          onPress={() => setActiveTab('home')}
          activeOpacity={0.85}
        >
          <Text style={styles.browseStoreBtnText}>Continue Shopping</Text>
        </TouchableOpacity>

        {savedForLater.length > 0 && (
          <View style={[styles.quickAddSection, { marginTop: 14 }]}>
            <Text style={styles.quickAddHeader}>Saved for Later ({savedForLater.length})</Text>
            <ScrollView style={{ maxHeight: 220 }} showsVerticalScrollIndicator={false}>
              {savedForLater.map((s) => {
                const live = products.find((p) => p.id === s.productId) || s.productSnapshot;
                const livePrice = live.price;
                const avail = Boolean(live.inStock && (live.stockCount ?? 0) > 0);
                return (
                  <View
                    key={s.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      backgroundColor: '#FFFFFF',
                      borderWidth: 1,
                      borderColor: '#E5E7EB',
                      borderRadius: 10,
                      padding: 10,
                      marginBottom: 8,
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }} numberOfLines={1}>
                        {live.name} ({s.quantity}×)
                      </Text>
                      <Text style={{ fontSize: 11, color: '#475569' }}>
                        {formatPaise(toPaise(livePrice))} • {avail ? 'In Stock' : 'Out of Stock'}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={[styles.applyBtn, { paddingHorizontal: 10, paddingVertical: 6 }, !avail && { backgroundColor: '#94A3B8' }]}
                        disabled={!avail}
                        onPress={() => moveSavedItemToCart(s.id)}
                      >
                        <Text style={[styles.applyBtnText, { fontSize: 11 }]}>Move to Cart</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => removeSavedForLaterItem(s.id)} style={{ justifyContent: 'center', paddingHorizontal: 6 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#DC2626' }}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        )}

        <View style={styles.quickAddSection}>
          <Text style={styles.quickAddHeader}>Popular Quick Adds</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickAddScroll}
          >
            {products.slice(0, 4).map((p) => {
              const outOfStock = !p.inStock || p.stockCount <= 0;
              return (
                <View key={p.id} style={styles.quickItemCard}>
                  <Image source={resolveProductImageSource(p.image)} style={styles.quickItemImg} />
                  <Text style={styles.quickItemName} numberOfLines={1}>
                    {p.name}
                  </Text>
                  <Text style={styles.quickItemPrice}>{formatPaise(toPaise(p.price))}</Text>
                  <TouchableOpacity
                    style={[styles.quickItemAddBtn, outOfStock && styles.quickItemAddBtnDisabled]}
                    onPress={() => addToCart(p)}
                    disabled={outOfStock}
                  >
                    <Text style={styles.quickItemAddText}>
                      {outOfStock ? 'Out of Stock' : '+ Add'}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    );
  }

  const activeCoupons = availableCoupons.filter((c) => {
    if (!c.isActive) return false;
    const expiryMs = Date.parse(c.expiryDate);
    return !Number.isFinite(expiryMs) || Date.now() <= expiryMs;
  });

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Compact Cart Budget Summary (Phase 2: Shop by Budget Integration) */}
        {savedBudgetPref && savedBudgetPref.budgetRupees > 0 && (() => {
          const budgetPaise = toPaise(savedBudgetPref.budgetRupees);
          const cartSubPaise = billBreakdown.itemSubtotalPaise;
          const remainingPaise = budgetPaise - cartSubPaise;
          const pct = Math.round((cartSubPaise / Math.max(1, budgetPaise)) * 100);
          const barColor = cartSubPaise > budgetPaise ? '#DC2626' : pct >= 80 ? '#D97706' : '#059669';
          return (
            <TouchableOpacity
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: 12,
                padding: 12,
                marginBottom: 10,
                borderWidth: 1,
                borderColor: barColor,
              }}
              onPress={() => setActiveTab('budget')}
              activeOpacity={0.85}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A', flexShrink: 1 }}>
                  Budget: {formatPaise(budgetPaise)} • Cart: {formatPaise(cartSubPaise)}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: barColor }}>
                    {remainingPaise < 0
                      ? `Over by ${formatPaise(Math.abs(remainingPaise))}`
                      : `${formatPaise(remainingPaise)} left`}
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#059669' }}>
                    Optimize →
                  </Text>
                </View>
              </View>
              <View style={{ height: 6, borderRadius: 999, backgroundColor: '#E2E8F0', overflow: 'hidden' }}>
                <View style={{ height: '100%', width: `${Math.min(100, pct)}%` as any, backgroundColor: barColor }} />
              </View>
            </TouchableOpacity>
          );
        })()}

        {/* Dynamic Serviceability & Cart Sync Status Banner */}
        <View
          style={[
            styles.speedBanner,
            currentUser && !isLocationServiceable && styles.speedBannerWarning,
          ]}
        >
          <View
            style={[
              styles.speedIconBox,
              currentUser && !isLocationServiceable && styles.speedIconBoxWarning,
            ]}
          >
            <Icon
              name={!currentUser || isLocationServiceable ? 'flash' : 'alert-circle'}
              size={16}
              color="#FFF"
            />
          </View>
          <View style={styles.speedTextCol}>
            <Text
              style={[
                styles.speedTitle,
                currentUser && !isLocationServiceable && styles.speedTitleWarning,
              ]}
            >
              {!currentUser
                ? 'Guest Cart Active'
                : !selectedDeliveryAddress
                  ? 'Select Delivery Address'
                  : isLocationServiceable
                    ? selectedAddressServiceability.estimatedDelivery
                      ? `Estimated Delivery: ${selectedAddressServiceability.estimatedDelivery}`
                      : `Delivery Available • PIN ${selectedAddressServiceability.postalCode}`
                    : `Unsupported Location (PIN ${selectedAddressServiceability.postalCode || 'N/A'})`}
            </Text>
            <Text
              style={[
                styles.speedSubtitle,
                currentUser && !isLocationServiceable && styles.speedSubtitleWarning,
              ]}
            >
              {!currentUser
                ? 'Your cart items are saved locally — log in or create an account at checkout'
                : cartSyncStatus === 'synced'
                  ? 'Cart synced with your account'
                  : cartSyncStatus === 'offline-cache'
                    ? 'Offline cart cache active — will sync with your account'
                    : 'Your cart is ready for checkout'}
            </Text>
          </View>
        </View>

        {/* Pharmacy & Grocery Cart Distinction + Separate Fulfillment / Rx Notice */}
        {pharmacyCheck.hasPharmacyItems && (
          <View
            style={{
              backgroundColor: pharmacyCheck.blockingErrors.length > 0 ? '#FEF2F2' : '#F0FDFA',
              borderColor: pharmacyCheck.blockingErrors.length > 0 ? '#FECACA' : '#99F6E4',
              borderWidth: 1,
              borderRadius: 12,
              padding: 12,
              marginBottom: 12,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: '800',
                color: pharmacyCheck.blockingErrors.length > 0 ? '#991B1B' : '#115E59',
              }}
            >
              {pharmacyCheck.requiresSeparateFulfillment
                ? 'Grocery + Pharmacy Cart (Separate Sealed Fulfillment)'
                : 'Pharmacy Healthcare Cart (Discreet Packaging)'}
            </Text>
            {pharmacyCheck.blockingErrors.length > 0 ? (
              <Text style={{ fontSize: 12, color: '#B91C1C', marginTop: 4 }}>
                {pharmacyCheck.blockingErrors[0]}
              </Text>
            ) : (
              <Text style={{ fontSize: 12, color: '#0F766E', marginTop: 4 }}>
                Pharmacy items are packed separately in discreet sealed bags and validated by FEFO batch rules.
              </Text>
            )}
          </View>
        )}

        {/* Multi-Fulfillment Split-Order Summary (Quick vs Standard vs Scheduled vs Café/Print/Pharmacy) */}
        {(fulfillmentPlan.isSplitOrder ||
          fulfillmentPlan.buckets.some((b) => b.key === 'standard' || b.key === 'scheduled')) && (
            <View
              style={{
                backgroundColor: '#EEF2FF',
                borderColor: '#C7D2FE',
                borderWidth: 1,
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '800', color: '#312E81' }}>
                {fulfillmentPlan.isSplitOrder
                  ? `Split Delivery Plan (${fulfillmentPlan.buckets.length} Shipments)`
                  : 'Fulfillment & Delivery Schedule'}
              </Text>
              {fulfillmentPlan.buckets.map((b) => (
                <Text key={b.key} style={{ fontSize: 12, color: '#3730A3', marginTop: 3 }}>
                  • {b.label} ({b.itemCount} item{b.itemCount > 1 ? 's' : ''}) — Est. {b.eta}
                </Text>
              ))}
            </View>
          )}

        {/* Delivery Address Card (Protected — Guests must log in to select/save addresses) */}
        <View
          style={[
            styles.addressCard,
            currentUser &&
            selectedDeliveryAddress &&
            !selectedAddressServiceability.isServiceable &&
            styles.addressCardUnserviceable,
          ]}
        >
          <View style={styles.addressHeaderRow}>
            <View style={styles.addressHeaderLeft}>
              <View style={styles.addrTitleGroup}>
                <Icon
                  name="location"
                  size={18}
                  color={!currentUser || isLocationServiceable ? '#059669' : '#DC2626'}
                />
                <Text style={styles.addrHeading}>Delivery Address</Text>
              </View>
              {currentUser && addressTypeLabel && (
                <View style={styles.addrTypePill}>
                  <Text style={styles.addrTypePillText}>
                    {addressTypeLabel.toUpperCase()}
                  </Text>
                </View>
              )}
              {currentUser && selectedDeliveryAddress?.isDefault && (
                <View style={styles.defaultBadge}>
                  <Text style={styles.defaultBadgeText}>DEFAULT</Text>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={styles.changeAddrBtn}
              onPress={() =>
                currentUser ? openAddressModal('list') : openCheckoutAuthPrompt('checkout')
              }
              activeOpacity={0.8}
            >
              <Text style={styles.changeAddrBtnText}>
                {!currentUser ? 'Login' : selectedDeliveryAddress ? 'Change' : '+ Select'}
              </Text>
            </TouchableOpacity>
          </View>

          {!currentUser ? (
            <Text style={styles.noAddressPrompt}>
              Guest browsing mode: personal delivery addresses require an account. Tap "Proceed to Checkout" or "Login" to choose a delivery address.
            </Text>
          ) : selectedDeliveryAddress ? (
            <>
              <Text style={styles.recipientText}>
                {selectedDeliveryAddress.customerName || selectedDeliveryAddress.name} •{' '}
                {selectedDeliveryAddress.phoneNumber || selectedDeliveryAddress.phone}
              </Text>
              <Text style={styles.addrVal}>
                {formatFullAddressLine(selectedDeliveryAddress) ||
                  selectedDeliveryAddress.address}
              </Text>
              <View
                style={[
                  styles.serviceabilityBadgeRow,
                  selectedAddressServiceability.isServiceable
                    ? styles.serviceabilityOkBox
                    : styles.serviceabilityFailBox,
                ]}
              >
                <Icon
                  name={
                    selectedAddressServiceability.isServiceable
                      ? 'checkmark-circle'
                      : 'alert-circle'
                  }
                  size={14}
                  color={
                    selectedAddressServiceability.isServiceable ? '#059669' : '#DC2626'
                  }
                />
                <Text
                  style={[
                    styles.serviceabilityBadgeText,
                    {
                      color: selectedAddressServiceability.isServiceable
                        ? '#065F46'
                        : '#991B1B',
                    },
                  ]}
                >
                  {selectedAddressServiceability.statusMessage}
                </Text>
              </View>
            </>
          ) : (
            <Text style={styles.noAddressPrompt}>
              No delivery address selected. Tap "+ Select" to choose an address — your cart will stay intact.
            </Text>
          )}
        </View>

        {/* Cart Items Card with Clear Cart & Stock Availability */}
        <View style={styles.cardBox}>
          <View style={styles.cardHeaderSpread}>
            <Text style={styles.boxTitle}>Cart Items ({cart.length})</Text>
            <TouchableOpacity onPress={handleConfirmClearCart} style={styles.clearCartBtn}>
              <Text style={styles.clearCartBtnText}>Clear Cart</Text>
            </TouchableOpacity>
          </View>

          {cart.map((item, idx) => {
            const liveProd = products.find((p) => p.id === item.product.id) || item.product;
            const unitPricePaise = toPaise(
              item.selectedVariant ? item.selectedVariant.price : liveProd.price
            );
            const lineTotalPaise = unitPricePaise * item.quantity;
            const maxStock = item.selectedVariant
              ? item.selectedVariant.stock ?? item.selectedVariant.stockCount ?? liveProd.stockCount
              : liveProd.stockCount;
            const isOos = !liveProd.inStock || maxStock <= 0;
            const atStockLimit = item.quantity >= maxStock;
            const itemKey = `${liveProd.id}-${item.selectedVariant?.id || idx}`;

            return (
              <View key={itemKey} style={styles.cartRow}>
                <View style={styles.cartRowTop}>
                  <Image
                    source={resolveProductImageSource(liveProd.image)}
                    style={styles.productThumb}
                  />
                  <View style={styles.itemMeta}>
                    <Text style={styles.itemName} numberOfLines={2}>
                      {liveProd.name}
                    </Text>
                    <Text style={styles.itemWeight}>
                      {item.selectedVariant
                        ? item.selectedVariant.name || item.selectedVariant.size
                        : liveProd.weightOrSize || liveProd.unit || '1 unit'}{' '}
                      • {formatPaise(unitPricePaise)} each
                    </Text>

                    <Text
                      style={[
                        styles.stockPill,
                        isOos
                          ? styles.stockPillOos
                          : maxStock <= 5
                            ? styles.stockPillLow
                            : styles.stockPillOk,
                      ]}
                    >
                      {isOos
                        ? 'Out of Stock'
                        : maxStock <= 5
                          ? `Only ${maxStock} left`
                          : `In Stock (${maxStock})`}
                    </Text>
                  </View>

                  <View style={styles.itemRightCol}>
                    <Text style={styles.itemPrice}>{formatPaise(lineTotalPaise)}</Text>
                    <QuantityControl
                      product={liveProd}
                      variant={item.selectedVariant}
                      size="md"
                    />
                  </View>
                </View>

                <View style={styles.cartRowActions}>
                  <TouchableOpacity
                    onPress={() => saveCartItemForLater(liveProd.id, item.selectedVariant?.id)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <Text style={[styles.removeItemLink, { color: '#047857' }]}>Save for later</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => deleteFromCart(liveProd.id, item.selectedVariant?.id)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <Text style={styles.removeItemLink}>Remove</Text>
                  </TouchableOpacity>
                </View>

                {isOos && (() => {
                  const rep = getIntelligentProductAlternatives({
                    target: liveProd,
                    allProducts: products,
                    limit: 1,
                  })[0];
                  if (!rep) return null;
                  return (
                    <TouchableOpacity
                      style={{
                        marginTop: 6,
                        marginLeft: 66,
                        backgroundColor: '#ECFDF5',
                        borderWidth: 1,
                        borderColor: '#A7F3D0',
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        alignSelf: 'flex-start',
                      }}
                      onPress={() => {
                        Alert.alert(
                          'Replace Unavailable Item',
                          `Replace "${liveProd.name}" with "${rep.product.name}" (₹${rep.product.price}, ${rep.reason})?`,
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Replace in Cart',
                              onPress: () => {
                                deleteFromCart(liveProd.id, item.selectedVariant?.id);
                                addToCart(rep.product);
                                showToast(`Replaced with ${rep.product.name}`);
                              },
                            },
                          ]
                        );
                      }}
                    >
                      <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#059669' }}>
                        Replace with {rep.product.name} (₹{rep.product.price})
                      </Text>
                    </TouchableOpacity>
                  );
                })()}
              </View>
            );
          })}

          <TouchableOpacity
            style={styles.continueShoppingInline}
            onPress={() => setActiveTab('home')}
          >
            <Icon name="add" size={14} color="#059669" />
            <Text style={styles.continueShoppingInlineText}>Continue Shopping</Text>
          </TouchableOpacity>
        </View>

        {/* Optional Expandable Nutrition Cart Summary (Phase 7 Part A) */}
        {(() => {
          const nutrSummary = computeCartNutritionSummary(cart, products);
          return (
            <View
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: 12,
                borderWidth: 1,
                borderColor: '#E5E7EB',
                padding: 12,
                marginBottom: 10,
              }}
            >
              <TouchableOpacity
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                onPress={() => setShowNutritionSummary((v) => !v)}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                  <Icon name="nutrition-outline" size={16} color="#059669" />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                      Nutrition Cart Summary
                    </Text>
                    <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                      Verified labels for {nutrSummary.verifiedItemCount}/{nutrSummary.totalItemsInCart} item(s) • Optional
                    </Text>
                  </View>
                </View>
                <Icon
                  name={showNutritionSummary ? 'chevron-down' : 'chevron-forward'}
                  size={16}
                  color="#64748B"
                />
              </TouchableOpacity>

              {showNutritionSummary && (
                <View style={{ marginTop: 10, gap: 8 }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {[
                      { label: 'Calories', val: nutrSummary.totals.caloriesKcal, unit: 'kcal' },
                      { label: 'Protein', val: nutrSummary.totals.proteinG, unit: 'g' },
                      { label: 'Carbs', val: nutrSummary.totals.carbsG, unit: 'g' },
                      { label: 'Fats', val: nutrSummary.totals.fatG, unit: 'g' },
                      { label: 'Fibre', val: nutrSummary.totals.fibreG, unit: 'g' },
                      { label: 'Sugar', val: nutrSummary.totals.sugarG, unit: 'g' },
                      { label: 'Sodium', val: nutrSummary.totals.sodiumMg, unit: 'mg' },
                    ].map((m) => (
                      <View
                        key={m.label}
                        style={{
                          backgroundColor: '#F8FAFC',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          borderRadius: 8,
                          paddingHorizontal: 8,
                          paddingVertical: 5,
                          minWidth: '30%',
                        }}
                      >
                        <Text style={{ fontSize: 10, color: '#64748B', fontWeight: '600' }}>
                          {m.label}
                        </Text>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>
                          {m.val !== null ? `${m.val} ${m.unit}` : 'Missing'}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {nutrSummary.missingDataItems.length > 0 && (
                    <Text style={{ fontSize: 11, color: '#B45309', fontWeight: '600' }}>
                      Missing nutrition label on: {nutrSummary.missingDataItems.join(', ')}
                    </Text>
                  )}
                  <Text style={{ fontSize: 10.5, color: '#64748B', fontStyle: 'italic' }}>
                    {nutrSummary.disclaimer}
                  </Text>
                </View>
              )}
            </View>
          );
        })()}

        {/* QuickMart Plus Membership Preview Strip */}
        {(() => {
          const plusEval = evaluateMembershipCartBenefits({
            membership,
            itemSubtotalPaise: billBreakdown.itemSubtotalPaise,
            deliveryFeePaise: billBreakdown.deliveryFeePaise,
            handlingFeePaise: billBreakdown.handlingFeePaise,
          });
          return (
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: plusEval.isActiveMember ? '#065F46' : '#F8FAFC',
                borderWidth: 1,
                borderColor: plusEval.isActiveMember ? '#065F46' : '#E2E8F0',
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                marginBottom: 10,
                gap: 8,
              }}
              onPress={() => setActiveTab('membership')}
              activeOpacity={0.85}
            >
              <Icon name="star" size={16} color={plusEval.isActiveMember ? '#FDE047' : '#059669'} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: plusEval.isActiveMember ? '#FFFFFF' : '#0F172A' }}>
                  {plusEval.isActiveMember
                    ? `${plusEval.planName} Active`
                    : 'Save with QuickMart Plus'}
                </Text>
                <Text style={{ fontSize: 11, color: plusEval.isActiveMember ? '#D1FAE5' : '#64748B', marginTop: 1 }}>
                  {plusEval.isActiveMember && plusEval.totalMemberSavingsPaise > 0
                    ? `${plusEval.benefitSummary} • Est. ${formatPaise(plusEval.totalMemberSavingsPaise)} fee savings`
                    : plusEval.benefitSummary}
                </Text>
              </View>
              <Icon name="chevron-forward" size={15} color={plusEval.isActiveMember ? '#FFFFFF' : '#64748B'} />
            </TouchableOpacity>
          );
        })()}

        {/* QuickMart Rewards Cart Integration (Prototype Preview) */}
        <View
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: 12,
            borderWidth: 1,
            borderColor: appliedReward ? '#059669' : '#E5E7EB',
            padding: 12,
            marginBottom: 10,
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
              <Icon name="gift" size={16} color="#059669" />
              <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A', flexShrink: 1 }}>
                QuickMart Rewards
              </Text>
            </View>
            {currentUser && appliedReward ? (
              <TouchableOpacity
                style={{ flexShrink: 0 }}
                onPress={async () => {
                  await setAppliedRewardRedemptionDB(customerKey, null);
                  setAppliedReward(null);
                  showToast('Removed applied reward points');
                }}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#DC2626' }}>Remove</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={{ flexShrink: 0 }}
                onPress={() =>
                  currentUser
                    ? setActiveTab('rewards')
                    : openCheckoutAuthPrompt(
                        'protected_feature',
                        'Please log in or create an account to earn or redeem rewards. Your cart items will be saved.'
                      )
                }
              >
                <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#059669' }}>
                  {currentUser ? 'Redeem Points →' : 'Login for Rewards'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          {!currentUser ? (
            <Text style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
              Log in or create an account to earn or redeem QuickMart Rewards on your orders.
            </Text>
          ) : appliedReward ? (
            <Text style={{ fontSize: 11.5, color: appliedCoupon && !REWARDS_CONFIG.allowStackingWithCoupons ? '#B45309' : '#047857', marginTop: 4 }}>
              {appliedCoupon && !REWARDS_CONFIG.allowStackingWithCoupons
                ? 'Cannot stack reward points with an active coupon — remove coupon or reward before checkout.'
                : `${appliedReward.points} pts applied (Est. ${formatPaise(appliedReward.estimatedDiscountPaise)} off — Prototype preview)`}
            </Text>
          ) : (
            <Text style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>
              Earn {REWARDS_CONFIG.earnRatePointsPer100Rupees} pts per ₹100 on completed orders or redeem available points.
            </Text>
          )}
        </View>

        {/* Smart Best Coupon Recommendation (Phase 3 Step 6) */}
        {(() => {
          const couponAnalysis = analyzeBestCoupon({
            coupons: availableCoupons,
            cart,
            itemSubtotalPaise: billBreakdown.itemSubtotalPaise,
            deliveryFeePaise: billBreakdown.deliveryFeePaise,
            handlingFeePaise: billBreakdown.handlingFeePaise,
            taxPaise: billBreakdown.taxPaise,
          });
          const best = couponAnalysis.bestCoupon;
          const isBestApplied =
            best && appliedCoupon && appliedCoupon.code.toUpperCase() === best.coupon.code.toUpperCase();

          return (
            <View
              style={{
                backgroundColor: '#ECFDF5',
                borderWidth: 1,
                borderColor: '#A7F3D0',
                borderRadius: 14,
                padding: 12,
                marginBottom: 10,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                  <Icon name="ticket" size={16} color="#059669" />
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#065F46', flexShrink: 1 }}>
                    Best Available Coupon
                  </Text>
                </View>
                <TouchableOpacity style={{ flexShrink: 0 }} onPress={() => setShowAllCoupons((v) => !v)}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#059669' }}>
                    {showAllCoupons ? 'Hide All' : `View All (${availableCoupons.length})`}
                  </Text>
                </TouchableOpacity>
              </View>

              {best ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                      {best.coupon.code} • Save {formatPaise(best.discountPaise)}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#047857', marginTop: 2 }}>
                      {best.coupon.description || `Payable: ${formatPaise(best.finalPayablePaise)}`}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={{
                      backgroundColor: isBestApplied ? '#D1FAE5' : '#059669',
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 8,
                    }}
                    onPress={() => {
                      if (!isBestApplied) applyCoupon(best.coupon.code);
                    }}
                    disabled={Boolean(isBestApplied)}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '800', color: isBestApplied ? '#065F46' : '#FFFFFF' }}>
                      {isBestApplied ? 'Applied' : 'Apply Coupon'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <Text style={{ fontSize: 11.5, color: '#047857', marginTop: 6 }}>
                  No eligible coupons for the current cart value yet. Tap View All to see minimum order requirements.
                </Text>
              )}

              {showAllCoupons && (
                <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: '#A7F3D0', paddingTop: 8, gap: 6 }}>
                  {couponAnalysis.eligibleCoupons.map((ec) => (
                    <View key={ec.coupon.code} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>
                          {ec.coupon.code} (Save {formatPaise(ec.discountPaise)})
                        </Text>
                        <Text style={{ fontSize: 10.5, color: '#047857' }}>
                          Final payable: {formatPaise(ec.finalPayablePaise)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={{ backgroundColor: '#059669', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 }}
                        onPress={() => applyCoupon(ec.coupon.code)}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>Apply</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                  {couponAnalysis.ineligibleCoupons.map((ic) => (
                    <View key={ic.coupon.code} style={{ opacity: 0.7 }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#475569' }}>
                        {ic.coupon.code} — Unavailable
                      </Text>
                      <Text style={{ fontSize: 10.5, color: '#B45309' }}>
                        Reason: {ic.reason}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })()}

        {/* Coupon Section */}
        <View style={styles.cardBox}>
          <View style={styles.cardHeaderSpread}>
            <Text style={styles.boxTitle}>Apply Coupon</Text>
            <View style={styles.testCouponBadge}>
              <Text style={styles.testCouponBadgeText}>TEST COUPONS</Text>
            </View>
          </View>
          {appliedCoupon && billBreakdown.couponDiscountPaise > 0 ? (
            <View style={styles.appliedCouponRow}>
              <View style={styles.appliedCouponLeft}>
                <Icon name="ticket" size={16} color="#10B981" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.appliedCode}>{appliedCoupon.code}</Text>
                  <Text style={styles.appliedSaved}>
                    Saved {formatPaise(billBreakdown.couponDiscountPaise)} (Preview)
                  </Text>
                </View>
              </View>
              <TouchableOpacity style={{ flexShrink: 0 }} onPress={removeCoupon}>
                <Text style={styles.removeCouponText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              <View style={styles.couponInputRow}>
                <TextInput
                  style={styles.couponInput}
                  placeholder="Enter code (e.g. TESTFLAT50)"
                  placeholderTextColor="#9CA3AF"
                  autoCapitalize="characters"
                  value={couponInput}
                  onChangeText={setCouponInput}
                />
                <TouchableOpacity
                  style={styles.applyBtn}
                  onPress={() => {
                    if (couponInput.trim()) {
                      applyCoupon(couponInput.trim());
                      setCouponInput('');
                    }
                  }}
                >
                  <Text style={styles.applyBtnText}>Apply</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.couponChipsRow}>
                {activeCoupons.map((c) => (
                  <TouchableOpacity
                    key={c.code}
                    style={styles.couponChip}
                    onPress={() => applyCoupon(c.code)}
                  >
                    <Icon name="ticket-outline" size={12} color="#047857" />
                    <Text style={styles.couponChipText}>{c.code}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </View>

        {/* Integer-Paise Bill Details */}
        <View style={styles.cardBox}>
          <Text style={styles.boxTitle}>Bill Details</Text>
          <View style={styles.billLine}>
            <Text style={styles.billKey}>Item Subtotal</Text>
            <Text style={styles.billVal}>{formatPaise(billBreakdown.itemSubtotalPaise)}</Text>
          </View>

          {billBreakdown.productDiscountPaise > 0 && (
            <View style={styles.billLine}>
              <Text style={[styles.billKey, { color: '#059669' }]}>Product Discounts</Text>
              <Text style={[styles.billVal, { color: '#059669' }]}>
                -{formatPaise(billBreakdown.productDiscountPaise)}
              </Text>
            </View>
          )}

          {billBreakdown.couponDiscountPaise > 0 && (
            <View style={styles.billLine}>
              <Text style={[styles.billKey, { color: '#059669' }]}>
                Coupon Discount ({appliedCoupon?.code})
              </Text>
              <Text style={[styles.billVal, { color: '#059669' }]}>
                -{formatPaise(billBreakdown.couponDiscountPaise)}
              </Text>
            </View>
          )}

          <View style={styles.billLine}>
            <Text style={styles.billKey}>Delivery Charges</Text>
            <Text style={styles.billVal}>
              {billBreakdown.deliveryFeePaise === 0 ? (
                <Text style={{ color: '#10B981', fontWeight: '800' }}>FREE</Text>
              ) : (
                formatPaise(billBreakdown.deliveryFeePaise)
              )}
            </Text>
          </View>

          <View style={styles.billLine}>
            <Text style={styles.billKey}>Handling Charges</Text>
            <Text style={styles.billVal}>
              {billBreakdown.handlingFeePaise === 0 ? (
                <Text style={{ color: '#10B981', fontWeight: '800' }}>FREE</Text>
              ) : (
                formatPaise(billBreakdown.handlingFeePaise)
              )}
            </Text>
          </View>

          <View style={styles.billLine}>
            <Text style={styles.billKey}>{billBreakdown.taxLabel}</Text>
            <Text style={styles.billVal}>{formatPaise(billBreakdown.taxPaise)}</Text>
          </View>

          <View style={styles.divider} />
          <View style={styles.billLineTotal}>
            <Text style={styles.totalKey}>Total Payable</Text>
            <Text style={styles.totalVal}>{formatPaise(billBreakdown.totalPayablePaise)}</Text>
          </View>

          {billBreakdown.totalSavingsPaise > 0 && (
            <View style={styles.savingsRow}>
              <Icon name="sparkles" size={14} color="#059669" />
              <Text style={styles.savingsText}>
                You save {formatPaise(billBreakdown.totalSavingsPaise)} on this order
              </Text>
            </View>
          )}

          <Text style={styles.estimateDisclaimer}>{billBreakdown.disclaimer}</Text>
        </View>

        {savedForLater.length > 0 && (
          <View style={styles.cardBox}>
            <Text style={styles.boxTitle}>Saved for Later ({savedForLater.length})</Text>
            <Text style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>
              Saved items do not reserve commercial stock. Current price &amp; availability are validated when moved to Cart.
            </Text>
            {savedForLater.map((s) => {
              const live = products.find((p) => p.id === s.productId) || s.productSnapshot;
              const livePrice = live.price;
              const avail = Boolean(live.inStock && (live.stockCount ?? 0) > 0);
              const priceChanged = livePrice !== s.savedPriceRupees;
              return (
                <View key={s.id} style={styles.savedRow}>
                  <Image source={resolveProductImageSource(live.image)} style={styles.productThumb} />
                  <View style={styles.itemMeta}>
                    <Text style={styles.itemName} numberOfLines={2}>
                      {live.name} ({s.quantity}×)
                    </Text>
                    <Text style={styles.itemWeight}>
                      {formatPaise(toPaise(livePrice))} •{' '}
                      {avail ? `In Stock (${live.stockCount})` : 'Out of Stock'}
                      {priceChanged ? ` • Was ₹${s.savedPriceRupees}` : ''}
                    </Text>
                    <View style={styles.stockLine}>
                      <TouchableOpacity
                        style={[
                          styles.applyBtn,
                          { paddingHorizontal: 10, paddingVertical: 5 },
                          !avail && { backgroundColor: '#94A3B8' },
                        ]}
                        disabled={!avail}
                        onPress={() => moveSavedItemToCart(s.id)}
                      >
                        <Text style={[styles.applyBtnText, { fontSize: 11 }]}>Move to Cart</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => removeSavedForLaterItem(s.id)}>
                        <Text style={styles.removeItemLink}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Bottom Checkout CTA Bar */}
      <View style={styles.checkoutBar}>
        <View style={styles.checkoutLeft}>
          <Text style={styles.checkoutTotalLabel}>TOTAL PAYABLE</Text>
          <Text style={styles.checkoutTotalVal}>
            {formatPaise(billBreakdown.totalPayablePaise)}
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.placeOrderBtn,
            ((hasAddress && !isLocationServiceable) || hasStockConflict) &&
            styles.placeOrderBtnBlocked,
          ]}
          onPress={handleProceedToCheckout}
          activeOpacity={0.88}
        >
          <Text style={styles.placeOrderText} numberOfLines={1}>
            {hasStockConflict
              ? 'Check Stock Limits'
              : !currentUser
                ? 'Proceed to Checkout'
                : !hasAddress
                  ? 'Select Delivery Address'
                  : !isLocationServiceable
                    ? 'Unsupported PIN Location'
                    : 'Proceed to Checkout'}
          </Text>
          <Icon
            name={
              hasStockConflict || (currentUser && hasAddress && !isLocationServiceable)
                ? 'alert-circle'
                : currentUser && !hasAddress
                  ? 'location'
                  : 'arrow-forward'
            }
            size={17}
            color="#FFFFFF"
          />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  content: {
    padding: 16,
    paddingBottom: 110,
  },
  emptyContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  emptyIconCircle: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
    maxWidth: 300,
  },
  browseStoreBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 26,
    paddingVertical: 14,
    borderRadius: 14,
    marginBottom: 30,
  },
  browseStoreBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  quickAddSection: {
    width: '100%',
    marginTop: 10,
  },
  quickAddHeader: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1F2937',
    marginBottom: 12,
  },
  quickAddScroll: {
    gap: 12,
  },
  quickItemCard: {
    width: 130,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 8,
    alignItems: 'center',
  },
  quickItemImg: {
    width: 80,
    height: 80,
    borderRadius: 10,
    marginBottom: 6,
  },
  quickItemName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1F2937',
    textAlign: 'center',
    marginBottom: 4,
  },
  quickItemPrice: {
    fontSize: 12,
    fontWeight: '800',
    color: '#10B981',
    marginBottom: 6,
  },
  quickItemAddBtn: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 6,
  },
  quickItemAddBtnDisabled: {
    backgroundColor: '#F3F4F6',
    borderColor: '#D1D5DB',
  },
  quickItemAddText: {
    color: '#065F46',
    fontSize: 11,
    fontWeight: '700',
  },
  speedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 12,
    borderRadius: 16,
    marginBottom: 14,
    gap: 12,
  },
  speedBannerWarning: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  speedIconBox: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#10B981',
    justifyContent: 'center',
    alignItems: 'center',
  },
  speedIconBoxWarning: {
    backgroundColor: '#EF4444',
  },
  speedTextCol: {
    flex: 1,
  },
  speedTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#065F46',
  },
  speedTitleWarning: {
    color: '#991B1B',
  },
  speedSubtitle: {
    fontSize: 11,
    color: '#047857',
    marginTop: 1,
  },
  speedSubtitleWarning: {
    color: '#B91C1C',
  },
  addressCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 15,
    borderWidth: 1.2,
    borderColor: '#A7F3D0',
    marginBottom: 14,
  },
  addressCardUnserviceable: {
    borderColor: '#FECACA',
    backgroundColor: '#FFFBFB',
  },
  addressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  addressHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 6,
    rowGap: 4,
  },
  addrTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  addrHeading: {
    fontSize: 12,
    fontWeight: '800',
    color: '#111827',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  addrTypePill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  addrTypePillText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#065F46',
  },
  defaultBadge: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  defaultBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#1E40AF',
  },
  changeAddrBtn: {
    flexShrink: 0,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  changeAddrBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  recipientText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 2,
  },
  addrVal: {
    fontSize: 12,
    fontWeight: '500',
    color: '#4B5563',
    lineHeight: 17,
    marginBottom: 8,
  },
  serviceabilityBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  serviceabilityOkBox: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  serviceabilityFailBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  serviceabilityBadgeText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 15,
  },
  noAddressPrompt: {
    fontSize: 12,
    color: '#6B7280',
    lineHeight: 17,
  },
  cardBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  cardHeaderSpread: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  boxTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  clearCartBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  clearCartBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#DC2626',
  },
  cartRow: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  cartRowTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  cartRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 16,
    rowGap: 6,
    marginTop: 8,
    paddingLeft: 66,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  productThumb: {
    width: 54,
    height: 54,
    borderRadius: 10,
    marginRight: 12,
  },
  itemMeta: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  itemName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1F2937',
    lineHeight: 17,
  },
  itemWeight: {
    fontSize: 11,
    color: '#6B7280',
    marginVertical: 2,
  },
  stockLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 3,
  },
  stockPill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    overflow: 'hidden',
  },
  stockPillOk: {
    backgroundColor: '#ECFDF5',
    color: '#065F46',
  },
  stockPillLow: {
    backgroundColor: '#FEF3C7',
    color: '#92400E',
  },
  stockPillOos: {
    backgroundColor: '#FEE2E2',
    color: '#991B1B',
  },
  removeItemLink: {
    fontSize: 11,
    fontWeight: '700',
    color: '#EF4444',
  },
  itemRightCol: {
    alignItems: 'flex-end',
    flexShrink: 0,
    gap: 6,
  },
  itemPrice: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#111827',
  },
  qtyControl: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 6,
  },
  qtyStepBtn: {
    padding: 4,
  },
  qtyVal: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
    minWidth: 16,
    textAlign: 'center',
  },
  continueShoppingInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingTop: 12,
  },
  continueShoppingInlineText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#059669',
  },
  testCouponBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  testCouponBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#92400E',
  },
  appliedCouponRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#ECFDF5',
    padding: 12,
    borderRadius: 12,
  },
  appliedCouponLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  appliedCode: {
    fontSize: 13,
    fontWeight: '800',
    color: '#065F46',
  },
  appliedSaved: {
    fontSize: 11,
    color: '#047857',
    fontWeight: '600',
  },
  removeCouponText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#EF4444',
  },
  couponInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  couponInput: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 13,
    color: '#111827',
  },
  applyBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 16,
    height: 42,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  couponChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  couponChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    gap: 4,
  },
  couponChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#047857',
  },
  billLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  billKey: {
    fontSize: 13,
    color: '#6B7280',
  },
  billVal: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1F2937',
  },
  divider: {
    height: 1,
    backgroundColor: '#E5E7EB',
    marginVertical: 10,
  },
  billLineTotal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalKey: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  totalVal: {
    fontSize: 18,
    fontWeight: '900',
    color: '#10B981',
  },
  savingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginTop: 10,
  },
  savingsText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
  },
  estimateDisclaimer: {
    fontSize: 10.5,
    color: '#6B7280',
    marginTop: 8,
    fontStyle: 'italic',
    lineHeight: 14,
  },
  checkoutBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 30 : 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 8,
  },
  checkoutLeft: {
    flexShrink: 0,
  },
  checkoutTotalLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6B7280',
    letterSpacing: 0.5,
  },
  checkoutTotalVal: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
  },
  placeOrderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    backgroundColor: '#10B981',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 14,
    gap: 8,
  },
  placeOrderBtnBlocked: {
    backgroundColor: '#DC2626',
  },
  placeOrderText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});
