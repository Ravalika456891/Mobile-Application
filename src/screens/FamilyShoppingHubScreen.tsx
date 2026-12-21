import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { FamilyShoppingListsScreen } from './FamilyShoppingListsScreen';
import { FamilyCartScreen } from './FamilyCartScreen';

export const FamilyShoppingHubScreen: React.FC = () => {
  const { setActiveTab } = useApp();
  const [tab, setTab] = useState<'lists' | 'cart'>('lists');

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
          <Text style={styles.title}>Family Shopping</Text>
          <Text style={styles.sub}>Local household lists, approvals &amp; shared cart</Text>
        </View>
      </View>

      <View style={styles.segmentRow}>
        {[
          { id: 'lists' as const, label: 'Family Lists & Members' },
          { id: 'cart' as const, label: 'Family Cart & Approvals' },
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
        {tab === 'lists' ? <FamilyShoppingListsScreen /> : <FamilyCartScreen />}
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
