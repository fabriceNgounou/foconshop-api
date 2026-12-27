// src/vendor/vendor.module.ts
import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { ReturnsService } from './returns.service';
import { ReturnsController } from './returns.controller';

@Module({
  imports: [NotificationModule],
  controllers: [ReturnsController],
  providers: [ReturnsService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
