import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { resolveAppEnv } from '../common/env-safety.util';
import { isValidIndianPincode } from '../common/security.util';
import { CreateRefundDto, VerifyPaymentDto } from './dto/payment.dto';

export function resolveRazorpayMode(env: NodeJS.ProcessEnv = process.env): 'test' | 'live' {
  const raw = String(env.RAZORPAY_MODE || 'test').trim().toLowerCase();
  return raw === 'live' ? 'live' : 'test';
}

export function isPlaceholderRazorpayValue(raw?: string): boolean {
  const v = String(raw || '').trim();
  if (!v || v.length < 12) return true;
  return /placeholder|replace_with|local_only|change_me|your_/i.test(v);
}

export function assertTestModeKeyOnly(keyId: string): { valid: boolean; reason?: string } {
  const k = String(keyId || '').trim();
  const mode = resolveRazorpayMode();
  const allowLive = process.env.ALLOW_LIVE_RAZORPAY === 'true' && mode === 'live';
  if (k.startsWith('rzp_live_') && !allowLive) {
    return {
      valid: false,
      reason: 'Live Razorpay keys are blocked until explicit business and gateway approval (RAZORPAY_MODE=live and ALLOW_LIVE_RAZORPAY=true).',
    };
  }
  if (mode === 'live' && k.startsWith('rzp_test_')) {
    return {
      valid: false,
      reason: 'RAZORPAY_MODE=live conflicts with a rzp_test_* RAZORPAY_KEY_ID.',
    };
  }
  return { valid: true };
}

export function evaluateCodEligibility(params: {
  orderTotalPaise: number;
  postalCode: string;
  isServiceable: boolean;
  maxCodPaise?: number;
}): { eligible: boolean; reason?: string } {
  const cap = params.maxCodPaise ?? 500000; // ₹5,000 COD safety ceiling
  if (!params.isServiceable || !isValidIndianPincode(params.postalCode)) {
    return { eligible: false, reason: 'Location is not serviceable for Cash on Delivery.' };
  }
  if (params.orderTotalPaise <= 0 || params.orderTotalPaise > cap) {
    return { eligible: false, reason: `COD is eligible up to ₹${Math.round(cap / 100)} only.` };
  }
  return { eligible: true };
}

