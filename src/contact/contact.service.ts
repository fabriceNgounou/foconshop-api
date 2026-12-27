import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateContactDto } from './contact.dto';

@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly email: EmailService,
  ) {}

  async create(dto: CreateContactDto, userId: number | null) {
    if (!dto.phone && !dto.email && !userId) {
      throw new BadRequestException(
        'Laissez un téléphone ou un e-mail pour recevoir la réponse',
      );
    }
    const contact = await this.prisma.contactMessage.create({
      data: { ...dto, userId },
    });
    await this.notifications.notifyAdmins({
      title: `Message de ${contact.name}`,
      message: contact.message.slice(0, 200),
      type: NotificationType.NEW_MESSAGE,
    });
    void this.alertAdmins(contact);
    return contact;
  }

  private async alertAdmins(
    contact: Parameters<EmailService['sendContactAlert']>[1],
  ) {
    try {
      const admins = await this.prisma.user.findMany({
        where: { role: 'ADMIN' },
        select: { email: true },
      });
      for (const admin of admins) {
        await this.email.sendContactAlert(admin.email, contact);
      }
    } catch (error) {
      this.logger.error('Alerte de message non envoyée', error);
    }
  }

  findMine(userId: number) {
    return this.prisma.contactMessage.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  findAll() {
    return this.prisma.contactMessage.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  private async get(id: number) {
    const contact = await this.prisma.contactMessage.findUnique({
      where: { id },
    });
    if (!contact) throw new NotFoundException('Message introuvable');
    return contact;
  }

  async markAsRead(id: number) {
    await this.get(id);
    return this.prisma.contactMessage.update({
      where: { id },
      data: { isRead: true },
    });
  }

  /** `emailed` dit à l'administrateur s'il doit encore appeler le client. */
  async reply(id: number, reply: string) {
    const contact = await this.get(id);
    const updated = await this.prisma.contactMessage.update({
      where: { id },
      data: { reply, repliedAt: new Date(), isRead: true },
    });
    const user = contact.userId
      ? await this.prisma.user.findUnique({ where: { id: contact.userId } })
      : null;
    if (user) {
      await this.notifications.createNotification({
        userId: user.id,
        title: 'FoconShop vous a répondu',
        message: reply,
        type: NotificationType.NEW_MESSAGE,
      });
    }
    const to = contact.email ?? user?.email;
    let emailed = false;
    if (to) {
      try {
        await this.email.sendContactReply(
          to,
          contact.name,
          contact.message,
          reply,
        );
        emailed = true;
      } catch (error) {
        this.logger.error(`Réponse au message ${id} non envoyée`, error);
      }
    }
    return { ...updated, emailed, notified: !!user };
  }

  async remove(id: number) {
    await this.get(id);
    await this.prisma.contactMessage.delete({ where: { id } });
    return { message: 'Message supprimé' };
  }
}
