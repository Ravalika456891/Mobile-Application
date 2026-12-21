import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  Alert,
  StyleSheet,
} from 'react-native';
import {
  DeliveryAssignmentItem,
  DeliveryEarningRecord,
  DeliveryIssueCategory,
  DeliveryPartnerProfile,
  DeliverySettlementRecord,
  PartnerNotification,
} from '../types';
import {
  DELIVERY_ISSUE_CATEGORIES,
  logoutDeliveryPartner,
  reportDeliveryIssue,
  togglePartnerAvailability,
} from '../services/partnerService';

/* ========================== 8. EARNINGS SCREEN ========================== */
export const EarningsScreen: React.FC<{
  earnings: DeliveryEarningRecord[];
  settlements: DeliverySettlementRecord[];
}> = ({ earnings, settlements }) => {
  const now = Date.now();
  const todayStr = new Date().toISOString().slice(0, 10);
  const daily = earnings
    .filter((e) => (e.createdAt || '').startsWith(todayStr))
    .reduce((s, e) => s + e.totalEarning, 0);
  const weekly = earnings
    .filter((e) => Date.parse(e.createdAt || '') >= now - 7 * 86400_000)
    .reduce((s, e) => s + e.totalEarning, 0);
  const monthly = earnings
    .filter((e) => Date.parse(e.createdAt || '') >= now - 30 * 86400_000)
    .reduce((s, e) => s + e.totalEarning, 0);
  const incentives = earnings.reduce((s, e) => s + e.incentive, 0);
  const pendingSettlement = earnings
    .filter((e) => e.settlementStatus === 'Pending')
    .reduce((s, e) => s + e.totalEarning, 0);

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.card}>
        <Text style={styles.h2}>Partner Earnings</Text>
        <Text style={styles.note}>
          Calculated strictly by trusted backend rules. COD cash collections are tracked separately and never counted as earnings.
        </Text>
        <View style={styles.rowSpread}><Text style={styles.sub}>Today</Text><Text style={styles.val}>₹{daily}</Text></View>
        <View style={styles.rowSpread}><Text style={styles.sub}>Last 7 Days</Text><Text style={styles.val}>₹{weekly}</Text></View>
        <View style={styles.rowSpread}><Text style={styles.sub}>Last 30 Days</Text><Text style={styles.val}>₹{monthly}</Text></View>
        <View style={styles.rowSpread}><Text style={styles.sub}>Incentives</Text><Text style={styles.val}>₹{incentives}</Text></View>
        <View style={styles.rowSpread}><Text style={styles.sub}>Pending Settlement</Text><Text style={[styles.val, { color: '#D97706' }]}>₹{pendingSettlement}</Text></View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Completed Settlements ({settlements.length})</Text>
        {settlements.length === 0 ? (
          <Text style={styles.empty}>No payouts settled yet.</Text>
        ) : (
          settlements.map((st) => (
            <View key={st.settlementId} style={styles.listRow}>
              <Text style={styles.bold}>₹{st.amount} — {st.status}</Text>
              <Text style={styles.sub}>Ref: {st.reference || st.settlementId}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
};

/* ========================== 9. DELIVERY HISTORY ========================== */
export const DeliveryHistoryScreen: React.FC<{
  assignments: DeliveryAssignmentItem[];
}> = ({ assignments }) => {
  const history = assignments.filter((a) =>
    ['Delivered', 'Delivery Failed', 'Returned to Store'].includes(a.deliveryStatus)
  );
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.h2}>Delivery History ({history.length})</Text>
      <Text style={styles.note}>
        Customer phone numbers and exact street addresses are removed from completed records for privacy.
      </Text>
      {history.length === 0 ? (
        <View style={styles.card}><Text style={styles.empty}>No completed deliveries yet.</Text></View>
      ) : (
        history.map((h) => (
          <View key={h.assignmentId} style={styles.card}>
            <View style={styles.rowSpread}>
              <Text style={styles.bold}>Order #{h.orderId}</Text>
              <Text style={styles.badge}>{h.deliveryStatus}</Text>
            </View>
            <Text style={styles.sub}>COD Status: {h.codCollectionStatus} • Area PIN: {h.deliveryPin || 'N/A'}</Text>
            <Text style={styles.val}>Partner Earning: ₹{h.earningAmount ?? 0}</Text>
          </View>
        ))
      )}
    </ScrollView>
  );
};

/* ========================== 10. NOTIFICATIONS ========================== */
export const NotificationsScreen: React.FC<{
  notifications: PartnerNotification[];
}> = ({ notifications }) => (
  <ScrollView contentContainerStyle={styles.pad}>
    <Text style={styles.h2}>Partner Notifications ({notifications.length})</Text>
    {notifications.length === 0 ? (
      <View style={styles.card}><Text style={styles.empty}>No notifications yet.</Text></View>
    ) : (
      notifications.map((n) => (
        <View key={n.notificationId} style={styles.card}>
          <Text style={styles.bold}>{n.title}</Text>
          <Text style={styles.sub}>{n.body}</Text>
        </View>
      ))
    )}
  </ScrollView>
);

/* ========================== 11. PROFILE SCREEN ========================== */
export const ProfileScreen: React.FC<{
  profile: DeliveryPartnerProfile;
  onOpenSupport: () => void;
}> = ({ profile, onOpenSupport }) => (
  <ScrollView contentContainerStyle={styles.pad}>
    <View style={styles.card}>
      <Text style={styles.h2}>{profile.name}</Text>
      <Text style={styles.sub}>{profile.email}</Text>
      <Text style={styles.sub}>Contact: {profile.approvedContact}</Text>
      <Text style={styles.sub}>
        Vehicle: {profile.vehicleType || '2-Wheeler'} {profile.vehicleNumber || ''}
      </Text>
      <Text style={styles.badge}>Approval: {profile.approvalStatus}</Text>

      <View style={[styles.rowSpread, { marginTop: 12 }]}>
        <Text style={styles.bold}>Online Availability</Text>
        <Switch
          value={profile.isAvailable}
          onValueChange={(v) => togglePartnerAvailability(profile.partnerId, v)}
        />
      </View>

      <TouchableOpacity style={[styles.outlineBtn, { marginTop: 12 }]} onPress={onOpenSupport}>
        <Text style={styles.outlineBtnText}>Help & Report Delivery Issue</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.dangerBtn, { marginTop: 10 }]}
        onPress={() =>
          Alert.alert('Logout', 'Sign out of QuickMart Partner?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Logout', style: 'destructive', onPress: logoutDeliveryPartner },
          ])
        }
      >
        <Text style={styles.dangerBtnText}>Logout</Text>
      </TouchableOpacity>
    </View>
  </ScrollView>
);

