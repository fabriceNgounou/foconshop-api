import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Coupon,
  CouponType,
  Delivery,
  DeliveryStatus,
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
import { samePhone } from '../common/phone';
import { EmailService } from '../email/email.service';
import { InvoiceService } from '../invoice/invoice.service';
import { PromotionService } from '../promotion/promotion.service';
import {
  dayInLibreville,
  deliveryLabel,
  DeliveryPlan,
  offerFor,
  wishLabel,
} from '../common/delivery';
import { findPlace, GREATER_LIBREVILLE, isDistrict } from '../common/gabon';
import { deleteUpload } from '../common/uploads';
import { TAKEN, UNSETTLED } from '../couriers/settled';
import { claimKey, isClaimKey } from './claim-key';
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
  | { role: 'client'; userId: number }
  | { role: 'courier'; courierId: number };

/** Étapes que fait le livreur, et l'état d'où il part. */
const COURIER_STEPS: Partial<
  Record<OrderStep, { from: DeliveryStatus; label?: string }>
> = {
  IN_TRANSIT: { from: 'ACCEPTED', label: 'Colis récupéré par' },
  OUT_FOR_DELIVERY: { from: 'PICKED_UP', label: 'En route avec' },
  DELIVERED: { from: 'ON_THE_WAY' },
};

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
  // Sans le code de remise ni l'argent : le vendeur lit aussi cette liste.
  deliveries: {
    take: 1,
    orderBy: { id: 'desc' },
    select: {
      id: true,
      status: true,
      courierName: true,
      courierPhone: true,
      pickedUpAt: true,
      cancelReason: true,
      pay: true,
      payPaidAt: true,
      // À qui elle est proposée, avant sa réponse
      courier: { select: { fullName: true, phone: true } },
    },
  },
  // Étoiles déjà données par le client
  Ratings: { select: { productId: true, value: true } },
} satisfies Prisma.OrderInclude;

