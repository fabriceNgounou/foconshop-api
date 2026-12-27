import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CouponType } from '@prisma/client';
import { canManage, ShopAccess } from '../common/shop-access';
import { CreatePromotionDto } from './dto/create-promotion.dto';
import { UpdatePromotionDto } from './dto/update-promotion.dto';

@Injectable()
export class PromotionService {
  constructor(private prisma: PrismaService) {}

  // Récupère la promotion active pour un produit
  async getActivePromotion(productId: number) {
    const now = new Date();

    return this.prisma.promotion.findFirst({
      where: {
        productId,
        startAt: { lte: now },
        endAt: { gte: now },
      },
      // Même règle que le site : pourcentage d'abord, puis la plus forte.
      orderBy: [{ type: 'desc' }, { value: 'desc' }],
    });
  }

  // Applique la promotion sur un prix
  applyPromotion(price: number, promo: any): number {
    if (!promo) return price;

    if (promo.type === CouponType.FIXED) {
      return Math.max(price - promo.value, 0);
    }

    if (promo.type === CouponType.PERCENTAGE) {
      return Math.max(price - price * (promo.value / 100), 0);
    }

    return price;
  }

  // ---- CRUD ----

  async findAll() {
    return this.prisma.promotion.findMany({
      orderBy: { startAt: 'desc' },
    });
  }

  async findOne(id: number) {
    const promo = await this.prisma.promotion.findUnique({ where: { id } });
    if (!promo) throw new NotFoundException(`Promotion ${id} introuvable`);
    return promo;
  }

  private async checkProduct(
    { productId, type, value, startAt, endAt }: CreatePromotionDto,
    access: ShopAccess,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });
    if (!product) throw new NotFoundException('Produit introuvable');
    if (!canManage(access, product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }
    if (value <= 0 || (type === CouponType.PERCENTAGE && value > 95)) {
      throw new BadRequestException('Valeur de promotion invalide');
    }
    if (new Date(endAt) <= new Date(startAt)) {
      throw new BadRequestException('La fin doit être après le début');
    }
    return {
      productId,
      type,
      value,
      startAt: new Date(startAt),
      endAt: new Date(endAt),
    };
  }

  private async findOwned(id: number, access: ShopAccess) {
    const promo = await this.prisma.promotion.findUnique({
      where: { id },
      include: { product: { select: { vendorId: true } } },
    });
    if (!promo) throw new NotFoundException(`Promotion ${id} introuvable`);
    if (!canManage(access, promo.product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }
  }

  async create(dto: CreatePromotionDto, access: ShopAccess) {
    return this.prisma.promotion.create({
      data: await this.checkProduct(dto, access),
    });
  }

  async update(id: number, dto: UpdatePromotionDto, access: ShopAccess) {
    await this.findOwned(id, access);
    return this.prisma.promotion.update({
      where: { id },
      data: await this.checkProduct(dto, access),
    });
  }

  async remove(id: number, access: ShopAccess) {
    await this.findOwned(id, access);
    return this.prisma.promotion.delete({ where: { id } });
  }
}
