import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { resolveAppEnv } from '../common/env-safety.util';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async getHealth() {
    const dbConnected = await this.prisma.checkConnection();
    return {
      status: dbConnected ? 'ok' : 'degraded',
      service: 'quickmart-backend-api',
      environment: resolveAppEnv(process.env),
      database: dbConnected ? 'connected' : 'disconnected',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('live')
  getLiveness() {
    return {
      status: 'alive',
      service: 'quickmart-backend-api',
      environment: resolveAppEnv(process.env),
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  async getReadiness() {
    const dbConnected = await this.prisma.checkConnection();
    if (!dbConnected) {
      throw new ServiceUnavailableException({
        status: 'not_ready',
        service: 'quickmart-backend-api',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
    return {
      status: 'ready',
      service: 'quickmart-backend-api',
      environment: resolveAppEnv(process.env),
      database: 'connected',
      timestamp: new Date().toISOString(),
    };
  }
}
