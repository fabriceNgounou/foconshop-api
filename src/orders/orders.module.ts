import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { EmailModule } from '../email/email.module';
import { InvoiceModule } from '../invoice/invoice.module';
import { PromotionModule } from '../promotion/promotion.module';
import { NotificationModule } from '../notifications/notification.module';

@Module({
  imports: [EmailModule, InvoiceModule, PromotionModule, NotificationModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
