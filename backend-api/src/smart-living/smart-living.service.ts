import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { containsSensitivePaymentSecret, sanitizeText } from '../common/security.util';
import {
  AddFamilyMemberDto,
  CreateAlertDto,
  CreateFamilyDto,
  CreateFeedbackDto,
  CreateSubscriptionDto,
  CreateSupportRequestDto,
  UpsertKitchenItemDto,
  UpsertMealPlanDto,
  UpsertShoppingListDto,
} from './dto/smart-living.dto';

@Injectable()
export class SmartLivingService {
  constructor(private readonly prisma: PrismaService) {}

  // --- Module 6: My Kitchen ---
  listKitchen(userId: string) {
    return this.prisma.householdInventory.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  addKitchenItem(userId: string, dto: UpsertKitchenItemDto) {
    return this.prisma.householdInventory.create({
      data: {
        userId,
        productId: dto.productId || null,
        productName: sanitizeText(dto.productName, 120),
        category: dto.category || 'pantry',
        availableQuantity: dto.availableQuantity,
        unit: dto.unit || 'pack',
        lowStockThreshold: dto.lowStockThreshold ?? 1,
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
        expirySource: dto.expirySource || null,
      },
    });
  }

  // --- Module 2: Smart Shopping Lists ---
  listShoppingLists(userId: string) {
    return this.prisma.shoppingList.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async createShoppingList(userId: string, dto: UpsertShoppingListDto) {
    if (dto.familyId) {
      const family = await this.prisma.family.findUnique({
        where: { id: dto.familyId },
        include: { members: { where: { userId }, select: { id: true } } },
      });
      if (!family) {
        throw new NotFoundException('Family group not found.');
      }
      if (family.ownerId !== userId && family.members.length === 0) {
        throw new ForbiddenException('You do not belong to this family group.');
      }
    }

    return this.prisma.shoppingList.create({
      data: {
        userId,
        familyId: dto.familyId || null,
        title: sanitizeText(dto.title, 100),
        itemsJson: dto.itemsJson || [],
      },
    });
  }

  // --- Module 4: Recipes & Weekly Meal Plans ---
  listMealPlans(userId: string) {
    return this.prisma.mealPlan.findMany({ where: { userId } });
  }

  upsertMealPlan(userId: string, dto: UpsertMealPlanDto) {
    return this.prisma.mealPlan.upsert({
      where: {
        userId_dayOfWeek_mealSlot: {
          userId,
          dayOfWeek: dto.dayOfWeek,
          mealSlot: dto.mealSlot,
        },
      },
      update: { recipeId: dto.recipeId, servings: dto.servings },
      create: {
        userId,
        dayOfWeek: dto.dayOfWeek,
        mealSlot: dto.mealSlot,
        recipeId: dto.recipeId,
        servings: dto.servings,
      },
    });
  }

  // --- Module 8: My Alerts ---
  listAlerts(userId: string) {
    return this.prisma.productAlert.findMany({
      where: { userId },
      include: { variant: { include: { product: true } } },
    });
  }

  upsertAlert(userId: string, dto: CreateAlertDto) {
    return this.prisma.productAlert.upsert({
      where: {
        userId_variantId_alertType: {
          userId,
          variantId: dto.variantId,
          alertType: dto.alertType,
        },
      },
      update: {
        baselinePricePaise: dto.baselinePricePaise ?? null,
        targetPricePaise: dto.targetPricePaise ?? null,
        isPaused: false,
      },
      create: {
        userId,
        variantId: dto.variantId,
        alertType: dto.alertType,
        baselinePricePaise: dto.baselinePricePaise ?? null,
        targetPricePaise: dto.targetPricePaise ?? null,
      },
    });
  }

  // --- Module 10 & Module 5: Rewards & Spending Summary ---
  async getRewardsSummary(userId: string) {
    const ledger = await this.prisma.rewardTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    let availablePoints = 0;
    let pendingPoints = 0;
    for (const tx of ledger) {
      if (tx.status === 'pending') {
        pendingPoints += Math.max(0, tx.points);
        continue;
      }
      if (tx.status !== 'completed') continue;
      if (tx.txType === 'earn' || tx.txType === 'bonus') availablePoints += tx.points;
      if (tx.txType === 'redeem' || tx.txType === 'reverse') availablePoints -= Math.abs(tx.points);
    }

    return {
      availablePoints: Math.max(0, availablePoints),
      pendingPoints,
      ledger,
    };
  }

  async getSpendingAndSavingsSummary(
    userId: string,
    timeframe: 'daily' | 'weekly' | 'monthly' = 'monthly'
  ) {
    const now = new Date();
    const start =
      timeframe === 'daily'
        ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
        : timeframe === 'weekly'
          ? new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
          : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    const orders = await this.prisma.order.findMany({
      where: {
        userId,
        createdAt: { gte: start },
        status: { notIn: ['Cancelled', 'Refunded'] },
      },
      include: { items: true },
    });

    const completedRedemptions = await this.prisma.rewardTransaction.findMany({
      where: { userId, txType: 'redeem', status: 'completed', createdAt: { gte: start } },
    });

    let grossSpentPaise = 0;
    let mrpSavingsPaise = 0;
    let couponSavingsPaise = 0;
    for (const ord of orders) {
      grossSpentPaise += ord.totalPaise;
      couponSavingsPaise += ord.discountPaise;
      for (const item of ord.items) {
        if (item.mrpPaise > item.unitPricePaise) {
          mrpSavingsPaise += (item.mrpPaise - item.unitPricePaise) * item.quantity;
        }
      }
    }
    const rewardSavingsPaise = completedRedemptions.reduce((s, r) => s + r.points * 25, 0);

    return {
      timeframe,
      validOrderCount: orders.length,
      grossSpentPaise,
      mrpSavingsPaise,
      couponSavingsPaise,
      rewardSavingsPaise,
      totalCombinedSavingsPaise: mrpSavingsPaise + couponSavingsPaise + rewardSavingsPaise,
    };
  }

  // --- Module 9: Family Shopping & Subscriptions ---
  listFamilies(userId: string) {
    return this.prisma.family.findMany({
      where: {
        OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      },
      include: { members: true, lists: true },
    });
  }

  createFamily(userId: string, dto: CreateFamilyDto) {
    return this.prisma.family.create({
      data: {
        name: sanitizeText(dto.name, 80),
        ownerId: userId,
        members: { create: [{ userId, name: 'Family Owner', role: 'owner', canEdit: true }] },
      },
      include: { members: true },
    });
  }

  async addFamilyMember(userId: string, familyId: string, dto: AddFamilyMemberDto) {
    const family = await this.prisma.family.findUnique({ where: { id: familyId } });
    if (!family) throw new NotFoundException('Family profile not found.');
    if (family.ownerId !== userId) {
      throw new ForbiddenException('Only the Family Owner may manage household members.');
    }
    return this.prisma.familyMember.create({
      data: {
        familyId,
        name: sanitizeText(dto.name, 80),
        role: dto.role,
        canEdit: dto.canEdit ?? true,
      },
    });
  }

  listSubscriptions(userId: string) {
    return this.prisma.grocerySubscription.findMany({ where: { userId } });
  }

  createSubscription(userId: string, dto: CreateSubscriptionDto) {
    return this.prisma.grocerySubscription.create({
      data: {
        userId,
        variantId: dto.variantId,
        productName: sanitizeText(dto.productName, 120),
        quantity: dto.quantity,
        frequency: dto.frequency,
        nextRunDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
  }

  // --- Module 12: Support & Order-Verified Feedback ---
  async submitFeedback(userId: string, dto: CreateFeedbackDto) {
    if (containsSensitivePaymentSecret(dto.comment)) {
      throw new BadRequestException('Sensitive card/OTP/CVV details are not permitted in feedback.');
    }
    if (dto.orderId) {
      const order = await this.prisma.order.findUnique({ where: { id: dto.orderId } });
      if (!order || order.userId !== userId) {
        throw new ForbiddenException('You can only submit feedback for your own orders.');
      }
    }
    return this.prisma.customerFeedback.create({
      data: {
        userId,
        orderId: dto.orderId || null,
        category: sanitizeText(dto.category, 50),
        rating: dto.rating,
        comment: sanitizeText(dto.comment, 500),
      },
    });
  }

  async createSupportRequest(userId: string, dto: CreateSupportRequestDto) {
    if (containsSensitivePaymentSecret(dto.summary)) {
      throw new BadRequestException('Please remove card numbers, CVV, PIN, or OTP from support messages.');
    }
    if (dto.orderId) {
      const order = await this.prisma.order.findUnique({ where: { id: dto.orderId } });
      if (!order || order.userId !== userId) {
        throw new ForbiddenException('Support request order reference does not belong to your account.');
      }
    }
    return this.prisma.supportRequest.create({
      data: {
        userId,
        orderId: dto.orderId || null,
        requestType: dto.requestType,
        summary: sanitizeText(dto.summary, 500),
      },
    });
  }

  listSupportRequests(userId: string) {
    return this.prisma.supportRequest.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
