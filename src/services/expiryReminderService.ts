import { Product } from '../types';
import {
  KitchenInventoryItem,
  ExpiryDateSource,
  evaluateInventoryStatus,
  isValidIsoDate,
} from './kitchenService';

export type ReminderWindowOption = 1 | 3 | 7 | 15 | 30 | 'custom';

export interface ExpiryReminderPreference {
  customerId: string;
  windowOption: ReminderWindowOption;
  customReminderDate?: string; // YYYY-MM-DD
  updatedAt: string;
}

export interface ExpiryReminderItem {
  item: KitchenInventoryItem;
  daysUntilExpiry: number | null;
  bucket: 'expired' | 'expiring_soon' | 'fresh' | 'expiry_unknown';
  expirySourceLabel: string;
  matchedReplacement: Product | null;
}

export interface ExpiryDashboardBuckets {
  expired: ExpiryReminderItem[];
  expiringSoon: ExpiryReminderItem[];
  fresh: ExpiryReminderItem[];
  expiryUnknown: ExpiryReminderItem[];
}

export const REMINDER_WINDOW_OPTIONS: { value: ReminderWindowOption; label: string }[] = [
  { value: 1, label: '1 Day' },
  { value: 3, label: '3 Days' },
  { value: 7, label: '7 Days' },
  { value: 15, label: '15 Days' },
  { value: 30, label: '30 Days' },
  { value: 'custom', label: 'Custom' },
];

export const getExpirySourceLabel = (source?: ExpiryDateSource): string => {
  switch (source) {
    case 'manufacturer_use_by':
      return 'Manufacturer Use-By';
    case 'best_before':
      return 'Best-Before Date';
    case 'customer_estimate':
      return 'Estimated Freshness';
    default:
      return 'Expiry Unknown';
  }
};

/**
 * Group active (availableQuantity > 0) kitchen inventory batches into
 * Expired, Expiring Soon, Fresh, and Expiry Unknown buckets, sorted by nearest expiry date.
 * Never fabricates expiry dates from purchase dates.
 */
export const buildExpiryDashboard = (params: {
  items: KitchenInventoryItem[];
  liveProducts: Product[];
  windowOption: ReminderWindowOption;
  customReminderDate?: string;
  referenceDate?: Date;
}): ExpiryDashboardBuckets => {
  const ref = params.referenceDate || new Date();
  const refUtc = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());

  let thresholdDays = 7;
  if (typeof params.windowOption === 'number') {
    thresholdDays = params.windowOption;
  } else if (params.windowOption === 'custom' && isValidIsoDate(params.customReminderDate)) {
    const [y, m, d] = params.customReminderDate!.split('-').map(Number);
    const customUtc = Date.UTC(y, m - 1, d);
    thresholdDays = Math.max(0, Math.round((customUtc - refUtc) / (1000 * 60 * 60 * 24)));
  }

  const byId = new Map<string, Product>();
  params.liveProducts.forEach((p) => byId.set(p.id, p));

  const findReplacement = (inv: KitchenInventoryItem): Product | null => {
    if (inv.productId && byId.has(inv.productId)) {
      const exact = byId.get(inv.productId)!;
      if (exact.inStock && (exact.stockCount ?? 0) > 0) return exact;
    }
    const q = inv.productName.toLowerCase();
    return (
      params.liveProducts.find(
        (p) =>
          p.inStock &&
          (p.stockCount ?? 0) > 0 &&
          (p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase()))
      ) || null
    );
  };

  const buckets: ExpiryDashboardBuckets = {
    expired: [],
    expiringSoon: [],
    fresh: [],
    expiryUnknown: [],
  };

  for (const item of params.items) {
    if (item.availableQuantity <= 0) continue;

    const ev = evaluateInventoryStatus(item, ref, thresholdDays);
    const entry: ExpiryReminderItem = {
      item,
      daysUntilExpiry: ev.daysUntilExpiry,
      bucket: ev.expiryStatus,
      expirySourceLabel: getExpirySourceLabel(item.expirySource),
      matchedReplacement: findReplacement(item),
    };

    if (ev.expiryStatus === 'expired') buckets.expired.push(entry);
    else if (ev.expiryStatus === 'expiring_soon') buckets.expiringSoon.push(entry);
    else if (ev.expiryStatus === 'fresh') buckets.fresh.push(entry);
    else buckets.expiryUnknown.push(entry);
  }

  const byNearest = (a: ExpiryReminderItem, b: ExpiryReminderItem) =>
    (a.daysUntilExpiry ?? 99999) - (b.daysUntilExpiry ?? 99999);

  buckets.expired.sort(byNearest);
  buckets.expiringSoon.sort(byNearest);
  buckets.fresh.sort(byNearest);

  return buckets;
};
