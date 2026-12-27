import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { NotificationModule } from '../notifications/notification.module';
import { PromotionModule } from '../promotion/promotion.module';
import { CartReminderService } from './cart-reminder.service';
import { CartController } from './cart.controller';
import { CartService } from './cart.service';

@Module({
  imports: [PromotionModule, EmailModule, NotificationModule],
  controllers: [CartController],
  providers: [CartService, CartReminderService],
})
export class CartModule {}
