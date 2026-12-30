import React, { useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import {
  createNotificationCampaignApi,
  updateCustomerStatusApi,
  upsertCouponApi,
  upsertDeliveryPartnerApi,
} from '../services/adminApi';
import {
  AdminUserSession,
  AnnouncementDoc,
  canViewFullCustomerPii,
  CouponDoc,
  CustomerDoc,
  DeliveryPartnerDoc,
  OrderDoc,
  ServiceAreaDoc,
  SupportTicketDoc,
} from '../types/admin';
import { formatInr, logAdminAction, maskEmail, maskPhone } from '../services/adminFirestore';

/* ========================== TASK 9: CUSTOMERS ========================== */
export const CustomersPage: React.FC<{
  adminUser: AdminUserSession;
  customers: CustomerDoc[];
  orders: OrderDoc[];
  tickets: SupportTicketDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, customers, orders, tickets, onRefresh, notify }) => {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<CustomerDoc | null>(null);
  const fullPii = canViewFullCustomerPii(adminUser.role);
  const canSuspend = adminUser.role === 'super_admin' || adminUser.role === 'store_manager';

  const visible = customers.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.fullName.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.uid.toLowerCase().includes(q)
    );
  });

  const toggleStatus = async (c: CustomerDoc) => {
    const next = c.accountStatus === 'Suspended' ? 'Active' : 'Suspended';
    try {
      if (!isFirebaseWebConfigured) {
        await updateCustomerStatusApi(c.uid, next === 'Active');
      } else {
        await updateDoc(doc(db, 'users', c.uid), { accountStatus: next, updatedAt: serverTimestamp() });
        await logAdminAction(adminUser, 'customers', `CUSTOMER_${next.toUpperCase()}`, c.uid, { next });
      }
      await onRefresh();
      notify('success', `Customer account ${next}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to update customer status.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-2 items-center">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search customer name, email, UID..."
          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm min-w-[260px]"
        />
        <span className="text-xs text-slate-500">
          {fullPii ? 'Full PII visible (Super Admin / Store Manager)' : 'Sensitive PII masked by role'}
        </span>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="p-3">Customer</th>
              <th className="p-3">Email</th>
              <th className="p-3">Mobile</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-500">
                  No registered customers found in Azure PostgreSQL yet.
                </td>
              </tr>
            ) : (
              visible.map((c) => (
                <tr key={c.uid} className="border-b border-slate-100">
                  <td className="p-3 font-bold text-slate-900">{c.fullName}</td>
                  <td className="p-3">{fullPii ? c.email : maskEmail(c.email)}</td>
                  <td className="p-3">{fullPii ? c.phoneNumber : maskPhone(c.phoneNumber)}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        c.accountStatus === 'Suspended'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {c.accountStatus || 'Active'}
                    </span>
                  </td>
                  <td className="p-3 text-right space-x-2">
                    <button
                      onClick={() => setSelected(c)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 font-bold"
                    >
                      History
                    </button>
                    {canSuspend && (
                      <button
                        onClick={() => toggleStatus(c)}
                        className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold"
                      >
                        {c.accountStatus === 'Suspended' ? 'Reactivate' : 'Suspend'}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-extrabold">{selected.fullName}</h3>
              <button onClick={() => setSelected(null)} className="text-xs font-bold text-slate-500">
                Close
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Orders: {orders.filter((o) => o.userId === selected.uid).length} • Support Tickets:{' '}
              {tickets.filter((t) => t.userId === selected.uid).length}
            </p>
            <div className="text-xs text-slate-500 bg-slate-50 p-3 rounded-xl">
              Passwords and authentication tokens are never stored or displayed.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ========================== TASK 10: COUPONS & OFFERS ========================== */
export const CouponsPage: React.FC<{
  adminUser: AdminUserSession;
  coupons: CouponDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, coupons, onRefresh, notify }) => {
  const [form, setForm] = useState<Partial<CouponDoc> | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form?.code?.trim()) return;
    const code = form.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
      notify('error', 'Coupon code must be 3-40 alphanumeric characters, hyphens, or underscores.');
      return;
    }
    const discountType = form.discountType || 'fixed';
    const discountValue = Math.round(Number(form.discountValue || 0));
    if (discountValue < 1) {
      notify('error', 'Discount value must be at least 1.');
      return;
    }
    if (discountType === 'percentage' && discountValue > 100) {
      notify('error', 'Percentage discount cannot exceed 100%.');
      return;
    }
    const expiryIso = form.expiryDate || '2027-12-31T23:59:59.000Z';
    if (Number.isNaN(new Date(expiryIso).getTime())) {
      notify('error', 'Enter a valid coupon expiry date.');
      return;
    }
    try {
      if (!isFirebaseWebConfigured) {
        await upsertCouponApi({
          code,
          discountType,
          discountValue,
          minOrderPaise: Math.max(0, Math.round(Number(form.minOrderValue || 0) * 100)),
          maxDiscPaise: Math.max(0, Math.round(Number(form.maxDiscount || 0) * 100)),
          usageLimit: Math.max(1, Math.round(Number(form.usageLimit || 100))),
          expiresAt: expiryIso,
          isActive: form.isActive !== false,
          description: (form.description || '').trim(),
        });
      } else {
        await setDoc(
          doc(db, 'coupons', code),
          {
            code,
            discountType: form.discountType || 'fixed',
            discountValue: Number(form.discountValue || 0),
            minOrderValue: Number(form.minOrderValue || 0),
            maxDiscount: Number(form.maxDiscount || 0),
            startDate: form.startDate || new Date().toISOString(),
            expiryDate: form.expiryDate || '2027-12-31T23:59:59.000Z',
            usageLimit: Number(form.usageLimit || 100),
            usedCount: Number(form.usedCount || 0),
            isActive: form.isActive !== false,
            isTestCoupon: Boolean(form.isTestCoupon),
            featured: Boolean(form.featured),
            description: (form.description || '').trim(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        await logAdminAction(adminUser, 'coupons', 'COUPON_SAVED', code, { isActive: form.isActive !== false });
      }
      setForm(null);
      await onRefresh();
      notify('success', `Coupon ${code} saved.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to save coupon.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <p className="text-xs text-slate-500">
          Coupons are validated by the trusted backend before confirming orders.
        </p>
        <button
          onClick={() =>
            setForm({
              code: '',
              discountType: 'fixed',
              discountValue: 50,
              minOrderValue: 250,
              maxDiscount: 50,
              expiryDate: '2027-12-31T23:59:59.000Z',
              usageLimit: 100,
              isActive: true,
              isTestCoupon: true,
              description: '',
            })
          }
          className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold"
        >
          + Create Coupon
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {coupons.map((c) => (
          <div key={c.code} className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-mono font-black text-emerald-700">{c.code}</span>
                {c.isTestCoupon && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                    TEST
                  </span>
                )}
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  c.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {c.isActive ? 'Active' : 'Inactive'}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1">{c.description}</p>
            <div className="text-[11px] text-slate-500 mt-2">
              {c.discountType === 'fixed' ? `Flat ${formatInr(c.discountValue)}` : `${c.discountValue}% (max ${formatInr(c.maxDiscount)})`} • Min {formatInr(c.minOrderValue)} • Used {c.usedCount}/{c.usageLimit}
            </div>
            <div className="mt-3 flex justify-end">
              <button
                onClick={() => setForm(c)}
                className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold"
              >
                Edit
              </button>
            </div>
          </div>
        ))}
      </div>

      {form && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3">
            <h3 className="text-base font-extrabold">Save Coupon</h3>
            <div className="grid grid-cols-2 gap-3">
              <input
                placeholder="CODE *"
                value={form.code || ''}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                className="px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
              <select
                value={form.discountType || 'fixed'}
                onChange={(e) => setForm({ ...form, discountType: e.target.value as 'fixed' | 'percentage' })}
                className="px-3 py-2 rounded-xl border border-slate-200 text-sm"
              >
                <option value="fixed">Fixed (₹)</option>
                <option value="percentage">Percentage (%)</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                placeholder="Value"
                value={form.discountValue ?? 0}
                onChange={(e) => setForm({ ...form, discountValue: Number(e.target.value) })}
                className="px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
              <input
                type="number"
                placeholder="Min Order"
                value={form.minOrderValue ?? 0}
                onChange={(e) => setForm({ ...form, minOrderValue: Number(e.target.value) })}
                className="px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
              <input
                type="number"
                placeholder="Max Cap"
                value={form.maxDiscount ?? 0}
                onChange={(e) => setForm({ ...form, maxDiscount: Number(e.target.value) })}
                className="px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <input
              placeholder="Description"
              value={form.description || ''}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
            <div className="flex gap-4 text-xs font-bold">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={form.isActive !== false}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                Active
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(form.isTestCoupon)}
                  onChange={(e) => setForm({ ...form, isTestCoupon: e.target.checked })}
                />
                Mark as Test Coupon
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* ========================== TASK 11: DELIVERY & PIN CODES ========================== */
export const DeliveryPage: React.FC<{
  adminUser: AdminUserSession;
  partners: DeliveryPartnerDoc[];
  serviceAreas: ServiceAreaDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, partners, serviceAreas, onRefresh, notify }) => {
  const [pName, setPName] = useState('');
  const [pContact, setPContact] = useState('');
  const [pin, setPin] = useState('');
  const [areaName, setAreaName] = useState('');
  const [fee, setFee] = useState(25);
  const [eta, setEta] = useState('15–20 mins');

  const addPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim() || !pContact.trim()) return;
    try {
      if (!isFirebaseWebConfigured) {
        await upsertDeliveryPartnerApi({
          fullName: pName.trim(),
          contactPhone: pContact.trim(),
          warehouseId: 'default',
          availabilityStatus: 'available',
          isActive: true,
        });
      } else {
        const id = `partner_${Date.now()}`;
        await setDoc(doc(db, 'deliveryPartners', id), {
          partnerId: id,
          name: pName.trim(),
          approvedContact: pContact.trim(),
          approvalStatus: 'Approved',
          isAvailable: true,
          isActive: true,
          updatedAt: serverTimestamp(),
        });
        await logAdminAction(adminUser, 'delivery', 'PARTNER_REGISTERED', id, { name: pName.trim() });
      }
      setPName('');
      setPContact('');
      await onRefresh();
      notify('success', 'Delivery partner registered.');
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to register delivery partner.');
    }
  };

  const addServiceArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[1-9][0-9]{5}$/.test(pin.trim()) || !areaName.trim()) {
      notify('error', 'Enter a valid 6-digit Indian PIN code and area name.');
      return;
    }
    if (!isFirebaseWebConfigured) {
      notify(
        'error',
        'Serviceable PIN areas are backed by Warehouse configuration in PostgreSQL.'
      );
      return;
    }
    await setDoc(doc(db, 'serviceAreas', pin.trim()), {
      postalCode: pin.trim(),
      areaName: areaName.trim(),
      city: 'Bengaluru',
      state: 'Karnataka',
      isSupported: true,
      deliveryFee: Number(fee),
      freeDeliveryThreshold: 299,
      estimatedDelivery: eta.trim() || null,
      updatedAt: serverTimestamp(),
    });
    await logAdminAction(adminUser, 'delivery', 'SERVICE_AREA_SAVED', pin.trim(), { areaName });
    setPin('');
    setAreaName('');
    await onRefresh();
    notify('success', `Service area PIN ${pin.trim()} saved.`);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h3 className="text-sm font-extrabold text-slate-900">
          Delivery Partners ({partners.length})
        </h3>
        <p className="text-xs text-slate-500">
          Prepared for future delivery partner app integration. No fabricated GPS coordinates are displayed.
        </p>
        <form onSubmit={addPartner} className="flex flex-wrap gap-2">
          <input
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            placeholder="Partner Name"
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            value={pContact}
            onChange={(e) => setPContact(e.target.value)}
            placeholder="Approved Contact"
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <button className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
            Add
          </button>
        </form>
        <div className="space-y-2">
          {partners.map((p) => (
            <div key={p.partnerId} className="p-3 rounded-xl bg-slate-50 flex justify-between items-center text-xs">
              <div>
                <div className="font-bold text-slate-900">{p.name}</div>
                <div className="text-slate-500">{p.approvedContact}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                  {p.isAvailable ? 'Available' : 'Offline'}
                </span>
                <button
                  onClick={async () => {
                    const nextActive = !p.isActive;
                    try {
                      if (!isFirebaseWebConfigured) {
                        await upsertDeliveryPartnerApi({
                          id: p.partnerId,
                          fullName: p.name,
                          contactPhone: p.approvedContact,
                          warehouseId: 'default',
                          availabilityStatus: p.isAvailable ? 'available' : 'offline',
                          isActive: nextActive,
                        });
                      } else {
                        await updateDoc(doc(db, 'deliveryPartners', p.partnerId), {
                          isActive: nextActive,
                          approvalStatus: nextActive ? 'Approved' : 'Suspended',
                          updatedAt: serverTimestamp(),
                        });
                        await logAdminAction(
                          adminUser,
                          'delivery',
                          nextActive ? 'PARTNER_APPROVED' : 'PARTNER_SUSPENDED',
                          p.partnerId,
                          { nextActive }
                        );
                      }
                      await onRefresh();
                      notify('success', `Partner ${p.name} ${nextActive ? 'Approved' : 'Suspended'}.`);
                    } catch (err: unknown) {
                      notify('error', (err as { message?: string })?.message || 'Partner update failed.');
                    }
                  }}
                  className="px-2 py-0.5 rounded-lg border border-slate-200 bg-white text-[10px] font-bold"
                >
                  {p.isActive ? 'Suspend' : 'Approve'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h3 className="text-sm font-extrabold text-slate-900">
          Supported PIN Codes & Service Areas ({serviceAreas.length})
        </h3>
        <form onSubmit={addServiceArea} className="grid grid-cols-2 gap-2">
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="6-digit PIN"
            maxLength={6}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            value={areaName}
            onChange={(e) => setAreaName(e.target.value)}
            placeholder="Area Name"
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            type="number"
            value={fee}
            onChange={(e) => setFee(Number(e.target.value))}
            placeholder="Fee ₹"
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            value={eta}
            onChange={(e) => setEta(e.target.value)}
            placeholder="Est. Time (optional)"
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <button className="col-span-2 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
            Save Service Area PIN
          </button>
        </form>
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {serviceAreas.map((s) => (
            <div key={s.postalCode} className="p-3 rounded-xl bg-slate-50 flex justify-between text-xs">
              <div>
                <span className="font-mono font-bold">{s.postalCode}</span> — {s.areaName}
              </div>
              <div className="text-emerald-700 font-bold">
                ₹{s.deliveryFee} • {s.estimatedDelivery || 'No ETA'}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ========================== TASK 12: NOTIFICATIONS & ANNOUNCEMENTS ========================== */
export const NotificationsPage: React.FC<{
  adminUser: AdminUserSession;
  announcements: AnnouncementDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ adminUser, announcements, onRefresh, notify }) => {
  const [type, setType] = useState<AnnouncementDoc['type']>('promotional');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    try {
      if (!isFirebaseWebConfigured) {
        const channelType = type === 'order' || type === 'delivery' ? 'transactional' : 'promotional';
        await createNotificationCampaignApi({
          channelType,
          category: type,
          title: title.trim(),
          bodyTemplate: body.trim(),
        });
      } else {
        const id = `ann_${Date.now()}`;
        await setDoc(doc(db, 'announcements', id), {
          id,
          type,
          title: title.trim(),
          body: body.trim(),
          scheduledAt: scheduledAt || null,
          isActive: true,
          createdBy: adminUser.email,
          createdAt: serverTimestamp(),
        });
        await logAdminAction(adminUser, 'notifications', 'ANNOUNCEMENT_CREATED', id, { type, title });
      }
      setTitle('');
      setBody('');
      setScheduledAt('');
      await onRefresh();
      notify('success', 'Notification/announcement queued for trusted backend dispatch.');
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to save campaign.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900">
        Push notifications are dispatched strictly through trusted backend services (never exposing
        FCM server credentials in the browser) and honor customer promotional opt-out preferences.
      </div>
      <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-slate-900">Create Notification / Banner</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            value={type}
            onChange={(e) => setType(e.target.value as AnnouncementDoc['type'])}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold"
          >
            <option value="promotional">Promotional Notification</option>
            <option value="announcement">Business Announcement</option>
            <option value="order">Order Notification Template</option>
            <option value="delivery">Delivery Notification Template</option>
            <option value="banner">Home Screen Banner</option>
          </select>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Notification Title"
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            type="datetime-local"
            value={scheduledAt}
            onChange={(e) => setScheduledAt(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
        </div>
        <textarea
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Message body (avoid sensitive customer PII)..."
          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
        />
        <button className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
          Save & Queue Notification
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
        <h3 className="text-sm font-extrabold text-slate-900">
          Notification & Announcement History ({announcements.length})
        </h3>
        {announcements.map((a) => (
          <div key={a.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs">
            <div className="flex justify-between">
              <span className="font-bold text-slate-900">{a.title}</span>
              <span className="uppercase text-[10px] font-bold text-emerald-700">{a.type}</span>
            </div>
            <p className="text-slate-600 mt-1">{a.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
};
