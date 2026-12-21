import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import {
  CreateReturnRequestDto,
  ProcessCancellationDto,
  RequestCancellationDto,
  ReviewReturnRequestDto,
} from './dto/returns.dto';
import { ReturnsService } from './returns.service';

@ApiTags('returns')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class ReturnsController {
  constructor(private readonly service: ReturnsService) {}

  @Post('orders/:id/cancellation-request')
  requestCancellation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') orderId: string,
    @Body() dto: RequestCancellationDto
  ) {
    return this.service.requestCancellation(user.id, orderId, dto);
  }

  @Post('admin/cancellations/:id/process')
  @Roles('super_admin', 'store_manager', 'order_manager')
  processCancellation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ProcessCancellationDto
  ) {
    return this.service.processCancellation(user.id, user.roles[0] || 'order_manager', id, dto);
  }

  @Post('orders/:id/returns')
  createReturn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') orderId: string,
    @Body() dto: CreateReturnRequestDto
  ) {
    return this.service.createReturnRequest(user.id, orderId, dto);
  }

  @Post('admin/returns/:id/review')
  @Roles('super_admin', 'store_manager', 'order_manager', 'customer_support')
  reviewReturn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') returnId: string,
    @Body() dto: ReviewReturnRequestDto
  ) {
    return this.service.reviewReturnRequest(user.id, user.roles[0] || 'order_manager', returnId, dto);
  }
}
