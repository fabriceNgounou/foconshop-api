import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Coupon,
  CouponType,
  DeliveryType,
  LoyaltyEntryType,
  LoyaltySource,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  ShipmentStatus,
  VendorStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { InvoiceService } from '../invoice/invoice.service';
import { PromotionService } from '../promotion/promotion.service';
import { isGabon, normalizeCountry } from '../common/country';
import { NotificationService } from '../notifications/notification.service';
import {
  CreateOrderDto,
  CreateOrderItemDto,
} from './dto/create-order-item-dto';
import {
  OrderStep,
  UpdateOrderDetailsDto,
} from './dto/update-order-status.dto';

type Tx = Prisma.TransactionClient;

/** Qui agit sur la commande : l'administrateur, un vendeur ou le client. */
export type OrderActor =
  | { role: 'admin' }
  | { role: 'vendor'; vendorId: number }
  | { role: 'client'; userId: number };

/** 1 point = 1 FCFA, utilisable à partir de ce solde. */
export const MIN_LOYALTY_POINTS = 1000;

const RANK = {
  CREATED: 1,
  IN_TRANSIT: 2,
  OUT_FOR_DELIVERY: 3,
  DELIVERED: 4,
} as const;

const STEP_LABELS: Record<OrderStep, string> = {
  CONFIRMED: 'Commande confirmée',
  IN_TRANSIT: 'Commande expédiée',
  OUT_FOR_DELIVERY: 'Livreur en route',
  DELIVERED: 'Commande livrée et payée',
  CANCELLED: 'Commande annulée',
};

const ORDER_INCLUDE = {
  items: {
    include: {
      variant: {
        include: {
          media: { take: 1, orderBy: { createdAt: 'asc' } },
          product: {
            include: { media: { take: 1, orderBy: { createdAt: 'asc' } } },
          },
        },
      },
    },
  },
  address: true,
  payment: true,
  shipment: { include: { events: { orderBy: { createdAt: 'asc' } } } },
  user: { select: { id: true, username: true, email: true, phone: true } },
} satisfies Prisma.OrderInclude;

export type FullOrder = Prisma.OrderGetPayload<{
  include: typeof ORDER_INCLUDE;
}>;

