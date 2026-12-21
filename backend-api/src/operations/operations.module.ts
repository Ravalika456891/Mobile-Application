import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { OperationsController } from './operations.controller';
import { OperationsService } from './operations.service';

@Module({
  controllers: [OperationsController],
  providers: [OperationsService, AuditService],
  exports: [OperationsService],
})
export class OperationsModule {}
