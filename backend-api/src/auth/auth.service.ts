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
  ChangePasswordDto,
  FirebaseExchangeDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailOtpDto,
} from './dto/auth.dto';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
const EMAIL_OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const EMAIL_OTP_MAX_ATTEMPTS = 5;
const DUMMY_TIMING_HASH = bcrypt.hashSync('quickmart_dummy_timing_pad_only', 12);

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    @Optional() private readonly notifications?: NotificationsService
  ) {}

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private hashOtpCode(userId: string, purpose: string, code: string): string {
    return crypto
      .createHmac('sha256', resolveJwtAccessSecret())
      .update(`${userId}:${purpose}:${code}`)
      .digest('hex');
  }

  private timingSafeHexEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  private async getActiveLockout(key: string): Promise<{ retryAfterMs: number } | null> {
    const row = await this.prisma.loginThrottle.findUnique({ where: { key } });
    if (!row?.lockedUntil) return null;
    const retryAfterMs = row.lockedUntil.getTime() - Date.now();
    return retryAfterMs > 0 ? { retryAfterMs } : null;
  }

  private async recordFailedLoginAttempt(key: string): Promise<{ failedCount: number; locked: boolean }> {
    const now = new Date();
    const existing = await this.prisma.loginThrottle.findUnique({ where: { key } });
    const windowExpired = existing?.lockedUntil ? existing.lockedUntil.getTime() <= now.getTime() : false;
    const nextCount = (windowExpired ? 0 : existing?.failedCount || 0) + 1;
    const lockedUntil =
      nextCount >= MAX_FAILED_LOGIN_ATTEMPTS
        ? new Date(now.getTime() + LOGIN_LOCKOUT_WINDOW_MS)
        : null;
    await this.prisma.loginThrottle.upsert({
      where: { key },
      update: { failedCount: nextCount, lockedUntil },
      create: { key, failedCount: nextCount, lockedUntil },
    });
    return { failedCount: nextCount, locked: Boolean(lockedUntil) };
  }

  private async clearLoginThrottle(key: string): Promise<void> {
    await this.prisma.loginThrottle.deleteMany({ where: { key } });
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
    const activeLockout = await this.getActiveLockout(email);
    if (activeLockout) {
      await this.auditService.log({
        actorUserId: undefined,
        actorRole: 'anonymous',
        action: 'AUTH_LOGIN_LOCKED',
        entityType: 'User',
        entityId: email,
        diff: { retryAfterMs: activeLockout.retryAfterMs },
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
      const { failedCount, locked } = await this.recordFailedLoginAttempt(email);
      await this.auditService.log({
        actorUserId: user?.id,
        actorRole: 'anonymous',
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user?.id || email,
        diff: {
          reason: !user ? 'unknown_account' : 'inactive_account',
          failedAttempts: failedCount,
        },
      });
      if (locked) {
        throw new HttpException(
          'Too many failed sign-in attempts. Please try again in 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      throw new UnauthorizedException('Invalid email or password.');
    }

    const matches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!matches) {
      const { failedCount, locked } = await this.recordFailedLoginAttempt(email);
      await this.auditService.log({
        actorUserId: user.id,
        actorRole: user.userRoles[0]?.role?.code || 'customer',
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        diff: { reason: 'invalid_password', failedAttempts: failedCount },
      });
      if (locked) {
        throw new HttpException(
          'Too many failed sign-in attempts. Please try again in 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      throw new UnauthorizedException('Invalid email or password.');
    }

    await this.clearLoginThrottle(email);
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
      const now = new Date();
      rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = this.hashToken(rawToken);
      const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

      await this.prisma.$transaction(async (tx) => {
        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, consumedAt: null },
          data: { consumedAt: now },
        });
        await tx.passwordResetToken.create({
          data: { userId: user.id, tokenHash, expiresAt },
        });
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
          templateData: { customerName: user.fullName, resetToken: rawToken },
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
    const now = new Date();
    const stored = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, email: true, isActive: true } } },
    });
    if (!stored || stored.consumedAt || stored.expiresAt < now || !stored.user.isActive) {
      throw new BadRequestException(
        'Password reset link or code is invalid or expired. Please request a new one.'
      );
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.$transaction(async (tx) => {
      // Atomic single-use consume prevents concurrent reuse
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: stored.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count === 0) {
        throw new BadRequestException(
          'Password reset link or code is invalid or expired. Please request a new one.'
        );
      }
      await tx.user.update({
        where: { id: stored.userId },
        data: { passwordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.loginThrottle.deleteMany({ where: { key: stored.user.email } });
    });

    await this.auditService.log({
      actorUserId: stored.userId,
      actorRole: 'customer',
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: stored.userId,
    });

    this.notifications
      ?.dispatchEventNotification({
        userId: stored.userId,
        recipientEmail: stored.user.email,
        channelType: 'transactional',
        category: 'auth',
        eventType: 'password_changed',
        title: 'Account Credentials Updated',
        body: 'Your QuickMart sign-in credentials were reset and previous sessions were signed out.',
        dedupeKey: `pw_changed_reset_${stored.id}`,
        emailTemplate: 'password_changed',
        templateData: { changeMethod: 'reset using a single-use recovery code' },
      })
      .catch(() => {});

    return {
      reset: true,
      message: 'Your password has been updated. Please log in with your new password.',
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account not found or inactive.');
    }

    const matches = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!matches) {
      throw new BadRequestException('Current password is incorrect.');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must be different from your current password.');
    }
    const pwCheck = validateStrongPassword(dto.newPassword);
    if (!pwCheck.valid) {
      throw new BadRequestException(pwCheck.reason);
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    await this.auditService.log({
      actorUserId: user.id,
      actorRole: 'customer',
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
    });

    this.notifications
      ?.dispatchEventNotification({
        userId: user.id,
        recipientEmail: user.email,
        channelType: 'transactional',
        category: 'auth',
        eventType: 'password_changed',
        title: 'Account Credentials Updated',
        body: 'Your QuickMart sign-in credentials were updated and previous sessions were signed out.',
        dedupeKey: `pw_changed_${user.id}_${Math.floor(Date.now() / 60000)}`,
        emailTemplate: 'password_changed',
        templateData: { changeMethod: 'changed from your account settings' },
      })
      .catch(() => {});

    return {
      changed: true,
      message: 'Your password has been changed. Please sign in again on all devices.',
    };
  }

  async sendEmailVerificationOtp(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, email: true, emailVerified: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account not found or inactive.');
    }
    if (user.emailVerified) {
      return { sent: false, alreadyVerified: true, message: 'Your email is already verified.' };
    }

    const now = new Date();
    const recent = await this.prisma.verificationOtp.findFirst({
      where: {
        userId: user.id,
        purpose: 'email_verification',
        createdAt: { gte: new Date(now.getTime() - EMAIL_OTP_RESEND_COOLDOWN_MS) },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (recent) {
      const waitSeconds = Math.max(
        1,
        Math.ceil((recent.createdAt.getTime() + EMAIL_OTP_RESEND_COOLDOWN_MS - now.getTime()) / 1000)
      );
      throw new HttpException(
        `Please wait ${waitSeconds} seconds before requesting another verification code.`,
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const codeHash = this.hashOtpCode(user.id, 'email_verification', otpCode);
    const expiresAt = new Date(now.getTime() + EMAIL_OTP_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.verificationOtp.updateMany({
        where: { userId: user.id, purpose: 'email_verification', consumedAt: null },
        data: { consumedAt: now },
      });
      await tx.verificationOtp.create({
        data: {
          userId: user.id,
          email: user.email,
          purpose: 'email_verification',
          codeHash,
          maxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
          expiresAt,
        },
      });
    });

    await this.auditService.log({
      actorUserId: user.id,
      actorRole: 'customer',
      action: 'AUTH_EMAIL_OTP_SENT',
      entityType: 'User',
      entityId: user.id,
    });

    this.notifications
      ?.dispatchEventNotification({
        userId: user.id,
        recipientEmail: user.email,
        channelType: 'transactional',
        category: 'auth',
        eventType: 'email_verification',
        title: 'Email Verification Requested',
        body: 'A single-use verification code was sent to your registered email address.',
        dedupeKey: `email_otp_${user.id}_${Math.floor(Date.now() / 60000)}`,
        emailTemplate: 'email_verification',
        templateData: { customerName: user.fullName, otpCode },
      })
      .catch(() => {});

    return {
      sent: true,
      expiresInSeconds: Math.floor(EMAIL_OTP_TTL_MS / 1000),
      message: 'A 6-digit verification code has been sent to your registered email address.',
      ...(process.env.NODE_ENV !== 'production' && resolveAppEnv(process.env) === 'development'
        ? { devOtp: otpCode }
        : {}),
    };
  }

  async verifyEmailOtp(userId: string, dto: VerifyEmailOtpDto) {
    const now = new Date();
    const record = await this.prisma.verificationOtp.findFirst({
      where: { userId, purpose: 'email_verification', consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!record || record.expiresAt < now || record.attempts >= record.maxAttempts) {
      throw new BadRequestException(
        'Verification code is invalid or expired. Please request a new code.'
      );
    }

    const expectedHash = this.hashOtpCode(userId, 'email_verification', dto.otp.trim());
    if (!this.timingSafeHexEqual(record.codeHash, expectedHash)) {
      await this.prisma.verificationOtp.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException(
        'Verification code is invalid or expired. Please request a new code.'
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.verificationOtp.updateMany({
        where: { id: record.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count === 0) {
        throw new BadRequestException(
          'Verification code is invalid or expired. Please request a new code.'
        );
      }
      await tx.user.update({
        where: { id: userId },
        data: { emailVerified: true },
      });
    });

    await this.auditService.log({
      actorUserId: userId,
      actorRole: 'customer',
      action: 'AUTH_EMAIL_VERIFIED',
      entityType: 'User',
      entityId: userId,
    });

    return {
      verified: true,
      message: 'Your email address has been verified.',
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