/* ========================== 12. HELP & SUPPORT ========================== */
export const SupportScreen: React.FC<{
  partnerId: string;
  activeOrderId?: string;
}> = ({ partnerId, activeOrderId }) => {
  const [category, setCategory] = useState<DeliveryIssueCategory>('Customer unavailable');
  const [orderId, setOrderId] = useState(activeOrderId || '');
  const [desc, setDesc] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!orderId.trim() || desc.trim().length < 5) {
      Alert.alert('Required', 'Enter the Order ID and at least 5 characters describing the issue.');
      return;
    }
    setSubmitting(true);
    try {
      const id = await reportDeliveryIssue({
        partnerId,
        orderId: orderId.trim(),
        category,
        description: desc,
      });
      setDesc('');
      Alert.alert('Issue Reported', `Support ticket #${id} submitted for administrator review.`);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Unable to submit issue.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.card}>
        <Text style={styles.h2}>Delivery Issue Reporting</Text>
        <View style={styles.chipsWrap}>
          {DELIVERY_ISSUE_CATEGORIES.map((c) => (
            <TouchableOpacity
              key={c}
              style={[styles.chip, category === c && styles.chipActive]}
              onPress={() => setCategory(c)}
            >
              <Text style={[styles.chipText, category === c && styles.chipTextActive]}>{c}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TextInput
          style={styles.input}
          placeholder="Order ID (e.g. QM-...)"
          value={orderId}
          onChangeText={setOrderId}
        />
        <TextInput
          style={[styles.input, { height: 86, textAlignVertical: 'top', paddingTop: 10 }]}
          multiline
          placeholder="Describe the delivery issue..."
          value={desc}
          onChangeText={setDesc}
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={handleSubmit} disabled={submitting}>
          <Text style={styles.primaryBtnText}>{submitting ? 'Submitting...' : 'Submit Issue'}</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  pad: { padding: 16, paddingBottom: 90, gap: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 8,
  },
  h2: { fontSize: 17, fontWeight: '900', color: '#111827' },
  sectionTitle: { fontSize: 13.5, fontWeight: '800', color: '#111827' },
  sub: { fontSize: 12, color: '#4B5563' },
  bold: { fontSize: 13, fontWeight: '800', color: '#111827' },
  val: { fontSize: 14, fontWeight: '900', color: '#059669' },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#ECFDF5',
    color: '#065F46',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  note: { fontSize: 11, color: '#6B7280', fontStyle: 'italic' },
  empty: { fontSize: 12.5, color: '#6B7280', textAlign: 'center', paddingVertical: 12 },
  rowSpread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  listRow: { borderTopWidth: 1, borderTopColor: '#F3F4F6', paddingTop: 8 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
  },
  chipActive: { backgroundColor: '#ECFDF5', borderColor: '#059669' },
  chipText: { fontSize: 11, fontWeight: '600', color: '#4B5563' },
  chipTextActive: { color: '#065F46', fontWeight: '800' },
  input: {
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 13,
    backgroundColor: '#F9FAFB',
  },
  primaryBtn: {
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  outlineBtn: {
    borderWidth: 1.2,
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  outlineBtnText: { color: '#065F46', fontSize: 13, fontWeight: '800' },
  dangerBtn: {
    borderWidth: 1.2,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  dangerBtnText: { color: '#DC2626', fontSize: 13, fontWeight: '800' },
});
