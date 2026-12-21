import rewardsConfigData from '../data/rewardsConfig.json';
import { Order } from '../types';
import { formatPaise, toPaise } from './billingService';

export interface RewardBenefitTier {
  id: string;
  title: string;
  pointsRequired: number;
  estimatedDiscountPaise: number;
  minCartRupees: number;
}

export interface RewardsConfig {
  version: string;
  isPrototypeMode: boolean;
  businessApprovalRequired: boolean;
  earnRatePointsPer100Rupees: number;
  firstOrderBonusPoints: number;
  pointValuePaise: number;
  minRedemptionPoints: number;
  maxRedemptionPercentOfSubtotal: number;
  allowStackingWithCoupons: boolean;
  pointExpiryDays: number;
  upcomingExpiryWindowDays: number;
  redemptionBenefits: RewardBenefitTier[];
  termsAndConditions: string[];
}

export const REWARDS_CONFIG: RewardsConfig = rewardsConfigData as RewardsConfig;

export type RewardTransactionType =
  | 'earn_purchase'
  | 'earn_first_order'
  | 'earn_campaign'
  | 'earn_product_bonus'
  | 'earn_referral'
  | 'earn_membership'
  | 'redeem'
  | 'reverse_refund'
  | 'expire';

export type RewardTransactionStatus = 'completed' | 'pending' | 'reversed' | 'expired';

export interface RewardTransaction {
  id: string;
  customerId: string;
  type: RewardTransactionType;
  orderId?: string;
  points: number; // always positive integer; direction is determined by `type`
  status: RewardTransactionStatus;
  description: string;
  createdAt: string; // ISO
  expiresAt?: string; // ISO (for earned point batches)
  idempotencyKey: string;
}

export interface UpcomingPointExpiry {
  transactionId: string;
  points: number;
  expiresAt: string; // YYYY-MM-DD
  daysRemaining: number;
}

export interface RewardsBalanceSummary {
  availablePoints: number;
  estimatedValuePaise: number;
  totalEarnedPoints: number;
  totalRedeemedPoints: number;
  pendingPoints: number;
  expiredPoints: number;
  reversedPoints: number;
  upcomingExpiries: UpcomingPointExpiry[];
}

export interface AppliedRewardRedemption {
  customerId: string;
  points: number;
  estimatedDiscountPaise: number;
  appliedAt: string;
}

export interface RewardRedemptionValidation {
  valid: boolean;
  pointsToRedeem: number;
  estimatedDiscountPaise: number;
  remainingPoints: number;
  reason?: string;
}

const isEarnType = (type: RewardTransactionType): boolean =>
  type === 'earn_purchase' ||
  type === 'earn_first_order' ||
  type === 'earn_campaign' ||
  type === 'earn_product_bonus' ||
  type === 'earn_referral' ||
  type === 'earn_membership';

const addDaysIso = (baseDate: Date, days: number): string => {
  const d = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);
  return d.toISOString();
};

/**
 * Calculate eligible purchase points for an order total using configurable rules.
 */
export const calculatePurchasePoints = (
  orderTotalRupees: number,
  config: RewardsConfig = REWARDS_CONFIG
): number => {
  const safe = Number(orderTotalRupees);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  return Math.floor((safe / 100) * config.earnRatePointsPer100Rupees);
};

/**
 * Deterministically synchronize order history into an auditable reward ledger:
 * - Never awards points for cancelled or failed orders.
 * - Pending points for in-progress orders; Completed points for delivered orders.
 * - First-order bonus awarded once on the first completed order.
 * - Reverses earned points on refunded orders.
 * - Strictly idempotent via `idempotencyKey` (zero duplicate transactions).
 */
