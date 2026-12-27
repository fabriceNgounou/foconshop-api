import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { NotificationModule } from '../notifications/notification.module';
import { AdminMessagesController } from './admin-messages.controller';
import { ContactController } from './contact.controller';
import { ContactService } from './contact.service';

@Module({
  imports: [EmailModule, NotificationModule],
  controllers: [ContactController, AdminMessagesController],
  providers: [ContactService],
})
export class ContactModule {}
