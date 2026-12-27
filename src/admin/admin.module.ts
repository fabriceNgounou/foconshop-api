import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { ProductModule } from '../product/product.module';
import { ReturnsModule } from '../returns/returns.module';
import { ReviewsModule } from '../review/review.module';
import { AccountsService } from './accounts/accounts.service';
import { AdminUsersController } from './accounts/admin-users.controller';
import { AdminVendorsController } from './admin-vendor/admin-vendor.controller';
import { AdminContentController } from './content/admin-content.controller';
import { AdminDisputesController } from './disputes/admin-disputes.controller';
import { AdminDisputesService } from './disputes/admin-disputes.service';

@Module({
  imports: [ProductModule, ReviewsModule, ReturnsModule, NotificationModule],
  controllers: [
    AdminUsersController,
    AdminVendorsController,
    AdminContentController,
    AdminDisputesController,
  ],
  providers: [AccountsService, AdminDisputesService],
})
export class AdminModule {}
