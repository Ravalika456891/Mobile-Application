import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { StaffRbacService } from './staff-rbac.service';
import {
  CreateStaffDto,
  UpdateRolePermissionsDto,
  UpdateStaffDto,
} from './dto/staff-rbac.dto';

@ApiTags('admin-rbac')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin')
export class StaffRbacController {
  constructor(private readonly staffRbac: StaffRbacService) {}

  @Get('my-access')
  @Roles(
    'super_admin',
    'store_manager',
    'inventory_manager',
    'order_manager',
    'customer_support',
    'delivery_manager',
    'pharmacist'
  )
  getMyAccess(@CurrentUser() user: AuthenticatedUser) {
    return this.staffRbac.getMyAccess(user.id);
  }

  @Get('staff')
  @Roles('super_admin')
  listStaff() {
    return this.staffRbac.listStaff();
  }

  @Post('staff')
  @Roles('super_admin')
  createStaff(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateStaffDto) {
    return this.staffRbac.createStaff(user.id, user.roles[0] || 'super_admin', body);
  }

  @Patch('staff/:id')
  @Roles('super_admin')
  updateStaff(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') targetId: string,
    @Body() body: UpdateStaffDto
  ) {
    return this.staffRbac.updateStaff(user.id, user.roles[0] || 'super_admin', targetId, body);
  }

  @Get('roles-permissions')
  @Roles('super_admin')
  listRolesAndPermissions() {
    return this.staffRbac.listRolesAndPermissions();
  }

  @Put('roles-permissions/:roleCode')
  @Roles('super_admin')
  updateRolePermissions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('roleCode') roleCode: string,
    @Body() body: UpdateRolePermissionsDto
  ) {
    return this.staffRbac.updateRolePermissions(
      user.id,
      user.roles[0] || 'super_admin',
      roleCode,
      body.allowedModules || []
    );
  }
}
