import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { OperationsService } from './operations.service';
import { SystemEventSeverity } from './operations.util';
import {
  CreateExpenseDto,
  CreateNotificationCampaignDto,
  CreatePromotionDto,
  EvaluatePromotionDto,
  GovernSubscriptionDto,
  UpdateSupportStatusDto,
  UpsertSettingDto,
  ValidateReferralDto,
} from './dto/operations.dto';

@ApiTags('admin-operations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin')
export class OperationsController {
  constructor(private readonly ops: OperationsService) {}

  @Get('expenses')
  @Roles('super_admin', 'store_manager')
  listExpenses(
    @Query('categoryCode') categoryCode?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string
  ) {
    return this.ops.listExpenses({ categoryCode, warehouseId, fromDate, toDate });
  }

  @Post('expenses')
  @Roles('super_admin', 'store_manager')
  createExpense(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateExpenseDto) {
    return this.ops.createExpense({
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
      ...body,
    });
  }

  @Get('promotions')
  @Roles('super_admin', 'store_manager')
  listPromotions() {
    return this.ops.listPromotions();
  }

  @Post('promotions')
  @Roles('super_admin', 'store_manager')
  createPromotion(@CurrentUser() user: AuthenticatedUser, @Body() body: CreatePromotionDto) {
    return this.ops.createPromotion({
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
      ...body,
    });
  }

  @Post('promotions/:id/evaluate')
  @Roles('super_admin', 'store_manager', 'order_manager')
  evaluatePromotion(@Param('id') id: string, @Body() body: EvaluatePromotionDto) {
    return this.ops.evaluatePromotion({ promotionId: id, ...body });
  }

  @Post('referrals/validate')
  @Roles('super_admin', 'store_manager', 'customer_support')
  validateReferral(@Body() body: ValidateReferralDto) {
    return this.ops.validateReferral(body);
  }

  @Get('subscriptions')
  @Roles('super_admin', 'store_manager', 'order_manager')
  listSubscriptions(@Query('status') status?: string) {
    return this.ops.listSubscriptions(status);
  }

  @Patch('subscriptions/:id/govern')
  @Roles('super_admin', 'store_manager', 'order_manager')
  governSubscription(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: GovernSubscriptionDto
  ) {
    return this.ops.governSubscription({
      id,
      action: body.action,
      explicitPaymentAuthorization: body.explicitPaymentAuthorization,
      note: body.note,
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
    });
  }

  @Get('support/requests')
  @Roles('super_admin', 'store_manager', 'customer_support', 'order_manager')
  listSupportRequests(
    @Query('status') status?: string,
    @Query('requestType') requestType?: string
  ) {
    return this.ops.listSupportRequests({ status, requestType });
  }

  @Patch('support/requests/:id/status')
  @Roles('super_admin', 'store_manager', 'customer_support', 'order_manager')
  updateSupportStatus(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateSupportStatusDto
  ) {
    return this.ops.updateSupportRequestStatus({
      id,
      status: body.status,
      assignedAgentId: body.assignedAgentId,
      reply: body.reply,
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
    });
  }

  @Get('product-requests')
  @Roles('super_admin', 'store_manager', 'inventory_manager', 'customer_support')
  listProductRequests() {
    return this.ops.listProductRequestsDemand();
  }

  @Get('notifications/campaigns')
  @Roles('super_admin', 'store_manager')
  listCampaigns() {
    return this.ops.listNotificationCampaigns();
  }

  @Post('notifications/campaigns')
  @Roles('super_admin', 'store_manager')
  createCampaign(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateNotificationCampaignDto
  ) {
    return this.ops.createNotificationCampaign({
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
      ...body,
    });
  }

  @Get('settings')
  @Roles('super_admin', 'store_manager')
  listSettings() {
    return this.ops.listSettings();
  }

  @Put('settings/:key')
  @Roles('super_admin')
  upsertSetting(
    @Param('key') key: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpsertSettingDto
  ) {
    return this.ops.upsertSetting({
      key,
      valueJson: body.valueJson || {},
      actorUserId: user.id,
      actorRole: Array.isArray(user.roles) ? user.roles.join(',') : 'unknown',
    });
  }

  @Get('monitoring/events')
  @Roles('super_admin', 'store_manager')
  listMonitoringEvents(@Query('severity') severity?: SystemEventSeverity) {
    return this.ops.listMonitoringEvents(severity);
  }

  @Get('backups/policy')
  @Roles('super_admin')
  getBackupPolicy() {
    return this.ops.getBackupPolicyAndRecords();
  }
}
