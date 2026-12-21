import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { UpdateNotificationPreferencesDto } from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get('notifications')
  @Roles('customer')
  getMyNotifications(@CurrentUser() user: AuthenticatedUser) {
    return this.service.getMyNotifications(user.id);
  }

  @Patch('notifications/:id/read')
  @Roles('customer')
  markRead(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.markAsRead(user.id, id);
  }

  @Post('notifications/read-all')
  @Roles('customer')
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.service.markAllAsRead(user.id);
  }

  @Put('notifications/preferences')
  @Roles('customer')
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateNotificationPreferencesDto
  ) {
    return this.service.updatePreferences(user.id, body.promotionalNotifications);
  }

  @Get('admin/notifications/delivery-logs')
  @Roles('super_admin', 'store_manager', 'order_manager', 'customer_support')
  listDeliveryLogs() {
    return this.service.listAdminDeliveryLogs();
  }
}
