import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AnalyticsService } from './analytics.service';
import { AnalyticsTimeframe } from './analytics.util';
import { ExportAuditDto } from './dto/analytics.dto';

@ApiTags('admin-analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('sales')
  @Roles('super_admin', 'store_manager', 'order_manager')
  getSales(
    @Query('timeframe') timeframe?: AnalyticsTimeframe,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('categoryId') categoryId?: string,
    @Query('productId') productId?: string,
    @Query('orderStatus') orderStatus?: string,
    @Query('paymentStatus') paymentStatus?: string
  ) {
    return this.analytics.getSalesAndRevenue({
      timeframe,
      fromDate,
      toDate,
      warehouseId,
      categoryId,
      productId,
      orderStatus,
      paymentStatus,
    });
  }

  @Get('pnl')
  @Roles('super_admin', 'store_manager')
  getProfitAndLoss(
    @Query('timeframe') timeframe?: AnalyticsTimeframe,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('warehouseId') warehouseId?: string
  ) {
    return this.analytics.getProfitAndLoss({ timeframe, fromDate, toDate, warehouseId });
  }

  @Get('customers')
  @Roles('super_admin', 'store_manager')
  getCustomerAnalytics(
    @Query('timeframe') timeframe?: AnalyticsTimeframe,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string
  ) {
    return this.analytics.getCustomerAnalytics({ timeframe, fromDate, toDate });
  }

  @Get('products')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  getProductAnalytics(
    @Query('timeframe') timeframe?: AnalyticsTimeframe,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('warehouseId') warehouseId?: string
  ) {
    return this.analytics.getProductAndWarehouseAnalytics({ timeframe, fromDate, toDate, warehouseId });
  }

  @Get('delivery')
  @Roles('super_admin', 'store_manager', 'delivery_manager', 'order_manager')
  getDeliveryAnalytics(
    @Query('timeframe') timeframe?: AnalyticsTimeframe,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('warehouseId') warehouseId?: string
  ) {
    return this.analytics.getDeliveryAnalytics({ timeframe, fromDate, toDate, warehouseId });
  }

  @Post('export-audit')
  @Roles('super_admin', 'store_manager', 'order_manager', 'inventory_manager', 'delivery_manager')
  logExport(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ExportAuditDto
  ) {
    return this.analytics.logReportExport({
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
      reportType: body.reportType,
      filters: body.filters || {},
    });
  }
}
