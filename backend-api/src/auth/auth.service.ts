import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { sanitizeText, validateStrongPassword } from '../common/security.util';
import { resolveAppEnv } from '../common/env-safety.util';
import { resolveJwtAccessSecret } from '../common/jwt-secret.util';
import { resolveEffectiveAdminAccess } from '../admin/rbac.util';
import { FirebaseCertFetchError, verifyFirebaseIdToken } from './firebase-token.util';
import {
  FirebaseExchangeDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto/auth.dto';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const DUMMY_TIMING_HASH = bcrypt.hashSync('quickmart_dummy_timing_pad_only', 12);

@Injectable()
export class AuthService {
  private readonly failedAttempts = new Map<string, { count: number; lockedUntil: number }>();
  private readonly passwordResetTokens = new Map<
    string,
    { userId: string; email: string; expiresAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    @Optional() private readonly notifications?: NotificationsService
  ) {}

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private async issueTokens(user: {
    id: string;
    email: string;
    fullName: string;
    roles: string[];
    portal?: 'customer' | 'admin';
  }) {
    const payload = {
      sub: user.id,
      email: user.email,
      fullName: user.fullName,
      roles: user.roles,
      ...(user.portal ? { portal: user.portal } : {}),
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: resolveJwtAccessSecret(),
      expiresIn: (process.env.JWT_ACCESS_EXPIRES_IN || '15m') as any,
    });

    const rawRefresh = crypto.randomBytes(48).toString('hex');
    const days = Number(process.env.JWT_REFRESH_EXPIRES_DAYS || 30);
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(rawRefresh),
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken: rawRefresh,
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    };
  }

  async register(dto: RegisterDto) {
    const pwCheck = validateStrongPassword(dto.password);
    if (!pwCheck.valid) {
      throw new BadRequestException(pwCheck.reason);
    }

    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { phoneE164: dto.phoneE164.trim() }] },
    });
    if (existing) {
      throw new ConflictException('An account with this email or mobile number already exists.');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    // Public signup is strictly locked to the 'customer' role; staff roles require admin provisioning
    const customerRole = await this.prisma.role.upsert({
      where: { code: 'customer' },
      update: {},
      create: { code: 'customer', displayName: 'Customer' },
    });

    const created = await this.prisma.user.create({
      data: {
        fullName: sanitizeText(dto.fullName, 100),
        email,
        phoneE164: dto.phoneE164.trim(),
        passwordHash,
        userRoles: { create: [{ roleId: customerRole.id }] },
        preference: { create: {} },
      },
    });

    const tokens = await this.issueTokens({
      id: created.id,
      email: created.email,
      fullName: created.fullName,
      roles: ['customer'],
      portal: 'customer',
    });

    await this.auditService.log({
      actorUserId: created.id,
      actorRole: 'customer',
      action: 'AUTH_REGISTER',
      entityType: 'User',
      entityId: created.id,
    });

    this.notifications
      ?.dispatchEventNotification({
        userId: created.id,
        recipientEmail: created.email,
        channelType: 'transactional',
        category: 'auth',
        eventType: 'welcome',
        title: 'Welcome to QuickMart!',
        body: `Hi ${created.fullName}, your QuickMart account is ready.`,
        dedupeKey: `welcome_${created.id}`,
        emailTemplate: 'welcome',
        templateData: { customerName: created.fullName },
      })
      .catch(() => {});

    return {
      portal: 'customer' as const,
      user: {
        id: created.id,
        fullName: created.fullName,
        email: created.email,
        phoneE164: created.phoneE164,
        emailVerified: created.emailVerified,
        roles: ['customer'],
      },
      ...tokens,
    };
  }

  async login(dto: LoginDto, portal?: 'customer' | 'admin') {
    const email = dto.email.trim().toLowerCase();
    const now = Date.now();
    const tracker = this.failedAttempts.get(email);
    if (tracker && tracker.lockedUntil > now) {
      await this.auditService.log({
        actorUserId: undefined,
        actorRole: 'anonymous',
        action: 'AUTH_LOGIN_LOCKED',
        entityType: 'User',
        entityId: email,
        diff: { email, retryAfterMs: tracker.lockedUntil - now },
      });
      throw new HttpException(
        'Too many failed sign-in attempts. Please try again in 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      // Constant-time timing padding to prevent email enumeration
      await bcrypt.compare(dto.password, DUMMY_TIMING_HASH);
      const isActiveWindow = tracker && (tracker.lockedUntil === 0 || tracker.lockedUntil > now);
      const nextCount = (isActiveWindow ? tracker.count : 0) + 1;
      const lockedUntil = nextCount >= MAX_FAILED_LOGIN_ATTEMPTS ? now + LOGIN_LOCKOUT_WINDOW_MS : 0;
      this.failedAttempts.set(email, { count: nextCount, lockedUntil });
      await this.auditService.log({
        actorUserId: user?.id,
        actorRole: 'anonymous',
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user?.id || email,
        diff: {
          email,
          reason: !user ? 'unknown_account' : 'inactive_account',
          failedAttempts: nextCount,
        },
      });
      if (lockedUntil > now) {
        throw new HttpException(
          'Too many failed sign-in attempts. Please try again in 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      throw new UnauthorizedException('Invalid email or password.');
    }

    const matches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!matches) {
      const isActiveWindow = tracker && (tracker.lockedUntil === 0 || tracker.lockedUntil > now);
      const nextCount = (isActiveWindow ? tracker.count : 0) + 1;
      const lockedUntil = nextCount >= MAX_FAILED_LOGIN_ATTEMPTS ? now + LOGIN_LOCKOUT_WINDOW_MS : 0;
      this.failedAttempts.set(email, { count: nextCount, lockedUntil });
      await this.auditService.log({
        actorUserId: user.id,
        actorRole: user.userRoles[0]?.role?.code || 'customer',
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        diff: { email, reason: 'invalid_password', failedAttempts: nextCount },
      });
      if (lockedUntil > now) {
        throw new HttpException(
          'Too many failed sign-in attempts. Please try again in 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      throw new UnauthorizedException('Invalid email or password.');
    }

    this.failedAttempts.delete(email);
    const roles = user.userRoles.map((ur) => ur.role.code);
    const effectiveRoles = roles.length > 0 ? roles : ['customer'];
    const customModulesByRole: Record<string, string[]> = {};
    for (const ur of user.userRoles) {
      const mods = (ur.role.permissions || [])
        .map((rp) => rp.permission)
        .filter((p) => p?.resource === 'admin_module' && p.code.startsWith('module:'))
        .map((p) => p.code.slice('module:'.length));
      if (mods.length > 0) {
        customModulesByRole[ur.role.code] = mods;
      }
    }
    const adminAccess = resolveEffectiveAdminAccess(effectiveRoles, customModulesByRole);

    if (portal === 'admin' && !adminAccess.authorized) {
      await this.auditService.log({
        actorUserId: user.id,
        actorRole: effectiveRoles[0] || 'customer',
        action: 'AUTH_ADMIN_LOGIN_DENIED',
        entityType: 'User',
        entityId: user.id,
        diff: { email, roles: effectiveRoles },
      });
      throw new ForbiddenException(
        'Administrative privileges are required to sign in to the Admin Portal.'
      );
    }

    if (portal === 'customer' && adminAccess.authorized) {
      await this.auditService.log({
        actorUserId: user.id,
        actorRole: effectiveRoles[0] || 'admin',
        action: 'AUTH_CUSTOMER_LOGIN_DENIED_STAFF',
        entityType: 'User',
        entityId: user.id,
        diff: { email, roles: effectiveRoles },
      });
      throw new ForbiddenException(
        'Staff and administrative accounts must sign in through the separate Admin Portal.'
      );
    }

    const issuedPortal: 'customer' | 'admin' =
      portal || (adminAccess.authorized ? 'admin' : 'customer');

    const tokens = await this.issueTokens({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roles: effectiveRoles,
      portal: issuedPortal,
    });

    await this.auditService.log({
      actorUserId: user.id,
      actorRole: effectiveRoles[0] || 'customer',
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'User',
      entityId: user.id,
      diff: { email, portal: issuedPortal },
    });

    return {
      portal: issuedPortal,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phoneE164: user.phoneE164,
        emailVerified: user.emailVerified,
        roles: effectiveRoles,
        allowedModules: adminAccess.authorized ? adminAccess.allowedModules : [],
      },
      ...tokens,
    };
  }

  async refresh(rawToken: string) {
    const tokenHash = this.hashToken(rawToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: { include: { userRoles: { include: { role: true } } } },
      },
    });

    if (!stored || stored.revokedAt || stored.expiresAt < new Date() || !stored.user.isActive) {
      // If a revoked refresh token is reused, revoke all active tokens for that user
      if (stored?.revokedAt) {
        await this.prisma.refreshToken.updateMany({
          where: { userId: stored.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      throw new UnauthorizedException('Refresh token is invalid or expired.');
    }

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const roles = stored.user.userRoles.map((ur) => ur.role.code);
    const resolvedRoles = roles.length > 0 ? roles : ['customer'];
    const hasStaffRole = resolvedRoles.some(
      (r) => r !== 'customer' && r !== 'delivery_partner'
    );
    return this.issueTokens({
      id: stored.user.id,
      email: stored.user.email,
      fullName: stored.user.fullName,
      roles: resolvedRoles,
      portal: hasStaffRole ? 'admin' : 'customer',
    });
  }

  async logout(userId: string, rawRefreshToken?: string) {
    if (rawRefreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: { userId, tokenHash: this.hashToken(rawRefreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } else {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { loggedOut: true };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        emailVerified: true,
        createdAt: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
                permissions: {
                  select: {
                    permission: { select: { code: true, resource: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!user) throw new UnauthorizedException('Account not found.');
    const roles = user.userRoles.map((ur) => ur.role.code);
    const customModulesByRole: Record<string, string[]> = {};
    for (const ur of user.userRoles) {
      const mods = (ur.role.permissions || [])
        .map((rp) => rp.permission)
        .filter((p) => p?.resource === 'admin_module' && p.code.startsWith('module:'))
        .map((p) => p.code.slice('module:'.length));
      if (mods.length > 0) {
        customModulesByRole[ur.role.code] = mods;
      }
    }
    const adminAccess = resolveEffectiveAdminAccess(roles, customModulesByRole);
    return {
      ...user,
      roles,
      allowedModules: adminAccess.authorized ? adminAccess.allowedModules : [],
      userRoles: undefined,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    let rawToken: string | undefined;

    if (user && user.isActive) {
      rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = this.hashToken(rawToken);
      this.passwordResetTokens.set(tokenHash, {
        userId: user.id,
        email,
        expiresAt: Date.now() + PASSWORD_RESET_TTL_MS,
      });

      await this.auditService.log({
        actorUserId: user.id,
        actorRole: 'customer',
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user.id,
      });

      this.notifications
        ?.dispatchEventNotification({
          userId: user.id,
          recipientEmail: user.email,
          channelType: 'transactional',
          category: 'auth',
          eventType: 'password_reset',
          title: 'Account Security Update',
          body: 'A single-use account recovery request was recorded for your QuickMart account.',
          dedupeKey: `pw_reset_${user.id}_${Math.floor(Date.now() / 60000)}`,
          emailTemplate: 'password_reset',
          templateData: { customerName: user.fullName },
        })
        .catch(() => {});
    }

    return {
      requested: true,
      message: 'If an account exists for this email, password reset instructions have been sent.',
      ...(process.env.NODE_ENV !== 'production' &&
      resolveAppEnv(process.env) === 'development' &&
      rawToken
        ? { devResetToken: rawToken }
        : {}),
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const pwCheck = validateStrongPassword(dto.newPassword);
    if (!pwCheck.valid) {
      throw new BadRequestException(pwCheck.reason);
    }

    const tokenHash = this.hashToken(dto.token.trim());
    const entry = this.passwordResetTokens.get(tokenHash);
    if (!entry || entry.expiresAt < Date.now()) {
      if (entry) this.passwordResetTokens.delete(tokenHash);
      throw new BadRequestException(
        'Password reset link or code is invalid or expired. Please request a new one.'
      );
    }

    this.passwordResetTokens.delete(tokenHash);
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);

    await this.prisma.user.update({
      where: { id: entry.userId },
      data: { passwordHash },
    });

    await this.prisma.refreshToken.updateMany({
      where: { userId: entry.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    this.failedAttempts.delete(entry.email);

    await this.auditService.log({
      actorUserId: entry.userId,
      actorRole: 'customer',
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: entry.userId,
    });

    return {
      reset: true,
      message: 'Your password has been updated. Please log in with your new password.',
    };
  }

  async exchangeFirebaseIdToken(dto: FirebaseExchangeDto) {
    let verified: Awaited<ReturnType<typeof verifyFirebaseIdToken>>;
    try {
      verified = await verifyFirebaseIdToken(dto.idToken);
    } catch (err) {
      if (err instanceof FirebaseCertFetchError) {
        throw new ServiceUnavailableException(
          'Unable to reach authentication key service right now. Please retry.'
        );
      }
      throw new UnauthorizedException(
        'Invalid or expired authentication session. Please log in again.'
      );
    }

    if (verified.isAdminClaim) {
      throw new ForbiddenException('Administrative accounts must use the separate Admin Portal.');
    }

    const orConditions: any[] = [{ legacyUid: verified.uid }];
    if (verified.email) {
      orConditions.push({ email: verified.email });
    }

    let user = await this.prisma.user.findFirst({
      where: { OR: orConditions },
      include: {
        userRoles: { include: { role: true } },
      },
    });

    if (user) {
      if (!user.isActive) {
        throw new UnauthorizedException('Your customer account is inactive.');
      }
      const existingRoles = user.userRoles.map((ur) => ur.role.code);
      if (existingRoles.some((r) => r !== 'customer' && r !== 'user')) {
        throw new ForbiddenException(
          'Administrative accounts must sign in through the separate Admin Portal.'
        );
      }
      if (!user.legacyUid) {
        user = await this.prisma.user
          .update({
            where: { id: user.id },
            data: { legacyUid: verified.uid, emailVerified: user.emailVerified || verified.emailVerified },
            include: { userRoles: { include: { role: true } } },
          })
          .catch(() => user!);
      }
    } else {
      const customerRole = await this.prisma.role.upsert({
        where: { code: 'customer' },
        update: {},
        create: { code: 'customer', displayName: 'Customer' },
      });

      const resolvedEmail = verified.email || `${verified.uid}@firebase.quickmart.local`;
      const fallbackName = sanitizeText(
        dto.fullName || verified.fullName || resolvedEmail.split('@')[0] || 'QuickMart Customer',
        100
      );
      const rawDigits = String(dto.phoneNumber || verified.phoneNumber || '').replace(/\D/g, '');
      const tenDigits =
        rawDigits.length === 12 && rawDigits.startsWith('91')
          ? rawDigits.slice(2)
          : rawDigits.slice(-10);

      let phoneE164 = /^[6-9]\d{9}$/.test(tenDigits) ? `+91${tenDigits}` : '';
      if (phoneE164) {
        const phoneInUse = await this.prisma.user.findUnique({ where: { phoneE164 } });
        if (phoneInUse) phoneE164 = '';
      }
      if (!phoneE164) {
        phoneE164 = `+9100${String(Math.floor(10000000 + Math.random() * 89999999))}`;
      }

      const randomSecretHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      user = await this.prisma.user.create({
        data: {
          legacyUid: verified.uid,
          fullName: fallbackName.length >= 2 ? fallbackName : 'QuickMart Customer',
          email: resolvedEmail,
          phoneE164,
          passwordHash: randomSecretHash,
          emailVerified: verified.emailVerified,
          userRoles: { create: [{ roleId: customerRole.id }] },
        },
        include: { userRoles: { include: { role: true } } },
      });
    }

    const roles = user.userRoles.map((ur) => ur.role.code);
    const resolvedRoles = roles.length > 0 ? roles : ['customer'];
    const tokens = await this.issueTokens({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roles: resolvedRoles,
      portal: 'customer',
    });

    await this.auditService.log({
      actorUserId: user.id,
      actorRole: 'customer',
      action: 'AUTH_FIREBASE_EXCHANGE',
      entityType: 'User',
      entityId: user.id,
    });

    return {
      portal: 'customer' as const,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phoneE164: user.phoneE164,
        emailVerified: user.emailVerified,
        roles: resolvedRoles,
      },
      ...tokens,
    };
  }
}
