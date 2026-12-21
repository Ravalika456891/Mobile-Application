import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import {
  AssignPartnerDto,
  FailedDeliveryDto,
  ReserveSlotDto,
  UpsertDeliveryPartnerDto,
  VerifyOtpProofDto,
} from './dto/delivery.dto';
import { DeliveryService } from './delivery.service';

@ApiTags('delivery')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('delivery')
export class DeliveryController {
  constructor(private readonly service: DeliveryService) {}

  @Get('partners')
  @Roles('super_admin', 'store_manager', 'delivery_manager')
  listPartners(@Query('warehouseId') warehouseId?: string) {
    return this.service.listPartners(warehouseId);
  }

  @Post('partners')
  @Roles('super_admin', 'store_manager', 'delivery_manager')
  upsertPartner(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpsertDeliveryPartnerDto) {
    return this.service.upsertPartner(u.id, u.roles[0] || 'delivery_manager', dto);
  }

  @Post('assign')
  @Roles('super_admin', 'store_manager', 'delivery_manager', 'order_manager')
  assign(@CurrentUser() u: AuthenticatedUser, @Body() dto: AssignPartnerDto) {
    return this.service.assignPartnerToShipment(u.id, u.roles[0] || 'delivery_manager', dto);
  }

  @Post('slots/reserve')
  @Roles('super_admin', 'store_manager', 'delivery_manager', 'order_manager', 'customer')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  reserveSlot(@CurrentUser() u: AuthenticatedUser, @Body() dto: ReserveSlotDto) {
    return this.service.reserveDeliverySlot(dto, u);
  }

  @Post('assignments/:id/otp')
  @Roles('super_admin', 'store_manager', 'delivery_manager', 'customer')
  generateOtp(@CurrentUser() u: AuthenticatedUser, @Param('id') assignmentId: string) {
    return this.service.createDeliveryOtpProof(assignmentId, u);
  }

  @Post('verify-otp')
  @Roles('super_admin', 'store_manager', 'delivery_manager', 'delivery_partner')
  verifyOtp(@CurrentUser() u: AuthenticatedUser, @Body() dto: VerifyOtpProofDto) {
    return this.service.verifyDeliveryOtpProof(dto.assignmentId, dto.otpCode, u);
  }

  @Post('assignments/:id/failed')
  @Roles('super_admin', 'store_manager', 'delivery_manager', 'delivery_partner')
  reportFailure(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') assignmentId: string,
    @Body() dto: FailedDeliveryDto
  ) {
    return this.service.reportFailedDelivery(u.id, u.roles[0] || 'delivery_manager', assignmentId, dto, u);
  }
}
