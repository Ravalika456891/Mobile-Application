import membershipConfigData from '../data/membershipConfig.json';
import { toPaise } from './billingService';
import { REWARDS_CONFIG, RewardTransaction } from './rewardsService';

export interface MembershipPlan {
  id: string;
  name: string;
  priceRupees: number;
  durationDays: number;
  badge: string;
  freeDeliveryMinOrderRupees: number;
  waiveHandlingMinOrderRupees: number;
  rewardPointsMultiplier: number;
  welcomeBonusPoints: number;
  benefits: string[];
}

export interface MembershipConfig {
  version: string;
  isPrototypeMode: boolean;
  businessApprovalRequired: boolean;
  plans: MembershipPlan[];
  termsAndConditions: string[];
}

export const MEMBERSHIP_CONFIG: MembershipConfig = membershipConfigData as MembershipConfig;

export type MembershipStatus = 'active' | 'cancelled_pending_expiry' | 'expired';

export interface CustomerMembership {
  customerId: string;
  planId: string;
  planName: string;
  priceRupees: number;
  status: MembershipStatus;
  autoRenew: boolean;
  startedAt: string; // ISO
  expiresAt: string; // ISO
  updatedAt: string; // ISO
}

export interface MembershipCartBenefitEvaluation {
  isActiveMember: boolean;
  planName: string | null;
  daysRemaining: number;
  freeDeliveryEligible: boolean;
  deliverySavingsPaise: number;
  handlingSavingsPaise: number;
  totalMemberSavingsPaise: number;
  rewardMultiplier: number;
  benefitSummary: string;
}

export const getMembershipPlanById = (
  planId: string,
  config: MembershipConfig = MEMBERSHIP_CONFIG
): MembershipPlan | null => {
  return config.plans.find((p) => p.id === planId) || null;
};

/**
 * Determine if a customer membership is currently active (not past expiresAt).
 */
export const isMembershipCurrentlyActive = (
  membership: CustomerMembership | null | undefined,
  now: Date = new Date()
): boolean => {
  if (!membership) return false;
  if (membership.status === 'expired') return false;
  const expMs = new Date(membership.expiresAt).getTime();
  if (Number.isNaN(expMs)) return false;
  return expMs > now.getTime();
};

export const getMembershipDaysRemaining = (
  membership: CustomerMembership | null | undefined,
  now: Date = new Date()
): number => {
  if (!isMembershipCurrentlyActive(membership, now) || !membership) return 0;
  const expMs = new Date(membership.expiresAt).getTime();
  return Math.max(0, Math.ceil((expMs - now.getTime()) / (1000 * 60 * 60 * 24)));
};

/**
 * Activate a QuickMart Plus prototype plan and optionally produce an idempotent
 * QuickMart Rewards welcome bonus transaction. Prevents duplicate activation of the same active plan.
 */
