import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private connected = false;

  async onModuleInit(): Promise<void> {
    if (process.env.SKIP_DB_CONNECT === 'true') {
      return;
    }
    try {
      await this.$connect();
      this.connected = true;
    } catch {
      this.connected = false;
      console.warn(
        '[QuickMart API] PostgreSQL is not reachable yet. API started in degraded mode — start PostgreSQL and verify DATABASE_URL before signing in.'
      );
    }
  }

  async checkConnection(): Promise<boolean> {
    if (process.env.SKIP_DB_CONNECT === 'true') {
      return false;
    }
    try {
      await this.$queryRaw`SELECT 1`;
      this.connected = true;
      return true;
    } catch {
      this.connected = false;
      return false;
    }
  }

  isDatabaseConnected(): boolean {
    return this.connected;
  }

  async onModuleDestroy(): Promise<void> {
    if (process.env.SKIP_DB_CONNECT === 'true' || !this.connected) {
      return;
    }
    await this.$disconnect().catch(() => {});
  }
}
