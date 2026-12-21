import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { CreateReservationDto, VerifyPickingPackingDto } from './dto/fulfillment.dto';

export interface BatchPickCheckInput {
  id: string;
  status: string;
  qtyAvailable: number;
  expiryDate?: Date | string | null;
}

export function validatePickingBatch(
  batch: BatchPickCheckInput,
  now: Date = new Date()
): { valid: boolean; reason?: string } {
  const st = String(batch.status || '').toLowerCase();
  if (st === 'expired' || st === 'quarantined' || st === 'damaged' || st === 'depleted') {
    return { valid: false, reason: `Batch ${batch.id} is blocked (status: ${batch.status}).` };
  }
  if (batch.qtyAvailable <= 0) {
    return { valid: false, reason: `Batch ${batch.id} has zero available quantity.` };
  }
  if (batch.expiryDate) {
    const exp = batch.expiryDate instanceof Date ? batch.expiryDate : new Date(batch.expiryDate);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() <= now.getTime()) {
      return { valid: false, reason: `Batch ${batch.id} is expired and cannot be fulfilled.` };
    }
  }
  return { valid: true };
}

@Injectable()
export class FulfillmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) {}

  async reserveStockForCheckout(
    dto: CreateReservationDto,
    actor?: { id: string; roles: string[] }
  ) {
    const clampedTtl = Math.min(15, Math.max(5, dto.ttlMinutes ?? 15));
    const expiresAt = new Date(Date.now() + clampedTtl * 60 * 1000);

    const order = await this.prisma.order.findUnique({
      where: { id: dto.orderId },
      select: {
        id: true,
        userId: true,
        warehouseId: true,
        status: true,
        items: { select: { variantId: true, quantity: true } },
      },
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    if (actor) {
      const privileged = ['super_admin', 'store_manager', 'order_manager'];
      const isStaff = actor.roles.some((r) => privileged.includes(r));
      if (!isStaff && order.userId !== actor.id) {
        throw new ForbiddenException('You can only reserve stock for your own order.');
      }
      if (!isStaff) {
        if (['Delivered', 'Cancelled', 'Returned'].includes(order.status)) {
          throw new BadRequestException(`Cannot reserve inventory for order in status "${order.status}".`);
        }
        if (order.warehouseId && dto.warehouseId !== order.warehouseId) {
          throw new ForbiddenException('Reservation warehouse must match assigned order warehouse.');
        }
        const orderItemMap = new Map<string, number>();
        for (const it of order.items) {
          orderItemMap.set(it.variantId, (orderItemMap.get(it.variantId) || 0) + it.quantity);
        }
        for (const reqItem of dto.items) {
          const orderedQty = orderItemMap.get(reqItem.variantId) || 0;
          if (orderedQty <= 0 || reqItem.quantity > orderedQty) {
            throw new BadRequestException('Reservation items must match ordered variants and quantities.');
          }
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const reservations: any[] = [];
      const now = new Date();

      const existingOrderLocks = await tx.inventoryReservation.count({
        where: { orderId: dto.orderId, status: 'active', expiresAt: { gte: now } },
      });
      if (existingOrderLocks > 0) {
        throw new ConflictException('Active inventory reservation already exists for this order.');
      }

      // Release expired locks and decrement stockReserved atomically
      const expiredLocks = await tx.inventoryReservation.findMany({
        where: { warehouseId: dto.warehouseId, status: 'active', expiresAt: { lt: now } },
      });
      for (const lock of expiredLocks) {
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
          data: { status: 'expired' },
        });
      }

      for (const line of dto.items) {
        const inv = await tx.inventory.findUnique({
          where: { warehouseId_variantId: { warehouseId: dto.warehouseId, variantId: line.variantId } },
        });
        const activeLocks = await tx.inventoryReservation.aggregate({
          where: {
            warehouseId: dto.warehouseId,
            variantId: line.variantId,
            status: 'active',
            expiresAt: { gte: now },
          },
          _sum: { qtyReserved: true },
        });
        const currentlyLocked = activeLocks._sum.qtyReserved || 0;
        const available = inv ? Math.max(0, inv.stockAvailable - currentlyLocked) : 0;

        if (!inv || available < line.quantity) {
          throw new ConflictException(
            `Insufficient reservable stock for variant ${line.variantId} (Available: ${available}).`
          );
        }

        // FEFO batch pick (nearest non-expired active batch first)
        const batch = await tx.inventoryBatch.findFirst({
          where: {
            warehouseId: dto.warehouseId,
            variantId: line.variantId,
            status: 'active',
            qtyAvailable: { gte: line.quantity },
            OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
          },
          orderBy: { expiryDate: 'asc' },
        });

        await tx.inventory.update({
          where: { id: inv.id },
          data: { stockReserved: { increment: line.quantity } },
        });

        const resRow = await tx.inventoryReservation.create({
          data: {
            orderId: dto.orderId,
            warehouseId: dto.warehouseId,
            variantId: line.variantId,
            batchId: batch?.id || null,
            qtyReserved: line.quantity,
            status: 'active',
            expiresAt,
          },
        });
        reservations.push(resRow);
      }

      return { expiresAt, reservations };
    });
  }

  async releaseExpiredReservations(now: Date = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      const expired = await tx.inventoryReservation.findMany({
        where: { status: 'active', expiresAt: { lt: now } },
      });
      for (const lock of expired) {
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
          data: { status: 'expired' },
        });
      }
      return { releasedCount: expired.length };
    });
  }

  async verifyPickingAndPacking(
    staffUserId: string,
    actorRole: string,
    orderId: string,
    dto: VerifyPickingPackingDto
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Order not found.');

    // Server-side warehouse scoping: check authoritative staff assignment first if configured
    let authoritativeWarehouseId: string | undefined;
    if (typeof (this.prisma as any).businessSetting?.findUnique === 'function') {
      const assignmentSetting = await (this.prisma as any).businessSetting.findUnique({
        where: { key: 'staff_warehouse_assignments' },
        select: { valueJson: true },
      });
      const assignMap = assignmentSetting?.valueJson as Record<string, unknown> | null;
      const mappedWh = assignMap && typeof assignMap === 'object' ? assignMap[staffUserId] : undefined;
      if (typeof mappedWh === 'string' && mappedWh.trim().length > 0) {
        authoritativeWarehouseId = mappedWh.trim();
      }
    }

    if (actorRole !== 'super_admin') {
      if (authoritativeWarehouseId && order.warehouseId !== authoritativeWarehouseId) {
        throw new ForbiddenException('Staff is not authorized for this warehouse location.');
      }
      if (!authoritativeWarehouseId && order.warehouseId !== dto.staffWarehouseId) {
        throw new ForbiddenException('Staff is not authorized for this warehouse location.');
      }
    }

    const now = new Date();
    for (const check of dto.items) {
      if (check.substituteVariantId && !check.customerSubstitutionAuthorized) {
        throw new BadRequestException(
          'Product substitution requires explicit customer authorization.'
        );
      }
      const batch = await this.prisma.inventoryBatch.findUnique({ where: { id: check.batchId } });
      if (!batch) {
        throw new NotFoundException(`Batch ${check.batchId} not found.`);
      }
      if (batch.warehouseId && batch.warehouseId !== order.warehouseId) {
        throw new ForbiddenException('Inventory batch does not belong to order warehouse.');
      }
      const batchValidation = validatePickingBatch(batch, now);
      if (!batchValidation.valid) {
        throw new BadRequestException(batchValidation.reason);
      }
    }

    const allFulfilled = dto.items.every((c) => {
      const target = order.items.find((i) => i.id === c.orderItemId);
      return target && c.qtyPicked >= target.quantity;
    });

    const nextOrderStatus = allFulfilled ? 'Ready for Dispatch' : 'Partially Fulfilled';
    const nextFulfillmentStatus = allFulfilled ? 'ReadyForDispatch' : 'PartiallyFulfilled';

    const updated = await this.prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.create({
        data: {
          orderId: order.id,
          warehouseId: order.warehouseId,
          fulfillmentStatus: nextFulfillmentStatus,
          giftWrap: Boolean(dto.giftWrapVerified),
          items: {
            create: dto.items.map((c) => ({
              orderItemId: c.orderItemId,
              batchId: c.batchId,
              qtyPicked: c.qtyPicked,
              expiryVerified: true,
            })),
          },
        },
      });

      const ord = await tx.order.update({
        where: { id: order.id },
        data: {
          status: nextOrderStatus,
          fulfillmentStatus: nextFulfillmentStatus,
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: nextOrderStatus,
          actorUserId: staffUserId,
          actorRole,
          note: dto.packingNote || 'Picking & packing verification completed.',
        },
      });

      return { shipment, order: ord };
    });

    await this.auditService.log({
      actorUserId: staffUserId,
      actorRole,
      action: 'ORDER_PICK_PACK_VERIFIED',
      entityType: 'Order',
      entityId: order.id,
      diff: { nextOrderStatus, shipmentId: updated.shipment.id },
    });

    return updated;
  }
}
