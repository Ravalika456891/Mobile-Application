import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';

export const FirebaseStatusBanner: React.FC = () => {
  if (!__DEV__) {
    return null;
  }

  const {
    firebaseStatus,
    serverDataSource,
    appleProduct,
    refreshFirestoreData,
    setSelectedProduct,
  } = useApp();

  const [expanded, setExpanded] = useState<boolean>(false);

  // Development-only status indicator colors (Green / Yellow / Orange / Red)
  const statusConfig = {
    Connected: {
      color: '#15803D',
      dotColor: '#16A34A',
      bgColor: '#ECFDF5',
      borderColor: '#86EFAC',
      label: 'Connected',
      icon: 'checkmark-circle',
    },
    Loading: {
      color: '#A16207',
      dotColor: '#EAB308',
      bgColor: '#FEFCE8',
      borderColor: '#FDE047',
      label: 'Loading',
      icon: 'time',
    },
    Offline: {
      color: '#C2410C',
      dotColor: '#F97316',
      bgColor: '#FFF7ED',
      borderColor: '#FDBA74',
      label: 'Offline / Cached',
      icon: 'alert-circle',
    },
    Error: {
      color: '#B91C1C',
      dotColor: '#EF4444',
      bgColor: '#FEF2F2',
      borderColor: '#FCA5A5',
      label: 'Connection Error',
      icon: 'alert-circle',
    },
  }[firebaseStatus] || {
    color: '#A16207',
    dotColor: '#EAB308',
    bgColor: '#FEFCE8',
    borderColor: '#FDE047',
    label: 'Loading',
    icon: 'time',
  };

  const isLive = firebaseStatus === 'Connected';

  return (
    <View style={styles.wrapper}>
      {/* Main Pill Bar */}
      <TouchableOpacity
        style={[
          styles.container,
          { backgroundColor: statusConfig.bgColor, borderColor: statusConfig.borderColor },
        ]}
        onPress={() => setExpanded((prev) => !prev)}
        activeOpacity={0.85}
      >
        {/* Status Dot & Label */}
        <View style={styles.leftGroup}>
          <View style={[styles.statusDot, { backgroundColor: statusConfig.dotColor }]} />
          <Text style={[styles.statusText, { color: statusConfig.color }]} numberOfLines={1}>
            DEV • {statusConfig.label}
          </Text>
        </View>

        {/* Live Apple (Doc 101) Price Display */}
        {appleProduct && (
          <TouchableOpacity
            style={styles.applePill}
            onPress={(e) => {
              e.stopPropagation();
              setSelectedProduct(appleProduct);
            }}
          >
            <Text style={styles.applePillText} numberOfLines={1}>
              🍎 {appleProduct.name} (#101): <Text style={styles.boldText}>₹{appleProduct.price}</Text> ({appleProduct.weightOrSize})
            </Text>
          </TouchableOpacity>
        )}

        {/* Expand / Collapse Indicator */}
        <Icon
          name="chevron-down"
          size={14}
          color={statusConfig.color}
        />
      </TouchableOpacity>

      {/* Expanded Diagnostics Drawer */}
      {expanded && (
        <View style={[styles.drawer, { borderColor: statusConfig.borderColor }]}>
          <View style={styles.drawerRow}>
            <Text style={styles.drawerLabel}>Firebase Project:</Text>
            <Text style={styles.drawerValue}>quickmart-9d228 (asia-south1)</Text>
          </View>

          <View style={styles.drawerRow}>
            <Text style={styles.drawerLabel}>Data Source:</Text>
            <Text style={[styles.drawerValue, { color: isLive ? '#059669' : '#D97706', fontWeight: '700' }]}>
              {serverDataSource}
            </Text>
          </View>

          <View style={styles.drawerRow}>
            <Text style={styles.drawerLabel}>Real-time Listener:</Text>
            <Text style={styles.drawerValue}>Active (`onSnapshot` enabled)</Text>
          </View>

          <View style={styles.drawerRow}>
            <Text style={styles.drawerLabel}>Test Document:</Text>
            <Text style={styles.drawerValue}>products/101 (Apple)</Text>
          </View>

          {appleProduct && (
            <View style={styles.appleDetailsBox}>
              <Text style={styles.appleDetailHeading}>Live Server Document (ID 101):</Text>
              <Text style={styles.appleDetailLine}>• Name: {appleProduct.name} ({appleProduct.weightOrSize})</Text>
              <Text style={styles.appleDetailLine}>
                • Live Price: ₹{appleProduct.price} {appleProduct.isSamplePrice ? '(Sample Price)' : ''}
              </Text>
              <Text style={styles.appleDetailLine}>
                • Live Stock: {appleProduct.stockCount} units {appleProduct.isSampleStock ? '(Sample Stock)' : ''}
              </Text>
              <Text style={styles.appleDetailLine}>• Category: {appleProduct.category} / {appleProduct.subcategory}</Text>
            </View>
          )}

          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => refreshFirestoreData()}
            activeOpacity={0.8}
          >
            <Icon name="refresh-outline" size={13} color="#FFFFFF" />
            <Text style={styles.refreshBtnText}>Re-sync from Firestore</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: 12,
    marginTop: 6,
    marginBottom: 4,
  },
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  leftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  applePill: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  applePillText: {
    fontSize: 10.5,
    color: '#334155',
  },
  boldText: {
    fontWeight: '700',
    color: '#059669',
  },
  drawer: {
    backgroundColor: '#FFFFFF',
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    borderWidth: 1,
    borderTopWidth: 0,
    padding: 10,
    gap: 6,
  },
  drawerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  drawerLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  drawerValue: {
    fontSize: 11,
    color: '#1E293B',
    fontWeight: '600',
  },
  appleDetailsBox: {
    backgroundColor: '#F8FAFC',
    padding: 8,
    borderRadius: 6,
    borderLeftWidth: 3,
    borderLeftColor: '#10B981',
    marginTop: 4,
  },
  appleDetailHeading: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
    marginBottom: 2,
  },
  appleDetailLine: {
    fontSize: 10.5,
    color: '#334155',
    lineHeight: 15,
  },
  refreshBtn: {
    backgroundColor: '#10B981',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 6,
    gap: 6,
    marginTop: 4,
  },
  refreshBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
});
