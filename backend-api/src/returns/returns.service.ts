import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { sanitizeText } from '../common/security.util';
import {
  CreateReturnRequestDto,
  ProcessCancellationDto,
  RequestCancellationDto,
  ReviewReturnRequestDto,
} from './dto/returns.dto';

export const NON_RESTOCKABLE_CATEGORIES = new Set([
  'fruits-vegetables',
  'fruits',
  'vegetables',
  'dairy-bread-eggs',
  'dairy',
  'pharmacy',
  'pharmacy-healthcare',
  'cafe',
  'cafe-food',
  'bakery',
  'meat-seafood-eggs',
  'personal-care',
  'hygiene',
]);

export function canRestockReturnedCategory(categoryId?: string | null): boolean {
  const key = String(categoryId || '').trim().toLowerCase();
  if (!key) return false;
  return !NON_RESTOCKABLE_CATEGORIES.has(key);
}

const CUSTOMER_CANCELLABLE_STATUSES = new Set([
  'Pending',
  'Awaiting Payment',
  'Confirmed',
  'Picking',
]);

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) { }

  async requestCancellation(userId: string, orderId: string, dto: RequestCancellationDto) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');

    if (!CUSTOMER_CANCELLABLE_STATUSES.has(order.status)) {
      throw new BadRequestException(
        `Order in status "${order.status}" cannot be cancelled directly.`
      );
    }

    const existingReq = await this.prisma.cancellationRequest.findFirst({
      where: { orderId, status: { in: ['requested', 'approved'] } },
    });
    if (existingReq) {
      throw new ConflictException('A cancellation request already exists for this order.');
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.cancellationRequest.create({
        data: {
          orderId,
          requestedById: userId,
          sourceType: 'customer_requested',
          reason: sanitizeText(dto.reason, 150),
          status: 'requested',
        },
      });
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'Cancellation Requested' },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          fromStatus: order.status,
          toStatus: 'Cancellation Requested',
          actorUserId: userId,
          actorRole: 'customer',
          note: sanitizeText(dto.reason, 150),
        },
      });
      return created;
    });
  }

  async processCancellation(
    adminUserId: string,
    actorRole: string,
    cancellationId: string,
    dto: ProcessCancellationDto
  ) {
    const reqRow = await this.prisma.cancellationRequest.findUnique({
      where: { id: cancellationId },
      include: { order: { include: { items: true, payments: true } } },
    });
    if (!reqRow) throw new NotFoundException('Cancellation request not found.');
    if (reqRow.status !== 'requested') {
      throw new ConflictException(`Cancellation request already processed (${reqRow.status}).`);
    }

    if (dto.decision === 'reject') {
      return this.prisma.cancellationRequest.update({
        where: { id: cancellationId },
        data: { status: 'rejected', processedById: adminUserId },
      });
    }

    const capturedPayment = reqRow.order.payments.find((p) => p.status === 'Captured');

    const result = await this.prisma.$transaction(async (tx) => {
      for (const item of reqRow.order.items) {
        await tx.inventory.updateMany({
          where: { warehouseId: reqRow.order.warehouseId, variantId: item.variantId },
          data: { stockAvailable: { increment: item.quantity } },
        });
      }
      const activeLocks = await tx.inventoryReservation.findMany({
        where: { orderId: reqRow.orderId, status: 'active' },
      });
      for (const lock of activeLocks) {
        await tx.inventory.updateMany({
          where: {
            warehouseId: lock.warehouseId,
            variantId: lock.variantId,
            stockReserved: { gte: lock.qtyReserved },
          },
          data: { stockReserved: { decrement: lock.qtyReserved } },
        });
        await tx.inventoryReservation.update({
          where: { id: lock.id },
          data: { status: 'released' },
        });
      }
      await tx.cancellationRequest.update({
        where: { id: cancellationId },
        data: { status: 'approved', processedById: adminUserId },
      });

      await tx.order.update({
        where: { id: reqRow.orderId },
        data: {
          status: 'Cancelled',
          refundStatus: capturedPayment ? 'PendingApproval' : 'None',
        },
      });

      let pendingRefund = null;
      if (capturedPayment) {
        pendingRefund = await tx.refund.create({
          data: {
            paymentId: capturedPayment.id,
            orderId: reqRow.orderId,
            idempotencyKey: `cancel_refund_${reqRow.orderId}`,
            amountPaise: capturedPayment.amountPaise,
            reason: `Cancelled order refund (${reqRow.reason})`,
            approvalStatus: 'pending',
            status: 'Initiated',
          },
        });
      }
      return { cancelledOrderId: reqRow.orderId, pendingRefundCreated: Boolean(pendingRefund) };
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'CANCELLATION_APPROVED',
      entityType: 'Order',
      entityId: reqRow.orderId,
      diff: { cancellationId, note: dto.adminNote },
    });

    return result;
  }

  async createReturnRequest(userId: string, orderId: string, dto: CreateReturnRequestDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: { include: { variant: { include: { product: true } } } } },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.userId !== userId) throw new ForbiddenException('Access denied.');
    if (order.status !== 'Delivered') {
      throw new BadRequestException('Returns can only be requested for delivered orders.');
    }

    let restockProhibited = false;
    for (const reqItem of dto.items) {
      const ordItem = order.items.find((i) => i.id === reqItem.orderItemId);
      if (!ordItem || reqItem.qtyRequested > ordItem.quantity) {
        throw new BadRequestException('Invalid return item or requested quantity exceeds ordered quantity.');
      }
      if (!canRestockReturnedCategory(ordItem.variant.product.categoryId)) {
        restockProhibited = true;
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const ret = await tx.returnRequest.create({
        data: {
          orderId,
          userId,
          reason: dto.reason,
          notes: dto.notes ? sanitizeText(dto.notes, 300) : null,
          status: 'requested',
          restockProhibited,
          items: {
            create: dto.items.map((i) => ({
              orderItemId: i.orderItemId,
              qtyRequested: i.qtyRequested,
              inspectionOutcome: restockProhibited ? 'discard_or_quarantine' : 'pending_inspection',
            })),
          },
        },
        include: { items: true },
      });
      await tx.order.update({ where: { id: orderId }, data: { returnStatus: 'Requested' } });
      return ret;
    });
  }

  async reviewReturnRequest(
    adminUserId: string,
    actorRole: string,
    returnId: string,
    dto: ReviewReturnRequestDto
  ) {
    const ret = await this.prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: { items: true },
    });
    if (!ret) throw new NotFoundException('Return request not found.');
    if (ret.status !== 'requested') {
      throw new ConflictException(`Return request already reviewed (${ret.status}).`);
    }

    // Never permit automatic restocking when food, medicine, or hygiene items are present
    const safeOutcome = ret.restockProhibited
      ? 'discard_or_quarantine'
      : dto.inspectionOutcome || 'discard_or_quarantine';

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.returnRequest.update({
        where: { id: returnId },
        data: { status: dto.decision, reviewedById: adminUserId },
      });
      if (dto.decision === 'approved') {
        await tx.returnItem.updateMany({
          where: { returnRequestId: returnId },
          data: { inspectionOutcome: safeOutcome },
        });
      }
      await tx.order.update({
        where: { id: ret.orderId },
        data: { returnStatus: dto.decision === 'approved' ? 'Approved' : 'Rejected' },
      });
      return next;
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'RETURN_REVIEWED',
      entityType: 'ReturnRequest',
      entityId: returnId,
      diff: { decision: dto.decision, inspectionOutcome: safeOutcome, restockProhibited: ret.restockProhibited },
    });

    return { ...updated, inspectionOutcome: safeOutcome };
  }
}
