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
  ActivityIndicator,
} from 'react-native';
import {
  CodCollectionRecord,
  DeliveryAssignmentItem,
  DeliveryEarningRecord,
  DeliveryPartnerProfile,
  DeliveryWorkflowStatus,
  PartnerNotification,
  PartnerScreenKey,
} from '../types';
import {
  callPartnerBackend,
  captureForegroundPartnerLocation,
  openExternalMapsNavigation,
  togglePartnerAvailability,
} from '../services/partnerService';

const WORKFLOW_NEXT_STEP: Partial<Record<DeliveryWorkflowStatus, DeliveryWorkflowStatus>> = {
  Accepted: 'Arrived at Store',
  'Arrived at Store': 'Picked Up',
  'Picked Up': 'Out for Delivery',
  'Out for Delivery': 'Arrived at Customer Location',
};

/* ========================== 2. DASHBOARD SCREEN ========================== */
export const DashboardScreen: React.FC<{
  profile: DeliveryPartnerProfile;
  assignments: DeliveryAssignmentItem[];
  earnings: DeliveryEarningRecord[];
  codCollections: CodCollectionRecord[];
  notifications: PartnerNotification[];
  onNavigate: (screen: PartnerScreenKey, assignment?: DeliveryAssignmentItem) => void;
}> = ({ profile, assignments, earnings, codCollections, notifications, onNavigate }) => {
  const assignedCount = assignments.filter((a) => a.deliveryStatus === 'Assigned').length;
  const activeList = assignments.filter((a) =>
    ['Accepted', 'Arrived at Store', 'Picked Up', 'Out for Delivery', 'Arrived at Customer Location'].includes(
      a.deliveryStatus
    )
  );
  const completedCount = assignments.filter((a) => a.deliveryStatus === 'Delivered').length;
  const pendingCount = assignedCount + activeList.length;

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayEarnings = earnings
    .filter((e) => (e.createdAt || '').startsWith(todayPrefix))
    .reduce((s, e) => s + e.totalEarning, 0);

  const outstandingCod = assignments
    .filter(
      (a) =>
        a.codAmountToCollect > 0 &&
        a.codCollectionStatus !== 'Reconciled' &&
        a.deliveryStatus !== 'Returned to Store'
    )
    .reduce((s, a) => s + a.codAmountToCollect, 0);

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.availCard}>
        <View>
          <Text style={styles.h2}>Welcome, {profile.name}</Text>
          <Text style={styles.sub}>
            Status: {profile.isAvailable ? 'ONLINE (Ready for Orders)' : 'OFFLINE'}
          </Text>
        </View>
        <Switch
          value={profile.isAvailable}
          onValueChange={(v) => togglePartnerAvailability(profile.partnerId, v)}
          trackColor={{ false: '#D1D5DB', true: '#A7F3D0' }}
          thumbColor={profile.isAvailable ? '#059669' : '#9CA3AF'}
        />
      </View>

      <View style={styles.grid}>
        <TouchableOpacity style={styles.kpiCard} onPress={() => onNavigate('assigned')}>
          <Text style={styles.kpiLabel}>Assigned Orders</Text>
          <Text style={styles.kpiVal}>{assignedCount}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.kpiCard}
          onPress={() => onNavigate('active_delivery', activeList[0])}
        >
          <Text style={styles.kpiLabel}>Active Deliveries</Text>
          <Text style={styles.kpiVal}>{activeList.length}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.kpiCard} onPress={() => onNavigate('history')}>
          <Text style={styles.kpiLabel}>Completed</Text>
          <Text style={styles.kpiVal}>{completedCount}</Text>
        </TouchableOpacity>
        <View style={styles.kpiCard}>
          <Text style={styles.kpiLabel}>Pending</Text>
          <Text style={styles.kpiVal}>{pendingCount}</Text>
        </View>
        <TouchableOpacity style={styles.kpiCard} onPress={() => onNavigate('earnings')}>
          <Text style={styles.kpiLabel}>Today's Earnings</Text>
          <Text style={[styles.kpiVal, { color: '#059669' }]}>₹{todayEarnings}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.kpiCard} onPress={() => onNavigate('cod_collection')}>
          <Text style={styles.kpiLabel}>Outstanding COD</Text>
          <Text style={[styles.kpiVal, { color: '#D97706' }]}>₹{outstandingCod}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <View style={styles.rowSpread}>
          <Text style={styles.sectionTitle}>Recent Notifications ({notifications.length})</Text>
          <TouchableOpacity onPress={() => onNavigate('notifications')}>
            <Text style={styles.link}>View All</Text>
          </TouchableOpacity>
        </View>
        {notifications.length === 0 ? (
          <Text style={styles.empty}>No notifications yet. Live alerts appear automatically.</Text>
        ) : (
          notifications.slice(0, 3).map((n) => (
            <View key={n.notificationId} style={styles.listRow}>
              <Text style={styles.bold}>{n.title}</Text>
              <Text style={styles.sub}>{n.body}</Text>
            </View>
          ))
        )}
      </View>

      <Text style={styles.disclaimer}>
        All metrics reflect real authorized Firebase records (COD collections reported:{' '}
        {codCollections.length}).
      </Text>
    </ScrollView>
  );
};

