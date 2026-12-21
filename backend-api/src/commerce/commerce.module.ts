import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { CommerceController } from './commerce.controller';
import { CommerceService } from './commerce.service';

@Module({
  controllers: [CommerceController],
  providers: [CommerceService, AuditService],
  exports: [CommerceService],
})
export class CommerceModule {}
