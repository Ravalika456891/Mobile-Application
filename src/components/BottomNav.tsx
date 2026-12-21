import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';

const CATEGORY_SUBTABS = new Set([
  'categories',
  'shopping-collection',
  'healthy',
  'pharmacy',
  'personal-care',
  'cafe-services',
  'superstore',
]);

const HOME_SUBTABS = new Set(['home', 'search', 'voice-scan']);

const getParentNavTab = (tab: string): 'home' | 'categories' | 'cart' | 'tracking' | 'profile' => {
  if (tab === 'cart') return 'cart';
  if (tab === 'tracking') return 'tracking';
  if (CATEGORY_SUBTABS.has(tab)) return 'categories';
  if (HOME_SUBTABS.has(tab)) return 'home';
  return 'profile';
};

export interface BottomNavProps {
  variant?: 'bottom' | 'top';
}

export const BottomNav: React.FC<BottomNavProps> = ({ variant = 'bottom' }) => {
  const { activeTab, setActiveTab, cartCount, activeOrder } = useApp();
  const activeParentTab = getParentNavTab(activeTab);

  const tabs: {
    id: 'home' | 'categories' | 'cart' | 'tracking' | 'profile';
    label: string;
    icon: string;
    activeIcon: string;
    badge?: number | string;
  }[] = [
    { id: 'home', label: 'Home', icon: 'home-outline', activeIcon: 'home' },
    { id: 'categories', label: 'Categories', icon: 'grid-outline', activeIcon: 'grid' },
    {
      id: 'cart',
      label: 'Cart',
      icon: 'cart-outline',
      activeIcon: 'cart',
      badge: cartCount > 0 ? cartCount : undefined,
    },
    {
      id: 'tracking',
      label: 'Live Track',
      icon: 'bicycle',
      activeIcon: 'bicycle',
      badge: activeOrder && activeOrder.status !== 'DELIVERED' ? 'LIVE' : undefined,
    },
    { id: 'profile', label: 'Account', icon: 'person-outline', activeIcon: 'person' },
  ];

  if (variant === 'top') {
    return (
      <View style={styles.topBarWrapper}>
        <View style={styles.topBarInner}>
          <TouchableOpacity
            style={styles.topBrandBtn}
            onPress={() => setActiveTab('home')}
            activeOpacity={0.8}
            accessibilityLabel="QuickMart Home"
          >
            <View style={styles.topBrandLogo}>
              <Icon name="flash" size={16} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.topBrandTitle}>QuickMart</Text>
              <Text style={styles.topBrandSub}>10-min delivery</Text>
            </View>
          </TouchableOpacity>

          <View style={styles.topNavLinks}>
            {tabs.map((tab) => {
              const isActive = activeParentTab === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.topTabBtn, isActive && styles.topTabBtnActive]}
                  onPress={() => setActiveTab(tab.id)}
                  activeOpacity={0.75}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                >
                  <Icon
                    name={isActive ? tab.activeIcon : tab.icon}
                    size={18}
                    color={isActive ? '#059669' : '#475569'}
                  />
                  <Text style={[styles.topTabLabel, isActive && styles.topTabLabelActive]}>
                    {tab.label}
                  </Text>
                  {tab.badge !== undefined && (
                    <View style={[styles.topBadge, tab.id === 'tracking' && styles.liveBadge]}>
                      <Text style={styles.badgeText}>{tab.badge}</Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {tabs.map((tab) => {
        const isActive = activeParentTab === tab.id;
        return (
          <TouchableOpacity
            key={tab.id}
            style={styles.tabBtn}
            onPress={() => setActiveTab(tab.id)}
            activeOpacity={0.7}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
          >
            <View style={styles.iconWrapper}>
              <Icon
                name={isActive ? tab.activeIcon : tab.icon}
                size={22}
                color={isActive ? '#059669' : '#6B7280'}
              />

              {tab.badge !== undefined && (
                <View
                  style={[
                    styles.badge,
                    tab.id === 'tracking' && styles.liveBadge,
                  ]}
                >
                  <Text style={styles.badgeText}>{tab.badge}</Text>
                </View>
              )}
            </View>

            <Text
              style={[
                styles.tabLabel,
                isActive && styles.tabLabelActive,
              ]}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  topBarWrapper: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    width: '100%',
    alignItems: 'center',
  },
  topBarInner: {
    width: '100%',
    maxWidth: 1200,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 10,
    gap: 12,
  },
  topBrandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  topBrandLogo: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBrandTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: -0.3,
  },
  topBrandSub: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#059669',
  },
  topNavLinks: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  topTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  topTabBtnActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  topTabLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#475569',
  },
  topTabLabelActive: {
    color: '#065F46',
    fontWeight: '800',
  },
  topBadge: {
    backgroundColor: '#EF4444',
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 5,
  },
  container: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 24 : 10,
    justifyContent: 'space-around',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 8,
  },
  tabBtn: {
    alignItems: 'center',
    flex: 1,
  },
  iconWrapper: {
    position: 'relative',
    height: 26,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -12,
    backgroundColor: '#EF4444',
    borderRadius: 9,
    minWidth: 17,
    height: 17,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  liveBadge: {
    backgroundColor: '#10B981',
    minWidth: 28,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6B7280',
    marginTop: 3,
  },
  tabLabelActive: {
    color: '#059669',
    fontWeight: '800',
  },
});
