import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminService } from './admin.service';
import {
  AdminAdjustInventoryByProductDto,
  AdminAdjustInventoryDto,
  AdminUpdateCustomerStatusDto,
  AdminUpdateOrderStatusDto,
  AdminUpsertCategoryDto,
  AdminUpsertCouponDto,
  AdminUpsertProductDto,
  AdminValidateImageDto,
} from './dto/admin.dto';
import { validateRemoteImageUrl } from './image-validation.util';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Post('images/validate')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  validateImageUrl(@Body() dto: AdminValidateImageDto) {
    return validateRemoteImageUrl(dto.url);
  }

  @Post('products')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  upsertProduct(@CurrentUser() u: AuthenticatedUser, @Body() dto: AdminUpsertProductDto) {
    return this.adminService.upsertProduct(u.id, u.roles[0] || 'store_manager', dto);
  }

  @Patch('products/:id/toggle')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  toggleProduct(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return this.adminService.toggleProductActive(u.id, u.roles[0] || 'store_manager', id);
  }

  @Post('categories')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  upsertCategory(@CurrentUser() u: AuthenticatedUser, @Body() dto: AdminUpsertCategoryDto) {
    return this.adminService.upsertCategory(u.id, u.roles[0] || 'store_manager', dto);
  }

  @Patch('categories/:id/toggle')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  toggleCategory(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return this.adminService.toggleCategoryActive(u.id, u.roles[0] || 'store_manager', id);
  }

  @Post('inventory/adjust')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  adjustInventory(@CurrentUser() u: AuthenticatedUser, @Body() dto: AdminAdjustInventoryDto) {
    return this.adminService.adjustInventory(u.id, u.roles[0] || 'inventory_manager', dto);
  }

  @Post('inventory/adjust-by-product')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  adjustInventoryByProduct(
    @CurrentUser() u: AuthenticatedUser,
    @Body() dto: AdminAdjustInventoryByProductDto
  ) {
    return this.adminService.adjustInventoryByProduct(u.id, u.roles[0] || 'inventory_manager', dto);
  }

  @Patch('customers/:id/status')
  @Roles('super_admin', 'store_manager')
  updateCustomerStatus(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') customerId: string,
    @Body() dto: AdminUpdateCustomerStatusDto
  ) {
    return this.adminService.updateCustomerStatus(u.id, u.roles[0] || 'store_manager', customerId, dto.isActive);
  }

  @Patch('orders/:id/status')
  @Roles('super_admin', 'store_manager', 'order_manager', 'delivery_manager')
  updateOrderStatus(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') orderId: string,
    @Body() dto: AdminUpdateOrderStatusDto
  ) {
    return this.adminService.updateOrderStatus(u.id, u.roles[0] || 'order_manager', orderId, dto);
  }

  @Post('coupons')
  @Roles('super_admin', 'store_manager')
  upsertCoupon(@CurrentUser() u: AuthenticatedUser, @Body() dto: AdminUpsertCouponDto) {
    return this.adminService.upsertCoupon(u.id, u.roles[0] || 'store_manager', dto);
  }

  @Get('analytics/summary')
  @Roles('super_admin', 'store_manager')
  analyticsSummary() {
    return this.adminService.getAnalyticsSummary();
  }

  @Get('audit-logs')
  @Roles('super_admin', 'store_manager')
  auditLogs(@Query('limit') limit?: string) {
    return this.adminService.listAuditLogs(limit ? Number(limit) : 50);
  }

  @Get('dashboard-data')
  @Roles(
    'super_admin',
    'store_manager',
    'inventory_manager',
    'order_manager',
    'customer_support',
    'delivery_manager',
    'pharmacist'
  )
  dashboardData(@CurrentUser() u: AuthenticatedUser) {
    return this.adminService.getDashboardData(u.roles || []);
  }
}