export type FullOrder = Prisma.OrderGetPayload<{
  include: typeof ORDER_INCLUDE;
}>;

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

  async findMyOrders(userId: number) {
    const orders = await this.prisma.order.findMany({
      where: { userId },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    const couriers = await this.couriersFor(orders);
    return orders.map(({ deliveries: _, ...order }) => ({
      ...order,
      courier: couriers.get(order.id) ?? null,
    }));
  }

  /** Ce que le client voit de son livreur : prénom, téléphone et code de remise. */
  private async couriersFor(orders: { id: number }[]) {
    const active = await this.prisma.delivery.findMany({
      where: {
        orderId: { in: orders.map((o) => o.id) },
        status: { in: [...TAKEN] },
      },
      orderBy: { id: 'asc' },
    });
    return new Map(
      active.map((d) => [
        d.orderId,
        {
          name: d.courierName?.split(' ')[0] ?? 'Livreur',
          phone: d.pickedUpAt ? d.courierPhone : null,
          code: d.code,
        },
      ]),
    );
  }

  async findOneMyOrder(orderId: number, userId: number) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_INCLUDE,
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    const { deliveries: _deliveries, ...mine } = order;
    return mine;
  }

  async getOrderStatus(orderId: number, userId: number) {
    const order = await this.findOneMyOrder(orderId, userId);
    return {
      orderId: order.id,
      orderStatus: order.status,
      shipmentStatus: order.shipment?.status ?? null,
    };
  }

  /**
   * Rattache au compte une commande passée sans compte. La clé n'est donnée
   * qu'au téléphone qui a commandé : un numéro deviné ne suffit pas.
   */
  async claim(userId: number, orders: { id: number; key: string }[]) {
    const mine = orders.filter((o) => isClaimKey(o.id, o.key)).map((o) => o.id);
    const { count } = await this.prisma.order.updateMany({
      where: { id: { in: mine }, userId: null },
      data: { userId },
    });
    return { added: count };
  }

  /** Suivi sans compte : il faut le numéro de commande ET le téléphone. */
  async track(orderId: number, phone: string, key?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    if (!order || !samePhone(order.address.phone, phone)) {
      throw new NotFoundException(
        'Aucune commande ne correspond à ce numéro et à ce téléphone',
      );
    }
    const courier = (await this.couriersFor([order])).get(order.id);
    return {
      id: order.id,
      status: order.status,
      createdAt: order.createdAt,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      deliveryStart: order.deliveryStart,
      deliveryEnd: order.deliveryEnd,
      prepayDelivery: order.prepayDelivery,
      wishedDay: order.wishedDay,
      wishedTime: order.wishedTime,
      // Le livreur connaît aussi le numéro et le téléphone : ils n'ouvrent pas le code.
      courier: courier
        ? {
            ...courier,
            code: isClaimKey(orderId, key ?? '') ? courier.code : null,
          }
        : null,
      deliveryPaidAt: order.deliveryPaidAt,
      discountAmount: order.discountAmount + order.loyaltyPointsUsed,
      totalAmount: order.totalAmount,
      shipmentStatus: order.shipment?.status ?? null,
      tracking:
        order.shipment?.events.map((e) => ({
          label: e.label,
          date: e.createdAt,
        })) ?? [],
      items: order.items.map((i) => ({
        // Vide si le produit n'existe plus : on ne peut plus le noter.
        productId: i.variant?.product.id ?? null,
        rating:
          order.Ratings.find((r) => r.productId === i.productId)?.value ?? null,
        name: i.name,
        variantName: i.variantName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        image:
          i.variant?.media[0]?.url ?? i.variant?.product.media[0]?.url ?? null,
      })),
    };
  }

  async findAll() {
    const orders = await this.prisma.order.findMany({
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    // Pour inviter le client à créer un compte : la clé part dans son WhatsApp.
    return orders.map((o) =>
      o.userId ? o : { ...o, claimKey: claimKey(o.id) },
    );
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
  async quote(items: CreateOrderItemDto[], placeName?: string) {
    const place = findPlace(placeName);
    const now = new Date();
    const quantities = new Map<number, number>();
    for (const { variantId, quantity } of items) {
      quantities.set(variantId, (quantities.get(variantId) ?? 0) + quantity);
    }

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: [...quantities.keys()] } },
      include: { product: { include: { vendor: true } } },
    });
    const byId = new Map(variants.map((variant) => [variant.id, variant]));
    // Le rabais compte tous les modèles du même produit.
    const bought = new Map<number, number>();
    for (const { id, productId } of variants) {
      bought.set(
        productId,
        (bought.get(productId) ?? 0) + (quantities.get(id) ?? 0),
      );
    }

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
        const { unitPrice, promotionApplied } =
          await this.promotionService.priceFor(
            variant,
            bought.get(variant.productId)!,
            now,
          );
        const plan = variant.product.delivery as unknown as DeliveryPlan | null;
        const offer = offerFor(plan, place, now);
        return {
          variant,
          vendor,
          quantity,
          unitPrice,
          promotionApplied,
          offer,
          freeFrom:
            place && isDistrict(place) ? (plan?.freeFrom ?? null) : null,
        };
      }),
    );

    const subtotal = lines.reduce(
      (sum, l) => sum + l.unitPrice * l.quantity,
      0,
    );
    // Un colis par boutique : l'article le plus cher à livrer fixe ses frais.
    // Un seul article sans tarif, et tout se décide au téléphone.
    const spent = new Map<number, number>();
    for (const { vendor, unitPrice, quantity } of lines) {
      spent.set(vendor.id, (spent.get(vendor.id) ?? 0) + unitPrice * quantity);
    }
    const byShop = new Map<number, number>();
    for (const { vendor, offer, freeFrom } of lines) {
      const offered = freeFrom !== null && spent.get(vendor.id)! >= freeFrom;
      byShop.set(
        vendor.id,
        Math.max(byShop.get(vendor.id) ?? 0, offered ? 0 : (offer?.fee ?? 0)),
      );
    }
    const offers = lines.flatMap((l) => l.offer ?? []);
    const known = offers.length === lines.length;
    const deliveryFee = known
      ? [...byShop.values()].reduce((sum, fee) => sum + fee, 0)
      : null;
    // « Encore 3 000 FCFA d'achats et la livraison est gratuite »
    const limits = lines.map((l) => l.freeFrom);
    const freeDeliveryIn =
      deliveryFee && byShop.size === 1 && limits.every((l) => l !== null)
        ? Math.max(...limits) - subtotal
        : null;
    const last = known
      ? offers.reduce((a, b) => (b.start > a.start ? b : a))
      : null;

    return {
      items: lines.map((l) => ({
        variantId: l.variant.id,
        productId: l.variant.productId,
        vendorId: l.vendor.id,
        name: l.variant.product.title,
        variantName: l.variant.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        originalUnitPrice: l.promotionApplied ? l.variant.price : null,
        total: l.unitPrice * l.quantity,
        promotionApplied: l.promotionApplied,
      })),
      subtotal,
      deliveryFee,
      freeDeliveryIn,
      total: subtotal + (deliveryFee ?? 0),
      deliveryStart: last?.start ?? null,
      deliveryEnd: last?.end ?? null,
      place,
      deliveryType:
        place && !isDistrict(place)
          ? DeliveryType.INTER_CITY
          : DeliveryType.INTRA_CITY,
      deliveryCity:
        place && isDistrict(place)
          ? GREATER_LIBREVILLE
          : (place ?? placeName?.trim() ?? ''),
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

  /** La clé permet d'ajouter plus tard la commande à un compte, sans la ressaisir. */
  async createGuestOrder(dto: CreateOrderDto) {
    if (dto.couponCode || dto.useLoyaltyPoints) {
      throw new BadRequestException(
        'Connectez-vous pour utiliser un code promo ou vos points',
      );
    }
    const order = await this.placeOrder(null, dto);
    return { ...order, claimKey: claimKey(order.id) };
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
      dto.address.place || dto.address.city,
    );
    // Une promotion peut finir pendant que le client remplit sa commande.
    if (
      dto.agreedSubtotal !== undefined &&
      dto.agreedSubtotal !== quote.subtotal
    ) {
      throw new ConflictException(
        'Le prix vient de changer : vérifiez-le, puis commandez de nouveau',
      );
    }
    // Jamais d'autres frais ni un autre jour que ceux acceptés par le client.
    const agreed = dto.agreedDelivery;
    if (
      agreed &&
      (agreed.fee !== quote.deliveryFee ||
        new Date(agreed.start).getTime() !== quote.deliveryStart?.getTime())
    ) {
      throw new ConflictException(
        'Les frais ou le jour de livraison viennent de changer : vérifiez-les, puis commandez de nouveau',
      );
    }

    // Le client préfère un autre jour : on n'en annonce aucun avant de l'appeler.
    const otherDay =
      !!dto.wishedDay &&
      !!quote.deliveryStart &&
      dto.wishedDay !== dayInLibreville(quote.deliveryStart);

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

      const { fullName, phone, addressLine, city, country, sex } = dto.address;
      const district = quote.place && isDistrict(quote.place);
      const details = {
        userId,
        fullName,
        phone,
        addressLine: [district && quote.place, addressLine]
          .filter(Boolean)
          .join(', '),
        city: quote.place
          ? quote.deliveryCity
          : (city ?? dto.address.place ?? ''),
        country: country || 'Gabon',
        sex: sex ?? null,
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
          deliveryStart: otherDay ? null : quote.deliveryStart,
          deliveryEnd: otherDay ? null : quote.deliveryEnd,
          prepayDelivery: !!dto.prepayDelivery && !!quote.deliveryFee,
          wishedDay: dto.wishedDay,
          wishedTime: dto.wishedTime,
          note: dto.note || null,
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

  async setStep(
    orderId: number,
    step: OrderStep,
    actor: OrderActor,
    /** Raison d'un livreur qui annule. */
    cancelReason?: string,
  ) {
    let stopped: Delivery | null = null;
    await this.prisma.$transaction(async (tx) => {
      // Verrou : un double clic ne rend pas deux fois le stock ou les points.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true, shipment: true, payment: true },
      });
      if (!order) throw new NotFoundException('Commande introuvable');
      this.assertCanAct(order, actor);
      const delivery = await tx.delivery.findFirst({
        where: { orderId, status: { in: ['PROPOSED', ...TAKEN] } },
        orderBy: { id: 'desc' },
      });
      if (actor.role === 'courier') {
        if (!delivery || delivery.courierId !== actor.courierId) {
          throw new NotFoundException('Livraison introuvable');
        }
        if (
          step === 'CANCELLED'
            ? delivery.status === 'PROPOSED'
            : COURIER_STEPS[step]?.from !== delivery.status
        ) {
          throw new BadRequestException(
            'Suivez les étapes dans l’ordre : colis récupéré, en route, livré',
          );
        }
      }
      if (
        actor.role === 'vendor' &&
        step === 'DELIVERED' &&
        delivery?.pickedUpAt
      ) {
        throw new ForbiddenException(
          'Un livreur a ce colis : lui ou l’administrateur confirme la livraison',
        );
      }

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
        await this.cancel(tx, order, current === RANK.DELIVERED);
        if (delivery) {
          // Le livreur qui annule n'a pas à être prévenu.
          if (actor.role !== 'courier') stopped = delivery;
          await tx.delivery.update({
            where: { id: delivery.id },
            data: { status: 'CANCELLED', closedAt: new Date(), cancelReason },
          });
        }
        return;
      }

      if (actor.role === 'client') {
        throw new ForbiddenException(
          'Vous pouvez seulement annuler la commande',
        );
      }
      const target = step === 'CONFIRMED' ? RANK.CREATED : RANK[step];
      // Le vendeur a pu cocher l'étape avant le livreur.
      const late = target <= current;
      if (late && actor.role !== 'courier') {
        throw new BadRequestException(
          `Cette commande a déjà passé l'étape « ${STEP_LABELS[step]} »`,
        );
      }

      const event = {
        label:
          actor.role === 'courier' && step !== 'DELIVERED'
            ? `${COURIER_STEPS[step]?.label} ${delivery?.courierName?.split(' ')[0]}`
            : STEP_LABELS[step],
      };
      const status = late
        ? order.shipment!.status
        : step === 'CONFIRMED'
          ? ShipmentStatus.CREATED
          : step;
      await tx.shipment.upsert({
        where: { orderId },
        create: { orderId, status, events: { create: event } },
        update: { status, events: { create: event } },
      });
      if (delivery && (actor.role === 'courier' || step === 'DELIVERED')) {
        await this.advanceDelivery(tx, delivery, order, step);
      }
      if (step === 'DELIVERED') return this.complete(tx, order);
      if (order.status === OrderStatus.PENDING) {
        await tx.order.update({
          where: { id: orderId },
          data: { status: OrderStatus.CONFIRMED },
        });
      }
    });

    const order = await this.findFull(orderId);
    void this.announceStep(order, step, stopped);
    return order;
  }

  private async advanceDelivery(
    tx: Tx,
    delivery: Delivery,
    order: {
      totalAmount: number;
      deliveryFee: number | null;
      deliveryPaidAt: Date | null;
    },
    step: OrderStep,
  ) {
    const now = new Date();
    const data: Prisma.DeliveryUpdateInput =
      step === 'IN_TRANSIT'
        ? { status: 'PICKED_UP', pickedUpAt: now }
        : step === 'OUT_FOR_DELIVERY'
          ? { status: 'ON_THE_WAY', departedAt: now }
          : delivery.pickedUpAt
            ? {
                status: 'DELIVERED',
                deliveredAt: now,
                closedAt: now,
                cashDue:
                  order.totalAmount -
                  (order.deliveryPaidAt ? (order.deliveryFee ?? 0) : 0),
              }
            : // L'administrateur a livré lui-même, sans ce livreur.
              { status: 'CANCELLED', closedAt: now };
    await tx.delivery.update({ where: { id: delivery.id }, data });
  }

  assertCanAct(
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

  /** Frais, jour et adresse complétés après l'appel au client. */
  async updateDetails(
    orderId: number,
    dto: UpdateOrderDetailsDto,
    actor: OrderActor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });
      if (!order) throw new NotFoundException('Commande introuvable');
      this.assertCanAct(order, actor);
      if (
        order.status !== OrderStatus.PENDING &&
        order.status !== OrderStatus.CONFIRMED
      ) {
        throw new BadRequestException('Cette commande est déjà terminée');
      }
      const deliveryFee = dto.deliveryFee ?? order.deliveryFee;
      if (
        order.deliveryPaidAt &&
        dto.deliveryPaid !== false &&
        deliveryFee !== order.deliveryFee
      ) {
        throw new BadRequestException(
          'Le client a déjà payé ces frais de livraison',
        );
      }
      if (dto.deliveryPaid && !deliveryFee) {
        throw new BadRequestException("Fixez d'abord les frais de livraison");
      }
      const start = dto.deliveryStart
        ? new Date(dto.deliveryStart)
        : order.deliveryStart;
      const end = dto.deliveryEnd
        ? new Date(dto.deliveryEnd)
        : dto.deliveryStart
          ? null
          : order.deliveryEnd;
      if (start && end && end < start) {
        throw new BadRequestException(
          "L'heure de fin doit venir après l'heure de début",
        );
      }
      const moved =
        start?.getTime() !== order.deliveryStart?.getTime() ||
        end?.getTime() !== order.deliveryEnd?.getTime();
      const paidAt =
        dto.deliveryPaid === undefined
          ? order.deliveryPaidAt
          : dto.deliveryPaid
            ? (order.deliveryPaidAt ?? new Date())
            : null;
      const events = [
        ...(moved && start
          ? [{ label: `Livraison prévue ${deliveryLabel(start, end)}` }]
          : []),
        ...(paidAt && !order.deliveryPaidAt
          ? [{ label: 'Frais de livraison reçus' }]
          : []),
      ];
      if (events.length) {
        await tx.shipment.upsert({
          where: { orderId },
          create: { orderId, events: { create: events } },
          update: { events: { create: events } },
        });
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
            sex: current.sex,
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
          deliveryFee,
          deliveryStart: start,
          deliveryEnd: end,
          deliveryPaidAt: paidAt,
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
    const open = await this.prisma.delivery.findFirst({
      where: { orderId, ...UNSETTLED },
    });
    if (open) {
      throw new BadRequestException(
        `Le livreur ${open.courierName} a encore ce colis, son argent ou son paiement à régler`,
      );
    }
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
    const proofs = await this.prisma.delivery.findMany({
      where: { orderId, placePhotoUrl: { not: null } },
      select: { placePhotoUrl: true },
    });
    await this.prisma.order.delete({ where: { id: orderId } });
    for (const { placePhotoUrl } of proofs) deleteUpload(placePhotoUrl);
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
        place: [order.address.addressLine, order.address.city]
          .filter(Boolean)
          .join(', '),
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
      deliveryDay: order.deliveryStart
        ? deliveryLabel(order.deliveryStart, order.deliveryEnd)
        : null,
      wish: wishLabel(order),
      note: order.note,
      deliveryPaid: !!order.deliveryPaidAt,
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

  private async announceStep(
    order: FullOrder,
    step: OrderStep,
    stopped: Delivery | null,
  ) {
    try {
      if (stopped?.courierId) {
        await this.notificationService.notifyCourier(stopped.courierId, {
          title: `Commande #${order.id} annulée`,
          message: stopped.pickedUpAt
            ? 'Ne la livrez pas et rapportez le colis.'
            : 'Vous n’avez plus à la livrer.',
        });
      }
      const courier =
        step === 'OUT_FOR_DELIVERY' &&
        (await this.couriersFor([order])).get(order.id);
      const extra = courier
        ? `Votre livreur : ${courier.name}. Donnez-lui le code ${courier.code} seulement quand vous avez votre colis.`
        : '';
      await this.notificationService.notifyOrderStep(order, step, extra);
      const email = this.customerEmail(order);
      if (email) {
        await this.emailService.sendOrderStep(email, order, step, extra);
      }
    } catch (error) {
      this.logger.error(
        `Commande ${order.id} : annonce « ${step} » en échec`,
        error,
      );
    }
  }
}
