import { Body, Controller, Get, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CommerceService } from './commerce.service';
import {
  CancelOrderDto,
  CheckoutPreviewDto,
  CreateOrderDto,
  ValidateCouponDto,
} from './dto/commerce.dto';

@ApiTags('commerce')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('customer')
@Controller()
export class CommerceController {
  constructor(private readonly commerceService: CommerceService) {}

  @Post('checkout/preview')
  preview(@CurrentUser() user: AuthenticatedUser, @Body() dto: CheckoutPreviewDto) {
    return this.commerceService.previewCheckout(user.id, dto);
  }

  @Post('checkout/validate-coupon')
  validateCoupon(@Body() dto: ValidateCouponDto) {
    return this.commerceService.validateCouponForSubtotal(dto.code, dto.subtotalPaise);
  }

  @Post('orders')
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  createOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey: string
  ) {
    return this.commerceService.createOrder(user.id, dto, idempotencyKey);
  }

  @Get('orders')
  listOrders(@CurrentUser() user: AuthenticatedUser) {
    return this.commerceService.listOrders(user.id);
  }

  @Get('orders/:id')
  getOrder(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.commerceService.getOrder(user.id, id);
  }

  @Post('orders/:id/cancel')
  cancelOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: CancelOrderDto
  ) {
    return this.commerceService.cancelOrder(user.id, id, body?.reason);
  }
}
