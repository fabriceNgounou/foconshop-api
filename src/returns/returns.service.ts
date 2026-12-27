import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateReturnRequestDto } from './dto/create-return-request.dto';
import { NotificationType, OrderStatus, ReturnStatus } from '@prisma/client';
import { NotificationService } from '../notifications/notification.service';

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  async create(userId: number, dto: CreateReturnRequestDto) {
    // 1️⃣ Vérifier la commande
    const order = await this.prisma.order.findFirst({
      where: {
        id: dto.orderId,
        userId,
        status: OrderStatus.PAID,
      },
      include: {
        items: true,
      },
    });

    if (!order) {
      throw new NotFoundException(
        'Commande introuvable ou non éligible au retour',
      );
    }

    // 2️⃣ Vérification des items
    for (const item of dto.items) {
      const orderItem = order.items.find((i) => i.id === item.orderItemId);

      if (!orderItem) {
        throw new ForbiddenException('Item non présent dans la commande');
      }

      if (item.quantity > orderItem.quantity) {
        throw new BadRequestException('Quantité retournée invalide');
      }
    }

    // 3️⃣ Création du retour
    const request = await this.prisma.returnRequest.create({
      data: {
        orderId: order.id,
        userId,
        reason: dto.reason,
        items: {
          create: dto.items.map((item) => ({
            orderItemId: item.orderItemId,
            quantity: item.quantity,
          })),
        },
      },
      include: {
        items: {
          include: {
            orderItem: true,
          },
        },
      },
    });
    await this.notificationService.notifyAdmins({
      title: 'Demande de retour',
      message: `Commande #${order.id} : ${dto.reason}`,
      type: NotificationType.DISPUTE_CREATED,
    });
    return request;
  }

  async findMyReturns(userId: number) {
    return this.prisma.returnRequest.findMany({
      where: { userId },
      include: {
        items: {
          include: {
            orderItem: true,
          },
        },
        order: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  findAll() {
    return this.prisma.returnRequest.findMany({
      include: {
        user: {
          select: { id: true, username: true, email: true, phone: true },
        },
        items: { include: { orderItem: true } },
        order: { include: { address: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateStatus(id: number, status: ReturnStatus) {
    const request = await this.prisma.returnRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Retour introuvable');
    const updated = await this.prisma.returnRequest.update({
      where: { id },
      data: { status },
    });
    const labels: Record<ReturnStatus, string> = {
      PENDING: 'à l’étude',
      APPROVED: 'accepté',
      REJECTED: 'refusé',
      RESOLVED: 'terminé',
    };
    await this.notificationService.createNotification({
      userId: request.userId,
      title: 'Votre demande de retour',
      message: `Le retour de la commande #${request.orderId} est ${labels[status]}.`,
      type: NotificationType.ANNOUNCEMENT,
    });
    return updated;
  }
}
