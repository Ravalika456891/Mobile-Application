import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Icon } from './Icon';
import { PaymentResultModal } from './PaymentResultModal';
import { useApp } from '../context/AppContext';
import {
  DeliveryType,
  PackagingPreference,
} from '../types';
import {
  calculateBillBreakdown,
  formatPaise,
  toPaise,
} from '../services/billingService';
import {
  formatFullAddressLine,
  normalizeAddressType,
  toCustomerAddressSnapshot,
} from '../services/addressService';
import {
  getAvailableDeliveryOptions,
  getAvailableTimeSlotsForDate,
  getSelectableScheduledDates,
  GIFT_WRAP_FEE_PAISE,
  PACKAGING_HYGIENE_NOTICE,
  PACKAGING_OPTIONS,
  validateGiftOrderInput,
  validateScheduledSelection,
} from '../services/deliveryOptionsService';
import {
  getDeliveryPreferenceDB,
  getSubstitutionPreferencesDB,
  saveDeliveryPreferenceDB,
  saveSubstitutionPreferencesDB,
} from '../services/database';
import {
  CustomerSubstitutionPreferences,
  LIVE_POST_ORDER_SUBSTITUTION_ACTIVE,
  SUBSTITUTION_POLICY_LABELS,
  SubstitutionPolicy,
  createDefaultSubstitutionPreferences,
  isSubstitutionProhibitedForProduct,
} from '../services/substitutionService';
import { generateIdempotencyKey } from '../services/orderBackendService';
import {
  OnlinePaymentMethodChoice,
  PaymentResultState,
  PHASE7_PAYMENT_METHODS,
  evaluateMobileCodEligibility,
  getSupportedPaymentMethods,
  loadPendingPaymentAttempt,
  reconcilePaymentStatusFromServer,
  startRazorpayStandardCheckoutFlow,
} from '../services/razorpayService';
import { resolveProductImageSource } from '../utils/imageRegistry';

const DELIVERY_INSTRUCTIONS = [
  'Leave at door',
  "Don't ring bell",
  'Call on arrival',
  'Hand to security gate',
];

