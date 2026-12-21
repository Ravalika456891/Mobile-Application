import {
  collection,
  doc,
  getDocs,
  setDoc,
  serverTimestamp,
  orderBy,
  query,
  limit,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, isFirebaseWebConfigured } from './firebase';
import { AdminUserSession } from '../types/admin';

export const toIso = (val: unknown): string => {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return '';
    }
  }
  return '';
};

export const formatInr = (amount: number): string => {
  const safe = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(safe);
};

export const maskPhone = (phone: string): string => {
  const clean = String(phone || '').replace(/\s+/g, '');
  if (clean.length < 4) return '****';
  return `${clean.slice(0, 3)}****${clean.slice(-3)}`;
};

export const maskEmail = (email: string): string => {
  const [user, domain] = String(email || '').split('@');
  if (!domain) return '***';
  return `${user.slice(0, 2)}***@${domain}`;
};

export async function logAdminAction(
  admin: AdminUserSession,
  module: string,
  action: string,
  targetId: string,
  details: Record<string, unknown>
): Promise<void> {
  if (!isFirebaseWebConfigured) {
    return;
  }
  const logId = `aud_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  await setDoc(doc(db, 'auditLogs', logId), {
    logId,
    adminUid: admin.uid,
    adminEmail: admin.email,
    adminRole: admin.role,
    module,
    action,
    targetId,
    details,
    createdAt: serverTimestamp(),
  });
}

export async function invokeAdminBackend<TReq, TRes>(
  fnName: string,
  payload: TReq
): Promise<TRes> {
  const fn = httpsCallable<TReq, TRes>(functions, fnName);
  const res = await fn(payload);
  return res.data;
}

export async function fetchCollectionDocs<T>(
  colName: string,
  orderField?: string,
  maxItems: number = 500
): Promise<T[]> {
  const ref = collection(db, colName);
  const q = orderField
    ? query(ref, orderBy(orderField, 'desc'), limit(maxItems))
    : query(ref, limit(maxItems));
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      ...data,
      id: data.id ?? d.id,
      createdAt: toIso(data.createdAt),
      updatedAt: toIso(data.updatedAt),
    } as T;
  });
}

/**
 * Neutralizes CSV/Spreadsheet Formula Injection (DDE / Excel =, +, -, @, tab, CR prefixes)
 * and escapes quotes/commas cleanly.
 */
export function sanitizeCsvCell(val: string | number): string {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

/**
 * Authorized CSV export utility (prevents CSV formula injection and escapes quotes & commas).
 */
export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const csvContent = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