export function isTerminalOrCapturedPaymentStatus(status: string): boolean {
  return ['Captured', 'Paid', 'Partially Refunded', 'Refunded'].includes(String(status || ''));
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) {}

  private hasConfiguredRemoteRazorpayCreds(): boolean {
    const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
    const secret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
    const validKeyPrefix = keyId.startsWith('rzp_test_') || keyId.startsWith('rzp_live_');
    return (
      validKeyPrefix &&
      !isPlaceholderRazorpayValue(keyId) &&
      !isPlaceholderRazorpayValue(secret) &&
      process.env.RAZORPAY_USE_REMOTE_API !== 'false'
    );
  }

  private isLocalSimulationAllowed(): boolean {
    return (
      resolveAppEnv(process.env) === 'development' &&
      process.env.RAZORPAY_ALLOW_LOCAL_SIMULATION === 'true'
    );
  }

  verifyRazorpayHmacSignature(
    razorpayOrderId: string,
    razorpayPaymentId: string,
    signatureHex: string,
    secret = process.env.RAZORPAY_KEY_SECRET || ''
  ): boolean {
    if (!secret || !razorpayOrderId || !razorpayPaymentId || !signatureHex) {
      return false;
    }
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest('hex');

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHex.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
    if (!secret || !rawBody || !signatureHeader) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async createGatewayOrder(userId: string, orderId: string) {
    const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
    if (!this.hasConfiguredRemoteRazorpayCreds() && !this.isLocalSimulationAllowed()) {
      throw new ServiceUnavailableException({
        code: 'RAZORPAY_NOT_CONFIGURED',
        message:
          'Razorpay Test Mode API keys are not configured on the backend yet. Add valid RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET in backend-api/.env to enable online payments.',
      });
    }
    const effectiveKeyId = keyId || 'rzp_test_placeholder';
    const keyCheck = assertTestModeKeyOnly(effectiveKeyId);
    if (!keyCheck.valid) {
      throw new ForbiddenException(keyCheck.reason);
    }

    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');
    if (order.status === 'Cancelled') {
      throw new BadRequestException('Cancelled orders cannot initiate payment.');
    }
    if (String(order.paymentMethod || '').toUpperCase() === 'COD') {
      throw new BadRequestException('Cash on Delivery orders do not use Razorpay checkout.');
    }
    if (isTerminalOrCapturedPaymentStatus(order.paymentStatus)) {
      throw new BadRequestException('Order is already paid.');
    }

    // Deduplicate: reuse open Initiated/Pending payment intent for identical amount/currency
    const existingOpenPayment = await this.prisma.payment.findFirst({
      where: {
        orderId: order.id,
        status: { in: ['Initiated', 'Pending'] },
        amountPaise: order.totalPaise,
        currency: 'INR',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existingOpenPayment) {
      return {
        gatewayOrderId: existingOpenPayment.gatewayOrderId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amountPaise: existingOpenPayment.amountPaise,
        currency: existingOpenPayment.currency,
        keyId: effectiveKeyId,
        isTestMode: !effectiveKeyId.startsWith('rzp_live_'),
        deduplicated: true,
      };
    }

    let gatewayOrderId = `order_qm_${order.id.slice(0, 8)}_${Date.now()}`;
    if (this.hasConfiguredRemoteRazorpayCreds()) {
      const secret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
      const auth = Buffer.from(`${keyId}:${secret}`).toString('base64');
      const res = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: order.totalPaise,
          currency: 'INR',
          receipt: order.orderNumber,
          notes: { orderId: order.id, userId },
        }),
      });
      if (!res.ok) {
        throw new BadRequestException(`Razorpay order creation failed with HTTP ${res.status}.`);
      }
      const gwData = (await res.json()) as { id?: string };
      if (!gwData?.id) {
        throw new BadRequestException('Razorpay did not return a valid order id.');
      }
      gatewayOrderId = gwData.id;
    }

    const payment = await this.prisma.payment.create({
      data: {
        orderId: order.id,
        gateway: 'razorpay',
        gatewayOrderId,
        amountPaise: order.totalPaise,
        currency: 'INR',
        status: 'Initiated',
      },
    });

    if (this.prisma.paymentEvent) {
      await this.prisma.paymentEvent.create({
        data: {
          paymentId: payment.id,
          eventType: 'gateway_order_created',
          payload: { gatewayOrderId, amountPaise: order.totalPaise, currency: 'INR' },
        },
      });
    }

    return {
      gatewayOrderId: payment.gatewayOrderId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      amountPaise: order.totalPaise,
      currency: 'INR',
      keyId: effectiveKeyId,
      isTestMode: !effectiveKeyId.startsWith('rzp_live_'),
      deduplicated: false,
    };
  }

  async verifyPayment(userId: string, dto: VerifyPaymentDto) {
    const order = await this.prisma.order.findUnique({ where: { id: dto.orderId } });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');
    if (order.status === 'Cancelled') {
      throw new BadRequestException('Cannot verify payment for a cancelled order.');
    }

    const payment = await this.prisma.payment.findUnique({
      where: { gatewayOrderId: dto.razorpayOrderId },
    });
    if (!payment || payment.orderId !== order.id) {
      throw new NotFoundException('Matching payment intent not found.');
    }

    if (
      payment.status === 'Captured' &&
      payment.gatewayPaymentId === dto.razorpayPaymentId &&
      payment.signatureVerified
    ) {
      return {
        verified: true,
        deduplicated: true,
        authorizedOnly: false,
        payment,
        orderStatus: order.status,
      };
    }

    if (payment.currency !== 'INR' || payment.amountPaise !== order.totalPaise) {
      throw new BadRequestException('Order amount or currency does not match payment intent.');
    }
    if (dto.expectedAmountPaise !== undefined && dto.expectedAmountPaise !== order.totalPaise) {
      throw new BadRequestException('Payment amount mismatch detected.');
    }

    if (!this.verifyRazorpayHmacSignature(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature)) {
      const attemptCount = this.prisma.paymentAttempt?.count
        ? await this.prisma.paymentAttempt.count({ where: { paymentId: payment.id } })
        : 0;
      await this.prisma.paymentAttempt.create({
        data: {
          paymentId: payment.id,
          attemptNo: attemptCount + 1,
          method: dto.paymentMethod || order.paymentMethod,
          status: 'Failed',
        },
      });
      if (!isTerminalOrCapturedPaymentStatus(payment.status)) {
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'Failed' },
        });
      }
      throw new UnauthorizedException('Payment signature verification failed.');
    }

    let isAuthorizedOnly = false;
    const isSyntheticOrder = dto.razorpayOrderId.startsWith('order_qm_');
    if (isSyntheticOrder && !this.isLocalSimulationAllowed()) {
      throw new ServiceUnavailableException({
        code: 'RAZORPAY_NOT_CONFIGURED',
        message:
          'Synthetic local payment orders cannot be verified when RAZORPAY_ALLOW_LOCAL_SIMULATION is disabled. Configure valid Razorpay Test Mode API keys.',
      });
    }
    if (this.hasConfiguredRemoteRazorpayCreds() && !isSyntheticOrder) {
      const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
      const secret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
      const auth = Buffer.from(`${keyId}:${secret}`).toString('base64');
      const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(dto.razorpayPaymentId)}`, {
        headers: { Authorization: `Basic ${auth}` },
      });
      if (!res.ok) {
        throw new BadRequestException(`Unable to confirm payment status with Razorpay (HTTP ${res.status}).`);
      }
      const gwPayment = (await res.json()) as {
        amount?: number;
        currency?: string;
        order_id?: string;
        status?: string;
      };
      if (gwPayment.amount !== order.totalPaise || gwPayment.currency !== 'INR') {
        throw new BadRequestException('Gateway payment amount/currency mismatch.');
      }
      if (gwPayment.order_id && gwPayment.order_id !== dto.razorpayOrderId) {
        throw new BadRequestException('Gateway payment order mismatch.');
      }
      if (gwPayment.status === 'authorized') {
        isAuthorizedOnly = true;
      } else if (gwPayment.status !== 'captured') {
        throw new BadRequestException(`Gateway payment is in status "${gwPayment.status}" and cannot be confirmed.`);
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const targetPaymentStatus = isAuthorizedOnly ? 'Authorized' : 'Captured';
      const paid = await tx.payment.update({
        where: { id: payment.id },
        data: {
          gatewayPaymentId: dto.razorpayPaymentId,
          status: targetPaymentStatus,
          signatureVerified: true,
          verifiedAt: new Date(),
        },
      });
      await tx.paymentEvent.create({
        data: {
          paymentId: paid.id,
          eventType: isAuthorizedOnly ? 'signature_verified_authorized' : 'signature_verified_captured',
          payload: {
            gatewayPaymentId: dto.razorpayPaymentId,
            amountPaise: paid.amountPaise,
            method: dto.paymentMethod || order.paymentMethod,
          },
        },
      });
      const shouldPromoteToConfirmed =
        order.status === 'Pending' || order.status === 'Awaiting Payment';
      await tx.order.update({
        where: { id: order.id },
        data: isAuthorizedOnly
          ? { paymentStatus: 'Authorized' }
          : {
              paymentStatus: 'Captured',
              status: shouldPromoteToConfirmed ? 'Confirmed' : order.status,
            },
      });
      if (!isAuthorizedOnly && typeof tx.cart?.findUnique === 'function') {
        const cart = await tx.cart.findUnique({
          where: { userId_cartType: { userId: order.userId, cartType: 'personal' } },
        });
        if (cart) {
          await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        }
      }
      return paid;
    });

    await this.auditService.log({
      actorUserId: userId,
      actorRole: 'customer',
      action: isAuthorizedOnly ? 'PAYMENT_AUTHORIZED' : 'PAYMENT_VERIFIED',
      entityType: 'Payment',
      entityId: updated.id,
      diff: { orderId: order.id, amountPaise: updated.amountPaise, status: updated.status },
    });

    const nextOrderStatus = isAuthorizedOnly
      ? order.status
      : order.status === 'Pending' || order.status === 'Awaiting Payment'
        ? 'Confirmed'
        : order.status;

    return {
      verified: true,
      deduplicated: false,
      authorizedOnly: isAuthorizedOnly,
      payment: updated,
      orderStatus: nextOrderStatus,
    };
  }

  async getOrderPaymentStatus(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        payments: { orderBy: { createdAt: 'desc' } },
        refunds: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');

    const latestPayment = order.payments[0] || null;
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      refundStatus: order.refundStatus,
      totalPaise: order.totalPaise,
      currency: 'INR',
      verified: Boolean(
        latestPayment?.signatureVerified &&
          isTerminalOrCapturedPaymentStatus(order.paymentStatus)
      ),
      latestPayment: latestPayment
        ? {
            id: latestPayment.id,
            gatewayOrderId: latestPayment.gatewayOrderId,
            gatewayPaymentId: latestPayment.gatewayPaymentId,
            status: latestPayment.status,
            amountPaise: latestPayment.amountPaise,
            currency: latestPayment.currency,
            signatureVerified: latestPayment.signatureVerified,
            verifiedAt: latestPayment.verifiedAt,
            createdAt: latestPayment.createdAt,
          }
        : null,
      refunds: order.refunds.map((r) => ({
        id: r.id,
        gatewayRefundId: r.gatewayRefundId,
        amountPaise: r.amountPaise,
        reason: r.reason,
        status: r.status,
        createdAt: r.createdAt,
      })),
    };
  }

  async processWebhook(rawBody: string, signatureHeader: string, providerEventId?: string) {
    if (!this.verifyWebhookSignature(rawBody, signatureHeader)) {
      throw new UnauthorizedException('Invalid Razorpay webhook signature.');
    }
    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new BadRequestException('Invalid webhook JSON payload.');
    }
    const event = String(payload?.event || '');
    const evtKey =
      providerEventId ||
      crypto.createHash('sha256').update(`${event}:${rawBody}`).digest('hex');

    const alreadyProcessed = await this.prisma.paymentWebhookEvent.findUnique({
      where: { providerEventId: evtKey },
    });
    if (alreadyProcessed) {
      return { received: true, duplicate: true, event };
    }

    const paymentEntity = payload?.payload?.payment?.entity;
    const orderEntity = payload?.payload?.order?.entity;
    const refundEntity = payload?.payload?.refund?.entity;

    const gwOrderId = paymentEntity?.order_id || orderEntity?.id;
    const gwPaymentId = paymentEntity?.id;
    const gwAmountPaise = typeof paymentEntity?.amount === 'number' ? paymentEntity.amount : undefined;

    if ((event === 'payment.captured' || event === 'order.paid') && gwOrderId) {
      if (typeof this.prisma.payment?.findUnique === 'function') {
        const payment = await this.prisma.payment.findUnique({
          where: { gatewayOrderId: gwOrderId },
          include: { order: true },
        });
        if (payment) {
          if (gwAmountPaise !== undefined && gwAmountPaise !== payment.amountPaise) {
            if (this.prisma.paymentEvent) {
              await this.prisma.paymentEvent.create({
                data: {
                  paymentId: payment.id,
                  eventType: 'webhook_amount_mismatch_ignored',
                  payload: { expected: payment.amountPaise, received: gwAmountPaise },
                },
              });
            }
            return { received: true, duplicate: false, event, ignoredReason: 'amount_mismatch' };
          }
          await this.prisma.$transaction(async (tx) => {
            await tx.payment.update({
              where: { id: payment.id },
              data: {
                status: isTerminalOrCapturedPaymentStatus(payment.status) ? payment.status : 'Captured',
                gatewayPaymentId: gwPaymentId || payment.gatewayPaymentId,
                signatureVerified: true,
                verifiedAt: payment.verifiedAt || new Date(),
              },
            });
            await tx.paymentEvent.create({
              data: { paymentId: payment.id, eventType: `webhook_${event}`, payload: { gwPaymentId } },
            });
            await tx.order.update({
              where: { id: payment.orderId },
              data: {
                paymentStatus: isTerminalOrCapturedPaymentStatus(payment.order.paymentStatus)
                  ? payment.order.paymentStatus
                  : 'Captured',
                status:
                  payment.order.status === 'Pending' ||
                  payment.order.status === 'Awaiting Payment'
                    ? 'Confirmed'
                    : payment.order.status,
              },
            });
            if (typeof tx.cart?.findUnique === 'function') {
              const cart = await tx.cart.findUnique({
                where: { userId_cartType: { userId: payment.order.userId, cartType: 'personal' } },
              });
              if (cart) {
                await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
              }
            }
          });
        }
      } else {
        await this.prisma.payment.updateMany({
          where: { gatewayOrderId: gwOrderId },
          data: { status: 'Captured', gatewayPaymentId: gwPaymentId, verifiedAt: new Date() },
        });
      }
    } else if (event === 'payment.authorized' && gwOrderId && typeof this.prisma.payment?.findUnique === 'function') {
      const payment = await this.prisma.payment.findUnique({
        where: { gatewayOrderId: gwOrderId },
        include: { order: true },
      });
      if (payment && !isTerminalOrCapturedPaymentStatus(payment.status)) {
        await this.prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'Authorized', gatewayPaymentId: gwPaymentId || payment.gatewayPaymentId },
          });
          await tx.paymentEvent.create({
            data: { paymentId: payment.id, eventType: 'webhook_payment_authorized', payload: { gwPaymentId } },
          });
          if (payment.order.paymentStatus === 'Pending') {
            await tx.order.update({
              where: { id: payment.orderId },
              data: { paymentStatus: 'Authorized' },
            });
          }
        });
      }
    } else if (event === 'payment.failed' && gwOrderId && typeof this.prisma.payment?.findUnique === 'function') {
      const payment = await this.prisma.payment.findUnique({
        where: { gatewayOrderId: gwOrderId },
        include: { order: true },
      });
      // Out-of-order guard: NEVER downgrade Captured / Refunded / Partially Refunded payments
      if (payment && !isTerminalOrCapturedPaymentStatus(payment.status)) {
        await this.prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'Failed', gatewayPaymentId: gwPaymentId || payment.gatewayPaymentId },
          });
          await tx.paymentEvent.create({
            data: { paymentId: payment.id, eventType: 'webhook_payment_failed', payload: { gwPaymentId } },
          });
          if (payment.order.status === 'Pending' && !isTerminalOrCapturedPaymentStatus(payment.order.paymentStatus)) {
            await tx.order.update({
              where: { id: payment.orderId },
              data: { paymentStatus: 'Failed' },
            });
          }
        });
      }
    } else if (
      (event === 'refund.created' || event === 'refund.processed' || event === 'refund.failed') &&
      refundEntity?.id &&
      typeof this.prisma.refund?.findUnique === 'function'
    ) {
      const existingRefund = await this.prisma.refund.findUnique({
        where: { gatewayRefundId: String(refundEntity.id) },
      });
      if (existingRefund) {
        const nextStatus =
          event === 'refund.processed'
            ? 'Processed'
            : event === 'refund.failed'
              ? 'Failed'
              : 'Initiated';
        await this.prisma.refund.update({
          where: { id: existingRefund.id },
          data: { status: nextStatus },
        });
        if (this.prisma.refundEvent) {
          await this.prisma.refundEvent.create({
            data: {
              refundId: existingRefund.id,
              status: nextStatus,
              providerRef: String(refundEntity.id),
            },
          });
        }
      }
    }

    try {
      await this.prisma.paymentWebhookEvent.create({
        data: { providerEventId: evtKey, eventType: event, signatureVerified: true },
      });
    } catch {
      return { received: true, duplicate: true, event };
    }

    return { received: true, duplicate: false, event };
  }

  async confirmCodCollection(adminUserId: string, actorRole: string, orderId: string, collectedPaise: number) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: orderId }, { orderNumber: orderId }] },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (!order.paymentMethod.toUpperCase().includes('COD')) {
      throw new BadRequestException('Order is not a Cash on Delivery order.');
    }
    if (collectedPaise !== order.totalPaise) {
      throw new BadRequestException('Collected cash amount does not match payable order total.');
    }
    if (order.paymentStatus === 'Captured' || order.paymentStatus === 'Paid') {
      throw new ConflictException('COD payment already confirmed.');
    }

    const updated = await this.prisma.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'Captured' },
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'COD_COLLECTION_CONFIRMED',
      entityType: 'Order',
      entityId: order.id,
      diff: { orderNumber: order.orderNumber, collectedPaise },
    });
    return updated;
  }

  async createRefund(
    adminUserId: string,
    orderId: string,
    dto: CreateRefundDto,
    actorRole: string = 'order_manager'
  ) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: orderId }, { orderNumber: orderId }] },
      include: { payments: true, refunds: true },
    });
    if (!order) throw new NotFoundException('Order not found.');

    if (dto.idempotencyKey) {
      const existingByKey = await this.prisma.refund.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
      });
      if (existingByKey) {
        if (existingByKey.orderId !== order.id) {
          throw new ConflictException('Refund idempotency key belongs to another order.');
        }
        if (existingByKey.status === 'Processed') {
          return { deduplicated: true, refund: existingByKey };
        }
      }
    }

    const captured = order.payments.find(
      (p) => p.status === 'Captured' || p.status === 'Partially Refunded'
    );
    if (!captured) {
      throw new BadRequestException('No verified captured payment found to refund.');
    }

    const cancelPlaceholder = order.refunds.find(
      (r) => r.status === 'Initiated' && r.idempotencyKey === `cancel_refund_${order.id}`
    );

    const alreadyRefunded = order.refunds
      .filter((r) => r.status !== 'Failed' && r.id !== cancelPlaceholder?.id)
      .reduce((s, r) => s + r.amountPaise, 0);
    if (alreadyRefunded + dto.amountPaise > captured.amountPaise) {
      throw new BadRequestException('Refund exceeds captured payment amount.');
    }

    let gatewayRefundId = `rfnd_test_${order.id.slice(0, 8)}_${Date.now()}`;
    if (
      this.hasConfiguredRemoteRazorpayCreds() &&
      captured.gatewayPaymentId &&
      !captured.gatewayPaymentId.startsWith('pay_test_')
    ) {
      const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
      const secret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
      const auth = Buffer.from(`${keyId}:${secret}`).toString('base64');
      const res = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(captured.gatewayPaymentId)}/refund`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: dto.amountPaise,
            notes: { reason: dto.reason, orderId: order.id },
          }),
        }
      );
      if (!res.ok) {
        throw new BadRequestException(`Razorpay refund API returned HTTP ${res.status}.`);
      }
      const gwRefund = (await res.json()) as { id?: string };
      if (gwRefund?.id) gatewayRefundId = gwRefund.id;
    }

    const refundKey =
      dto.idempotencyKey || `refund_${order.id}_${alreadyRefunded}_${dto.amountPaise}_${Date.now()}`;

    const refund = await this.prisma.$transaction(async (tx) => {
      const freshRefunds = await tx.refund.findMany({ where: { orderId: order.id } });
      const freshPlaceholder = freshRefunds.find(
        (r) => r.status === 'Initiated' && r.idempotencyKey === `cancel_refund_${order.id}`
      );
      const committedRefunds = freshRefunds
        .filter((r) => r.status !== 'Failed' && r.id !== freshPlaceholder?.id)
        .reduce((s, r) => s + r.amountPaise, 0);

      if (committedRefunds + dto.amountPaise > captured.amountPaise) {
        throw new BadRequestException('Refund exceeds captured payment amount.');
      }

      let processedRow: any;
      if (freshPlaceholder && dto.amountPaise === freshPlaceholder.amountPaise) {
        processedRow = await tx.refund.update({
          where: { id: freshPlaceholder.id },
          data: {
            gatewayRefundId,
            reason: dto.reason,
            approvalStatus: 'approved',
            status: 'Processed',
            approvedById: adminUserId,
          },
        });
      } else {
        if (freshPlaceholder && dto.amountPaise < freshPlaceholder.amountPaise) {
          await tx.refund.update({
            where: { id: freshPlaceholder.id },
            data: { amountPaise: freshPlaceholder.amountPaise - dto.amountPaise },
          });
        }
        processedRow = await tx.refund.create({
          data: {
            paymentId: captured.id,
            orderId: order.id,
            idempotencyKey: refundKey,
            gatewayRefundId,
            amountPaise: dto.amountPaise,
            reason: dto.reason,
            approvalStatus: 'approved',
            status: 'Processed',
            approvedById: adminUserId,
          },
        });
      }

      await tx.refundEvent.create({
        data: { refundId: processedRow.id, status: 'Processed', providerRef: gatewayRefundId },
      });
      const fullyRefunded = committedRefunds + dto.amountPaise >= captured.amountPaise;
      await tx.payment.update({
        where: { id: captured.id },
        data: { status: fullyRefunded ? 'Refunded' : 'Partially Refunded' },
      });
      await tx.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: fullyRefunded ? 'Refunded' : 'Partially Refunded',
          refundStatus: fullyRefunded ? 'Refunded' : 'PartiallyRefunded',
        },
      });
      return processedRow;
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'ORDER_REFUNDED',
      entityType: 'Refund',
      entityId: refund.id,
      diff: { orderId: order.id, amountPaise: dto.amountPaise, gatewayRefundId },
    });

    return refund;
  }

  async listAdminPayments() {
    const payments = await this.prisma.payment.findMany({
      orderBy: { createdAt: 'desc' },
      take: 150,
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            userId: true,
            status: true,
            paymentMethod: true,
            paymentStatus: true,
            refundStatus: true,
            totalPaise: true,
            createdAt: true,
          },
        },
        refunds: { orderBy: { createdAt: 'desc' } },
      },
    });
    return {
      isTestMode: !String(process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_live_'),
      items: payments.map((p) => {
        const refundedPaise = p.refunds
          .filter((r) => r.status !== 'Failed')
          .reduce((sum, r) => sum + r.amountPaise, 0);
        return {
          id: p.id,
          orderId: p.orderId,
          orderNumber: p.order.orderNumber,
          orderStatus: p.order.status,
          paymentMethod: p.order.paymentMethod,
          paymentStatus: p.status,
          orderPaymentStatus: p.order.paymentStatus,
          refundStatus: p.order.refundStatus,
          gateway: p.gateway,
          gatewayOrderId: p.gatewayOrderId,
          gatewayPaymentId: p.gatewayPaymentId,
          amountPaise: p.amountPaise,
          refundedPaise,
          remainingRefundablePaise: Math.max(0, p.amountPaise - refundedPaise),
          currency: p.currency,
          signatureVerified: p.signatureVerified,
          verifiedAt: p.verifiedAt,
          createdAt: p.createdAt,
          refunds: p.refunds,
        };
      }),
    };
  }
}
