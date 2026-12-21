import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  ActivityIndicator,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import {
  LiveOrderTrackingState,
  normalizeTrackingStatus,
  subscribeToAuthorizedDeliveryLocation,
  subscribeToOrderTracking,
  TRACKING_TIMELINE_STEPS,
} from '../services/trackingService';
import { DeliveryLocationSnapshot } from '../types';
import { formatPaise, toPaise } from '../services/billingService';
import { resolveProductImageSource } from '../utils/imageRegistry';

export const TrackingScreen: React.FC = () => {
  const {
    currentUser,
    activeOrder,
    ordersList,
    customerReviews,
    setActiveTab,
    setAuthScreen,
    setInitialLoginMode,
    openSupportModal,
    openReviewModal,
  } = useApp();

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const trackedOrder =
    (selectedOrderId ? ordersList.find((o) => (o.orderId || o.id) === selectedOrderId) : null) ||
    activeOrder ||
    ordersList[0] ||
    null;

  const [liveState, setLiveState] = useState<LiveOrderTrackingState>({
    loading: false,
    isOfflineCache: false,
    error: null,
    orderStatus: normalizeTrackingStatus(trackedOrder?.orderStatus || trackedOrder?.status),
    paymentStatus: String(trackedOrder?.paymentStatus || 'Pending'),
    estimatedDeliveryTime: null,
    customerDeliveryCode: null,
    statusHistory: [],
    assignment: null,
  });

  const [gpsSnapshot, setGpsSnapshot] = useState<DeliveryLocationSnapshot>({
    enabled: false,
    available: false,
    latitude: null,
    longitude: null,
    updatedAt: null,
    isStale: false,
    statusMessage: 'Live GPS map tracking is disabled until a real delivery partner app is connected.',
  });

  useEffect(() => {
    if (!trackedOrder) return;
    const orderId = trackedOrder.orderId || trackedOrder.id;
    const unsub = subscribeToOrderTracking(
      orderId,
      String(trackedOrder.orderStatus || trackedOrder.status),
      String(trackedOrder.paymentStatus || 'Pending'),
      setLiveState
    );
    return () => unsub();
  }, [trackedOrder?.id, trackedOrder?.orderId]);

  useEffect(() => {
    if (!trackedOrder) return;
    const orderId = trackedOrder.orderId || trackedOrder.id;
    const unsubGps = subscribeToAuthorizedDeliveryLocation(
      orderId,
      liveState.orderStatus,
      setGpsSnapshot
    );
    return () => unsubGps();
  }, [trackedOrder?.id, trackedOrder?.orderId, liveState.orderStatus]);

  if (!currentUser) {
    return (
      <View style={styles.emptyContainer}>
        <View style={styles.emptyIconCircle}>
          <Icon name="lock-closed-outline" size={46} color="#059669" />
        </View>
        <Text style={styles.emptyTitle}>Login to Track Orders</Text>
        <Text style={styles.emptySubtitle}>
          Order history and live order tracking are protected account features. Please log in or create an account to view your orders.
        </Text>
        <TouchableOpacity
          style={styles.browseBtn}
          onPress={() => {
            setInitialLoginMode('customer');
            setAuthScreen('login');
          }}
          activeOpacity={0.85}
        >
          <Text style={styles.browseBtnText}>Login</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={{
            marginTop: 10,
            paddingHorizontal: 22,
            paddingVertical: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: '#059669',
            backgroundColor: '#ECFDF5',
          }}
          onPress={() => setAuthScreen('register')}
          activeOpacity={0.85}
        >
          <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#059669' }}>
            Create Account
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={{ marginTop: 12, paddingVertical: 6 }}
          onPress={() => setActiveTab('home')}
          activeOpacity={0.8}
        >
          <Text style={{ fontSize: 13, fontWeight: '700', color: '#64748B' }}>
            Continue Shopping
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!trackedOrder) {
    return (
      <View style={styles.emptyContainer}>
        <View style={styles.emptyIconCircle}>
          <Icon name="bicycle" size={50} color="#059669" />
        </View>
        <Text style={styles.emptyTitle}>No Active Order to Track</Text>
        <Text style={styles.emptySubtitle}>
          Once you place an order, real-time order status updates, timestamps, and delivery partner details will appear here automatically.
        </Text>
        <TouchableOpacity
          style={styles.browseBtn}
          onPress={() => setActiveTab('home')}
          activeOpacity={0.85}
        >
          <Text style={styles.browseBtnText}>Continue Shopping</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={{
            marginTop: 10,
            paddingHorizontal: 18,
            paddingVertical: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: '#059669',
            backgroundColor: '#ECFDF5',
          }}
          onPress={() => setActiveTab('profile')}
          activeOpacity={0.85}
        >
          <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#059669' }}>
            View Order History
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  const orderId = trackedOrder.orderId || trackedOrder.id;
  const isCancelled = liveState.orderStatus === 'Cancelled';
  const isDelivered = liveState.orderStatus === 'Delivered';
  const currentStepIdx = TRACKING_TIMELINE_STEPS.findIndex(
    (s) => s.status === liveState.orderStatus
  );
  const alreadyReviewed = customerReviews.some((r) => r.orderId === orderId);

  const getTimestampForStatus = (status: string): string | null => {
    const match = liveState.statusHistory.find((e) => e.status === status);
    if (!match?.timestamp) return null;
    const d = new Date(match.timestamp);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 10,
        }}
      >
        <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
          Live Order Tracking
        </Text>
        <TouchableOpacity
          onPress={() => setActiveTab('profile')}
          activeOpacity={0.8}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            backgroundColor: '#ECFDF5',
            borderWidth: 1,
            borderColor: '#A7F3D0',
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 16,
          }}
        >
          <Icon name="receipt-outline" size={14} color="#059669" />
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#059669' }}>
            Order History ({ordersList.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Recent Order Selector when multiple orders exist */}
      {ordersList.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 10 }}
        >
          {ordersList.slice(0, 6).map((ord) => {
            const oid = ord.orderId || ord.id;
            const active = oid === orderId;
            return (
              <TouchableOpacity
                key={oid}
                style={{
                  backgroundColor: active ? '#059669' : '#FFFFFF',
                  borderWidth: 1,
                  borderColor: active ? '#059669' : '#D1D5DB',
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 16,
                }}
                onPress={() => setSelectedOrderId(oid)}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? '#FFFFFF' : '#374151' }}>
                  #{oid}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Sync / Loading / Offline / Error Banner */}
      {liveState.loading && (
        <View style={styles.syncBanner}>
          <ActivityIndicator size="small" color="#059669" />
          <Text style={styles.syncBannerText}>Updating live order status...</Text>
        </View>
      )}
      {liveState.error && (
        <View style={styles.errorBanner}>
          <Icon name="alert-circle" size={16} color="#DC2626" />
          <Text style={styles.errorBannerText}>{liveState.error}</Text>
        </View>
      )}
      {!liveState.loading && !liveState.error && liveState.isOfflineCache && (
        <View style={styles.offlineBanner}>
          <Icon name="time" size={15} color="#92400E" />
          <Text style={styles.offlineBannerText}>
            Showing cached/local order state — live updates resume automatically when online.
          </Text>
        </View>
      )}

      {/* Order Header & Separate Order / Payment Status Card */}
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View>
            <Text style={styles.heroLabel}>ORDER ID</Text>
            <Text style={styles.heroOrderId}>#{orderId}</Text>
          </View>
          <View
            style={[
              styles.statusBadge,
              isCancelled
                ? styles.statusCancelled
                : isDelivered
                ? styles.statusDelivered
                : styles.statusActive,
            ]}
          >
            <Text style={styles.statusBadgeText}>{liveState.orderStatus}</Text>
          </View>
        </View>

        <View style={styles.metaGrid}>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Payment Status</Text>
            <Text style={styles.metaVal}>{liveState.paymentStatus}</Text>
          </View>
          <View style={styles.metaCell}>
            <Text style={styles.metaKey}>Estimated Delivery</Text>
            <Text style={styles.metaVal}>
              {liveState.estimatedDeliveryTime ||
                liveState.assignment?.estimatedDeliveryTime ||
                'Not available yet'}
            </Text>
          </View>
        </View>

        {!isDelivered && !isCancelled && liveState.customerDeliveryCode && (
          <View style={styles.deliveryCodeBanner}>
            <View>
              <Text style={styles.deliveryCodeLabel}>DELIVERY VERIFICATION CODE</Text>
              <Text style={styles.deliveryCodeSub}>
                Share with your delivery partner ONLY at doorstep handover
              </Text>
            </View>
            <Text style={styles.deliveryCodeVal}>{liveState.customerDeliveryCode}</Text>
          </View>
        )}
      </View>

      {/* Visual Progress Timeline (Tasks 2 & 3) */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Order Progress Timeline</Text>

        {isCancelled ? (
          <View style={styles.cancelledBox}>
            <Icon name="alert-circle" size={22} color="#DC2626" />
            <View style={{ flex: 1 }}>
              <Text style={styles.cancelledTitle}>Order Cancelled</Text>
              <Text style={styles.cancelledSub}>
                This order has been cancelled. If a verified online payment was captured, refund status is tracked separately.
              </Text>
            </View>
          </View>
        ) : liveState.orderStatus === 'Delivery Failed' ? (
          <View style={styles.cancelledBox}>
            <Icon name="alert-circle" size={22} color="#DC2626" />
            <View style={{ flex: 1 }}>
              <Text style={styles.cancelledTitle}>Delivery Attempt Unsuccessful</Text>
              <Text style={styles.cancelledSub}>
                Your shipment could not be delivered. Support or warehouse dispatch will contact you to reschedule, reassign, or review refund eligibility.
              </Text>
            </View>
          </View>
        ) : (
          <>
          {(liveState.orderStatus === 'Awaiting Payment' ||
            liveState.orderStatus === 'Cancellation Requested' ||
            liveState.orderStatus === 'Partially Fulfilled') && (
            <View style={styles.offlineBanner}>
              <Icon name="time" size={15} color="#92400E" />
              <Text style={styles.offlineBannerText}>
                Current status: {liveState.orderStatus}. Verified status-only tracking active.
              </Text>
            </View>
          )}
          {TRACKING_TIMELINE_STEPS.map((step, idx) => {
            const completed = currentStepIdx >= idx;
            const isCurrent = currentStepIdx === idx;
            const ts = getTimestampForStatus(step.status);

            return (
              <View key={step.status} style={styles.timelineRow}>
                <View style={styles.timelineTrackCol}>
                  <View
                    style={[
                      styles.timelineDot,
                      completed && styles.timelineDotDone,
                      isCurrent && styles.timelineDotCurrent,
                    ]}
                  />
                  {idx < TRACKING_TIMELINE_STEPS.length - 1 && (
                    <View
                      style={[
                        styles.timelineLine,
                        currentStepIdx > idx && styles.timelineLineDone,
                      ]}
                    />
                  )}
                </View>

                <View style={styles.timelineContent}>
                  <View style={styles.timelineHeaderRow}>
                    <Text
                      style={[
                        styles.timelineTitle,
                        completed && styles.timelineTitleDone,
                      ]}
                    >
                      {step.title}
                    </Text>
                    {ts && <Text style={styles.timelineTime}>{ts}</Text>}
                  </View>
                  <Text style={styles.timelineSub}>{step.subtitle}</Text>
                </View>
              </View>
            );
          })}
          </>
        )}
      </View>

      {/* Delivery Partner Information (Task 8 — only real assigned data) */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Delivery Partner</Text>
        {liveState.assignment ? (
          <View style={styles.partnerRow}>
            <View style={styles.partnerAvatar}>
              <Icon name="person" size={22} color="#059669" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.partnerName}>{liveState.assignment.partnerName}</Text>
              <Text style={styles.partnerMeta}>
                Pickup: {liveState.assignment.pickupStatus} • Delivery:{' '}
                {liveState.assignment.deliveryStatus}
              </Text>
              {liveState.assignment.approvedContact ? (
                <Text style={styles.partnerContact}>
                  Approved Contact: {liveState.assignment.approvedContact}
                </Text>
              ) : null}
            </View>
          </View>
        ) : (
          <Text style={styles.mutedText}>
            No delivery partner assigned yet. Partner details will appear here once assigned by QuickMart dispatch.
          </Text>
        )}

        {/* Optional GPS Tracking Module Status (Task 9 — Disabled until real partner app exists) */}
        <View style={styles.gpsBox}>
          <Icon name="navigate" size={15} color="#4B5563" />
          <Text style={styles.gpsText}>{gpsSnapshot.statusMessage}</Text>
        </View>
      </View>

      {/* Delivery Address & Ordered Products */}
      {/* Delivery Address, Preferences & Gift Summary */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Delivery Address &amp; Order Preferences</Text>
        <Text style={styles.addressText}>
          {trackedOrder.deliveryAddress || 'Address saved on order snapshot'}
        </Text>
        <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F3F4F6', gap: 4 }}>
          <Text style={{ fontSize: 12, color: '#374151', fontWeight: '700' }}>
            Delivery Option:{' '}
            {trackedOrder.deliveryType
              ? trackedOrder.deliveryType.charAt(0).toUpperCase() + trackedOrder.deliveryType.slice(1)
              : 'Standard'}
          </Text>
          {trackedOrder.deliveryType === 'scheduled' && (trackedOrder.scheduledDate || trackedOrder.scheduledTimeSlot) && (
            <Text style={{ fontSize: 12, color: '#065F46', fontWeight: '700' }}>
              Scheduled Slot: {trackedOrder.scheduledDate || ''} • {trackedOrder.scheduledTimeSlot || ''}
            </Text>
          )}
          {trackedOrder.deliveryInstructions ? (
            <Text style={{ fontSize: 11.5, color: '#4B5563' }}>
              Instructions: {trackedOrder.deliveryInstructions}
            </Text>
          ) : null}
          {trackedOrder.packagingPreference && trackedOrder.packagingPreference !== 'standard' && (
            <Text style={{ fontSize: 11.5, color: '#047857', fontWeight: '600' }}>
              Packaging:{' '}
              {trackedOrder.packagingPreference === 'minimal_no_bag'
                ? 'Minimal Packaging (Skip extra outer bags)'
                : 'Reusable Crate / Bag where available'}
            </Text>
          )}
          {trackedOrder.isGift && (
            <View
              style={{
                backgroundColor: '#ECFDF5',
                borderWidth: 1,
                borderColor: '#A7F3D0',
                borderRadius: 10,
                padding: 8,
                marginTop: 4,
                gap: 2,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: '#065F46' }}>
                Gift Order • Recipient: {trackedOrder.giftRecipient || 'Specified on order'}
              </Text>
              {trackedOrder.giftMessage ? (
                <Text style={{ fontSize: 11.5, color: '#047857' }}>
                  Message: &ldquo;{trackedOrder.giftMessage}&rdquo;
                </Text>
              ) : null}
              <Text style={{ fontSize: 11, color: '#065F46' }}>
                {trackedOrder.giftHidePrices ? 'Price-hidden gift slip requested' : 'Standard packing slip'}
                {trackedOrder.giftPackagingFee ? ` • Gift wrap: ₹${trackedOrder.giftPackagingFee}` : ''}
              </Text>
            </View>
          )}
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>
          Ordered Products ({trackedOrder.items.length})
        </Text>
        {trackedOrder.items.map((item, idx) => (
          <View key={`${item.product.id}-${idx}`} style={styles.itemRow}>
            <Image
              source={resolveProductImageSource(item.product.image)}
              style={styles.itemImg}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName} numberOfLines={1}>
                {item.product.name}
              </Text>
              <Text style={styles.itemSub}>
                {item.product.weightOrSize || item.product.unit || '1 unit'} × {item.quantity}
              </Text>
            </View>
            <Text style={styles.itemPrice}>
              {formatPaise(toPaise(item.selectedVariant?.price ?? item.product.price) * item.quantity)}
            </Text>
          </View>
        ))}

        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Order Total ({trackedOrder.paymentMethod})</Text>
          <Text style={styles.totalValue}>
            {formatPaise(toPaise(trackedOrder.totalAmount ?? trackedOrder.total))}
          </Text>
        </View>
      </View>

      {/* Actions: View Order Details, Help & Support, and Rate Order (when Delivered) */}
      <View style={styles.actionsRow}>
        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => setActiveTab('profile')}
        >
          <Text style={styles.secondaryBtnText}>View Order Details</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.supportBtn}
          onPress={() => openSupportModal(trackedOrder)}
        >
          <Icon name="headset-outline" size={15} color="#059669" />
          <Text style={styles.supportBtnText}>Help & Support</Text>
        </TouchableOpacity>
      </View>

      {isDelivered && !alreadyReviewed && (
        <TouchableOpacity
          style={styles.rateOrderBtn}
          onPress={() => openReviewModal(trackedOrder)}
        >
          <Icon name="star" size={16} color="#FFFFFF" />
          <Text style={styles.rateOrderBtnText}>Rate Order & Delivery Experience</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  content: {
    padding: 16,
    paddingBottom: 95,
  },
  emptyContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 28,
  },
  emptyIconCircle: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 22,
  },
  browseBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 24,
    paddingVertical: 13,
    borderRadius: 12,
  },
  browseBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  syncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    padding: 10,
    borderRadius: 10,
    marginBottom: 10,
  },
  syncBannerText: {
    fontSize: 12,
    color: '#065F46',
    fontWeight: '700',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 10,
    borderRadius: 10,
    marginBottom: 10,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12,
    color: '#991B1B',
    fontWeight: '700',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 10,
    borderRadius: 10,
    marginBottom: 10,
  },
  offlineBannerText: {
    flex: 1,
    fontSize: 11.5,
    color: '#92400E',
    fontWeight: '600',
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  heroLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6B7280',
    letterSpacing: 0.5,
  },
  heroOrderId: {
    fontSize: 16,
    fontWeight: '900',
    color: '#111827',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  statusActive: {
    backgroundColor: '#DBEAFE',
  },
  statusDelivered: {
    backgroundColor: '#DCFCE7',
  },
  statusCancelled: {
    backgroundColor: '#FEE2E2',
  },
  statusBadgeText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#1F2937',
  },
  metaGrid: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  metaCell: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    padding: 10,
  },
  metaKey: {
    fontSize: 10.5,
    color: '#6B7280',
    fontWeight: '600',
  },
  metaVal: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#111827',
    marginTop: 2,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 12,
  },
  cancelledBox: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 12,
  },
  cancelledTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#991B1B',
  },
  cancelledSub: {
    fontSize: 12,
    color: '#B91C1C',
    marginTop: 2,
  },
  timelineRow: {
    flexDirection: 'row',
    minHeight: 54,
  },
  timelineTrackCol: {
    width: 26,
    alignItems: 'center',
  },
  timelineDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#E5E7EB',
    borderWidth: 2,
    borderColor: '#D1D5DB',
    marginTop: 2,
  },
  timelineDotDone: {
    backgroundColor: '#10B981',
    borderColor: '#059669',
  },
  timelineDotCurrent: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#059669',
    borderColor: '#A7F3D0',
    borderWidth: 3,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    backgroundColor: '#E5E7EB',
    marginVertical: 2,
  },
  timelineLineDone: {
    backgroundColor: '#10B981',
  },
  timelineContent: {
    flex: 1,
    paddingLeft: 10,
    paddingBottom: 14,
  },
  timelineHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timelineTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },
  timelineTitleDone: {
    color: '#111827',
    fontWeight: '800',
  },
  timelineTime: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  timelineSub: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 1,
  },
  partnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  partnerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  partnerName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  partnerMeta: {
    fontSize: 12,
    color: '#4B5563',
    marginTop: 2,
  },
  partnerContact: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#059669',
    marginTop: 2,
  },
  mutedText: {
    fontSize: 12,
    color: '#6B7280',
    lineHeight: 17,
  },
  gpsBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  gpsText: {
    flex: 1,
    fontSize: 11.5,
    color: '#4B5563',
  },
  addressText: {
    fontSize: 12.5,
    color: '#374151',
    lineHeight: 18,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  itemImg: {
    width: 42,
    height: 42,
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
  },
  itemPrice: {
    fontSize: 13,
    fontWeight: '800',
    color: '#111827',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
  },
  totalLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  totalValue: {
    fontSize: 16,
    fontWeight: '900',
    color: '#059669',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#D1D5DB',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#374151',
  },
  supportBtn: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1.2,
    borderColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
  },
  supportBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#059669',
  },
  rateOrderBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 14,
  },
  rateOrderBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  deliveryCodeBanner: {
    marginTop: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1.2,
    borderColor: '#10B981',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  deliveryCodeLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
    letterSpacing: 0.5,
  },
  deliveryCodeSub: {
    fontSize: 11,
    color: '#047857',
    marginTop: 2,
    maxWidth: 210,
  },
  deliveryCodeVal: {
    fontSize: 20,
    fontWeight: '900',
    color: '#065F46',
    letterSpacing: 3,
  },
});
