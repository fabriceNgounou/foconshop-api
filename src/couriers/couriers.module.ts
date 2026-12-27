import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { NotificationModule } from '../notifications/notification.module';
import { OrdersModule } from '../orders/orders.module';
import { AdminCouriersController } from './admin-couriers.controller';
import { CouriersController } from './couriers.controller';
import { CouriersService } from './couriers.service';
import { DeliveriesService } from './deliveries.service';
import { VendorDeliveriesController } from './vendor-deliveries.controller';

@Module({
  imports: [OrdersModule, EmailModule, NotificationModule],
  controllers: [
    CouriersController,
    AdminCouriersController,
    VendorDeliveriesController,
  ],
  providers: [CouriersService, DeliveriesService],
})
export class CouriersModule {}
