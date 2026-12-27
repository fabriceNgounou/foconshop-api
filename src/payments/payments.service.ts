import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { InitPaymentDto } from './dto/init-payment.dto';
import {
  PaymentMethod,
  PaymentStatus,
  OrderStatus,
  PaymentType,
  LoyaltySource,
  NotificationType,
} from '@prisma/client';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationService } from '../notifications/notification.service'; // ✅ AJOUT

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly loyaltyService: LoyaltyService,
    private readonly notificationService: NotificationService, // ✅ AJOUT
  ) {}

  /* -------------------------------------------------------------------------- */
  /*                             INIT PAYMENT                                   */
  /* -------------------------------------------------------------------------- */

  findByOrder(orderId: number) {
    return this.prisma.payment.findMany({
      where: { orderId },
      include: { attempts: true },
    });
  }

  async findByReference(reference: string) {
    const id = Number(/^PAY-(\d{1,9})$/.exec(reference)?.[1]);
    if (!id) throw new BadRequestException('Référence invalide');
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: { order: true, attempts: true },
    });
    if (!payment) throw new NotFoundException('Paiement introuvable');
    return payment;
  }

  async initPayment(userId: number, dto: InitPaymentDto) {
    // Le paiement à la livraison est créé avec la commande. Les autres moyens
    // attendent l'agrégateur de paiement.
    if (dto.method !== PaymentMethod.COD) {
      throw new BadRequestException(
        'Le paiement en ligne arrive bientôt. Choisissez le paiement à la livraison.',
      );
    }

    const payment = await this.prisma.payment.findFirst({
      where: { orderId: dto.orderId, order: { userId } },
    });
    if (!payment) throw new NotFoundException('Commande introuvable');

    return {
      message: 'Paiement initialisé',
      reference: `PAY-${payment.id}`,
      paymentId: payment.id,
      amount: payment.amount,
      type: payment.type,
      method: payment.method,
    };
  }

  /* -------------------------------------------------------------------------- */
  /*                             WEBHOOK PAYMENT                                */
  /* -------------------------------------------------------------------------- */

  async handleWebhook(reference: string, status: PaymentStatus) {
    if (!reference.startsWith('PAY-'))
      throw new BadRequestException('Référence invalide');

    const paymentId = Number(reference.replace('PAY-', ''));

    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        order: {
          include: {
            items: true,
          },
        },
      },
    });

    if (!payment) throw new NotFoundException('Paiement introuvable');

    // Encaissé par le livreur : rien à confirmer de l'extérieur.
    if (payment.method === PaymentMethod.COD) {
      throw new BadRequestException('Commande payée à la livraison');
    }

    if (payment.status === PaymentStatus.SUCCESS) {
      return {
        message: 'Paiement déjà confirmé',
        paymentStatus: payment.status,
        orderStatus: payment.order.status,
      };
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.paymentAttempt.create({
        data: { paymentId: payment.id, status },
      });

      await tx.transactionLog.create({
        data: {
          type:
            status === PaymentStatus.SUCCESS
              ? 'WEBHOOK_SUCCESS'
              : 'WEBHOOK_FAILED',
          payload: { paymentId: payment.id, reference, status },
        },
      });

      const updatedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: { status },
      });

      let updatedOrderStatus: OrderStatus | null = null;

      /* ======================== SUCCESS PAYMENT ======================== */

      if (
        status === PaymentStatus.SUCCESS &&
        payment.type === PaymentType.FULL
      ) {
        const updatedOrder = await tx.order.update({
          where: { id: payment.orderId },
          data: { status: OrderStatus.PAID },
        });

        updatedOrderStatus = updatedOrder.status;

        /* ---------- SHIPMENT ---------- */
        const existingShipment = await tx.shipment.findUnique({
          where: { orderId: payment.orderId },
        });

        if (!existingShipment) {
          await tx.shipment.create({
            data: {
              orderId: payment.orderId,
              status: 'CREATED',
              events: {
                create: { label: 'Commande préparée' },
              },
            },
          });
        }

        /* ---------- LOYALTY ---------- */
        const points = Math.floor(payment.amount / 100);

        if (payment.order.userId) {
          await this.loyaltyService.addPoints(
            payment.order.userId,
            points,
            LoyaltySource.ORDER,
            `ORDER_${payment.orderId}`,
          );

          const referral = await tx.referral.findFirst({
            where: {
              refereeId: payment.order.userId,
              rewardGiven: false,
            },
          });

          if (referral) {
            await this.loyaltyService.addPoints(
              referral.referrerId,
              200,
              LoyaltySource.REFERRAL,
              `REFERRAL_${payment.order.userId}`,
            );

            await tx.referral.update({
              where: { id: referral.id },
              data: { rewardGiven: true },
            });
          }
        }

        /* ======================== 🔔 NOTIFICATIONS ======================== */

        try {
          // ✅ CLIENT
          if (payment.order.userId) {
            await this.notificationService.createNotification({
              userId: payment.order.userId,
              title: 'Paiement confirmé',
              message: `Votre commande #${payment.orderId} a été payée avec succès`,
              type: NotificationType.ORDER_PAID,
            });
          }

          // ✅ VENDORS (optionnel mais recommandé)
          const vendorIds = new Set<number>();

          payment.order.items.forEach((item) => {
            if (item.vendorId) vendorIds.add(item.vendorId);
          });

          for (const vendorId of vendorIds) {
            await this.notificationService.notifyVendor(vendorId, {
              title: 'Commande payée',
              message: `Une commande contenant vos produits (#${payment.orderId}) a été payée`,
              type: NotificationType.ORDER_PAID,
            });
          }

          // 👉 ADMIN (facultatif si tu as un rôle ADMIN)
          // tu peux ici notifier tous les admins
        } catch (error) {
          console.error('Erreur notification paiement:', error);
        }
      }

      return {
        message: 'Webhook traité',
        paymentStatus: updatedPayment.status,
        orderStatus: updatedOrderStatus ?? payment.order.status,
      };
    });
  }
}
