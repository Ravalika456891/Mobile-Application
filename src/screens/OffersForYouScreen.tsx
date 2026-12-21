import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { CustomerMembership } from '../services/membershipService';
import {
  PersonalizedOfferItem,
  getPersonalizedOffers,
} from '../services/recommendationEngine';
import {
  getMembershipDB,
  getRecommendationPrefsDB,
  resetRecommendationPrefsDB,
  saveRecommendationPrefsDB,
} from '../services/database';

export const OffersForYouScreen: React.FC = () => {
  const {
    currentUser,
    products,
    wishlist,
    ordersList,
    availableCoupons,
    cart,
    billBreakdown,
    applyCoupon,
    addToCart,
    setActiveTab,
    showToast,
  } = useApp();

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [personalizationEnabled, setPersonalizationEnabled] = useState(true);
  const [savedOfferIds, setSavedOfferIds] = useState<string[]>([]);
  const [membership, setMembership] = useState<CustomerMembership | null>(null);

  useEffect(() => {
    let mounted = true;
    Promise.all([getRecommendationPrefsDB(customerKey), getMembershipDB(customerKey)])
      .then(([prefs, mem]) => {
        if (!mounted) return;
        setPersonalizationEnabled(prefs.personalizationEnabled);
        setSavedOfferIds(prefs.savedOfferIds || []);
        setMembership(mem);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const offers = useMemo(
    () =>
      getPersonalizedOffers({
        personalizationEnabled,
        products,
        wishlistIds: wishlist,
        orders: ordersList,
        coupons: availableCoupons,
        cart,
        itemSubtotalPaise: billBreakdown.itemSubtotalPaise,
        deliveryFeePaise: billBreakdown.deliveryFeePaise,
        membership,
      }),
    [
      personalizationEnabled,
      products,
      wishlist,
      ordersList,
      availableCoupons,
      cart,
      billBreakdown.itemSubtotalPaise,
      billBreakdown.deliveryFeePaise,
      membership,
    ]
  );

  const handleTogglePersonalization = async () => {
    const next = !personalizationEnabled;
    setPersonalizationEnabled(next);
    await saveRecommendationPrefsDB(customerKey, { personalizationEnabled: next });
    showToast(next ? 'Personalized offers enabled' : 'Personalized offers disabled');
  };

  const handleResetPreferences = () => {
    Alert.alert(
      'Reset Personalization Preferences',
      'Clear saved offers, saved recipes, and dismissed grocery predictions?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: async () => {
            const reset = await resetRecommendationPrefsDB(customerKey);
            setPersonalizationEnabled(reset.personalizationEnabled);
            setSavedOfferIds([]);
            showToast('Personalization preferences reset');
          },
        },
      ]
    );
  };

  const handleToggleSaveOffer = async (offerId: string) => {
    const next = savedOfferIds.includes(offerId)
      ? savedOfferIds.filter((id) => id !== offerId)
      : [...savedOfferIds, offerId];
    setSavedOfferIds(next);
    await saveRecommendationPrefsDB(customerKey, { savedOfferIds: next });
  };

  const handleOfferAction = (offer: PersonalizedOfferItem) => {
    if (offer.kind === 'coupon' && offer.couponCode) {
      applyCoupon(offer.couponCode);
      setActiveTab('cart');
      return;
    }
    if (offer.kind === 'product_deal' && offer.product) {
      addToCart(offer.product);
      showToast(`Added ${offer.product.name} to Cart`);
      return;
    }
    if (offer.kind === 'membership') {
      setActiveTab('membership');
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
          <Text style={styles.headerTitle}>Offers for You</Text>
          <Text style={styles.headerSub}>Eligible coupons, real discounts &amp; member perks</Text>
        </View>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Personalization Control Card */}
        <View style={styles.prefCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.prefTitle}>
              Personalized Offers: {personalizationEnabled ? 'ON' : 'OFF'}
            </Text>
            <Text style={styles.prefSub}>
              {personalizationEnabled
                ? 'Ranked using wishlist, favorite brands & non-Rx orders (preview).'
                : 'Showing generic active deals & eligible coupons only.'}
            </Text>
          </View>
          <View style={{ gap: 6, alignItems: 'flex-end' }}>
            <TouchableOpacity
              style={[styles.toggleBtn, !personalizationEnabled && { backgroundColor: '#64748B' }]}
              onPress={handleTogglePersonalization}
            >
              <Text style={styles.toggleBtnText}>{personalizationEnabled ? 'Disable' : 'Enable'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleResetPreferences}>
              <Text style={styles.resetText}>Reset Prefs</Text>
            </TouchableOpacity>
          </View>
        </View>

        {offers.length === 0 ? (
          <View style={styles.emptyBox}>
            <Icon name="ticket-outline" size={32} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No Eligible Offers Right Now</Text>
            <Text style={styles.emptySub}>
              Add items to your Cart to check minimum-order coupon eligibility and active storewide deals.
            </Text>
          </View>
        ) : (
          offers.map((offer) => {
            const isSaved = savedOfferIds.includes(offer.id);
            return (
              <View key={offer.id} style={styles.offerCard}>
                <View style={styles.offerTopRow}>
                  <View style={{ flex: 1 }}>
                    <View style={styles.badgeRow}>
                      <View style={styles.savingsPill}>
                        <Text style={styles.savingsPillText}>{offer.savingsLabel}</Text>
                      </View>
                      {offer.isPersonalized && (
                        <Text style={styles.persTag}>For You</Text>
                      )}
                    </View>
                    <Text style={styles.offerTitle}>{offer.title}</Text>
                    <Text style={styles.offerSub}>{offer.subtitle}</Text>
                    <Text style={styles.offerTerms}>{offer.terms}</Text>
                  </View>
                  <TouchableOpacity onPress={() => handleToggleSaveOffer(offer.id)}>
                    <Icon
                      name={isSaved ? 'heart' : 'heart-outline'}
                      size={20}
                      color={isSaved ? '#EF4444' : '#94A3B8'}
                    />
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.offerBtn}
                  onPress={() => handleOfferAction(offer)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.offerBtnText}>
                    {offer.kind === 'coupon'
                      ? 'Apply Coupon'
                      : offer.kind === 'membership'
                      ? 'View Plus Benefits'
                      : 'Add Deal to Cart'}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })
        )}

        <View style={{ height: 32 }} />
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
  topHeader: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'ios' ? 10 : 12, paddingBottom: 12, paddingHorizontal: 14,
    borderBottomWidth: 1, borderBottomColor: '#E5E7EB', gap: 10,
  },
  backBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F1F5F9', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 10 },
  prefCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 14, padding: 12, gap: 10 },
  prefTitle: { fontSize: 13, fontWeight: '800', color: '#065F46' },
  prefSub: { fontSize: 11, color: '#047857', marginTop: 2, lineHeight: 16 },
  toggleBtn: { backgroundColor: '#059669', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  toggleBtnText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  resetText: { fontSize: 11, fontWeight: '700', color: '#065F46' },
  offerCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#E5E7EB', gap: 10 },
  offerTopRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  savingsPill: { backgroundColor: '#ECFDF5', paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 6 },
  savingsPillText: { fontSize: 10.5, fontWeight: '800', color: '#059669' },
  persTag: { fontSize: 10, fontWeight: '800', color: '#0F172A' },
  offerTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  offerSub: { fontSize: 12, color: '#475569', marginTop: 2 },
  offerTerms: { fontSize: 10.5, color: '#94A3B8', marginTop: 3 },
  offerBtn: { backgroundColor: '#059669', paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  offerBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  emptyBox: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 24, alignItems: 'center', borderWidth: 1, borderColor: '#E5E7EB', gap: 6 },
  emptyTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center' },
});
