import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { DisputeStatus, NotificationType } from '@prisma/client';
import { NotificationService } from '../../notifications/notification.service';

@Injectable()
export class AdminDisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  async findAllDisputes() {
    return this.prisma.dispute.findMany({
      include: {
        user: {
          select: { id: true, username: true, email: true, phone: true },
        },
        order: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateDisputeStatus(disputeId: number, status: DisputeStatus) {
    const dispute = await this.prisma.dispute.findUnique({
      where: { id: disputeId },
    });

    if (!dispute) {
      throw new NotFoundException('Litige introuvable');
    }

    const updated = await this.prisma.dispute.update({
      where: { id: disputeId },
      data: { status },
    });
    const labels: Record<DisputeStatus, string> = {
      OPEN: 'ouvert',
      IN_PROGRESS: 'en cours de traitement',
      CLOSED: 'clos',
    };
    await this.notificationService.createNotification({
      userId: dispute.userId,
      title: 'Votre réclamation',
      message: `Votre réclamation sur la commande #${dispute.orderId} est ${labels[status]}.`,
      type: NotificationType.ANNOUNCEMENT,
    });
    return updated;
  }
}