const normalizeCity = (city: string) =>
  city
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Écrites avec le Cameroun comme pays, ces villes n'ont pas le tarif « autre ville ». */
const GABON_CITIES = new Set([
  'libreville',
  'akanda',
  'owendo',
  'port-gentil',
  'port gentil',
  'franceville',
  'oyem',
  'moanda',
  'mouila',
  'lambarene',
  'bitam',
  'gabon',
]);

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly invoiceService: InvoiceService,
    private readonly promotionService: PromotionService,
    private readonly notificationService: NotificationService,
  ) {}

  /* ------------------------------- LECTURE -------------------------------- */

  findMyOrders(userId: number) {
    return this.prisma.order.findMany({
      where: { userId },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOneMyOrder(orderId: number, userId: number) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_INCLUDE,
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    return order;
  }

  async getOrderStatus(orderId: number, userId: number) {
    const order = await this.findOneMyOrder(orderId, userId);
    return {
      orderId: order.id,
      orderStatus: order.status,
      shipmentStatus: order.shipment?.status ?? null,
    };
  }

  /** Suivi sans compte : il faut le numéro de commande ET le téléphone. */
  async track(orderId: number, phone: string) {
    const digits = (value: string) => value.replace(/\D/g, '').slice(-8);
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    if (!order || digits(order.address.phone) !== digits(phone)) {
      throw new NotFoundException(
        'Aucune commande ne correspond à ce numéro et à ce téléphone',
      );
    }
    return {
      id: order.id,
      status: order.status,
      createdAt: order.createdAt,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      discountAmount: order.discountAmount + order.loyaltyPointsUsed,
      totalAmount: order.totalAmount,
      shipmentStatus: order.shipment?.status ?? null,
      tracking:
        order.shipment?.events.map((e) => ({
          label: e.label,
          date: e.createdAt,
        })) ?? [],
      items: order.items.map((i) => ({
        name: i.name,
        variantName: i.variantName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        image:
          i.variant?.media[0]?.url ?? i.variant?.product.media[0]?.url ?? null,
      })),
    };
  }

  findAll() {
    return this.prisma.order.findMany({
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Le vendeur ne voit que ses propres articles dans une commande partagée. */
  async findOrdersForVendor(vendorId: number) {
    const orders = await this.prisma.order.findMany({
      where: { items: { some: { vendorId } } },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return orders.map((order) => ({
      ...order,
      items: order.items.filter((item) => item.vendorId === vendorId),
    }));
  }

  /* --------------------------------- PRIX --------------------------------- */

  /** Seul calcul de prix de la boutique : le site n'envoie jamais de montant. */
  async quote(items: CreateOrderItemDto[], city?: string, country?: string) {
    const gabon = isGabon(country);
    const quantities = new Map<number, number>();
    for (const { variantId, quantity } of items) {
      quantities.set(variantId, (quantities.get(variantId) ?? 0) + quantity);
    }

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: [...quantities.keys()] } },
      include: { product: { include: { vendor: true } } },
    });
    const byId = new Map(variants.map((variant) => [variant.id, variant]));

    const lines = await Promise.all(
      [...quantities].map(async ([variantId, quantity]) => {
        const variant = byId.get(variantId);
        const vendor = variant?.product.vendor;
        if (
          !variant ||
          vendor?.status !== VendorStatus.APPROVED ||
          !variant.product.isActive
        ) {
          throw new NotFoundException(
            `Un article de votre panier n'est plus disponible${variant ? ` : ${variant.product.title}` : ''}`,
          );
        }
        if (variant.stock < quantity) {
          throw new BadRequestException(
            this.outOfStock(variant, variant.product),
          );
        }
        const price = gabon ? variant.priceGabon : variant.price;
        if (price === null) {
          throw new BadRequestException(
            `${variant.product.title} (${variant.name}) n'est pas encore vendu au Gabon`,
          );
        }
        const promo = await this.promotionService.getActivePromotion(
          variant.productId,
        );
        const unitPrice = Math.round(
          this.promotionService.applyPromotion(price, promo),
        );
        const sameCity =
          !gabon &&
          !!city &&
          normalizeCity(city) === normalizeCity(vendor.city);
        return { variant, vendor, quantity, promo, price, unitPrice, sameCity };
      }),
    );

    const subtotal = lines.reduce(
      (sum, l) => sum + l.unitPrice * l.quantity,
      0,
    );
    const fees = lines.map((l) => {
      if (gabon) return l.variant.deliveryFeeGabon;
      // Sans ville, ou hors du Cameroun, les frais sont fixés au téléphone.
      if (!city?.trim() || GABON_CITIES.has(normalizeCity(city))) return null;
      return l.sameCity
        ? l.variant.intraCityDeliveryFee
        : l.variant.interCityDeliveryFee;
    });
    // Un seul article aux frais inconnus, et tout se décide au téléphone.
    const known = fees.filter((fee) => fee !== null);
    const deliveryFee =
      known.length === fees.length ? Math.max(...known) : null;

    return {
      items: lines.map((l) => ({
        variantId: l.variant.id,
        productId: l.variant.productId,
        vendorId: l.vendor.id,
        name: l.variant.product.title,
        variantName: l.variant.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        originalUnitPrice: l.promo ? l.price : null,
        total: l.unitPrice * l.quantity,
        promotionApplied: !!l.promo,
      })),
      subtotal,
      deliveryFee,
      total: subtotal + (deliveryFee ?? 0),
      deliveryType: lines.every((l) => l.sameCity)
        ? DeliveryType.INTRA_CITY
        : DeliveryType.INTER_CITY,
      deliveryCity: city?.trim() ?? '',
      vendorCity: lines[0].vendor.city,
    };
  }

  private outOfStock(
    variant: { name: string; stock: number },
    product: { title: string },
  ) {
    return variant.stock > 0
      ? `Il ne reste que ${variant.stock} exemplaire(s) de ${product.title} (${variant.name})`
      : `${product.title} (${variant.name}) est en rupture de stock`;
  }

  /* ------------------------------- CRÉATION ------------------------------- */

  async createGuestOrder(dto: CreateOrderDto) {
    if (dto.couponCode || dto.useLoyaltyPoints) {
      throw new BadRequestException(
        'Connectez-vous pour utiliser un code promo ou vos points',
      );
    }
    return this.placeOrder(null, dto);
  }

  createAuthenticatedUserOrder(userId: number, dto: CreateOrderDto) {
    return this.placeOrder(userId, dto);
  }

  async placeOrder(
    userId: number | null,
    dto: CreateOrderDto,
    addressId?: number,
  ) {
    const quote = await this.quote(
      dto.items,
      dto.address.city,
      dto.address.country,
    );

    const orderId = await this.prisma.$transaction(async (tx) => {
      // Le stock est réservé de façon atomique : deux clients ne peuvent pas
      // acheter le même dernier exemplaire.
      for (const item of quote.items) {
        const { count } = await tx.productVariant.updateMany({
          where: { id: item.variantId, stock: { gte: item.quantity } },
          data: { stock: { decrement: item.quantity } },
        });
        if (count === 0) {
          throw new BadRequestException(
            `${item.name} (${item.variantName}) vient d'être vendu`,
          );
        }
      }

      const coupon =
        userId && dto.couponCode
          ? await this.takeCoupon(tx, userId, dto.couponCode)
          : null;
      const discountAmount = coupon
        ? Math.round(
            coupon.type === CouponType.PERCENTAGE
              ? (quote.subtotal * Math.min(coupon.value, 100)) / 100
              : Math.min(coupon.value, quote.subtotal),
          )
        : 0;
      const loyaltyPointsUsed =
        userId && dto.useLoyaltyPoints
          ? await this.takePoints(tx, userId, quote.subtotal - discountAmount)
          : 0;
      const totalAmount = quote.total - discountAmount - loyaltyPointsUsed;

      const { fullName, phone, addressLine, city, country } = dto.address;
      const details = {
        userId,
        fullName,
        phone,
        addressLine: addressLine ?? '',
        city: city ?? '',
        country: normalizeCountry(country),
      };
      const address = addressId
        ? { id: addressId }
        : // Un client connecté garde une seule fiche par adresse.
          (userId && (await tx.address.findFirst({ where: details }))) ||
          (await tx.address.create({ data: details }));

      const order = await tx.order.create({
        data: {
          userId,
          ...(userId
            ? {}
            : {
                guestName: dto.guestName || fullName,
                guestPhone: dto.guestPhone || phone,
                guestEmail: dto.guestEmail,
              }),
          addressId: address.id,
          subtotal: quote.subtotal,
          deliveryFee: quote.deliveryFee,
          totalAmount,
          couponCode: coupon?.code,
          discountAmount,
          loyaltyPointsUsed,
          deliveryType: quote.deliveryType,
          deliveryCity: quote.deliveryCity,
          vendorCity: quote.vendorCity,
          items: {
            create: quote.items.map((item) => ({
              variantId: item.variantId,
              productId: item.productId,
              vendorId: item.vendorId,
              name: item.name,
              variantName: item.variantName,
              unitPrice: item.unitPrice,
              originalUnitPrice: item.originalUnitPrice,
              quantity: item.quantity,
            })),
          },
          payment: {
            create: { method: PaymentMethod.COD, amount: totalAmount },
          },
          shipment: {
            create: { events: { create: { label: 'Commande reçue' } } },
          },
        },
      });

      if (coupon && userId) {
        await tx.couponUsage.create({
          data: {
            couponId: coupon.id,
            userId,
            orderId: order.id,
            discountAmount,
          },
        });
      }
      if (loyaltyPointsUsed && userId) {
        await this.addLoyaltyEntry(tx, userId, -loyaltyPointsUsed, order.id);
      }
      await tx.invoice.create({
        data: {
          orderId: order.id,
          userId,
          reference: `INV-${new Date().getFullYear()}-${String(order.id).padStart(6, '0')}`,
          type: 'DIGITAL',
          total: totalAmount,
        },
      });
      return order.id;
    });

    const order = await this.findFull(orderId);
    // La commande est enregistrée : un e-mail en panne ne doit pas la bloquer
    // ni faire attendre le client.
    void this.announceNewOrder(order);
    return order;
  }

  private async findFull(id: number) {
    return this.prisma.order.findUniqueOrThrow({
      where: { id },
      include: ORDER_INCLUDE,
    });
  }

  private async takeCoupon(
    tx: Tx,
    userId: number,
    rawCode: string,
  ): Promise<Coupon> {
    const code = rawCode.trim().toUpperCase();
    // Verrou : la limite d'utilisation tient même avec des commandes simultanées.
    await tx.$queryRaw`SELECT id FROM "Coupon" WHERE code = ${code} FOR UPDATE`;
    const coupon = await tx.coupon.findUnique({ where: { code } });
    if (
      !coupon?.isActive ||
      (coupon.expiresAt && coupon.expiresAt < new Date()) ||
      (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses)
    ) {
      throw new BadRequestException('Code promo invalide ou expiré');
    }
    const used = await tx.couponUsage.findUnique({
      where: { couponId_userId: { couponId: coupon.id, userId } },
    });
    if (used)
      throw new BadRequestException('Vous avez déjà utilisé ce code promo');
    return tx.coupon.update({
      where: { id: coupon.id },
      data: { usedCount: { increment: 1 } },
    });
  }

  private async takePoints(tx: Tx, userId: number, max: number) {
    await tx.$queryRaw`SELECT id FROM "LoyaltyWallet" WHERE "userId" = ${userId} FOR UPDATE`;
    const wallet = await tx.loyaltyWallet.findUnique({ where: { userId } });
    if (!wallet || wallet.balance < MIN_LOYALTY_POINTS) {
      throw new BadRequestException(
        `Il faut au moins ${MIN_LOYALTY_POINTS} points pour les utiliser`,
      );
    }
    return Math.max(0, Math.min(wallet.balance, Math.floor(max)));
  }

  /** Points positifs = gagnés, négatifs = dépensés. */
  private async addLoyaltyEntry(
    tx: Tx,
    userId: number,
    points: number,
    orderId: number,
    source: LoyaltySource = LoyaltySource.ORDER,
  ) {
    if (points === 0) return;
    const wallet = await tx.loyaltyWallet.upsert({
      where: { userId },
      create: { userId, balance: Math.max(0, points) },
      update: { balance: { increment: points } },
    });
    await tx.loyaltyEntry.create({
      data: {
        walletId: wallet.id,
        userId,
        type: points > 0 ? LoyaltyEntryType.EARN : LoyaltyEntryType.SPEND,
        source,
        points: Math.abs(points),
        reference: `ORDER_${orderId}`,
      },
    });
  }

  /* -------------------------------- SUIVI --------------------------------- */

  async setStep(orderId: number, step: OrderStep, actor: OrderActor) {
    await this.prisma.$transaction(async (tx) => {
      // Verrou : un double clic ne rend pas deux fois le stock ou les points.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true, shipment: true, payment: true },
      });
      if (!order) throw new NotFoundException('Commande introuvable');
      this.assertCanAct(order, actor);

      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cette commande est déjà annulée');
      }
      const current = order.shipment
        ? order.status === OrderStatus.PENDING &&
          order.shipment.status === ShipmentStatus.CREATED
          ? 0
          : RANK[order.shipment.status]
        : order.status === OrderStatus.PAID
          ? RANK.DELIVERED // anciennes commandes payées, sans suivi
          : order.status === OrderStatus.CONFIRMED
            ? RANK.CREATED
            : 0;

      if (step === 'CANCELLED') {
        if (current >= RANK.IN_TRANSIT && actor.role === 'client') {
          throw new BadRequestException(
            'Votre commande est déjà en route : appelez-nous pour l’annuler',
          );
        }
        if (
          (current === RANK.DELIVERED || order.status === OrderStatus.PAID) &&
          actor.role !== 'admin'
        ) {
          throw new BadRequestException(
            'Seul un administrateur peut annuler une commande payée',
          );
        }
        return this.cancel(tx, order, current === RANK.DELIVERED);
      }

      if (actor.role === 'client') {
        throw new ForbiddenException(
          'Vous pouvez seulement annuler la commande',
        );
      }
      const target = step === 'CONFIRMED' ? RANK.CREATED : RANK[step];
      if (target <= current) {
        throw new BadRequestException(
          `Cette commande a déjà passé l'étape « ${STEP_LABELS[step]} »`,
        );
      }

      const event = { label: STEP_LABELS[step] };
      const status = step === 'CONFIRMED' ? ShipmentStatus.CREATED : step;
      await tx.shipment.upsert({
        where: { orderId },
        create: { orderId, status, events: { create: event } },
        update: { status, events: { create: event } },
      });
      if (step === 'DELIVERED') return this.complete(tx, order);
      if (order.status === OrderStatus.PENDING) {
        await tx.order.update({
          where: { id: orderId },
          data: { status: OrderStatus.CONFIRMED },
        });
      }
    });

    const order = await this.findFull(orderId);
    void this.announceStep(order, step);
    return order;
  }

  private assertCanAct(
    order: { userId: number | null; items: { vendorId: number | null }[] },
    actor: OrderActor,
  ) {
    if (actor.role === 'client' && order.userId !== actor.userId) {
      throw new NotFoundException('Commande introuvable');
    }
    if (actor.role === 'vendor') {
      const mine = order.items.filter((i) => i.vendorId === actor.vendorId);
      if (mine.length === 0)
        throw new NotFoundException('Commande introuvable');
      if (mine.length < order.items.length) {
        throw new ForbiddenException(
          "Cette commande contient des articles d'autres vendeurs : seul l'administrateur peut la faire avancer",
        );
      }
    }
  }

  /** Livrée = encaissée : c'est le principe du paiement à la livraison. */
  private async complete(
    tx: Tx,
    order: {
      id: number;
      userId: number | null;
      status: OrderStatus;
      totalAmount: number;
    },
  ) {
    if (order.status === OrderStatus.PAID) return;
    await tx.order.update({
      where: { id: order.id },
      data: { status: OrderStatus.PAID },
    });
    await tx.payment.upsert({
      where: { orderId: order.id },
      create: {
        orderId: order.id,
        method: PaymentMethod.COD,
        amount: order.totalAmount,
        status: PaymentStatus.SUCCESS,
      },
      update: { status: PaymentStatus.SUCCESS, amount: order.totalAmount },
    });
    if (!order.userId) return;

    await this.addLoyaltyEntry(
      tx,
      order.userId,
      Math.floor(order.totalAmount / 100),
      order.id,
    );
    const referral = await tx.referral.findFirst({
      where: { refereeId: order.userId, rewardGiven: false },
    });
    if (referral) {
      await tx.referral.update({
        where: { id: referral.id },
        data: { rewardGiven: true },
      });
      await this.addLoyaltyEntry(
        tx,
        referral.referrerId,
        200,
        order.id,
        LoyaltySource.REFERRAL,
      );
    }
  }

  private async cancel(
    tx: Tx,
    order: Prisma.OrderGetPayload<{ include: { items: true; payment: true } }>,
    wasDelivered: boolean,
  ) {
    for (const item of order.items) {
      if (item.variantId === null) continue;
      await tx.productVariant.update({
        where: { id: item.variantId },
        data: { stock: { increment: item.quantity } },
      });
    }
    await tx.order.update({
      where: { id: order.id },
      data: { status: OrderStatus.CANCELLED },
    });
    await tx.payment.updateMany({
      where: { orderId: order.id },
      data: { status: PaymentStatus.FAILED },
    });
    await tx.invoice.updateMany({
      where: { orderId: order.id },
      data: { status: 'CANCELLED' },
    });

    if (order.userId) {
      await this.addLoyaltyEntry(
        tx,
        order.userId,
        order.loyaltyPointsUsed,
        order.id,
      );
      if (wasDelivered) {
        const earned = await tx.loyaltyEntry.findFirst({
          where: {
            userId: order.userId,
            reference: `ORDER_${order.id}`,
            type: LoyaltyEntryType.EARN,
            source: LoyaltySource.ORDER,
          },
          orderBy: { createdAt: 'asc' },
        });
        const wallet = await tx.loyaltyWallet.findUnique({
          where: { userId: order.userId },
        });
        await this.addLoyaltyEntry(
          tx,
          order.userId,
          -Math.min(earned?.points ?? 0, wallet?.balance ?? 0),
          order.id,
        );
      }
    }
    // Le code promo redevient utilisable par ce client.
    const usage = await tx.couponUsage.findFirst({
      where: { orderId: order.id },
    });
    if (usage) {
      await tx.couponUsage.delete({ where: { id: usage.id } });
      await tx.coupon.update({
        where: { id: usage.couponId },
        data: { usedCount: { decrement: 1 } },
      });
    }
  }

  /** Frais et adresse complétés par l'administrateur après l'appel. */
  async updateDetails(orderId: number, dto: UpdateOrderDetailsDto) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('Commande introuvable');
      if (
        order.status !== OrderStatus.PENDING &&
        order.status !== OrderStatus.CONFIRMED
      ) {
        throw new BadRequestException('Cette commande est déjà terminée');
      }
      const totalAmount =
        order.totalAmount -
        (order.deliveryFee ?? 0) +
        (dto.deliveryFee ?? order.deliveryFee ?? 0);

      // L'adresse peut servir à d'autres commandes : on n'en change pas une partagée.
      if (dto.city !== undefined || dto.addressLine !== undefined) {
        const current = await tx.address.findUniqueOrThrow({
          where: { id: order.addressId },
        });
        const address = await tx.address.create({
          data: {
            fullName: current.fullName,
            phone: current.phone,
            country: current.country,
            city: dto.city?.trim() ?? current.city,
            addressLine: dto.addressLine?.trim() ?? current.addressLine,
          },
        });
        await tx.order.update({
          where: { id: orderId },
          data: { addressId: address.id, deliveryCity: address.city },
        });
      }
      await tx.order.update({
        where: { id: orderId },
        data: {
          deliveryFee: dto.deliveryFee ?? order.deliveryFee,
          totalAmount,
        },
      });
      await tx.payment.updateMany({
        where: { orderId },
        data: { amount: totalAmount },
      });
      await tx.invoice.updateMany({
        where: { orderId },
        data: { total: totalAmount },
      });
    });
    return this.findFull(orderId);
  }

  async deleteOrder(orderId: number) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { shipment: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    // Une commande encore en cours rend d'abord son stock et ses points.
    if (
      order.status === OrderStatus.PENDING ||
      order.status === OrderStatus.CONFIRMED
    ) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
        const locked = await tx.order.findUniqueOrThrow({
          where: { id: orderId },
          include: { items: true, payment: true },
        });
        if (locked.status !== OrderStatus.CANCELLED) {
          await this.cancel(tx, locked, false);
        }
      });
    }
    await this.prisma.order.delete({ where: { id: orderId } });
    return { message: 'Commande supprimée' };
  }

  /* ----------------------------- MESSAGES --------------------------------- */

  private customerEmail(order: FullOrder) {
    return order.user?.email ?? order.guestEmail ?? null;
  }

  private async announceNewOrder(order: FullOrder) {
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        this.logger.error(`Commande ${order.id} : ${what} en échec`, error);
      }
    };

    await attempt('notifications', () =>
      this.notificationService.notifyNewOrder(order),
    );
    await attempt('e-mail aux responsables', async () => {
      const vendorIds = order.items.flatMap((i) => i.vendorId ?? []);
      const staff = await this.prisma.user.findMany({
        where: {
          OR: [
            { role: 'ADMIN' },
            { vendor: { some: { id: { in: vendorIds } } } },
          ],
        },
        select: { email: true, role: true, vendor: { select: { id: true } } },
      });
      for (const person of staff) {
        const own = new Set(person.vendor.map((v) => v.id));
        await attempt('e-mail à un responsable', () =>
          this.emailService.sendNewOrderAlert(
            person.email,
            {
              ...order,
              items:
                person.role === 'ADMIN'
                  ? order.items
                  : order.items.filter(
                      (i) => i.vendorId && own.has(i.vendorId),
                    ),
            },
            person.role === 'ADMIN',
          ),
        );
      }
    });

    const email = this.customerEmail(order);
    if (email) {
      await attempt('e-mail au client', async () => {
        const pdf = await this.buildPdf(order);
        await this.emailService.sendOrderConfirmation(email, order, pdf);
      });
    }
  }

  private async buildPdf(order: FullOrder) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { orderId: order.id },
    });
    return this.invoiceService.generateInvoicePdf({
      invoiceRef: invoice?.reference ?? `INV-${order.id}`,
      orderId: order.id,
      orderDate: order.createdAt,
      paid: order.status === OrderStatus.PAID,
      customer: {
        name: order.address.fullName,
        email: this.customerEmail(order),
        phone: order.address.phone,
      },
      items: order.items.map((i) => ({
        name: i.variantName ? `${i.name} - ${i.variantName}` : i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        total: i.unitPrice * i.quantity,
        originalUnitPrice: i.originalUnitPrice,
      })),
      subtotal: order.subtotal,
      discount: order.discountAmount + order.loyaltyPointsUsed,
      deliveryFee: order.deliveryFee,
      totalAmount: order.totalAmount,
    });
  }

  /** Bon de commande ou facture : le client, l'administrateur, ou l'unique vendeur. */
  async getPdf(
    orderId: number,
    user: { sub: number; role: string; vendorId: number | null },
  ) {
    const order = await this.findFull(orderId);
    const allowed =
      user.role === 'ADMIN' ||
      order.userId === user.sub ||
      (user.vendorId !== null &&
        order.items.every((i) => i.vendorId === user.vendorId));
    if (!allowed) throw new NotFoundException('Commande introuvable');
    return this.buildPdf(order);
  }

  private async announceStep(order: FullOrder, step: OrderStep) {
    try {
      await this.notificationService.notifyOrderStep(order, step);
      const email = this.customerEmail(order);
      if (email) await this.emailService.sendOrderStep(email, order, step);
    } catch (error) {
      this.logger.error(
        `Commande ${order.id} : annonce « ${step} » en échec`,
        error,
      );
    }
  }
}
