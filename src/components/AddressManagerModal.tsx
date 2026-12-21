import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import { AddressTypeLabel, DeliveryAddress } from '../types';
import {
  AddressFormInput,
  evaluatePinServiceability,
  findDuplicateAddress,
  getSampleServiceablePinSummary,
  normalizeAddressType,
  validateAddressInput,
} from '../services/addressService';
import { detectCurrentForegroundLocation } from '../services/locationService';
import { extractTenDigitPhone } from '../services/authService';

export const AddressManagerModal: React.FC = () => {
  const {
    addressModalVisible,
    addressModalInitialMode,
    editingAddressTarget,
    closeAddressModal,
    addresses,
    selectedDeliveryAddress,
    setSelectedDeliveryAddress,
    saveAddressEntry,
    setDefaultDeliveryAddress,
    deleteDeliveryAddress,
    currentUser,
    customerProfile,
  } = useApp();

  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);

  // 13 Required Address Form Fields (Task 3)
  const [customerName, setCustomerName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [houseNumber, setHouseNumber] = useState('');
  const [buildingName, setBuildingName] = useState('');
  const [street, setStreet] = useState('');
  const [locality, setLocality] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [stateName, setStateName] = useState('Karnataka');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('India');
  const [addressType, setAddressType] = useState<AddressTypeLabel>('Home');
  const [isDefault, setIsDefault] = useState<boolean>(false);

  // GPS Coordinates & Detection Feedback (Task 4)
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationBanner, setLocationBanner] = useState<{
    tone: 'success' | 'warning';
    text: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const populateFormForNew = () => {
    setEditingId(null);
    setCustomerName(customerProfile?.fullName || currentUser?.name || '');
    setPhoneNumber(
      extractTenDigitPhone(customerProfile?.phoneNumber || currentUser?.mobile || '')
    );
    setHouseNumber('');
    setBuildingName('');
    setStreet('');
    setLocality('');
    setLandmark('');
    setCity('Bengaluru');
    setStateName('Karnataka');
    setPostalCode('');
    setCountry('India');
    setAddressType('Home');
    setIsDefault(addresses.length === 0);
    setLatitude(null);
    setLongitude(null);
    setLocationBanner(null);
    setFormError(null);
  };

  const populateFormForEdit = (addr: DeliveryAddress) => {
    setEditingId(addr.id);
    setCustomerName(addr.customerName || addr.name || '');
    setPhoneNumber(extractTenDigitPhone(addr.phoneNumber || addr.phone || ''));
    setHouseNumber(addr.houseNumber || addr.flat || '');
    setBuildingName(addr.buildingName || '');
    setStreet(addr.street || '');
    setLocality(addr.locality || addr.city || '');
    setLandmark(addr.landmark || '');
    setCity(addr.city || 'Bengaluru');
    setStateName(addr.state || 'Karnataka');
    setPostalCode(addr.postalCode || addr.pincode || '');
    setCountry(addr.country || 'India');
    setAddressType(normalizeAddressType(addr.addressType || addr.type || addr.title));
    setIsDefault(Boolean(addr.isDefault));
    setLatitude(typeof addr.latitude === 'number' ? addr.latitude : null);
    setLongitude(typeof addr.longitude === 'number' ? addr.longitude : null);
    setLocationBanner(null);
    setFormError(null);
  };

  useEffect(() => {
    if (addressModalVisible) {
      if (editingAddressTarget) {
        populateFormForEdit(editingAddressTarget);
        setMode('form');
      } else if (addressModalInitialMode === 'add') {
        populateFormForNew();
        setMode('form');
      } else {
        setMode('list');
        setFormError(null);
        setLocationBanner(null);
      }
    }
  }, [addressModalVisible, addressModalInitialMode, editingAddressTarget]);

  const handleUseCurrentLocation = async () => {
    setFormError(null);
    setDetectingLocation(true);
    setLocationBanner(null);

    const res = await detectCurrentForegroundLocation();
    setDetectingLocation(false);

    if (mode !== 'form') {
      populateFormForNew();
      setMode('form');
    }

    if (res.status === 'success') {
      setLatitude(res.latitude);
      setLongitude(res.longitude);
      if (res.detectedFields.houseNumber) setHouseNumber(res.detectedFields.houseNumber);
      if (res.detectedFields.buildingName) setBuildingName(res.detectedFields.buildingName);
      if (res.detectedFields.street) setStreet(res.detectedFields.street);
      if (res.detectedFields.locality) setLocality(res.detectedFields.locality);
      if (res.detectedFields.city) setCity(res.detectedFields.city);
      if (res.detectedFields.state) setStateName(res.detectedFields.state);
      if (res.detectedFields.postalCode) setPostalCode(res.detectedFields.postalCode);
      if (res.detectedFields.country) setCountry(res.detectedFields.country);

      setLocationBanner({
        tone: 'success',
        text: res.message,
      });
    } else {
      setLocationBanner({
        tone: 'warning',
        text: res.message,
      });
    }
  };

  const handleSave = async () => {
    setFormError(null);
    const payload: AddressFormInput = {
      customerName,
      phoneNumber,
      houseNumber,
      buildingName,
      street,
      locality,
      landmark,
      city,
      state: stateName,
      postalCode,
      country,
      latitude,
      longitude,
      addressType,
      isDefault,
    };

    const check = validateAddressInput(payload);
    if (!check.valid) {
      setFormError(check.error || 'Please fill all required address fields.');
      return;
    }

    const dup = findDuplicateAddress(payload, addresses, editingId || undefined);
    if (dup) {
      setFormError(
        `A matching ${dup.addressType || dup.title} address already exists (${dup.postalCode || dup.pincode}). Edit the existing record instead of creating a duplicate.`
      );
      return;
    }

    setSaving(true);
    try {
      await saveAddressEntry(payload, editingId || undefined);
      setMode('list');
      closeAddressModal();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save address. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = (addr: DeliveryAddress) => {
    Alert.alert(
      'Delete Delivery Address',
      `Are you sure you want to delete this ${
        addr.addressType || addr.title || 'saved'
      } address (${addr.postalCode || addr.pincode})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteDeliveryAddress(addr.id);
          },
        },
      ]
    );
  };

  const livePinEval = postalCode.trim().length > 0 ? evaluatePinServiceability(postalCode) : null;

  return (
    <Modal
      visible={addressModalVisible}
      transparent
      animationType="slide"
      onRequestClose={closeAddressModal}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              {mode === 'form' && (
                <TouchableOpacity
                  style={styles.backIconBtn}
                  onPress={() => {
                    setMode('list');
                    setFormError(null);
                  }}
                >
                  <Icon name="chevron-down" size={18} color="#374151" />
                </TouchableOpacity>
              )}
              <Icon name="location" size={20} color="#059669" />
              <Text style={styles.headerTitle}>
                {mode === 'form'
                  ? editingId
                    ? 'Edit Delivery Address'
                    : 'Add New Delivery Address'
                  : 'Select Delivery Location'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={closeAddressModal}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Icon name="close" size={22} color="#6B7280" />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollBody}
          >
            {mode === 'list' ? (
              <>
                {/* Current Location Quick Action */}
                <TouchableOpacity
                  style={styles.gpsCardBtn}
                  onPress={handleUseCurrentLocation}
                  disabled={detectingLocation}
                  activeOpacity={0.85}
                >
                  <View style={styles.gpsIconCircle}>
                    {detectingLocation ? (
                      <ActivityIndicator size="small" color="#059669" />
                    ) : (
                      <Icon name="navigate" size={18} color="#059669" />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.gpsCardTitle}>Use Current Location</Text>
                    <Text style={styles.gpsCardSubtitle}>
                      Foreground GPS + reverse geocoding (editable fallback)
                    </Text>
                  </View>
                  <Icon name="chevron-forward" size={16} color="#059669" />
                </TouchableOpacity>

                {/* Single Address Per Order & Privacy Notice */}
                <View
                  style={{
                    backgroundColor: '#F8FAFC',
                    borderWidth: 1,
                    borderColor: '#E2E8F0',
                    borderRadius: 10,
                    padding: 9,
                    marginBottom: 8,
                  }}
                >
                  <Text style={{ fontSize: 11, color: '#475569' }}>
                    One delivery address applies per order. Recipient details are kept private (split-address delivery awaits centralized logistics approval).
                  </Text>
                </View>

                {/* Add New Address Button */}
                <TouchableOpacity
                  style={styles.addNewBtn}
                  onPress={() => {
                    populateFormForNew();
                    setMode('form');
                  }}
                  activeOpacity={0.85}
                >
                  <Icon name="add" size={18} color="#FFFFFF" />
                  <Text style={styles.addNewBtnText}>Add New Address</Text>
                </TouchableOpacity>

                {/* Sample Service Areas Disclosure */}
                <View style={styles.sampleNoticeBox}>
                  <Icon name="shield-checkmark" size={14} color="#047857" />
                  <Text style={styles.sampleNoticeText}>
                    Sample Service Areas active: {getSampleServiceablePinSummary()}
                  </Text>
                </View>

                <Text style={styles.sectionHeading}>
                  Saved Addresses ({addresses.length})
                </Text>

                {addresses.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Icon name="location-outline" size={32} color="#9CA3AF" />
                    <Text style={styles.emptyTitle}>No saved addresses yet</Text>
                    <Text style={styles.emptySubtitle}>
                      Add your Home, Work, or Other delivery address to check availability and place orders.
                    </Text>
                  </View>
                ) : (
                  addresses.map((addr) => {
                    const isSelected = selectedDeliveryAddress?.id === addr.id;
                    const typeLabel = normalizeAddressType(
                      addr.addressType || addr.type || addr.title
                    );
                    const pinEval = evaluatePinServiceability(addr.postalCode || addr.pincode);
                    const typeIcon =
                      typeLabel === 'Home'
                        ? 'home'
                        : typeLabel === 'Work'
                        ? 'business'
                        : 'location';

                    return (
                      <View
                        key={addr.id}
                        style={[
                          styles.addrCard,
                          isSelected && styles.addrCardSelected,
                        ]}
                      >
                        <TouchableOpacity
                          style={styles.addrSelectArea}
                          onPress={() => {
                            setSelectedDeliveryAddress(addr);
                            closeAddressModal();
                          }}
                          activeOpacity={0.8}
                        >
                          <View
                            style={[
                              styles.radioOuter,
                              isSelected && styles.radioOuterSelected,
                            ]}
                          >
                            {isSelected && <View style={styles.radioInner} />}
                          </View>

                          <View style={{ flex: 1 }}>
                            <View style={styles.badgeRow}>
                              <View style={styles.typeBadge}>
                                <Icon name={typeIcon} size={11} color="#065F46" />
                                <Text style={styles.typeBadgeText}>{typeLabel.toUpperCase()}</Text>
                              </View>

                              {addr.isDefault && (
                                <View style={styles.defaultBadge}>
                                  <Text style={styles.defaultBadgeText}>DEFAULT</Text>
                                </View>
                              )}

                              <View
                                style={[
                                  styles.servicePill,
                                  pinEval.isServiceable
                                    ? styles.servicePillOk
                                    : styles.servicePillNo,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.servicePillText,
                                    pinEval.isServiceable
                                      ? styles.servicePillTextOk
                                      : styles.servicePillTextNo,
                                  ]}
                                >
                                  {pinEval.isServiceable
                                    ? pinEval.estimatedDelivery
                                      ? `Available • ${pinEval.estimatedDelivery}`
                                      : 'Available (Sample)'
                                    : 'Unserviceable PIN'}
                                </Text>
                              </View>
                            </View>

                            <Text style={styles.recipientText}>
                              {addr.customerName || addr.name || 'Customer'} •{' '}
                              {addr.phoneNumber || addr.phone}
                            </Text>
                            <Text style={styles.fullAddrText}>{addr.address}</Text>

                            {typeof addr.latitude === 'number' &&
                              typeof addr.longitude === 'number' && (
                                <Text style={styles.coordMetaText}>
                                  📍 GPS: {addr.latitude.toFixed(4)}, {addr.longitude.toFixed(4)}
                                </Text>
                              )}
                          </View>
                        </TouchableOpacity>

                        {/* Address Card Actions: Set Default | Edit | Delete */}
                        <View style={styles.cardActionsRow}>
                          {!addr.isDefault && (
                            <TouchableOpacity
                              style={styles.cardActionBtn}
                              onPress={() => setDefaultDeliveryAddress(addr.id)}
                            >
                              <Icon name="checkmark-circle" size={13} color="#059669" />
                              <Text style={styles.cardActionTextGreen}>Set Default</Text>
                            </TouchableOpacity>
                          )}

                          <TouchableOpacity
                            style={styles.cardActionBtn}
                            onPress={() => {
                              populateFormForEdit(addr);
                              setMode('form');
                            }}
                          >
                            <Text style={styles.cardActionText}>Edit</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={styles.cardActionBtn}
                            onPress={() => confirmDelete(addr)}
                          >
                            <Text style={styles.cardActionTextDanger}>Delete</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })
                )}
              </>
            ) : (
              /* ====================================================== */
              /* ADD / EDIT ADDRESS FORM (ALL 13 TASK 3 FIELDS + GPS)   */
              /* ====================================================== */
              <View style={styles.formContainer}>
                {/* Detect Current Location Button inside Form */}
                <TouchableOpacity
                  style={styles.detectFormBtn}
                  onPress={handleUseCurrentLocation}
                  disabled={detectingLocation}
                  activeOpacity={0.85}
                >
                  {detectingLocation ? (
                    <ActivityIndicator size="small" color="#059669" />
                  ) : (
                    <Icon name="navigate" size={16} color="#059669" />
                  )}
                  <Text style={styles.detectFormBtnText}>
                    {detectingLocation
                      ? 'Detecting Foreground GPS Location...'
                      : 'Auto-Fill Using Current Location (GPS)'}
                  </Text>
                </TouchableOpacity>

                {locationBanner && (
                  <View
                    style={[
                      styles.bannerBox,
                      locationBanner.tone === 'success'
                        ? styles.bannerSuccess
                        : styles.bannerWarning,
                    ]}
                  >
                    <Icon
                      name={
                        locationBanner.tone === 'success'
                          ? 'checkmark-circle'
                          : 'alert-circle'
                      }
                      size={16}
                      color={locationBanner.tone === 'success' ? '#059669' : '#D97706'}
                    />
                    <Text
                      style={[
                        styles.bannerText,
                        {
                          color:
                            locationBanner.tone === 'success' ? '#065F46' : '#92400E',
                        },
                      ]}
                    >
                      {locationBanner.text}
                    </Text>
                  </View>
                )}

                {latitude !== null && longitude !== null && (
                  <Text style={styles.capturedGpsLine}>
                    📍 Captured Foreground Coordinates: {latitude}, {longitude}
                  </Text>
                )}

                {formError && (
                  <View style={styles.errorAlert}>
                    <Icon name="alert-circle" size={16} color="#DC2626" />
                    <Text style={styles.errorAlertText}>{formError}</Text>
                  </View>
                )}

                {/* Address Type Selector: Home | Work | Hostel | Family | Gift | Other */}
                <Text style={styles.fieldLabel}>Address Type *</Text>
                <View style={[styles.typeRow, { flexWrap: 'wrap' }]}>
                  {(['Home', 'Work', 'Hostel', 'Family', 'Gift', 'Other'] as AddressTypeLabel[]).map((t) => {
                    const active = addressType === t;
                    return (
                      <TouchableOpacity
                        key={t}
                        style={[
                          styles.typeOption,
                          { minWidth: '30%' },
                          active && styles.typeOptionActive,
                        ]}
                        onPress={() => setAddressType(t)}
                      >
                        <Icon
                          name={t === 'Home' ? 'home' : t === 'Work' ? 'business' : t === 'Gift' ? 'gift' : 'location'}
                          size={14}
                          color={active ? '#FFFFFF' : '#4B5563'}
                        />
                        <Text
                          style={[
                            styles.typeOptionText,
                            active && styles.typeOptionTextActive,
                          ]}
                        >
                          {t}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* 1. Customer Name */}
                <Text style={styles.fieldLabel}>Customer Name *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Full Name (e.g. Ravalika Sharma)"
                  placeholderTextColor="#9CA3AF"
                  value={customerName}
                  onChangeText={setCustomerName}
                />

                {/* 2. Mobile Number */}
                <Text style={styles.fieldLabel}>Mobile Number (10-digit Indian) *</Text>
                <View style={styles.phoneInputWrap}>
                  <Text style={styles.phonePrefix}>+91</Text>
                  <TextInput
                    style={styles.phoneInput}
                    placeholder="9876543210"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="phone-pad"
                    maxLength={10}
                    value={phoneNumber}
                    onChangeText={(t) => setPhoneNumber(t.replace(/\D/g, ''))}
                  />
                </View>

                {/* 3. House / Flat Number & 4. Building / Apartment Name */}
                <View style={styles.twoColRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>House / Flat No. *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g. Flat 402"
                      placeholderTextColor="#9CA3AF"
                      value={houseNumber}
                      onChangeText={setHouseNumber}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>Building / Apt Name</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g. Green Valley"
                      placeholderTextColor="#9CA3AF"
                      value={buildingName}
                      onChangeText={setBuildingName}
                    />
                  </View>
                </View>

                {/* 5. Street Name */}
                <Text style={styles.fieldLabel}>Street Name *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Silicon Boulevard, 4th Main"
                  placeholderTextColor="#9CA3AF"
                  value={street}
                  onChangeText={setStreet}
                />

                {/* 6. Area or Locality & 7. Landmark */}
                <View style={styles.twoColRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>Area / Locality *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g. Koramangala"
                      placeholderTextColor="#9CA3AF"
                      value={locality}
                      onChangeText={setLocality}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>Landmark</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g. Near Metro"
                      placeholderTextColor="#9CA3AF"
                      value={landmark}
                      onChangeText={setLandmark}
                    />
                  </View>
                </View>

                {/* 8. City & 9. State */}
                <View style={styles.twoColRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>City *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Bengaluru"
                      placeholderTextColor="#9CA3AF"
                      value={city}
                      onChangeText={setCity}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>State *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Karnataka"
                      placeholderTextColor="#9CA3AF"
                      value={stateName}
                      onChangeText={setStateName}
                    />
                  </View>
                </View>

                {/* 10. PIN Code & 11. Country */}
                <View style={styles.twoColRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>PIN Code (6 digits) *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g. 560001"
                      placeholderTextColor="#9CA3AF"
                      keyboardType="number-pad"
                      maxLength={6}
                      value={postalCode}
                      onChangeText={(t) => setPostalCode(t.replace(/\D/g, ''))}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>Country *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="India"
                      placeholderTextColor="#9CA3AF"
                      value={country}
                      onChangeText={setCountry}
                    />
                  </View>
                </View>

                {/* Live PIN Serviceability Preview */}
                {livePinEval && (
                  <View
                    style={[
                      styles.pinEvalBox,
                      livePinEval.isServiceable
                        ? styles.pinEvalOk
                        : styles.pinEvalUnsupported,
                    ]}
                  >
                    <Icon
                      name={livePinEval.isServiceable ? 'checkmark-circle' : 'alert-circle'}
                      size={15}
                      color={livePinEval.isServiceable ? '#059669' : '#DC2626'}
                    />
                    <Text
                      style={[
                        styles.pinEvalText,
                        { color: livePinEval.isServiceable ? '#065F46' : '#B91C1C' },
                      ]}
                    >
                      {livePinEval.statusMessage}
                    </Text>
                  </View>
                )}

                {/* 13. Set as Default Address Checkbox */}
                <TouchableOpacity
                  style={styles.defaultCheckRow}
                  onPress={() => setIsDefault(!isDefault)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.checkbox, isDefault && styles.checkboxActive]}>
                    {isDefault && <Icon name="checkmark-circle" size={15} color="#FFFFFF" />}
                  </View>
                  <Text style={styles.defaultCheckLabel}>
                    Set as my default delivery address
                  </Text>
                </TouchableOpacity>

                {/* Form Buttons */}
                <View style={styles.formButtonsRow}>
                  <TouchableOpacity
                    style={styles.cancelFormBtn}
                    onPress={() => setMode('list')}
                  >
                    <Text style={styles.cancelFormBtnText}>Cancel</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.saveFormBtn, saving && { opacity: 0.65 }]}
                    onPress={handleSave}
                    disabled={saving}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.saveFormBtnText}>
                        {editingId ? 'Update Address' : 'Save Address'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  backIconBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  scrollBody: {
    paddingVertical: 12,
    paddingBottom: 24,
  },
  gpsCardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 14,
    padding: 12,
    gap: 10,
    marginBottom: 10,
  },
  gpsIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsCardTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#065F46',
  },
  gpsCardSubtitle: {
    fontSize: 11,
    color: '#047857',
    marginTop: 1,
  },
  addNewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#059669',
    borderRadius: 12,
    paddingVertical: 11,
    gap: 6,
    marginBottom: 10,
  },
  addNewBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  sampleNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  sampleNoticeText: {
    fontSize: 10.5,
    color: '#166534',
    fontWeight: '600',
    flex: 1,
  },
  sectionHeading: {
    fontSize: 13,
    fontWeight: '800',
    color: '#334155',
    marginBottom: 8,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#374151',
    marginTop: 8,
  },
  emptySubtitle: {
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 4,
  },
  addrCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    padding: 12,
    marginBottom: 10,
  },
  addrCardSelected: {
    borderColor: '#10B981',
    backgroundColor: '#F8FAFC',
  },
  addrSelectArea: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#94A3B8',
    marginTop: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: {
    borderColor: '#059669',
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#059669',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  typeBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
  },
  defaultBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  defaultBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#92400E',
  },
  servicePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  servicePillOk: {
    backgroundColor: '#DCFCE7',
  },
  servicePillNo: {
    backgroundColor: '#FEE2E2',
  },
  servicePillText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  servicePillTextOk: {
    color: '#15803D',
  },
  servicePillTextNo: {
    color: '#B91C1C',
  },
  recipientText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 2,
  },
  fullAddrText: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 17,
  },
  coordMetaText: {
    fontSize: 10.5,
    color: '#059669',
    fontWeight: '600',
    marginTop: 3,
  },
  cardActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 8,
    paddingTop: 8,
  },
  cardActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  cardActionTextGreen: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  cardActionText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#334155',
  },
  cardActionTextDanger: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#DC2626',
  },
  formContainer: {
    gap: 6,
  },
  detectFormBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 4,
  },
  detectFormBtnText: {
    color: '#065F46',
    fontSize: 12.5,
    fontWeight: '800',
  },
  bannerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  bannerSuccess: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  bannerWarning: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  bannerText: {
    fontSize: 11.5,
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  capturedGpsLine: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  errorAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  errorAlertText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
    flex: 1,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginTop: 4,
  },
  typeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 2,
  },
  typeOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  typeOptionActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  typeOptionText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#475569',
  },
  typeOptionTextActive: {
    color: '#FFFFFF',
  },
  input: {
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 13.5,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  phoneInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    backgroundColor: '#F8FAFC',
  },
  phonePrefix: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#1E293B',
    marginRight: 8,
    paddingRight: 8,
    borderRightWidth: 1,
    borderRightColor: '#CBD5E1',
  },
  phoneInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
    fontWeight: '600',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pinEvalBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 9,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  pinEvalOk: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  pinEvalUnsupported: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  pinEvalText: {
    fontSize: 11.5,
    fontWeight: '600',
    flex: 1,
  },
  defaultCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 8,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  defaultCheckLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
  },
  formButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  cancelFormBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F8FAFC',
  },
  cancelFormBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#475569',
  },
  saveFormBtn: {
    flex: 2,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveFormBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
