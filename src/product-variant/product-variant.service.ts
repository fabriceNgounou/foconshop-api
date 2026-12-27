import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductVariantDto } from './dto/create-product-variant.dto';
import { canManage, ShopAccess } from '../common/shop-access';
import { deleteUpload } from '../common/uploads';
import { UpdateProductVariantDto } from './dto/update-product-variant.dto';

@Injectable()
export class ProductVariantService {
  constructor(private prisma: PrismaService) {}

  async create(
    productId: number,
    access: ShopAccess,
    dto: CreateProductVariantDto,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) {
      throw new NotFoundException('Produit introuvable');
    }

    if (!canManage(access, product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }

    return this.prisma.productVariant.create({
      data: {
        productId,
        name: dto.name,
        price: dto.price,
        stock: dto.stock,
        intraCityDeliveryFee: dto.intraCityDeliveryFee ?? 500, // ✅ AJOUT
        interCityDeliveryFee: dto.interCityDeliveryFee ?? 1500, // ✅ AJOUT
        priceGabon: dto.priceGabon,
        deliveryFeeGabon: dto.deliveryFeeGabon,
      },
    });
  }

  async findByProduct(productId: number) {
    return this.prisma.productVariant.findMany({
      where: { productId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async update(
    variantId: number,
    access: ShopAccess,
    dto: UpdateProductVariantDto,
  ) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { product: true },
    });

    if (!variant) {
      throw new NotFoundException('Modèle introuvable');
    }

    if (!canManage(access, variant.product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }

    return this.prisma.productVariant.update({
      where: { id: variantId },
      data: dto, // ✅ déjà compatible avec les nouveaux champs
    });
  }

  async remove(variantId: number, access: ShopAccess) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { product: true, media: true },
    });

    if (!variant) {
      throw new NotFoundException('Modèle introuvable');
    }

    if (!canManage(access, variant.product.vendorId)) {
      throw new ForbiddenException('Ce produit ne vous appartient pas');
    }

    const deleted = await this.prisma.productVariant.delete({
      where: { id: variantId },
    });
    variant.media.forEach(({ url }) => deleteUpload(url));
    return deleted;
  }
}
