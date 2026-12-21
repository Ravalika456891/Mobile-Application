import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { StaffRbacController } from './staff-rbac.controller';
import { StaffRbacService } from './staff-rbac.service';

@Module({
  controllers: [AdminController, StaffRbacController],
  providers: [AdminService, StaffRbacService, AuditService],
  exports: [StaffRbacService],
})
export class AdminModule {}
