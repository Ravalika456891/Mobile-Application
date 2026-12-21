import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';

@Module({
  controllers: [ReturnsController],
  providers: [ReturnsService, AuditService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
