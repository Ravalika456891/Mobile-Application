import { Global, Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, AuditService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
