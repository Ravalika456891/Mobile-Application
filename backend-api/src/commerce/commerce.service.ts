import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AuthoritativeBillOutput,
  computeAuthoritativeBill,
  toPaise,
} from '../common/money.util';
import { containsSensitivePaymentSecret, sanitizeText } from '../common/security.util';
import { evaluateCodEligibility } from '../payments/payments.service';
import { CheckoutPreviewDto, CreateOrderDto } from './dto/commerce.dto';

const CANCELLABLE_STATUSES = new Set(['Pending', 'Confirmed', 'Preparing']);

@Injectable()
export class CommerceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly notifications?: NotificationsService
  ) {}

  async validateCouponForSubtotal(code: string, subtotalPaise: number) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) {
      return { valid: false, discountPaise: 0, reason: 'Coupon code is required.' };
    }

    const coupon = await this.prisma.coupon.findUnique({ where: { code: normalized } });
    if (!coupon) {
      return { valid: false, discountPaise: 0, reason: `Coupon ${normalized} not found.` };
    }
    if (!coupon.isActive) {
      return { valid: false, discountPaise: 0, reason: `Coupon ${normalized} is inactive.` };
    }
    if (coupon.expiresAt < new Date()) {
      return { valid: false, discountPaise: 0, reason: `Coupon ${normalized} has expired.` };
    }
    if (coupon.usedCount >= coupon.usageLimit) {
      return { valid: false, discountPaise: 0, reason: `Coupon ${normalized} usage limit reached.` };
    }
    if (subtotalPaise < coupon.minOrderPaise) {
      return {
        valid: false,
        discountPaise: 0,
        reason: `Minimum order value of ₹${Math.round(coupon.minOrderPaise / 100)} not met.`,
      };
    }

    let discountPaise =
      coupon.discountType === 'percentage'
        ? Math.round((subtotalPaise * coupon.discountValue) / 100)
        : toPaise(coupon.discountValue);

    if (coupon.maxDiscPaise > 0) {
      discountPaise = Math.min(discountPaise, coupon.maxDiscPaise);
    }
    discountPaise = Math.min(discountPaise, subtotalPaise);

    return {
      valid: true,
      discountPaise,
      couponCode: normalized,
      usageLimit: coupon.usageLimit,
    };
  }

  private async evaluatePreview(userId: string, dto: CheckoutPreviewDto): Promise<{
    warehouseId: string;
    postalCode: string;
    containsRxItems: boolean;
    bill: AuthoritativeBillOutput;
    resolvedItems: {
      variantId: string;
      productId: string;
      productName: string;
      quantity: number;
      unitPricePaise: number;
      mrpPaise: number;
    }[];
    couponCodeUsed?: string;
    couponUsageLimit?: number;
    rewardPointsRedeemed: number;
  }> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Cart cannot be empty at checkout.');
    }

    if (dto.isGift) {
      if (!dto.giftRecipientName || dto.giftRecipientName.trim().length < 2) {
        throw new BadRequestException('Recipient name is required for gift orders.');
      }
      if (dto.giftMessage && containsSensitivePaymentSecret(dto.giftMessage)) {
        throw new BadRequestException('Sensitive card/OTP numbers are prohibited in gift messages.');
      }
    }

    const address = await this.prisma.address.findUnique({ where: { id: dto.addressId } });
    if (!address || address.userId !== userId) {
      throw new ForbiddenException('Invalid delivery address.');
    }

    const warehouses = await this.prisma.warehouse.findMany({ where: { isActive: true } });
    const warehouse = warehouses.find((w) => w.serviceablePincodes.includes(address.postalCode));
    if (!warehouse) {
      throw new BadRequestException(`PIN code ${address.postalCode} is not currently serviceable.`);
    }

    const requestedKeys = Array.from(
      new Set(dto.items.map((i) => String(i.variantId || '').trim()).filter(Boolean))
    );
    const variants = await this.prisma.productVariant.findMany({
      where: {
        isActive: true,
        OR: [
          { id: { in: requestedKeys } },
          { sku: { in: requestedKeys } },
          { productId: { in: requestedKeys } },
        ],
      },
      include: { product: true },
    });
    const varMap = new Map<string, (typeof variants)[number]>();
    for (const v of variants) {
      varMap.set(v.id, v);
      if (v.sku && !varMap.has(v.sku)) varMap.set(v.sku, v);
      if (!varMap.has(v.productId)) varMap.set(v.productId, v);
    }

    let subtotalPaise = 0;
    let containsRxItems = false;
    const resolvedItems: {
      variantId: string;
      productId: string;
      productName: string;
      quantity: number;
      unitPricePaise: number;
      mrpPaise: number;
    }[] = [];

    for (const line of dto.items) {
      const v = varMap.get(line.variantId);
      if (!v || !v.product.isActive) {
        throw new NotFoundException(`Variant ${line.variantId} is unavailable.`);
      }
      if (v.product.requiresPrescription) {
        containsRxItems = true;
      }
      subtotalPaise += v.pricePaise * line.quantity;
      resolvedItems.push({
        variantId: v.id,
        productId: v.productId,
        productName: `${v.product.name} (${v.weightLabel})`,
        quantity: line.quantity,
        unitPricePaise: v.pricePaise,
        mrpPaise: v.mrpPaise,
      });
    }

    let couponDiscountPaise = 0;
    let couponCodeUsed: string | undefined;
    let couponUsageLimit: number | undefined;
    if (dto.couponCode) {
      const check = await this.validateCouponForSubtotal(dto.couponCode, subtotalPaise);
      if (!check.valid) throw new BadRequestException(check.reason);
      couponDiscountPaise = check.discountPaise;
      couponCodeUsed = check.couponCode;
      couponUsageLimit = check.usageLimit;
    }

    let rewardPointsRedeemed = 0;
    let rewardDiscountPaise = 0;
    if (dto.redeemPoints && dto.redeemPoints > 0 && !couponCodeUsed) {
      if (dto.redeemPoints < 100) {
        throw new BadRequestException('Minimum 100 reward points required to redeem.');
      }
      const ledger = await this.prisma.rewardTransaction.findMany({
        where: { userId, status: 'completed' },
      });
      const availablePoints = ledger.reduce((acc, tx) => {
        if (tx.txType === 'earn' || tx.txType === 'bonus') return acc + tx.points;
        return acc - Math.abs(tx.points);
      }, 0);
      if (dto.redeemPoints > availablePoints) {
        throw new BadRequestException('Insufficient completed reward points balance.');
      }
      const maxBySubtotalPaise = Math.round(subtotalPaise * 0.2);
      rewardDiscountPaise = Math.min(dto.redeemPoints * 25, maxBySubtotalPaise);
      rewardPointsRedeemed = Math.floor(rewardDiscountPaise / 25);
    }

    const bill = computeAuthoritativeBill({
      subtotalPaise,
      warehouseDeliveryFeePaise: warehouse.deliveryFeePaise,
      warehouseFreeThresholdPaise: warehouse.freeThresholdPaise,
      deliveryType: dto.deliveryType,
      containsRxItems,
      couponDiscountPaise,
      rewardDiscountPaise,
      isGift: dto.isGift,
      giftWrapEnabled: dto.giftWrapEnabled,
    });

    return {
      warehouseId: warehouse.id,
      postalCode: address.postalCode,
      containsRxItems,
      bill,
      resolvedItems,
      couponCodeUsed,
      couponUsageLimit,
      rewardPointsRedeemed,
    };
  }

  async previewCheckout(userId: string, dto: CheckoutPreviewDto) {
    return this.evaluatePreview(userId, dto);
  }

  async createOrder(userId: string, dto: CreateOrderDto, idempotencyKey: string) {
    if (!idempotencyKey || idempotencyKey.trim().length < 8) {
      throw new BadRequestException('Idempotency-Key header (min 8 chars) is required.');
    }

    const existing = await this.prisma.order.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey: idempotencyKey.trim() } },
      include: { items: true, delivery: true, payments: true, refunds: true },
    });
    if (existing) {
      return { deduplicated: true, order: existing };
    }

    const evalRes = await this.evaluatePreview(userId, dto);
    if (dto.paymentMethod === 'COD') {
      if (evalRes.containsRxItems) {
        throw new BadRequestException('Prescription items require prepaid online payment.');
      }
      const codCheck = evaluateCodEligibility({
        orderTotalPaise: evalRes.bill.totalPaise,
        postalCode: evalRes.postalCode,
        isServiceable: true,
      });
      if (!codCheck.eligible) {
        throw new BadRequestException(codCheck.reason || 'Order is not eligible for Cash on Delivery.');
      }
    }
    const orderNumber = `QM-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      // Atomic warehouse inventory reservation/deduction per item
      for (const item of evalRes.resolvedItems) {
        const inv = await tx.inventory.findUnique({
          where: {
            warehouseId_variantId: {
              warehouseId: evalRes.warehouseId,
              variantId: item.variantId,
            },
          },
        });
        const available = inv ? inv.stockAvailable - inv.stockReserved : 0;
        if (!inv || available < item.quantity) {
          throw new ConflictException(
            `Insufficient stock at warehouse for ${item.productName} (Available: ${available}).`
          );
        }

        const updated = await tx.inventory.updateMany({
          where: {
            id: inv.id,
            stockAvailable: { gte: item.quantity },
          },
          data: {
            stockAvailable: { decrement: item.quantity },
          },
        });
        if (updated.count === 0) {
          throw new ConflictException(`Concurrent stock depletion for ${item.productName}.`);
        }
      }

      if (evalRes.couponCodeUsed) {
        const cUpdated = await tx.coupon.updateMany({
          where: {
            code: evalRes.couponCodeUsed,
            isActive: true,
            ...(evalRes.couponUsageLimit !== undefined
              ? { usedCount: { lt: evalRes.couponUsageLimit } }
              : {}),
          },
          data: { usedCount: { increment: 1 } },
        });
        if (cUpdated.count === 0) {
          throw new ConflictException('Coupon usage limit reached or unavailable during checkout.');
        }
      }

      const order = await tx.order.create({
        data: {
          orderNumber,
          userId,
          warehouseId: evalRes.warehouseId,
          addressId: dto.addressId,
          couponCode: evalRes.couponCodeUsed || null,
          idempotencyKey: idempotencyKey.trim(),
          deliveryType: evalRes.bill.effectiveDeliveryType,
          packagingPref: dto.packagingPref || 'standard',
          status: dto.paymentMethod === 'COD' ? 'Confirmed' : 'Pending',
          paymentMethod: dto.paymentMethod,
          paymentStatus: 'Pending',
          subtotalPaise: evalRes.bill.subtotalPaise,
          discountPaise: evalRes.bill.couponDiscountPaise,
          rewardDiscPaise: evalRes.bill.rewardDiscountPaise,
          deliveryFeePaise: evalRes.bill.deliveryFeePaise,
          handlingFeePaise: evalRes.bill.handlingFeePaise,
          giftFeePaise: evalRes.bill.giftFeePaise,
          taxPaise: evalRes.bill.taxPaise,
          totalPaise: evalRes.bill.totalPaise,
          giftMetadata: dto.isGift
            ? {
                recipientName: sanitizeText(dto.giftRecipientName || '', 80),
                message: sanitizeText(dto.giftMessage || '', 200),
                giftWrap: Boolean(dto.giftWrapEnabled),
              }
            : undefined,
          items: {
            create: evalRes.resolvedItems.map((i) => ({
              variantId: i.variantId,
              productIdSnapshot: i.productId,
              productNameSnapshot: i.productName,
              quantity: i.quantity,
              unitPricePaise: i.unitPricePaise,
              mrpPaise: i.mrpPaise,
            })),
          },
          delivery: {
            create: {
              deliverySlot: dto.deliverySlot || null,
              status: 'PendingAssignment',
            },
          },
        },
        include: { items: true, delivery: true },
      });

      if (evalRes.rewardPointsRedeemed > 0) {
        await tx.rewardTransaction.create({
          data: {
            userId,
            orderId: order.id,
            txType: 'redeem',
            status: 'completed',
            points: evalRes.rewardPointsRedeemed,
            idempotencyKey: `redeem_${order.id}`,
            description: `Redeemed on Order #${order.orderNumber}`,
          },
        });
      }

      // Clear personal cart immediately ONLY for Cash on Delivery.
      // For online Razorpay orders, cart is cleared strictly after verified payment capture.
      if (dto.paymentMethod === 'COD') {
        const cart = await tx.cart.findUnique({
          where: { userId_cartType: { userId, cartType: 'personal' } },
        });
        if (cart) {
          await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        }
      }

      return order;
    });

    await this.auditService.log({
      actorUserId: userId,
      actorRole: 'customer',
      action: 'ORDER_CREATED',
      entityType: 'Order',
      entityId: createdOrder.id,
      diff: { totalPaise: createdOrder.totalPaise, paymentMethod: dto.paymentMethod },
    });

    this.notifications
      ?.dispatchEventNotification({
        userId,
        channelType: 'transactional',
        category: 'order',
        eventType: 'order_confirmation',
        title: `Order #${createdOrder.orderNumber} Placed`,
        body: `Your ${dto.paymentMethod} order for ₹${(createdOrder.totalPaise / 100).toFixed(2)} has been received.`,
        dedupeKey: `order_created_${createdOrder.id}`,
        emailTemplate: 'order_confirmation',
        templateData: {
          orderNumber: createdOrder.orderNumber,
          totalPaise: createdOrder.totalPaise,
          paymentMethod: dto.paymentMethod,
        },
        orderId: createdOrder.id,
        targetScreen: 'order',
      })
      .catch(() => {});

    return { deduplicated: false, order: createdOrder };
  }

  async listOrders(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { items: true, delivery: true, payments: true, refunds: true },
    });
  }

  async getOrder(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, delivery: true, payments: true, refunds: true },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');
    return order;
  }

  async cancelOrder(userId: string, orderId: string, reason = 'Customer requested cancellation') {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');
    if (!CANCELLABLE_STATUSES.has(order.status)) {
      throw new BadRequestException(`Order in status "${order.status}" can no longer be cancelled.`);
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      for (const item of order.items) {
        await tx.inventory.updateMany({
          where: { warehouseId: order.warehouseId, variantId: item.variantId },
          data: { stockAvailable: { increment: item.quantity } },
        });
      }
      return tx.order.update({
        where: { id: order.id },
        data: { status: 'Cancelled' },
      });
    });

    await this.auditService.log({
      actorUserId: userId,
      actorRole: 'customer',
      action: 'ORDER_CANCELLED',
      entityType: 'Order',
      entityId: order.id,
      diff: { reason: sanitizeText(reason, 200) },
    });

    this.notifications
      ?.dispatchEventNotification({
        userId,
        channelType: 'transactional',
        category: 'order',
        eventType: 'order_cancelled',
        title: `Order #${order.orderNumber} Cancelled`,
        body: `Your order #${order.orderNumber} has been cancelled.`,
        dedupeKey: `order_cancelled_${order.id}`,
        emailTemplate: 'order_cancelled',
        templateData: {
          orderNumber: order.orderNumber,
          reason: sanitizeText(reason, 200),
        },
        orderId: order.id,
        targetScreen: 'order',
      })
      .catch(() => {});

    return cancelled;
  }
}
