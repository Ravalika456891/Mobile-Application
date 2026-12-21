import React, { useEffect, useState } from 'react';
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
import {
  MEMBERSHIP_CONFIG,
  CustomerMembership,
  MembershipPlan,
  activateMembershipPlan,
  cancelMembershipAutoRenew,
  getMembershipDaysRemaining,
  isMembershipCurrentlyActive,
} from '../services/membershipService';
import {
  appendRewardTransactionDB,
  getMembershipDB,
  saveMembershipDB,
} from '../services/database';

export const MembershipScreen: React.FC = () => {
  const { currentUser, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [membership, setMembership] = useState<CustomerMembership | null>(null);
  const [showTerms, setShowTerms] = useState(false);

  useEffect(() => {
    let mounted = true;
    getMembershipDB(customerKey)
      .then((saved) => {
        if (mounted) setMembership(saved);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey]);

  const activeNow = isMembershipCurrentlyActive(membership);
  const daysLeft = getMembershipDaysRemaining(membership);

  const handleActivatePlan = (plan: MembershipPlan) => {
    Alert.alert(
      `Activate ${plan.name} (Prototype)`,
      `Preview price: ₹${plan.priceRupees} for ${plan.durationDays} days.\n\nNo real payment or recurring charge will be made in prototype mode. You will also receive ${plan.welcomeBonusPoints} welcome reward points.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Activate Preview',
          onPress: async () => {
            const res = activateMembershipPlan({
              customerId: customerKey,
              planId: plan.id,
              existingMembership: membership,
            });
            if (!res.success || !res.membership) {
              Alert.alert('Cannot Activate', res.reason || 'Unable to activate plan.');
              return;
            }
            const saved = await saveMembershipDB(customerKey, res.membership);
            setMembership(saved);
            if (res.welcomeRewardTx) {
              await appendRewardTransactionDB(customerKey, res.welcomeRewardTx);
            }
            showToast(
              `${plan.name} activated! +${plan.welcomeBonusPoints} bonus pts added to QuickMart Rewards.`
            );
          },
        },
      ]
    );
  };

  const handleCancelAutoRenew = () => {
    if (!membership) return;
    Alert.alert(
      'Cancel Auto-Renewal',
      `Your ${membership.planName} benefits will remain active until ${membership.expiresAt.slice(0, 10)}. Continue?`,
      [
        { text: 'Keep Active', style: 'cancel' },
        {
          text: 'Cancel Renewal',
          style: 'destructive',
          onPress: async () => {
            const next = cancelMembershipAutoRenew(membership);
            const saved = await saveMembershipDB(customerKey, next);
            setMembership(saved);
            showToast('Auto-renewal cancelled. Benefits remain active until expiry.');
          },
        },
      ]
    );
  };

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('profile')}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>QuickMart Plus</Text>
          <Text style={styles.headerSub}>Free delivery, zero handling &amp; 2x Reward Points</Text>
        </View>
        <TouchableOpacity
          style={styles.rewardsBtn}
          onPress={() => setActiveTab('rewards')}
        >
          <Icon name="gift" size={14} color="#059669" />
          <Text style={styles.rewardsBtnText}>Rewards</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Local Prototype Notice */}
        {MEMBERSHIP_CONFIG.isPrototypeMode && (
          <View style={styles.protoBanner}>
            <Icon name="shield-checkmark" size={16} color="#065F46" />
            <Text style={styles.protoText}>
              Local Membership Prototype — Plan pricing and perks are previewed locally with zero real billing. Production recurring payments require gateway integration &amp; business approval.
            </Text>
          </View>
        )}

        {/* Active Membership Status Hero */}
        {activeNow && membership ? (
          <View style={styles.activeHero}>
            <View style={styles.activeTopRow}>
              <View style={styles.plusPill}>
                <Icon name="sparkles" size={12} color="#065F46" />
                <Text style={styles.plusPillText}>ACTIVE MEMBER</Text>
              </View>
              <Text style={styles.daysLeftText}>{daysLeft} days left</Text>
            </View>
            <Text style={styles.activeTitle}>{membership.planName}</Text>
            <Text style={styles.activeSub}>
              Valid until {membership.expiresAt.slice(0, 10)} •{' '}
              {membership.autoRenew ? 'Auto-renew preview ON' : 'Ends at period expiry'}
            </Text>

            <View style={styles.activeActionsRow}>
              <TouchableOpacity
                style={styles.rewardsCtaBtn}
                onPress={() => setActiveTab('rewards')}
              >
                <Text style={styles.rewardsCtaText}>View 2x Rewards</Text>
              </TouchableOpacity>
              {membership.autoRenew && (
                <TouchableOpacity
                  style={styles.cancelRenewBtn}
                  onPress={handleCancelAutoRenew}
                >
                  <Text style={styles.cancelRenewText}>Cancel Renewal</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        ) : (
          <View style={styles.activeHero}>
            <View style={styles.plusPill}>
              <Icon name="sparkles" size={12} color="#065F46" />
              <Text style={styles.plusPillText}>QUICKMART PLUS</Text>
            </View>
            <Text style={styles.activeTitle}>Save on every single delivery</Text>
            <Text style={styles.activeSub}>
              Unlock free delivery, zero handling fees, 2x QuickMart Reward Points, and welcome bonus points.
            </Text>
          </View>
        )}

        {/* Membership Plans */}
        <Text style={styles.sectionTitle}>Choose Your Plan</Text>
        {MEMBERSHIP_CONFIG.plans.map((plan) => {
          const isCurrent = activeNow && membership?.planId === plan.id;
          const isBestValue = plan.badge === 'BEST VALUE';
          return (
            <View
              key={plan.id}
              style={[
                styles.planCard,
                isBestValue && { borderColor: '#059669', borderWidth: 1.5 },
              ]}
            >
              <View style={styles.planTopRow}>
                <View style={{ flex: 1 }}>
                  <View style={styles.badgeRow}>
                    <Text style={styles.planName}>{plan.name}</Text>
                    <View
                      style={[
                        styles.planBadge,
                        isBestValue && { backgroundColor: '#ECFDF5' },
                      ]}
                    >
                      <Text
                        style={[
                          styles.planBadgeText,
                          isBestValue && { color: '#059669' },
                        ]}
                      >
                        {plan.badge}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.planDuration}>{plan.durationDays} days validity</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.planPrice}>₹{plan.priceRupees}</Text>
                  <Text style={styles.planPerMonth}>
                    ≈ ₹{Math.round((plan.priceRupees / plan.durationDays) * 30)}/mo
                  </Text>
                </View>
              </View>

              <View style={styles.benefitsList}>
                {plan.benefits.map((b, idx) => (
                  <View key={idx} style={styles.benefitRow}>
                    <Icon name="checkmark-circle" size={15} color="#059669" />
                    <Text style={styles.benefitText}>{b}</Text>
                  </View>
                ))}
              </View>

              <TouchableOpacity
                style={[styles.planBtn, isCurrent && styles.planBtnCurrent]}
                onPress={() => handleActivatePlan(plan)}
                disabled={Boolean(isCurrent && membership?.autoRenew)}
                activeOpacity={0.85}
              >
                <Text style={[styles.planBtnText, isCurrent && { color: '#065F46' }]}>
                  {isCurrent && membership?.autoRenew
                    ? 'Current Active Plan'
                    : isCurrent
                    ? 'Re-Activate Plan'
                    : `Activate ${plan.name}`}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })}

        {/* Terms & Conditions */}
        <View style={styles.card}>
          <TouchableOpacity
            style={styles.termsHeader}
            onPress={() => setShowTerms((v) => !v)}
          >
            <Text style={styles.sectionTitle}>Membership Terms &amp; Conditions</Text>
            <Icon name={showTerms ? 'chevron-down' : 'chevron-forward'} size={16} color="#475569" />
          </TouchableOpacity>
          {showTerms && (
            <View style={{ marginTop: 8, gap: 6 }}>
              {MEMBERSHIP_CONFIG.termsAndConditions.map((t, i) => (
                <Text key={i} style={styles.termLine}>
                  {i + 1}. {t}
                </Text>
              ))}
            </View>
          )}
        </View>

        <View style={{ height: 32 }} />
      </ScrollView>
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
  headerSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  rewardsBtn: {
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
  rewardsBtnText: { fontSize: 12, fontWeight: '800', color: '#059669' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 12 },
  protoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  protoText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  activeHero: {
    backgroundColor: '#065F46',
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  activeTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  plusPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  plusPillText: { fontSize: 10, fontWeight: '900', color: '#065F46', letterSpacing: 0.5 },
  daysLeftText: { fontSize: 12, fontWeight: '800', color: '#A7F3D0' },
  activeTitle: { fontSize: 20, fontWeight: '900', color: '#FFFFFF' },
  activeSub: { fontSize: 12, color: '#D1FAE5', lineHeight: 17 },
  activeActionsRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  rewardsCtaBtn: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  rewardsCtaText: { fontSize: 12, fontWeight: '800', color: '#065F46' },
  cancelRenewBtn: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  cancelRenewText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  planCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 10,
  },
  planTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  planName: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  planBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  planBadgeText: { fontSize: 9.5, fontWeight: '800', color: '#475569' },
  planDuration: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  planPrice: { fontSize: 19, fontWeight: '900', color: '#0F172A' },
  planPerMonth: { fontSize: 10.5, fontWeight: '700', color: '#059669' },
  benefitsList: { gap: 6 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  benefitText: { fontSize: 12.5, color: '#334155', flex: 1 },
  planBtn: {
    backgroundColor: '#059669',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  planBtnCurrent: { backgroundColor: '#D1FAE5' },
  planBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  termsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  termLine: { fontSize: 11.5, color: '#475569', lineHeight: 17 },
});
