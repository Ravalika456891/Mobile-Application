import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { RewardsScreen } from './RewardsScreen';
import { ReferAndEarnScreen } from './ReferAndEarnScreen';
import { MembershipScreen } from './MembershipScreen';

export const RewardsBenefitsHubScreen: React.FC = () => {
  const { currentUser, setActiveTab, setAuthScreen, setInitialLoginMode } = useApp();
  const [tab, setTab] = useState<'rewards' | 'refer' | 'plus'>('rewards');

  if (!currentUser) {
    return (
      <View style={styles.container}>
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={() => setActiveTab('profile')}
            style={styles.backBtn}
            activeOpacity={0.7}
          >
            <Icon name="arrow-back" size={18} color="#065F46" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Rewards &amp; Benefits</Text>
            <Text style={styles.sub}>Login required to access rewards and benefits</Text>
          </View>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <Icon name="lock-closed-outline" size={44} color="#059669" />
          <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A', marginTop: 12 }}>
            Login to View Rewards
          </Text>
          <Text style={{ fontSize: 13, color: '#475569', textAlign: 'center', marginTop: 6, marginBottom: 18 }}>
            Earn and redeem QuickMart reward points, manage referrals, and access Plus benefits after signing in.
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
    <View style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={() => setActiveTab('profile')}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-back" size={18} color="#065F46" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Rewards &amp; Benefits</Text>
          <Text style={styles.sub}>Points ledger, referrals &amp; prototype Plus benefits</Text>
        </View>
      </View>

      <View style={styles.segmentRow}>
        {[
          { id: 'rewards' as const, label: 'Rewards' },
          { id: 'refer' as const, label: 'Refer & Earn' },
          { id: 'plus' as const, label: 'Plus Benefits' },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <TouchableOpacity
              key={item.id}
              style={[styles.segBtn, active && styles.segBtnActive]}
              onPress={() => setTab(item.id)}
            >
              <Text style={[styles.segText, active && styles.segTextActive]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={{ flex: 1 }}>
        {tab === 'rewards' ? (
          <RewardsScreen />
        ) : tab === 'refer' ? (
          <ReferAndEarnScreen />
        ) : (
          <MembershipScreen />
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F6F9' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? 40 : 50,
    paddingBottom: 10,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15.5, fontWeight: '800', color: '#064E3B' },
  sub: { fontSize: 11, color: '#64748B' },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  segBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  segBtnActive: { backgroundColor: '#059669', borderColor: '#059669' },
  segText: { fontSize: 11.5, fontWeight: '700', color: '#065F46' },
  segTextActive: { color: '#FFFFFF' },
});
