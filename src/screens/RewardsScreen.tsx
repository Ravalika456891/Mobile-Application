import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { formatPaise } from '../services/billingService';
import {
  REWARDS_CONFIG,
  RewardTransaction,
  AppliedRewardRedemption,
  computeRewardsBalance,
  syncOrderRewardsLedger,
  validateRewardRedemption,
} from '../services/rewardsService';
import {
  getAppliedRewardRedemptionDB,
  getRewardLedgerDB,
  saveRewardLedgerDB,
  setAppliedRewardRedemptionDB,
} from '../services/database';

export const RewardsScreen: React.FC = () => {
  const {
    currentUser,
    ordersList,
    billBreakdown,
    appliedCoupon,
    setActiveTab,
    setAuthScreen,
    setInitialLoginMode,
    showToast,
  } = useApp();

  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [ledger, setLedger] = useState<RewardTransaction[]>([]);
  const [appliedReward, setAppliedReward] = useState<AppliedRewardRedemption | null>(null);
  const [customPointsInput, setCustomPointsInput] = useState('');
  const [showTerms, setShowTerms] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentUser) {
      setLedger([]);
      setAppliedReward(null);
      setLoading(false);
      return;
    }
    let mounted = true;
    setLoading(true);
    Promise.all([
      getRewardLedgerDB(customerKey),
      getAppliedRewardRedemptionDB(customerKey),
    ])
      .then(async ([existingLedger, savedRedemption]) => {
        const synced = syncOrderRewardsLedger({
          customerId: customerKey,
          orders: ordersList,
          existingLedger,
        });
        await saveRewardLedgerDB(customerKey, synced);
        if (!mounted) return;
        setLedger(synced);
        setAppliedReward(savedRedemption);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [currentUser, customerKey, ordersList]);

  const balance = useMemo(() => computeRewardsBalance(ledger), [ledger]);

  const handleApplyPoints = async (pointsToRedeem: number) => {
    if (!currentUser) {
      Alert.alert('Login Required', 'Please log in or create an account to earn or redeem rewards.');
      return;
    }
    const check = validateRewardRedemption({
      pointsToRedeem,
      availablePoints: balance.availablePoints,
      cartSubtotalPaise: billBreakdown.itemSubtotalPaise,
      hasAppliedCoupon: Boolean(appliedCoupon),
    });

    if (!check.valid) {
      Alert.alert('Cannot Apply Reward', check.reason || 'Redemption requirements not met.');
      return;
    }

    const saved = await setAppliedRewardRedemptionDB(customerKey, {
      customerId: customerKey,
      points: check.pointsToRedeem,
      estimatedDiscountPaise: check.estimatedDiscountPaise,
      appliedAt: new Date().toISOString(),
    });
    setAppliedReward(saved);
    setCustomPointsInput('');
    showToast(
      `Applied ${check.pointsToRedeem} pts (${formatPaise(check.estimatedDiscountPaise)} preview) to Cart`
    );
  };

  const handleRemoveAppliedReward = async () => {
    await setAppliedRewardRedemptionDB(customerKey, null);
    setAppliedReward(null);
    showToast('Removed applied reward points from Cart');
  };

  const getTxVisual = (tx: RewardTransaction) => {
    if (tx.type === 'redeem') {
      return { prefix: '-', color: '#0F172A', badgeBg: '#F1F5F9', badgeText: 'Redeemed' };
    }
    if (tx.type === 'reverse_refund') {
      return { prefix: '-', color: '#DC2626', badgeBg: '#FEF2F2', badgeText: 'Reversed' };
    }
    if (tx.type === 'expire' || tx.status === 'expired') {
      return { prefix: '-', color: '#94A3B8', badgeBg: '#F1F5F9', badgeText: 'Expired' };
    }
    if (tx.status === 'pending') {
      return { prefix: '+', color: '#D97706', badgeBg: '#FFFBEB', badgeText: 'Pending' };
    }
    if (tx.status === 'reversed') {
      return { prefix: '', color: '#94A3B8', badgeBg: '#F1F5F9', badgeText: 'Voided' };
    }
    return { prefix: '+', color: '#059669', badgeBg: '#ECFDF5', badgeText: 'Earned' };
  };

  if (!currentUser) {
    return (
      <View style={styles.root}>
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => setActiveTab('profile')}
            activeOpacity={0.7}
          >
            <Icon name="arrow-back" size={20} color="#0F172A" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>QuickMart Rewards</Text>
            <Text style={styles.headerSub}>Login required to access rewards</Text>
          </View>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <Icon name="lock-closed-outline" size={44} color="#059669" />
          <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A', marginTop: 12 }}>
            Login to Earn &amp; Redeem Rewards
          </Text>
          <Text style={{ fontSize: 13, color: '#475569', textAlign: 'center', marginTop: 8, marginBottom: 18 }}>
            QuickMart reward points are tied to your customer account. Please log in or create an account to continue.
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: '#059669', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 26, marginBottom: 10 }}
            onPress={() => {
              setInitialLoginMode('customer');
              setAuthScreen('login');
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>Login</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, paddingVertical: 11, paddingHorizontal: 22 }}
            onPress={() => setAuthScreen('register')}
          >
            <Text style={{ color: '#065F46', fontWeight: '700', fontSize: 13.5 }}>Create Account</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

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
          <Text style={styles.headerTitle}>QuickMart Rewards</Text>
          <Text style={styles.headerSub}>Earn points on completed orders &amp; unlock savings</Text>
        </View>
        <TouchableOpacity
          style={{
            backgroundColor: '#ECFDF5',
            borderWidth: 1,
            borderColor: '#A7F3D0',
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 999,
          }}
          onPress={() => setActiveTab('refer-earn')}
        >
          <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#059669' }}>Refer &amp; Earn</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Local Prototype Disclosure */}
        {REWARDS_CONFIG.isPrototypeMode && (
          <View style={styles.protoBanner}>
            <Icon name="shield-checkmark" size={16} color="#065F46" />
            <Text style={styles.protoBannerText}>
              Local Rewards Prototype — Earning ({REWARDS_CONFIG.earnRatePointsPer100Rupees} pts/₹100) &amp; redemption preview ({Math.round(100 / REWARDS_CONFIG.pointValuePaise)} pts = ₹1) require final business approval &amp; server verification for production discounts.
            </Text>
          </View>
        )}

        {/* Green Rewards Balance Card */}
        <View style={styles.balanceCard}>
          <View style={styles.balanceTopRow}>
            <View>
              <Text style={styles.balanceLabel}>Available Reward Points</Text>
              <Text style={styles.balancePoints}>
                {loading ? '—' : balance.availablePoints.toLocaleString('en-IN')} pts
              </Text>
              <Text style={styles.balanceEstVal}>
                Est. Value: {formatPaise(balance.estimatedValuePaise)}
              </Text>
            </View>
            <View style={styles.trophyCircle}>
              <Icon name="gift" size={26} color="#065F46" />
            </View>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statNum}>{balance.totalEarnedPoints}</Text>
              <Text style={styles.statLbl}>Earned</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statNum}>{balance.totalRedeemedPoints}</Text>
              <Text style={styles.statLbl}>Redeemed</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statNum}>{balance.pendingPoints}</Text>
              <Text style={styles.statLbl}>Pending</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statNum}>{balance.expiredPoints}</Text>
              <Text style={styles.statLbl}>Expired</Text>
            </View>
          </View>
        </View>

        {/* Upcoming Point Expiry Strip */}
        {balance.upcomingExpiries.length > 0 && (
          <View style={styles.expiryStrip}>
            <Icon name="alarm-outline" size={16} color="#B45309" />
            <View style={{ flex: 1 }}>
              <Text style={styles.expiryTitle}>Upcoming Point Expiry</Text>
              {balance.upcomingExpiries.slice(0, 3).map((u) => (
                <Text key={u.transactionId} style={styles.expiryLine}>
                  • {u.points} pts expiring on {u.expiresAt} ({u.daysRemaining}d left)
                </Text>
              ))}
            </View>
          </View>
        )}

        {/* Applied Cart Reward Preview */}
        {appliedReward && (
          <View style={styles.appliedCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.appliedTitle}>
                {appliedReward.points} pts Applied to Cart ({formatPaise(appliedReward.estimatedDiscountPaise)} preview)
              </Text>
              <Text style={styles.appliedSub}>
                Remaining after redemption: {Math.max(0, balance.availablePoints - appliedReward.points)} pts
              </Text>
            </View>
            <TouchableOpacity onPress={handleRemoveAppliedReward}>
              <Text style={styles.removeLink}>Remove</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Redeem Benefits & Custom Points */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Redeem Reward Points</Text>
          <Text style={styles.sectionSub}>
            Min {REWARDS_CONFIG.minRedemptionPoints} pts • Max {REWARDS_CONFIG.maxRedemptionPercentOfSubtotal}% of cart subtotal
            {!REWARDS_CONFIG.allowStackingWithCoupons ? ' • Cannot stack with coupons' : ''}
          </Text>

          <View style={{ gap: 8, marginTop: 10 }}>
            {REWARDS_CONFIG.redemptionBenefits.map((tier) => {
              const canAfford = balance.availablePoints >= tier.pointsRequired;
              return (
                <View key={tier.id} style={styles.tierRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.tierTitle}>{tier.title}</Text>
                    <Text style={styles.tierMeta}>
                      {tier.pointsRequired} pts • Min cart ₹{tier.minCartRupees}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.redeemBtn, !canAfford && styles.redeemBtnDisabled]}
                    onPress={() => handleApplyPoints(tier.pointsRequired)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.redeemBtnText, !canAfford && { color: '#64748B' }]}>
                      Apply
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>

          <View style={styles.customRedeemRow}>
            <TextInput
              style={styles.customInput}
              value={customPointsInput}
              onChangeText={(t) => setCustomPointsInput(t.replace(/[^0-9]/g, ''))}
              keyboardType="numeric"
              placeholder={`Custom points (min ${REWARDS_CONFIG.minRedemptionPoints})`}
              placeholderTextColor="#94A3B8"
            />
            <TouchableOpacity
              style={styles.customApplyBtn}
              onPress={() => handleApplyPoints(parseInt(customPointsInput || '0', 10))}
            >
              <Text style={styles.customApplyText}>Apply to Cart</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Reward Transaction History Ledger */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Reward Transaction History</Text>
          {ledger.length === 0 ? (
            <View style={styles.emptyBox}>
              <Icon name="gift" size={28} color="#94A3B8" />
              <Text style={styles.emptyTitle}>No reward transactions yet</Text>
              <Text style={styles.emptySub}>
                Complete your first QuickMart order to earn {REWARDS_CONFIG.firstOrderBonusPoints} welcome bonus points plus {REWARDS_CONFIG.earnRatePointsPer100Rupees} pts per ₹100 spent.
              </Text>
            </View>
          ) : (
            <View style={{ marginTop: 8 }}>
              {ledger.map((tx) => {
                const vis = getTxVisual(tx);
                return (
                  <View key={tx.id} style={styles.txRow}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.txTopRow}>
                        <Text style={styles.txDesc} numberOfLines={2}>
                          {tx.description}
                        </Text>
                        <Text style={[styles.txPts, { color: vis.color }]}>
                          {vis.prefix}
                          {tx.points} pts
                        </Text>
                      </View>
                      <View style={styles.txMetaRow}>
                        <Text style={styles.txMeta}>
                          {tx.id} • {tx.createdAt.slice(0, 10)}
                          {tx.orderId ? ` • Order #${tx.orderId}` : ''}
                        </Text>
                        <View style={[styles.txBadge, { backgroundColor: vis.badgeBg }]}>
                          <Text style={[styles.txBadgeText, { color: vis.color }]}>
                            {vis.badgeText}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Terms & Conditions */}
        <View style={styles.card}>
          <TouchableOpacity
            style={styles.termsHeader}
            onPress={() => setShowTerms((v) => !v)}
            activeOpacity={0.75}
          >
            <Text style={styles.sectionTitle}>Rewards Terms &amp; Conditions</Text>
            <Icon name={showTerms ? 'chevron-down' : 'chevron-forward'} size={16} color="#475569" />
          </TouchableOpacity>
          {showTerms && (
            <View style={{ marginTop: 8, gap: 6 }}>
              {REWARDS_CONFIG.termsAndConditions.map((term, idx) => (
                <Text key={idx} style={styles.termLine}>
                  {idx + 1}. {term}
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
  protoBannerText: { flex: 1, fontSize: 11, color: '#065F46', lineHeight: 16 },
  balanceCard: {
    backgroundColor: '#065F46',
    borderRadius: 16,
    padding: 16,
    gap: 14,
  },
  balanceTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  balanceLabel: { fontSize: 12, fontWeight: '600', color: '#A7F3D0' },
  balancePoints: { fontSize: 28, fontWeight: '900', color: '#FFFFFF', marginTop: 2 },
  balanceEstVal: { fontSize: 12.5, fontWeight: '700', color: '#D1FAE5', marginTop: 2 },
  trophyCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#D1FAE5',
    justifyContent: 'center',
    alignItems: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 12,
    paddingVertical: 10,
  },
  statBox: { flex: 1, alignItems: 'center' },
  statNum: { fontSize: 15, fontWeight: '900', color: '#FFFFFF' },
  statLbl: { fontSize: 10.5, fontWeight: '600', color: '#D1FAE5', marginTop: 2 },
  expiryStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  expiryTitle: { fontSize: 12.5, fontWeight: '800', color: '#92400E', marginBottom: 2 },
  expiryLine: { fontSize: 11.5, color: '#92400E' },
  appliedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.5,
    borderColor: '#059669',
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  appliedTitle: { fontSize: 13, fontWeight: '800', color: '#065F46' },
  appliedSub: { fontSize: 11.5, color: '#047857', marginTop: 2 },
  removeLink: { fontSize: 12, fontWeight: '800', color: '#DC2626' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  sectionSub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  tierTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  tierMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  redeemBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  redeemBtnDisabled: { backgroundColor: '#E2E8F0' },
  redeemBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  customRedeemRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  customInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 40,
    fontSize: 12.5,
    color: '#0F172A',
  },
  customApplyBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  customApplyText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  emptyBox: { alignItems: 'center', paddingVertical: 18, gap: 6 },
  emptyTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  txRow: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  txTopRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  txDesc: { flex: 1, fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  txPts: { fontSize: 13, fontWeight: '900' },
  txMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  txMeta: { fontSize: 10.5, color: '#64748B', flex: 1 },
  txBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  txBadgeText: { fontSize: 10, fontWeight: '800' },
  termsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  termLine: { fontSize: 11.5, color: '#475569', lineHeight: 17 },
});
