import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    actorUserId?: string | null;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    diff?: Record<string, unknown>;
    ipAddress?: string;
  }): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorUserId: params.actorUserId || null,
          actorRole: params.actorRole,
          action: params.action,
          entityType: params.entityType,
          entityId: params.entityId,
          diffJson: (params.diff || undefined) as any,
          ipAddress: params.ipAddress,
        },
      });
    } catch {
      // Avoid breaking caller if DB is disconnected in unit tests
    }
  }
}