export const syncOrderRewardsLedger = (params: {
  customerId: string;
  orders: Order[];
  existingLedger: RewardTransaction[];
  config?: RewardsConfig;
  now?: Date;
}): RewardTransaction[] => {
  const cfg = params.config || REWARDS_CONFIG;
  const now = params.now || new Date();
  const ledger = [...params.existingLedger];
  const byKey = new Map<string, number>();
  ledger.forEach((tx, idx) => byKey.set(tx.idempotencyKey, idx));

  const sortedOrders = [...(params.orders || [])].sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return ta - tb;
  });

  let completedCount = 0;

  for (const order of sortedOrders) {
    const orderId = String(order.orderId || order.id || '').trim();
    if (!orderId) continue;

    const status = String(order.orderStatus || order.status || '').toUpperCase();
    const orderAmount = Number(order.totalAmount ?? order.total ?? 0);
    const createdDate = order.createdAt ? new Date(order.createdAt) : now;
    const pts = calculatePurchasePoints(orderAmount, cfg);
    const earnKey = `earn_purchase:${params.customerId}:${orderId}`;

    if (status === 'CANCELLED' || status === 'FAILED' || status === 'PAYMENT_FAILED') {
      // Remove any pending earn entry if order was cancelled before completion
      const existingIdx = byKey.get(earnKey);
      if (existingIdx !== undefined && ledger[existingIdx].status === 'pending') {
        ledger[existingIdx] = {
          ...ledger[existingIdx],
          status: 'reversed',
          description: `Order #${orderId} cancelled — pending points voided`,
        };
      }
      continue;
    }

    if (status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED') {
      const revKey = `reverse_refund:${params.customerId}:${orderId}`;
      const existingEarnIdx = byKey.get(earnKey);
      const earnedPts =
        existingEarnIdx !== undefined ? ledger[existingEarnIdx].points : pts;

      if (earnedPts > 0 && !byKey.has(revKey)) {
        const revTx: RewardTransaction = {
          id: `rwd-rev-${orderId}`,
          customerId: params.customerId,
          type: 'reverse_refund',
          orderId,
          points: earnedPts,
          status: 'reversed',
          description: `Points reversed for refunded Order #${orderId}`,
          createdAt: now.toISOString(),
          idempotencyKey: revKey,
        };
        byKey.set(revKey, ledger.length);
        ledger.push(revTx);
      }
      continue;
    }

    const isDelivered = status === 'DELIVERED' || status === 'COMPLETED';
    if (isDelivered) {
      completedCount += 1;
    }

    if (pts > 0) {
      const existingIdx = byKey.get(earnKey);
      if (existingIdx === undefined) {
        const tx: RewardTransaction = {
          id: `rwd-ord-${orderId}`,
          customerId: params.customerId,
          type: 'earn_purchase',
          orderId,
          points: pts,
          status: isDelivered ? 'completed' : 'pending',
          description: isDelivered
            ? `Earned on completed Order #${orderId}`
            : `Pending for Order #${orderId} (credits on delivery)`,
          createdAt: createdDate.toISOString(),
          expiresAt: isDelivered ? addDaysIso(createdDate, cfg.pointExpiryDays) : undefined,
          idempotencyKey: earnKey,
        };
        byKey.set(earnKey, ledger.length);
        ledger.push(tx);
      } else if (isDelivered && ledger[existingIdx].status === 'pending') {
        ledger[existingIdx] = {
          ...ledger[existingIdx],
          status: 'completed',
          description: `Earned on completed Order #${orderId}`,
          expiresAt: addDaysIso(createdDate, cfg.pointExpiryDays),
        };
      }
    }

    // First-order bonus (awarded once on first completed order)
    if (isDelivered && completedCount === 1 && cfg.firstOrderBonusPoints > 0) {
      const firstKey = `earn_first_order:${params.customerId}`;
      if (!byKey.has(firstKey)) {
        const bonusTx: RewardTransaction = {
          id: `rwd-first-${orderId}`,
          customerId: params.customerId,
          type: 'earn_first_order',
          orderId,
          points: cfg.firstOrderBonusPoints,
          status: 'completed',
          description: `First-order welcome bonus (Order #${orderId})`,
          createdAt: createdDate.toISOString(),
          expiresAt: addDaysIso(createdDate, cfg.pointExpiryDays),
          idempotencyKey: firstKey,
        };
        byKey.set(firstKey, ledger.length);
        ledger.push(bonusTx);
      }
    }
  }

  // Sort newest first for display
  ledger.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return ledger;
};

/**
 * Compute live rewards summary (available, earned, redeemed, pending, expired, upcoming expiries).
 * Guarantees available points can never be negative.
 */
