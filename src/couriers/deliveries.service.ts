import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Delivery, NotificationType, Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { isDistrict } from '../common/gabon';
import { wishLabel } from '../common/delivery';
import { NotificationService } from '../notifications/notification.service';
import { OrderActor, OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { CouriersService } from './couriers.service';
import { PayDecisionDto, ProposeDto, SettleDto } from './dto';
import { TAKEN } from './settled';

type Tx = Prisma.TransactionClient;

/** Un code à 4 chiffres se devine vite sans limite. */
const MAX_CODE_ATTEMPTS = 5;

const FULL = {
  order: {
    include: { address: true, items: true },
  },
} satisfies Prisma.DeliveryInclude;
type FullDelivery = Prisma.DeliveryGetPayload<{ include: typeof FULL }>;

/** Propositions aux livreurs, et ce qu'ils font de chaque colis. */
@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(DeliveriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly couriers: CouriersService,
    private readonly notifications: NotificationService,
  ) {}

  /* -------------------------- ADMIN ET VENDEUR ---------------------------- */

  /** Livreurs validés, avec les colis qu'ils ont déjà. */
  async available() {
    const list = await this.prisma.courierProfile.findMany({
      where: { status: 'APPROVED' },
      select: {
        id: true,
        fullName: true,
        vehicle: true,
        _count: {
          select: { deliveries: { where: { status: { in: [...TAKEN] } } } },
        },
      },
      orderBy: { fullName: 'asc' },
    });
    return list.map(({ _count, ...c }) => ({ ...c, busy: _count.deliveries }));
  }

  private async lockOrder(tx: Tx, orderId: number, actor: OrderActor) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { items: true, address: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    this.orders.assertCanAct(order, actor);
    const active = await tx.delivery.findFirst({
      where: { orderId, status: { in: ['PROPOSED', ...TAKEN] } },
    });
    return { order, active };
  }

  async propose(orderId: number, dto: ProposeDto, actor: OrderActor) {
    const { defaultPay } = await this.couriers.settings();
    // Le vendeur ne fixe pas un montant que FoconShop paie.
    const pay = actor.role === 'admin' ? (dto.pay ?? defaultPay) : defaultPay;
    if (pay === null) {
      throw new BadRequestException(
        'L’administrateur doit d’abord fixer le montant payé par livraison',
      );
    }
    const order = await this.prisma.$transaction(async (tx) => {
      const { order, active } = await this.lockOrder(tx, orderId, actor);
      if (order.status !== 'CONFIRMED') {
        throw new BadRequestException(
          order.status === 'PENDING'
            ? 'Confirmez d’abord la commande avec le client'
            : 'Cette commande est déjà terminée',
        );
      }
      if (active && active.status !== 'PROPOSED') {
        throw new BadRequestException(
          `${active.courierName} a déjà accepté cette livraison`,
        );
      }
      const away = await tx.delivery.findFirst({
        where: {
          orderId,
          status: 'CANCELLED',
          pickedUpAt: { not: null },
          returnedAt: null,
        },
      });
      if (away) {
        throw new BadRequestException(
          `${away.courierName} doit d’abord rapporter le colis`,
        );
      }
      if (dto.courierId) {
        const courier = await tx.courierProfile.findFirst({
          where: { id: dto.courierId, status: 'APPROVED' },
        });
        if (!courier) throw new BadRequestException('Livreur non disponible');
      }
      if (active) {
        await tx.delivery.update({
          where: { id: active.id },
          data: { status: 'CANCELLED', closedAt: new Date() },
        });
      }
      await tx.delivery.create({
        data: {
          orderId,
          courierId: dto.courierId ?? null,
          pay,
          code: String(randomInt(1000, 10000)),
        },
      });
      return order;
    });
    void this.announceOffer(order, dto.courierId, pay);
    return { message: 'Livraison proposée' };
  }

  private async announceOffer(
    order: Parameters<typeof placeOf>[0] & { id: number },
    courierId: number | undefined,
    pay: number,
  ) {
    const targets = await this.prisma.courierProfile.findMany({
      where: { status: 'APPROVED', ...(courierId && { id: courierId }) },
      select: { id: true, userId: true },
    });
    for (const courier of targets) {
      await this.couriers.tell(
        courier,
        'Nouvelle livraison proposée',
        `${placeOf(order) || 'Lieu à préciser'}. Vous gagnez ${Math.round(pay)} FCFA. ${
          courierId
            ? 'Acceptez ou refusez-la.'
            : 'Le premier livreur qui accepte la prend.'
        }`,
      );
    }
  }

  /** Retire la livraison au livreur ; il doit rapporter un colis déjà pris. */
  async withdraw(orderId: number, actor: OrderActor) {
    const active = await this.prisma.$transaction(async (tx) => {
      const { active } = await this.lockOrder(tx, orderId, actor);
      if (!active) {
        throw new BadRequestException('Aucun livreur sur cette commande');
      }
      if (active.pickedUpAt && actor.role !== 'admin') {
        throw new ForbiddenException(
          'Le livreur a déjà le colis : demandez à l’administrateur',
        );
      }
      await tx.delivery.update({
        where: { id: active.id },
        data: { status: 'CANCELLED', closedAt: new Date() },
      });
      return active;
    });
    if (active.courierId) {
      await this.notifications.notifyCourier(active.courierId, {
        title: `Livraison #${orderId} retirée`,
        message: active.pickedUpAt
          ? 'Ne la livrez pas et rapportez le colis.'
          : 'Vous n’avez plus à la faire.',
      });
    }
    return { message: 'Livraison retirée' };
  }

  async settle(courierId: number, { what, ids }: SettleDto) {
    const now = new Date();
    const own = { id: { in: ids }, courierId };
    const rules: Record<typeof what, Prisma.DeliveryUpdateManyArgs> = {
      cash: {
        where: { ...own, status: 'DELIVERED', cashReceivedAt: null },
        data: { cashReceivedAt: now },
      },
      pay: {
        where: {
          ...own,
          payPaidAt: null,
          OR: [{ status: 'DELIVERED' }, { payApproved: true }],
        },
        data: { payPaidAt: now },
      },
      return: {
        where: {
          ...own,
          status: 'CANCELLED',
          pickedUpAt: { not: null },
          returnedAt: null,
        },
        data: { returnedAt: now },
      },
    };
    const { count } = await this.prisma.delivery.updateMany(rules[what]);
    if (count) {
      await this.notifications.notifyCourier(courierId, {
        title: {
          cash: 'Argent bien reçu',
          pay: 'Vos livraisons sont payées',
          return: 'Colis bien rendu',
        }[what],
        message: `${count} livraison(s) réglée(s). Merci !`,
      });
    }
    return this.couriers.overview();
  }

  /** Le client a annulé : payer quand même le livreur, ou lui dire pourquoi non. */
  async decide(id: number, { pay, note }: PayDecisionDto) {
    const { count } = await this.prisma.delivery.updateMany({
      where: { id, cancelReason: { not: null }, payPaidAt: null },
      data: { payApproved: pay, payNote: note || null },
    });
    if (!count) {
      throw new BadRequestException(
        'Cette livraison est déjà payée ou n’a pas été annulée par le livreur',
      );
    }
    const delivery = await this.prisma.delivery.findUniqueOrThrow({
      where: { id },
    });
    if (delivery.courierId) {
      await this.notifications.notifyCourier(delivery.courierId, {
        title: `Commande #${delivery.orderId} annulée : ${pay ? 'vous serez payé' : 'pas de paiement'}`,
        message: [note, pay && `Vous gagnez ${delivery.pay} FCFA.`]
          .filter(Boolean)
          .join(' '),
      });
    }
    return this.couriers.overview();
  }

  /* ------------------------------- LIVREUR -------------------------------- */

  async mine(courierId: number) {
    const [offers, active, toReturn, done, cancelled, unsettled] =
      await Promise.all([
        this.prisma.delivery.findMany({
          where: {
            status: 'PROPOSED',
            OR: [
              { courierId },
              { courierId: null, NOT: { refusedBy: { has: courierId } } },
            ],
          },
          include: FULL,
          orderBy: { id: 'asc' },
        }),
        this.prisma.delivery.findMany({
          where: { courierId, status: { in: [...TAKEN] } },
          include: FULL,
          orderBy: { id: 'asc' },
        }),
        this.prisma.delivery.findMany({
          where: {
            courierId,
            status: 'CANCELLED',
            pickedUpAt: { not: null },
            returnedAt: null,
          },
          include: FULL,
        }),
        this.prisma.delivery.findMany({
          where: { courierId, status: 'DELIVERED' },
          include: FULL,
          orderBy: { deliveredAt: 'desc' },
          take: 50,
        }),
        this.prisma.delivery.findMany({
          where: { courierId, cancelReason: { not: null } },
          select: {
            id: true,
            orderId: true,
            closedAt: true,
            pay: true,
            cancelReason: true,
            payApproved: true,
            payNote: true,
            payPaidAt: true,
          },
          orderBy: { closedAt: 'desc' },
          take: 50,
        }),
        this.prisma.delivery.findMany({
          where: {
            courierId,
            OR: [
              { status: 'DELIVERED', cashReceivedAt: null },
              { status: 'DELIVERED', payPaidAt: null },
              { payApproved: true, payPaidAt: null },
            ],
          },
          select: {
            cashDue: true,
            pay: true,
            cashReceivedAt: true,
            payPaidAt: true,
          },
        }),
      ]);
    const shops = await this.shops([...active, ...toReturn]);
    const sum = (values: (number | null)[]) =>
      values.reduce<number>((total, v) => total + (v ?? 0), 0);
    return {
      offers: offers.map((d) => brief(d)),
      active: active.map((d) => ({
        ...brief(d),
        status: d.status,
        problem: d.problem,
        codeBlocked: d.codeAttempts >= MAX_CODE_ATTEMPTS,
        // Le client n'est connu qu'une fois la livraison acceptée.
        customer: d.order.address.fullName,
        phone: d.order.address.phone,
        address: [d.order.address.addressLine, d.order.address.city]
          .filter(Boolean)
          .join(', '),
        note: d.order.note,
        shops: shopsOf(d, shops),
      })),
      toReturn: toReturn.map((d) => ({
        ...brief(d),
        shops: shopsOf(d, shops),
      })),
      done: done.map((d) => ({
        id: d.id,
        orderId: d.orderId,
        deliveredAt: d.deliveredAt,
        place: placeOf(d.order),
        pay: d.pay,
        paid: !!d.payPaidAt,
        cash: d.cashDue,
        cashReceived: !!d.cashReceivedAt,
      })),
      cancelled,
      cashDue: sum(
        unsettled.filter((d) => !d.cashReceivedAt).map((d) => d.cashDue),
      ),
      payDue: sum(unsettled.filter((d) => !d.payPaidAt).map((d) => d.pay)),
    };
  }

  private async shops(deliveries: FullDelivery[]) {
    const ids = deliveries.flatMap((d) =>
      d.order.items.flatMap((i) => i.vendorId ?? []),
    );
    const shops = await this.prisma.vendorProfile.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        businessName: true,
        phone: true,
        address: true,
        city: true,
      },
    });
    return new Map(shops.map((s) => [s.id, s]));
  }

  async accept(id: number, courierId: number) {
    const delivery = await this.prisma.$transaction(async (tx) => {
      // Même ordre de verrous que la suppression d'un livreur.
      await tx.$queryRaw`SELECT id FROM "CourierProfile" WHERE id = ${courierId} FOR UPDATE`;
      const courier = await tx.courierProfile.findFirst({
        where: { id: courierId, status: 'APPROVED' },
      });
      if (!courier) throw new ForbiddenException('Compte livreur suspendu');
      // Une annulation au même moment passe avant ou après, jamais entre les deux.
      await tx.$queryRaw`SELECT o.id FROM "Order" o JOIN "Delivery" d ON d."orderId" = o.id WHERE d.id = ${id} FOR UPDATE OF o`;
      // Atomique : deux livreurs ne prennent pas le même colis.
      const { count } = await tx.delivery.updateMany({
        where: {
          id,
          status: 'PROPOSED',
          order: { status: 'CONFIRMED' },
          OR: [
            { courierId },
            { courierId: null, NOT: { refusedBy: { has: courierId } } },
          ],
        },
        data: {
          status: 'ACCEPTED',
          courierId,
          courierName: courier.fullName,
          courierPhone: courier.phone,
          acceptedAt: new Date(),
        },
      });
      if (!count) {
        throw new BadRequestException('Cette livraison n’est plus disponible');
      }
      return tx.delivery.findUniqueOrThrow({ where: { id } });
    });
    await this.tellManagers(
      delivery,
      `Livreur trouvé pour la commande #${delivery.orderId}`,
      `${delivery.courierName} (${delivery.courierPhone}) a accepté la livraison.`,
    );
    return this.mine(courierId);
  }

  async refuse(id: number, courierId: number) {
    const refused = await this.prisma.$transaction(async (tx) => {
      const delivery = await tx.delivery.findFirst({
        where: {
          id,
          status: 'PROPOSED',
          OR: [{ courierId }, { courierId: null }],
        },
      });
      if (!delivery) {
        throw new BadRequestException('Cette livraison n’est plus disponible');
      }
      const others = delivery.courierId
        ? 0
        : await tx.courierProfile.count({
            where: {
              status: 'APPROVED',
              id: { notIn: [...delivery.refusedBy, courierId] },
            },
          });
      await tx.delivery.updateMany({
        where: { id, status: 'PROPOSED' },
        data: {
          refusedBy: { push: courierId },
          ...(others === 0 && { status: 'REFUSED', closedAt: new Date() }),
        },
      });
      return others === 0 ? delivery : null;
    });
    if (refused) {
      await this.tellManagers(
        refused,
        `Livraison #${refused.orderId} refusée`,
        'Aucun livreur ne l’a prise. Proposez-la à un autre.',
      );
    }
    return this.mine(courierId);
  }

  private async own(id: number, courierId: number) {
    const delivery = await this.prisma.delivery.findFirst({
      where: { id, courierId, status: { in: [...TAKEN] } },
    });
    if (!delivery) throw new NotFoundException('Livraison introuvable');
    return delivery;
  }

  async advance(
    id: number,
    courierId: number,
    step: 'IN_TRANSIT' | 'OUT_FOR_DELIVERY',
  ) {
    const { orderId } = await this.own(id, courierId);
    await this.orders.setStep(orderId, step, { role: 'courier', courierId });
    return this.mine(courierId);
  }

  /** Le code du client prouve que le colis est bien arrivé. */
  async deliver(id: number, courierId: number, code: string) {
    const delivery = await this.own(id, courierId);
    if (delivery.status !== 'ON_THE_WAY') {
      throw new BadRequestException('Indiquez d’abord que vous êtes en route');
    }
    // L'essai est compté avant de comparer.
    const { count } = await this.prisma.delivery.updateMany({
      where: { id, codeAttempts: { lt: MAX_CODE_ATTEMPTS } },
      data: { codeAttempts: { increment: 1 } },
    });
    if (!count) {
      throw new ForbiddenException(
        'Trop d’essais : appelez FoconShop pour confirmer la livraison',
      );
    }
    if (delivery.code !== code) {
      const left = MAX_CODE_ATTEMPTS - delivery.codeAttempts - 1;
      if (left <= 0) {
        await this.notifications.notifyAdmins({
          title: `Commande #${delivery.orderId} : code bloqué`,
          message: `${delivery.courierName} a entré 5 codes faux. Appelez le client avant de confirmer la livraison.`,
          type: NotificationType.COURIER,
        });
      }
      throw new BadRequestException(
        `Code incorrect. ${left > 0 ? `Encore ${left} essai(s).` : 'Appelez FoconShop.'}`,
      );
    }
    await this.orders.setStep(delivery.orderId, 'DELIVERED', {
      role: 'courier',
      courierId,
    });
    return this.mine(courierId);
  }

  /** Le client n'en veut plus : la commande s'arrête, l'administrateur décide du paiement. */
  async cancel(id: number, courierId: number, reason: string) {
    const delivery = await this.own(id, courierId);
    await this.orders.setStep(
      delivery.orderId,
      'CANCELLED',
      { role: 'courier', courierId },
      reason,
    );
    await this.tellManagers(
      delivery,
      `Livraison #${delivery.orderId} annulée par le livreur`,
      `${delivery.courierName} (${delivery.courierPhone}) : ${reason}${delivery.pickedUpAt ? ' Il doit rapporter le colis.' : ''}`,
    );
    return this.mine(courierId);
  }

  async report(id: number, courierId: number, text: string) {
    const delivery = await this.own(id, courierId);
    await this.prisma.delivery.update({
      where: { id },
      data: { problem: text },
    });
    await this.tellManagers(
      delivery,
      `Problème sur la commande #${delivery.orderId}`,
      `${delivery.courierName} (${delivery.courierPhone}) : ${text}`,
    );
    return this.mine(courierId);
  }

  private async tellManagers(
    { orderId }: Pick<Delivery, 'orderId'>,
    title: string,
    message: string,
  ) {
    try {
      const data = { title, message, type: NotificationType.COURIER };
      await this.notifications.notifyAdmins(data);
      const items = await this.prisma.orderItem.findMany({
        where: { orderId, vendorId: { not: null } },
        distinct: ['vendorId'],
        select: { vendorId: true },
      });
      for (const { vendorId } of items) {
        await this.notifications.notifyVendor(vendorId!, data);
      }
    } catch (error) {
      this.logger.error(`Commande ${orderId} : alerte en échec`, error);
    }
  }
}

/** Quartier ou ville seulement : jamais l'adresse avant l'acceptation. */
function placeOf(order: { address: { addressLine: string; city: string } }) {
  const first = order.address.addressLine.split(', ')[0];
  return isDistrict(first)
    ? `${first}, ${order.address.city}`
    : order.address.city;
}

const brief = (d: FullDelivery) => ({
  id: d.id,
  orderId: d.orderId,
  forMe: d.courierId !== null,
  place: placeOf(d.order),
  pay: d.pay,
  cash:
    d.order.totalAmount -
    (d.order.deliveryPaidAt ? (d.order.deliveryFee ?? 0) : 0),
  deliveryStart: d.order.deliveryStart,
  deliveryEnd: d.order.deliveryEnd,
  wish: wishLabel(d.order),
  items: d.order.items.map((i) => ({
    name: i.name,
    variantName: i.variantName,
    quantity: i.quantity,
  })),
});

const shopsOf = <T>(d: FullDelivery, shops: Map<number, T>) =>
  [...new Set(d.order.items.map((i) => i.vendorId))].flatMap(
    (id) => (id !== null && shops.get(id)) || [],
  );