export const CheckoutModal: React.FC = () => {
  const {
    checkoutModalVisible,
    closeCheckoutModal,
    currentUser,
    cart,
    products,
    selectedDeliveryAddress,
    selectedAddressServiceability,
    openAddressModal,
    availableCoupons,
    appliedCoupon,
    applyCoupon,
    removeCoupon,
    submitCheckoutOrder,
    recordVerifiedOnlineOrder,
    setActiveTab,
    openPolicy,
    setAuthScreen,
    setInitialLoginMode,
    authInitializing,
    pendingCheckoutIdempotencyKey,
    pendingCheckoutDraft,
    clearPendingCheckoutDraft,
    handleSessionExpiredDuringCheckout,
    showToast,
  } = useApp();

  const [selectedInstruction, setSelectedInstruction] = useState<string>('Leave at door');
  const [selectedPayment, setSelectedPayment] = useState<OnlinePaymentMethodChoice>('UPI');
  const [selectedTip, setSelectedTip] = useState<number>(0);
  const [couponInput, setCouponInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [paymentResult, setPaymentResult] = useState<PaymentResultState | null>(null);
  const [resultModalVisible, setResultModalVisible] = useState<boolean>(false);

  // Phase 7 Part B: Flexible Delivery, Packaging & Optional Gift Preferences
  const [deliveryType, setDeliveryType] = useState<DeliveryType>('standard');
  const [scheduledDate, setScheduledDate] = useState<string>('');
  const [scheduledSlotId, setScheduledSlotId] = useState<string>('');
  const [packagingPref, setPackagingPref] = useState<PackagingPreference>('standard');
  const [optionalExpanded, setOptionalExpanded] = useState<boolean>(false);
  const [isGift, setIsGift] = useState<boolean>(false);
  const [giftRecipient, setGiftRecipient] = useState<string>('');
  const [giftMessage, setGiftMessage] = useState<string>('');
  const [giftWrapEnabled, setGiftWrapEnabled] = useState<boolean>(false);
  const [giftHidePrices, setGiftHidePrices] = useState<boolean>(true);
  const [subExpanded, setSubExpanded] = useState<boolean>(false);
  const [subPrefs, setSubPrefs] = useState<CustomerSubstitutionPreferences>(() =>
    createDefaultSubstitutionPreferences('guest')
  );

  const customerKey = String(currentUser?.uid || currentUser?.id || 'guest');

  const buildCheckoutDraft = () => ({
    selectedPayment,
    selectedInstruction,
    selectedTip,
    deliveryType,
    scheduledDate,
    scheduledSlotId,
    packagingPref,
    isGift,
    giftRecipient,
    giftMessage,
    giftWrapEnabled,
    giftHidePrices,
  });

  // Generate or reuse idempotency key & restore saved delivery + substitution + pending draft when Checkout opens
  useEffect(() => {
    if (checkoutModalVisible) {
      if (authInitializing) return;
      if (!currentUser) {
        handleSessionExpiredDuringCheckout(
          idempotencyKey || pendingCheckoutIdempotencyKey || undefined,
          buildCheckoutDraft()
        );
        return;
      }
      setIdempotencyKey(pendingCheckoutIdempotencyKey || generateIdempotencyKey(customerKey));
      setSubmitting(false);

      if (pendingCheckoutDraft) {
        if (pendingCheckoutDraft.selectedPayment && pendingCheckoutDraft.selectedPayment !== 'RAZORPAY') {
          setSelectedPayment(pendingCheckoutDraft.selectedPayment);
        }
        if (pendingCheckoutDraft.selectedInstruction) setSelectedInstruction(pendingCheckoutDraft.selectedInstruction);
        if (typeof pendingCheckoutDraft.selectedTip === 'number') setSelectedTip(pendingCheckoutDraft.selectedTip);
        if (pendingCheckoutDraft.deliveryType) setDeliveryType(pendingCheckoutDraft.deliveryType);
        if (pendingCheckoutDraft.scheduledDate !== undefined) setScheduledDate(pendingCheckoutDraft.scheduledDate);
        if (pendingCheckoutDraft.scheduledSlotId !== undefined) setScheduledSlotId(pendingCheckoutDraft.scheduledSlotId);
        if (pendingCheckoutDraft.packagingPref) setPackagingPref(pendingCheckoutDraft.packagingPref);
        if (typeof pendingCheckoutDraft.isGift === 'boolean') setIsGift(pendingCheckoutDraft.isGift);
        if (pendingCheckoutDraft.giftRecipient !== undefined) setGiftRecipient(pendingCheckoutDraft.giftRecipient);
        if (pendingCheckoutDraft.giftMessage !== undefined) setGiftMessage(pendingCheckoutDraft.giftMessage);
        if (typeof pendingCheckoutDraft.giftWrapEnabled === 'boolean') setGiftWrapEnabled(pendingCheckoutDraft.giftWrapEnabled);
        if (typeof pendingCheckoutDraft.giftHidePrices === 'boolean') setGiftHidePrices(pendingCheckoutDraft.giftHidePrices);
        clearPendingCheckoutDraft();
      } else {
        getDeliveryPreferenceDB(customerKey)
          .then((pref) => {
            setDeliveryType(pref.deliveryType || 'standard');
            setPackagingPref(pref.packagingPreference || 'standard');
          })
          .catch(() => {});
      }
      getSubstitutionPreferencesDB(customerKey)
        .then(setSubPrefs)
        .catch(() => setSubPrefs(createDefaultSubstitutionPreferences(customerKey)));
      loadPendingPaymentAttempt(customerKey)
        .then((pending) => {
          if (!pending) return;
          reconcilePaymentStatusFromServer(pending.orderId, customerKey)
            .then((reconciled) => {
              if (reconciled.verified) {
                showToast(`Recovered verified payment for Order #${pending.orderNumber}`);
              } else if (reconciled.paymentStatus === 'Pending' || reconciled.paymentStatus === 'Authorized') {
                setPaymentResult({
                  screen: 'PAYMENT_PROCESSING',
                  orderId: pending.orderId,
                  paymentId: reconciled.transactionReference || pending.gatewayOrderId,
                  gatewayOrderId: pending.gatewayOrderId,
                  transactionReference: reconciled.transactionReference || pending.gatewayOrderId,
                  amountInPaise: pending.amountPaise,
                  currency: 'INR',
                  paymentStatus: reconciled.paymentStatus,
                  orderStatus: reconciled.orderStatus,
                  title: 'Pending Payment Found',
                  message: `Previous Test Mode payment attempt for Order #${pending.orderNumber} is awaiting confirmation. Check status before paying again.`,
                  canSafeRetry: false,
                  isTestMode: true,
                });
                setResultModalVisible(true);
              }
            })
            .catch(() => {});
        })
        .catch(() => {});
    }
  }, [authInitializing, checkoutModalVisible, currentUser, customerKey, pendingCheckoutIdempotencyKey]);

  // Check live stock & availability across all cart items before checkout
  const stockIssues = useMemo(() => {
    const issues: string[] = [];
    for (const item of cart) {
      const liveProd = products.find((p) => p.id === item.product.id) || item.product;
      if (!liveProd.inStock || liveProd.stockCount <= 0) {
        issues.push(`${liveProd.name} is out of stock`);
      } else if (item.quantity > liveProd.stockCount) {
        issues.push(`${liveProd.name}: only ${liveProd.stockCount} left (in cart: ${item.quantity})`);
      }
    }
    return issues;
  }, [cart, products]);

  const baseStandardBill = useMemo(
    () =>
      calculateBillBreakdown({
        cart,
        coupon: appliedCoupon,
        serviceability: selectedAddressServiceability,
        tipRupees: selectedTip,
      }),
    [cart, appliedCoupon, selectedAddressServiceability, selectedTip]
  );

  const deliveryOptions = useMemo(
    () =>
      getAvailableDeliveryOptions({
        cart,
        serviceability: selectedAddressServiceability,
        baseStandardFeePaise: baseStandardBill.deliveryFeePaise,
        itemSubtotalPaise: baseStandardBill.itemSubtotalPaise,
      }),
    [cart, selectedAddressServiceability, baseStandardBill.deliveryFeePaise, baseStandardBill.itemSubtotalPaise]
  );

  const selectableDates = useMemo(() => getSelectableScheduledDates(), [checkoutModalVisible]);
  const effectiveScheduledDate = scheduledDate || selectableDates[0]?.ymd || '';
  const availableTimeSlots = useMemo(
    () => getAvailableTimeSlotsForDate(effectiveScheduledDate),
    [effectiveScheduledDate]
  );

  const bill = useMemo(
    () =>
      calculateBillBreakdown({
        cart,
        coupon: appliedCoupon,
        serviceability: selectedAddressServiceability,
        tipRupees: selectedTip,
        deliveryType,
        isGift,
        giftWrapEnabled,
      }),
    [cart, appliedCoupon, selectedAddressServiceability, selectedTip, deliveryType, isGift, giftWrapEnabled]
  );

  const hasAddress = Boolean(selectedDeliveryAddress);
  const isServiceable = hasAddress && selectedAddressServiceability.isServiceable;
  const hasStockIssues = stockIssues.length > 0;

  const containsRxItems = useMemo(
    () =>
      cart.some((ci) => {
        const p = ci.product;
        return (
          p.deliveryEligibility === 'pharmacy' ||
          String(p.category || '').toLowerCase() === 'pharmacy' ||
          p.tags?.some((t) => {
            const tag = String(t).toLowerCase();
            return tag === 'rx' || tag === 'rx_required';
          })
        );
      }),
    [cart]
  );

  const codEligibility = useMemo(
    () =>
      evaluateMobileCodEligibility({
        totalPayablePaise: bill.totalPayablePaise,
        isServiceable,
        containsRxItems,
      }),
    [bill.totalPayablePaise, isServiceable, containsRxItems]
  );

  const supportedPaymentMethods = useMemo(
    () =>
      getSupportedPaymentMethods({
        isServiceable,
        totalPayablePaise: bill.totalPayablePaise,
        containsRxItems,
      }),
    [isServiceable, bill.totalPayablePaise, containsRxItems]
  );

  useEffect(() => {
    if (selectedPayment === 'COD' && !codEligibility.eligible) {
      setSelectedPayment('UPI');
    }
  }, [selectedPayment, codEligibility.eligible]);
  const addressLabel = selectedDeliveryAddress
    ? normalizeAddressType(
        selectedDeliveryAddress.addressType ||
          selectedDeliveryAddress.type ||
          selectedDeliveryAddress.title
      )
    : null;

  const canSubmit =
    !submitting &&
    cart.length > 0 &&
    Boolean(currentUser) &&
    hasAddress &&
    isServiceable &&
    !hasStockIssues;

  const handlePlaceOrder = async () => {
    if (submitting || authInitializing) return;
    if (!currentUser) {
      handleSessionExpiredDuringCheckout(idempotencyKey || undefined, buildCheckoutDraft());
      return;
    }
    if (!hasAddress || !isServiceable) {
      openAddressModal('list');
      return;
    }
    if (hasStockIssues) {
      showToast(stockIssues[0]);
      return;
    }

    let finalSlotLabel: string | null = null;
    if (deliveryType === 'scheduled') {
      const schedCheck = validateScheduledSelection(effectiveScheduledDate, scheduledSlotId);
      if (!schedCheck.valid) {
        showToast(schedCheck.error || 'Please pick an available delivery time slot.');
        return;
      }
      finalSlotLabel = schedCheck.slotLabel || scheduledSlotId;
    }

    const giftValidation = validateGiftOrderInput({
      isGift,
      giftRecipient,
      giftMessage,
      giftWrapEnabled,
      giftHidePrices,
    });
    if (!giftValidation.valid) {
      setOptionalExpanded(true);
      showToast(giftValidation.error || 'Check gift recipient details');
      return;
    }

    saveDeliveryPreferenceDB(customerKey, {
      deliveryType,
      scheduledDate: deliveryType === 'scheduled' ? effectiveScheduledDate : null,
      scheduledTimeSlot: deliveryType === 'scheduled' ? finalSlotLabel : null,
      packagingPreference: packagingPref,
    }).catch(() => {});
    saveSubstitutionPreferencesDB(customerKey, subPrefs).catch(() => {});

    setSubmitting(true);
    try {
      if (selectedPayment === 'COD') {
        if (!codEligibility.eligible) {
          showToast(codEligibility.reason || 'Cash on Delivery is unavailable for this order.');
          return;
        }
        const res = await submitCheckoutOrder({
          paymentMethod: 'COD',
          deliveryInstructions: selectedInstruction,
          tipRupees: selectedTip,
          idempotencyKey,
          deliveryType,
          scheduledDate: deliveryType === 'scheduled' ? effectiveScheduledDate : null,
          scheduledTimeSlot: deliveryType === 'scheduled' ? finalSlotLabel : null,
          packagingPreference: packagingPref,
          isGift: giftValidation.value.isGift,
          giftRecipient: giftValidation.value.giftRecipient,
          giftMessage: giftValidation.value.giftMessage,
          giftHidePrices: giftValidation.value.giftHidePrices,
          giftWrapEnabled: giftValidation.value.giftWrapEnabled,
          draft: buildCheckoutDraft(),
        });
        if (res.success && res.order) {
          const isSim = Boolean((res.order as any)?.isSimulatedDevOrder);
          clearPendingCheckoutDraft();
          setPaymentResult({
            screen: 'ORDER_CONFIRMATION',
            orderId: res.order.id,
            paymentId: res.order.id,
            transactionReference: isSim ? 'COD (Dev Simulation)' : 'Cash on Delivery',
            amountInPaise: toPaise(res.order.totalAmount ?? res.order.total),
            currency: 'INR',
            paymentStatus: 'Pending (COD)',
            orderStatus: String(res.order.orderStatus || res.order.status),
            title: 'Order Confirmation',
            message: isSim
              ? 'Your Cash on Delivery (Dev Simulation) order has been placed.'
              : 'Your Cash on Delivery order has been placed successfully.',
            canSafeRetry: false,
            isTestMode: isSim,
          });
          setResultModalVisible(true);
        } else if (res.error) {
          showToast(res.error);
        }
        return;
      }

      // Online payments -> Razorpay Standard Checkout (Test Mode + Server Verification)
      const addressSnapshot = toCustomerAddressSnapshot(
        selectedDeliveryAddress!,
        String(currentUser.uid || currentUser.id)
      );

      setResultModalVisible(false);
      await startRazorpayStandardCheckoutFlow({
        customerKey,
        addressSnapshot,
        couponCode: appliedCoupon?.code || null,
        deliveryInstructions: selectedInstruction,
        deliveryType,
        packagingPref: packagingPref === 'standard' ? 'standard' : 'minimal',
        deliverySlot: deliveryType === 'scheduled' ? finalSlotLabel : null,
        isGift: giftValidation.value.isGift,
        giftRecipientName: giftValidation.value.giftRecipient || undefined,
        giftMessage: giftValidation.value.giftMessage || undefined,
        giftWrapEnabled: giftValidation.value.giftWrapEnabled,
        paymentMethod: selectedPayment,
        idempotencyKey,
        cartItems: cart.map((c) => ({
          productId: c.product.id,
          variantId: c.selectedVariant?.id || c.product.variants?.[0]?.id || c.product.id,
          quantity: c.quantity,
        })),
        customerName: currentUser.name || 'QuickMart Customer',
        customerEmail: currentUser.email || '',
        customerPhone: currentUser.mobile ? `+91${currentUser.mobile.slice(-10)}` : '',
        onSessionExpired: () => {
          handleSessionExpiredDuringCheckout(idempotencyKey, buildCheckoutDraft());
        },
        onPaymentVerified: (verified) => {
          recordVerifiedOnlineOrder({
            id: verified.orderId,
            orderId: verified.orderNumber || verified.orderId,
            userId: String(currentUser.uid || currentUser.id),
            createdAt: verified.completedAt,
            updatedAt: verified.completedAt,
            items: cart,
            subtotal: bill.itemSubtotal,
            deliveryFee: bill.deliveryFee,
            handlingFee: bill.handlingFee,
            tax: bill.tax,
            discount: bill.couponDiscount,
            tip: bill.tip,
            total: verified.amountPaise / 100,
            totalAmount: verified.amountPaise / 100,
            currency: 'INR',
            status: 'Confirmed',
            orderStatus: 'Confirmed',
            stage: 'CONFIRMED',
            estimatedDeliveryMins: 14,
            remainingSeconds: 840,
            rider: {
              name: 'Assigned Partner',
              phone: '+91 98765 00000',
              rating: 4.9,
              vehicle: 'Electric Delivery Bike',
              vehicleNumber: 'KA 01 QM 1024',
              avatar: '',
              currentLatProgress: 0.1,
            },
            deliveryAddress: formatFullAddressLine(addressSnapshot),
            deliveryAddressSnapshot: addressSnapshot,
            deliveryInstructions: selectedInstruction,
            paymentMethod: selectedPayment,
            paymentStatus: 'Captured',
            gatewayOrderId: verified.gatewayOrderId,
            transactionReference: verified.razorpayPaymentId,
            paymentCompletedAt: verified.completedAt,
            couponCode: appliedCoupon?.code || null,
            idempotencyKey,
            isSimulatedDevOrder: false,
          }).catch(() => {});
        },
        onStateTransition: (nextState) => {
          setPaymentResult(nextState);
          setResultModalVisible(true);
        },
      });
    } finally {
      setSubmitting(false);
    }
  };

  const activeTestCoupons = availableCoupons.filter((c) => {
    if (!c.isActive) return false;
    const expiryMs = Date.parse(c.expiryDate);
    return !Number.isFinite(expiryMs) || Date.now() <= expiryMs;
  });

  if (checkoutModalVisible && authInitializing) {
    return (
      <Modal
        visible={checkoutModalVisible}
        animationType="slide"
        transparent={false}
        onRequestClose={closeCheckoutModal}
      >
        <View style={[styles.root, { justifyContent: 'center', alignItems: 'center', padding: 24 }]}>
          <ActivityIndicator size="large" color="#059669" />
          <Text style={{ fontSize: 15, fontWeight: '700', color: '#0F172A', marginTop: 14 }}>
            Verifying your customer session...
          </Text>
        </View>
      </Modal>
    );
  }

  if (checkoutModalVisible && !currentUser) {
    return (
      <Modal
        visible={checkoutModalVisible}
        animationType="slide"
        transparent={false}
        onRequestClose={closeCheckoutModal}
      >
        <View style={[styles.root, { justifyContent: 'center', alignItems: 'center', padding: 24 }]}>
          <Icon name="lock-closed-outline" size={44} color="#059669" />
          <Text style={{ fontSize: 19, fontWeight: '800', color: '#0F172A', marginTop: 12 }}>
            Login to Continue
          </Text>
          <Text style={{ fontSize: 13.5, color: '#475569', textAlign: 'center', marginTop: 8, marginBottom: 18 }}>
            Your session has expired. Please log in or create an account to complete your purchase. Your cart items will be saved.
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#059669', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24 }}
            onPress={() => handleSessionExpiredDuringCheckout(idempotencyKey || undefined, buildCheckoutDraft())}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>Login to Continue</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    );
  }

  return (
    <>
    <Modal
      visible={checkoutModalVisible}
      animationType="slide"
      transparent={false}
      onRequestClose={closeCheckoutModal}
    >
      <View style={styles.root}>
        {/* Top Bar */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={closeCheckoutModal}
            style={styles.closeBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Icon name="close" size={22} color="#111827" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Checkout</Text>
            <Text style={styles.headerSub}>Review address, items, bill & payment</Text>
          </View>
          <View style={styles.secureBadge}>
            <Icon name="shield-checkmark" size={13} color="#059669" />
            <Text style={styles.secureBadgeText}>Verified Flow</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Authentication Notice for Guests */}
          {!currentUser && (
            <View style={styles.warningCard}>
              <Icon name="lock-closed-outline" size={18} color="#B45309" />
              <View style={{ flex: 1 }}>
                <Text style={styles.warningTitle}>Sign in required to place order</Text>
                <Text style={styles.warningBody}>
                  Your cart items will be automatically merged when you log in.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.warningBtn}
                onPress={() => {
                  closeCheckoutModal();
                  setInitialLoginMode('customer');
                  setAuthScreen('login');
                }}
              >
                <Text style={styles.warningBtnText}>Log In</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Stock Validation Alert */}
          {hasStockIssues && (
            <View style={styles.errorCard}>
              <Icon name="alert-circle" size={18} color="#DC2626" />
              <View style={{ flex: 1 }}>
                <Text style={styles.errorTitle}>Stock Availability Issue</Text>
                {stockIssues.map((msg, idx) => (
                  <Text key={idx} style={styles.errorLine}>
                    • {msg}
                  </Text>
                ))}
              </View>
            </View>
          )}

          {/* 1. Delivery Address Section */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <View style={[styles.rowGap, { flex: 1, minWidth: 0 }]}>
                <Icon name="location" size={17} color={isServiceable ? '#059669' : '#DC2626'} />
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>Delivery Address</Text>
                {addressLabel && (
                  <View style={styles.typePill}>
                    <Text style={styles.typePillText}>{addressLabel.toUpperCase()}</Text>
                  </View>
                )}
              </View>
              <TouchableOpacity
                style={styles.changeBtn}
                onPress={() => openAddressModal('list')}
              >
                <Text style={styles.changeBtnText}>{hasAddress ? 'Change' : '+ Select'}</Text>
              </TouchableOpacity>
            </View>

            {selectedDeliveryAddress ? (
              <>
                <Text style={styles.addrRecipient}>
                  {selectedDeliveryAddress.customerName || selectedDeliveryAddress.name} •{' '}
                  {selectedDeliveryAddress.phoneNumber || selectedDeliveryAddress.phone}
                </Text>
                <Text style={styles.addrLine}>
                  {formatFullAddressLine(selectedDeliveryAddress) || selectedDeliveryAddress.address}
                </Text>
                <View
                  style={[
                    styles.serviceStrip,
                    isServiceable ? styles.serviceStripOk : styles.serviceStripFail,
                  ]}
                >
                  <Icon
                    name={isServiceable ? 'checkmark-circle' : 'alert-circle'}
                    size={13}
                    color={isServiceable ? '#059669' : '#DC2626'}
                  />
                  <Text
                    style={[
                      styles.serviceStripText,
                      { color: isServiceable ? '#065F46' : '#991B1B' },
                    ]}
                  >
                    {selectedAddressServiceability.statusMessage}
                  </Text>
                </View>
              </>
            ) : (
              <Text style={styles.emptySubText}>
                No delivery address selected. Tap "+ Select" to choose a serviceable address.
              </Text>
            )}
          </View>

          {/* 2. Ordered Products Summary */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Order Summary ({cart.length} item{cart.length === 1 ? '' : 's'})</Text>
            {cart.map((item, idx) => {
              const liveProd = products.find((p) => p.id === item.product.id) || item.product;
              const unitPaise = toPaise(item.selectedVariant ? item.selectedVariant.price : liveProd.price);
              const linePaise = unitPaise * item.quantity;
              const isOos = !liveProd.inStock || liveProd.stockCount < item.quantity;
              return (
                <View key={`${liveProd.id}-${idx}`} style={styles.itemRow}>
                  <Image source={resolveProductImageSource(liveProd.image)} style={styles.itemImg} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>
                      {liveProd.name}
                    </Text>
                    <Text style={styles.itemSub}>
                      {liveProd.weightOrSize || liveProd.unit || '1 unit'} × {item.quantity} ({formatPaise(unitPaise)} each)
                    </Text>
                    {isOos && (
                      <Text style={styles.oosTag}>
                        {liveProd.stockCount <= 0 ? 'Out of stock' : `Only ${liveProd.stockCount} available`}
                      </Text>
                    )}
                  </View>
                  <Text style={styles.itemTotal}>{formatPaise(linePaise)}</Text>
                </View>
              );
            })}
          </View>

          {/* 3. Flexible Delivery Option (Phase 7 Part B — Local Prototype) */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>Delivery Option</Text>
              <View style={styles.testTag}>
                <Text style={styles.testTagText}>LOCAL PROTOTYPE</Text>
              </View>
            </View>
            {deliveryOptions.map((opt) => {
              const selected = deliveryType === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[
                    styles.payOption,
                    selected && styles.payOptionSelected,
                    !opt.available && { opacity: 0.55 },
                  ]}
                  disabled={!opt.available}
                  onPress={() => setDeliveryType(opt.id)}
                  activeOpacity={0.8}
                >
                  <View style={{ flex: 1 }}>
                    <View style={styles.rowGap}>
                      <Text style={styles.payLabel}>{opt.label}</Text>
                      {opt.isDefaultRecommended && (
                        <View style={styles.typePill}>
                          <Text style={styles.typePillText}>DEFAULT</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.paySub}>
                      {opt.available
                        ? `${opt.subtitle}${opt.etaDisplay ? ` • ${opt.etaDisplay}` : ''}`
                        : opt.unavailableReason}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>
                    {opt.feePaise === 0 ? 'FREE' : formatPaise(opt.feePaise)}
                  </Text>
                </TouchableOpacity>
              );
            })}

            {deliveryType === 'scheduled' && (
              <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F3F4F6', gap: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#374151' }}>
                  Select Delivery Date
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {selectableDates.map((d) => {
                    const active = effectiveScheduledDate === d.ymd;
                    return (
                      <TouchableOpacity
                        key={d.ymd}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => {
                          setScheduledDate(d.ymd);
                          setScheduledSlotId('');
                        }}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>{d.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <Text style={{ fontSize: 12, fontWeight: '700', color: '#374151' }}>
                  Select Time Slot (past slots disabled)
                </Text>
                <View style={styles.chipsWrap}>
                  {availableTimeSlots.map((slot) => {
                    const active = scheduledSlotId === slot.id;
                    return (
                      <TouchableOpacity
                        key={slot.id}
                        disabled={!slot.available}
                        style={[
                          styles.chip,
                          active && styles.chipActive,
                          !slot.available && { opacity: 0.45 },
                        ]}
                        onPress={() => setScheduledSlotId(slot.id)}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {slot.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}
          </View>

          {/* 4. Optional Delivery, Eco-Packaging & Gift Preferences (Collapsed by Default) */}
          <View style={styles.sectionCard}>
            <TouchableOpacity
              style={styles.sectionHeaderRow}
              onPress={() => setOptionalExpanded((v) => !v)}
              activeOpacity={0.8}
            >
              <View>
                <Text style={styles.sectionTitle}>Optional Preferences (Packaging &amp; Gift)</Text>
                <Text style={{ fontSize: 11, color: '#6B7280' }}>
                  {selectedInstruction} • {packagingPref === 'standard' ? 'Standard pack' : 'Minimal/Eco'}
                  {isGift ? ' • Gift order' : ''}
                </Text>
              </View>
              <Icon name={optionalExpanded ? 'chevron-down' : 'chevron-forward'} size={17} color="#059669" />
            </TouchableOpacity>

            {optionalExpanded && (
              <View style={{ marginTop: 10, gap: 10 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#374151' }}>
                  Delivery Instructions
                </Text>
                <View style={styles.chipsWrap}>
                  {DELIVERY_INSTRUCTIONS.map((inst) => {
                    const active = selectedInstruction === inst;
                    return (
                      <TouchableOpacity
                        key={inst}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => setSelectedInstruction(inst)}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>{inst}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={{ fontSize: 12, fontWeight: '700', color: '#374151', marginTop: 4 }}>
                  Packaging Preference (₹0 • Hygiene Preserved)
                </Text>
                {PACKAGING_OPTIONS.map((pk) => {
                  const active = packagingPref === pk.id;
                  return (
                    <TouchableOpacity
                      key={pk.id}
                      style={[styles.payOption, active && styles.payOptionSelected]}
                      onPress={() => setPackagingPref(pk.id)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.payLabel}>{pk.label}</Text>
                        <Text style={styles.paySub}>{pk.description}</Text>
                      </View>
                      <Icon
                        name={active ? 'checkmark-circle' : 'ellipse-outline'}
                        size={18}
                        color={active ? '#059669' : '#9CA3AF'}
                      />
                    </TouchableOpacity>
                  );
                })}
                <Text style={{ fontSize: 10.5, color: '#065F46', fontStyle: 'italic' }}>
                  {PACKAGING_HYGIENE_NOTICE}
                </Text>

                {/* Optional Gift Shopping */}
                <TouchableOpacity
                  style={[styles.payOption, isGift && styles.payOptionSelected, { marginTop: 4 }]}
                  onPress={() => setIsGift((v) => !v)}
                >
                  <Icon name="gift" size={16} color={isGift ? '#059669' : '#4B5563'} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.payLabel}>This order is a gift (Optional Prototype)</Text>
                    <Text style={styles.paySub}>Add recipient name, message, gift wrap or price-hidden slip</Text>
                  </View>
                  <Icon
                    name={isGift ? 'checkmark-circle' : 'ellipse-outline'}
                    size={18}
                    color={isGift ? '#059669' : '#9CA3AF'}
                  />
                </TouchableOpacity>

                {isGift && (
                  <View style={{ backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, gap: 8, borderWidth: 1, borderColor: '#E2E8F0' }}>
                    <TextInput
                      style={styles.couponInput}
                      placeholder="Recipient Name *"
                      placeholderTextColor="#9CA3AF"
                      value={giftRecipient}
                      onChangeText={setGiftRecipient}
                    />
                    <TextInput
                      style={[styles.couponInput, { height: 64, textAlignVertical: 'top', paddingTop: 8 }]}
                      multiline
                      maxLength={160}
                      placeholder="Personalized Gift Message (optional, max 160 chars)"
                      placeholderTextColor="#9CA3AF"
                      value={giftMessage}
                      onChangeText={setGiftMessage}
                    />
                    <TouchableOpacity
                      style={[styles.payOption, giftWrapEnabled && styles.payOptionSelected]}
                      onPress={() => setGiftWrapEnabled((v) => !v)}
                    >
                      <Text style={[styles.payLabel, { flex: 1 }]}>
                        Add Gift Wrapping (+{formatPaise(GIFT_WRAP_FEE_PAISE)})
                      </Text>
                      <Icon
                        name={giftWrapEnabled ? 'checkmark-circle' : 'ellipse-outline'}
                        size={18}
                        color={giftWrapEnabled ? '#059669' : '#9CA3AF'}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.payOption, giftHidePrices && styles.payOptionSelected]}
                      onPress={() => setGiftHidePrices((v) => !v)}
                    >
                      <Text style={[styles.payLabel, { flex: 1 }]}>
                        Hide prices on recipient slip (Account invoice retained)
                      </Text>
                      <Icon
                        name={giftHidePrices ? 'checkmark-circle' : 'ellipse-outline'}
                        size={18}
                        color={giftHidePrices ? '#059669' : '#9CA3AF'}
                      />
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}
          </View>

          {/* 4B. Phase 11A: Product Substitution Preferences (Collapsed by Default) */}
          <View style={styles.sectionCard}>
            <TouchableOpacity
              style={styles.sectionHeaderRow}
              onPress={() => setSubExpanded((v) => !v)}
              activeOpacity={0.8}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>Substitution Preferences</Text>
                <Text style={{ fontSize: 11, color: '#6B7280' }}>
                  {SUBSTITUTION_POLICY_LABELS[subPrefs.defaultPolicy]}
                </Text>
              </View>
              <Icon name={subExpanded ? 'chevron-down' : 'chevron-forward'} size={17} color="#059669" />
            </TouchableOpacity>

            {subExpanded && (
              <View style={{ marginTop: 10, gap: 8 }}>
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#374151' }}>
                  Order-Level Unavailable Item Rule
                </Text>
                {(['ask_before_replacing', 'allow_within_limit', 'remove_unavailable', 'do_not_replace'] as SubstitutionPolicy[]).map((pol) => {
                  const active = subPrefs.defaultPolicy === pol;
                  return (
                    <TouchableOpacity
                      key={pol}
                      style={[styles.payOption, active && styles.payOptionSelected]}
                      onPress={() => {
                        const updated = { ...subPrefs, defaultPolicy: pol };
                        setSubPrefs(updated);
                        saveSubstitutionPreferencesDB(customerKey, updated).catch(() => {});
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A', flex: 1 }}>
                        {SUBSTITUTION_POLICY_LABELS[pol]}
                      </Text>
                      <Icon
                        name={active ? 'radio-button-on' : 'radio-button-off'}
                        size={16}
                        color={active ? '#059669' : '#94A3B8'}
                      />
                    </TouchableOpacity>
                  );
                })}

                {subPrefs.defaultPolicy === 'allow_within_limit' && (
                  <View style={{ gap: 6, backgroundColor: '#F8FAFC', padding: 10, borderRadius: 10 }}>
                    <TextInput
                      style={styles.couponInput}
                      value={subPrefs.preferredBrand}
                      onChangeText={(txt) => setSubPrefs({ ...subPrefs, preferredBrand: txt })}
                      placeholder="Preferred brand (optional)"
                      placeholderTextColor="#94A3B8"
                    />
                    <TextInput
                      style={styles.couponInput}
                      value={subPrefs.maxReplacementPriceRupees ? String(subPrefs.maxReplacementPriceRupees) : ''}
                      onChangeText={(txt) => {
                        const num = parseInt(txt.replace(/[^0-9]/g, ''), 10);
                        setSubPrefs({ ...subPrefs, maxReplacementPriceRupees: Number.isFinite(num) ? num : null });
                      }}
                      keyboardType="numeric"
                      placeholder="Max replacement price ₹ (optional)"
                      placeholderTextColor="#94A3B8"
                    />
                    <TextInput
                      style={styles.couponInput}
                      value={subPrefs.acceptablePackageSize}
                      onChangeText={(txt) => setSubPrefs({ ...subPrefs, acceptablePackageSize: txt })}
                      placeholder="Acceptable size (e.g. 500 g or 1 kg)"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                )}

                {cart.map((ci) => {
                  const rxLocked = isSubstitutionProhibitedForProduct(ci.product);
                  const ov = subPrefs.itemOverrides[ci.product.id];
                  const effective = rxLocked ? 'do_not_replace' : ov?.policy || subPrefs.defaultPolicy;
                  return (
                    <View
                      key={`sub_${ci.product.id}`}
                      style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4, borderTopWidth: 1, borderTopColor: '#F1F5F9' }}
                    >
                      <Text style={{ fontSize: 11.5, color: '#0F172A', flex: 1 }} numberOfLines={1}>
                        {ci.product.name}
                      </Text>
                      {rxLocked ? (
                        <Text style={{ fontSize: 10, fontWeight: '800', color: '#B45309' }}>
                          No Substitute (Rx)
                        </Text>
                      ) : (
                        <TouchableOpacity
                          onPress={() => {
                            const nextPol: SubstitutionPolicy =
                              effective === 'do_not_replace' ? 'ask_before_replacing' : 'do_not_replace';
                            const updated = {
                              ...subPrefs,
                              itemOverrides: {
                                ...subPrefs.itemOverrides,
                                [ci.product.id]: { productId: ci.product.id, policy: nextPol },
                              },
                            };
                            setSubPrefs(updated);
                            saveSubstitutionPreferencesDB(customerKey, updated).catch(() => {});
                          }}
                        >
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#059669' }}>
                            {effective === 'do_not_replace' ? 'Locked: No swap' : 'Follow order rule (tap to lock)'}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}

                <Text style={{ fontSize: 10.5, color: '#64748B', lineHeight: 15 }}>
                  {LIVE_POST_ORDER_SUBSTITUTION_ACTIVE
                    ? 'Customer-confirmed preferences are synced.'
                    : 'Confirmed preferences are saved locally to your profile. Post-order automatic substitutions and payment adjustments remain inactive until centralized warehouse & refund workflows are enabled.'}
                </Text>
              </View>
            )}
          </View>

          {/* 4. Coupons (Firestore Test Coupons) */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>Apply Coupon</Text>
              <View style={styles.testTag}>
                <Text style={styles.testTagText}>TEST COUPONS</Text>
              </View>
            </View>

            {appliedCoupon && bill.couponDiscountPaise > 0 ? (
              <View style={styles.appliedCouponBox}>
                <View style={styles.rowGap}>
                  <Icon name="ticket" size={16} color="#059669" />
                  <View>
                    <Text style={styles.appliedCode}>{appliedCoupon.code}</Text>
                    <Text style={styles.appliedSavings}>
                      Preview savings: {formatPaise(bill.couponDiscountPaise)}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity onPress={removeCoupon}>
                  <Text style={styles.removeCoupon}>Remove</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={styles.couponRow}>
                  <TextInput
                    style={styles.couponInput}
                    placeholder="Enter code (e.g. TESTFLAT50)"
                    placeholderTextColor="#9CA3AF"
                    autoCapitalize="characters"
                    value={couponInput}
                    onChangeText={setCouponInput}
                  />
                  <TouchableOpacity
                    style={styles.applyCouponBtn}
                    onPress={() => {
                      if (couponInput.trim()) {
                        applyCoupon(couponInput.trim());
                        setCouponInput('');
                      }
                    }}
                  >
                    <Text style={styles.applyCouponBtnText}>Apply</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.chipsWrap}>
                  {activeTestCoupons.map((c) => (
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
              </>
            )}
          </View>

          {/* 5. Rider Tip */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Optional Rider Tip</Text>
            <View style={styles.tipRow}>
              {[0, 10, 20, 30, 50].map((val) => {
                const active = selectedTip === val;
                return (
                  <TouchableOpacity
                    key={val}
                    style={[styles.tipPill, active && styles.tipPillActive]}
                    onPress={() => setSelectedTip(val)}
                  >
                    <Text style={[styles.tipText, active && styles.tipTextActive]}>
                      {val === 0 ? 'None' : `₹${val}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* 6. Complete Integer-Paise Bill Details */}
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Bill Details</Text>
            <View style={styles.billRow}>
              <Text style={styles.billKey}>Item Subtotal</Text>
              <Text style={styles.billVal}>{formatPaise(bill.itemSubtotalPaise)}</Text>
            </View>
            {bill.productDiscountPaise > 0 && (
              <View style={styles.billRow}>
                <Text style={styles.billKeyGreen}>Product Discounts (MRP Savings)</Text>
                <Text style={styles.billValGreen}>-{formatPaise(bill.productDiscountPaise)}</Text>
              </View>
            )}
            {bill.couponDiscountPaise > 0 && (
              <View style={styles.billRow}>
                <Text style={styles.billKeyGreen}>Coupon Discount ({appliedCoupon?.code})</Text>
                <Text style={styles.billValGreen}>-{formatPaise(bill.couponDiscountPaise)}</Text>
              </View>
            )}
            <View style={styles.billRow}>
              <Text style={styles.billKey}>Delivery Charges ({deliveryType})</Text>
              <Text style={styles.billVal}>
                {bill.deliveryFeePaise === 0 ? 'FREE' : formatPaise(bill.deliveryFeePaise)}
              </Text>
            </View>
            {(bill.giftPackagingFeePaise || 0) > 0 && (
              <View style={styles.billRow}>
                <Text style={styles.billKey}>Gift Wrapping</Text>
                <Text style={styles.billVal}>{formatPaise(bill.giftPackagingFeePaise || 0)}</Text>
              </View>
            )}
            <View style={styles.billRow}>
              <Text style={styles.billKey}>Handling Charges</Text>
              <Text style={styles.billVal}>
                {bill.handlingFeePaise === 0 ? 'FREE' : formatPaise(bill.handlingFeePaise)}
              </Text>
            </View>
            <View style={styles.billRow}>
              <Text style={styles.billKey}>{bill.taxLabel}</Text>
              <Text style={styles.billVal}>{formatPaise(bill.taxPaise)}</Text>
            </View>
            {bill.tipPaise > 0 && (
              <View style={styles.billRow}>
                <Text style={styles.billKey}>Rider Tip</Text>
                <Text style={styles.billVal}>{formatPaise(bill.tipPaise)}</Text>
              </View>
            )}

            <View style={styles.billDivider} />
            <View style={styles.billRow}>
              <Text style={styles.totalLabel}>Total Payable</Text>
              <Text style={styles.totalVal}>{formatPaise(bill.totalPayablePaise)}</Text>
            </View>

            {bill.totalSavingsPaise > 0 && (
              <View style={styles.savingsBanner}>
                <Icon name="sparkles" size={14} color="#047857" />
                <Text style={styles.savingsText}>
                  Total Savings: {formatPaise(bill.totalSavingsPaise)}
                </Text>
              </View>
            )}

            <Text style={styles.billDisclaimer}>{bill.disclaimer}</Text>
          </View>

          {/* 7. Payment Selection Screen (Razorpay Standard Checkout Test Mode + COD) */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>Payment Method</Text>
              <View style={styles.testTag}>
                <Text style={styles.testTagText}>TEST MODE ONLY</Text>
              </View>
            </View>

            <View style={styles.serviceStripOk}>
              <Text style={[styles.serviceStripText, { color: '#065F46', padding: 8 }]}>
                🔒 Powered by Razorpay Standard Checkout (Test Mode). QuickMart never collects or stores your card number, CVV, or UPI PIN.
              </Text>
            </View>

            <View style={{ height: 10 }} />

            {supportedPaymentMethods.map((pm) => {
              const isSelected = selectedPayment === pm.id;
              const isBlocked = !pm.available;
              return (
                <TouchableOpacity
                  key={pm.id}
                  style={[
                    styles.payOption,
                    isSelected && styles.payOptionSelected,
                    isBlocked && { opacity: 0.55 },
                  ]}
                  activeOpacity={0.8}
                  disabled={isBlocked}
                  onPress={() => setSelectedPayment(pm.id)}
                >
                  <View style={{ flex: 1 }}>
                    <View style={styles.rowGap}>
                      <Icon name={pm.icon} size={15} color={isSelected ? '#059669' : '#4B5563'} />
                      <Text style={styles.payLabel}>{pm.label}</Text>
                      <View
                        style={
                          pm.usesRazorpayStandardCheckout ? styles.devSimBadge : styles.disabledBadge
                        }
                      >
                        <Text
                          style={
                            pm.usesRazorpayStandardCheckout
                              ? styles.devSimBadgeText
                              : styles.disabledBadgeText
                          }
                        >
                          {pm.badge}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.paySub}>
                      {isBlocked && pm.unavailableReason ? pm.unavailableReason : pm.subtitle}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.radioOuter,
                      isSelected && styles.radioOuterActive,
                    ]}
                  >
                    {isSelected && <View style={styles.radioInner} />}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>

        {/* Checkout Policy Links */}
        <View style={{ paddingHorizontal: 16, paddingVertical: 6, backgroundColor: '#F9FAFB', borderTopWidth: 1, borderTopColor: '#E5E7EB', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 4 }}>
          <Text style={{ fontSize: 10.5, color: '#6B7280' }}>By placing an order, you agree to our</Text>
          <TouchableOpacity onPress={() => { closeCheckoutModal(); openPolicy('terms-and-conditions'); }}>
            <Text style={{ fontSize: 10.5, color: '#059669', fontWeight: '700', textDecorationLine: 'underline' }}>Terms</Text>
          </TouchableOpacity>
          <Text style={{ fontSize: 10.5, color: '#6B7280' }}>,</Text>
          <TouchableOpacity onPress={() => { closeCheckoutModal(); openPolicy('privacy-policy'); }}>
            <Text style={{ fontSize: 10.5, color: '#059669', fontWeight: '700', textDecorationLine: 'underline' }}>Privacy</Text>
          </TouchableOpacity>
          <Text style={{ fontSize: 10.5, color: '#6B7280' }}>,</Text>
          <TouchableOpacity onPress={() => { closeCheckoutModal(); openPolicy('order-cancellation-policy'); }}>
            <Text style={{ fontSize: 10.5, color: '#059669', fontWeight: '700', textDecorationLine: 'underline' }}>Cancellation</Text>
          </TouchableOpacity>
          <Text style={{ fontSize: 10.5, color: '#6B7280' }}>&amp;</Text>
          <TouchableOpacity onPress={() => { closeCheckoutModal(); openPolicy('refund-and-return-policy'); }}>
            <Text style={{ fontSize: 10.5, color: '#059669', fontWeight: '700', textDecorationLine: 'underline' }}>Refund Policy</Text>
          </TouchableOpacity>
        </View>

        {/* Bottom Pay Now / Place Order Bar */}
        <View style={styles.footerBar}>
          <View>
            <Text style={styles.footerLabel}>TOTAL PAYABLE</Text>
            <Text style={styles.footerTotal}>{formatPaise(bill.totalPayablePaise)}</Text>
          </View>
          <TouchableOpacity
            style={[
              styles.placeBtn,
              !canSubmit && styles.placeBtnBlocked,
            ]}
            onPress={handlePlaceOrder}
            disabled={submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.placeBtnText}>
                  {!currentUser
                    ? 'Log In to Pay'
                    : !hasAddress
                    ? 'Select Address'
                    : !isServiceable
                    ? 'Unsupported PIN'
                    : hasStockIssues
                    ? 'Fix Stock Issues'
                    : selectedPayment === 'COD'
                    ? `Place Order • ${formatPaise(bill.totalPayablePaise)}`
                    : `Pay Now • ${formatPaise(bill.totalPayablePaise)}`}
                </Text>
                <Icon
                  name={canSubmit ? 'arrow-forward' : 'alert-circle'}
                  size={16}
                  color="#FFFFFF"
                />
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>

    <PaymentResultModal
      visible={resultModalVisible}
      result={paymentResult}
      onUpdateResult={setPaymentResult}
      onViewOrder={() => {
        setResultModalVisible(false);
        closeCheckoutModal();
        setActiveTab('profile');
      }}
      onContinueShopping={() => {
        setResultModalVisible(false);
        closeCheckoutModal();
        setActiveTab('home');
      }}
      onSafeRetry={() => {
        const uid = String(currentUser?.uid || currentUser?.id || 'guest');
        setIdempotencyKey(generateIdempotencyKey(uid));
        setResultModalVisible(false);
      }}
      onClose={() => setResultModalVisible(false)}
    />
    </>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    paddingTop: Platform.OS === 'ios' ? 44 : 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    gap: 12,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  headerSub: {
    fontSize: 11,
    color: '#6B7280',
  },
  secureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  secureBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 110,
  },
  warningCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  warningTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  warningBody: {
    fontSize: 11.5,
    color: '#B45309',
  },
  warningBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  warningBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#991B1B',
    marginBottom: 3,
  },
  errorLine: {
    fontSize: 11.5,
    color: '#B91C1C',
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 8,
  },
  typePill: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  typePillText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#065F46',
  },
  changeBtn: {
    flexShrink: 0,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  changeBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  addrRecipient: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1F2937',
  },
  addrLine: {
    fontSize: 12,
    color: '#4B5563',
    marginTop: 2,
    marginBottom: 8,
    lineHeight: 17,
  },
  serviceStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  serviceStripOk: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  serviceStripFail: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  serviceStripText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '700',
  },
  emptySubText: {
    fontSize: 12,
    color: '#6B7280',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    gap: 10,
  },
  itemImg: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  itemName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1F2937',
  },
  itemSub: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 1,
  },
  oosTag: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#DC2626',
    marginTop: 2,
  },
  itemTotal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#111827',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
  },
  chipActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#4B5563',
  },
  chipTextActive: {
    color: '#065F46',
    fontWeight: '800',
  },
  testTag: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  testTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#92400E',
  },
  couponRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  couponInput: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 13,
    color: '#111827',
  },
  applyCouponBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyCouponBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  couponChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  couponChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#065F46',
  },
  appliedCouponBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ECFDF5',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  appliedCode: {
    fontSize: 13,
    fontWeight: '800',
    color: '#065F46',
  },
  appliedSavings: {
    fontSize: 11,
    color: '#047857',
    fontWeight: '600',
  },
  removeCoupon: {
    fontSize: 12,
    fontWeight: '800',
    color: '#DC2626',
  },
  tipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  tipPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
  },
  tipPillActive: {
    backgroundColor: '#059669',
  },
  tipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  tipTextActive: {
    color: '#FFFFFF',
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  billKey: {
    fontSize: 12.5,
    color: '#6B7280',
  },
  billVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1F2937',
  },
  billKeyGreen: {
    fontSize: 12.5,
    color: '#059669',
    fontWeight: '600',
  },
  billValGreen: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#059669',
  },
  billDivider: {
    height: 1,
    backgroundColor: '#E5E7EB',
    marginVertical: 8,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  totalVal: {
    fontSize: 17,
    fontWeight: '900',
    color: '#059669',
  },
  savingsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginTop: 6,
  },
  savingsText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
  },
  billDisclaimer: {
    fontSize: 10.5,
    color: '#6B7280',
    marginTop: 8,
    lineHeight: 14,
    fontStyle: 'italic',
  },
  payOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    marginBottom: 8,
    gap: 10,
  },
  payOptionSelected: {
    backgroundColor: '#ECFDF5',
    borderColor: '#059669',
  },
  payOptionDisabled: {
    backgroundColor: '#F9FAFB',
    borderColor: '#F3F4F6',
    opacity: 0.72,
  },
  payLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: '#111827',
  },
  payLabelDisabled: {
    color: '#6B7280',
  },
  paySub: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
  },
  devSimBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  devSimBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#92400E',
  },
  disabledBadge: {
    backgroundColor: '#E5E7EB',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  disabledBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#4B5563',
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: {
    borderColor: '#059669',
  },
  radioOuterDisabled: {
    borderColor: '#E5E7EB',
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#059669',
  },
  footerBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    elevation: 10,
  },
  footerLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6B7280',
  },
  footerTotal: {
    fontSize: 19,
    fontWeight: '900',
    color: '#111827',
  },
  placeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#059669',
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 14,
  },
  placeBtnBlocked: {
    backgroundColor: '#DC2626',
  },
  placeBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});
