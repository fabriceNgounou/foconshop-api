import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { BackupService } from './backup.service';

@Module({ imports: [NotificationModule], providers: [BackupService] })
export class BackupModule {}
