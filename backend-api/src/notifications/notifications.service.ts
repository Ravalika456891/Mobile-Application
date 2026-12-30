import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { canDispatchNotification } from '../operations/operations.util';
import { QuickMartEmailTemplateKey, renderQuickMartEmail } from './email-templates.util';

export interface NotificationDispatchInput {
  userId?: string | null;
  recipientEmail?: string | null;
  channelType: 'transactional' | 'promotional';
  category: 'order' | 'delivery' | 'payment' | 'refund' | 'alert' | 'promo' | 'support' | 'auth' | 'admin';
  eventType: string;
  title: string;
  body: string;
  dedupeKey: string;
  emailTemplate?: QuickMartEmailTemplateKey;
  templateData?: Record<string, unknown>;
  orderId?: string | null;
  productId?: string | null;
  targetScreen?: 'order' | 'product' | 'alerts' | 'kitchen' | 'lists';
}

export interface SmtpConfigStatus {
  configured: boolean;
  autoSendEnabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  hasUser: boolean;
  hasPass: boolean;
  hasFrom: boolean;
  hasAdminEmail: boolean;
  allowlistConfigured: boolean;
  allowlistCount: number;
  transportInstalled: boolean;
}

export function parseSmtpAllowlist(raw: string | undefined): Set<string> {
  return new Set(
    String(raw || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Fail-closed server-side recipient allowlist check.
 * - Whenever SMTP_RECIPIENT_ALLOWLIST is configured, only exact matches are permitted.
 * - In staging with SMTP_AUTO_SEND_ENABLED=true, an empty allowlist fails closed.
 */
export function evaluateSmtpRecipientAllowlist(
  recipientEmail: string,
  env: NodeJS.ProcessEnv = process.env
): { allowed: boolean; status: string } {
  const normalized = String(recipientEmail || '').trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) {
    return { allowed: false, status: 'skipped_no_recipient' };
  }
  const allowlist = parseSmtpAllowlist(env.SMTP_RECIPIENT_ALLOWLIST);
  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  const autoSend = String(env.SMTP_AUTO_SEND_ENABLED || 'false').trim().toLowerCase() === 'true';

  if (allowlist.size > 0) {
    return allowlist.has(normalized)
      ? { allowed: true, status: 'allowed' }
      : { allowed: false, status: 'blocked_by_allowlist' };
  }
  if (appEnv === 'staging' && autoSend) {
    return { allowed: false, status: 'blocked_allowlist_required_in_staging' };
  }
  return { allowed: true, status: 'allowed' };
}

export interface SmtpErrorClassification {
  category: 'transient' | 'permanent' | 'ambiguous';
  code: string;
}

const TRANSIENT_CODES = new Set(['ECONNECTION', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ESOCKET']);
const PERMANENT_CODES = new Set(['EAUTH', 'EENVELOPE', 'EMESSAGE', 'ESTREAM']);

/**
 * Classifies SMTP errors so retries only happen on clearly temporary failures.
 * Ambiguous failures (e.g., timeout during DATA / message acceptance) are never blindly resent.
 */
export function classifySmtpError(err: any): SmtpErrorClassification {
  const code = String(err?.code || 'SMTP_ERROR').toUpperCase();
  const responseCode = typeof err?.responseCode === 'number' ? err.responseCode : 0;
  const command = String(err?.command || '').toUpperCase();

  if (responseCode >= 500 || PERMANENT_CODES.has(code)) {
    return { category: 'permanent', code };
  }
  if (command === 'DATA' || (code === 'ETIMEDOUT' && command !== 'CONN' && command !== 'EHLO')) {
    return { category: 'ambiguous', code };
  }
  if ((responseCode >= 400 && responseCode < 500) || TRANSIENT_CODES.has(code)) {
    return { category: 'transient', code };
  }
  return { category: 'ambiguous', code };
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService
  ) {}

  getSmtpStatus(): SmtpConfigStatus {
    const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = String(process.env.SMTP_SECURE || 'false').trim().toLowerCase() === 'true';
    const user = String(process.env.SMTP_USER || '').trim();
    const pass = String(process.env.SMTP_PASS || '').trim();
    const from = String(process.env.SMTP_FROM || '').trim();
    const adminEmail = String(process.env.ADMIN_EMAIL || '').trim();
    const autoSendEnabled = String(process.env.SMTP_AUTO_SEND_ENABLED || 'false').trim().toLowerCase() === 'true';
    const allowlist = parseSmtpAllowlist(process.env.SMTP_RECIPIENT_ALLOWLIST);

    let transportInstalled = false;
    try {
      require.resolve('nodemailer');
      transportInstalled = true;
    } catch {
      transportInstalled = false;
    }

    return {
      configured: Boolean(host && port > 0 && user && pass && from),
      autoSendEnabled,
      host,
      port,
      secure,
      hasUser: Boolean(user),
      hasPass: Boolean(pass),
      hasFrom: Boolean(from),
      hasAdminEmail: Boolean(adminEmail),
      allowlistConfigured: allowlist.size > 0,
      allowlistCount: allowlist.size,
      transportInstalled,
    };
  }

  private async ensureCampaignForEvent(input: {
    channelType: 'transactional' | 'promotional';
    category: string;
    title: string;
    bodyTemplate: string;
  }) {
    const existing = await this.prisma.notificationCampaign.findFirst({
      where: {
        channelType: input.channelType,
        category: input.category,
        title: input.title,
      },
    });
    if (existing) return existing;
    return this.prisma.notificationCampaign.create({
      data: {
        channelType: input.channelType,
        category: input.category,
        title: input.title,
        bodyTemplate: input.bodyTemplate,
        status: 'active',
      },
    });
  }

  /**
   * Non-blocking event dispatcher for both in-app notification feed (NotificationEvent)
   * and SMTP email delivery logs. Never throws to interrupt valid customer orders or auth flows.
   */
  async dispatchEventNotification(input: NotificationDispatchInput): Promise<{
    status: string;
    emailStatus: string;
    deduped: boolean;
  }> {
    try {
      const existingEvent = await this.prisma.notificationEvent.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existingEvent) {
        return { status: 'deduped', emailStatus: 'deduped', deduped: true };
      }
      if (!input.userId && input.emailTemplate) {
        const existingSystemLog = await this.prisma.systemEvent.findFirst({
          where: {
            category: 'notification',
            metaJson: { path: ['dedupeKey'], equals: input.dedupeKey },
          },
          select: { id: true },
        });
        if (existingSystemLog) {
          return { status: 'deduped', emailStatus: 'deduped', deduped: true };
        }
      }

      let promotionalOptIn = true;
      if (input.userId && input.channelType === 'promotional') {
        const pref = await this.prisma.customerPreference.findUnique({
          where: { userId: input.userId },
          select: { promotionalNotifications: true },
        });
        promotionalOptIn = Boolean(pref?.promotionalNotifications);
      }

      const policy = canDispatchNotification({
        channelType: input.channelType,
        promotionalOptIn,
        dedupeKey: input.dedupeKey,
        alreadySentDedupeKeys: new Set<string>(),
        body: input.body,
      });

      const campaign = await this.ensureCampaignForEvent({
        channelType: input.channelType,
        category: input.category,
        title: input.title,
        bodyTemplate: input.body,
      });

      if (input.userId) {
        await this.prisma.notificationEvent.create({
          data: {
            campaignId: campaign.id,
            userId: input.userId,
            dedupeKey: input.dedupeKey,
            status: policy.send ? 'queued' : policy.status,
          },
          
        });
      }

      let emailStatus = policy.send ? 'skipped_no_template' : policy.status;
      let smtpMessageId: string | null = null;
      let smtpAttempts = 0;
      if (policy.send && input.emailTemplate) {
        let resolvedEmail = input.recipientEmail ? String(input.recipientEmail).trim() : '';
        const mergedTemplateData: Record<string, unknown> = { ...(input.templateData || {}) };

        // Centrally resolve missing recipientEmail and customerName from PostgreSQL User
        if (input.userId && (!resolvedEmail || !mergedTemplateData.customerName)) {
          const recipient = await this.prisma.user.findUnique({
            where: { id: input.userId },
            select: { email: true, fullName: true },
          });
          if (recipient) {
            if (!resolvedEmail) resolvedEmail = recipient.email;
            if (!mergedTemplateData.customerName && recipient.fullName) {
              mergedTemplateData.customerName = recipient.fullName;
            }
          }
        }

        const rendered = renderQuickMartEmail(input.emailTemplate, mergedTemplateData);
        const smtp = this.getSmtpStatus();
        if (!smtp.configured) {
          emailStatus = 'skipped_smtp_unconfigured';
        } else if (!smtp.transportInstalled) {
          emailStatus = 'awaiting_nodemailer_approval';
        } else if (!smtp.autoSendEnabled) {
          emailStatus = 'held_until_test_verified';
        } else if (!resolvedEmail) {
          emailStatus = 'skipped_no_recipient';
        } else {
          const delivery = await this.sendEmailViaSmtp({
            to: resolvedEmail,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          });
          emailStatus = delivery.status;
          smtpMessageId = delivery.messageId || null;
          smtpAttempts = delivery.attempts || 1;
        }

        await this.prisma.systemEvent.create({
          data: {
            severity: emailStatus === 'failed_smtp' || emailStatus === 'ambiguous_delivery' ? 'Medium' : 'Low',
            category: 'notification',
            message: `Email [${input.emailTemplate}] ${emailStatus} (${input.eventType})`,
            metaJson: {
              eventType: input.eventType,
              emailStatus,
              attempts: smtpAttempts,
              messageId: smtpMessageId,
              subject: rendered.subject,
              orderId: input.orderId || null,
              productId: input.productId || null,
              targetScreen: input.targetScreen || null,
              dedupeKey: input.dedupeKey,
              hasRecipient: Boolean(resolvedEmail),
              recordedAt: new Date().toISOString(),
            },
          },
        });
      }

      return {
        status: policy.send ? 'queued' : policy.status,
        emailStatus,
        deduped: false,
      };
    } catch {
      return { status: 'failed_non_blocking', emailStatus: 'failed_non_blocking', deduped: false };
    }
  }

  async getMyNotifications(userId: string) {
    const [events, pref] = await Promise.all([
      this.prisma.notificationEvent.findMany({
        where: { userId },
        include: { campaign: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.prisma.customerPreference.findUnique({
        where: { userId },
        select: { promotionalNotifications: true },
      }),
    ]);

    const items = events.map((ev) => ({
      notificationId: ev.id,
      userId: ev.userId,
      category:
        ev.campaign.category === 'payment' || ev.campaign.category === 'refund'
          ? 'payment'
          : ev.campaign.category === 'promo' || ev.campaign.channelType === 'promotional'
            ? 'promotional'
            : 'order',
      eventType: ev.campaign.category,
      title: ev.campaign.title,
      body: ev.campaign.bodyTemplate,
      deliveryStatus: ev.status,
      isRead: ev.status === 'read',
      createdAt: ev.createdAt.toISOString(),
    }));

    return {
      unreadCount: items.filter((i) => !i.isRead).length,
      preferences: {
        orderUpdates: true,
        paymentUpdates: true,
        promotionalOffers: Boolean(pref?.promotionalNotifications),
      },
      items,
    };
  }

  async markAsRead(userId: string, eventId: string) {
    const existing = await this.prisma.notificationEvent.findUnique({ where: { id: eventId } });
    if (!existing || existing.userId !== userId) {
      throw new NotFoundException('Notification not found.');
    }
    const updated = await this.prisma.notificationEvent.update({
      where: { id: eventId },
      data: { status: 'read' },
    });
    return { updated: true, notificationId: updated.id, isRead: true };
  }

  async markAllAsRead(userId: string) {
    const res = await this.prisma.notificationEvent.updateMany({
      where: { userId, status: { not: 'read' } },
      data: { status: 'read' },
    });
    return { updatedCount: res.count };
  }

  async updatePreferences(userId: string, promotionalNotifications: boolean) {
    const pref = await this.prisma.customerPreference.upsert({
      where: { userId },
      create: { userId, promotionalNotifications },
      update: { promotionalNotifications },
    });
    return {
      orderUpdates: true,
      paymentUpdates: true,
      promotionalOffers: pref.promotionalNotifications,
    };
  }

  async listAdminDeliveryLogs() {
    const [events, systemLogs] = await Promise.all([
      this.prisma.notificationEvent.findMany({
        include: { campaign: true },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      this.prisma.systemEvent.findMany({
        where: { category: 'notification' },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    return {
      smtp: this.getSmtpStatus(),
      pushEvents: events.map((e) => ({
        id: e.id,
        category: e.campaign.category,
        channelType: e.campaign.channelType,
        title: e.campaign.title,
        status: e.status,
        dedupeKey: e.dedupeKey,
        createdAt: e.createdAt.toISOString(),
      })),
      emailLogs: systemLogs.map((l) => ({
        id: l.id,
        severity: l.severity,
        message: l.message,
        meta: l.metaJson,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Sends a single email via configured SMTP (STARTTLS with strict certificate verification).
   * Never logs SMTP passwords or App Passwords.
   */
  async sendEmailViaSmtp(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<{ sent: boolean; status: string; messageId?: string; error?: string; attempts?: number }> {
    const smtp = this.getSmtpStatus();
    if (!smtp.configured || !smtp.transportInstalled) {
      return {
        sent: false,
        status: smtp.configured ? 'awaiting_nodemailer_approval' : 'skipped_smtp_unconfigured',
        attempts: 0,
      };
    }

    // Hard fail-closed server-side recipient allowlist check before any SMTP connection
    const allowCheck = evaluateSmtpRecipientAllowlist(params.to, process.env);
    if (!allowCheck.allowed) {
      return {
        sent: false,
        status: allowCheck.status,
        attempts: 0,
      };
    }

    const maxAttempts = 3; // 1 initial + up to 2 bounded retries on transient errors only
    const backoffMs = [250, 750];
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nodemailer = require('nodemailer');

    let lastCode = 'SMTP_ERROR';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: {
            user: String(process.env.SMTP_USER || '').trim(),
            pass: String(process.env.SMTP_PASS || '').trim(),
          },
          tls: { rejectUnauthorized: true },
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 15000,
        });

        const info = await transporter.sendMail({
          from: String(process.env.SMTP_FROM || '').trim(),
          to: params.to.trim(),
          subject: params.subject,
          html: params.html,
          text: params.text,
        });

        return { sent: true, status: 'sent', messageId: info?.messageId, attempts: attempt };
      } catch (err: any) {
        const classified = classifySmtpError(err);
        lastCode = classified.code;
        if (classified.category === 'ambiguous') {
          // Do not blindly resend when acceptance state is uncertain
          return { sent: false, status: 'ambiguous_delivery', error: lastCode, attempts: attempt };
        }
        if (classified.category === 'permanent' || attempt === maxAttempts) {
          return { sent: false, status: 'failed_smtp', error: lastCode, attempts: attempt };
        }
        await new Promise((resolve) => setTimeout(resolve, backoffMs[attempt - 1] || 500));
      }
    }

    return { sent: false, status: 'failed_smtp', error: lastCode, attempts: maxAttempts };
  }
}
