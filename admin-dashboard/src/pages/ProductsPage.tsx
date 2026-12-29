import React, { useMemo, useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import { toggleProductApi, upsertProductApi } from '../services/adminApi';
import { AdminUserSession, CategoryDoc, ProductDoc } from '../types/admin';
import { formatInr, logAdminAction } from '../services/adminFirestore';
import { ConfirmDialog } from '../components/Layout';
import { checkClientImageUrl, ImageUrlField } from '../components/ImageUrlField';

interface ProductsPageProps {
  adminUser: AdminUserSession;
  products: ProductDoc[];
  categories: CategoryDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}

export const ProductsPage: React.FC<ProductsPageProps> = ({
  adminUser,
  products,
  categories,
  onRefresh,
  notify,
}) => {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [editing, setEditing] = useState<Partial<ProductDoc> | null>(null);
  const [originalImage, setOriginalImage] = useState('');
  const [imageValid, setImageValid] = useState(true);
  const [isNew, setIsNew] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<ProductDoc | null>(null);
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchedCat =
      catFilter === 'ALL'
        ? null
        : categories.find((c) => c.id === catFilter || c.name === catFilter);
    return products.filter((p) => {
      if (catFilter !== 'ALL') {
        const matchesCat = matchedCat
          ? p.category === matchedCat.id || p.category === matchedCat.name
          : p.category === catFilter;
        if (!matchesCat) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.subcategory || '').toLowerCase().includes(q)
      );
    });
  }, [products, categories, search, catFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);

  const openNew = () => {
    setIsNew(true);
    setOriginalImage('');
    setImageValid(true);
    setEditing({
      id: '',
      name: '',
      category: categories[0]?.name || 'Fruits',
      subcategory: '',
      description: '',
      price: 0,
      originalPrice: 0,
      currency: 'INR',
      unit: '1 kg',
      stock: 10,
      image: '',
      featured: false,
      inStock: true,
      isActive: true,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const cleanId = String(editing.id || '').trim();
    if (!cleanId || !editing.name?.trim()) {
      notify('error', 'Product ID and Name are required.');
      return;
    }
    if (isNew && products.some((p) => p.id === cleanId)) {
      notify('error', `Product ID "${cleanId}" already exists. Duplicates are prevented.`);
      return;
    }
    if (Number(editing.price) <= 0) {
      notify('error', 'Price must be greater than ₹0.');
      return;
    }
    const effectiveMrp = Number(editing.originalPrice || editing.price);
    if (effectiveMrp < Number(editing.price)) {
      notify('error', `MRP (₹${effectiveMrp}) cannot be less than selling price (₹${editing.price}).`);
      return;
    }
    const cleanImage = String(editing.image || '').trim();
    const imageErr = checkClientImageUrl(cleanImage);
    if (imageErr) {
      notify('error', imageErr);
      return;
    }
    if (!imageValid) {
      notify('error', 'Fix or clear the broken image URL before saving.');
      return;
    }

    setSaving(true);
    try {
      const existing = products.find((p) => p.id === cleanId);
      const payload = {
        id: cleanId,
        name: editing.name.trim(),
        category: editing.category || 'Fruits',
        subcategory: (editing.subcategory || '').trim(),
        description: (editing.description || '').trim(),
        price: Number(editing.price),
        originalPrice: Number(editing.originalPrice || editing.price),
        currency: 'INR',
        unit: (editing.unit || '1 unit').trim(),
        stock: Math.max(0, Math.floor(Number(editing.stock || 0))),
        image: cleanImage,
        featured: Boolean(editing.featured),
        inStock: Boolean(editing.inStock) && Number(editing.stock || 0) > 0,
        isActive: editing.isActive !== false,
        updatedAt: serverTimestamp(),
      };

      if (!isFirebaseWebConfigured) {
        await upsertProductApi({
          id: cleanId,
          categoryId: payload.category,
          name: payload.name,
          description: payload.description,
          image: payload.image,
          isActive: payload.isActive,
          sku: `QM-${cleanId.toUpperCase()}`,
          weightLabel: payload.unit,
          pricePaise: Math.max(100, Math.round(payload.price * 100)),
          mrpPaise: Math.max(100, Math.round(payload.originalPrice * 100)),
          initialStock: payload.stock,
        });
      } else {
        await setDoc(doc(db, 'products', cleanId), payload, { merge: true });
        await logAdminAction(
          adminUser,
          'products',
          isNew ? 'PRODUCT_CREATED' : 'PRODUCT_UPDATED',
          cleanId,
          {
            name: payload.name,
            previousPrice: existing?.price ?? null,
            newPrice: payload.price,
          }
        );
      }
      setEditing(null);
      await onRefresh();
      notify('success', `Product "${payload.name}" saved.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget) return;
    try {
      const nextActive = deactivateTarget.isActive === false;
      if (!isFirebaseWebConfigured) {
        await toggleProductApi(deactivateTarget.id);
      } else {
        await updateDoc(doc(db, 'products', deactivateTarget.id), {
          isActive: nextActive,
          inStock: nextActive && deactivateTarget.stock > 0,
          updatedAt: serverTimestamp(),
        });
        await logAdminAction(
          adminUser,
          'products',
          nextActive ? 'PRODUCT_REACTIVATED' : 'PRODUCT_SOFT_DEACTIVATED',
          deactivateTarget.id,
          { name: deactivateTarget.name }
        );
      }
      setDeactivateTarget(null);
      await onRefresh();
      notify('success', `Product ${nextActive ? 'reactivated' : 'deactivated (soft-deleted)'}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Update failed.');
    }
  };

  const handleBulkImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.json') && !lowerName.endsWith('.csv')) {
      notify('error', 'Only .json and .csv product import files are permitted.');
      e.target.value = '';
      return;
    }
    const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB cap
    if (file.size > MAX_IMPORT_BYTES) {
      notify('error', 'Import file exceeds the 2 MB security limit.');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      let records: Record<string, unknown>[] = [];
      if (lowerName.endsWith('.json')) {
        const parsed = JSON.parse(text);
        records = Array.isArray(parsed) ? parsed : [];
      } else {
        const lines = text.split(/\r?\n/).filter((l) => l.trim());
        const headers = lines[0].split(',').map((h) => h.trim());
        records = lines.slice(1).map((line) => {
          const vals = line.split(',').map((v) => v.trim());
          const obj: Record<string, unknown> = {};
          headers.forEach((h, i) => {
            obj[h] = vals[i];
          });
          return obj;
        });
      }

      const MAX_IMPORT_ROWS = 500;
      if (records.length > MAX_IMPORT_ROWS) {
        notify('error', `Bulk import is limited to ${MAX_IMPORT_ROWS} rows per batch.`);
        e.target.value = '';
        return;
      }

      let imported = 0;
      let skipped = 0;
      for (const r of records) {
        const pid = String(r.id || '').trim().slice(0, 64);
        const name = String(r.name || '').replace(/[<>]/g, '').trim().slice(0, 120);
        const price = Number(r.price || 0);
        if (
          !pid ||
          !/^[a-zA-Z0-9_-]+$/.test(pid) ||
          !name ||
          !Number.isFinite(price) ||
          price <= 0 ||
          price > 100000 ||
          products.some((p) => p.id === pid)
        ) {
          skipped++;
          continue;
        }
        const rowImage = String(r.image || '').trim();
        if (checkClientImageUrl(rowImage)) {
          skipped++;
          continue;
        }
        if (!isFirebaseWebConfigured) {
          const catRaw = String(r.category || 'fruits').replace(/[<>]/g, '').trim().slice(0, 60);
          const matchedCat = categories.find(
            (c) => c.id.toLowerCase() === catRaw.toLowerCase() || c.name.toLowerCase() === catRaw.toLowerCase()
          );
          const mrp = Number(r.originalPrice || price);
          await upsertProductApi({
            id: pid,
            categoryId: matchedCat?.id || catRaw,
            name,
            description: String(r.description || '').replace(/[<>]/g, '').trim().slice(0, 500),
            image: rowImage,
            isActive: true,
            sku: `QM-${pid.toUpperCase()}`,
            weightLabel: String(r.unit || '1 unit').slice(0, 32),
            pricePaise: Math.round(price * 100),
            mrpPaise: Math.round(Math.max(price, mrp) * 100),
            initialStock: Math.max(0, Math.floor(Number(r.stock || 0))),
          });
        } else {
          await setDoc(doc(db, 'products', pid), {
            id: pid,
            name,
            category: String(r.category || 'Fruits').replace(/[<>]/g, '').trim().slice(0, 60),
            subcategory: String(r.subcategory || '').replace(/[<>]/g, '').trim().slice(0, 60),
            description: String(r.description || '').replace(/[<>]/g, '').trim().slice(0, 500),
            price,
            originalPrice: Number(r.originalPrice || price),
            currency: 'INR',
            unit: String(r.unit || '1 unit'),
            stock: Math.max(0, Math.floor(Number(r.stock || 0))),
            image: rowImage,
            featured: Boolean(r.featured),
            inStock: Number(r.stock || 0) > 0,
            isActive: true,
            updatedAt: serverTimestamp(),
          });
        }
        imported++;
      }
      await logAdminAction(adminUser, 'products', 'BULK_IMPORT', file.name, { imported, skipped });
      await onRefresh();
      notify('success', `Bulk import complete: ${imported} added, ${skipped} skipped (invalid/duplicate).`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Invalid JSON/CSV import file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
        <strong>Image Registry Notice (Spark Plan):</strong> Products reference bundled mobile
        registry paths (e.g. <code>assets/images/fruits/apple.png</code>) or approved HTTPS URLs.
        Uploading new binary images to cloud storage is disabled until paid storage is approved.
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 flex-1 min-w-[240px]">
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by ID, name, subcategory..."
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm flex-1 min-w-[200px]"
          />
          <select
            value={catFilter}
            onChange={(e) => {
              setCatFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
          >
            <option value="ALL">All Categories ({products.length})</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label className="px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold cursor-pointer hover:bg-emerald-100">
            Import JSON/CSV
            <input type="file" accept=".json,.csv" onChange={handleBulkImport} className="hidden" />
          </label>
          <button
            onClick={openNew}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
          >
            + Add Product
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3">ID</th>
                <th className="p-3">Product</th>
                <th className="p-3">Category</th>
                <th className="p-3">Price / Unit</th>
                <th className="p-3">Stock</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => (
                <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50/60">
                  <td className="p-3 font-mono font-bold text-slate-700">{p.id}</td>
                  <td className="p-3">
                    <div className="flex items-center gap-2.5">
                      {p.image ? (
                        <img
                          src={p.image}
                          alt={p.name}
                          loading="lazy"
                          className="w-9 h-9 rounded-lg object-cover border border-slate-200 bg-slate-50 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-[9px] font-bold text-slate-400 flex items-center justify-center shrink-0">
                          No img
                        </div>
                      )}
                      <div>
                        <div className="font-bold text-slate-900">{p.name}</div>
                        <div className="text-[11px] text-slate-500">{p.subcategory || 'General'}</div>
                      </div>
                    </div>
                  </td>
                  <td className="p-3">{p.category}</td>
                  <td className="p-3 font-bold text-emerald-700">
                    {formatInr(p.price)} <span className="text-slate-400 font-normal">/ {p.unit}</span>
                  </td>
                  <td className="p-3 font-bold">{p.stock}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.isActive === false
                          ? 'bg-slate-200 text-slate-600'
                          : p.stock > 0
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {p.isActive === false ? 'Inactive' : p.stock > 0 ? 'Active' : 'Out of Stock'}
                    </span>
                  </td>
                  <td className="p-3 text-right space-x-2">
                    <button
                      onClick={() => {
                        setIsNew(false);
                        setOriginalImage(p.image || '');
                        setImageValid(true);
                        setEditing(p);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 font-bold text-slate-700 hover:bg-slate-100"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => setDeactivateTarget(p)}
                      className="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 font-bold text-amber-800 hover:bg-amber-100"
                    >
                      {p.isActive === false ? 'Activate' : 'Deactivate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 flex items-center justify-between border-t border-slate-100 text-xs">
          <span className="text-slate-500">
            Showing {visible.length} of {filtered.length} products
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1 rounded-lg border border-slate-200 font-bold disabled:opacity-40"
            >
              Prev
            </button>
            <span className="font-bold">
              {page} / {totalPages}
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 rounded-lg border border-slate-200 font-bold disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto space-y-3"
          >
            <h3 className="text-lg font-extrabold text-slate-900">
              {isNew ? 'Add Product' : `Edit Product #${editing.id}`}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Product ID *</label>
                <input
                  disabled={!isNew}
                  value={editing.id || ''}
                  onChange={(e) => setEditing({ ...editing, id: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Unit *</label>
                <input
                  value={editing.unit || ''}
                  onChange={(e) => setEditing({ ...editing, unit: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600">Product Name *</label>
              <input
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Category</label>
                <select
                  value={editing.category || ''}
                  onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Subcategory</label>
                <input
                  value={editing.subcategory || ''}
                  onChange={(e) => setEditing({ ...editing, subcategory: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Price (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  value={editing.price ?? 0}
                  onChange={(e) => setEditing({ ...editing, price: Number(e.target.value) })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">MRP (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={editing.originalPrice ?? 0}
                  onChange={(e) => setEditing({ ...editing, originalPrice: Number(e.target.value) })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Stock</label>
                <input
                  type="number"
                  value={editing.stock ?? 0}
                  onChange={(e) => setEditing({ ...editing, stock: Number(e.target.value) })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>

            <ImageUrlField
              label="Product Image URL (HTTPS)"
              value={editing.image || ''}
              originalValue={originalImage}
              onChange={(nextUrl) => setEditing({ ...editing, image: nextUrl })}
              useBackendValidation={!isFirebaseWebConfigured}
              onValidationChange={(valid) => setImageValid(valid)}
            />

            <div>
              <label className="text-xs font-bold text-slate-600">Description</label>
              <textarea
                rows={2}
                value={editing.description || ''}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div className="flex items-center gap-5 pt-1 text-xs font-bold text-slate-700">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(editing.featured)}
                  onChange={(e) => setEditing({ ...editing, featured: e.target.checked })}
                />
                Featured Product
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editing.inStock !== false}
                  onChange={(e) => setEditing({ ...editing, inStock: e.target.checked })}
                />
                Available In Stock
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title={deactivateTarget?.isActive === false ? 'Reactivate Product' : 'Soft-Deactivate Product'}
        message={`Soft-deactivating "${deactivateTarget?.name}" hides it from shoppers while preserving historical order records.`}
        confirmLabel={deactivateTarget?.isActive === false ? 'Reactivate' : 'Deactivate'}
        onConfirm={handleDeactivate}
        onCancel={() => setDeactivateTarget(null)}
      />
    </div>
  );
};
