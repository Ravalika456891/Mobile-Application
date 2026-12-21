export const SUPPORT_STATUSES = [
  'Open',
  'Assigned',
  'In Progress',
  'Waiting for Customer',
  'Resolved',
  'Closed',
] as const;

export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const SYSTEM_EVENT_SEVERITIES = ['Critical', 'High', 'Medium', 'Low'] as const;
export type SystemEventSeverity = (typeof SYSTEM_EVENT_SEVERITIES)[number];

export const PAID_PLUS_ENABLED = false;

export const BACKUP_POLICY_SPEC = {
  rpoTargetHours: 24,
  rtoTargetHours: 4,
  retentionDays: 35,
  encryptionStandard: 'AES-256 encrypted automated snapshot policy',
  restoreTestingCadence: 'Monthly verification drill',
  liveCloudBackupsConfigured: false,
  honestStatusNotice:
    'RPO/RTO backup targets and encrypted ledger retention policy are defined; live cloud PITR backups activate once managed Postgres/cloud storage is provisioned.',
} as const;

export interface PromotionCandidate {
  id: string;
  couponCode: string | null;
  discountType: string;
  discountValue: number;
  minOrderPaise: number;
  maxDiscountPaise: number;
  usageLimit: number;
  perCustomerLimit: number;
  usedCount: number;
  allowStacking: boolean;
  startsAt: Date;
  endsAt: Date;
  status: string;
}

export function evaluatePromotionEligibility(params: {
  promotion: PromotionCandidate;
  orderSubtotalPaise: number;
  customerRedemptionCount: number;
  alreadyAppliedPromotionIds: string[];
  now?: Date;
}): {
  eligible: boolean;
  reason?: string;
  discountPaise: number;
} {
  const now = params.now || new Date();
  const p = params.promotion;

  if (p.status !== 'active') {
    return { eligible: false, reason: 'Promotion is not active', discountPaise: 0 };
  }
  if (now < p.startsAt || now > p.endsAt) {
    return { eligible: false, reason: 'Promotion is outside its validity window', discountPaise: 0 };
  }
  if (params.orderSubtotalPaise < p.minOrderPaise) {
    return { eligible: false, reason: 'Minimum order threshold not met', discountPaise: 0 };
  }
  if (p.usedCount >= p.usageLimit) {
    return { eligible: false, reason: 'Promotion global usage cap reached', discountPaise: 0 };
  }
  if (params.customerRedemptionCount >= p.perCustomerLimit) {
    return { eligible: false, reason: 'Per-customer redemption limit reached', discountPaise: 0 };
  }
  if (!p.allowStacking && params.alreadyAppliedPromotionIds.length > 0) {
    return { eligible: false, reason: 'Promotion cannot be stacked with existing offers', discountPaise: 0 };
  }

  let discountPaise = 0;
  if (p.discountType === 'percentage') {
    discountPaise = Math.round((params.orderSubtotalPaise * p.discountValue) / 100);
    if (p.maxDiscountPaise > 0) {
      discountPaise = Math.min(discountPaise, p.maxDiscountPaise);
    }
  } else if (p.discountType === 'fixed') {
    discountPaise = Math.min(params.orderSubtotalPaise, p.discountValue);
  }

  return { eligible: true, discountPaise: Math.max(0, discountPaise) };
}

export function evaluateReferralEligibility(params: {
  referrerUserId: string;
  referredUserId: string;
  firstOrderStatus: string | null;
  firstOrderPaymentStatus: string | null;
  existingReferralCountForReferredUser: number;
}): {
  eligible: boolean;
  status: 'pending' | 'eligible' | 'blocked_fraud';
  reason: string;
} {
  if (!params.referrerUserId || !params.referredUserId) {
    return { eligible: false, status: 'blocked_fraud', reason: 'Missing referrer or referred user ID' };
  }
  if (params.referrerUserId === params.referredUserId) {
    return { eligible: false, status: 'blocked_fraud', reason: 'Self-referrals are blocked' };
  }
  if (params.existingReferralCountForReferredUser > 0) {
    return { eligible: false, status: 'blocked_fraud', reason: 'Duplicate referral reward blocked' };
  }
  const orderCompleted = params.firstOrderStatus === 'Delivered';
  const paymentVerified =
    params.firstOrderPaymentStatus === 'Captured' || params.firstOrderPaymentStatus === 'Paid';
  if (!orderCompleted || !paymentVerified) {
    return {
      eligible: false,
      status: 'pending',
      reason: 'Awaiting completed first order and verified payment',
    };
  }
  return {
    eligible: true,
    status: 'eligible',
    reason: 'Eligible for referral reward',
  };
}

export function evaluateSubscriptionGovernance(params: {
  currentStatus: string;
  requestedAction: 'pause' | 'resume' | 'cancel' | 'skip' | 'auto_charge_attempt';
  explicitPaymentAuthorization?: boolean;
}) {
  if (params.requestedAction === 'auto_charge_attempt' && !params.explicitPaymentAuthorization) {
    return {
      allowed: false,
      nextStatus: params.currentStatus,
      reason: 'Unapproved recurring auto-charging is blocked without explicit customer payment authorization.',
    };
  }
  if (params.requestedAction === 'pause') {
    return { allowed: true, nextStatus: 'paused', reason: 'Subscription paused by customer/admin governance.' };
  }
  if (params.requestedAction === 'resume') {
    return { allowed: true, nextStatus: 'active', reason: 'Subscription resumed.' };
  }
  if (params.requestedAction === 'cancel') {
    return { allowed: true, nextStatus: 'cancelled', reason: 'Subscription cancelled cleanly.' };
  }
  return { allowed: true, nextStatus: params.currentStatus, reason: 'Delivery cycle skipped.' };
}

export function groupProductRequestsByDemand(
  requests: Array<{ id: string; summary: string; userId: string; status: string }>
) {
  const groups = new Map<
    string,
    {
      normalizedProduct: string;
      demandCount: number;
      requestIds: string[];
      openCount: number;
      autoAddedToCatalogue: false;
    }
  >();

  for (const r of requests) {
    const key = r.summary.trim().toLowerCase();
    if (!key) continue;
    const cur = groups.get(key) || {
      normalizedProduct: key,
      demandCount: 0,
      requestIds: [],
      openCount: 0,
      autoAddedToCatalogue: false as const,
    };
    cur.demandCount += 1;
    cur.requestIds.push(r.id);
    if (r.status !== 'Closed' && r.status !== 'Resolved') {
      cur.openCount += 1;
    }
    groups.set(key, cur);
  }

  return Array.from(groups.values()).sort((a, b) => b.demandCount - a.demandCount);
}

export function canDispatchNotification(params: {
  channelType: 'transactional' | 'promotional';
  promotionalOptIn: boolean;
  dedupeKey: string;
  alreadySentDedupeKeys: Set<string>;
  body: string;
}) {
  if (/otp|password|token|secret|cvv|cardNumber/i.test(params.body)) {
    return {
      send: false,
      status: 'blocked_sensitive' as const,
      reason: 'Blocked notification containing sensitive secret or OTP/payment pattern',
    };
  }
  if (params.channelType === 'promotional' && !params.promotionalOptIn) {
    return {
      send: false,
      status: 'suppressed_opt_out' as const,
      reason: 'Customer has opted out of promotional notifications',
    };
  }
  if (params.alreadySentDedupeKeys.has(params.dedupeKey)) {
    return {
      send: false,
      status: 'deduped' as const,
      reason: 'Duplicate notification suppressed',
    };
  }
  return { send: true, status: 'queued' as const, reason: 'Ready for dispatch' };
}