export const activateMembershipPlan = (params: {
  customerId: string;
  planId: string;
  existingMembership?: CustomerMembership | null;
  config?: MembershipConfig;
  now?: Date;
}): {
  success: boolean;
  membership?: CustomerMembership;
  welcomeRewardTx?: RewardTransaction;
  reason?: string;
} => {
  const cfg = params.config || MEMBERSHIP_CONFIG;
  const now = params.now || new Date();
  const plan = getMembershipPlanById(params.planId, cfg);
  if (!plan) {
    return { success: false, reason: 'Selected membership plan was not found.' };
  }

  if (
    params.existingMembership &&
    isMembershipCurrentlyActive(params.existingMembership, now) &&
    params.existingMembership.planId === plan.id &&
    params.existingMembership.autoRenew
  ) {
    return {
      success: false,
      reason: `You already have an active ${plan.name} membership.`,
    };
  }

  const expiresAt = new Date(
    now.getTime() + plan.durationDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const membership: CustomerMembership = {
    customerId: String(params.customerId || 'guest').trim(),
    planId: plan.id,
    planName: plan.name,
    priceRupees: plan.priceRupees,
    status: 'active',
    autoRenew: true,
    startedAt: now.toISOString(),
    expiresAt,
    updatedAt: now.toISOString(),
  };

  let welcomeRewardTx: RewardTransaction | undefined;
  if (plan.welcomeBonusPoints > 0) {
    const rewardExpiresAt = new Date(
      now.getTime() + REWARDS_CONFIG.pointExpiryDays * 24 * 60 * 60 * 1000
    ).toISOString();
    welcomeRewardTx = {
      id: `rwd-plus-${plan.id}-${now.toISOString().slice(0, 10)}`,
      customerId: membership.customerId,
      type: 'earn_membership',
      points: plan.welcomeBonusPoints,
      status: 'completed',
      description: `${plan.name} welcome bonus points`,
      createdAt: now.toISOString(),
      expiresAt: rewardExpiresAt,
      idempotencyKey: `earn_membership:${membership.customerId}:${plan.id}`,
    };
  }

  return { success: true, membership, welcomeRewardTx };
};

/**
 * Cancel auto-renewal while preserving active benefits until the current period expires.
 */
export const cancelMembershipAutoRenew = (
  membership: CustomerMembership,
  now: Date = new Date()
): CustomerMembership => {
  const active = isMembershipCurrentlyActive(membership, now);
  return {
    ...membership,
    autoRenew: false,
    status: active ? 'cancelled_pending_expiry' : 'expired',
    updatedAt: now.toISOString(),
  };
};

/**
 * Evaluate QuickMart Plus preview savings for a customer's current shopping cart.
 */
export const evaluateMembershipCartBenefits = (params: {
  membership: CustomerMembership | null | undefined;
  itemSubtotalPaise: number;
  deliveryFeePaise: number;
  handlingFeePaise: number;
  config?: MembershipConfig;
  now?: Date;
}): MembershipCartBenefitEvaluation => {
  const cfg = params.config || MEMBERSHIP_CONFIG;
  const now = params.now || new Date();

  if (!params.membership || !isMembershipCurrentlyActive(params.membership, now)) {
    return {
      isActiveMember: false,
      planName: null,
      daysRemaining: 0,
      freeDeliveryEligible: false,
      deliverySavingsPaise: 0,
      handlingSavingsPaise: 0,
      totalMemberSavingsPaise: 0,
      rewardMultiplier: 1,
      benefitSummary: 'Join QuickMart Plus for free delivery & 2x Reward Points',
    };
  }

  const plan = getMembershipPlanById(params.membership.planId, cfg);
  if (!plan) {
    return {
      isActiveMember: false,
      planName: null,
      daysRemaining: 0,
      freeDeliveryEligible: false,
      deliverySavingsPaise: 0,
      handlingSavingsPaise: 0,
      totalMemberSavingsPaise: 0,
      rewardMultiplier: 1,
      benefitSummary: 'Membership plan unavailable',
    };
  }

  const freeDelMinPaise = toPaise(plan.freeDeliveryMinOrderRupees);
  const freeHandlingMinPaise = toPaise(plan.waiveHandlingMinOrderRupees);

  const freeDeliveryEligible = params.itemSubtotalPaise >= freeDelMinPaise;
  const deliverySavingsPaise = freeDeliveryEligible ? Math.max(0, params.deliveryFeePaise) : 0;
  const handlingSavingsPaise =
    params.itemSubtotalPaise >= freeHandlingMinPaise ? Math.max(0, params.handlingFeePaise) : 0;
  const totalMemberSavingsPaise = deliverySavingsPaise + handlingSavingsPaise;

  const perks: string[] = [];
  if (deliverySavingsPaise > 0) perks.push('Free Delivery');
  if (handlingSavingsPaise > 0) perks.push('Zero Handling');
  perks.push(`${plan.rewardPointsMultiplier}x Reward Points`);

  return {
    isActiveMember: true,
    planName: plan.name,
    daysRemaining: getMembershipDaysRemaining(params.membership, now),
    freeDeliveryEligible,
    deliverySavingsPaise,
    handlingSavingsPaise,
    totalMemberSavingsPaise,
    rewardMultiplier: plan.rewardPointsMultiplier,
    benefitSummary: perks.join(' • '),
  };
};
