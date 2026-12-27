import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EmailService } from '../email/email.service';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';

const HOUR = 60 * 60 * 1000;

/** Rappelle un panier oublié depuis 3 heures, une seule fois par panier rempli. */
@Injectable()
export class CartReminderService {
  private readonly logger = new Logger(CartReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly notificationService: NotificationService,
  ) {}

  @Cron('0 8-20 * * *', { timeZone: 'Africa/Douala' })
  async remindAbandonedCarts(now = Date.now()) {
    const carts = await this.prisma.cart.findMany({
      where: {
        items: {
          // Ni un panier en cours, ni un vieux panier d'il y a des semaines.
          some: { createdAt: { gt: new Date(now - 48 * HOUR) } },
          none: { createdAt: { gt: new Date(now - 3 * HOUR) } },
        },
      },
      include: {
        user: { select: { id: true, email: true } },
        items: { include: { productVariant: { include: { product: true } } } },
      },
    });

    for (const cart of carts) {
      const lastAdded = Math.max(...cart.items.map((i) => +i.createdAt));
      const already = await this.prisma.cartReminder.findFirst({
        where: { cartId: cart.id, sentAt: { gt: new Date(lastAdded) } },
      });
      if (already) continue;
      // Noté avant l'envoi : une panne ne doit pas faire partir deux rappels.
      await this.prisma.cartReminder.create({
        data: { cartId: cart.id, type: 'FIRST' },
      });
      try {
        await this.notificationService.notifyCartReminder(cart.user.id);
        await this.emailService.sendCartReminderEmail(
          cart.user.email,
          cart.items.map((i) => ({
            name: `${i.productVariant.product.title} (${i.productVariant.name})`,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
          })),
        );
      } catch (error) {
        this.logger.error(`Rappel du panier ${cart.id} en échec`, error);
      }
    }
  }
}
