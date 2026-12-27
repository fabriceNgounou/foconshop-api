// src/reviews/review.service.ts
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationType, OrderStatus } from '@prisma/client';
import { samePhone } from '../common/phone';
import { OrderReviewDto } from './dto/order-review.dto';

@Injectable()
export class ReviewsService {
  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
  ) {}

  /* ========================================================================== */
  /*                       AVIS APRÈS UNE COMMANDE LIVRÉE                       */
  /* ========================================================================== */

  /** Avec ou sans compte : le numéro de commande et le téléphone prouvent l'achat. */
  async reviewOrder({
    orderId,
    phone,
    productId,
    value,
    comment,
  }: OrderReviewDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { address: true, items: { where: { productId } } },
    });
    if (!order || !samePhone(order.address.phone, phone)) {
      throw new NotFoundException(
        'Aucune commande ne correspond à ce numéro et à ce téléphone',
      );
    }
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { vendor: true },
    });
    if (!order.items.length || !product) {
      throw new NotFoundException("Ce produit n'est plus en vente");
    }
    if (order.status !== OrderStatus.PAID) {
      throw new BadRequestException(
        'Vous pourrez donner votre avis dès la livraison',
      );
    }

    const content = comment?.trim() ?? '';
    const where = { orderId_productId: { orderId, productId } };
    const author = {
      orderId,
      productId,
      userId: order.userId,
      // Le prénom seulement : l'avis est public.
      authorName: order.address.fullName.trim().split(/\s+/)[0],
    };
    const known = await this.prisma.rating.findUnique({ where });
    await this.prisma.$transaction([
      this.prisma.rating.upsert({
        where,
        update: { value },
        create: { orderId, productId, userId: order.userId, value },
      }),
      this.prisma.review.upsert({
        where,
        // Changer les étoiles sans réécrire garde le commentaire.
        update: { value, ...(content && { content }) },
        create: { ...author, value, content },
      }),
    ]);

    if (!known && product.vendor) {
      await this.notificationService.createNotification({
        userId: product.vendor.userId,
        title: 'Nouvel avis client',
        message: `${author.authorName} donne ${value}/5 à « ${product.title} »${content && ` : ${content.slice(0, 200)}`}`,
        type: NotificationType.NEW_REVIEW,
      });
    }
    return { value, comment: content };
  }

  /* ========================================================================== */
  /*                            RATING PRODUIT                                  */
  /* ========================================================================== */

  async createRating(userId: number, productId: number, value: number) {
    this.checkValue(value);

    // 1. Vérifier que le produit existe
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { vendor: true },
    });

    if (!product) {
      throw new NotFoundException('Produit introuvable');
    }

    // ✅ 2. VÉRIFIER QUE L'UTILISATEUR A ACHETÉ CE PRODUIT
    const hasPurchased = await this.hasUserPurchasedProduct(userId, productId);
    if (!hasPurchased) {
      throw new BadRequestException(
        'Vous ne pouvez noter que les produits que vous avez achetés',
      );
    }

    // 3. Vérifier si l'utilisateur a déjà noté ce produit
    const existingRating = await this.prisma.rating.findFirst({
      where: {
        userId,
        productId,
        orderId: null,
      },
    });

    if (existingRating) {
      return this.prisma.rating.update({
        where: { id: existingRating.id },
        data: { value },
      });
    }

    // 4. Créer le rating
    const rating = await this.prisma.rating.create({
      data: {
        userId,
        productId,
        value,
      },
    });

    // 🔔 NOTIFICATION VENDEUR
    if (product.vendor) {
      await this.notificationService.createNotification({
        userId: product.vendor.userId,
        title: 'Nouvelle note produit',
        message: `Votre produit "${product.title}" a reçu une note de ${value}/5`,
        type: NotificationType.NEW_RATING,
      });
    }

    return rating;
  }

  /* ========================================================================== */
  /*                            RATING VENDEUR                                  */
  /* ========================================================================== */

  async rateVendor(userId: number, vendorId: number, value: number) {
    this.checkValue(value);

    // 1. Vérifier que le vendeur existe
    const vendor = await this.prisma.vendorProfile.findUnique({
      where: { id: vendorId },
    });

    if (!vendor) {
      throw new NotFoundException('Vendeur introuvable');
    }

    // ✅ 2. VÉRIFIER QUE L'UTILISATEUR A ACHETÉ CHEZ CE VENDEUR
    const hasPurchased = await this.hasUserPurchasedFromVendor(
      userId,
      vendorId,
    );
    if (!hasPurchased) {
      throw new BadRequestException(
        'Vous ne pouvez noter que les vendeurs chez qui vous avez acheté',
      );
    }

    // 3. Vérifier si l'utilisateur a déjà noté ce vendeur
    const existingRating = await this.prisma.rating.findFirst({
      where: {
        userId,
        vendorId,
      },
    });

    if (existingRating) {
      throw new BadRequestException('Vous avez déjà noté ce vendeur');
    }

    // 4. Créer le rating
    const rating = await this.prisma.rating.create({
      data: {
        userId,
        vendorId,
        value,
      },
    });

    // 🔔 NOTIFICATION VENDEUR
    await this.notificationService.createNotification({
      userId: vendor.userId,
      title: 'Nouvelle note vendeur',
      message: `Vous avez reçu une note de ${value}/5 étoiles`,
      type: NotificationType.NEW_RATING,
    });

    return rating;
  }

  /* ========================================================================== */
  /*                            RATING COMMANDE                                 */
  /* ========================================================================== */

  async rateOrder(userId: number, orderId: number, value: number) {
    this.checkValue(value);

    // 1. Vérifier que la commande existe et appartient à l'utilisateur
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('Commande introuvable');
    }

    if (order.userId !== userId) {
      throw new ForbiddenException('Cette commande ne vous appartient pas');
    }

    // 2. Vérifier que la commande est payée
    if (order.status !== OrderStatus.PAID) {
      throw new BadRequestException(
        'Vous ne pouvez noter que les commandes livrées',
      );
    }

    // 3. Vérifier si l'utilisateur a déjà noté cette commande
    const existingRating = await this.prisma.rating.findFirst({
      where: { userId, orderId, productId: null },
    });

    if (existingRating) {
      throw new BadRequestException('Vous avez déjà noté cette commande');
    }

    // 4. Créer le rating
    const rating = await this.prisma.rating.create({
      data: {
        userId,
        orderId,
        value,
      },
    });

    return rating;
  }

  /* ========================================================================== */
  /*                            UPDATE RATING                                   */
  /* ========================================================================== */

  async updateRating(userId: number, ratingId: number, value: number) {
    this.checkValue(value);

    const rating = await this.prisma.rating.findUnique({
      where: { id: ratingId },
    });

    if (!rating) {
      throw new NotFoundException('Note introuvable');
    }

    if (rating.userId !== userId) {
      throw new ForbiddenException(
        'Vous ne pouvez modifier que vos propres notes',
      );
    }

    return this.prisma.rating.update({
      where: { id: ratingId },
      data: { value },
    });
  }

  /* ========================================================================== */
  /*                            CREATE REVIEW                                   */
  /* ========================================================================== */

  async createReview(userId: number, productId: number, content: string) {
    if (
      typeof content !== 'string' ||
      !content.trim() ||
      content.length > 2000
    ) {
      throw new BadRequestException(
        'Écrivez un commentaire (2000 caractères maximum)',
      );
    }

    // 1. Vérifier que le produit existe
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { vendor: true },
    });

    if (!product) {
      throw new NotFoundException('Produit introuvable');
    }

    // ✅ 2. VÉRIFIER QUE L'UTILISATEUR A ACHETÉ CE PRODUIT
    const hasPurchased = await this.hasUserPurchasedProduct(userId, productId);
    if (!hasPurchased) {
      throw new BadRequestException(
        'Vous ne pouvez commenter que les produits que vous avez achetés',
      );
    }

    // 3. Créer le review
    const review = await this.prisma.review.create({
      data: {
        userId,
        productId,
        content,
      },
    });

    // 🔔 NOTIFICATION VENDEUR
    if (product.vendor) {
      await this.notificationService.createNotification({
        userId: product.vendor.userId,
        title: 'Nouveau commentaire',
        message: `Nouveau commentaire sur "${product.title}"`,
        type: NotificationType.NEW_REVIEW,
      });
    }

    return review;
  }

  /* ========================================================================== */
  /*                            DELETE REVIEW                                   */
  /* ========================================================================== */

  /** `userId` null : l'administrateur peut supprimer tout commentaire. */
  async deleteReview(userId: number | null, reviewId: number) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
    });

    if (!review) {
      throw new NotFoundException('Commentaire introuvable');
    }

    if (userId !== null && review.userId !== userId) {
      throw new ForbiddenException(
        'Vous ne pouvez supprimer que vos propres commentaires',
      );
    }

    // Les étoiles partent avec l'avis.
    const { orderId, productId } = review;
    await this.prisma.$transaction([
      this.prisma.review.delete({ where: { id: reviewId } }),
      this.prisma.rating.deleteMany({
        where: orderId
          ? { orderId, productId }
          : { userId: review.userId, productId, orderId: null },
      }),
    ]);

    return { message: 'Commentaire supprimé avec succès' };
  }

  /* ========================================================================== */
  /*                          GET PRODUCT RATINGS                               */
  /* ========================================================================== */

  async getProductRatings(productId: number) {
    const ratings = await this.prisma.rating.findMany({
      where: { productId },
      select: {
        id: true,
        value: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            username: true,
          },
        },
      },
    });

    const total = ratings.length;
    const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

    ratings.forEach((r) => {
      distribution[r.value]++;
    });

    const avg =
      total > 0 ? ratings.reduce((sum, r) => sum + r.value, 0) / total : 0;

    return {
      count: total,
      average: Number(avg.toFixed(2)),
      distribution,
      ratings,
    };
  }

  /* ========================================================================== */
  /*                          GET VENDOR RATINGS                                */
  /* ========================================================================== */

  async getVendorRatings(vendorId: number) {
    const ratings = await this.prisma.rating.findMany({
      where: { vendorId },
      select: {
        id: true,
        value: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            username: true,
          },
        },
      },
    });

    const total = ratings.length;
    const avg =
      total > 0 ? ratings.reduce((sum, r) => sum + r.value, 0) / total : 0;

    return {
      count: total,
      average: Number(avg.toFixed(2)),
      ratings,
    };
  }

  /* ========================================================================== */
  /*                          GET ORDER RATING                                  */
  /* ========================================================================== */

  async getOrderRating(orderId: number) {
    return this.prisma.rating.findFirst({
      where: { orderId, productId: null },
      select: {
        id: true,
        value: true,
        createdAt: true,
      },
    });
  }

  /* ========================================================================== */
  /*                          GET PRODUCT REVIEWS                               */
  /* ========================================================================== */

  async getProductReviews(productId: number, sort?: string) {
    let orderBy: any = { createdAt: 'desc' };

    if (sort === 'best') {
      orderBy = { createdAt: 'asc' };
    }

    return this.prisma.review.findMany({
      where: { productId, content: { not: '' } },
      select: {
        id: true,
        value: true,
        content: true,
        authorName: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            username: true,
          },
        },
      },
      orderBy,
    });
  }

  /* ========================================================================== */
  /*                    MÉTHODES PRIVÉES - VÉRIFICATIONS                        */
  /* ========================================================================== */

  private checkValue(value: number) {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw new BadRequestException('La note va de 1 à 5');
    }
  }

  findAll() {
    return this.prisma.review.findMany({
      include: {
        user: { select: { id: true, username: true } },
        product: { select: { id: true, title: true, slug: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Vérifier si l'utilisateur a acheté un produit
   */
  private async hasUserPurchasedProduct(
    userId: number,
    productId: number,
  ): Promise<boolean> {
    const order = await this.prisma.order.findFirst({
      where: {
        userId,
        status: OrderStatus.PAID,
        items: {
          some: {
            productId,
          },
        },
      },
    });
    return !!order;
  }

  /**
   * Vérifier si l'utilisateur a acheté chez un vendeur
   */
  private async hasUserPurchasedFromVendor(
    userId: number,
    vendorId: number,
  ): Promise<boolean> {
    const order = await this.prisma.order.findFirst({
      where: {
        userId,
        status: OrderStatus.PAID,
        items: {
          some: {
            vendorId,
          },
        },
      },
    });
    return !!order;
  }
}
