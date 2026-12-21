import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { formatPaise } from '../services/billingService';
import {
  getMembershipDB,
  getMonthlyPlanPrefsDB,
  getRewardLedgerDB,
} from '../services/database';
import {
  computeMonthlySavingsReport,
  MonthlySavingsReport,
  SpendingTimeframe,
} from '../services/savingsAndAlertsService';

export const SpendingSavingsScreen: React.FC = () => {
  const { currentUser, ordersList, setActiveTab } = useApp();
  const customerKey = currentUser?.uid || String(currentUser?.id || 'guest');

  const [loading, setLoading] = useState(true);
  const [timeframe, setTimeframe] = useState<SpendingTimeframe>('monthly');
  const [report, setReport] = useState<MonthlySavingsReport | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    Promise.all([
      getRewardLedgerDB(customerKey),
      getMembershipDB(customerKey),
      getMonthlyPlanPrefsDB(customerKey),
    ])
      .then(([rewardTxs, membership, planPref]) => {
        if (!mounted) return;
        const computed = computeMonthlySavingsReport({
          orders: ordersList,
          rewardTransactions: rewardTxs,
          membership,
          monthlyBudgetRupees: planPref.monthlyBudgetRupees,
          timeframe,
        });
        setReport(computed);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [customerKey, ordersList, timeframe]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => setActiveTab('profile')}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={20} color="#065F46" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>My Spending &amp; Savings</Text>
          <Text style={styles.headerSubtitle}>
            Verified monthly expenses, discounts &amp; budget status
          </Text>
        </View>
        <TouchableOpacity
          style={styles.plannerChip}
          onPress={() => setActiveTab('budget')}
          activeOpacity={0.8}
        >
          <Text style={styles.plannerChipText}>Planner</Text>
        </TouchableOpacity>
      </View>

      {loading || !report ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#059669" />
          <Text style={styles.loadingText}>Calculating verified savings report...</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Daily / Weekly / Monthly Timeframe Toggle */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['daily', 'weekly', 'monthly'] as SpendingTimeframe[]).map((tf) => {
              const active = timeframe === tf;
              return (
                <TouchableOpacity
                  key={tf}
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: 10,
                    backgroundColor: active ? '#059669' : '#FFFFFF',
                    borderWidth: 1,
                    borderColor: active ? '#059669' : '#CBD5E1',
                    alignItems: 'center',
                  }}
                  onPress={() => setTimeframe(tf)}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: active ? '#FFFFFF' : '#334155',
                      textTransform: 'capitalize',
                    }}
                  >
                    {tf}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Spending & Savings Banner */}
          <View style={styles.heroCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.heroMonth}>{report.monthLabel} Overview</Text>
              <View style={styles.ordersPill}>
                <Text style={styles.ordersPillText}>
                  {report.validOrderCount} Valid Order{report.validOrderCount === 1 ? '' : 's'}
                </Text>
              </View>
            </View>

            <View style={styles.heroStatsRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.heroCaption}>
                  {timeframe === 'daily' ? 'Today Spend' : timeframe === 'weekly' ? 'Weekly Spend' : 'Monthly Spend'}
                </Text>
                <Text style={styles.heroAmount}>{formatPaise(report.grossSpentPaise)}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={styles.heroCaption}>Total Saved</Text>
                <Text style={[styles.heroAmount, { color: '#D1FAE5' }]}>
                  {formatPaise(report.totalCombinedSavingsPaise)}
                </Text>
              </View>
              <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text style={styles.heroCaption}>
                  {report.remainingMonthlyBudgetPaise < 0 ? 'Over Budget' : 'Budget Left'}
                </Text>
                <Text
                  style={[
                    styles.heroAmount,
                    { color: report.remainingMonthlyBudgetPaise < 0 ? '#FECACA' : '#FFFFFF' },
                  ]}
                >
                  {formatPaise(Math.abs(report.remainingMonthlyBudgetPaise))}
                </Text>
              </View>
            </View>

            <Text style={styles.adjustmentNote}>
              {report.adjustmentNotice} Pending reward points are excluded until settled.
            </Text>
          </View>

          {/* Savings Breakdown */}
          <View style={styles.card}>
            <View style={styles.sectionHeaderRow}>
              <Icon name="sparkles" size={16} color="#059669" />
              <Text style={styles.sectionTitle}>Verified Savings Breakdown</Text>
            </View>
            {[
              {
                label: 'Product MRP Discounts',
                amount: report.productMrpDiscountPaise,
                icon: 'gift',
              },
              {
                label: 'Applied Coupon Savings',
                amount: report.appliedCouponSavingsPaise,
                icon: 'ticket-outline',
              },
              {
                label: 'Redeemed Reward Points Value',
                amount: report.redeemedRewardSavingsPaise,
                icon: 'star',
              },
              {
                label: 'Verified Free Delivery Savings',
                amount: report.verifiedDeliverySavingsPaise,
                icon: 'bicycle',
              },
            ].map((row, idx) => (
              <View key={idx} style={styles.metricRow}>
                <View style={styles.rowGap}>
                  <Icon name={row.icon} size={15} color="#059669" />
                  <Text style={styles.metricLabel}>{row.label}</Text>
                </View>
                <Text style={styles.metricValue}>{formatPaise(row.amount)}</Text>
              </View>
            ))}
          </View>

          {/* Category-wise Spend */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              Category-Wise {timeframe === 'daily' ? 'Daily' : timeframe === 'weekly' ? 'Weekly' : 'Monthly'} Spend
            </Text>
            {report.categoryExpenses.length === 0 ? (
              <Text style={styles.emptyNote}>
                No completed purchases recorded yet for {report.monthLabel}.
              </Text>
            ) : (
              report.categoryExpenses.map((cat) => (
                <View key={cat.category} style={styles.catRow}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.catName}>
                      {cat.category.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                    </Text>
                    <Text style={styles.catAmount}>
                      {formatPaise(cat.amountPaise)} ({cat.percent}%)
                    </Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${Math.min(100, Math.max(4, cat.percent))}%` as any },
                      ]}
                    />
                  </View>
                </View>
              ))
            )}
          </View>

          {/* Historical Spending Comparison */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>3-Month Spending Comparison</Text>
            {report.historicalMonths.map((m) => (
              <View key={m.monthKey} style={styles.metricRow}>
                <View>
                  <Text style={styles.metricLabel}>{m.label}</Text>
                  <Text style={styles.subMeta}>{m.orderCount} completed order(s)</Text>
                </View>
                <Text style={styles.histAmount}>{formatPaise(m.spentPaise)}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F6F9' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? 42 : 52,
    paddingBottom: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '800', color: '#064E3B' },
  headerSubtitle: { fontSize: 11.5, color: '#64748B' },
  plannerChip: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  plannerChipText: { fontSize: 11.5, fontWeight: '800', color: '#065F46' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { fontSize: 12.5, color: '#64748B' },
  scrollContent: { padding: 14, paddingBottom: 32, gap: 12 },
  heroCard: {
    backgroundColor: '#065F46',
    borderRadius: 16,
    padding: 15,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  heroMonth: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  ordersPill: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
  },
  ordersPillText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  heroStatsRow: { flexDirection: 'row', alignItems: 'center' },
  heroCaption: { fontSize: 11, color: '#A7F3D0' },
  heroAmount: { fontSize: 16, fontWeight: '900', color: '#FFFFFF', marginTop: 2 },
  adjustmentNote: { fontSize: 11, color: '#D1FAE5', opacity: 0.9 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  metricLabel: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  metricValue: { fontSize: 13, fontWeight: '800', color: '#059669' },
  histAmount: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  subMeta: { fontSize: 11, color: '#64748B' },
  emptyNote: { fontSize: 12, color: '#64748B', fontStyle: 'italic' },
  catRow: { gap: 4, paddingTop: 4 },
  catName: { fontSize: 12, fontWeight: '700', color: '#334155' },
  catAmount: { fontSize: 12, fontWeight: '800', color: '#065F46' },
  barTrack: {
    height: 7,
    backgroundColor: '#E2E8F0',
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: '#059669', borderRadius: 999 },
});
