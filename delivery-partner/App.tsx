import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  StatusBar,
  ActivityIndicator,
} from 'react-native';
import { onAuthStateChanged } from '@react-native-firebase/auth';
import { getPartnerAuth } from './src/services/firebase';
import {
  logoutDeliveryPartner,
  subscribePartnerData,
} from './src/services/partnerService';
import {
  CodCollectionRecord,
  DeliveryAssignmentItem,
  DeliveryEarningRecord,
  DeliveryPartnerProfile,
  DeliverySettlementRecord,
  PartnerNotification,
  PartnerScreenKey,
} from './src/types';
import { LoginScreen } from './src/screens/LoginScreen';
import {
  ActiveDeliveryScreen,
  AssignedOrdersScreen,
  CodCollectionScreen,
  DashboardScreen,
  DeliveryConfirmationScreen,
  OrderDetailsScreen,
} from './src/screens/CoreScreens';
import {
  DeliveryHistoryScreen,
  EarningsScreen,
  NotificationsScreen,
  ProfileScreen,
  SupportScreen,
} from './src/screens/AccountScreens';

export default function App() {
  const [uid, setUid] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [screen, setScreen] = useState<PartnerScreenKey>('dashboard');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);

  const [profile, setProfile] = useState<DeliveryPartnerProfile | null>(null);
  const [assignments, setAssignments] = useState<DeliveryAssignmentItem[]>([]);
  const [earnings, setEarnings] = useState<DeliveryEarningRecord[]>([]);
  const [settlements, setSettlements] = useState<DeliverySettlementRecord[]>([]);
  const [codCollections, setCodCollections] = useState<CodCollectionRecord[]>([]);
  const [notifications, setNotifications] = useState<PartnerNotification[]>([]);

  useEffect(() => {
    const auth = getPartnerAuth();
    if (!auth) {
      setAuthLoading(false);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setUid(null);
        setProfile(null);
        setAuthLoading(false);
        return;
      }
      const token = await user.getIdTokenResult(true).catch(() => null);
      if (token?.claims?.deliveryPartner === true) {
        setUid(user.uid);
      } else {
        setUid(null);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!uid) return;
    return subscribePartnerData(uid, {
      onProfile: setProfile,
      onAssignments: setAssignments,
      onEarnings: setEarnings,
      onSettlements: setSettlements,
      onCodCollections: setCodCollections,
      onNotifications: setNotifications,
    });
  }, [uid]);

  if (authLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#059669" />
      </View>
    );
  }

  if (!uid) {
    return <LoginScreen />;
  }

  if (profile && profile.approvalStatus !== 'Approved') {
    return (
      <View style={styles.center}>
        <Text style={styles.blockTitle}>Account Status: {profile.approvalStatus}</Text>
        <Text style={styles.blockSub}>
          Only administrator-approved delivery partners can accept and deliver QuickMart orders.
        </Text>
        <TouchableOpacity style={styles.logoutBtn} onPress={logoutDeliveryPartner}>
          <Text style={styles.logoutBtnText}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const activeAssignment =
    assignments.find((a) => a.assignmentId === selectedAssignmentId) ||
    assignments.find((a) =>
      ['Accepted', 'Arrived at Store', 'Picked Up', 'Out for Delivery', 'Arrived at Customer Location'].includes(
        a.deliveryStatus
      )
    ) ||
    null;

  const nav = (next: PartnerScreenKey, item?: DeliveryAssignmentItem) => {
    if (item) setSelectedAssignmentId(item.assignmentId);
    setScreen(next);
  };

  return (
    <View style={styles.root}>
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>QuickMart Partner</Text>
        <Text style={styles.topBadge}>{screen.replace('_', ' ').toUpperCase()}</Text>
      </View>

      <View style={{ flex: 1 }}>
        {screen === 'dashboard' && profile && (
          <DashboardScreen
            profile={profile}
            assignments={assignments}
            earnings={earnings}
            codCollections={codCollections}
            notifications={notifications}
            onNavigate={nav}
          />
        )}
        {screen === 'assigned' && (
          <AssignedOrdersScreen
            assignments={assignments}
            onSelectOrder={(a) => nav('order_details', a)}
          />
        )}
        {screen === 'order_details' && (
          <OrderDetailsScreen
            assignment={activeAssignment}
            onStartActive={() => setScreen('active_delivery')}
          />
        )}
        {screen === 'active_delivery' && (
          <ActiveDeliveryScreen
            assignment={activeAssignment}
            onGoConfirm={(a) => nav('confirm_delivery', a)}
            onGoCod={(a) => nav('cod_collection', a)}
          />
        )}
        {screen === 'confirm_delivery' && (
          <DeliveryConfirmationScreen
            assignment={activeAssignment}
            onSuccess={() => setScreen('history')}
          />
        )}
        {screen === 'cod_collection' && (
          <CodCollectionScreen assignments={assignments} collections={codCollections} />
        )}
        {screen === 'earnings' && (
          <EarningsScreen earnings={earnings} settlements={settlements} />
        )}
        {screen === 'history' && <DeliveryHistoryScreen assignments={assignments} />}
        {screen === 'notifications' && <NotificationsScreen notifications={notifications} />}
        {screen === 'profile' && profile && (
          <ProfileScreen profile={profile} onOpenSupport={() => setScreen('support')} />
        )}
        {screen === 'support' && (
          <SupportScreen partnerId={uid} activeOrderId={activeAssignment?.orderId} />
        )}
      </View>

      <View style={styles.bottomBar}>
        {(
          [
            { key: 'dashboard', label: 'Home' },
            { key: 'assigned', label: 'Assigned' },
            { key: 'active_delivery', label: 'Active' },
            { key: 'earnings', label: 'Earnings' },
            { key: 'profile', label: 'Profile' },
          ] as { key: PartnerScreenKey; label: string }[]
        ).map((t) => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, screen === t.key && styles.tabActive]}
            onPress={() => setScreen(t.key)}
          >
            <Text style={[styles.tabText, screen === t.key && styles.tabTextActive]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 36 : 44,
  },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  blockTitle: { fontSize: 18, fontWeight: '900', color: '#111827', marginBottom: 6 },
  blockSub: { fontSize: 13, color: '#6B7280', textAlign: 'center', marginBottom: 16 },
  logoutBtn: { backgroundColor: '#DC2626', paddingHorizontal: 20, paddingVertical: 11, borderRadius: 12 },
  logoutBtnText: { color: '#FFFFFF', fontWeight: '800' },
  topBar: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topTitle: { fontSize: 16, fontWeight: '900', color: '#059669' },
  topBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  bottomBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingVertical: 8,
    paddingBottom: Platform.OS === 'ios' ? 22 : 10,
  },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 6 },
  tabActive: { borderTopWidth: 2, borderTopColor: '#059669' },
  tabText: { fontSize: 11, fontWeight: '700', color: '#6B7280' },
  tabTextActive: { color: '#059669', fontWeight: '900' },
});
