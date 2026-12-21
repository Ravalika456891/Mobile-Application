import { Order } from '../types';

export type ReviewSortOption = 'recent' | 'highest' | 'lowest';

export interface ProductReviewItem {
  reviewId: string;
  productId: string;
  orderId: string;
  reviewerDisplayName: string; // Anonymized display only (never email, phone, or address)
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  verifiedPurchase: boolean;
  moderationStatus: 'approved' | 'pending' | 'flagged' | 'rejected';
  createdAt: string; // ISO date
}

export interface RatingDistributionRow {
  stars: 5 | 4 | 3 | 2 | 1;
  count: number;
  percent: number;
}

export interface ProductRatingSummary {
  averageRating: number | null;
  totalCount: number;
  distribution: RatingDistributionRow[];
}

export interface ReviewEligibilityResult {
  eligible: boolean;
  verifiedPurchaseOrderId: string | null;
  alreadyReviewedForOrder: boolean;
  reason: string;
}

/**
 * Shared customer product reviews & Admin Portal moderation require centralized PostgreSQL
 * `ProductReview` + verified purchase checks + moderation queue APIs (currently inactive).
 */
export const PRODUCT_REVIEWS_BACKEND_ACTIVE = false;

/**
 * Strip potential PII (emails, phone numbers, addresses) and expose only a privacy-safe label.
 */
export const formatAnonymizedReviewerName = (rawName?: string): string => {
  const cleaned = String(rawName || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '')
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}/g, '')
    .replace(/\b\d{6}\b/g, '')
    .replace(/[^\p{L}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'QuickMart Customer';
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 14);
  return `${parts[0].slice(0, 14)} ${parts[1][0].toUpperCase()}.`;
};

/**
 * Determine whether the customer purchased `productId` in a completed order
 * and enforce one review per eligible purchase order.
 */
export const checkVerifiedPurchaseEligibility = (params: {
  productId: string;
  orders: Order[];
  existingReviews: ProductReviewItem[];
  reviewerDisplayName?: string;
}): ReviewEligibilityResult => {
  const completedOrders = (params.orders || []).filter((o) => {
    const st = String(o.orderStatus || o.status || '').toUpperCase();
    return st === 'DELIVERED' || st === 'COMPLETED';
  });

  const matchingOrders = completedOrders.filter((o) =>
    (o.items || []).some((it) => it.product?.id === params.productId)
  );

  if (matchingOrders.length === 0) {
    return {
      eligible: false,
      verifiedPurchaseOrderId: null,
      alreadyReviewedForOrder: false,
      reason: 'Only customers with a delivered purchase of this item can leave a verified review.',
    };
  }

  const reviewedOrderIds = new Set(
    (params.existingReviews || [])
      .filter((r) => r.productId === params.productId)
      .map((r) => r.orderId)
  );

  const unreviewedOrder = matchingOrders.find(
    (o) => !reviewedOrderIds.has(String(o.orderId || o.id))
  );

  if (!unreviewedOrder) {
    return {
      eligible: false,
      verifiedPurchaseOrderId: String(matchingOrders[0].orderId || matchingOrders[0].id),
      alreadyReviewedForOrder: true,
      reason: 'You have already submitted a review for your verified purchase of this product.',
    };
  }

  return {
    eligible: true,
    verifiedPurchaseOrderId: String(unreviewedOrder.orderId || unreviewedOrder.id),
    alreadyReviewedForOrder: false,
    reason: 'Verified purchase confirmed. Ready once centralized review submission is enabled.',
  };
};

export const summarizeProductReviews = (reviews: ProductReviewItem[]): ProductRatingSummary => {
  const approved = (reviews || []).filter((r) => r.moderationStatus === 'approved');
  const counts: Record<1 | 2 | 3 | 4 | 5, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;

  for (const rev of approved) {
    const star = Math.max(1, Math.min(5, Math.round(rev.rating))) as 1 | 2 | 3 | 4 | 5;
    counts[star] += 1;
    sum += star;
  }

  const totalCount = approved.length;
  const distribution: RatingDistributionRow[] = ([5, 4, 3, 2, 1] as const).map((stars) => ({
    stars,
    count: counts[stars],
    percent: totalCount > 0 ? Math.round((counts[stars] / totalCount) * 100) : 0,
  }));

  return {
    averageRating: totalCount > 0 ? Math.round((sum / totalCount) * 10) / 10 : null,
    totalCount,
    distribution,
  };
};

export const sortProductReviews = (
  reviews: ProductReviewItem[],
  sortBy: ReviewSortOption
): ProductReviewItem[] => {
  const copy = [...(reviews || []).filter((r) => r.moderationStatus === 'approved')];
  if (sortBy === 'highest') {
    return copy.sort((a, b) => b.rating - a.rating || b.createdAt.localeCompare(a.createdAt));
  }
  if (sortBy === 'lowest') {
    return copy.sort((a, b) => a.rating - b.rating || b.createdAt.localeCompare(a.createdAt));
  }
  return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

export const buildReviewReportPayload = (reviewId: string, reason: string) => ({
  reviewId: String(reviewId || '').trim(),
  reason: String(reason || '').slice(0, 200).trim(),
  requiresModerationQueue: true,
  backendActive: PRODUCT_REVIEWS_BACKEND_ACTIVE,
});
