import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { CustomersModule } from './customers/customers.module';
import { CatalogModule } from './catalog/catalog.module';
import { CartModule } from './cart/cart.module';
import { CommerceModule } from './commerce/commerce.module';
import { PaymentsModule } from './payments/payments.module';
import { SmartLivingModule } from './smart-living/smart-living.module';
import { AdminModule } from './admin/admin.module';
import { FulfillmentModule } from './fulfillment/fulfillment.module';
import { ReturnsModule } from './returns/returns.module';
import { DeliveryModule } from './delivery/delivery.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { OperationsModule } from './operations/operations.module';
import { NotificationsModule } from './notifications/notifications.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    PrismaModule,
    AuthModule,
    CustomersModule,
    CatalogModule,
    CartModule,
    CommerceModule,
    PaymentsModule,
    SmartLivingModule,
    AdminModule,
    FulfillmentModule,
    ReturnsModule,
    DeliveryModule,
    ReconciliationModule,
    AnalyticsModule,
    OperationsModule,
    NotificationsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
