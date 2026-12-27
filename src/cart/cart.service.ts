import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PromotionService } from '../promotion/promotion.service';
import { AddToCartDto } from './dto/add-to-cart.dto';
import { Prisma } from '@prisma/client';

const CART_INCLUDE = {
  items: {
    orderBy: { id: 'asc' },
    include: {
      productVariant: {
        include: {
          media: { orderBy: { id: 'asc' } },
          product: { include: { media: { orderBy: { id: 'asc' } } } },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

@Injectable()
export class CartService {
  constructor(
    private prisma: PrismaService,
    private promotionService: PromotionService,
  ) {}

  private getOrCreateCart(userId: number) {
    return this.prisma.cart.upsert({
      where: { userId },
      update: {},
      create: { userId },
      include: CART_INCLUDE,
    });
  }

  /** Le prix est recalculé à chaque lecture : promo finie ou prix changé. */
  async getCart(userId: number) {
    const cart = await this.getOrCreateCart(userId);
    const items = await Promise.all(
      cart.items.map(async (item) => ({
        ...item,
        unitPrice: await this.currentPrice(item.productVariant),
        unitPriceGabon:
          item.productVariant.priceGabon === null
            ? null
            : await this.currentPrice({
                productId: item.productVariant.productId,
                price: item.productVariant.priceGabon,
              }),
      })),
    );
    return { ...cart, items };
  }

  private async currentPrice(variant: { productId: number; price: number }) {
    const promo = await this.promotionService.getActivePromotion(
      variant.productId,
    );
    return Math.round(
      this.promotionService.applyPromotion(variant.price, promo),
    );
  }

  async addItem(userId: number, dto: AddToCartDto) {
    const cart = await this.getOrCreateCart(userId);
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: dto.variantId },
      include: { product: true },
    });
    if (!variant?.product.isActive) {
      throw new NotFoundException("Cet article n'est plus disponible");
    }
    const key = { cartId: cart.id, variantId: dto.variantId };
    const existing = cart.items.find((i) => i.variantId === dto.variantId);
    const quantity = (existing?.quantity ?? 0) + dto.quantity;
    this.checkStock(variant.stock, quantity);
    const unitPrice = await this.currentPrice(variant);
    return this.prisma.cartItem.upsert({
      where: { cartId_variantId: key },
      update: { quantity, unitPrice },
      create: { ...key, quantity, unitPrice },
    });
  }

  private checkStock(stock: number, quantity: number) {
    if (stock < quantity) {
      throw new BadRequestException(
        stock > 0
          ? `Il ne reste que ${stock} exemplaire(s) de ce modèle`
          : 'Ce modèle est en rupture de stock',
      );
    }
  }

  // Mettre à jour un item du panier
  async updateItem(userId: number, itemId: number, quantity: number) {
    const item = await this.prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { cart: true, productVariant: { include: { product: true } } },
    });

    if (!item || item.cart.userId !== userId) {
      throw new NotFoundException('Article introuvable dans le panier');
    }

    this.checkStock(item.productVariant.stock, quantity);
    const finalPrice = await this.currentPrice(item.productVariant);

    return this.prisma.cartItem.update({
      where: { id: itemId },
      data: { quantity, unitPrice: finalPrice },
    });
  }

  // Supprimer un item du panier
  async removeItem(userId: number, itemId: number) {
    const item = await this.prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { cart: true },
    });

    if (!item || item.cart.userId !== userId) {
      throw new NotFoundException('Article introuvable dans le panier');
    }

    return this.prisma.cartItem.delete({ where: { id: itemId } });
  }

  /* ===========================
   GET CART RECOMMENDATIONS
   =========================== */
  async getCartRecommendations(userId: number) {
    const cart = await this.prisma.cart.findUnique({
      where: { userId },
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: true,
              },
            },
          },
        },
      },
    });

    if (!cart || cart.items.length === 0) return [];

    /* -----------------------------
     récupérer les produits du panier
  ----------------------------- */
    const cartProducts = cart.items
      .map((item) => item.productVariant.product)
      .filter((p): p is NonNullable<typeof p> => p !== null); // filtrer les null

    const categoryIds: number[] = cartProducts
      .map((p) => p.categoryId)
      .filter((id): id is number => id !== null);

    const cartProductIds: number[] = cartProducts
      .map((p) => p.id)
      .filter((id): id is number => id !== null);

    /* -----------------------------
     extraire tous les mots titres
  ----------------------------- */
    const words = cartProducts.flatMap((p) =>
      p.title
        .toLowerCase()
        .split(' ')
        .filter((w) => w.length > 2),
    );

    const uniqueWords = [...new Set(words)];

    const titleFilters: Prisma.ProductWhereInput[] = uniqueWords.map(
      (word) => ({
        title: { contains: word, mode: 'insensitive' },
      }),
    );

    /* -----------------------------
     1 seule requête recommandations
  ----------------------------- */
    const recommendations = await this.prisma.product.findMany({
      where: {
        isActive: true,
        vendor: { status: 'APPROVED' },
        id: { notIn: cartProductIds },
        categoryId: { in: categoryIds },
        OR: titleFilters,
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        vendor: { select: { id: true, businessName: true } },
        variants: { orderBy: { id: 'asc' } },
        media: { orderBy: { id: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });

    return recommendations;
  }
}
