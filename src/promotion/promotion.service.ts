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

  /**
   * Prix du moment, avec la promotion la plus avantageuse pour le client.
   * `quantity` : nombre d'articles de ce produit, tous modèles confondus.
   */
  async priceFor(
    variant: { productId: number; price: number },
    quantity: number,
    now = new Date(),
  ) {
    const promotions = await this.prisma.promotion.findMany({
      where: {
        productId: variant.productId,
        minQuantity: { lte: quantity },
        startAt: { lte: now },
        endAt: { gte: now },
      },
    });
    const unitPrice = Math.min(
      ...[null, ...promotions].map((promo) =>
        Math.round(this.applyPromotion(variant.price, promo)),
      ),
    );
    return { unitPrice, promotionApplied: unitPrice < variant.price };
  }

  // Applique la promotion sur un prix
  applyPromotion(
    price: number,
    promo: { type: CouponType; value: number } | null,
  ): number {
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
    {
      productId,
      type,
      value,
      minQuantity = 1,
      startAt,
      endAt,
    }: CreatePromotionDto,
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
      minQuantity,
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
