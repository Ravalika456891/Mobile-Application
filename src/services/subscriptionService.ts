import { Product } from '../types';
import { BILLING_CONFIG } from './billingService';

export type SubscriptionFrequency =
  | 'daily'
  | 'alternate_days'
  | 'every_3_days'
  | 'weekly'
  | 'twice_a_week'
  | 'every_15_days'
  | 'monthly'
  | 'custom';

export const SUBSCRIPTION_FREQUENCIES: {
  id: SubscriptionFrequency;
  label: string;
  intervalDays: number;
}[] = [
  { id: 'daily', label: 'Daily', intervalDays: 1 },
  { id: 'alternate_days', label: 'Alternate Days', intervalDays: 2 },
  { id: 'every_3_days', label: 'Every 3 Days', intervalDays: 3 },
  { id: 'twice_a_week', label: 'Twice a Week', intervalDays: 3 },
  { id: 'weekly', label: 'Weekly', intervalDays: 7 },
  { id: 'every_15_days', label: 'Every 15 Days', intervalDays: 15 },
  { id: 'monthly', label: 'Monthly', intervalDays: 30 },
  { id: 'custom', label: 'Custom Days', intervalDays: 5 },
];

export type SubscriptionStatus =
  | 'active'
  | 'paused'
  | 'upcoming'
  | 'skipped'
  | 'cancelled'
  | 'completed';

export interface GrocerySubscription {
  id: string;
  customerId: string;
  productId: string;
  variantId?: string;
  productName: string;
  productImage?: string;
  weightOrSize?: string;
  quantity: number;
  frequency: SubscriptionFrequency;
  customIntervalDays?: number;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (optional)
  preferredDeliverySlot?: string;
  deliveryAddressSummary?: string;
  lastRecordedPriceRupees: number;
  maxAcceptablePriceRupees?: number;
  reminderHoursBefore: number;
  status: SubscriptionStatus;
  skippedDates: string[]; // YYYY-MM-DD
  confirmedDates: string[]; // YYYY-MM-DD (prevents duplicate confirmed cart transfers)
  isLocalPrototype: true;
  createdAt: string;
  updatedAt: string;
}

export interface UpcomingSubscriptionDelivery {
  subscription: GrocerySubscription;
  scheduledDate: string; // YYYY-MM-DD
  daysAway: number;
  liveProduct: Product | null;
  priceChanged: boolean;
  exceedsMaxPrice: boolean;
  available: boolean;
  suggestedAlternative: Product | null;
}

/**
 * Check if a catalogue product is eligible for Grocery Subscriptions
 * (excludes prescription/pharmacy medicines).
 */
export const isSubscriptionEligibleProduct = (product: Product): boolean => {
  if (!product || !product.inStock || (product.stockCount ?? 0) <= 0) return false;
  if (product.price <= 0) return false;
  if ((product as any).prescriptionRequired || (product as any).isPrescriptionRequired) return false;
  const cat = String(product.category || '').toLowerCase();
  if (cat === 'pharmacy' || cat === 'pharmacy-healthcare') return false;
  return true;
};

