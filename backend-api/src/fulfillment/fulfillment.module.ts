import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { FulfillmentController } from './fulfillment.controller';
import { FulfillmentService } from './fulfillment.service';

@Module({
  controllers: [FulfillmentController],
  providers: [FulfillmentService, AuditService],
  exports: [FulfillmentService],
})
export class FulfillmentModule {}
