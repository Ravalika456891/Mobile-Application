import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import {
  AssignPartnerDto,
  FailedDeliveryDto,
  ReserveSlotDto,
  UpsertDeliveryPartnerDto,
} from './dto/delivery.dto';

export function hashDeliveryOtp(otp: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
}

export function validateScheduledSlotEligibility(params: {
  slotDateYmd: string;
  startHour: number;
  maxCapacity: number;
  reservedCount: number;
  now?: Date;
}): { valid: boolean; reason?: string } {
  const now = params.now || new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (params.slotDateYmd < todayYmd) {
    return { valid: false, reason: 'Cannot schedule a delivery slot in the past.' };
  }
  if (params.slotDateYmd === todayYmd) {
    const slotStartMins = params.startHour * 60;
    const nowMins = now.getHours() * 60 + now.getMinutes();
    if (slotStartMins - nowMins < 60) {
      return { valid: false, reason: 'Same-day scheduled slots require at least 60 minutes lead time.' };
    }
  }
  if (params.reservedCount >= params.maxCapacity) {
    return { valid: false, reason: 'Selected delivery slot is at full capacity.' };
  }
  return { valid: true };
}

@Injectable()
export class DeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) {}

  listPartners(warehouseId?: string) {
    return this.prisma.deliveryPartner.findMany({
      where: warehouseId ? { warehouseId } : undefined,
      orderBy: { fullName: 'asc' },
      take: 200,
    });
  }

  async upsertPartner(adminId: string, actorRole: string, dto: UpsertDeliveryPartnerDto) {
    let warehouseId = dto.warehouseId;
    if (!warehouseId || warehouseId === 'default') {
      const wh = await this.prisma.warehouse.findFirst({
        where: { isActive: true },
        orderBy: { code: 'asc' },
        select: { id: true },
      });
      if (!wh) throw new NotFoundException('No active warehouse found for delivery partner.');
      warehouseId = wh.id;
    }

    const partner = dto.id
      ? await this.prisma.deliveryPartner.update({
          where: { id: dto.id },
          data: {
            fullName: dto.fullName,
            contactPhone: dto.contactPhone,
            warehouseId,
            availabilityStatus: dto.availabilityStatus,
            isActive: dto.isActive ?? true,
          },
        })
      : await this.prisma.deliveryPartner.create({
          data: {
            fullName: dto.fullName,
            contactPhone: dto.contactPhone,
            warehouseId,
            availabilityStatus: dto.availabilityStatus,
            isActive: dto.isActive ?? true,
          },
        });

    await this.auditService.log({
      actorUserId: adminId,
      actorRole,
      action: 'DELIVERY_PARTNER_UPSERT',
      entityType: 'DeliveryPartner',
      entityId: partner.id,
    });
    return partner;
  }

  async assignPartnerToShipment(adminId: string, actorRole: string, dto: AssignPartnerDto) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: dto.shipmentId },
      include: { order: true },
    });
    if (!shipment) throw new NotFoundException('Shipment not found.');
    if (shipment.order.status !== 'Ready for Dispatch' && shipment.order.status !== 'Packing') {
      throw new BadRequestException('Shipment order is not ready for delivery partner assignment.');
    }

    const activeExisting = await this.prisma.deliveryAssignment.findFirst({
      where: { shipmentId: dto.shipmentId, isActive: true },
    });
    if (activeExisting) {
      throw new ConflictException('Shipment already has an active delivery partner assignment.');
    }

    const partner = await this.prisma.deliveryPartner.findUnique({ where: { id: dto.partnerId } });
    if (!partner || !partner.isActive || partner.availabilityStatus !== 'available') {
      throw new BadRequestException('Delivery partner is not active or available.');
    }
    if (partner.warehouseId !== shipment.warehouseId) {
      throw new BadRequestException('Delivery partner does not serve the assigned warehouse.');
    }

    const assigned = await this.prisma.$transaction(async (tx) => {
      const assignment = await tx.deliveryAssignment.create({
        data: {
          shipmentId: shipment.id,
          partnerId: partner.id,
          assignmentStatus: 'Assigned',
          isActive: true,
        },
      });
      await tx.deliveryStatusHistory.create({
        data: {
          assignmentId: assignment.id,
          status: 'Assigned',
          note: `Assigned by ${actorRole}`,
        },
      });
      await tx.order.update({
        where: { id: shipment.orderId },
        data: { status: 'Out for Delivery', fulfillmentStatus: 'Dispatched' },
      });
      return assignment;
    });

    await this.auditService.log({
      actorUserId: adminId,
      actorRole,
      action: 'DELIVERY_ASSIGNED',
      entityType: 'DeliveryAssignment',
      entityId: assigned.id,
    });
    return assigned;
  }

  private async assertDeliveryPartnerOwnership(
    assignment: { partnerId: string; partner?: { contactPhone?: string | null } | null },
    actor?: { id: string; roles: string[] }
  ) {
    if (!actor) return;
    const managerRoles = ['super_admin', 'store_manager', 'delivery_manager'];
    if (actor.roles.some((r) => managerRoles.includes(r))) {
      return;
    }
    if (assignment.partnerId === actor.id) {
      return;
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { phoneE164: true },
    });
    if (user?.phoneE164 && assignment.partner?.contactPhone === user.phoneE164) {
      return;
    }
    throw new ForbiddenException('Delivery partner is not assigned to this shipment.');
  }

  async reserveDeliverySlot(dto: ReserveSlotDto, actor?: { id: string; roles: string[] }) {
    if (actor) {
      const privileged = ['super_admin', 'store_manager', 'delivery_manager', 'order_manager'];
      const isStaff = actor.roles.some((r) => privileged.includes(r));
      if (!isStaff) {
        if (!dto.orderId) {
          throw new ForbiddenException('A valid owned orderId is required to reserve a delivery slot.');
        }
        const order = await this.prisma.order.findUnique({
          where: { id: dto.orderId },
          select: { id: true, userId: true, deliverySlotId: true },
        });
        if (!order || order.userId !== actor.id) {
          throw new ForbiddenException('A valid owned orderId is required to reserve a delivery slot.');
        }
        if (order.deliverySlotId) {
          throw new ConflictException('A delivery slot is already reserved for this order.');
        }
      }
    }

    const slot = await this.prisma.deliverySlot.findUnique({
      where: {
        warehouseId_slotDate_slotWindow: {
          warehouseId: dto.warehouseId,
          slotDate: dto.slotDate,
          slotWindow: dto.slotWindow,
        },
      },
    });
    if (!slot) throw new NotFoundException('Requested delivery slot does not exist.');

    const startHour = Number(dto.slotWindow.split(':')[0] || 0);
    const check = validateScheduledSlotEligibility({
      slotDateYmd: slot.slotDate,
      startHour,
      maxCapacity: slot.maxCapacity,
      reservedCount: slot.reservedCount,
    });
    if (!check.valid) throw new BadRequestException(check.reason);

    const updated = await this.prisma.$transaction(async (tx) => {
      const slotRes = await tx.deliverySlot.updateMany({
        where: { id: slot.id, reservedCount: { lt: slot.maxCapacity } },
        data: { reservedCount: { increment: 1 } },
      });
      if (slotRes.count === 0) {
        throw new ConflictException('Delivery slot reached capacity concurrently.');
      }
      if (dto.orderId) {
        await tx.order.updateMany({
          where: { id: dto.orderId, deliverySlotId: null },
          data: { deliverySlotId: slot.id },
        });
      }
      return slotRes;
    });
    if (updated.count === 0) {
      throw new ConflictException('Delivery slot reached capacity concurrently.');
    }
    return { reserved: true, slotId: slot.id, slotDate: slot.slotDate, slotWindow: slot.slotWindow };
  }

  /**
   * Generates a 6-digit OTP, stores ONLY salted SHA-256 hash + 30-min TTL, and never logs plaintext OTP.
   */
  async createDeliveryOtpProof(assignmentId: string, actor?: { id: string; roles: string[] }) {
    const assignment = await this.prisma.deliveryAssignment.findUnique({
      where: { id: assignmentId },
      include: { shipment: { include: { order: { select: { userId: true } } } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment not found.');

    if (actor) {
      const privileged = ['super_admin', 'store_manager', 'delivery_manager'];
      const isStaff = actor.roles.some((r) => privileged.includes(r));
      if (!isStaff && assignment.shipment?.order?.userId !== actor.id) {
        throw new ForbiddenException('You are not authorized to access this delivery assignment.');
      }
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashDeliveryOtp(otp, salt);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    await this.prisma.deliveryProof.upsert({
      where: { assignmentId },
      update: { otpHash, otpSalt: salt, verifyAttempts: 0, expiresAt, verifiedAt: null },
      create: {
        assignmentId,
        proofMethod: 'delivery_otp',
        otpHash,
        otpSalt: salt,
        verifyAttempts: 0,
        expiresAt,
      },
    });

    // Return OTP transiently only over authenticated customer response channel; never written to logs
    return { assignmentId, otp, expiresAt };
  }

  async verifyDeliveryOtpProof(
    assignmentId: string,
    candidateOtp: string,
    actor?: { id: string; roles: string[] }
  ) {
    if (actor) {
      const assignment = await this.prisma.deliveryAssignment.findUnique({
        where: { id: assignmentId },
        include: { partner: { select: { contactPhone: true } } },
      });
      if (!assignment) throw new NotFoundException('Delivery assignment not found.');
      await this.assertDeliveryPartnerOwnership(assignment, actor);
    }
    const proof = await this.prisma.deliveryProof.findUnique({ where: { assignmentId } });
    if (!proof) throw new NotFoundException('Delivery OTP not generated.');
    if (proof.verifiedAt) return { verified: true, alreadyVerified: true };
    if (proof.verifyAttempts >= 5) {
      throw new UnauthorizedException('Maximum OTP verification attempts exceeded.');
    }
    if (proof.expiresAt && proof.expiresAt < new Date()) {
      throw new UnauthorizedException('Delivery OTP has expired.');
    }

    const candidateHash = hashDeliveryOtp(candidateOtp.trim(), proof.otpSalt || '');
    const a = Buffer.from(proof.otpHash || '', 'utf8');
    const b = Buffer.from(candidateHash, 'utf8');
    const matched = a.length === b.length && crypto.timingSafeEqual(a, b);

    if (!matched) {
      await this.prisma.deliveryProof.update({
        where: { id: proof.id },
        data: { verifyAttempts: { increment: 1 } },
      });
      throw new UnauthorizedException('Invalid delivery confirmation OTP.');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.deliveryProof.update({
        where: { id: proof.id },
        data: { verifiedAt: new Date() },
      });
      const assign = await tx.deliveryAssignment.update({
        where: { id: assignmentId },
        data: { assignmentStatus: 'Delivered', isActive: false },
        include: { shipment: true },
      });
      await tx.order.update({
        where: { id: assign.shipment.orderId },
        data: { status: 'Delivered', fulfillmentStatus: 'Delivered' },
      });
      return { verified: true, orderId: assign.shipment.orderId };
    });
  }

  async reportFailedDelivery(
    adminOrPartnerId: string,
    actorRole: string,
    assignmentId: string,
    dto: FailedDeliveryDto,
    actor?: { id: string; roles: string[] }
  ) {
    const assignment = await this.prisma.deliveryAssignment.findUnique({
      where: { id: assignmentId },
      include: { shipment: true, partner: { select: { contactPhone: true } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment not found.');
    if (actor) {
      await this.assertDeliveryPartnerOwnership(assignment, actor);
    }

    const nextOrderStatus =
      dto.resolutionAction === 'cancel_and_refund' ? 'Cancelled' : 'Delivery Failed';

    return this.prisma.$transaction(async (tx) => {
      const ex = await tx.deliveryException.create({
        data: {
          assignmentId,
          reasonCode: dto.reasonCode,
          resolutionAction: dto.resolutionAction,
          note: dto.note || null,
          requiresWarehouseInspection: true,
        },
      });
      await tx.deliveryAssignment.update({
        where: { id: assignmentId },
        data: { assignmentStatus: 'Failed', isActive: dto.resolutionAction === 'reschedule' },
      });
      await tx.order.update({
        where: { id: assignment.shipment.orderId },
        data: { status: nextOrderStatus, fulfillmentStatus: 'Failed' },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: assignment.shipment.orderId,
          fromStatus: 'Out for Delivery',
          toStatus: nextOrderStatus,
          actorUserId: adminOrPartnerId,
          actorRole,
          note: `${dto.reasonCode} (${dto.resolutionAction})`,
        },
      });
      return ex;
    });
  }
}
