import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Alert,
  Modal,
  TextInput,
  ActivityIndicator,
  Switch,
} from 'react-native';
import { Icon } from '../components/Icon';
import { QuantityControl } from '../components/QuantityControl';
import { RepeatOrderModal } from '../components/RepeatOrderModal';
import { useApp } from '../context/AppContext';
import { resolveProductImageSource } from '../utils/imageRegistry';
import { extractTenDigitPhone } from '../services/authService';
import {
  evaluatePinServiceability,
  formatFullAddressLine,
  normalizeAddressType,
} from '../services/addressService';
import {
  isCancellableOrderStatus,
  isCurrentOrderStatus,
} from '../services/orderBackendService';
import { formatPaise, toPaise } from '../services/billingService';
import { HEALTHY_COLLECTIONS, HealthyCollectionId } from '../services/healthyService';
import { ReminderWindowOption } from '../services/expiryReminderService';
import {
  getDietaryPreferencesDB,
  saveDietaryPreferencesDB,
  getRecommendationPrefsDB,
  saveRecommendationPrefsDB,
  getExpiryReminderPrefDB,
  saveExpiryReminderPrefDB,
  upsertKitchenItemDB,
} from '../services/database';
import {
  CANCELLATION_REASONS,
  RETURN_REASONS,
  ReturnReason,
  buildKitchenImportCandidatesFromOrder,
  evaluateCancellationEligibility,
  evaluateReturnEligibility,
  getImportedKitchenOrderIds,
  isCategoryRestockProhibited,
  markOrderImportedToKitchen,
  saveOrderReturnRequestLocal,
} from '../services/orderOperationsService';
import { DeliveryAddress, Order } from '../types';
import { PUBLIC_POLICIES } from '../data/policies';
import { isBackendConfigured, QuickMartBackendApi } from '../services/apiClient';

