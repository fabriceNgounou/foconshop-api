import { Injectable } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

interface OrderSummary {
  id: number;
  userId: number | null;
  totalAmount: number;
  deliveryFee: number | null;
  prepayDelivery: boolean;
  address: { fullName: string; phone: string };
  items: {
    name: string;
    variantName: string | null;
    quantity: number;
    vendorId: number | null;
    variantId: number | null;
  }[];
}

const PREPAY = ' Le client veut payer la livraison avant l’envoi : appelez-le.';

const lines = (items: OrderSummary['items']) =>
  items
    .map(
      (i) =>
        `${i.quantity} × ${i.name}${i.variantName ? ` (modèle : ${i.variantName})` : ''}`,
    )
    .join(', ');

const STEPS: Record<
  string,
  { type: NotificationType; title: string; text: string }
> = {
  CONFIRMED: {
    type: NotificationType.ORDER_CONFIRMED,
    title: 'Commande confirmée',
    text: 'est confirmée. Nous la préparons.',
  },
  IN_TRANSIT: {
    type: NotificationType.ORDER_SHIPPED,
    title: 'Commande expédiée',
    text: 'est en route.',
  },
  OUT_FOR_DELIVERY: {
    type: NotificationType.ORDER_SHIPPED,
    title: 'Le livreur arrive',
    text: 'est en cours de livraison. Gardez votre téléphone près de vous.',
  },
  DELIVERED: {
    type: NotificationType.ORDER_DELIVERED,
    title: 'Commande livrée',
    text: 'a été livrée. Merci pour votre confiance !',
  },
  CANCELLED: {
    type: NotificationType.ORDER_CANCELLED,
    title: 'Commande annulée',
    text: 'a été annulée.',
  },
};

@Injectable()
export class NotificationService {
  constructor(private readonly prisma: PrismaService) {}

  createNotification(data: {
    userId: number;
    title: string;
    message: string;
    type: NotificationType;
  }) {
    return this.prisma.notification.create({ data });
  }

  async notifyAdmins(data: {
    title: string;
    message: string;
    type: NotificationType;
  }) {
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true },
    });
    await this.prisma.notification.createMany({
      data: admins.map(({ id }) => ({ ...data, userId: id })),
    });
  }

  /** Une boutique n'est pas un compte : on prévient son propriétaire. */
  async notifyVendor(
    vendorId: number,
    data: { title: string; message: string; type: NotificationType },
  ) {
    const vendor = await this.prisma.vendorProfile.findUnique({
      where: { id: vendorId },
      select: { userId: true, user: { select: { role: true } } },
    });
    // L'administrateur est déjà prévenu en tant qu'administrateur.
    if (!vendor || vendor.user.role === 'ADMIN') return;
    await this.createNotification({ ...data, userId: vendor.userId });
  }

  async notifyCourier(
    courierId: number,
    data: { title: string; message: string },
  ) {
    const courier = await this.prisma.courierProfile.findUnique({
      where: { id: courierId },
      select: { userId: true },
    });
    if (!courier) return;
    await this.createNotification({
      ...data,
      userId: courier.userId,
      type: NotificationType.COURIER,
    });
  }

  async notifyNewOrder(order: OrderSummary) {
    if (order.userId) {
      await this.createNotification({
        userId: order.userId,
        title: 'Commande reçue',
        message: `Votre commande #${order.id} est enregistrée. Nous vous appelons au ${order.address.phone} pour la livraison.`,
        type: NotificationType.ORDER_CREATED,
      });
    }

    await this.notifyAdmins({
      title: `Nouvelle commande #${order.id}`,
      message: `${order.address.fullName} (${order.address.phone}) : ${lines(order.items)}. Total ${Math.round(order.totalAmount)} FCFA${order.deliveryFee === null ? ', livraison à fixer' : ''}.${order.prepayDelivery ? PREPAY : ''}`,
      type: NotificationType.NEW_ORDER_ADMIN,
    });

    const vendorIds = new Set(order.items.flatMap((i) => i.vendorId ?? []));
    for (const vendorId of vendorIds) {
      await this.notifyVendor(vendorId, {
        title: `Nouvelle commande #${order.id}`,
        message: `${lines(order.items.filter((i) => i.vendorId === vendorId))}.${order.prepayDelivery ? PREPAY : ''}`,
        type: NotificationType.NEW_ORDER_VENDOR,
      });
    }

    const soldOut = await this.prisma.productVariant.findMany({
      where: {
        id: { in: order.items.flatMap((i) => i.variantId ?? []) },
        stock: 0,
      },
      select: {
        name: true,
        product: { select: { title: true, vendorId: true } },
      },
    });
    for (const { name, product } of soldOut) {
      const alert = {
        title: 'Rupture de stock',
        message: `${product.title} (${name}) n'a plus de stock.`,
        type: NotificationType.PRODUCT_OUT_OF_STOCK,
      };
      await this.notifyAdmins(alert);
      if (product.vendorId) await this.notifyVendor(product.vendorId, alert);
    }
  }

  async notifyOrderStep(order: OrderSummary, step: string, extra = '') {
    const { type, title, text } = STEPS[step];
    if (order.userId) {
      await this.createNotification({
        userId: order.userId,
        title,
        message: [`Votre commande #${order.id} ${text}`, extra]
          .filter(Boolean)
          .join(' '),
        type,
      });
    }
    // Le client peut annuler lui-même : il faut arrêter la préparation.
    if (step === 'CANCELLED') {
      const alert = {
        title: `Commande #${order.id} annulée`,
        message: `${order.address.fullName} : ${lines(order.items)}. Le stock est remis en vente.`,
        type,
      };
      await this.notifyAdmins(alert);
      for (const vendorId of new Set(
        order.items.flatMap((i) => i.vendorId ?? []),
      )) {
        await this.notifyVendor(vendorId, alert);
      }
    }
  }

  notifyCartReminder(userId: number) {
    return this.createNotification({
      userId,
      type: NotificationType.CART_REMINDER,
      title: 'Votre panier vous attend',
      message:
        'Vous avez des articles dans votre panier. Commandez maintenant, payez à la livraison.',
    });
  }

  findMyNotifications(userId: number) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  getUnreadCount(userId: number) {
    return this.prisma.notification.count({ where: { userId, isRead: false } });
  }

  markAsRead(notificationId: number, userId: number) {
    return this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { isRead: true },
    });
  }

  markAllAsRead(userId: number) {
    return this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
  }

  deleteNotification(notificationId: number, userId: number) {
    return this.prisma.notification.deleteMany({
      where: { id: notificationId, userId },
    });
  }
}
