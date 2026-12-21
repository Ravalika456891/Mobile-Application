import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { sanitizeText } from '../common/security.util';
import {
  ADMIN_MODULE_KEYS,
  ADMIN_ROLE_CODES,
  ADMIN_ROLE_LABELS,
  AdminRoleCode,
  DEFAULT_ROLE_MODULES,
  SUPER_ADMIN_LOCKED_MODULES,
  assertSuperAdminSelfProtection,
  resolveEffectiveAdminAccess,
  sanitizeRoleModulePermissions,
  validateStaffInput,
} from './rbac.util';

@Injectable()
export class StaffRbacService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) {}

  private async getRoleModulesMap(): Promise<Record<string, string[]>> {
    const roles = await this.prisma.role.findMany({
      where: { code: { in: [...ADMIN_ROLE_CODES] } },
      include: {
        permissions: { include: { permission: true } },
      },
    });

    const map: Record<string, string[]> = {};
    for (const role of roles) {
      const customMods = role.permissions
        .map((rp) => rp.permission)
        .filter((p) => p.resource === 'admin_module' && p.code.startsWith('module:'))
        .map((p) => p.code.slice('module:'.length));
      if (customMods.length > 0) {
        map[role.code] = customMods;
      }
    }
    return map;
  }

  async getMyAccess(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user || !user.isActive) {
      throw new ForbiddenException('Account is inactive or not found.');
    }

    const roles = user.userRoles.map((ur) => ur.role.code);
    const customMap = await this.getRoleModulesMap();
    const resolved = resolveEffectiveAdminAccess(roles, customMap);

    if (!resolved.authorized || !resolved.primaryRole) {
      throw new ForbiddenException('No authorized administrative role assigned to this account.');
    }

    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: resolved.primaryRole,
      roles,
      allowedModules: resolved.allowedModules,
    };
  }

  async listStaff() {
    const users = await this.prisma.user.findMany({
      where: {
        userRoles: {
          some: { role: { code: { in: [...ADMIN_ROLE_CODES] } } },
        },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        isActive: true,
        createdAt: true,
        userRoles: {
          select: { role: { select: { code: true, displayName: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return users.map((u) => {
      const resolved = resolveEffectiveAdminAccess(u.userRoles.map((ur) => ur.role.code));
      return {
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        phoneE164: u.phoneE164,
        isActive: u.isActive,
        role: resolved.primaryRole,
        roleLabel: resolved.primaryRole ? ADMIN_ROLE_LABELS[resolved.primaryRole] : 'Unauthorized',
        createdAt: u.createdAt,
      };
    });
  }

  async createStaff(
    actorUserId: string,
    actorRole: string,
    body: {
      fullName: string;
      email: string;
      phoneE164: string;
      password: string;
      roleCode: string;
    }
  ) {
    const check = validateStaffInput({
      fullName: body.fullName,
      email: body.email,
      phoneE164: body.phoneE164,
      password: body.password,
      roleCode: body.roleCode,
    });
    if (!check.valid) {
      throw new BadRequestException(check.reason);
    }

    const email = body.email.trim().toLowerCase();
    const phoneE164 = body.phoneE164.trim();
    const roleCode = body.roleCode.trim() as AdminRoleCode;

    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { phoneE164 }] },
    });
    if (existing) {
      throw new ConflictException('A user with this email or mobile number already exists.');
    }

    const passwordHash = await bcrypt.hash(body.password, 12);
    const roleRecord = await this.prisma.role.upsert({
      where: { code: roleCode },
      update: {},
      create: { code: roleCode, displayName: ADMIN_ROLE_LABELS[roleCode] },
    });

    const created = await this.prisma.user.create({
      data: {
        fullName: sanitizeText(body.fullName, 100),
        email,
        phoneE164,
        passwordHash,
        emailVerified: true,
        isActive: true,
        userRoles: { create: [{ roleId: roleRecord.id }] },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        isActive: true,
        createdAt: true,
      },
    });

    await this.auditService.log({
      actorUserId,
      actorRole,
      action: 'ADMIN_CREATE_STAFF',
      entityType: 'User',
      entityId: created.id,
      diff: { email: created.email, roleCode },
    });

    return {
      ...created,
      role: roleCode,
      roleLabel: ADMIN_ROLE_LABELS[roleCode],
    };
  }

  async updateStaff(
    actorUserId: string,
    actorRole: string,
    targetUserId: string,
    body: {
      fullName?: string;
      isActive?: boolean;
      roleCode?: string;
    }
  ) {
    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      include: { userRoles: { include: { role: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Staff account not found.');
    }

    const nextRoleCode = body.roleCode ? (body.roleCode.trim() as AdminRoleCode) : undefined;
    if (nextRoleCode && !ADMIN_ROLE_CODES.includes(nextRoleCode)) {
      throw new BadRequestException(`Invalid role '${body.roleCode}'.`);
    }

    const selfCheck = assertSuperAdminSelfProtection({
      actorUserId,
      targetUserId,
      nextIsActive: body.isActive,
      nextRoleCode,
    });
    if (!selfCheck.ok) {
      throw new BadRequestException(selfCheck.reason);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: targetUserId },
        data: {
          ...(body.fullName !== undefined ? { fullName: sanitizeText(body.fullName, 100) } : {}),
          ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
        },
        select: {
          id: true,
          fullName: true,
          email: true,
          phoneE164: true,
          isActive: true,
          createdAt: true,
        },
      });

      if (nextRoleCode) {
        const roleRecord = await tx.role.upsert({
          where: { code: nextRoleCode },
          update: {},
          create: { code: nextRoleCode, displayName: ADMIN_ROLE_LABELS[nextRoleCode] },
        });
        const adminRoleRows = await tx.role.findMany({
          where: { code: { in: [...ADMIN_ROLE_CODES] } },
          select: { id: true },
        });
        await tx.userRole.deleteMany({
          where: {
            userId: targetUserId,
            roleId: { in: adminRoleRows.map((r) => r.id) },
          },
        });
        await tx.userRole.create({
          data: { userId: targetUserId, roleId: roleRecord.id },
        });
      }

      if (body.isActive === false || nextRoleCode) {
        await tx.refreshToken.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return user;
    });

    const effectiveRole =
      nextRoleCode ||
      resolveEffectiveAdminAccess(existing.userRoles.map((ur) => ur.role.code)).primaryRole ||
      'customer_support';

    await this.auditService.log({
      actorUserId,
      actorRole,
      action: 'ADMIN_UPDATE_STAFF',
      entityType: 'User',
      entityId: targetUserId,
      diff: { isActive: body.isActive, nextRoleCode },
    });

    return {
      ...updated,
      role: effectiveRole,
      roleLabel: ADMIN_ROLE_LABELS[effectiveRole],
    };
  }

  async listRolesAndPermissions() {
    const customMap = await this.getRoleModulesMap();
    const roles = ADMIN_ROLE_CODES.map((code) => {
      const custom = customMap[code];
      const allowedModules = sanitizeRoleModulePermissions(
        code,
        custom && custom.length > 0 ? custom : DEFAULT_ROLE_MODULES[code]
      );
      return {
        code,
        displayName: ADMIN_ROLE_LABELS[code],
        allowedModules,
        lockedModules: code === 'super_admin' ? [...SUPER_ADMIN_LOCKED_MODULES] : ['dashboard'],
      };
    });

    return {
      roles,
      modules: [...ADMIN_MODULE_KEYS],
    };
  }

  async updateRolePermissions(
    actorUserId: string,
    actorRole: string,
    roleCodeParam: string,
    requestedModules: string[]
  ) {
    const roleCode = roleCodeParam.trim() as AdminRoleCode;
    if (!ADMIN_ROLE_CODES.includes(roleCode)) {
      throw new BadRequestException(`Unknown administrative role: ${roleCodeParam}`);
    }

    const sanitizedModules = sanitizeRoleModulePermissions(roleCode, requestedModules);

    await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.upsert({
        where: { code: roleCode },
        update: { displayName: ADMIN_ROLE_LABELS[roleCode] },
        create: { code: roleCode, displayName: ADMIN_ROLE_LABELS[roleCode] },
      });

      const permissionIds: string[] = [];
      for (const modKey of sanitizedModules) {
        const permCode = `module:${modKey}`;
        const perm = await tx.permission.upsert({
          where: { code: permCode },
          update: { resource: 'admin_module', action: 'access' },
          create: { code: permCode, resource: 'admin_module', action: 'access' },
        });
        permissionIds.push(perm.id);
      }

      const existingModulePerms = await tx.permission.findMany({
        where: { resource: 'admin_module' },
        select: { id: true },
      });
      await tx.rolePermission.deleteMany({
        where: {
          roleId: role.id,
          permissionId: { in: existingModulePerms.map((p) => p.id) },
        },
      });

      if (permissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
        });
      }
    });

    await this.auditService.log({
      actorUserId,
      actorRole,
      action: 'ADMIN_UPDATE_ROLE_PERMISSIONS',
      entityType: 'Role',
      entityId: roleCode,
      diff: { allowedModules: sanitizedModules },
    });

    return {
      code: roleCode,
      displayName: ADMIN_ROLE_LABELS[roleCode],
      allowedModules: sanitizedModules,
      lockedModules: roleCode === 'super_admin' ? [...SUPER_ADMIN_LOCKED_MODULES] : ['dashboard'],
    };
  }
}
