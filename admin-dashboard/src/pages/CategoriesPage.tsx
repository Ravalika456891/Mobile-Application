import React, { useState } from 'react';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseWebConfigured } from '../services/firebase';
import { toggleCategoryApi, upsertCategoryApi } from '../services/adminApi';
import { AdminUserSession, CategoryDoc } from '../types/admin';
import { logAdminAction } from '../services/adminFirestore';
import { checkClientImageUrl, ImageUrlField } from '../components/ImageUrlField';

interface CategoriesPageProps {
  adminUser: AdminUserSession;
  categories: CategoryDoc[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error', text: string) => void;
}

export const CategoriesPage: React.FC<CategoriesPageProps> = ({
  adminUser,
  categories,
  onRefresh,
  notify,
}) => {
  const [editing, setEditing] = useState<Partial<CategoryDoc> | null>(null);
  const [originalImage, setOriginalImage] = useState('');
  const [imageValid, setImageValid] = useState(true);
  const [subInput, setSubInput] = useState('');
  const [saving, setSaving] = useState(false);

  const sorted = [...categories].sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing?.id?.trim() || !editing?.name?.trim()) {
      notify('error', 'Category ID and Name are required.');
      return;
    }
    const cleanImage = (editing.image || '').trim();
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
      const id = editing.id.trim();
      const payload = {
        id,
        name: editing.name.trim(),
        image: cleanImage,
        description: (editing.description || '').trim(),
        displayOrder: Number(editing.displayOrder ?? categories.length + 1),
        isActive: editing.isActive !== false,
        featured: Boolean(editing.featured),
        subcategories: editing.subcategories || [],
        updatedAt: serverTimestamp(),
      };
      if (!isFirebaseWebConfigured) {
        await upsertCategoryApi({
          id,
          name: payload.name,
          image: payload.image,
          description: payload.description,
          displayOrder: payload.displayOrder,
          isActive: payload.isActive,
          subcategories: payload.subcategories,
        });
      } else {
        await setDoc(doc(db, 'categories', id), payload, { merge: true });
        await logAdminAction(adminUser, 'categories', 'CATEGORY_SAVED', id, { name: payload.name });
      }
      setEditing(null);
      await onRefresh();
      notify('success', `Category "${payload.name}" saved.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to save category.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (c: CategoryDoc) => {
    try {
      if (!isFirebaseWebConfigured) {
        await toggleCategoryApi(c.id);
      } else {
        await updateDoc(doc(db, 'categories', c.id), {
          isActive: !c.isActive,
          updatedAt: serverTimestamp(),
        });
        await logAdminAction(adminUser, 'categories', 'CATEGORY_TOGGLED', c.id, { isActive: !c.isActive });
      }
      await onRefresh();
      notify('success', `Category "${c.name}" ${!c.isActive ? 'activated' : 'deactivated'}.`);
    } catch (err: unknown) {
      notify('error', (err as { message?: string })?.message || 'Failed to update category status.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <p className="text-xs text-slate-500">
          Category changes are saved to Azure PostgreSQL and reflected in the customer app on next catalog sync.
        </p>
        <button
          onClick={() => {
            setOriginalImage('');
            setImageValid(true);
            setEditing({
              id: '',
              name: '',
              image: '',
              description: '',
              displayOrder: categories.length + 1,
              isActive: true,
              featured: false,
              subcategories: [],
            });
          }}
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
        >
          + Add Category
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {sorted.map((cat) => (
          <div key={cat.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {cat.image ? (
                    <img
                      src={cat.image}
                      alt={cat.name}
                      loading="lazy"
                      className="w-11 h-11 rounded-xl object-cover border border-slate-200 bg-slate-50 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-[9px] font-bold text-slate-400 flex items-center justify-center shrink-0">
                      No img
                    </div>
                  )}
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-slate-400">#{cat.displayOrder}</span>
                    <h3 className="text-sm font-extrabold text-slate-900 truncate">{cat.name}</h3>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    cat.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {cat.isActive ? 'Active' : 'Inactive'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1 line-clamp-2">{cat.description}</p>
              {cat.subcategories && cat.subcategories.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {cat.subcategories.slice(0, 5).map((s) => (
                    <span key={s} className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                      {s}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end gap-2">
              <button
                onClick={() => {
                  setOriginalImage(cat.image || '');
                  setImageValid(true);
                  setEditing(cat);
                }}
                className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold hover:bg-slate-50"
              >
                Edit
              </button>
              <button
                onClick={() => toggleActive(cat)}
                className="px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold"
              >
                {cat.isActive ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3">
            <h3 className="text-lg font-extrabold text-slate-900">Category Details</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600">Category ID *</label>
                <input
                  value={editing.id || ''}
                  onChange={(e) => setEditing({ ...editing, id: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-600">Display Order</label>
                <input
                  type="number"
                  value={editing.displayOrder ?? 1}
                  onChange={(e) => setEditing({ ...editing, displayOrder: Number(e.target.value) })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600">Name *</label>
              <input
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <ImageUrlField
              label="Category Image URL (HTTPS)"
              value={editing.image || ''}
              originalValue={originalImage}
              onChange={(nextUrl) => setEditing({ ...editing, image: nextUrl })}
              useBackendValidation={!isFirebaseWebConfigured}
              onValidationChange={(valid) => setImageValid(valid)}
            />
            <div>
              <label className="text-xs font-bold text-slate-600">Subcategories</label>
              <div className="flex gap-2 mt-1">
                <input
                  value={subInput}
                  onChange={(e) => setSubInput(e.target.value)}
                  placeholder="Add subcategory..."
                  className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!subInput.trim()) return;
                    setEditing({
                      ...editing,
                      subcategories: [...(editing.subcategories || []), subInput.trim()],
                    });
                    setSubInput('');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-bold"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {(editing.subcategories || []).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        subcategories: (editing.subcategories || []).filter((x) => x !== s),
                      })
                    }
                    className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 hover:bg-red-50 hover:text-red-700"
                  >
                    {s} ×
                  </button>
                ))}
              </div>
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
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold"
              >
                {saving ? 'Saving...' : 'Save Category'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
