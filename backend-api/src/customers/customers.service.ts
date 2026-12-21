import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { sanitizeText } from '../common/security.util';
import { verifyFirebaseIdToken } from '../auth/firebase-token.util';
import { DeleteAccountDto, UpdatePreferencesDto, UpdateProfileDto, UpsertAddressDto } from './dto/customer.dto';

const ACTIVE_NON_TERMINAL_ORDER_STATUSES = [
  'Pending',
  'Confirmed',
  'Preparing',
  'Packed',
  'Out for Delivery',
];

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        emailVerified: true,
        preference: true,
      },
    });
    if (!user) throw new NotFoundException('Customer not found.');
    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        fullName: dto.fullName ? sanitizeText(dto.fullName, 100) : undefined,
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        emailVerified: true,
      },
    });
  }

  async listAddresses(userId: string) {
    const addresses = await this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
    const activeWarehouses = await this.prisma.warehouse.findMany({ where: { isActive: true } });

    return addresses.map((addr) => {
      const matchedWh = activeWarehouses.find((w) => w.serviceablePincodes.includes(addr.postalCode));
      return {
        ...addr,
        serviceable: Boolean(matchedWh),
        warehouseCode: matchedWh?.code || null,
      };
    });
  }

  async addAddress(userId: string, dto: UpsertAddressDto) {
    if (dto.isDefault) {
      await this.prisma.address.updateMany({ where: { userId }, data: { isDefault: false } });
    }
    return this.prisma.address.create({
      data: {
        userId,
        labelType: dto.labelType,
        contactName: sanitizeText(dto.contactName, 100),
        phoneNumber: sanitizeText(dto.phoneNumber, 16),
        houseLine: sanitizeText(dto.houseLine, 120),
        streetLine: sanitizeText(dto.streetLine, 200),
        landmark: dto.landmark ? sanitizeText(dto.landmark, 120) : null,
        city: sanitizeText(dto.city, 80),
        state: sanitizeText(dto.state, 80),
        postalCode: dto.postalCode.trim(),
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        isDefault: Boolean(dto.isDefault),
      },
    });
  }

  async updateAddress(userId: string, addressId: string, dto: UpsertAddressDto) {
    const existing = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!existing) throw new NotFoundException('Address not found.');
    if (existing.userId !== userId) throw new ForbiddenException('Access denied.');

    if (dto.isDefault) {
      await this.prisma.address.updateMany({ where: { userId }, data: { isDefault: false } });
    }
    return this.prisma.address.update({
      where: { id: addressId },
      data: {
        labelType: dto.labelType,
        contactName: sanitizeText(dto.contactName, 100),
        phoneNumber: sanitizeText(dto.phoneNumber, 16),
        houseLine: sanitizeText(dto.houseLine, 120),
        streetLine: sanitizeText(dto.streetLine, 200),
        landmark: dto.landmark ? sanitizeText(dto.landmark, 120) : null,
        city: sanitizeText(dto.city, 80),
        state: sanitizeText(dto.state, 80),
        postalCode: dto.postalCode.trim(),
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        isDefault: Boolean(dto.isDefault),
      },
    });
  }

  async deleteAddress(userId: string, addressId: string) {
    const existing = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!existing) throw new NotFoundException('Address not found.');
    if (existing.userId !== userId) throw new ForbiddenException('Access denied.');
    const linkedOrders = await this.prisma.order.count({ where: { addressId } });
    if (linkedOrders > 0) {
      throw new ConflictException('Cannot delete an address linked to existing orders.');
    }
    await this.prisma.address.delete({ where: { id: addressId } });
    return { deleted: true, id: addressId };
  }

  async getPreferences(userId: string) {
    return this.prisma.customerPreference.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });
  }

  async updatePreferences(userId: string, dto: UpdatePreferencesDto) {
    return this.prisma.customerPreference.upsert({
      where: { userId },
      update: { ...dto },
      create: { userId, ...dto },
    });
  }

  async deleteAccount(userId: string, dto: DeleteAccountDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { userRoles: { include: { role: true } } },
    });
    if (!user || !user.isActive) {
      throw new NotFoundException('Customer account not found.');
    }

    const roles = user.userRoles.map((ur) => ur.role.code);
    const hasStaffRole = roles.some((r) => r !== 'customer');
    if (hasStaffRole) {
      throw new ForbiddenException(
        'Staff accounts must be deactivated by a Super Admin via RBAC management.'
      );
    }

    const firebaseToken = String(dto.firebaseIdToken || '').trim();
    if (firebaseToken) {
      let verified: { email?: string };
      try {
        verified = await verifyFirebaseIdToken(firebaseToken);
      } catch {
        throw new UnauthorizedException('Invalid or expired Firebase authentication token.');
      }
      if (!verified?.email || verified.email.toLowerCase() !== user.email.toLowerCase()) {
        throw new ForbiddenException('Firebase token does not match this customer account.');
      }
    } else {
      const passwordOk = await bcrypt.compare(String(dto.password || ''), user.passwordHash);
      if (!passwordOk) {
        throw new UnauthorizedException('Invalid account password.');
      }
    }

    const activeOrder = await this.prisma.order.findFirst({
      where: {
        userId,
        status: { in: ACTIVE_NON_TERMINAL_ORDER_STATUSES },
      },
      select: { id: true, orderNumber: true, status: true },
    });
    if (activeOrder) {
      throw new ConflictException(
        `Cannot delete account while order #${activeOrder.orderNumber} is ${activeOrder.status}.`
      );
    }

    const suffix = `${Date.now()}_${userId.slice(0, 8)}`;
    const redactedPhone = `+9100${String(Math.floor(10000000 + Math.random() * 89999999))}`;
    const wipedPasswordHash = await bcrypt.hash(`deleted_${suffix}_${Math.random()}`, 10);

    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.cart.deleteMany({ where: { userId } });
      await tx.householdInventory.deleteMany({ where: { userId } });
      await tx.shoppingList.deleteMany({ where: { userId } });
      await tx.mealPlan.deleteMany({ where: { userId } });
      await tx.productAlert.deleteMany({ where: { userId } });
      await tx.customerPreference.deleteMany({ where: { userId } });
      await tx.address.deleteMany({
        where: { userId, orders: { none: {} } },
      });
      await tx.address.updateMany({
        where: { userId },
        data: {
          contactName: 'Deleted User',
          phoneNumber: '+910000000000',
          houseLine: 'Redacted',
          streetLine: 'Redacted',
          landmark: null,
          latitude: null,
          longitude: null,
          isDefault: false,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: {
          fullName: 'Deleted Customer',
          email: `deleted_${suffix}@redacted.quickmart.local`,
          phoneE164: redactedPhone,
          passwordHash: wipedPasswordHash,
          emailVerified: false,
          isActive: false,
          legacyUid: null,
        },
      });
    });

    await this.auditService.log({
      actorUserId: userId,
      actorRole: 'customer',
      action: 'CUSTOMER_ACCOUNT_DELETED',
      entityType: 'User',
      entityId: userId,
      diff: { reason: dto.reason ? sanitizeText(dto.reason, 200) : 'Self-service deletion' },
    });

    return {
      deleted: true,
      anonymized: true,
      userId,
    };
  }
}
