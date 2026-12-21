import React, { useMemo, useState } from 'react';
import { AdminUserSession, OrderDoc } from '../types/admin';
import { downloadCsv, formatInr } from '../services/adminFirestore';

interface PharmacyPageProps {
  adminUser: AdminUserSession;
  orders: OrderDoc[];
  notify: (type: 'success' | 'error', text: string) => void;
}

type PharmacySubTab =
  | 'medicines'
  | 'categories'
  | 'pharmacies'
  | 'pharmacists'
  | 'prescriptions'
  | 'inventory'
  | 'batches'
  | 'expiry'
  | 'orders'
  | 'reports';

interface SampleMedicineRow {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  stock: number;
  rxRequired: boolean;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  storage: string;
  isRecalled: boolean;
}

interface SamplePrescriptionRow {
  prescriptionId: string;
  customerUid: string;
  fileName: string;
  linkedMedicines: string[];
  status: 'Verification Pending' | 'Approved' | 'Rejected';
  submittedAt: string;
  rejectionReason?: string;
  reviewedBy?: string;
}

const INITIAL_MEDICINES: SampleMedicineRow[] = [
  {
    id: 'med_para_500',
    name: '[SAMPLE] Paracetamol 500mg Tablets',
    brand: 'QuickCare OTC',
    category: 'Cold & Fever Care',
    price: 28,
    stock: 42,
    rxRequired: false,
    batchNumber: 'QM2026B001',
    mfgDate: '2026-02-01',
    expiryDate: '2027-08-31',
    storage: 'Store below 25°C',
    isRecalled: false,
  },
  {
    id: 'med_rx_amox_500',
    name: '[SAMPLE] Amoxicillin 500mg Capsules (Rx)',
    brand: 'CareRx Sample',
    category: 'Medicines',
    price: 96,
    stock: 18,
    rxRequired: true,
    batchNumber: 'QM2026B002',
    mfgDate: '2026-02-01',
    expiryDate: '2027-05-31',
    storage: 'Store below 25°C, dry place',
    isRecalled: false,
  },
  {
    id: 'med_rx_metformin_500',
    name: '[SAMPLE] Metformin SR 500mg Tablets (Rx)',
    brand: 'GlucoSample',
    category: 'Diabetes Care',
    price: 64,
    stock: 8,
    rxRequired: true,
    batchNumber: 'QM2026B003',
    mfgDate: '2026-01-15',
    expiryDate: '2026-12-20',
    storage: 'Store below 30°C',
    isRecalled: false,
  },
];

const INITIAL_PRESCRIPTIONS: SamplePrescriptionRow[] = [
  {
    prescriptionId: 'rx_sample_1001',
    customerUid: 'cust_demo_01',
    fileName: 'sample_prescription_rx.pdf',
    linkedMedicines: ['med_rx_amox_500'],
    status: 'Verification Pending',
    submittedAt: '2026-11-27',
  },
];

const HEALTHCARE_CATS = [
  'Medicines',
  'Cold & Fever Care',
  'First Aid',
  'Vitamins & Supplements',
  'Diabetes Care',
  'Ayurvedic Care',
  'Baby Care',
  'Personal Care',
  'Health Devices',
  'Skin Care',
  'Dental Care',
  'Eye & Ear Care',
];

