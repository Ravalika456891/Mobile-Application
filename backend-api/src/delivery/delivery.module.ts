import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';

@Module({
  controllers: [DeliveryController],
  providers: [DeliveryService, AuditService],
  exports: [DeliveryService],
})
export class DeliveryModule {}