export const ProfileScreen: React.FC = () => {
  const {
    currentUser,
    customerProfile,
    addresses,
    selectedDeliveryAddress,
    setSelectedDeliveryAddress,
    openAddressModal,
    setDefaultDeliveryAddress,
    deleteDeliveryAddress,
    ordersList,
    requestOrderCancellation,
    reorderFromOrder,
    wishlist,
    products,
    setActiveTab,
    openPolicy,
    setSelectedProduct,
    setSupportInitialTab,
    showToast,
    logout,
    updateProfile,
    resendVerificationEmail,
    refreshEmailVerification,
    setAuthScreen,
    setInitialLoginMode,
    openCheckoutAuthPrompt,
    notificationPreferences,
    togglePromotionalNotifications,
  } = useApp();

  const [editModalVisible, setEditModalVisible] = useState(false);
  const [logoutModalVisible, setLogoutModalVisible] = useState(false);
  const [prefsModalVisible, setPrefsModalVisible] = useState(false);
  const [editName, setEditName] = useState(customerProfile?.fullName || currentUser?.name || '');
  const [editMobile, setEditMobile] = useState(
    extractTenDigitPhone(customerProfile?.phoneNumber || currentUser?.mobile || '')
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [ordersTab, setOrdersTab] = useState<'all' | 'current' | 'previous'>('all');
  const [showSmartToolsDrawer, setShowSmartToolsDrawer] = useState(true);
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<Order | null>(null);
  const [cancelModalOrder, setCancelModalOrder] = useState<Order | null>(null);
  const [selectedCancelReason, setSelectedCancelReason] = useState<string>(CANCELLATION_REASONS[0]);
  const [returnModalOrder, setReturnModalOrder] = useState<Order | null>(null);
  const [repeatModalOrder, setRepeatModalOrder] = useState<Order | null>(null);
  const [selectedReturnReason, setSelectedReturnReason] = useState<ReturnReason>(RETURN_REASONS[0]);
  const [returnNotes, setReturnNotes] = useState<string>('');
  const [prefDietary, setPrefDietary] = useState<HealthyCollectionId[]>([]);
  const [prefPersonalization, setPrefPersonalization] = useState(true);
  const [prefReminderDays, setPrefReminderDays] = useState<ReminderWindowOption>(3);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [changePwdModalVisible, setChangePwdModalVisible] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmNewPasswordInput, setConfirmNewPasswordInput] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [changePwdError, setChangePwdError] = useState('');
  const [otpModalVisible, setOtpModalVisible] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpStatusMsg, setOtpStatusMsg] = useState('');
  const [otpErrorMsg, setOtpErrorMsg] = useState('');

  const handleChangePassword = async () => {
    setChangePwdError('');
    if (!currentPasswordInput || !newPasswordInput) {
      setChangePwdError('Enter both your current password and a new password.');
      return;
    }
    if (newPasswordInput.length < 8) {
      setChangePwdError('New password must be at least 8 characters long.');
      return;
    }
    if (newPasswordInput !== confirmNewPasswordInput) {
      setChangePwdError('New passwords do not match.');
      return;
    }
    setChangingPassword(true);
    try {
      const res = await QuickMartBackendApi.changePassword({
        currentPassword: currentPasswordInput,
        newPassword: newPasswordInput,
      });
      if (!res.ok) {
        setChangePwdError(res.error || 'Unable to change password right now.');
        return;
      }
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      setConfirmNewPasswordInput('');
      setChangePwdModalVisible(false);
      showToast('Password updated. Please sign in again on other devices.');
    } catch {
      setChangePwdError('Network error while updating password.');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSendEmailOtp = async () => {
    setOtpErrorMsg('');
    setOtpStatusMsg('');
    setOtpSending(true);
    try {
      const res = await QuickMartBackendApi.sendEmailOtp();
      if (!res.ok) {
        setOtpErrorMsg(res.error || 'Unable to send verification OTP.');
        return;
      }
      if (res.data?.alreadyVerified) {
        setOtpStatusMsg('Your email is already verified.');
        await refreshEmailVerification();
      } else {
        setOtpStatusMsg(res.data?.message || 'A 6-digit code has been sent to your email.');
      }
    } catch {
      setOtpErrorMsg('Network error while sending OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyEmailOtp = async () => {
    setOtpErrorMsg('');
    setOtpStatusMsg('');
    const cleanOtp = otpInput.replace(/\D/g, '').trim();
    if (cleanOtp.length !== 6) {
      setOtpErrorMsg('Enter the 6-digit verification code.');
      return;
    }
    setOtpVerifying(true);
    try {
      const res = await QuickMartBackendApi.verifyEmailOtp(cleanOtp);
      if (!res.ok) {
        setOtpErrorMsg(res.error || 'Invalid or expired verification code.');
        return;
      }
      setOtpInput('');
      setOtpModalVisible(false);
      await refreshEmailVerification();
      showToast('Email verified successfully!');
    } catch {
      setOtpErrorMsg('Network error while verifying code.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const customerKey = currentUser?.uid || customerProfile?.uid || String(currentUser?.id || 'guest');

  const handleOpenPreferences = async () => {
    const [dietary, recPrefs, reminder] = await Promise.all([
      getDietaryPreferencesDB(customerKey),
      getRecommendationPrefsDB(customerKey),
      getExpiryReminderPrefDB(customerKey),
    ]);
    setPrefDietary(dietary?.preferredCollections || []);
    setPrefPersonalization(recPrefs?.personalizationEnabled !== false);
    setPrefReminderDays(reminder?.windowOption || 3);
    setPrefsModalVisible(true);
  };

  const handleToggleDietaryPref = (colId: HealthyCollectionId) => {
    setPrefDietary((prev) =>
      prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId]
    );
  };

  const handleSaveShoppingPreferences = async () => {
    await Promise.all([
      saveDietaryPreferencesDB({
        customerId: customerKey,
        preferredCollections: prefDietary,
        avoidAllergens: [],
        updatedAt: new Date().toISOString(),
      }),
      saveRecommendationPrefsDB(customerKey, {
        personalizationEnabled: prefPersonalization,
      }),
      saveExpiryReminderPrefDB({
        customerId: customerKey,
        windowOption: prefReminderDays,
        updatedAt: new Date().toISOString(),
      }),
    ]);
    setPrefsModalVisible(false);
    showToast('Shopping preferences saved');
  };

  const currentOrders = ordersList.filter((o) =>
    isCurrentOrderStatus(String(o.orderStatus || o.status))
  );
  const previousOrders = ordersList.filter(
    (o) => !isCurrentOrderStatus(String(o.orderStatus || o.status))
  );
  const visibleOrders =
    ordersTab === 'all'
      ? ordersList
      : ordersTab === 'current'
        ? currentOrders
        : previousOrders;

  const handleConfirmCancelOrder = (order: Order) => {
    const elig = evaluateCancellationEligibility(order);
    if (!elig.eligible) {
      Alert.alert('Cancellation Unavailable', elig.reason || 'Order cannot be cancelled.');
      return;
    }
    setSelectedCancelReason(CANCELLATION_REASONS[0]);
    setCancelModalOrder(order);
  };

  const handleSubmitCancellation = async () => {
    if (!cancelModalOrder) return;
    await requestOrderCancellation(cancelModalOrder.id, selectedCancelReason);
    if (selectedOrderDetail?.id === cancelModalOrder.id) {
      setSelectedOrderDetail(null);
    }
    setCancelModalOrder(null);
  };

  const handleImportDeliveredToKitchen = async (order: Order) => {
    const importedIds = await getImportedKitchenOrderIds(customerKey);
    const prep = buildKitchenImportCandidatesFromOrder(order, importedIds, customerKey);
    if (!prep.allowed) {
      Alert.alert('My Kitchen Import', prep.reason || 'Nothing eligible to import.');
      return;
    }
    Alert.alert(
      'Import Delivered Items to My Kitchen',
      `Confirm adding ${prep.items.length} delivered item(s) from #${order.orderId || order.id} to My Kitchen inventory?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Import',
          onPress: async () => {
            for (const kit of prep.items) {
              await upsertKitchenItemDB(customerKey, kit);
            }
            await markOrderImportedToKitchen(customerKey, order.orderId || order.id);
            showToast(`Imported ${prep.items.length} item(s) to My Kitchen`);
          },
        },
      ]
    );
  };

  const handleSubmitReturnRequest = async () => {
    if (!returnModalOrder) return;
    const oid = returnModalOrder.orderId || returnModalOrder.id;
    await saveOrderReturnRequestLocal(customerKey, {
      orderId: oid,
      reason: selectedReturnReason,
      notes: returnNotes.trim() || undefined,
      items: (returnModalOrder.items || []).map((ci) => ({
        productId: ci.product.id,
        productName: ci.product.name,
        quantity: ci.quantity,
        restockProhibited: isCategoryRestockProhibited(String(ci.product.category)),
      })),
    });
    setReturnNotes('');
    setReturnModalOrder(null);
    Alert.alert(
      'Return Request Submitted for Review',
      `Return request for #${oid} (${selectedReturnReason}) is logged. Support reviews category eligibility before approving any pickup or refund.`
    );
  };

  const handleReorder = (order: Order) => {
    setSelectedOrderDetail(null);
    setRepeatModalOrder(order);
  };

  const formatOrderDate = (raw: Date | string) => {
    const d = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(d.getTime())) return 'Recent';
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const wishlistProducts = products.filter((p) => wishlist.includes(p.id));

  const handleSupport = () => {
    Alert.alert(
      '24x7 Customer Support',
      'Connecting to QuickMart Help Desk. An agent is available right away on +91 1800-456-7890.',
      [{ text: 'Close' }]
    );
  };

  const handleDeleteAccount = async () => {
    if (!currentUser || deletingAccount) return;
    if (isBackendConfigured()) {
      if (deletePassword.trim().length < 6) {
        setDeleteError('Enter your account password (min 6 characters) to confirm.');
        return;
      }
      setDeletingAccount(true);
      setDeleteError('');
      try {
        const res = await QuickMartBackendApi.deleteAccount({
          password: deletePassword,
          reason: deleteReason.trim() || undefined,
        });
        if (!res.ok) {
          setDeleteError(res.error || 'Unable to delete account right now.');
          return;
        }
        setDeleteModalVisible(false);
        setDeletePassword('');
        setDeleteReason('');
        await logout();
        showToast('Your account has been permanently anonymized and signed out.');
      } finally {
        setDeletingAccount(false);
      }
      return;
    }

    setDeleteModalVisible(false);
    setDeletePassword('');
    setDeleteReason('');
    await logout();
    showToast('Local device session cleared. Remote deletion applies when connected to backend.');
  };

  const handleConfirmDeleteAddress = (addr: DeliveryAddress) => {
    const label = normalizeAddressType(addr.addressType || addr.type || addr.title);
    Alert.alert(
      'Delete Saved Address',
      `Are you sure you want to delete your ${label} address (${addr.postalCode || addr.pincode})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDeliveryAddress(addr.id);
            } catch (e: any) {
              Alert.alert('Delete Failed', e?.message || 'Unable to delete address.');
            }
          },
        },
      ]
    );
  };

  const handleSaveProfile = async () => {
    if (!editName.trim()) {
      Alert.alert('Required', 'Name cannot be empty.');
      return;
    }
    const cleanMobile = editMobile.replace(/\D/g, '');
    if (cleanMobile.length !== 10) {
      Alert.alert('Invalid', 'Mobile number must be 10 digits.');
      return;
    }

    setSavingProfile(true);
    const res = await updateProfile(editName.trim(), cleanMobile);
    setSavingProfile(false);

    if (res.success) {
      setEditModalVisible(false);
    } else {
      Alert.alert('Error', res.error || 'Failed to update profile.');
    }
  };

  const displayName = customerProfile?.fullName || currentUser?.name || 'Guest User';
  const rawPhone = extractTenDigitPhone(customerProfile?.phoneNumber || currentUser?.mobile || '');
  const displayMobile = rawPhone ? `+91 ${rawPhone}` : 'No phone added';
  const displayEmail =
    customerProfile?.email ||
    currentUser?.email ||
    'Not signed in';
  const isEmailVerified = Boolean(customerProfile?.emailVerified ?? currentUser?.emailVerified);
  const hasCustomerAccount = Boolean(currentUser?.uid);
  const supportsEmailVerificationLink = Boolean(customerProfile);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Profile Header Card */}
      {currentUser ? (
        <View style={styles.profileCard}>
          <Image
            source={{
              uri: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop&q=80',
            }}
            style={styles.avatar}
          />
          <View style={styles.profileMeta}>
            <View style={styles.nameRow}>
              <Text style={styles.userName} numberOfLines={1}>
                {displayName}
              </Text>
              {hasCustomerAccount && (
                <View
                  style={[
                    styles.vipBadge,
                    {
                      backgroundColor: isEmailVerified ? '#ECFDF5' : '#FEF3C7',
                    },
                  ]}
                >
                  <Icon
                    name={isEmailVerified ? 'checkmark-circle' : 'alert-circle'}
                    size={10}
                    color={isEmailVerified ? '#059669' : '#D97706'}
                  />
                  <Text
                    style={[
                      styles.vipText,
                      { color: isEmailVerified ? '#065F46' : '#92400E' },
                    ]}
                  >
                    {isEmailVerified ? 'VERIFIED' : 'UNVERIFIED'}
                  </Text>
                </View>
              )}
            </View>
            <Text style={styles.userEmail}>{displayEmail}</Text>
            <Text style={styles.userPhone}>{displayMobile}</Text>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <TouchableOpacity
                style={styles.editProfileBtn}
                onPress={() => {
                  setEditName(displayName);
                  setEditMobile(rawPhone);
                  setEditModalVisible(true);
                }}
              >
                <Text style={styles.editProfileText}>Edit Profile</Text>
              </TouchableOpacity>

              {isBackendConfigured() && !isEmailVerified && (
                <TouchableOpacity
                  style={[
                    styles.editProfileBtn,
                    { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
                  ]}
                  onPress={() => {
                    setOtpErrorMsg('');
                    setOtpStatusMsg('');
                    setOtpInput('');
                    setOtpModalVisible(true);
                  }}
                >
                  <Text style={[styles.editProfileText, { color: '#047857' }]}>
                    Verify Email (OTP)
                  </Text>
                </TouchableOpacity>
              )}

              {supportsEmailVerificationLink && !isEmailVerified && (
                <>
                  <TouchableOpacity
                    style={[
                      styles.editProfileBtn,
                      { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
                    ]}
                    disabled={verifyingEmail}
                    onPress={async () => {
                      setVerifyingEmail(true);
                      const res = await resendVerificationEmail();
                      setVerifyingEmail(false);
                      if (!res.success && res.error) {
                        Alert.alert('Email Verification', res.error);
                      }
                    }}
                  >
                    <Text style={[styles.editProfileText, { color: '#92400E' }]}>
                      Send Verify Link
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.editProfileBtn,
                      { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
                    ]}
                    disabled={verifyingEmail}
                    onPress={async () => {
                      setVerifyingEmail(true);
                      await refreshEmailVerification();
                      setVerifyingEmail(false);
                    }}
                  >
                    <Text style={[styles.editProfileText, { color: '#1D4ED8' }]}>
                      Refresh Status
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.profileCard}>
          <View style={[styles.avatar, styles.guestAvatar]}>
            <Icon name="person" size={32} color="#059669" />
          </View>
          <View style={styles.profileMeta}>
            <Text style={styles.userName}>Guest Customer</Text>
            <Text style={styles.userEmail}>
              Log in or create an account to manage delivery addresses, track orders, and earn rewards
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <TouchableOpacity
                style={[
                  styles.editProfileBtn,
                  { backgroundColor: '#059669', borderColor: '#059669' },
                ]}
                onPress={() => {
                  setInitialLoginMode('customer');
                  setAuthScreen('login');
                }}
              >
                <Text style={[styles.editProfileText, { color: '#FFFFFF' }]}>Log In</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.editProfileBtn}
                onPress={() => setAuthScreen('register')}
              >
                <Text style={styles.editProfileText}>Create Account</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {/* Group 1: Orders & Shopping (Saved Addresses, My Orders, Wishlist) */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 10, rowGap: 2, marginBottom: 8, paddingHorizontal: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
          <Icon name="cube" size={16} color="#059669" />
          <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46', textTransform: 'uppercase', letterSpacing: 0.5 }}>
            1. Orders &amp; Shopping
          </Text>
        </View>
        <Text style={{ fontSize: 11, color: '#64748B', flexShrink: 1 }}>
          Simple Shopping. Smarter Living.
        </Text>
      </View>

      {/* Saved Addresses (Protected — Authenticated Customers Only) */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeaderSpread}>
          <View style={styles.sectionTitleRow}>
            <Icon name="location-outline" size={18} color="#10B981" />
            <Text style={styles.sectionTitle}>
              Saved Addresses ({currentUser ? addresses.length : 0})
            </Text>
          </View>
          {currentUser && (
            <TouchableOpacity
              style={styles.addAddrSmallBtn}
              onPress={() => openAddressModal('add')}
              activeOpacity={0.8}
            >
              <Icon name="add" size={14} color="#059669" />
              <Text style={styles.addAddrSmallBtnText}>Add New</Text>
            </TouchableOpacity>
          )}
        </View>

        {!currentUser ? (
          <View style={styles.emptyAddressBox}>
            <Text style={styles.emptyAddressTitle}>Login Required</Text>
            <Text style={styles.emptyAddressSub}>
              Please log in or create an account to save and manage personal delivery addresses.
            </Text>
            <TouchableOpacity
              style={styles.emptyAddBtn}
              onPress={() => openCheckoutAuthPrompt('protected_feature', 'Please log in or create an account to manage delivery addresses. Your cart items will be saved.')}
              activeOpacity={0.85}
            >
              <Icon name="lock-closed-outline" size={14} color="#FFFFFF" />
              <Text style={styles.emptyAddBtnText}>Login / Create Account</Text>
            </TouchableOpacity>
          </View>
        ) : addresses.length === 0 ? (
          <View style={styles.emptyAddressBox}>
            <Text style={styles.emptyAddressTitle}>No saved addresses</Text>
            <Text style={styles.emptyAddressSub}>
              Add your Home, Work or Other delivery address for fast checkout.
            </Text>
            <TouchableOpacity
              style={styles.emptyAddBtn}
              onPress={() => openAddressModal('add')}
              activeOpacity={0.85}
            >
              <Icon name="location" size={14} color="#FFFFFF" />
              <Text style={styles.emptyAddBtnText}>+ Add Delivery Address</Text>
            </TouchableOpacity>
          </View>
        ) : (
          addresses.map((addr) => {
            const addrText = formatFullAddressLine(addr) || addr.address;
            const isSelected = selectedDeliveryAddress?.id === addr.id;
            const typeLabel = normalizeAddressType(
              addr.addressType || addr.type || addr.title
            );
            const pinEval = evaluatePinServiceability(addr.postalCode || addr.pincode);

            return (
              <View
                key={addr.id}
                style={[styles.addressItem, isSelected && styles.addressItemSelected]}
              >
                <TouchableOpacity
                  style={styles.addressLeft}
                  onPress={() => setSelectedDeliveryAddress(addr)}
                  activeOpacity={0.8}
                >
                  <View
                    style={[styles.radioDot, isSelected && styles.radioDotSelected]}
                  />
                  <View style={{ flex: 1 }}>
                    <View style={styles.addrBadgeRow}>
                      <Text style={styles.addressTitle} numberOfLines={1}>
                        {addr.customerName || addr.name}
                      </Text>
                      <View style={styles.addrTypeBadge}>
                        <Text style={styles.addrTypeBadgeText}>
                          {typeLabel.toUpperCase()}
                        </Text>
                      </View>
                      {addr.isDefault && (
                        <View style={styles.defaultBadge}>
                          <Text style={styles.defaultBadgeText}>DEFAULT</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.addressDetail} numberOfLines={2}>
                      {addrText}
                    </Text>
                    <Text style={styles.addressPhoneLine}>
                      📞 {addr.phoneNumber || addr.phone} •{' '}
                      <Text
                        style={{
                          color: pinEval.isServiceable ? '#059669' : '#DC2626',
                          fontWeight: '700',
                        }}
                      >
                        {pinEval.isServiceable
                          ? 'Serviceable (Sample)'
                          : 'Unsupported PIN'}
                      </Text>
                    </Text>
                  </View>
                </TouchableOpacity>

                <View style={styles.addrActionRow}>
                  {!addr.isDefault && (
                    <TouchableOpacity
                      style={styles.addrActionChip}
                      onPress={() => setDefaultDeliveryAddress(addr.id)}
                    >
                      <Text style={styles.addrActionChipText}>Set Default</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.addrActionChip}
                    onPress={() => openAddressModal('list', addr)}
                  >
                    <Text style={styles.addrActionChipText}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.addrActionChip, styles.addrDeleteChip]}
                    onPress={() => handleConfirmDeleteAddress(addr)}
                  >
                    <Text style={styles.addrDeleteChipText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Order History (Protected — Authenticated Customers Only) */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeaderSpread}>
          <View style={styles.sectionTitleRow}>
            <Icon name="cube" size={18} color="#059669" />
            <Text style={styles.sectionTitle}>
              Order History ({currentUser ? ordersList.length : 0})
            </Text>
          </View>
        </View>

        {!currentUser ? (
          <View style={styles.emptyAddressBox}>
            <Text style={styles.emptyAddressTitle}>Login Required</Text>
            <Text style={styles.emptyAddressSub}>
              Order history and past purchases are only accessible after logging in.
            </Text>
            <TouchableOpacity
              style={styles.emptyAddBtn}
              onPress={() =>
                openCheckoutAuthPrompt(
                  'protected_feature',
                  'Please log in or create an account to view your order history.'
                )
              }
              activeOpacity={0.85}
            >
              <Icon name="lock-closed-outline" size={14} color="#FFFFFF" />
              <Text style={styles.emptyAddBtnText}>Login to View Orders</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={styles.orderTabsRow}>
          <TouchableOpacity
            style={[styles.orderTabBtn, ordersTab === 'all' && styles.orderTabBtnActive]}
            onPress={() => setOrdersTab('all')}
          >
            <Text
              style={[
                styles.orderTabText,
                ordersTab === 'all' && styles.orderTabTextActive,
              ]}
            >
              All ({ordersList.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.orderTabBtn, ordersTab === 'current' && styles.orderTabBtnActive]}
            onPress={() => setOrdersTab('current')}
          >
            <Text
              style={[
                styles.orderTabText,
                ordersTab === 'current' && styles.orderTabTextActive,
              ]}
            >
              Current ({currentOrders.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.orderTabBtn, ordersTab === 'previous' && styles.orderTabBtnActive]}
            onPress={() => setOrdersTab('previous')}
          >
            <Text
              style={[
                styles.orderTabText,
                ordersTab === 'previous' && styles.orderTabTextActive,
              ]}
            >
              Previous ({previousOrders.length})
            </Text>
          </TouchableOpacity>
        </View>

        {visibleOrders.length === 0 ? (
          <Text style={styles.emptyWishlistText}>
            {ordersTab === 'all'
              ? 'No orders placed yet.'
              : ordersTab === 'current'
                ? 'No active orders right now.'
                : 'No previous orders yet.'}
          </Text>
        ) : (
          visibleOrders.map((ord) => {
            const statusText = String(ord.orderStatus || ord.status);
            const cancellable = isCancellableOrderStatus(statusText);
            const itemCount = ord.items.reduce((sum, i) => sum + i.quantity, 0);
            const firstItems = ord.items
              .slice(0, 2)
              .map((i) => `${i.product.name} ×${i.quantity}`)
              .join(', ');

            return (
              <View key={ord.id} style={styles.orderCard}>
                <View style={styles.orderCardTop}>
                  <View>
                    <Text style={styles.orderIdText}>#{ord.orderId || ord.id}</Text>
                    <Text style={styles.orderDateText}>
                      {formatOrderDate(ord.createdAt)} • {ord.paymentMethod} •{' '}
                      {ord.refundStatus ? `Refund: ${ord.refundStatus}` : ord.paymentStatus || 'Pending'}
                    </Text>
                    {ord.transactionReference ? (
                      <Text style={styles.orderDateText}>
                        Ref: {ord.transactionReference}
                      </Text>
                    ) : null}
                  </View>
                  <View
                    style={[
                      styles.orderStatusPill,
                      statusText === 'Cancelled'
                        ? styles.orderStatusCancelled
                        : statusText === 'Delivered' || statusText === 'DELIVERED'
                          ? styles.orderStatusDelivered
                          : styles.orderStatusActive,
                    ]}
                  >
                    <Text style={styles.orderStatusText}>{statusText}</Text>
                  </View>
                </View>

                <Text style={styles.orderItemsSummary} numberOfLines={2}>
                  {itemCount} item{itemCount === 1 ? '' : 's'}: {firstItems}
                  {ord.items.length > 2 ? ` +${ord.items.length - 2} more` : ''}
                </Text>

                <View style={styles.orderBottomRow}>
                  <Text style={styles.orderTotalText}>
                    {formatPaise(toPaise(ord.totalAmount ?? ord.total))}
                  </Text>
                  <View style={styles.orderActionsWrap}>
                    <TouchableOpacity
                      style={styles.addrActionChip}
                      onPress={() => setSelectedOrderDetail(ord)}
                    >
                      <Text style={styles.addrActionChipText}>Details</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.reorderChip}
                      onPress={() => handleReorder(ord)}
                    >
                      <Text style={styles.reorderChipText}>Reorder</Text>
                    </TouchableOpacity>
                    {cancellable && !ord.cancellationRequested && (
                      <TouchableOpacity
                        style={[styles.addrActionChip, styles.addrDeleteChip]}
                        onPress={() => handleConfirmCancelOrder(ord)}
                      >
                        <Text style={styles.addrDeleteChipText}>Cancel</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>
            );
          })
        )}
          </>
        )}
      </View>

      {/* Saved Favorites */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionTitleRow}>
          <Icon name="heart-outline" size={18} color="#EF4444" />
          <Text style={styles.sectionTitle}>
            Saved Favorites ({wishlistProducts.length})
          </Text>
        </View>

        {wishlistProducts.length === 0 ? (
          <Text style={styles.emptyWishlistText}>
            No favorites yet. Tap the heart on any product to save it here!
          </Text>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.wishlistScroll}
          >
            {wishlistProducts.map((p) => (
              <TouchableOpacity
                key={p.id}
                style={styles.wishItemCard}
                onPress={() => setSelectedProduct(p)}
              >
                <Image
                  source={resolveProductImageSource(p.image)}
                  style={styles.wishItemImg}
                />
                <Text style={styles.wishItemName} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={styles.wishItemPrice}>₹{p.price}</Text>
                <View style={{ marginTop: 6 }}>
                  <QuantityControl product={p} size="sm" />
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>

      {/* Group 2: Smart Shopping Tools (Consolidated Intelligent Living Modules) */}
      <View style={styles.sectionCard}>
        <TouchableOpacity
          style={styles.sectionHeaderSpread}
          onPress={() => setShowSmartToolsDrawer((v) => !v)}
          activeOpacity={0.8}
        >
          <View style={styles.sectionTitleRow}>
            <Icon name="sparkles" size={18} color="#059669" />
            <View>
              <Text style={styles.sectionTitle}>2. Smart Shopping Tools</Text>
              <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                Budget &amp; Plan, Lists, Meals, My Kitchen, Spending &amp; Alerts
              </Text>
            </View>
          </View>
          <Icon
            name={showSmartToolsDrawer ? 'chevron-down' : 'chevron-forward'}
            size={17}
            color="#059669"
          />
        </TouchableOpacity>
        {showSmartToolsDrawer && (
          <View style={{ gap: 8, marginTop: 10 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('budget')}
                activeOpacity={0.8}
              >
                <Icon name="card-outline" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>Smart Budget &amp; Plan</Text>
                <Text style={{ fontSize: 10.5, color: '#047857' }}>Daily, weekly &amp; monthly</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('voice-scan')}
                activeOpacity={0.8}
              >
                <Icon name="clipboard-outline" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>Smart Shopping Lists</Text>
                <Text style={{ fontSize: 10.5, color: '#64748B' }}>Scan, voice &amp; checklists</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('recommended-meals')}
                activeOpacity={0.8}
              >
                <Icon name="fast-food-outline" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>Recipes &amp; Meal Planner</Text>
                <Text style={{ fontSize: 10.5, color: '#64748B' }}>Meals &amp; weekly planner</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('kitchen')}
                activeOpacity={0.8}
              >
                <Icon name="home-outline" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>My Kitchen</Text>
                <Text style={{ fontSize: 10.5, color: '#047857' }}>Inventory, low stock &amp; expiry</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('buy-again')}
                activeOpacity={0.8}
              >
                <Icon name="refresh" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>Buy Again</Text>
                <Text style={{ fontSize: 10.5, color: '#047857' }}>Reorder &amp; predictions</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('spending-savings')}
                activeOpacity={0.8}
              >
                <Icon name="sparkles" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>My Spending &amp; Savings</Text>
                <Text style={{ fontSize: 10.5, color: '#64748B' }}>Daily, weekly &amp; monthly</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('my-alerts')}
                activeOpacity={0.8}
              >
                <Icon name="notifications-outline" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>My Alerts</Text>
                <Text style={{ fontSize: 10.5, color: '#64748B' }}>Price drops &amp; reminders</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 12, padding: 11, gap: 3 }}
                onPress={() => setActiveTab('offers-for-you')}
                activeOpacity={0.8}
              >
                <Icon name="ticket-outline" size={18} color="#059669" />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>Offers for You</Text>
                <Text style={{ fontSize: 10.5, color: '#047857' }}>Deals &amp; coupons</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0',
                borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
              }}
              onPress={() => setActiveTab('healthy')}
              activeOpacity={0.8}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="leaf" size={18} color="#059669" />
                <View>
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>Healthy Shopping</Text>
                  <Text style={{ fontSize: 10.5, color: '#64748B' }}>Verified nutrition &amp; dietary tags</Text>
                </View>
              </View>
              <Icon name="chevron-forward" size={16} color="#64748B" />
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Group 3: Family & Benefits (Consolidated Family Hub, Subscriptions & Rewards Hub) */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionTitleRow}>
          <Icon name="gift" size={18} color="#059669" />
          <Text style={styles.sectionTitle}>3. Family &amp; Benefits</Text>
        </View>
        <View style={{ gap: 8, marginTop: 10 }}>
          <TouchableOpacity
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0',
              borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11,
            }}
            onPress={() => setActiveTab('family-hub')}
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="person" size={19} color="#059669" />
              <View>
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#065F46' }}>Family Shopping</Text>
                <Text style={{ fontSize: 10.5, color: '#047857' }}>Shared lists, household members &amp; family cart</Text>
              </View>
            </View>
            <Icon name="chevron-forward" size={16} color="#059669" />
          </TouchableOpacity>

          <TouchableOpacity
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0',
              borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11,
            }}
            onPress={() => setActiveTab('subscriptions')}
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="alarm-outline" size={19} color="#059669" />
              <View>
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>Grocery Subscriptions</Text>
                <Text style={{ fontSize: 10.5, color: '#64748B' }}>Recurring daily &amp; weekly schedules</Text>
              </View>
            </View>
            <Icon name="chevron-forward" size={16} color="#64748B" />
          </TouchableOpacity>

          <TouchableOpacity
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              backgroundColor: '#065F46', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11,
            }}
            onPress={() =>
              currentUser
                ? setActiveTab('rewards-hub')
                : openCheckoutAuthPrompt(
                    'protected_feature',
                    'Please log in or create an account to view Rewards & Benefits.'
                  )
            }
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="star" size={19} color="#FDE047" />
              <View>
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>Rewards &amp; Benefits</Text>
                <Text style={{ fontSize: 10.5, color: '#D1FAE5' }}>QuickMart Rewards, Refer &amp; Earn &amp; Plus Membership</Text>
              </View>
            </View>
            <Icon name="chevron-forward" size={16} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Group 4: Settings & Assistance */}
      <View style={styles.sectionCard}>
        <View style={[styles.sectionTitleRow, { marginBottom: 6 }]}>
          <Icon name="shield-checkmark-outline" size={18} color="#059669" />
          <Text style={styles.sectionTitle}>4. Settings &amp; Assistance</Text>
        </View>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={handleOpenPreferences}
        >
          <View style={styles.menuLeft}>
            <Icon name="sparkles" size={18} color="#059669" />
            <Text style={[styles.menuText, { color: '#065F46', fontWeight: '700' }]}>
              Shopping Preferences
            </Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#059669" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => setActiveTab('smart-assistant')}
        >
          <View style={styles.menuLeft}>
            <Icon name="bot" size={18} color="#059669" />
            <Text style={styles.menuText}>Smart Shopping Assistant</Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => {
            setSupportInitialTab('chat');
            setActiveTab('support-assistant');
          }}
        >
          <View style={styles.menuLeft}>
            <Icon name="help-buoy" size={18} color="#059669" />
            <Text style={[styles.menuText, { color: '#065F46', fontWeight: '700' }]}>
              Help &amp; Support (FAQ, Returns, Care)
            </Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => {
            setSupportInitialTab('product_request');
            setActiveTab('support-assistant');
          }}
        >
          <View style={styles.menuLeft}>
            <Icon name="add" size={18} color="#059669" />
            <Text style={styles.menuText}>Request a Missing Product</Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => {
            setSupportInitialTab('feedback');
            setActiveTab('support-assistant');
          }}
        >
          <View style={styles.menuLeft}>
            <Icon name="star" size={18} color="#F59E0B" />
            <Text style={styles.menuText}>Share App &amp; Service Feedback</Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        <TouchableOpacity style={styles.menuRow} onPress={handleSupport}>
          <View style={styles.menuLeft}>
            <Icon name="headset-outline" size={18} color="#3B82F6" />
            <Text style={styles.menuText}>24x7 Live Customer Care</Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={() =>
            currentUser
              ? setActiveTab('tracking')
              : openCheckoutAuthPrompt(
                  'protected_feature',
                  'Please log in or create an account to track your orders.'
                )
          }
        >
          <View style={styles.menuLeft}>
            <Icon name="bicycle" size={18} color="#10B981" />
            <Text style={styles.menuText}>Track Ongoing Delivery</Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.menuRow}
          onPress={() => openPolicy('privacy-policy')}
        >
          <View style={styles.menuLeft}>
            <Icon name="shield-checkmark-outline" size={18} color="#8B5CF6" />
            <Text style={styles.menuText}>Payment Safety &amp; Privacy</Text>
          </View>
          <Icon name="chevron-forward" size={16} color="#9CA3AF" />
        </TouchableOpacity>

        {currentUser && isBackendConfigured() && (
          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => {
              setChangePwdError('');
              setCurrentPasswordInput('');
              setNewPasswordInput('');
              setConfirmNewPasswordInput('');
              setChangePwdModalVisible(true);
            }}
          >
            <View style={styles.menuLeft}>
              <Icon name="lock-closed-outline" size={18} color="#059669" />
              <Text style={styles.menuText}>Change Password</Text>
            </View>
            <Icon name="chevron-forward" size={16} color="#9CA3AF" />
          </TouchableOpacity>
        )}

        {currentUser && (
          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => {
              setDeleteError('');
              setDeletePassword('');
              setDeleteReason('');
              setDeleteModalVisible(true);
            }}
          >
            <View style={styles.menuLeft}>
              <Icon name="trash-outline" size={18} color="#DC2626" />
              <Text style={[styles.menuText, { color: '#DC2626' }]}>Delete Account</Text>
            </View>
            <Icon name="chevron-forward" size={16} color="#DC2626" />
          </TouchableOpacity>
        )}
      </View>

      {/* Legal & Policies Card (Publicly Accessible) */}
      <View style={styles.sectionCard}>
        <View style={[styles.sectionTitleRow, { marginBottom: 6 }]}>
          <Icon name="document-text-outline" size={18} color="#059669" />
          <Text style={styles.sectionTitle}>Legal &amp; Policies</Text>
        </View>
        {PUBLIC_POLICIES.map((pol) => (
          <TouchableOpacity
            key={pol.slug}
            style={styles.menuRow}
            onPress={() => openPolicy(pol.slug)}
          >
            <View style={styles.menuLeft}>
              <Icon name="document-text-outline" size={17} color="#059669" />
              <Text style={styles.menuText}>{pol.shortTitle}</Text>
            </View>
            <Icon name="chevron-forward" size={16} color="#9CA3AF" />
          </TouchableOpacity>
        ))}
      </View>

      {/* Prominent Log Out Button (or Log In button if guest) */}
      {currentUser ? (
        <TouchableOpacity
          style={styles.logoutButton}
          onPress={() => setLogoutModalVisible(true)}
          activeOpacity={0.8}
        >
          <Icon name="log-out-outline" size={20} color="#DC2626" />
          <Text style={styles.logoutText}>Log Out Account</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={styles.loginBannerButton}
          onPress={() => setAuthScreen('login')}
          activeOpacity={0.85}
        >
          <Icon name="person" size={20} color="#FFFFFF" />
          <Text style={styles.loginBannerText}>Log In or Create Account</Text>
        </TouchableOpacity>
      )}

      <View style={styles.footerInfo}>
        <Text style={styles.footerBrand}>⚡ QuickMart v1.0.0</Text>
        <Text style={styles.footerDesc}>
          QuickMart • Fast Grocery & Essentials Delivery (₹ INR)
        </Text>
      </View>

      {/* Logout Confirmation In-App Modal */}
      <Modal
        visible={logoutModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLogoutModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.logoutModalCard}>
            <View style={styles.logoutIconCircle}>
              <Icon name="log-out-outline" size={30} color="#DC2626" />
            </View>
            <Text style={styles.logoutModalTitle}>Log Out of QuickMart?</Text>
            <Text style={styles.logoutModalDesc}>
              Are you sure you want to log out, {displayName}? Private cached addresses will be cleared from this device.
            </Text>

            <View style={styles.logoutModalActions}>
              <TouchableOpacity
                style={styles.cancelLogoutBtn}
                onPress={() => setLogoutModalVisible(false)}
                activeOpacity={0.7}
              >
                <Text style={styles.cancelLogoutText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.confirmLogoutBtn}
                onPress={async () => {
                  setLogoutModalVisible(false);
                  await logout();
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.confirmLogoutText}>Log Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Change Password Modal */}
      <Modal
        visible={changePwdModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!changingPassword) setChangePwdModalVisible(false); }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Change Password</Text>
              <TouchableOpacity
                onPress={() => !changingPassword && setChangePwdModalVisible(false)}
              >
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12.5, color: '#475569', lineHeight: 18, marginBottom: 12 }}>
              Updating your password revokes other active sessions for your account.
            </Text>

            {changePwdError ? (
              <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: '600', marginBottom: 8 }}>
                {changePwdError}
              </Text>
            ) : null}

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Current Password *</Text>
              <TextInput
                style={styles.modalInput}
                value={currentPasswordInput}
                onChangeText={setCurrentPasswordInput}
                placeholder="Enter current password"
                secureTextEntry
                autoComplete="current-password"
                editable={!changingPassword}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>New Password (min 8 characters) *</Text>
              <TextInput
                style={styles.modalInput}
                value={newPasswordInput}
                onChangeText={setNewPasswordInput}
                placeholder="Enter new password"
                secureTextEntry
                autoComplete="new-password"
                editable={!changingPassword}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Confirm New Password *</Text>
              <TextInput
                style={styles.modalInput}
                value={confirmNewPasswordInput}
                onChangeText={setConfirmNewPasswordInput}
                placeholder="Re-enter new password"
                secureTextEntry
                autoComplete="new-password"
                editable={!changingPassword}
              />
            </View>

            <View style={styles.logoutModalActions}>
              <TouchableOpacity
                style={styles.cancelLogoutBtn}
                onPress={() => setChangePwdModalVisible(false)}
                disabled={changingPassword}
              >
                <Text style={styles.cancelLogoutText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.confirmLogoutBtn, { backgroundColor: '#059669' }]}
                onPress={handleChangePassword}
                disabled={changingPassword}
              >
                {changingPassword ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.confirmLogoutText}>Update Password</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Verify Email OTP Modal */}
      <Modal
        visible={otpModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!otpSending && !otpVerifying) setOtpModalVisible(false); }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Verify Email (OTP)</Text>
              <TouchableOpacity
                onPress={() => !otpSending && !otpVerifying && setOtpModalVisible(false)}
              >
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12.5, color: '#475569', lineHeight: 18, marginBottom: 12 }}>
              Request a 6-digit verification code for {displayEmail} and enter it below.
            </Text>

            {otpErrorMsg ? (
              <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: '600', marginBottom: 8 }}>
                {otpErrorMsg}
              </Text>
            ) : null}

            {otpStatusMsg ? (
              <Text style={{ fontSize: 12, color: '#047857', fontWeight: '600', marginBottom: 8 }}>
                {otpStatusMsg}
              </Text>
            ) : null}

            <TouchableOpacity
              style={[
                styles.editProfileBtn,
                {
                  alignSelf: 'flex-start',
                  marginBottom: 12,
                  backgroundColor: '#EFF6FF',
                  borderColor: '#BFDBFE',
                },
              ]}
              onPress={handleSendEmailOtp}
              disabled={otpSending || otpVerifying}
            >
              {otpSending ? (
                <ActivityIndicator color="#1D4ED8" size="small" />
              ) : (
                <Text style={[styles.editProfileText, { color: '#1D4ED8' }]}>
                  Send 6-Digit Code
                </Text>
              )}
            </TouchableOpacity>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Verification Code (6 digits)</Text>
              <TextInput
                style={styles.modalInput}
                value={otpInput}
                onChangeText={setOtpInput}
                placeholder="123456"
                keyboardType="number-pad"
                maxLength={6}
                editable={!otpVerifying}
              />
            </View>

            <View style={styles.logoutModalActions}>
              <TouchableOpacity
                style={styles.cancelLogoutBtn}
                onPress={() => setOtpModalVisible(false)}
                disabled={otpSending || otpVerifying}
              >
                <Text style={styles.cancelLogoutText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.confirmLogoutBtn, { backgroundColor: '#059669' }]}
                onPress={handleVerifyEmailOtp}
                disabled={otpSending || otpVerifying}
              >
                {otpVerifying ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.confirmLogoutText}>Verify Email</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Self-Service Delete Account Modal */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!deletingAccount) setDeleteModalVisible(false); }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: '#DC2626' }]}>Delete Account</Text>
              <TouchableOpacity
                onPress={() => !deletingAccount && setDeleteModalVisible(false)}
              >
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12.5, color: '#475569', lineHeight: 18, marginBottom: 12 }}>
              This permanently removes your saved addresses, carts, kitchen items, and personal
              identifiers. Order/payment accounting records are anonymized. Active ongoing orders
              must be completed or cancelled before deletion.
            </Text>

            {deleteError ? (
              <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: '600', marginBottom: 8 }}>
                {deleteError}
              </Text>
            ) : null}

            {isBackendConfigured() && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Confirm Password *</Text>
                <TextInput
                  style={styles.modalInput}
                  value={deletePassword}
                  onChangeText={setDeletePassword}
                  placeholder="Enter your password"
                  secureTextEntry
                  editable={!deletingAccount}
                />
              </View>
            )}

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Reason (Optional)</Text>
              <TextInput
                style={styles.modalInput}
                value={deleteReason}
                onChangeText={setDeleteReason}
                placeholder="Optional feedback"
                maxLength={200}
                editable={!deletingAccount}
              />
            </View>

            <View style={styles.logoutModalActions}>
              <TouchableOpacity
                style={styles.cancelLogoutBtn}
                onPress={() => setDeleteModalVisible(false)}
                disabled={deletingAccount}
              >
                <Text style={styles.cancelLogoutText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.confirmLogoutBtn}
                onPress={handleDeleteAccount}
                disabled={deletingAccount}
              >
                {deletingAccount ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.confirmLogoutText}>Delete Account</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Order Details Modal (Task 10) */}
      <Modal
        visible={Boolean(selectedOrderDetail)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedOrderDetail(null)}
      >
        <View style={styles.modalOverlay}>
          {selectedOrderDetail && (
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>
                    Order #{selectedOrderDetail.orderId || selectedOrderDetail.id}
                  </Text>
                  <Text style={styles.orderDateText}>
                    {formatOrderDate(selectedOrderDetail.createdAt)} •{' '}
                    {selectedOrderDetail.orderStatus || selectedOrderDetail.status}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSelectedOrderDetail(null)}>
                  <Icon name="close" size={22} color="#6B7280" />
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
                <Text style={styles.detailSubHead}>Delivery Address</Text>
                <Text style={styles.detailText}>
                  {selectedOrderDetail.deliveryAddress || 'Address snapshot saved'}
                </Text>

                {selectedOrderDetail.deliveryInstructions ? (
                  <>
                    <Text style={styles.detailSubHead}>Instructions</Text>
                    <Text style={styles.detailText}>
                      {selectedOrderDetail.deliveryInstructions}
                    </Text>
                  </>
                ) : null}

                <Text style={styles.detailSubHead}>Ordered Products</Text>
                {(selectedOrderDetail.itemSnapshots &&
                  selectedOrderDetail.itemSnapshots.length > 0
                  ? selectedOrderDetail.itemSnapshots
                  : selectedOrderDetail.items.map((it) => ({
                    productId: it.product.id,
                    productName: it.product.name,
                    unit: it.product.weightOrSize || '1 unit',
                    quantity: it.quantity,
                    unitPrice: it.selectedVariant ? it.selectedVariant.price : it.product.price,
                    lineTotal:
                      (it.selectedVariant ? it.selectedVariant.price : it.product.price) *
                      it.quantity,
                  }))
                ).map((snap, i) => (
                  <View key={`${snap.productId}-${i}`} style={styles.detailItemRow}>
                    <Text style={styles.detailItemName} numberOfLines={1}>
                      {snap.productName} ({snap.unit}) × {snap.quantity}
                    </Text>
                    <Text style={styles.detailItemPrice}>
                      {formatPaise(toPaise(snap.lineTotal))}
                    </Text>
                  </View>
                ))}

                <View style={styles.detailBillBox}>
                  <View style={styles.detailItemRow}>
                    <Text style={styles.detailText}>Subtotal</Text>
                    <Text style={styles.detailText}>
                      {formatPaise(toPaise(selectedOrderDetail.subtotal))}
                    </Text>
                  </View>
                  {selectedOrderDetail.discount > 0 && (
                    <View style={styles.detailItemRow}>
                      <Text style={[styles.detailText, { color: '#059669' }]}>Discount</Text>
                      <Text style={[styles.detailText, { color: '#059669' }]}>
                        -{formatPaise(toPaise(selectedOrderDetail.discount))}
                      </Text>
                    </View>
                  )}
                  <View style={styles.detailItemRow}>
                    <Text style={styles.detailText}>Delivery + Handling + Tax</Text>
                    <Text style={styles.detailText}>
                      {formatPaise(
                        toPaise(selectedOrderDetail.deliveryFee || 0) +
                        toPaise(selectedOrderDetail.handlingFee || 0) +
                        toPaise(selectedOrderDetail.tax || 0)
                      )}
                    </Text>
                  </View>
                  <View style={styles.detailItemRow}>
                    <Text style={styles.orderTotalText}>Total Payable</Text>
                    <Text style={styles.orderTotalText}>
                      {formatPaise(toPaise(selectedOrderDetail.totalAmount ?? selectedOrderDetail.total))}
                    </Text>
                  </View>
                  <Text style={styles.orderDateText}>
                    Payment Method: {selectedOrderDetail.paymentMethod}
                  </Text>
                  <Text style={styles.orderDateText}>
                    Payment Status: {selectedOrderDetail.paymentStatus || 'Pending'}
                    {selectedOrderDetail.refundStatus ? ` • Refund: ${selectedOrderDetail.refundStatus}` : ''}
                  </Text>
                  <Text style={styles.orderDateText}>
                    Payment Date: {formatOrderDate(selectedOrderDetail.paymentCompletedAt || selectedOrderDetail.createdAt)}
                  </Text>
                  <Text style={styles.orderDateText}>
                    Transaction Ref: {selectedOrderDetail.transactionReference || selectedOrderDetail.gatewayOrderId || 'COD / Pending'}
                  </Text>
                  <Text style={[styles.orderDateText, { marginTop: 2, fontSize: 10.5, color: '#64748B' }]}>
                    Privacy Protected: Only masked gateway reference stored (no card/CVV/UPI PIN).
                  </Text>
                </View>
              </ScrollView>

              <View style={[styles.detailFooterRow, { flexWrap: 'wrap' }]}>
                <TouchableOpacity
                  style={styles.detailReorderBtn}
                  onPress={() => handleReorder(selectedOrderDetail)}
                >
                  <Text style={styles.detailReorderBtnText}>Reorder Items</Text>
                </TouchableOpacity>
                {evaluateReturnEligibility(selectedOrderDetail).eligible && (
                  <>
                    <TouchableOpacity
                      style={[styles.detailReorderBtn, { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#059669' }]}
                      onPress={() => handleImportDeliveredToKitchen(selectedOrderDetail)}
                    >
                      <Text style={[styles.detailReorderBtnText, { color: '#065F46' }]}>
                        Import to Kitchen
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.detailCancelBtn}
                      onPress={() => {
                        setSelectedReturnReason(RETURN_REASONS[0]);
                        setReturnNotes('');
                        setReturnModalOrder(selectedOrderDetail);
                      }}
                    >
                      <Text style={styles.detailCancelBtnText}>Request Return</Text>
                    </TouchableOpacity>
                  </>
                )}
                {isCancellableOrderStatus(
                  String(selectedOrderDetail.orderStatus || selectedOrderDetail.status)
                ) &&
                  !selectedOrderDetail.cancellationRequested && (
                    <TouchableOpacity
                      style={styles.detailCancelBtn}
                      onPress={() => handleConfirmCancelOrder(selectedOrderDetail)}
                    >
                      <Text style={styles.detailCancelBtnText}>Cancel</Text>
                    </TouchableOpacity>
                  )}
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Edit Profile Modal */}
      <Modal
        visible={editModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEditModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Profile</Text>
              <TouchableOpacity onPress={() => setEditModalVisible(false)}>
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Full Name</Text>
              <TextInput
                style={styles.modalInput}
                value={editName}
                onChangeText={setEditName}
                placeholder="Your Name"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Mobile Number (10 digits)</Text>
              <TextInput
                style={styles.modalInput}
                value={editMobile}
                onChangeText={(t) => setEditMobile(t.replace(/\D/g, ''))}
                placeholder="10-digit mobile"
                keyboardType="phone-pad"
                maxLength={10}
              />
            </View>

            <TouchableOpacity
              style={styles.saveProfileBtn}
              onPress={handleSaveProfile}
              disabled={savingProfile}
            >
              {savingProfile ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.saveProfileBtnText}>Save Changes</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Shopping Preferences Modal */}
      <Modal
        visible={prefsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPrefsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Shopping Preferences</Text>
              <TouchableOpacity onPress={() => setPrefsModalVisible(false)}>
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              <Text style={[styles.inputLabel, { marginBottom: 6 }]}>Preferred Dietary Collections</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                {HEALTHY_COLLECTIONS.slice(0, 8).map((col) => {
                  const selected = prefDietary.includes(col.id);
                  return (
                    <TouchableOpacity
                      key={col.id}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: selected ? '#059669' : '#F1F5F9',
                        borderWidth: 1,
                        borderColor: selected ? '#059669' : '#E2E8F0',
                      }}
                      onPress={() => handleToggleDietaryPref(col.id)}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: selected ? '#FFFFFF' : '#334155' }}>
                        {col.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' }}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>Personalized Offers &amp; Predictions</Text>
                  <Text style={{ fontSize: 11, color: '#64748B' }}>Show order-history based offers and restock suggestions</Text>
                </View>
                <Switch
                  value={prefPersonalization}
                  onValueChange={setPrefPersonalization}
                  trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                  thumbColor={prefPersonalization ? '#059669' : '#94A3B8'}
                />
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' }}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>Promotional Alerts</Text>
                  <Text style={{ fontSize: 11, color: '#64748B' }}>Local notification preferences for offers &amp; deals</Text>
                </View>
                <Switch
                  value={notificationPreferences.promotionalOffers}
                  onValueChange={togglePromotionalNotifications}
                  trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                  thumbColor={notificationPreferences.promotionalOffers ? '#059669' : '#94A3B8'}
                />
              </View>

              <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' }}>
                <Text style={[styles.inputLabel, { marginBottom: 6 }]}>Kitchen Expiry Reminder Window</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {([3, 7, 15, 30] as ReminderWindowOption[]).map((days) => {
                    const active = prefReminderDays === days;
                    return (
                      <TouchableOpacity
                        key={String(days)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          borderRadius: 10,
                          backgroundColor: active ? '#059669' : '#F1F5F9',
                          borderWidth: 1,
                          borderColor: active ? '#059669' : '#E2E8F0',
                        }}
                        onPress={() => setPrefReminderDays(days)}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '800', color: active ? '#FFFFFF' : '#334155' }}>
                          {days}d
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            </ScrollView>

            <TouchableOpacity
              style={[styles.saveProfileBtn, { marginTop: 12 }]}
              onPress={handleSaveShoppingPreferences}
            >
              <Text style={styles.saveProfileBtnText}>Save Preferences</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Cancellation Reason Modal */}
      <Modal
        visible={Boolean(cancelModalOrder)}
        transparent
        animationType="fade"
        onRequestClose={() => setCancelModalOrder(null)}
      >
        <View style={styles.modalOverlay}>
          {cancelModalOrder && (
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  Cancel Order #{cancelModalOrder.orderId || cancelModalOrder.id}
                </Text>
                <TouchableOpacity onPress={() => setCancelModalOrder(null)}>
                  <Icon name="close" size={22} color="#6B7280" />
                </TouchableOpacity>
              </View>
              <Text style={{ fontSize: 11.5, color: '#475569', marginBottom: 10 }}>
                {evaluateCancellationEligibility(cancelModalOrder).policyNote}
              </Text>
              <View style={{ gap: 6, marginBottom: 12 }}>
                {CANCELLATION_REASONS.map((r) => {
                  const active = selectedCancelReason === r;
                  return (
                    <TouchableOpacity
                      key={r}
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: active ? '#059669' : '#E2E8F0',
                        backgroundColor: active ? '#ECFDF5' : '#FFFFFF',
                      }}
                      onPress={() => setSelectedCancelReason(r)}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: active ? '800' : '600', color: '#0F172A' }}>
                        {r}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity
                style={[styles.confirmLogoutBtn, { width: '100%', paddingVertical: 12, alignItems: 'center' }]}
                onPress={handleSubmitCancellation}
              >
                <Text style={styles.confirmLogoutText}>Submit Cancellation Request</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>

      {/* Item-Level Return Request Modal */}
      <Modal
        visible={Boolean(returnModalOrder)}
        transparent
        animationType="slide"
        onRequestClose={() => setReturnModalOrder(null)}
      >
        <View style={styles.modalOverlay}>
          {returnModalOrder && (
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  Request Return #{returnModalOrder.orderId || returnModalOrder.id}
                </Text>
                <TouchableOpacity onPress={() => setReturnModalOrder(null)}>
                  <Icon name="close" size={22} color="#6B7280" />
                </TouchableOpacity>
              </View>
              <Text style={{ fontSize: 11.5, color: '#92400E', backgroundColor: '#FFFBEB', padding: 8, borderRadius: 8, marginBottom: 10 }}>
                {evaluateReturnEligibility(returnModalOrder).policyNotice}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {RETURN_REASONS.map((r) => {
                  const active = selectedReturnReason === r;
                  return (
                    <TouchableOpacity
                      key={r}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: active ? '#059669' : '#E2E8F0',
                        backgroundColor: active ? '#059669' : '#F8FAFC',
                      }}
                      onPress={() => setSelectedReturnReason(r)}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? '#FFFFFF' : '#334155' }}>
                        {r}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TextInput
                style={[styles.modalInput, { minHeight: 60, marginBottom: 12 }]}
                value={returnNotes}
                onChangeText={setReturnNotes}
                placeholder="Describe affected items or quantity..."
                multiline
              />
              <TouchableOpacity
                style={styles.saveProfileBtn}
                onPress={handleSubmitReturnRequest}
              >
                <Text style={styles.saveProfileBtnText}>Submit Return for Review</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>

      <RepeatOrderModal
        visible={Boolean(repeatModalOrder)}
        order={repeatModalOrder}
        onClose={() => setRepeatModalOrder(null)}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  content: {
    padding: 16,
    paddingBottom: 90,
  },
  profileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    marginRight: 14,
  },
  profileMeta: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  userName: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  vipBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    gap: 3,
  },
  vipText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#92400E',
  },
  userEmail: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 2,
  },
  userPhone: {
    fontSize: 12,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  editProfileBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  editProfileText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  sectionHeaderSpread: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  addAddrSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  addAddrSmallBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  emptyAddressBox: {
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    alignItems: 'center',
  },
  emptyAddressTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#374151',
    marginBottom: 4,
  },
  emptyAddressSub: {
    fontSize: 11.5,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: 10,
  },
  emptyAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  emptyAddBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  addressItem: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    marginBottom: 10,
    backgroundColor: '#FFFFFF',
  },
  addressItemSelected: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
  },
  addressLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  radioDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#9CA3AF',
    marginTop: 2,
  },
  radioDotSelected: {
    borderColor: '#10B981',
    backgroundColor: '#10B981',
  },
  addrBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  addressTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1F2937',
  },
  addrTypeBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  addrTypeBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#065F46',
  },
  defaultBadge: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  defaultBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#1E40AF',
  },
  addressDetail: {
    fontSize: 11.5,
    color: '#4B5563',
    marginTop: 3,
    lineHeight: 16,
  },
  addressPhoneLine: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 3,
  },
  addrActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0,0,0,0.06)',
  },
  addrActionChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  addrActionChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#374151',
  },
  addrDeleteChip: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  addrDeleteChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },
  emptyWishlistText: {
    fontSize: 12,
    color: '#9CA3AF',
    fontStyle: 'italic',
    paddingVertical: 8,
  },
  wishlistScroll: {
    gap: 10,
    marginTop: 10,
  },
  wishItemCard: {
    width: 100,
    alignItems: 'center',
    padding: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  wishItemImg: {
    width: 60,
    height: 60,
    borderRadius: 8,
    marginBottom: 6,
  },
  wishItemName: {
    fontSize: 11,
    fontWeight: '600',
    color: '#374151',
    textAlign: 'center',
  },
  wishItemPrice: {
    fontSize: 12,
    fontWeight: '800',
    color: '#111827',
    marginTop: 2,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  menuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  menuText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
  },
  logoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    borderRadius: 16,
    paddingVertical: 14,
    marginTop: 6,
    marginBottom: 16,
    gap: 8,
  },
  logoutText: {
    color: '#DC2626',
    fontSize: 15,
    fontWeight: '800',
  },
  footerInfo: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  footerBrand: {
    fontSize: 12,
    fontWeight: '800',
    color: '#374151',
  },
  footerDesc: {
    fontSize: 10,
    color: '#9CA3AF',
    marginTop: 2,
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  inputGroup: {
    marginBottom: 12,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 4,
  },
  modalInput: {
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14,
    backgroundColor: '#F9FAFB',
    color: '#111827',
  },
  saveProfileBtn: {
    backgroundColor: '#059669',
    borderRadius: 12,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  saveProfileBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  guestAvatar: {
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    elevation: 8,
  },
  logoutIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  logoutModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 8,
    textAlign: 'center',
  },
  logoutModalDesc: {
    fontSize: 13,
    color: '#6B7280',
    lineHeight: 19,
    textAlign: 'center',
    marginBottom: 20,
    paddingHorizontal: 8,
  },
  logoutModalActions: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  cancelLogoutBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F9FAFB',
  },
  cancelLogoutText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  confirmLogoutBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmLogoutText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  loginBannerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#059669',
    borderRadius: 16,
    paddingVertical: 14,
    marginTop: 6,
    marginBottom: 16,
    gap: 8,
  },
  loginBannerText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  adminHubBannerCard: {
    backgroundColor: '#ECFDF5',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1.5,
    borderColor: '#A7F3D0',
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
  },
  adminHubBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  adminHubShield: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminRoleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  adminHubTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#065F46',
  },
  adminLivePill: {
    backgroundColor: '#059669',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  adminLivePillText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  adminHubDesc: {
    fontSize: 12,
    color: '#047857',
    marginTop: 2,
    lineHeight: 16,
  },
  adminHubLaunchBtn: {
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    gap: 8,
  },
  adminHubLaunchText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  adminTagBadge: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  adminTagText: {
    color: '#059669',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  orderTabsRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
    gap: 4,
  },
  orderTabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  orderTabBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  orderTabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
  },
  orderTabTextActive: {
    color: '#059669',
  },
  orderCard: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#F9FAFB',
  },
  orderCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  orderIdText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#111827',
  },
  orderDateText: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 1,
  },
  orderStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  orderStatusActive: {
    backgroundColor: '#DBEAFE',
  },
  orderStatusDelivered: {
    backgroundColor: '#DCFCE7',
  },
  orderStatusCancelled: {
    backgroundColor: '#FEE2E2',
  },
  orderStatusText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1F2937',
  },
  orderItemsSummary: {
    fontSize: 12,
    color: '#4B5563',
    marginBottom: 8,
  },
  orderBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  orderTotalText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#059669',
  },
  orderActionsWrap: {
    flexDirection: 'row',
    gap: 6,
  },
  reorderChip: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  reorderChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#065F46',
  },
  detailSubHead: {
    fontSize: 11,
    fontWeight: '800',
    color: '#6B7280',
    textTransform: 'uppercase',
    marginTop: 10,
    marginBottom: 4,
  },
  detailText: {
    fontSize: 12,
    color: '#374151',
    lineHeight: 17,
  },
  detailItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
    gap: 8,
  },
  detailItemName: {
    flex: 1,
    fontSize: 12,
    color: '#1F2937',
    fontWeight: '600',
  },
  detailItemPrice: {
    fontSize: 12,
    fontWeight: '800',
    color: '#111827',
  },
  detailBillBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  detailFooterRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  detailReorderBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  detailReorderBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  detailCancelBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  detailCancelBtnText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '800',
  },
});
