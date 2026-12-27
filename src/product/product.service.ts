import {
  BadRequestException,
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma, VendorStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import {
  canManage,
  OFFICIAL_SHOP_SLUG,
  ShopAccess,
} from '../common/shop-access';
import { isDistrict } from '../common/gabon';
import { deleteUpload } from '../common/uploads';
import { DeliveryDto } from './dto/delivery.dto';

/** Produits que les clients peuvent voir et commander. */
const VISIBLE = {
  isActive: true,
  vendor: { status: VendorStatus.APPROVED },
} satisfies Prisma.ProductWhereInput;

/** Tout ce qu'une fiche affiche, en une seule requête. */
const CARD_INCLUDE = {
  category: { select: { id: true, name: true, slug: true, parentId: true } },
  vendor: {
    select: { id: true, status: true, businessName: true, city: true },
  },
  variants: {
    orderBy: { id: 'asc' },
    include: { media: { orderBy: { id: 'asc' } } },
  },
  media: { orderBy: { id: 'asc' } },
} satisfies Prisma.ProductInclude;

const DETAIL_INCLUDE = {
  ...CARD_INCLUDE,
  vendor: {
    select: {
      id: true,
      status: true,
      businessName: true,
      city: true,
      codeUnique: true,
    },
  },
} satisfies Prisma.ProductInclude;

/** Un créneau à l'envers donnerait une promesse impossible au client. */
const deliveryJson = (delivery?: DeliveryDto) => {
  if (!delivery) return undefined;
  if (delivery.end <= delivery.start) {
    throw new BadRequestException(
      "L'heure de fin de livraison doit venir après l'heure de début",
    );
  }
  const { near, mid, far, places } = delivery;
  const paid = places.find((p) => p.fee > 0 && isDistrict(p.place));
  if (near === 0 && mid === 0 && far === 0 && paid) {
    throw new BadRequestException(
      `Livraison gratuite dans Libreville : retirez le prix de ${paid.place}`,
    );
  }
  return { ...delivery, places: delivery.places.map((p) => ({ ...p })) };
};

@Injectable()
export class ProductService {
  constructor(private prisma: PrismaService) {}

  private slugify(text: string): string {
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }

  private buildSlug(title: string, productId: number): string {
    return `${this.slugify(title)}-${productId}`;
  }

  async create(vendorId: number, dto: CreateProductDto) {
    const delivery = deliveryJson(dto.delivery);
    const category = await this.prisma.category.findUnique({
      where: { id: dto.categoryId },
    });

    if (!category) {
      throw new NotFoundException('Catégorie introuvable');
    }

    const product = await this.prisma.product.create({
      data: {
        title: dto.title,
        description: dto.description,
        vendorId,
        categoryId: dto.categoryId,
        delivery,
      },
    });

    const slug = this.buildSlug(product.title, product.id);

    await this.prisma.product.update({
      where: { id: product.id },
      data: { slug },
    });

    return {
      ...product,
      slug,
    };
  }

  /** L'administrateur publie dans la boutique officielle, créée au besoin. */
  async createFor(
    user: { sub: number; role: string; vendorId: number | null },
    dto: CreateProductDto,
  ) {
    const vendorId =
      user.role === 'ADMIN'
        ? (await this.officialShop(user.sub)).id
        : user.vendorId!;
    return this.create(vendorId, dto);
  }

  private officialShop(userId: number) {
    return this.prisma.vendorProfile.upsert({
      where: { slug: OFFICIAL_SHOP_SLUG },
      update: {},
      create: {
        userId,
        slug: OFFICIAL_SHOP_SLUG,
        businessName: 'FoconShop',
        phone: '',
        address: '',
        city: 'Libreville',
        region: 'Estuaire',
        codeUnique: 'FOCONSHOP',
        status: VendorStatus.APPROVED,
      },
    });
  }

  findMyProducts(vendorProfileId: number | null) {
    if (!vendorProfileId) return [];
    return this.withRatings(
      this.prisma.product.findMany({
        where: { vendorId: vendorProfileId },
        orderBy: { createdAt: 'desc' },
        include: CARD_INCLUDE,
      }),
    );
  }

  /** Ajoute les vraies notes et ventes livrées, jamais inventées. */
  private async withRatings<T extends { id: number }>(query: Promise<T[]>) {
    const products = await query;
    const productId = { in: products.map((p) => p.id) };
    const [ratings, sales] = await Promise.all([
      this.prisma.rating.groupBy({
        by: ['productId'],
        where: { productId },
        _avg: { value: true },
        _count: true,
      }),
      this.prisma.orderItem.groupBy({
        by: ['productId'],
        where: { productId, order: { status: OrderStatus.PAID } },
        _sum: { quantity: true },
      }),
    ]);
    const sold = new Map(sales.map((s) => [s.productId, s._sum.quantity]));
    const byId = new Map(ratings.map((r) => [r.productId, r]));
    return products.map((product) => ({
      ...product,
      rating: byId.get(product.id)?._avg.value ?? null,
      reviewCount: byId.get(product.id)?._count ?? 0,
      sold: sold.get(product.id) ?? 0,
    }));
  }

  async findOnePublic(productId: number) {
    const [product] = await this.withRatings(
      this.prisma.product.findMany({
        where: { id: productId, ...VISIBLE },
        include: DETAIL_INCLUDE,
      }),
    );
    if (!product) throw new NotFoundException('Produit introuvable');
    return product;
  }

  async update(productId: number, access: ShopAccess, dto: UpdateProductDto) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) {
      throw new NotFoundException('Produit introuvable');
    }

    if (!canManage(access, product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }

    const titleChanged = dto.title !== undefined && dto.title !== product.title;

    let newSlug: string | undefined;

    if (titleChanged || !product.slug) {
      newSlug = this.buildSlug(dto.title ?? product.title, product.id);

      if (product.slug) {
        await this.prisma.productSlugHistory.upsert({
          where: { slug: product.slug },
          update: {},
          create: { productId: product.id, slug: product.slug },
        });
      }
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        ...dto,
        delivery: deliveryJson(dto.delivery),
        ...(newSlug ? { slug: newSlug } : {}),
      },
    });
  }

  /** Les commandes passées gardent leur copie du nom, du modèle et du prix. */
  async remove(productId: number, access: ShopAccess) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { media: { select: { url: true } } },
    });
    if (!product) throw new NotFoundException('Produit introuvable');
    if (!canManage(access, product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }
    await this.prisma.product.delete({ where: { id: productId } });
    product.media.forEach(({ url }) => deleteUpload(url));
    return { message: 'Produit supprimé' };
  }

  /** `all` : aussi les produits masqués, pour l'administration. */
  findAllPublic(all = false) {
    return this.withRatings(
      this.prisma.product.findMany({
        where: all ? {} : VISIBLE,
        orderBy: { createdAt: 'desc' },
        include: CARD_INCLUDE,
      }),
    );
  }

  async findOnePublicBySlug(slug: string) {
    const [product] = await this.withRatings(
      this.prisma.product.findMany({
        where: { slug, ...VISIBLE },
        include: DETAIL_INCLUDE,
      }),
    );
    if (!product) {
      const history = await this.prisma.productSlugHistory.findUnique({
        where: { slug },
        include: { product: true },
      });
      if (!history) throw new NotFoundException('Produit introuvable');
      return { redirectTo: history.product.slug };
    }

    // « Caméras WiFi » propose aussi les autres caméras de surveillance.
    const group = product.category?.parentId ?? product.categoryId;
    const similarProducts = await this.withRatings(
      this.prisma.product.findMany({
        where: {
          ...VISIBLE,
          id: { not: product.id },
          ...(group && {
            category: {
              OR: [
                { id: group },
                { parentId: group },
                { parent: { parentId: group } },
              ],
            },
          }),
        },
        orderBy: { createdAt: 'desc' },
        take: 12,
        include: CARD_INCLUDE,
      }),
    );
    return { product, similarProducts };
  }

  async toggleActiveStatus(
    productId: number,
    access: ShopAccess,
    status: boolean,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) throw new NotFoundException('Produit introuvable');

    if (!canManage(access, product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: { isActive: status },
    });
  }
}
