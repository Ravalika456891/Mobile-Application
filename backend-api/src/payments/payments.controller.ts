import { BadRequestException, Body, Controller, Get, Headers, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import {
  ConfirmCodDto,
  CreateGatewayOrderDto,
  CreateRefundDto,
  VerifyPaymentDto,
} from './dto/payment.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller()
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('payments/razorpay/order')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  @ApiBearerAuth()
  createGatewayOrder(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateGatewayOrderDto) {
    return this.paymentsService.createGatewayOrder(user.id, dto.orderId);
  }

  @Post('payments/razorpay/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  @ApiBearerAuth()
  verifyPayment(@CurrentUser() user: AuthenticatedUser, @Body() dto: VerifyPaymentDto) {
    return this.paymentsService.verifyPayment(user.id, dto);
  }

  @Get('orders/:id/payment-status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  @ApiBearerAuth()
  getOrderPaymentStatus(@CurrentUser() user: AuthenticatedUser, @Param('id') orderId: string) {
    return this.paymentsService.getOrderPaymentStatus(user.id, orderId);
  }

  @Post('webhooks/razorpay')
  webhook(
    @Req() req: any,
    @Headers('x-razorpay-signature') sig: string,
    @Headers('x-razorpay-event-id') eventId?: string
  ) {
    const raw = Buffer.isBuffer(req.rawBody)
      ? req.rawBody.toString('utf8')
      : typeof req.rawBody === 'string'
        ? req.rawBody
        : '';
    if (!raw) {
      throw new BadRequestException('Missing raw webhook payload.');
    }
    return this.paymentsService.processWebhook(raw, sig || '', eventId);
  }

  @Get('admin/payments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin', 'store_manager', 'order_manager', 'customer_support')
  @ApiBearerAuth()
  listAdminPayments() {
    return this.paymentsService.listAdminPayments();
  }

  @Post('admin/orders/:id/cod-confirm')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin', 'store_manager', 'order_manager', 'delivery_manager')
  @ApiBearerAuth()
  confirmCod(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id') orderId: string,
    @Body() body: ConfirmCodDto
  ) {
    return this.paymentsService.confirmCodCollection(
      admin.id,
      admin.roles[0] || 'order_manager',
      orderId,
      Number(body?.collectedPaise || 0)
    );
  }

  @Post('admin/orders/:id/refunds')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('super_admin', 'order_manager')
  @ApiBearerAuth()
  createRefund(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id') orderId: string,
    @Body() dto: CreateRefundDto
  ) {
    return this.paymentsService.createRefund(
      admin.id,
      orderId,
      dto,
      admin.roles[0] || 'order_manager'
    );
  }
}