export const PharmacyPage: React.FC<PharmacyPageProps> = ({ adminUser, orders, notify }) => {
  const [subTab, setSubTab] = useState<PharmacySubTab>('prescriptions');
  const [medicines, setMedicines] = useState<SampleMedicineRow[]>(INITIAL_MEDICINES);
  const [prescriptions, setPrescriptions] = useState<SamplePrescriptionRow[]>(INITIAL_PRESCRIPTIONS);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});

  // Strictly separate Pharmacist permissions from General Admin permissions
  const isLicensedPharmacist = adminUser.role === 'pharmacist';

  const pharmacyOrders = useMemo(
    () =>
      orders.filter((o) =>
        (o.items || []).some((it) => String(it.productId || '').startsWith('med_'))
      ),
    [orders]
  );

  const lowStockMeds = medicines.filter((m) => m.stock <= 10);
  const nearExpiryMeds = medicines.filter(
    (m) => Date.parse(m.expiryDate) - Date.now() < 60 * 86_400_000
  );

  const handlePharmacistDecision = (rxId: string, decision: 'Approved' | 'Rejected') => {
    if (!isLicensedPharmacist) {
      notify(
        'error',
        'Access Denied: Only authorized Licensed Pharmacist accounts (role=pharmacist) may approve or reject prescriptions.'
      );
      return;
    }
    const reason = (rejectReasons[rxId] || '').trim();
    if (decision === 'Rejected' && reason.length < 5) {
      notify('error', 'Please enter a clear rejection reason (at least 5 characters).');
      return;
    }
    setPrescriptions((prev) =>
      prev.map((rx) =>
        rx.prescriptionId === rxId
          ? {
              ...rx,
              status: decision,
              reviewedBy: adminUser.email,
              rejectionReason: decision === 'Rejected' ? reason : undefined,
            }
          : rx
      )
    );
    notify('success', `Prescription ${rxId} marked "${decision}" by licensed pharmacist.`);
  };

  const handleToggleRecall = (medId: string) => {
    setMedicines((prev) =>
      prev.map((m) => (m.id === medId ? { ...m, isRecalled: !m.isRecalled } : m))
    );
    notify('success', `Updated recall flag for ${medId}. Recalled batches are blocked from checkout.`);
  };

  const exportPharmacyReport = () => {
    downloadCsv(
      'quickmart-pharmacy-inventory-report.csv',
      ['Medicine ID', 'Name', 'Category', 'Price (INR)', 'Stock', 'Rx Required', 'Batch', 'Expiry', 'Recalled'],
      medicines.map((m) => [
        m.id,
        m.name,
        m.category,
        m.price,
        m.stock,
        m.rxRequired ? 'Yes' : 'No',
        m.batchNumber,
        m.expiryDate,
        m.isRecalled ? 'YES' : 'No',
      ])
    );
    notify('success', 'Pharmacy report exported (CSV formula-sanitized).');
  };

  const SUB_TABS: { key: PharmacySubTab; label: string }[] = [
    { key: 'prescriptions', label: 'Prescription Queue' },
    { key: 'medicines', label: 'Medicines' },
    { key: 'categories', label: 'Categories (12)' },
    { key: 'inventory', label: 'Inventory & Alerts' },
    { key: 'batches', label: 'FEFO Batches' },
    { key: 'expiry', label: 'Expiry & Recalls' },
    { key: 'pharmacies', label: 'Pharmacies' },
    { key: 'pharmacists', label: 'Pharmacists' },
    { key: 'orders', label: 'Pharmacy Orders' },
    { key: 'reports', label: 'Reports' },
  ];

  return (
    <div className="space-y-5">
      <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-teal-950">
            Pharmacy & Healthcare Management (Sample Development Mode)
          </h2>
          <p className="text-xs text-teal-800 mt-0.5">
            Real medicine sales disabled until licensing verification. Pharmacist prescription verification is strictly separated from general admin roles.
          </p>
        </div>
        <span className="px-3 py-1 rounded-full text-xs font-bold bg-teal-700 text-white">
          Role: {adminUser.role}
        </span>
      </div>

      {/* 10 Sub-Module Tabs */}
      <div className="flex flex-wrap gap-2">
        {SUB_TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setSubTab(t.key)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              subTab === t.key
                ? 'bg-teal-600 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-teal-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. Prescription Review Queue (Pharmacist-Only) */}
      {subTab === 'prescriptions' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900">Prescription Review Queue (No AI/OCR Auto-Approval)</h3>
            {!isLicensedPharmacist && (
              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                Read-Only: Only Licensed Pharmacists can Approve/Reject
              </span>
            )}
          </div>
          {prescriptions.map((rx) => (
            <div key={rx.prescriptionId} className="border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <div className="font-bold text-sm text-slate-900">
                    {rx.prescriptionId} • {rx.fileName}
                  </div>
                  <div className="text-xs text-slate-500">
                    Customer: {rx.customerUid} • Linked: {rx.linkedMedicines.join(', ')} • Submitted: {rx.submittedAt}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-800">
                  {rx.status}
                </span>
              </div>
              {rx.rejectionReason && (
                <p className="text-xs text-red-700 font-semibold">Rejection Reason: {rx.rejectionReason}</p>
              )}
              {rx.status === 'Verification Pending' && (
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <input
                    type="text"
                    value={rejectReasons[rx.prescriptionId] || ''}
                    onChange={(e) =>
                      setRejectReasons((prev) => ({ ...prev, [rx.prescriptionId]: e.target.value }))
                    }
                    placeholder="Rejection reason (required if rejecting)"
                    className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    disabled={!isLicensedPharmacist}
                    onClick={() => handlePharmacistDecision(rx.prescriptionId, 'Approved')}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white disabled:opacity-40"
                  >
                    Approve Rx
                  </button>
                  <button
                    disabled={!isLicensedPharmacist}
                    onClick={() => handlePharmacistDecision(rx.prescriptionId, 'Rejected')}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-600 text-white disabled:opacity-40"
                  >
                    Reject Rx
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 2. Medicines, Inventory, Batches, Expiry & Recalls */}
      {(subTab === 'medicines' || subTab === 'inventory' || subTab === 'batches' || subTab === 'expiry') && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500 font-semibold">Sample Medicines</div>
              <div className="text-xl font-black text-slate-900">{medicines.length}</div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-xs text-amber-800 font-semibold">Low Stock Alerts (≤ 10)</div>
              <div className="text-xl font-black text-amber-900">{lowStockMeds.length}</div>
            </div>
            <div className="p-3 rounded-xl bg-red-50 border border-red-200">
              <div className="text-xs text-red-800 font-semibold">Near-Expiry Alerts (&lt; 60d)</div>
              <div className="text-xl font-black text-red-900">{nearExpiryMeds.length}</div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Medicine</th>
                  <th className="p-2.5">Rx</th>
                  <th className="p-2.5">Batch (FEFO)</th>
                  <th className="p-2.5">Mfg / Expiry</th>
                  <th className="p-2.5">Stock</th>
                  <th className="p-2.5">Storage</th>
                  <th className="p-2.5">Recall</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {medicines.map((m) => (
                  <tr key={m.id}>
                    <td className="p-2.5 font-semibold text-slate-900">
                      {m.name}
                      <div className="text-[11px] text-slate-500">{formatInr(m.price)} • {m.brand}</div>
                    </td>
                    <td className="p-2.5">{m.rxRequired ? 'Rx Required' : 'OTC'}</td>
                    <td className="p-2.5 font-mono">{m.batchNumber}</td>
                    <td className="p-2.5">
                      {m.mfgDate} → <span className="font-bold">{m.expiryDate}</span>
                    </td>
                    <td className="p-2.5 font-bold">{m.stock}</td>
                    <td className="p-2.5">{m.storage}</td>
                    <td className="p-2.5">
                      <button
                        onClick={() => handleToggleRecall(m.id)}
                        className={`px-2.5 py-1 rounded-lg font-bold ${
                          m.isRecalled ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {m.isRecalled ? 'Recalled (Blocked)' : 'Recall Batch'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Categories */}
      {subTab === 'categories' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <h3 className="font-bold text-slate-900 mb-3">12 Healthcare Categories</h3>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
            {HEALTHCARE_CATS.map((c) => (
              <div key={c} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800">
                {c}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Pharmacies & Pharmacists */}
      {(subTab === 'pharmacies' || subTab === 'pharmacists') && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
          <h3 className="font-bold text-slate-900 text-sm">
            {subTab === 'pharmacies' ? 'Licensed Partner Pharmacies (Sample)' : 'Registered Pharmacist Accounts'}
          </h3>
          {subTab === 'pharmacies' ? (
            <div className="p-3 rounded-xl border border-slate-200">
              <div className="font-bold text-slate-900">QuickMart Care Partner Pharmacy (Sample Hub)</div>
              <div className="text-slate-600 mt-1">
                License: DEV-DL-KA-0001-SAMPLE (Pending Verification) • PINs: 560100, 560001, 560034, 560038
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl border border-slate-200">
              <div className="font-bold text-slate-900">Pharmacist Custom Claim Policy</div>
              <div className="text-slate-600 mt-1">
                Assign custom claim <code>pharmacist: true</code> + <code>role: &quot;pharmacist&quot;</code> via trusted Admin SDK script only after verifying state pharmacy council registration.
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Pharmacy Orders & Reports */}
      {(subTab === 'orders' || subTab === 'reports') && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900">
              {subTab === 'orders' ? `Pharmacy Orders (${pharmacyOrders.length})` : 'Pharmacy Reports'}
            </h3>
            <button
              onClick={exportPharmacyReport}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-600 text-white"
            >
              Export Pharmacy CSV
            </button>
          </div>
          {pharmacyOrders.length === 0 ? (
            <p className="text-xs text-slate-500">
              No live pharmacy orders recorded yet (real medicine sales disabled in sample mode).
            </p>
          ) : (
            pharmacyOrders.map((o) => (
              <div key={o.orderId} className="p-3 rounded-xl border border-slate-200 text-xs flex justify-between">
                <span className="font-bold">{o.orderId}</span>
                <span>{o.orderStatus} • {formatInr(o.totalAmount)}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
