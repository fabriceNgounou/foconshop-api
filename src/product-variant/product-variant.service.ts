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
        color: dto.color || null,
        size: dto.size || null,
        price: dto.price,
        stock: dto.stock,
        intraCityDeliveryFee: dto.intraCityDeliveryFee ?? 500, // ✅ AJOUT
        interCityDeliveryFee: dto.interCityDeliveryFee ?? 1500, // ✅ AJOUT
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

    const { sibling, deleted } = await this.prisma.$transaction(async (tx) => {
      // La photo d'une couleur sert à toutes ses tailles : elle ne part qu'avec la dernière.
      const sibling =
        variant.color && variant.media.length
          ? await tx.productVariant.findFirst({
              where: {
                productId: variant.productId,
                color: variant.color,
                id: { not: variantId },
              },
              orderBy: { id: 'asc' },
            })
          : null;
      if (sibling) {
        await tx.media.updateMany({
          where: { variantId },
          data: { variantId: sibling.id },
        });
      }
      const deleted = await tx.productVariant.delete({
        where: { id: variantId },
      });
      return { sibling, deleted };
    });
    if (!sibling) variant.media.forEach(({ url }) => deleteUpload(url));
    return deleted;
  }
}
