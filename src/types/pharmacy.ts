/**
 * QuickMart — Medicines & Healthcare Module Types
 * Strict safety guardrails:
 * - Sample development fixtures only (`REAL_MEDICINE_SALES_ENABLED = false`).
 * - Controlled/restricted schedules (H1/X/Narcotic) excluded from initial release.
 * - No AI/OCR auto-approval of prescriptions; only authorized pharmacists approve/reject.
 */

export type HealthcareCategoryId =
  | 'medicines'
  | 'cold-fever'
  | 'first-aid'
  | 'vitamins-supplements'
  | 'diabetes-care'
  | 'ayurvedic-care'
  | 'baby-care'
  | 'personal-care'
  | 'health-devices'
  | 'skin-care'
  | 'dental-care'
  | 'eye-ear-care'
  | 'heart-health'
  | 'digestive-care'
  | 'respiratory-care'
  | 'orthopedic-care'
  | 'womens-health'
  | 'senior-disposables';

export type MedicineScheduleType = 'OTC' | 'RX_REQUIRED' | 'CONTROLLED_RESTRICTED';

export interface HealthcareCategory {
  id: HealthcareCategoryId;
  name: string;
  icon: string;
  color: string;
  description: string;
  isActive: boolean;
}

export interface MedicineBatch {
  batchId: string;
  medicineId: string;
  pharmacyId: string;
  batchNumber: string;
  manufacturingDate: string; // ISO YYYY-MM-DD
  expiryDate: string; // ISO YYYY-MM-DD
  quantityAvailable: number;
  lowStockThreshold: number;
  storageRequirement: string;
  isRecalled: boolean;
  recallReason?: string;
}

export interface MedicineProduct {
  id: string;
  name: string;
  brand: string;
  manufacturer: string;
  genericComposition: string;
  strength: string;
  dosageForm: string; // Tablet, Capsule, Syrup, Gel, Strip, Device, Drops, etc.
  packSize: string;
  categoryId: HealthcareCategoryId;
  price: number;
  originalPrice: number;
  currency: 'INR';
  availableStock: number;
  maxQtyPerOrder: number;
  prescriptionRequired: boolean;
  scheduleType: MedicineScheduleType;
  approvedProductInfo: string;
  safetyWarnings: string;
  storageInstructions: string;
  image: string;
  featured: boolean;
  isRecalled: boolean;
  recallReason?: string;
  isSampleData: true;
  earliestExpiryDate: string; // ISO YYYY-MM-DD from active FEFO batch
}

export type PrescriptionStatus =
  | 'Verification Pending'
  | 'Approved'
  | 'Rejected'
  | 'Expired';

export type PrescriptionFileType = 'image/jpeg' | 'image/png' | 'application/pdf';

export interface PrescriptionRecord {
  prescriptionId: string;
  userId: string;
  fileName: string;
  fileType: PrescriptionFileType;
  fileSizeBytes: number;
  protectedFixtureRef: string; // Private non-public reference (never a public URL)
  linkedMedicineIds: string[];
  status: PrescriptionStatus;
  submittedAt: string;
  validUntil?: string; // ISO date set/verified by pharmacist
  reviewedByPharmacistUid?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  notes?: string;
  isDevelopmentFixture: boolean;
}

export type ReminderFrequency = 'Daily' | 'Twice Daily' | 'Three Times Daily' | 'Weekly';

export interface MedicineReminder {
  reminderId: string;
  userId: string;
  medicineName: string;
  reminderTime: string; // e.g. "08:00 AM"
  frequency: ReminderFrequency;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  notificationsEnabled: boolean;
  createdAt: string;
}

export interface PharmacyStore {
  pharmacyId: string;
  name: string;
  licenseNumber: string;
  licenseStatus: 'Pending_Verification' | 'Active_Sample';
  serviceablePincodes: string[];
  operatingHours: string;
  supportPhone: string;
  isActive: boolean;
}
