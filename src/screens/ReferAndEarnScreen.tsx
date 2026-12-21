import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Share,
  Alert,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import {
  REFERRAL_CONFIG,
  CustomerReferralProfile,
  ReferralRecord,
  buildReferralShareMessage,
  computeReferralSummary,
  generateCustomerReferralCode,
  validateReferralCodeApplication,
} from '../services/referralService';
import {
  getReferralProfileDB,
  getReferralRecordsDB,
  saveReferralProfileDB,
  upsertReferralRecordDB,
} from '../services/database';

export const ReferAndEarnScreen: React.FC = () => {
  const { currentUser, ordersList, setActiveTab, showToast } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const ownCode = useMemo(
    () => generateCustomerReferralCode(customerKey, currentUser?.name),
    [customerKey, currentUser?.name]
  );

  const [profile, setProfile] = useState<CustomerReferralProfile>({
    customerId: customerKey,
    referralCode: ownCode,
  });
  const [records, setRecords] = useState<ReferralRecord[]>([]);
  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [showTerms, setShowTerms] = useState(false);

  const completedOrderCount = useMemo(
    () =>
      ordersList.filter((o) => {
        const st = String(o.orderStatus || o.status || '').toUpperCase();
        return st === 'DELIVERED' || st === 'COMPLETED';
      }).length,
    [ordersList]
  );

  useEffect(() => {
    let mounted = true;
    Promise.all([
      getReferralProfileDB(customerKey),
      getReferralRecordsDB(customerKey),
    ])
      .then(async ([savedProf, savedRecs]) => {
        if (!mounted) return;
        if (savedProf) {
          setProfile(savedProf);
        } else {
          const initProf: CustomerReferralProfile = {
            customerId: customerKey,
            referralCode: ownCode,
          };
          await saveReferralProfileDB(customerKey, initProf);
          if (mounted) setProfile(initProf);
        }
        setRecords(savedRecs);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [customerKey, ownCode]);

  const summary = useMemo(() => computeReferralSummary(records), [records]);

  const handleShareInvite = async () => {
    try {
      const msg = buildReferralShareMessage(profile.referralCode);
      const res = await Share.share({
        title: 'Join QuickMart & Earn Rewards',
        message: msg,
      });
      if (res.action === Share.sharedAction) {
        const inviteRecord: ReferralRecord = {
          id: `ref-${Date.now()}`,
          referrerCustomerId: customerKey,
          refereeLabel: 'Shared Invite Link',
          referralCodeUsed: profile.referralCode,
          status: 'invited',
          rewardPointsCredited: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        const updated = await upsertReferralRecordDB(customerKey, inviteRecord);
        setRecords(updated);
        showToast('Invite shared! Points credit after friend completes first order.');
      }
    } catch {
      showToast(`Share code: ${profile.referralCode}`);
    }
  };

  const handleApplyFriendCode = async () => {
    const check = validateReferralCodeApplication({
      inputCode: friendCodeInput,
      ownCode: profile.referralCode,
      alreadyAppliedCode: profile.appliedFriendCode,
      completedOrderCount,
    });

    if (!check.valid || !check.normalizedCode) {
      Alert.alert('Cannot Apply Code', check.reason || 'Invalid referral code.');
      return;
    }

    const updatedProf = await saveReferralProfileDB(customerKey, {
      ...profile,
      appliedFriendCode: check.normalizedCode,
      appliedAt: new Date().toISOString(),
    });
    setProfile(updatedProf);
    setFriendCodeInput('');
    showToast(
      `Applied ${check.normalizedCode}! Complete your first ₹${REFERRAL_CONFIG.minEligibleOrderRupees}+ order to earn ${REFERRAL_CONFIG.refereeWelcomePoints} pts.`
    );
  };

  const getStatusBadge = (status: ReferralRecord['status']) => {
    switch (status) {
      case 'rewarded':
        return { label: 'Rewarded', bg: '#ECFDF5', color: '#059669' };
      case 'qualified':
        return { label: 'Qualified', bg: '#EFF6FF', color: '#2563EB' };
      case 'cancelled':
        return { label: 'Cancelled', bg: '#FEF2F2', color: '#DC2626' };
      case 'signed_up':
        return { label: 'Signed Up', bg: '#FFFBEB', color: '#D97706' };
      default:
        return { label: 'Invited', bg: '#F1F5F9', color: '#475569' };
    }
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
          <Text style={styles.headerTitle}>Refer &amp; Earn</Text>
          <Text style={styles.headerSub}>Invite friends &amp; earn QuickMart Reward Points</Text>
        </View>
        <TouchableOpacity
          style={styles.rewardsLinkBtn}
          onPress={() => setActiveTab('rewards')}
        >
          <Icon name="gift" size={14} color="#059669" />
          <Text style={styles.rewardsLinkText}>Rewards</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Local Prototype Notice */}
        {REFERRAL_CONFIG.isPrototypeMode && (
          <View style={styles.protoBanner}>
            <Icon name="shield-checkmark" size={16} color="#065F46" />
            <Text style={styles.protoText}>
              Local Referral Prototype — Referral bonuses ({REFERRAL_CONFIG.referrerRewardPoints} pts for you, {REFERRAL_CONFIG.refereeWelcomePoints} pts for your friend) require final business approval &amp; server-side fraud verification before live payouts.
            </Text>
          </View>
        )}

        {/* Referral Hero Card */}
        <View style={styles.heroCard}>
          <Text style={styles.heroEyebrow}>INVITE &amp; EARN TOGETHER</Text>
          <Text style={styles.heroTitle}>
            Earn {REFERRAL_CONFIG.referrerRewardPoints} pts for every friend who shops
          </Text>
          <Text style={styles.heroSub}>
            Your friend gets {REFERRAL_CONFIG.refereeWelcomePoints} welcome points when they complete their first order of ₹{REFERRAL_CONFIG.minEligibleOrderRupees}+.
          </Text>

          <View style={styles.codeBox}>
            <View>
              <Text style={styles.codeLabel}>YOUR REFERRAL CODE</Text>
              <Text style={styles.codeValue}>{profile.referralCode}</Text>
            </View>
            <TouchableOpacity
              style={styles.shareBtn}
              onPress={handleShareInvite}
              activeOpacity={0.85}
            >
              <Text style={styles.shareBtnText}>Share Invite</Text>
              <Icon name="arrow-forward" size={14} color="#065F46" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Stats Row */}
        <View style={styles.statsGrid}>
          <View style={styles.statTile}>
            <Text style={styles.statNum}>{summary.totalInvites}</Text>
            <Text style={styles.statLabel}>Invites</Text>
          </View>
          <View style={styles.statTile}>
            <Text style={[styles.statNum, { color: '#D97706' }]}>{summary.pendingCount}</Text>
            <Text style={styles.statLabel}>Pending</Text>
          </View>
          <View style={styles.statTile}>
            <Text style={[styles.statNum, { color: '#059669' }]}>{summary.rewardedCount}</Text>
            <Text style={styles.statLabel}>Rewarded</Text>
          </View>
          <View style={styles.statTile}>
            <Text style={[styles.statNum, { color: '#065F46' }]}>{summary.totalPointsEarned}</Text>
            <Text style={styles.statLabel}>Pts Earned</Text>
          </View>
        </View>

        {/* Apply a Friend's Code */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Have a Friend&apos;s Referral Code?</Text>
          {profile.appliedFriendCode ? (
            <View style={styles.appliedFriendBox}>
              <Icon name="checkmark-circle" size={18} color="#059669" />
              <Text style={styles.appliedFriendText}>
                Applied code <Text style={{ fontWeight: '900' }}>{profile.appliedFriendCode}</Text>. Complete your first ₹{REFERRAL_CONFIG.minEligibleOrderRupees}+ order to unlock {REFERRAL_CONFIG.refereeWelcomePoints} pts.
              </Text>
            </View>
          ) : (
            <View style={styles.applyRow}>
              <TextInput
                style={styles.codeInput}
                value={friendCodeInput}
                onChangeText={setFriendCodeInput}
                autoCapitalize="characters"
                placeholder="Enter code (e.g. QM-USER-1A2B)"
                placeholderTextColor="#94A3B8"
              />
              <TouchableOpacity
                style={styles.applyBtn}
                onPress={handleApplyFriendCode}
                activeOpacity={0.85}
              >
                <Text style={styles.applyBtnText}>Apply</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* How It Works */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>How It Works</Text>
          <View style={{ gap: 10, marginTop: 10 }}>
            {[
              { step: '1', title: 'Share your unique code', desc: 'Send your QuickMart referral code to friends & family.' },
              { step: '2', title: `Friend completes ₹${REFERRAL_CONFIG.minEligibleOrderRupees}+ order`, desc: 'Points qualify only after their first order is delivered.' },
              { step: '3', title: 'Both earn QuickMart Rewards', desc: `You earn ${REFERRAL_CONFIG.referrerRewardPoints} pts and your friend earns ${REFERRAL_CONFIG.refereeWelcomePoints} pts.` },
            ].map((s) => (
              <View key={s.step} style={styles.stepRow}>
                <View style={styles.stepBadge}>
                  <Text style={styles.stepBadgeText}>{s.step}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.stepTitle}>{s.title}</Text>
                  <Text style={styles.stepDesc}>{s.desc}</Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Referral History */}
        <View style={styles.card}>
          <View style={styles.cardHeaderSpread}>
            <Text style={styles.sectionTitle}>Referral History</Text>
            <Text style={styles.quotaText}>{summary.remainingQuota} left in quota</Text>
          </View>
          {records.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No referrals yet</Text>
              <Text style={styles.emptySub}>
                Tap Share Invite above to invite your first friend to QuickMart.
              </Text>
            </View>
          ) : (
            <View style={{ marginTop: 8 }}>
              {records.map((rec) => {
                const badge = getStatusBadge(rec.status);
                return (
                  <View key={rec.id} style={styles.historyRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.historyName}>{rec.refereeLabel}</Text>
                      <Text style={styles.historyMeta}>
                        {rec.createdAt.slice(0, 10)}
                        {rec.eligibleOrderId ? ` • Order #${rec.eligibleOrderId}` : ''}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.statusBadgeText, { color: badge.color }]}>
                          {badge.label}
                        </Text>
                      </View>
                      {rec.rewardPointsCredited > 0 && (
                        <Text style={styles.ptsEarned}>+{rec.rewardPointsCredited} pts</Text>
                      )}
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
            style={styles.cardHeaderSpread}
            onPress={() => setShowTerms((v) => !v)}
          >
            <Text style={styles.sectionTitle}>Referral Terms &amp; Conditions</Text>
            <Icon name={showTerms ? 'chevron-down' : 'chevron-forward'} size={16} color="#475569" />
          </TouchableOpacity>
          {showTerms && (
            <View style={{ marginTop: 8, gap: 6 }}>
              {REFERRAL_CONFIG.termsAndConditions.map((t, i) => (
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
  rewardsLinkBtn: {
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
  rewardsLinkText: { fontSize: 12, fontWeight: '800', color: '#059669' },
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
  heroCard: {
    backgroundColor: '#065F46',
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  heroEyebrow: { fontSize: 10.5, fontWeight: '800', color: '#A7F3D0', letterSpacing: 0.6 },
  heroTitle: { fontSize: 19, fontWeight: '900', color: '#FFFFFF', lineHeight: 24 },
  heroSub: { fontSize: 12, color: '#D1FAE5', lineHeight: 17 },
  codeBox: {
    marginTop: 6,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  codeLabel: { fontSize: 9.5, fontWeight: '700', color: '#A7F3D0', letterSpacing: 0.5 },
  codeValue: { fontSize: 17, fontWeight: '900', color: '#FFFFFF', letterSpacing: 1, marginTop: 2 },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    gap: 5,
  },
  shareBtnText: { fontSize: 12.5, fontWeight: '800', color: '#065F46' },
  statsGrid: { flexDirection: 'row', gap: 8 },
  statTile: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  statNum: { fontSize: 16, fontWeight: '900', color: '#0F172A' },
  statLabel: { fontSize: 10.5, fontWeight: '600', color: '#64748B', marginTop: 2 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  cardHeaderSpread: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  quotaText: { fontSize: 11, fontWeight: '700', color: '#64748B' },
  applyRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  codeInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  applyBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 18,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  appliedFriendBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
  },
  appliedFriendText: { flex: 1, fontSize: 12, color: '#065F46', lineHeight: 17 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepBadgeText: { fontSize: 12, fontWeight: '900', color: '#059669' },
  stepTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  stepDesc: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  emptyBox: { alignItems: 'center', paddingVertical: 14, gap: 4 },
  emptyTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  historyName: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  historyMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  statusBadgeText: { fontSize: 10.5, fontWeight: '800' },
  ptsEarned: { fontSize: 12, fontWeight: '900', color: '#059669' },
  termLine: { fontSize: 11.5, color: '#475569', lineHeight: 17 },
});
