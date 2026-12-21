import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Image,
  Modal,
  Switch,
  Alert,
} from 'react-native';
import { Icon } from '../components/Icon';
import { QuantityControl } from '../components/QuantityControl';
import { useApp } from '../context/AppContext';
import {
  HEALTHCARE_CATEGORIES,
  SAMPLE_MEDICINES,
  SAMPLE_PHARMACIES,
} from '../data/samplePharmacyData';
import {
  HealthcareCategoryId,
  MedicineProduct,
  MedicineReminder,
  PrescriptionFileType,
  PrescriptionRecord,
  ReminderFrequency,
} from '../types/pharmacy';
import {
  deleteMedicineReminder,
  fetchUserMedicineReminders,
  fetchUserPrescriptions,
  getRealMedicineSalesStatus,
  isMedicineExpired,
  medicineToCartProduct,
  saveMedicineReminder,
  submitPrescriptionFixture,
} from '../services/pharmacyService';

const REMINDER_FREQUENCIES: ReminderFrequency[] = [
  'Daily',
  'Twice Daily',
  'Three Times Daily',
  'Weekly',
];

export const PharmacyScreen: React.FC = () => {
  const { currentUser, addToCart, getItemQuantity, showToast, ordersList, setAuthScreen, setActiveTab } = useApp();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<HealthcareCategoryId | 'all'>('all');
  const [selectedMedicine, setSelectedMedicine] = useState<MedicineProduct | null>(null);

  // Prescription Management State
  const [rxModalVisible, setRxModalVisible] = useState(false);
  const [prescriptions, setPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [rxFileName, setRxFileName] = useState('sample_prescription_rx.pdf');
  const [rxFileType, setRxFileType] = useState<PrescriptionFileType>('application/pdf');
  const [rxNotes, setRxNotes] = useState('');
  const [rxLinkedMedId, setRxLinkedMedId] = useState<string>('med_rx_amox_500');
  const [rxSubmitting, setRxSubmitting] = useState(false);

  // Medicine Reminders State
  const [reminderModalVisible, setReminderModalVisible] = useState(false);
  const [reminders, setReminders] = useState<MedicineReminder[]>([]);
  const [remMedName, setRemMedName] = useState('');
  const [remTime, setRemTime] = useState('08:00 AM');
  const [remFreq, setRemFreq] = useState<ReminderFrequency>('Daily');
  const [remStart, setRemStart] = useState(new Date().toISOString().slice(0, 10));
  const [remEnd, setRemEnd] = useState(
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  );
  const [remNotify, setRemNotify] = useState(true);

  const salesStatus = getRealMedicineSalesStatus();
  const pharmacyHub = SAMPLE_PHARMACIES[0];

  // 250ms debounce for medicine search
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (currentUser?.uid) {
      fetchUserPrescriptions(currentUser.uid).then(setPrescriptions).catch(() => {});
    }
    fetchUserMedicineReminders(currentUser?.uid).then(setReminders).catch(() => {});
  }, [currentUser?.uid]);

  const filteredMedicines = useMemo(() => {
    return SAMPLE_MEDICINES.filter((m) => {
      if (m.scheduleType === 'CONTROLLED_RESTRICTED') return false;
      if (selectedCategory !== 'all' && m.categoryId !== selectedCategory) return false;
      if (!debouncedSearch) return true;
      return (
        m.name.toLowerCase().includes(debouncedSearch) ||
        m.brand.toLowerCase().includes(debouncedSearch) ||
        m.genericComposition.toLowerCase().includes(debouncedSearch)
      );
    });
  }, [selectedCategory, debouncedSearch]);

  const featuredMedicines = useMemo(
    () => SAMPLE_MEDICINES.filter((m) => m.featured && m.scheduleType !== 'CONTROLLED_RESTRICTED'),
    []
  );

  const previousPharmacyOrders = useMemo(
    () =>
      (ordersList || []).filter((o) =>
        (o.items || []).some((it) => String(it.product?.id || '').startsWith('med_'))
      ),
    [ordersList]
  );

  const handleAddMedicineToCart = (med: MedicineProduct) => {
    if (med.isRecalled) {
      Alert.alert('Product Recalled', `${med.name} has been recalled and cannot be added.`);
      return;
    }
    if (isMedicineExpired(med.earliestExpiryDate)) {
      Alert.alert('Medicine Expired', `${med.name} is expired and cannot be purchased.`);
      return;
    }
    const currentQty = getItemQuantity(med.id);
    if (currentQty >= med.maxQtyPerOrder) {
      showToast(`Maximum allowed quantity (${med.maxQtyPerOrder}) reached for this medicine.`);
      return;
    }
    addToCart(medicineToCartProduct(med));
    if (med.prescriptionRequired) {
      showToast('Added Rx medicine — Pharmacist-approved prescription required at checkout.');
    }
  };

  const handleSubmitPrescription = async () => {
    if (!currentUser?.uid) {
      setRxModalVisible(false);
      setAuthScreen('login');
      showToast('Please sign in to upload a prescription.');
      return;
    }
    setRxSubmitting(true);
    const res = await submitPrescriptionFixture({
      userId: currentUser.uid,
      fileName: rxFileName,
      fileType: rxFileType,
      fileSizeBytes: 245_000, // Protected sample dev fixture size
      linkedMedicineIds: rxLinkedMedId ? [rxLinkedMedId] : [],
      notes: rxNotes,
    });
    setRxSubmitting(false);
    if (!res.success) {
      Alert.alert('Validation Error', res.error || 'Could not submit prescription.');
      return;
    }
    if (res.prescription) {
      setPrescriptions((prev) => [res.prescription!, ...prev]);
    }
    setRxNotes('');
    showToast('Prescription submitted for authorized pharmacist review (Verification Pending).');
  };

  const handleCreateReminder = async () => {
    const res = await saveMedicineReminder({
      userId: currentUser?.uid || '',
      medicineName: remMedName,
      reminderTime: remTime,
      frequency: remFreq,
      startDate: remStart,
      endDate: remEnd,
      notificationsEnabled: remNotify,
    });
    if (!res.success) {
      Alert.alert('Reminder Error', res.error || 'Invalid reminder details.');
      return;
    }
    if (res.reminder) {
      setReminders((prev) => [res.reminder!, ...prev]);
    }
    setRemMedName('');
    showToast('Personal medicine reminder saved.');
  };

  const handleRemoveReminder = async (id: string) => {
    await deleteMedicineReminder(id, currentUser?.uid);
    setReminders((prev) => prev.filter((r) => r.reminderId !== id));
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Back to Categories */}
      <TouchableOpacity
        style={styles.backRow}
        onPress={() => setActiveTab('categories')}
        activeOpacity={0.75}
      >
        <Icon name="arrow-back" size={18} color="#0F766E" />
        <Text style={styles.backRowText}>Back to Categories</Text>
      </TouchableOpacity>

      {/* Regulatory & Sample Development Notice */}
      <View style={styles.regulatoryBanner}>
        <Icon name="shield-checkmark" size={18} color="#0F766E" />
        <Text style={styles.regulatoryText}>{salesStatus.bannerText}</Text>
      </View>

      {/* Pharmacy Header */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>QuickMart Pharmacy</Text>
          <Text style={styles.subtitle}>Medicines, Healthcare & Wellness (Sample Mode)</Text>
        </View>
        <View style={styles.hubBadge}>
          <Text style={styles.hubBadgeText}>Rx + OTC</Text>
        </View>
      </View>

      {/* Medicine Search Bar */}
      <View style={styles.searchBox}>
        <Icon name="search-outline" size={18} color="#64748B" />
        <TextInput
          style={styles.searchInput}
          value={searchInput}
          onChangeText={setSearchInput}
          placeholder="Search medicines, brand, or generic composition..."
          placeholderTextColor="#94A3B8"
        />
        {searchInput.length > 0 && (
          <TouchableOpacity onPress={() => setSearchInput('')}>
            <Icon name="close-circle" size={18} color="#94A3B8" />
          </TouchableOpacity>
        )}
      </View>

      {/* Quick Action Cards: Prescription Upload, Reminders, Support */}
      <View style={styles.quickActionsRow}>
        <TouchableOpacity
          style={[styles.quickCard, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}
          onPress={() => setRxModalVisible(true)}
        >
          <Icon name="document-text-outline" size={22} color="#047857" />
          <Text style={styles.quickCardTitle}>Upload Rx</Text>
          <Text style={styles.quickCardSub}>
            {prescriptions.length > 0 ? `${prescriptions.length} on file` : 'Image / PDF'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.quickCard, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}
          onPress={() => setReminderModalVisible(true)}
        >
          <Icon name="alarm-outline" size={22} color="#1D4ED8" />
          <Text style={styles.quickCardTitle}>Reminders</Text>
          <Text style={styles.quickCardSub}>
            {reminders.length > 0 ? `${reminders.length} active` : 'Set schedule'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.quickCard, { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }]}
          onPress={() =>
            Alert.alert(
              'Pharmacy Support',
              `${pharmacyHub.name}\nHours: ${pharmacyHub.operatingHours}\nHelpline: ${pharmacyHub.supportPhone}\n\nNote: For medical emergencies or dosage guidance, please consult a licensed physician or pharmacist.`
            )
          }
        >
          <Icon name="headset-outline" size={22} color="#B45309" />
          <Text style={styles.quickCardTitle}>Support</Text>
          <Text style={styles.quickCardSub}>Pharmacist Desk</Text>
        </TouchableOpacity>
      </View>

      {/* 12 Healthcare Categories */}
      <Text style={styles.sectionTitle}>Healthcare Categories (12)</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.catScroll}>
        <TouchableOpacity
          style={[styles.catPill, selectedCategory === 'all' && styles.catPillActive]}
          onPress={() => setSelectedCategory('all')}
        >
          <Text style={[styles.catPillText, selectedCategory === 'all' && styles.catPillTextActive]}>
            All ({SAMPLE_MEDICINES.length})
          </Text>
        </TouchableOpacity>
        {HEALTHCARE_CATEGORIES.map((cat) => {
          const active = selectedCategory === cat.id;
          return (
            <TouchableOpacity
              key={cat.id}
              style={[styles.catPill, active && styles.catPillActive]}
              onPress={() => setSelectedCategory(cat.id)}
            >
              <Text style={[styles.catPillText, active && styles.catPillTextActive]}>
                {cat.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Featured Healthcare Products */}
      {selectedCategory === 'all' && !debouncedSearch && (
        <>
          <Text style={styles.sectionTitle}>Featured Healthcare (Sample)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.featuredRow}>
            {featuredMedicines.map((med) => (
              <TouchableOpacity
                key={med.id}
                style={styles.featuredCard}
                onPress={() => setSelectedMedicine(med)}
              >
                <Image source={{ uri: med.image }} style={styles.featuredImg} />
                <View
                  style={[
                    styles.rxTag,
                    { backgroundColor: med.prescriptionRequired ? '#FEE2E2' : '#DCFCE7' },
                  ]}
                >
                  <Text
                    style={[
                      styles.rxTagText,
                      { color: med.prescriptionRequired ? '#B91C1C' : '#166534' },
                    ]}
                  >
                    {med.prescriptionRequired ? 'Rx Required' : 'OTC'}
                  </Text>
                </View>
                <Text style={styles.featuredName} numberOfLines={2}>
                  {med.name}
                </Text>
                <Text style={styles.featuredMeta} numberOfLines={1}>
                  {med.packSize} • {med.brand}
                </Text>
                <Text style={styles.featuredPrice}>₹{med.price}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}

      {/* Catalog Listing */}
      <Text style={styles.sectionTitle}>
        Healthcare Products ({filteredMedicines.length})
      </Text>
      {filteredMedicines.map((med) => {
        const qtyInCart = getItemQuantity(med.id);
        return (
          <TouchableOpacity
            key={med.id}
            style={styles.medRowCard}
            onPress={() => setSelectedMedicine(med)}
            activeOpacity={0.85}
          >
            <Image source={{ uri: med.image }} style={styles.medRowImg} />
            <View style={{ flex: 1 }}>
              <View style={styles.medBadgeRow}>
                <View
                  style={[
                    styles.rxTagInline,
                    { backgroundColor: med.prescriptionRequired ? '#FEE2E2' : '#DCFCE7' },
                  ]}
                >
                  <Text
                    style={[
                      styles.rxTagText,
                      { color: med.prescriptionRequired ? '#B91C1C' : '#166534' },
                    ]}
                  >
                    {med.prescriptionRequired ? 'Rx Required' : 'OTC'}
                  </Text>
                </View>
                <Text style={styles.stockText}>Stock: {med.availableStock}</Text>
              </View>
              <Text style={styles.medName} numberOfLines={2}>
                {med.name}
              </Text>
              <Text style={styles.medSub} numberOfLines={1}>
                {med.genericComposition}
              </Text>
              <Text style={styles.medSub}>
                {med.dosageForm} • {med.packSize} • Exp: {med.earliestExpiryDate}
              </Text>
              <View style={styles.medFooterRow}>
                <Text style={styles.medPrice}>
                  ₹{med.price}{' '}
                  <Text style={styles.medMrp}>₹{med.originalPrice}</Text>
                </Text>
                {med.isRecalled || isMedicineExpired(med.earliestExpiryDate) ? (
                  <TouchableOpacity
                    style={styles.addBtn}
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      handleAddMedicineToCart(med);
                    }}
                  >
                    <Text style={styles.addBtnText}>Unavailable</Text>
                  </TouchableOpacity>
                ) : (
                  <QuantityControl product={medicineToCartProduct(med)} size="sm" />
                )}
              </View>
            </View>
          </TouchableOpacity>
        );
      })}

      {/* Previous Pharmacy Purchases */}
      <View style={styles.infoPanel}>
        <Text style={styles.sectionTitle}>Previous Pharmacy Purchases</Text>
        {previousPharmacyOrders.length === 0 ? (
          <Text style={styles.emptyInfoText}>
            No previous pharmacy orders yet. Sample pharmacy orders placed during development will appear here.
          </Text>
        ) : (
          previousPharmacyOrders.slice(0, 3).map((ord) => (
            <View key={ord.id} style={styles.prevOrderRow}>
              <Text style={styles.prevOrderId}>Order #{ord.id}</Text>
              <Text style={styles.prevOrderMeta}>
                ₹{ord.total} • {ord.status}
              </Text>
            </View>
          ))
        )}
      </View>

      {/* Medicine Details Modal (All 13 Required Fields) */}
      <Modal
        visible={Boolean(selectedMedicine)}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedMedicine(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {selectedMedicine && (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle} numberOfLines={2}>
                    {selectedMedicine.name}
                  </Text>
                  <TouchableOpacity onPress={() => setSelectedMedicine(null)}>
                    <Icon name="close" size={22} color="#334155" />
                  </TouchableOpacity>
                </View>

                <View style={styles.detailGrid}>
                  <DetailLine label="Brand" value={selectedMedicine.brand} />
                  <DetailLine label="Manufacturer" value={selectedMedicine.manufacturer} />
                  <DetailLine
                    label="Generic Composition"
                    value={selectedMedicine.genericComposition}
                  />
                  <DetailLine label="Strength" value={selectedMedicine.strength} />
                  <DetailLine label="Dosage Form" value={selectedMedicine.dosageForm} />
                  <DetailLine label="Pack Size" value={selectedMedicine.packSize} />
                  <DetailLine label="Price" value={`₹${selectedMedicine.price} (MRP ₹${selectedMedicine.originalPrice})`} />
                  <DetailLine
                    label="Available Stock"
                    value={`${selectedMedicine.availableStock} units (Max ${selectedMedicine.maxQtyPerOrder}/order)`}
                  />
                  <DetailLine
                    label="Prescription Requirement"
                    value={
                      selectedMedicine.prescriptionRequired
                        ? 'Prescription Required (Pharmacist Verification Mandatory)'
                        : 'Over-the-Counter (OTC)'
                    }
                  />
                  <DetailLine
                    label="Earliest Batch Expiry"
                    value={selectedMedicine.earliestExpiryDate}
                  />
                </View>

                <Text style={styles.detailSectionHead}>Approved Product Information</Text>
                <Text style={styles.detailBody}>{selectedMedicine.approvedProductInfo}</Text>

                <Text style={styles.detailSectionHead}>Safety Warnings</Text>
                <Text style={styles.detailBody}>{selectedMedicine.safetyWarnings}</Text>

                <Text style={styles.detailSectionHead}>Storage Instructions</Text>
                <Text style={styles.detailBody}>{selectedMedicine.storageInstructions}</Text>

                <View style={styles.disclaimerBox}>
                  <Text style={styles.disclaimerText}>
                    Information shown is sample product label metadata only. QuickMart does not provide AI-generated dosage advice or medical claims. Always consult a licensed doctor or pharmacist.
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.primaryModalBtn}
                  onPress={() => {
                    handleAddMedicineToCart(selectedMedicine);
                    setSelectedMedicine(null);
                  }}
                >
                  <Text style={styles.primaryModalBtnText}>
                    Add to Cart • ₹{selectedMedicine.price}
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Prescription Upload & Review Status Modal */}
      <Modal
        visible={rxModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setRxModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Prescription Management</Text>
                <TouchableOpacity onPress={() => setRxModalVisible(false)}>
                  <Icon name="close" size={22} color="#334155" />
                </TouchableOpacity>
              </View>

              <Text style={styles.detailBody}>
                Upload an image (JPEG/PNG) or PDF prescription (max 5 MB). Prescriptions are stored as protected private fixtures (never public URLs) and reviewed ONLY by an authorized pharmacist — never auto-approved by AI/OCR.
              </Text>

              <Text style={styles.inputLabel}>File Format</Text>
              <View style={styles.chipRow}>
                {(
                  [
                    { label: 'PDF (.pdf)', type: 'application/pdf', name: 'sample_prescription_rx.pdf' },
                    { label: 'JPEG (.jpg)', type: 'image/jpeg', name: 'sample_prescription_rx.jpg' },
                    { label: 'PNG (.png)', type: 'image/png', name: 'sample_prescription_rx.png' },
                  ] as const
                ).map((opt) => (
                  <TouchableOpacity
                    key={opt.type}
                    style={[styles.chip, rxFileType === opt.type && styles.chipActive]}
                    onPress={() => {
                      setRxFileType(opt.type);
                      setRxFileName(opt.name);
                    }}
                  >
                    <Text
                      style={[styles.chipText, rxFileType === opt.type && styles.chipTextActive]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.inputLabel}>Linked Rx Medicine</Text>
              <View style={styles.chipRow}>
                {SAMPLE_MEDICINES.filter((m) => m.prescriptionRequired).map((m) => (
                  <TouchableOpacity
                    key={m.id}
                    style={[styles.chip, rxLinkedMedId === m.id && styles.chipActive]}
                    onPress={() => setRxLinkedMedId(m.id)}
                  >
                    <Text
                      style={[styles.chipText, rxLinkedMedId === m.id && styles.chipTextActive]}
                    >
                      {m.brand}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.inputLabel}>Patient Note (Optional)</Text>
              <TextInput
                style={styles.textInput}
                value={rxNotes}
                onChangeText={setRxNotes}
                placeholder="Optional delivery or pharmacy desk note"
              />

              <TouchableOpacity
                style={styles.primaryModalBtn}
                disabled={rxSubmitting}
                onPress={handleSubmitPrescription}
              >
                <Text style={styles.primaryModalBtnText}>
                  {rxSubmitting ? 'Submitting...' : 'Submit for Pharmacist Verification'}
                </Text>
              </TouchableOpacity>

              <Text style={[styles.detailSectionHead, { marginTop: 16 }]}>
                Your Prescriptions ({prescriptions.length})
              </Text>
              {prescriptions.length === 0 ? (
                <Text style={styles.emptyInfoText}>No prescriptions uploaded yet.</Text>
              ) : (
                prescriptions.map((rx) => (
                  <View key={rx.prescriptionId} style={styles.rxRecordCard}>
                    <View style={styles.rxRecordTop}>
                      <Text style={styles.rxFileText}>{rx.fileName}</Text>
                      <Text
                        style={[
                          styles.rxStatusBadge,
                          {
                            color:
                              rx.status === 'Approved'
                                ? '#166534'
                                : rx.status === 'Rejected'
                                ? '#B91C1C'
                                : '#92400E',
                          },
                        ]}
                      >
                        {rx.status}
                      </Text>
                    </View>
                    <Text style={styles.rxMetaText}>
                      ID: {rx.prescriptionId} • Submitted: {rx.submittedAt.slice(0, 10)}
                    </Text>
                    {rx.validUntil && (
                      <Text style={styles.rxMetaText}>Valid Until: {rx.validUntil.slice(0, 10)}</Text>
                    )}
                    {rx.rejectionReason && (
                      <Text style={[styles.rxMetaText, { color: '#B91C1C' }]}>
                        Rejection Reason: {rx.rejectionReason}
                      </Text>
                    )}
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Medicine Reminders Modal */}
      <Modal
        visible={reminderModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setReminderModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Medicine Reminders</Text>
                <TouchableOpacity onPress={() => setReminderModalVisible(false)}>
                  <Icon name="close" size={22} color="#334155" />
                </TouchableOpacity>
              </View>

              <Text style={styles.disclaimerText}>
                Configure your own personal reminders only. QuickMart never recommends medication doses or modifies prescribed schedules.
              </Text>

              <Text style={styles.inputLabel}>Medicine Name</Text>
              <TextInput
                style={styles.textInput}
                value={remMedName}
                onChangeText={setRemMedName}
                placeholder="e.g., Vitamin D3 Softgel"
              />

              <Text style={styles.inputLabel}>Reminder Time</Text>
              <TextInput
                style={styles.textInput}
                value={remTime}
                onChangeText={setRemTime}
                placeholder="08:00 AM"
              />

              <Text style={styles.inputLabel}>Frequency</Text>
              <View style={styles.chipRow}>
                {REMINDER_FREQUENCIES.map((f) => (
                  <TouchableOpacity
                    key={f}
                    style={[styles.chip, remFreq === f && styles.chipActive]}
                    onPress={() => setRemFreq(f)}
                  >
                    <Text style={[styles.chipText, remFreq === f && styles.chipTextActive]}>
                      {f}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.dateRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Start Date</Text>
                  <TextInput style={styles.textInput} value={remStart} onChangeText={setRemStart} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>End Date</Text>
                  <TextInput style={styles.textInput} value={remEnd} onChangeText={setRemEnd} />
                </View>
              </View>

              <View style={styles.switchRow}>
                <Text style={styles.inputLabel}>Enable Reminder Alerts</Text>
                <Switch value={remNotify} onValueChange={setRemNotify} />
              </View>

              <TouchableOpacity style={styles.primaryModalBtn} onPress={handleCreateReminder}>
                <Text style={styles.primaryModalBtnText}>Save Reminder</Text>
              </TouchableOpacity>

              <Text style={[styles.detailSectionHead, { marginTop: 16 }]}>
                Active Reminders ({reminders.length})
              </Text>
              {reminders.map((r) => (
                <View key={r.reminderId} style={styles.rxRecordCard}>
                  <View style={styles.rxRecordTop}>
                    <Text style={styles.rxFileText}>{r.medicineName}</Text>
                    <TouchableOpacity onPress={() => handleRemoveReminder(r.reminderId)}>
                      <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 12 }}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.rxMetaText}>
                    {r.reminderTime} • {r.frequency} ({r.startDate} to {r.endDate})
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const DetailLine: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.detailLine}>
    <Text style={styles.detailLabel}>{label}</Text>
    <Text style={styles.detailValue}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 14, paddingBottom: 110 },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
    alignSelf: 'flex-start',
  },
  backRowText: { fontSize: 13, fontWeight: '700', color: '#0F766E' },
  regulatoryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#CCFBF1',
    borderColor: '#99F6E4',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  regulatoryText: { flex: 1, fontSize: 12, fontWeight: '600', color: '#115E59' },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 22, fontWeight: '800', color: '#0F172A' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 2 },
  hubBadge: { backgroundColor: '#0D9488', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  hubBadgeText: { color: '#FFFFFF', fontWeight: '800', fontSize: 11 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 12,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A' },
  quickActionsRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  quickCard: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 10, alignItems: 'center', gap: 4 },
  quickCardTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  quickCardSub: { fontSize: 11, color: '#475569' },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 8, marginTop: 4 },
  catScroll: { marginBottom: 14 },
  catPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
  },
  catPillActive: { backgroundColor: '#0D9488', borderColor: '#0D9488' },
  catPillText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  catPillTextActive: { color: '#FFFFFF' },
  featuredRow: { marginBottom: 16 },
  featuredCard: {
    width: 158,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginRight: 10,
  },
  featuredImg: { width: '100%', height: 84, borderRadius: 10, marginBottom: 6, backgroundColor: '#F1F5F9' },
  rxTag: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 4 },
  rxTagInline: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  rxTagText: { fontSize: 10, fontWeight: '800' },
  featuredName: { fontSize: 12, fontWeight: '700', color: '#0F172A', minHeight: 32 },
  featuredMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  featuredPrice: { fontSize: 14, fontWeight: '800', color: '#0F766E', marginTop: 4 },
  medRowCard: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginBottom: 10,
  },
  medRowImg: { width: 76, height: 76, borderRadius: 10, backgroundColor: '#F1F5F9' },
  medBadgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 },
  stockText: { fontSize: 11, fontWeight: '600', color: '#475569' },
  medName: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  medSub: { fontSize: 11, color: '#64748B', marginTop: 2 },
  medFooterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  medPrice: { fontSize: 15, fontWeight: '800', color: '#0F766E' },
  medMrp: { fontSize: 12, color: '#94A3B8', textDecorationLine: 'line-through', fontWeight: '500' },
  addBtn: { backgroundColor: '#0D9488', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8 },
  addBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  infoPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginTop: 8,
  },
  emptyInfoText: { fontSize: 12, color: '#64748B' },
  prevOrderRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  prevOrderId: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  prevOrderMeta: { fontSize: 12, color: '#475569' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, maxHeight: '88%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: '#0F172A', paddingRight: 8 },
  detailGrid: { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 10, marginBottom: 10 },
  detailLine: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, gap: 8 },
  detailLabel: { fontSize: 12, fontWeight: '700', color: '#475569' },
  detailValue: { flex: 1, textAlign: 'right', fontSize: 12, color: '#0F172A', fontWeight: '600' },
  detailSectionHead: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 8, marginBottom: 4 },
  detailBody: { fontSize: 12, color: '#334155', lineHeight: 18 },
  disclaimerBox: { backgroundColor: '#FEF3C7', borderRadius: 10, padding: 10, marginTop: 12, marginBottom: 12 },
  disclaimerText: { fontSize: 11, color: '#92400E', lineHeight: 16 },
  primaryModalBtn: { backgroundColor: '#0D9488', borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  primaryModalBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#334155', marginTop: 10, marginBottom: 4 },
  textInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipActive: { backgroundColor: '#0D9488', borderColor: '#0D9488' },
  chipText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  chipTextActive: { color: '#FFFFFF' },
  rxRecordCard: { backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', padding: 10, marginTop: 8 },
  rxRecordTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rxFileText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  rxStatusBadge: { fontSize: 11, fontWeight: '800' },
  rxMetaText: { fontSize: 11, color: '#64748B', marginTop: 3 },
  dateRow: { flexDirection: 'row', gap: 8 },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
});
