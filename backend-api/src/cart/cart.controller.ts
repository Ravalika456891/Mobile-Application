import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CartService } from './cart.service';
import { MergeGuestCartDto, UpsertCartItemDto } from './dto/cart.dto';

@ApiTags('cart')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('customer')
@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  getCart(@CurrentUser() user: AuthenticatedUser) {
    return this.cartService.getCart(user.id);
  }

  @Put('items')
  upsertItem(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpsertCartItemDto) {
    return this.cartService.upsertItem(user.id, dto);
  }

  @Delete('items/:variantId')
  removeItem(@CurrentUser() user: AuthenticatedUser, @Param('variantId') variantId: string) {
    return this.cartService.removeItem(user.id, variantId);
  }

  @Delete()
  clearCart(@CurrentUser() user: AuthenticatedUser) {
    return this.cartService.clearCart(user.id);
  }

  @Post('merge-guest')
  mergeGuest(@CurrentUser() user: AuthenticatedUser, @Body() dto: MergeGuestCartDto) {
    return this.cartService.mergeGuestCart(user.id, dto);
  }
}
