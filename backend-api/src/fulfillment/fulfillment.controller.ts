import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateReservationDto, VerifyPickingPackingDto } from './dto/fulfillment.dto';
import { FulfillmentService } from './fulfillment.service';

@ApiTags('fulfillment')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('fulfillment')
export class FulfillmentController {
  constructor(private readonly service: FulfillmentService) {}

  @Post('reservations')
  @Roles('super_admin', 'store_manager', 'order_manager', 'customer')
  reserveStock(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateReservationDto) {
    return this.service.reserveStockForCheckout(dto, user);
  }

  @Post('reservations/release-expired')
  @Roles('super_admin', 'store_manager', 'inventory_manager')
  releaseExpired() {
    return this.service.releaseExpiredReservations();
  }

  @Post('orders/:id/pick-pack-verify')
  @Roles('super_admin', 'store_manager', 'inventory_manager', 'order_manager')
  verifyPickPack(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') orderId: string,
    @Body() dto: VerifyPickingPackingDto
  ) {
    return this.service.verifyPickingAndPacking(user.id, user.roles[0] || 'order_manager', orderId, dto);
  }
}