/* ========================== 3. ASSIGNED ORDERS ========================== */
export const AssignedOrdersScreen: React.FC<{
  assignments: DeliveryAssignmentItem[];
  onSelectOrder: (a: DeliveryAssignmentItem) => void;
}> = ({ assignments, onSelectOrder }) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const pending = assignments.filter((a) => a.deliveryStatus === 'Assigned');

  const respond = (item: DeliveryAssignmentItem, accept: boolean) => {
    Alert.alert(
      accept ? 'Accept Assignment' : 'Reject Assignment',
      `${accept ? 'Accept' : 'Decline'} delivery for Order #${item.orderId}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: accept ? 'Accept' : 'Reject',
          style: accept ? 'default' : 'destructive',
          onPress: async () => {
            setBusyId(item.assignmentId);
            try {
              await callPartnerBackend('partnerRespondToAssignment', {
                assignmentId: item.assignmentId,
                accept,
              });
            } catch (e: any) {
              Alert.alert('Assignment Error', e?.message || 'Could not update assignment.');
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <Text style={styles.h2}>Assigned Orders ({pending.length})</Text>
      {pending.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.empty}>No pending order assignments right now.</Text>
        </View>
      ) : (
        pending.map((item) => (
          <View key={item.assignmentId} style={styles.card}>
            <View style={styles.rowSpread}>
              <Text style={styles.bold}>Order #{item.orderId}</Text>
              <Text style={styles.badge}>COD ₹{item.codAmountToCollect}</Text>
            </View>
            <Text style={styles.sub}>Pickup: {item.pickupStoreName} — {item.pickupAddress}</Text>
            <Text style={styles.sub}>Drop: {item.deliveryAddress || `PIN ${item.deliveryPin}`}</Text>
            {item.deliveryInstructions ? (
              <Text style={styles.note}>Instructions: {item.deliveryInstructions}</Text>
            ) : null}
            <View style={styles.btnRow}>
              <TouchableOpacity style={styles.outlineBtn} onPress={() => onSelectOrder(item)}>
                <Text style={styles.outlineBtnText}>Details</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.dangerBtn}
                disabled={busyId === item.assignmentId}
                onPress={() => respond(item, false)}
              >
                <Text style={styles.dangerBtnText}>Reject</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                disabled={busyId === item.assignmentId}
                onPress={() => respond(item, true)}
              >
                {busyId === item.assignmentId ? (
                  <ActivityIndicator color="#FFF" size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>Accept</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
};

/* ========================== 4. ORDER DETAILS ========================== */
export const OrderDetailsScreen: React.FC<{
  assignment: DeliveryAssignmentItem | null;
  onStartActive: () => void;
}> = ({ assignment, onStartActive }) => {
  if (!assignment) {
    return (
      <View style={styles.pad}>
        <Text style={styles.empty}>Select an assigned order to view details.</Text>
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.card}>
        <Text style={styles.h2}>Order #{assignment.orderId}</Text>
        <Text style={styles.sub}>Status: {assignment.deliveryStatus}</Text>
        <Text style={styles.sectionTitle}>Pickup Location</Text>
        <Text style={styles.sub}>{assignment.pickupStoreName} — {assignment.pickupAddress}</Text>
        <Text style={styles.sectionTitle}>Customer Delivery Location</Text>
        <Text style={styles.sub}>{assignment.customerName} ({assignment.customerPhone || 'Hidden'})</Text>
        <Text style={styles.sub}>{assignment.deliveryAddress}</Text>
        {assignment.deliveryInstructions ? (
          <Text style={styles.note}>Instructions: {assignment.deliveryInstructions}</Text>
        ) : null}
        <Text style={styles.sectionTitle}>Items ({assignment.itemsSummary.length})</Text>
        {assignment.itemsSummary.map((it, idx) => (
          <Text key={idx} style={styles.sub}>
            • {it.productName} ({it.unit}) × {it.quantity}
          </Text>
        ))}
        <Text style={styles.bold}>
          COD Amount to Collect: ₹{assignment.codAmountToCollect}
        </Text>
        <TouchableOpacity style={[styles.primaryBtn, { marginTop: 14 }]} onPress={onStartActive}>
          <Text style={styles.primaryBtnText}>Open Active Delivery Workflow</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

/* ========================== 5. ACTIVE DELIVERY & GPS ========================== */
export const ActiveDeliveryScreen: React.FC<{
  assignment: DeliveryAssignmentItem | null;
  onGoConfirm: (a: DeliveryAssignmentItem) => void;
  onGoCod: (a: DeliveryAssignmentItem) => void;
}> = ({ assignment, onGoConfirm, onGoCod }) => {
  const [busy, setBusy] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string>('Foreground GPS not shared yet.');

  if (!assignment) {
    return (
      <View style={styles.pad}>
        <View style={styles.card}>
          <Text style={styles.empty}>No active delivery in progress.</Text>
        </View>
      </View>
    );
  }

  const nextStep = WORKFLOW_NEXT_STEP[assignment.deliveryStatus];

  const handleAdvance = async (status: DeliveryWorkflowStatus) => {
    setBusy(true);
    try {
      await callPartnerBackend('partnerTransitionDeliveryStatus', {
        assignmentId: assignment.assignmentId,
        nextStatus: status,
      });
    } catch (e: any) {
      Alert.alert('Status Update Failed', e?.message || 'Transition blocked by backend.');
    } finally {
      setBusy(false);
    }
  };

  const handleShareForegroundGps = async () => {
    setBusy(true);
    const pos = await captureForegroundPartnerLocation();
    if (!pos.success || pos.latitude === undefined || pos.longitude === undefined) {
      setGpsStatus(pos.error || 'GPS unavailable — use manual address navigation.');
      setBusy(false);
      return;
    }
    try {
      await callPartnerBackend('partnerPublishLocation', {
        assignmentId: assignment.assignmentId,
        latitude: pos.latitude,
        longitude: pos.longitude,
      });
      setGpsStatus(
        `Real GPS shared (${pos.latitude.toFixed(4)}, ${pos.longitude.toFixed(4)}) — auto-stops on completion.`
      );
    } catch (e: any) {
      setGpsStatus(e?.message || 'Unable to publish location.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.card}>
        <Text style={styles.h2}>Active Delivery #{assignment.orderId}</Text>
        <Text style={styles.badge}>Current Status: {assignment.deliveryStatus}</Text>
        <Text style={styles.sub}>Pickup: {assignment.pickupAddress}</Text>
        <Text style={styles.sub}>Customer: {assignment.deliveryAddress}</Text>

        <View style={styles.btnRow}>
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={() => openExternalMapsNavigation(assignment.pickupAddress)}
          >
            <Text style={styles.outlineBtnText}>Navigate to Store</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={() => openExternalMapsNavigation(assignment.deliveryAddress || '')}
          >
            <Text style={styles.outlineBtnText}>Navigate to Customer</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={[styles.outlineBtn, { marginTop: 10 }]} onPress={handleShareForegroundGps}>
          <Text style={styles.outlineBtnText}>Update Live Foreground GPS</Text>
        </TouchableOpacity>
        <Text style={styles.note}>{gpsStatus}</Text>

        {nextStep && (
          <TouchableOpacity
            style={[styles.primaryBtn, { marginTop: 14 }]}
            disabled={busy}
            onPress={() => handleAdvance(nextStep)}
          >
            <Text style={styles.primaryBtnText}>Mark as "{nextStep}"</Text>
          </TouchableOpacity>
        )}

        {assignment.deliveryStatus === 'Arrived at Customer Location' && (
          <View style={styles.btnRow}>
            {assignment.codAmountToCollect > 0 && (
              <TouchableOpacity style={styles.outlineBtn} onPress={() => onGoCod(assignment)}>
                <Text style={styles.outlineBtnText}>Report COD ₹{assignment.codAmountToCollect}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.primaryBtn} onPress={() => onGoConfirm(assignment)}>
              <Text style={styles.primaryBtnText}>Enter Delivery Code</Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          style={[styles.dangerBtn, { marginTop: 12 }]}
          onPress={() =>
            Alert.alert('Delivery Failed', 'Mark this delivery as Failed?', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Mark Failed', style: 'destructive', onPress: () => handleAdvance('Delivery Failed') },
            ])
          }
        >
          <Text style={styles.dangerBtnText}>Report Delivery Failed</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

/* ========================== 6. DELIVERY CONFIRMATION ========================== */
export const DeliveryConfirmationScreen: React.FC<{
  assignment: DeliveryAssignmentItem | null;
  onSuccess: () => void;
}> = ({ assignment, onSuccess }) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  if (!assignment) {
    return (
      <View style={styles.pad}>
        <Text style={styles.empty}>No active delivery selected for confirmation.</Text>
      </View>
    );
  }

  const handleVerify = async () => {
    if (!/^\d{6}$/.test(code.trim())) {
      Alert.alert('Invalid Code', 'Enter the 6-digit delivery code provided by the customer.');
      return;
    }
    setBusy(true);
    try {
      await callPartnerBackend('partnerVerifyDeliveryCode', {
        assignmentId: assignment.assignmentId,
        providedCode: code.trim(),
      });
      Alert.alert('Delivery Confirmed', `Order #${assignment.orderId} marked Delivered!`);
      setCode('');
      onSuccess();
    } catch (e: any) {
      Alert.alert('Verification Failed', e?.message || 'Invalid or expired delivery code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.pad}>
      <View style={styles.card}>
        <Text style={styles.h2}>Confirm Delivery #{assignment.orderId}</Text>
        <Text style={styles.sub}>
          Ask the customer for their 6-digit QuickMart Delivery Verification Code (not an SMS OTP).
        </Text>
        <TextInput
          style={styles.codeInput}
          keyboardType="numeric"
          maxLength={6}
          placeholder="6-digit code"
          value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={handleVerify} disabled={busy}>
          <Text style={styles.primaryBtnText}>
            {busy ? 'Verifying on Backend...' : 'Verify Code & Complete Delivery'}
          </Text>
        </TouchableOpacity>
        <Text style={styles.note}>
          If verification fails after attempt limits, contact Admin Support for the authorized exception workflow.
        </Text>
      </View>
    </View>
  );
};

/* ========================== 7. COD COLLECTION SCREEN ========================== */
export const CodCollectionScreen: React.FC<{
  assignments: DeliveryAssignmentItem[];
  collections: CodCollectionRecord[];
}> = ({ assignments, collections }) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const codDue = assignments.filter(
    (a) => a.codAmountToCollect > 0 && a.codCollectionStatus === 'Pending'
  );
  const outstandingBalance = collections
    .filter((c) => c.status === 'Reported_Pending_Reconciliation')
    .reduce((s, c) => s + c.reportedAmount, 0);

  const handleReport = (item: DeliveryAssignmentItem) => {
    Alert.alert(
      'Report COD Collection',
      `Confirm you collected ₹${item.codAmountToCollect} cash for Order #${item.orderId}? An administrator must reconcile this cash before the order is marked Paid.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Report Cash Collected',
          onPress: async () => {
            setBusyId(item.orderId);
            try {
              await callPartnerBackend('partnerReportCodCollection', {
                orderId: item.orderId,
                reportedAmount: item.codAmountToCollect,
              });
            } catch (e: any) {
              Alert.alert('COD Error', e?.message || 'Unable to report COD collection.');
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.pad}>
      <View style={styles.card}>
        <Text style={styles.h2}>Cash on Delivery (COD)</Text>
        <Text style={styles.sub}>
          Outstanding cash awaiting admin reconciliation: ₹{outstandingBalance}
        </Text>
        <Text style={styles.note}>
          Razorpay & online payments remain postponed. COD cash is never counted as partner earnings.
        </Text>
      </View>

      {codDue.map((item) => (
        <View key={item.orderId} style={styles.card}>
          <Text style={styles.bold}>Order #{item.orderId} — Collect ₹{item.codAmountToCollect}</Text>
          <TouchableOpacity
            style={[styles.primaryBtn, { marginTop: 10 }]}
            disabled={busyId === item.orderId}
            onPress={() => handleReport(item)}
          >
            <Text style={styles.primaryBtnText}>Report ₹{item.codAmountToCollect} Collected</Text>
          </TouchableOpacity>
        </View>
      ))}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Collection History ({collections.length})</Text>
        {collections.length === 0 ? (
          <Text style={styles.empty}>No COD collections reported yet.</Text>
        ) : (
          collections.map((c) => (
            <View key={c.collectionId} style={styles.listRow}>
              <Text style={styles.bold}>Order #{c.orderId} — ₹{c.reportedAmount}</Text>
              <Text style={styles.sub}>Status: {c.status}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  pad: { padding: 16, paddingBottom: 90, gap: 12 },
  availCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpiCard: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  kpiLabel: { fontSize: 11, fontWeight: '700', color: '#6B7280' },
  kpiVal: { fontSize: 20, fontWeight: '900', color: '#111827', marginTop: 4 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 6,
  },
  h2: { fontSize: 17, fontWeight: '900', color: '#111827' },
  sectionTitle: { fontSize: 13.5, fontWeight: '800', color: '#111827', marginTop: 8 },
  sub: { fontSize: 12, color: '#4B5563' },
  bold: { fontSize: 13, fontWeight: '800', color: '#111827' },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#ECFDF5',
    color: '#065F46',
    fontWeight: '800',
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  note: { fontSize: 11, color: '#6B7280', fontStyle: 'italic', marginTop: 4 },
  empty: { fontSize: 12.5, color: '#6B7280', textAlign: 'center', paddingVertical: 14 },
  rowSpread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { fontSize: 12, fontWeight: '800', color: '#059669' },
  listRow: { borderTopWidth: 1, borderTopColor: '#F3F4F6', paddingTop: 8, marginTop: 6 },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  primaryBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 11,
    borderRadius: 11,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  outlineBtn: {
    flex: 1,
    borderWidth: 1.2,
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: 'center',
  },
  outlineBtnText: { color: '#065F46', fontSize: 12, fontWeight: '800' },
  dangerBtn: {
    flex: 1,
    borderWidth: 1.2,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: 'center',
  },
  dangerBtnText: { color: '#DC2626', fontSize: 12, fontWeight: '800' },
  codeInput: {
    borderWidth: 1.5,
    borderColor: '#10B981',
    borderRadius: 12,
    height: 52,
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 8,
    marginVertical: 10,
    backgroundColor: '#F9FAFB',
  },
  disclaimer: { fontSize: 11, color: '#6B7280', textAlign: 'center', marginTop: 4 },
});