const toUtcMidnight = (isoDate: string): number => {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

const fromUtcMidnight = (utcMs: number): string => new Date(utcMs).toISOString().slice(0, 10);

export const getFrequencyIntervalDays = (
  frequency: SubscriptionFrequency,
  customIntervalDays?: number
): number => {
  if (frequency === 'custom') {
    const safe = Math.round(Number(customIntervalDays || 5));
    return Math.max(1, Math.min(safe, 90));
  }
  const found = SUBSCRIPTION_FREQUENCIES.find((f) => f.id === frequency);
  return found ? found.intervalDays : 7;
};

/**
 * Deterministically calculate the next scheduled purchase date for an active subscription,
 * respecting startDate, optional endDate, skippedDates, and already-confirmedDates.
 * Returns null for paused, cancelled, or completed subscriptions.
 */
export const computeNextScheduledDate = (
  sub: GrocerySubscription,
  referenceDate: Date = new Date()
): string | null => {
  if (sub.status === 'paused' || sub.status === 'cancelled' || sub.status === 'completed') {
    return null;
  }

  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const startUtc = toUtcMidnight(sub.startDate);
  const endUtc = sub.endDate ? toUtcMidnight(sub.endDate) : null;
  if (endUtc !== null && refUtc > endUtc) {
    return null;
  }

  const intervalDays = getFrequencyIntervalDays(sub.frequency, sub.customIntervalDays);
  const stepMs = intervalDays * 24 * 60 * 60 * 1000;

  let candidateUtc = startUtc;
  if (candidateUtc < refUtc) {
    const diffDays = Math.ceil((refUtc - candidateUtc) / (24 * 60 * 60 * 1000));
    const steps = Math.ceil(diffDays / intervalDays);
    candidateUtc = startUtc + steps * stepMs;
  }

  // Advance past any skipped or already-confirmed dates (up to 60 iterations safety cap)
  for (let i = 0; i < 60; i += 1) {
    if (endUtc !== null && candidateUtc > endUtc) return null;
    const iso = fromUtcMidnight(candidateUtc);
    if (!sub.skippedDates.includes(iso) && !sub.confirmedDates.includes(iso)) {
      return iso;
    }
    candidateUtc += stepMs;
  }

  return null;
};

export const createGrocerySubscription = (params: {
  customerId: string;
  product: Product;
  quantity: number;
  frequency: SubscriptionFrequency;
  customIntervalDays?: number;
  startDate?: string;
  endDate?: string;
  preferredDeliverySlot?: string;
  deliveryAddressSummary?: string;
  maxAcceptablePriceRupees?: number;
  reminderHoursBefore?: number;
}): GrocerySubscription => {
  const now = new Date();
  const safeQty = Math.max(
    1,
    Math.min(Math.round(params.quantity || 1), BILLING_CONFIG.maxQuantityPerItem)
  );
  const startDate =
    params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
      ? params.startDate
      : now.toISOString().slice(0, 10);

  return {
    id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    customerId: String(params.customerId || 'guest').trim(),
    productId: params.product.id,
    productName: params.product.name,
    productImage: params.product.image,
    weightOrSize: params.product.weightOrSize,
    quantity: safeQty,
    frequency: params.frequency,
    customIntervalDays:
      params.frequency === 'custom'
        ? getFrequencyIntervalDays('custom', params.customIntervalDays)
        : undefined,
    startDate,
    endDate:
      params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)
        ? params.endDate
        : undefined,
    preferredDeliverySlot: params.preferredDeliverySlot || 'Morning (7 AM – 9 AM)',
    deliveryAddressSummary: params.deliveryAddressSummary || 'Default Delivery Address',
    lastRecordedPriceRupees: params.product.price,
    maxAcceptablePriceRupees:
      params.maxAcceptablePriceRupees && params.maxAcceptablePriceRupees > 0
        ? params.maxAcceptablePriceRupees
        : undefined,
    reminderHoursBefore: params.reminderHoursBefore ?? 12,
    status: 'active',
    skippedDates: [],
    confirmedDates: [],
    isLocalPrototype: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
};

export const pauseSubscription = (sub: GrocerySubscription): GrocerySubscription => ({
  ...sub,
  status: 'paused',
  updatedAt: new Date().toISOString(),
});

export const resumeSubscription = (sub: GrocerySubscription): GrocerySubscription => ({
  ...sub,
  status: 'active',
  updatedAt: new Date().toISOString(),
});

export const cancelSubscription = (sub: GrocerySubscription): GrocerySubscription => ({
  ...sub,
  status: 'cancelled',
  updatedAt: new Date().toISOString(),
});

export const skipNextSubscriptionDate = (
  sub: GrocerySubscription,
  referenceDate: Date = new Date()
): { updated: GrocerySubscription; skippedDate: string | null } => {
  const nextDate = computeNextScheduledDate(sub, referenceDate);
  if (!nextDate) return { updated: sub, skippedDate: null };
  return {
    skippedDate: nextDate,
    updated: {
      ...sub,
      skippedDates: Array.from(new Set([...sub.skippedDates, nextDate])),
      updatedAt: new Date().toISOString(),
    },
  };
};

/**
 * Build validated upcoming scheduled purchases across all active subscriptions.
 * Skipped, paused, and cancelled subscriptions never produce upcoming purchase reminders.
 */
export const getUpcomingSubscriptionDeliveries = (params: {
  subscriptions: GrocerySubscription[];
  liveProducts: Product[];
  referenceDate?: Date;
}): UpcomingSubscriptionDelivery[] => {
  const ref = params.referenceDate || new Date();
  const refUtc = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
  const liveMap = new Map<string, Product>();
  params.liveProducts.forEach((p) => liveMap.set(p.id, p));

  const upcoming: UpcomingSubscriptionDelivery[] = [];

  for (const sub of params.subscriptions) {
    const nextDate = computeNextScheduledDate(sub, ref);
    if (!nextDate) continue;

    const daysAway = Math.max(0, Math.round((toUtcMidnight(nextDate) - refUtc) / (24 * 60 * 60 * 1000)));
    const live = liveMap.get(sub.productId) || null;
    const available = Boolean(live && live.inStock && (live.stockCount ?? 0) > 0);
    const priceChanged = Boolean(live && live.price !== sub.lastRecordedPriceRupees);
    const exceedsMaxPrice = Boolean(
      live && sub.maxAcceptablePriceRupees && live.price > sub.maxAcceptablePriceRupees
    );

    let suggestedAlternative: Product | null = null;
    if (!available) {
      const q = sub.productName.toLowerCase().split(' ')[0];
      suggestedAlternative =
        params.liveProducts.find(
          (p) =>
            p.id !== sub.productId &&
            isSubscriptionEligibleProduct(p) &&
            p.name.toLowerCase().includes(q)
        ) || null;
    }

    upcoming.push({
      subscription: sub,
      scheduledDate: nextDate,
      daysAway,
      liveProduct: live,
      priceChanged,
      exceedsMaxPrice,
      available,
      suggestedAlternative,
    });
  }

  upcoming.sort((a, b) => a.daysAway - b.daysAway);
  return upcoming;
};
