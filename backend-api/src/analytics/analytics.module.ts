import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AuditService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
