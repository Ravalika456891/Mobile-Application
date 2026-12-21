import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { EXPENSE_CATEGORIES } from '../analytics/analytics.util';
import {
  BACKUP_POLICY_SPEC,
  PAID_PLUS_ENABLED,
  SUPPORT_STATUSES,
  SYSTEM_EVENT_SEVERITIES,
  SystemEventSeverity,
  canDispatchNotification,
  evaluatePromotionEligibility,
  evaluateReferralEligibility,
  evaluateSubscriptionGovernance,
  groupProductRequestsByDemand,
} from './operations.util';

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  async listExpenses(query: { categoryCode?: string; warehouseId?: string; fromDate?: string; toDate?: string }) {
    return {
      categories: EXPENSE_CATEGORIES,
      items: await this.prisma.businessExpense.findMany({
        where: {
          ...(query.categoryCode ? { categoryCode: query.categoryCode } : {}),
          ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
          ...(query.fromDate || query.toDate
            ? {
                expenseDate: {
                  ...(query.fromDate ? { gte: query.fromDate } : {}),
                  ...(query.toDate ? { lte: query.toDate } : {}),
                },
              }
            : {}),
        },
        orderBy: { expenseDate: 'desc' },
        take: 200,
      }),
    };
  }

  async createExpense(params: {
    actorUserId: string;
    actorRole: string;
    categoryCode: string;
    warehouseId?: string;
    expenseDate: string;
    amountPaise: number;
    description: string;
    paymentStatus?: string;
    referenceNumber?: string;
  }) {
    const validCat = EXPENSE_CATEGORIES.find((c) => c.code === params.categoryCode);
    if (!validCat) {
      throw new BadRequestException(`Invalid expense categoryCode: ${params.categoryCode}`);
    }
    if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive integer');
    }

    await this.prisma.expenseCategory.upsert({
      where: { code: validCat.code },
      create: { code: validCat.code, label: validCat.label },
      update: {},
    });

    const created = await this.prisma.businessExpense.create({
      data: {
        categoryCode: params.categoryCode,
        warehouseId: params.warehouseId || null,
        expenseDate: params.expenseDate,
        amountPaise: params.amountPaise,
        description: params.description,
        paymentStatus: params.paymentStatus || 'pending',
        referenceNumber: params.referenceNumber || null,
        authorizedById: params.actorUserId,
        approvalStatus: 'approved',
      },
    });

    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'CREATE_BUSINESS_EXPENSE',
      entityType: 'BusinessExpense',
      entityId: created.id,
      diff: { categoryCode: created.categoryCode, amountPaise: created.amountPaise },
    });

    return created;
  }

  async listPromotions() {
    return this.prisma.promotion.findMany({
      include: { rules: true },
      orderBy: { startsAt: 'desc' },
      take: 200,
    });
  }

  async createPromotion(params: {
    actorUserId: string;
    actorRole: string;
    couponCode?: string;
    name: string;
    discountType: string;
    discountValue: number;
    minOrderPaise?: number;
    maxDiscountPaise?: number;
    usageLimit?: number;
    perCustomerLimit?: number;
    allowStacking?: boolean;
    startsAt: string;
    endsAt: string;
  }) {
    const created = await this.prisma.promotion.create({
      data: {
        couponCode: params.couponCode || null,
        name: params.name,
        discountType: params.discountType,
        discountValue: params.discountValue,
        minOrderPaise: params.minOrderPaise || 0,
        maxDiscountPaise: params.maxDiscountPaise || 0,
        usageLimit: params.usageLimit || 1000,
        perCustomerLimit: params.perCustomerLimit || 1,
        allowStacking: Boolean(params.allowStacking),
        startsAt: new Date(params.startsAt),
        endsAt: new Date(params.endsAt),
        status: 'active',
      },
    });

    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'CREATE_PROMOTION',
      entityType: 'Promotion',
      entityId: created.id,
      diff: { couponCode: created.couponCode, allowStacking: created.allowStacking },
    });

    return created;
  }

  async evaluatePromotion(params: {
    promotionId: string;
    userId: string;
    orderSubtotalPaise: number;
    alreadyAppliedPromotionIds?: string[];
  }) {
    const promotion = await this.prisma.promotion.findUnique({ where: { id: params.promotionId } });
    if (!promotion) throw new NotFoundException('Promotion not found');
    const customerRedemptionCount = await this.prisma.couponRedemption.count({
      where: { promotionId: promotion.id, userId: params.userId },
    });
    return evaluatePromotionEligibility({
      promotion,
      orderSubtotalPaise: params.orderSubtotalPaise,
      customerRedemptionCount,
      alreadyAppliedPromotionIds: params.alreadyAppliedPromotionIds || [],
    });
  }

  async validateReferral(params: {
    referrerUserId: string;
    referredUserId: string;
    firstOrderId?: string;
  }) {
    const [existingCount, firstOrder] = await Promise.all([
      this.prisma.referralRecord.count({
        where: { referredUserId: params.referredUserId, status: { in: ['eligible', 'credited'] } },
      }),
      params.firstOrderId
        ? this.prisma.order.findUnique({ where: { id: params.firstOrderId } })
        : Promise.resolve(null),
    ]);

    return evaluateReferralEligibility({
      referrerUserId: params.referrerUserId,
      referredUserId: params.referredUserId,
      firstOrderStatus: firstOrder?.status ?? null,
      firstOrderPaymentStatus: firstOrder?.paymentStatus ?? null,
      existingReferralCountForReferredUser: existingCount,
    });
  }

  async listSubscriptions(status?: string) {
    return {
      paidPlusEnabled: PAID_PLUS_ENABLED,
      items: await this.prisma.grocerySubscription.findMany({
        where: status ? { status } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    };
  }

  async governSubscription(params: {
    id: string;
    action: 'pause' | 'resume' | 'cancel' | 'skip' | 'auto_charge_attempt';
    explicitPaymentAuthorization?: boolean;
    actorUserId: string;
    actorRole: string;
    note?: string;
  }) {
    const sub = await this.prisma.grocerySubscription.findUnique({ where: { id: params.id } });
    if (!sub) throw new NotFoundException('Subscription not found');

    const check = evaluateSubscriptionGovernance({
      currentStatus: sub.status,
      requestedAction: params.action,
      explicitPaymentAuthorization: params.explicitPaymentAuthorization,
    });
    if (!check.allowed) {
      throw new BadRequestException(check.reason);
    }

    const updated = await this.prisma.grocerySubscription.update({
      where: { id: sub.id },
      data: { status: check.nextStatus },
    });

    await this.prisma.subscriptionEvent.create({
      data: {
        subscriptionId: sub.id,
        eventType: params.action,
        note: params.note || check.reason,
      },
    });

    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'GOVERN_SUBSCRIPTION',
      entityType: 'GrocerySubscription',
      entityId: sub.id,
      diff: { from: sub.status, to: check.nextStatus, action: params.action },
    });

    return updated;
  }

  async listSupportRequests(query: { status?: string; requestType?: string }) {
    return {
      supportedStatuses: SUPPORT_STATUSES,
      items: await this.prisma.supportRequest.findMany({
        where: {
          ...(query.status ? { status: query.status } : {}),
          ...(query.requestType ? { requestType: query.requestType } : {}),
        },
        orderBy: { updatedAt: 'desc' },
        take: 200,
      }),
    };
  }

  async updateSupportRequestStatus(params: {
    id: string;
    status: string;
    assignedAgentId?: string;
    reply?: string;
    actorUserId: string;
    actorRole: string;
  }) {
    if (!SUPPORT_STATUSES.includes(params.status as any)) {
      throw new BadRequestException(`Unsupported support status: ${params.status}`);
    }
    const existing = await this.prisma.supportRequest.findUnique({ where: { id: params.id } });
    if (!existing) throw new NotFoundException('Support request not found');

    const trimmedReply = params.reply ? params.reply.trim() : '';
    const updated = await this.prisma.supportRequest.update({
      where: { id: params.id },
      data: {
        status: params.status,
        ...(params.assignedAgentId ? { assignedAgentId: params.assignedAgentId } : {}),
      },
    });

    if (trimmedReply) {
      await this.prisma.supportMessage.create({
        data: {
          supportRequestId: updated.id,
          senderId: params.actorUserId,
          senderRole: params.actorRole,
          body: trimmedReply,
        },
      });
    }

    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'UPDATE_SUPPORT_STATUS',
      entityType: 'SupportRequest',
      entityId: updated.id,
      diff: { from: existing.status, to: updated.status, replySaved: Boolean(trimmedReply) },
    });

    return {
      ...updated,
      ...(trimmedReply ? { lastAdminResponse: trimmedReply } : {}),
    };
  }

  async listProductRequestsDemand() {
    const requests = await this.prisma.supportRequest.findMany({
      where: { requestType: 'product_request' },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      rawRequests: requests,
      demandGroups: groupProductRequestsByDemand(requests),
    };
  }

  async listNotificationCampaigns() {
    return this.prisma.notificationCampaign.findMany({
      include: { _count: { select: { events: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async createNotificationCampaign(params: {
    actorUserId: string;
    actorRole: string;
    channelType: 'transactional' | 'promotional';
    category: string;
    title: string;
    bodyTemplate: string;
  }) {
    const check = canDispatchNotification({
      channelType: params.channelType,
      promotionalOptIn: true,
      dedupeKey: 'template-validation',
      alreadySentDedupeKeys: new Set(),
      body: params.bodyTemplate,
    });
    if (check.status === 'blocked_sensitive') {
      throw new BadRequestException(check.reason);
    }
    const created = await this.prisma.notificationCampaign.create({
      data: {
        channelType: params.channelType,
        category: params.category,
        title: params.title,
        bodyTemplate: params.bodyTemplate,
        status: 'active',
      },
    });
    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'CREATE_NOTIFICATION_CAMPAIGN',
      entityType: 'NotificationCampaign',
      entityId: created.id,
      diff: { channelType: created.channelType, category: created.category },
    });
    return created;
  }

  async listSettings() {
    return this.prisma.businessSetting.findMany({ orderBy: { key: 'asc' } });
  }

  async upsertSetting(params: {
    key: string;
    valueJson: Record<string, unknown>;
    actorUserId: string;
    actorRole: string;
  }) {
    const updated = await this.prisma.businessSetting.upsert({
      where: { key: params.key },
      create: {
        key: params.key,
        valueJson: params.valueJson as any,
        updatedById: params.actorUserId,
      },
      update: {
        valueJson: params.valueJson as any,
        updatedById: params.actorUserId,
      },
    });
    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'UPSERT_BUSINESS_SETTING',
      entityType: 'BusinessSetting',
      entityId: params.key,
      diff: { valueJson: params.valueJson },
    });
    return updated;
  }

  async listMonitoringEvents(severity?: SystemEventSeverity) {
    return {
      severities: SYSTEM_EVENT_SEVERITIES,
      uptimeClaimed: null,
      honestMonitoringNotice:
        'Reports recorded backend operational events by severity without synthetic 99.9% SLA telemetry claims.',
      events: await this.prisma.systemEvent.findMany({
        where: severity ? { severity } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    };
  }

  async getBackupPolicyAndRecords() {
    return {
      policy: BACKUP_POLICY_SPEC,
      records: await this.prisma.backupRecord.findMany({ orderBy: { startedAt: 'desc' }, take: 50 }),
    };
  }
}