export const computeRewardsBalance = (
  ledger: RewardTransaction[],
  now: Date = new Date(),
  config: RewardsConfig = REWARDS_CONFIG
): RewardsBalanceSummary => {
  let totalEarnedPoints = 0;
  let totalRedeemedPoints = 0;
  let pendingPoints = 0;
  let expiredPoints = 0;
  let reversedPoints = 0;
  const upcomingExpiries: UpcomingPointExpiry[] = [];

  const nowMs = now.getTime();

  for (const tx of ledger) {
    const pts = Math.max(0, Math.round(Number(tx.points || 0)));
    if (pts <= 0) continue;

    if (isEarnType(tx.type)) {
      if (tx.status === 'pending') {
        pendingPoints += pts;
        continue;
      }
      if (tx.status === 'reversed') {
        continue;
      }

      const expMs = tx.expiresAt ? new Date(tx.expiresAt).getTime() : null;
      if (tx.status === 'expired' || (expMs !== null && !Number.isNaN(expMs) && expMs < nowMs)) {
        expiredPoints += pts;
        totalEarnedPoints += pts;
        continue;
      }

      totalEarnedPoints += pts;

      if (expMs !== null && !Number.isNaN(expMs)) {
        const daysRemaining = Math.ceil((expMs - nowMs) / (1000 * 60 * 60 * 24));
        if (daysRemaining >= 0 && daysRemaining <= config.upcomingExpiryWindowDays) {
          upcomingExpiries.push({
            transactionId: tx.id,
            points: pts,
            expiresAt: new Date(expMs).toISOString().slice(0, 10),
            daysRemaining,
          });
        }
      }
    } else if (tx.type === 'redeem' && tx.status === 'completed') {
      totalRedeemedPoints += pts;
    } else if (tx.type === 'reverse_refund') {
      reversedPoints += pts;
    } else if (tx.type === 'expire') {
      expiredPoints += pts;
    }
  }

  const rawAvailable = totalEarnedPoints - totalRedeemedPoints - reversedPoints - expiredPoints;
  const availablePoints = Math.max(0, rawAvailable);

  upcomingExpiries.sort((a, b) => a.daysRemaining - b.daysRemaining);

  return {
    availablePoints,
    estimatedValuePaise: availablePoints * config.pointValuePaise,
    totalEarnedPoints,
    totalRedeemedPoints,
    pendingPoints,
    expiredPoints,
    reversedPoints,
    upcomingExpiries,
  };
};

/**
 * Validate reward redemption against balance, minimum threshold, cart subtotal cap,
 * and Smart Coupon compatibility. Never permits negative balance.
 */
export const validateRewardRedemption = (params: {
  pointsToRedeem: number;
  availablePoints: number;
  cartSubtotalPaise: number;
  hasAppliedCoupon: boolean;
  config?: RewardsConfig;
}): RewardRedemptionValidation => {
  const cfg = params.config || REWARDS_CONFIG;
  const requested = Math.floor(Number(params.pointsToRedeem || 0));
  const avail = Math.max(0, Math.floor(Number(params.availablePoints || 0)));

  if (!Number.isFinite(requested) || requested <= 0) {
    return {
      valid: false,
      pointsToRedeem: 0,
      estimatedDiscountPaise: 0,
      remainingPoints: avail,
      reason: 'Enter a valid number of points to redeem.',
    };
  }

  if (requested < cfg.minRedemptionPoints) {
    return {
      valid: false,
      pointsToRedeem: 0,
      estimatedDiscountPaise: 0,
      remainingPoints: avail,
      reason: `Minimum ${cfg.minRedemptionPoints} points required for redemption.`,
    };
  }

  if (requested > avail) {
    return {
      valid: false,
      pointsToRedeem: 0,
      estimatedDiscountPaise: 0,
      remainingPoints: avail,
      reason: `Insufficient balance. You have ${avail} available points.`,
    };
  }

  if (params.hasAppliedCoupon && !cfg.allowStackingWithCoupons) {
    return {
      valid: false,
      pointsToRedeem: 0,
      estimatedDiscountPaise: 0,
      remainingPoints: avail,
      reason: 'Reward points cannot be combined with an applied coupon. Remove the coupon first.',
    };
  }

  if (params.cartSubtotalPaise <= 0) {
    return {
      valid: false,
      pointsToRedeem: 0,
      estimatedDiscountPaise: 0,
      remainingPoints: avail,
      reason: 'Add items to your cart before redeeming reward points.',
    };
  }

  const maxAllowedDiscountPaise = Math.floor(
    (params.cartSubtotalPaise * cfg.maxRedemptionPercentOfSubtotal) / 100
  );
  const requestedDiscountPaise = requested * cfg.pointValuePaise;

  if (requestedDiscountPaise > maxAllowedDiscountPaise) {
    const maxPts = Math.floor(maxAllowedDiscountPaise / cfg.pointValuePaise);
    return {
      valid: false,
      pointsToRedeem: 0,
      estimatedDiscountPaise: 0,
      remainingPoints: avail,
      reason: `Max ${cfg.maxRedemptionPercentOfSubtotal}% of cart value (${formatPaise(maxAllowedDiscountPaise)} / ${maxPts} pts) can be redeemed on this order.`,
    };
  }

  return {
    valid: true,
    pointsToRedeem: requested,
    estimatedDiscountPaise: requestedDiscountPaise,
    remainingPoints: avail - requested,
  };
};
