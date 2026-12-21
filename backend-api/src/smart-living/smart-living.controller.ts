import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import {
  AddFamilyMemberDto,
  CreateAlertDto,
  CreateFamilyDto,
  CreateFeedbackDto,
  CreateSubscriptionDto,
  CreateSupportRequestDto,
  UpsertKitchenItemDto,
  UpsertMealPlanDto,
  UpsertShoppingListDto,
} from './dto/smart-living.dto';
import { SmartLivingService } from './smart-living.service';

@ApiTags('smart-living')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('customer')
@Controller()
export class SmartLivingController {
  constructor(private readonly service: SmartLivingService) {}

  @Get('kitchen')
  listKitchen(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listKitchen(u.id);
  }

  @Post('kitchen')
  addKitchen(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpsertKitchenItemDto) {
    return this.service.addKitchenItem(u.id, dto);
  }

  @Get('lists')
  listShoppingLists(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listShoppingLists(u.id);
  }

  @Post('lists')
  createShoppingList(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpsertShoppingListDto) {
    return this.service.createShoppingList(u.id, dto);
  }

  @Get('meal-plans')
  listMealPlans(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listMealPlans(u.id);
  }

  @Put('meal-plans')
  upsertMealPlan(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpsertMealPlanDto) {
    return this.service.upsertMealPlan(u.id, dto);
  }

  @Get('alerts')
  listAlerts(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listAlerts(u.id);
  }

  @Put('alerts')
  upsertAlert(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateAlertDto) {
    return this.service.upsertAlert(u.id, dto);
  }

  @Get('rewards/summary')
  getRewards(@CurrentUser() u: AuthenticatedUser) {
    return this.service.getRewardsSummary(u.id);
  }

  @Get('spending-savings')
  getSpendingSavings(
    @CurrentUser() u: AuthenticatedUser,
    @Query('timeframe') timeframe?: 'daily' | 'weekly' | 'monthly'
  ) {
    return this.service.getSpendingAndSavingsSummary(u.id, timeframe || 'monthly');
  }

  @Get('family')
  listFamilies(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listFamilies(u.id);
  }

  @Post('family')
  createFamily(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateFamilyDto) {
    return this.service.createFamily(u.id, dto);
  }

  @Post('family/:id/members')
  addMember(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') familyId: string,
    @Body() dto: AddFamilyMemberDto
  ) {
    return this.service.addFamilyMember(u.id, familyId, dto);
  }

  @Get('subscriptions')
  listSubscriptions(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listSubscriptions(u.id);
  }

  @Post('subscriptions')
  createSubscription(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateSubscriptionDto) {
    return this.service.createSubscription(u.id, dto);
  }

  @Post('support/feedback')
  submitFeedback(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateFeedbackDto) {
    return this.service.submitFeedback(u.id, dto);
  }

  @Post('support/tickets')
  createTicket(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateSupportRequestDto) {
    return this.service.createSupportRequest(u.id, dto);
  }

  @Get('support/tickets')
  listTickets(@CurrentUser() u: AuthenticatedUser) {
    return this.service.listSupportRequests(u.id);
  }
}
