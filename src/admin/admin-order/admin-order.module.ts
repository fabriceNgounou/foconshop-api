import { Module } from '@nestjs/common';
import { OrdersModule } from '../../orders/orders.module';
import { PaymentsModule } from '../../payments/payments.module';
import { AdminOrdersController } from './admin-order.controller';

@Module({
  imports: [OrdersModule, PaymentsModule],
  controllers: [AdminOrdersController],
})
export class AdminOrderModule {}
