import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  TouchableOpacity,
  Switch,
  Platform,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import { CustomerNotification } from '../types';

type FilterTab = 'all' | 'unread' | 'order' | 'payment' | 'promotional';

export const NotificationCenterModal: React.FC = () => {
  const {
    notificationModalVisible,
    closeNotificationModal,
    notifications,
    unreadNotificationCount,
    notificationPreferences,
    markNotificationRead,
    markAllNotificationsRead,
    togglePromotionalNotifications,
    openNotificationTarget,
    currentUser,
  } = useApp();

  const [activeFilter, setActiveFilter] = useState<FilterTab>('all');
  const [showPrefs, setShowPrefs] = useState<boolean>(false);

  const filtered = notifications.filter((n) => {
    if (activeFilter === 'unread') return !n.isRead;
    if (activeFilter === 'order') return n.category === 'order';
    if (activeFilter === 'payment') return n.category === 'payment';
    if (activeFilter === 'promotional') return n.category === 'promotional';
    return true;
  });

  const formatTimestamp = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handlePressNotification = async (item: CustomerNotification) => {
    if (!item.isRead) {
      await markNotificationRead(item.notificationId);
    }
    if (item.orderId || item.productId || (item.targetScreen && item.targetScreen !== 'order')) {
      closeNotificationModal();
      openNotificationTarget(item);
    }
  };

  const getTapHint = (item: CustomerNotification): string | null => {
    if (item.orderId) return `Tap to view Order #${item.orderId} →`;
    if (item.productId) return 'Tap to view product →';
    if (item.targetScreen === 'alerts') return 'Tap to open alerts →';
    if (item.targetScreen === 'kitchen') return 'Tap to open kitchen →';
    if (item.targetScreen === 'lists') return 'Tap to open shopping lists →';
    return null;
  };

  return (
    <Modal
      visible={notificationModalVisible}
      animationType="slide"
      transparent={false}
      onRequestClose={closeNotificationModal}
    >
      <View style={styles.root}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={closeNotificationModal} style={styles.closeBtn}>
            <Icon name="close" size={20} color="#111827" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>
              Notifications {unreadNotificationCount > 0 ? `(${unreadNotificationCount})` : ''}
            </Text>
            <Text style={styles.headerSub}>Order updates, payments & preferences</Text>
          </View>
          <TouchableOpacity
            style={styles.prefToggleBtn}
            onPress={() => setShowPrefs((v) => !v)}
          >
            <Text style={styles.prefToggleText}>{showPrefs ? 'List' : 'Prefs'}</Text>
          </TouchableOpacity>
          {unreadNotificationCount > 0 && !showPrefs && (
            <TouchableOpacity style={styles.markAllBtn} onPress={markAllNotificationsRead}>
              <Text style={styles.markAllText}>Mark All Read</Text>
            </TouchableOpacity>
          )}
        </View>

        {showPrefs ? (
          <View style={styles.prefsContainer}>
            <Text style={styles.prefsHeading}>Notification Preferences</Text>
            <View style={styles.prefRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.prefTitle}>Order Status Updates</Text>
                <Text style={styles.prefSub}>
                  Real-time alerts for confirmation, packing, dispatch & delivery
                </Text>
              </View>
              <Switch value={notificationPreferences.orderUpdates} disabled />
            </View>
            <View style={styles.prefRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.prefTitle}>Payment & Refund Alerts</Text>
                <Text style={styles.prefSub}>
                  Verified payment captures, failures, and refund status updates
                </Text>
              </View>
              <Switch value={notificationPreferences.paymentUpdates} disabled />
            </View>
            <View style={styles.prefRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.prefTitle}>Promotional Notifications</Text>
                <Text style={styles.prefSub}>
                  Opt in or out of seasonal offers and coupon announcements
                </Text>
              </View>
              <Switch
                value={notificationPreferences.promotionalOffers}
                onValueChange={togglePromotionalNotifications}
                trackColor={{ false: '#D1D5DB', true: '#A7F3D0' }}
                thumbColor={notificationPreferences.promotionalOffers ? '#059669' : '#9CA3AF'}
              />
            </View>
            <Text style={styles.privacyNote}>
              🔒 Privacy: Lock-screen notifications omit sensitive personal or payment details.
            </Text>
          </View>
        ) : (
          <>
            {/* Filter Tabs */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tabsRow}
              style={{ maxHeight: 52 }}
            >
              {(
                [
                  { id: 'all', label: `All (${notifications.length})` },
                  { id: 'unread', label: `Unread (${unreadNotificationCount})` },
                  { id: 'order', label: 'Orders' },
                  { id: 'payment', label: 'Payments' },
                  { id: 'promotional', label: 'Promotions' },
                ] as { id: FilterTab; label: string }[]
              ).map((tab) => {
                const active = activeFilter === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.tabPill, active && styles.tabPillActive]}
                    onPress={() => setActiveFilter(tab.id)}
                  >
                    <Text style={[styles.tabText, active && styles.tabTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <ScrollView contentContainerStyle={styles.listContent}>
              {!currentUser ? (
                <View style={styles.emptyBox}>
                  <Icon name="notifications-outline" size={44} color="#9CA3AF" />
                  <Text style={styles.emptyTitle}>Sign In for Real-Time Alerts</Text>
                  <Text style={styles.emptySub}>
                    Log in to receive live order tracking alerts, payment confirmations, and multi-device push notifications.
                  </Text>
                </View>
              ) : filtered.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Icon name="notifications-outline" size={44} color="#9CA3AF" />
                  <Text style={styles.emptyTitle}>No Notifications</Text>
                  <Text style={styles.emptySub}>
                    Validated order, payment, and refund notifications will appear here automatically.
                  </Text>
                </View>
              ) : (
                filtered.map((item) => (
                  <TouchableOpacity
                    key={item.notificationId}
                    style={[styles.notifCard, !item.isRead && styles.notifCardUnread]}
                    onPress={() => handlePressNotification(item)}
                    activeOpacity={0.8}
                  >
                    <View style={styles.notifTopRow}>
                      <View style={styles.catBadge}>
                        <Text style={styles.catBadgeText}>{item.category.toUpperCase()}</Text>
                      </View>
                      <Text style={styles.dateText}>{formatTimestamp(item.createdAt)}</Text>
                    </View>
                    <View style={styles.titleRow}>
                      {!item.isRead && <View style={styles.unreadDot} />}
                      <Text style={styles.notifTitle}>{item.title}</Text>
                    </View>
                    <Text style={styles.notifBody}>{item.body}</Text>
                    {getTapHint(item) && (
                      <Text style={styles.tapHint}>{getTapHint(item)}</Text>
                    )}
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    paddingTop: Platform.OS === 'ios' ? 44 : 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    gap: 10,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  headerSub: {
    fontSize: 11,
    color: '#6B7280',
  },
  prefToggleBtn: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  prefToggleText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#374151',
  },
  markAllBtn: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  markAllText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#059669',
  },
  tabsRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    alignItems: 'center',
  },
  tabPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  tabPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    padding: 14,
    paddingBottom: 40,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1F2937',
    marginTop: 12,
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 12.5,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
  },
  notifCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  notifCardUnread: {
    backgroundColor: '#F0FDF4',
    borderColor: '#A7F3D0',
  },
  notifTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  catBadge: {
    backgroundColor: '#E5E7EB',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  catBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#374151',
  },
  dateText: {
    fontSize: 11,
    color: '#6B7280',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#059669',
  },
  notifTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  notifBody: {
    fontSize: 12.5,
    color: '#4B5563',
    lineHeight: 18,
  },
  tapHint: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
    marginTop: 6,
  },
  prefsContainer: {
    padding: 16,
  },
  prefsHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 12,
  },
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 12,
  },
  prefTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#1F2937',
  },
  prefSub: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 2,
  },
  privacyNote: {
    fontSize: 11.5,
    color: '#065F46',
    backgroundColor: '#ECFDF5',
    padding: 12,
    borderRadius: 10,
    marginTop: 6,
  },
});
