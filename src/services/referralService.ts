import referralConfigData from '../data/referralConfig.json';
import { REWARDS_CONFIG, RewardTransaction } from './rewardsService';

export interface ReferralConfig {
  version: string;
  isPrototypeMode: boolean;
  businessApprovalRequired: boolean;
  referrerRewardPoints: number;
  refereeWelcomePoints: number;
  minEligibleOrderRupees: number;
  maxReferralsPerCustomer: number;
  termsAndConditions: string[];
}

export const REFERRAL_CONFIG: ReferralConfig = referralConfigData as ReferralConfig;

export type ReferralStatus = 'invited' | 'signed_up' | 'qualified' | 'rewarded' | 'cancelled';

export interface ReferralRecord {
  id: string;
  referrerCustomerId: string;
  refereeLabel: string; // e.g. friend's name or masked contact
  referralCodeUsed: string;
  status: ReferralStatus;
  eligibleOrderId?: string;
  eligibleOrderAmountRupees?: number;
  rewardPointsCredited: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerReferralProfile {
  customerId: string;
  referralCode: string;
  appliedFriendCode?: string;
  appliedAt?: string;
}

export interface ReferralSummary {
  totalInvites: number;
  pendingCount: number;
  qualifiedCount: number;
  rewardedCount: number;
  totalPointsEarned: number;
  remainingQuota: number;
}

/**
 * Deterministically generate a clean, stable referral code per customer (e.g. QM-RAVA-4F8A).
 */
export const generateCustomerReferralCode = (
  customerId: string,
  customerName?: string
): string => {
  const cleanName = String(customerName || 'USER')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase()
    .slice(0, 4)
    .padEnd(4, 'X');

  let hash = 5381;
  const seed = String(customerId || 'guest');
  for (let i = 0; i < seed.length; i += 1) {
    hash = ((hash * 33) ^ seed.charCodeAt(i)) >>> 0;
  }
  const suffix = hash.toString(16).toUpperCase().padStart(4, '0').slice(0, 4);
  return `QM-${cleanName}-${suffix}`;
};

export const buildReferralShareMessage = (
  referralCode: string,
  config: ReferralConfig = REFERRAL_CONFIG
): string => {
  return `Shop fresh groceries in 10 mins on QuickMart! Use my referral code ${referralCode} on your first order of ₹${config.minEligibleOrderRupees}+ to earn ${config.refereeWelcomePoints} QuickMart Reward Points.`;
};

/**
 * Strictly validate a friend's referral code before applying it:
 * - Blocks malformed codes
 * - Blocks self-referral
 * - Blocks duplicate application
 * - Blocks customers who already have completed orders
 */
export const validateReferralCodeApplication = (params: {
  inputCode: string;
  ownCode: string;
  alreadyAppliedCode?: string;
  completedOrderCount: number;
}): { valid: boolean; normalizedCode?: string; reason?: string } => {
  const normalized = String(params.inputCode || '').trim().toUpperCase();
  if (!/^QM-[A-Z0-9]{2,8}-[A-Z0-9]{4}$/.test(normalized)) {
    return {
      valid: false,
      reason: 'Enter a valid QuickMart referral code (format: QM-XXXX-1234).',
    };
  }
  if (normalized === String(params.ownCode || '').trim().toUpperCase()) {
    return {
      valid: false,
      reason: 'You cannot use your own referral code (self-referral is not allowed).',
    };
  }
  if (params.alreadyAppliedCode) {
    return {
      valid: false,
      reason: `Referral code ${params.alreadyAppliedCode} is already applied to your account.`,
    };
  }
  if ((params.completedOrderCount || 0) > 0) {
    return {
      valid: false,
      reason: 'Referral codes can only be applied before your first completed order.',
    };
  }
  return { valid: true, normalizedCode: normalized };
};

/**
 * Build an idempotent QuickMart Rewards ledger entry when a referral qualifies & is rewarded.
 * Guarantees duplicate referral payouts are prevented and ineligible orders are rejected.
 */
export const buildReferralRewardTransaction = (params: {
  record: ReferralRecord;
  existingRewardedCount: number;
  config?: ReferralConfig;
  now?: Date;
}): { eligible: boolean; transaction?: RewardTransaction; reason?: string } => {
  const cfg = params.config || REFERRAL_CONFIG;
  const now = params.now || new Date();
  const { record } = params;

  if (record.status === 'cancelled') {
    return { eligible: false, reason: 'Cancelled or refunded referral order does not qualify.' };
  }
  if (record.status === 'rewarded') {
    return { eligible: false, reason: 'Referral reward has already been credited.' };
  }
  if (params.existingRewardedCount >= cfg.maxReferralsPerCustomer) {
    return { eligible: false, reason: `Maximum referral quota (${cfg.maxReferralsPerCustomer}) reached.` };
  }
  const amt = Number(record.eligibleOrderAmountRupees || 0);
  if (!record.eligibleOrderId || amt < cfg.minEligibleOrderRupees) {
    return {
      eligible: false,
      reason: `Referred friend must complete an eligible order of at least ₹${cfg.minEligibleOrderRupees}.`,
    };
  }

  const expiresAt = new Date(
    now.getTime() + REWARDS_CONFIG.pointExpiryDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const transaction: RewardTransaction = {
    id: `rwd-ref-${record.id}`,
    customerId: record.referrerCustomerId,
    type: 'earn_referral',
    orderId: record.eligibleOrderId,
    points: cfg.referrerRewardPoints,
    status: 'completed',
    description: `Referral bonus for ${record.refereeLabel} (Order #${record.eligibleOrderId})`,
    createdAt: now.toISOString(),
    expiresAt,
    idempotencyKey: `earn_referral:${record.referrerCustomerId}:${record.id}`,
  };

  return { eligible: true, transaction };
};

export const computeReferralSummary = (
  records: ReferralRecord[],
  config: ReferralConfig = REFERRAL_CONFIG
): ReferralSummary => {
  let pendingCount = 0;
  let qualifiedCount = 0;
  let rewardedCount = 0;
  let totalPointsEarned = 0;

  for (const r of records) {
    if (r.status === 'invited' || r.status === 'signed_up') pendingCount += 1;
    if (r.status === 'qualified') qualifiedCount += 1;
    if (r.status === 'rewarded') {
      rewardedCount += 1;
      totalPointsEarned += Math.max(0, Math.round(r.rewardPointsCredited || 0));
    }
  }

  return {
    totalInvites: records.length,
    pendingCount,
    qualifiedCount,
    rewardedCount,
    totalPointsEarned,
    remainingQuota: Math.max(0, config.maxReferralsPerCustomer - rewardedCount),
  };
};
