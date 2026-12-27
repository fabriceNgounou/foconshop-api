// src/media/media.service.ts
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MediaType } from '@prisma/client';
import { canManage, ShopAccess } from '../common/shop-access';
import { deleteUpload, MAX_IMAGE_SIZE } from '../common/uploads';

@Injectable()
export class MediaService {
  constructor(private readonly prisma: PrismaService) {}

  /* -------------------------------------------------------------------------- */
  /*                              PRODUCT MEDIA                                 */
  /* -------------------------------------------------------------------------- */

  async addProductMedia(
    productId: number,
    access: ShopAccess,
    url: string,
    type: MediaType,
    fileSize: number,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) throw new NotFoundException('Produit introuvable');
    if (!canManage(access, product.vendorId))
      throw new ForbiddenException('Accès refusé');

    const mediaCount = await this.prisma.media.count({
      where: { productId, variantId: null },
    });

    if (mediaCount >= 10) {
      throw new BadRequestException(
        '10 photos ou vidéos au maximum par produit',
      );
    }

    this.validateFile(type, fileSize);

    return this.prisma.media.create({
      data: { productId, url, type },
    });
  }

  async updateProductMedia(
    mediaId: number,
    access: ShopAccess,
    newUrl: string,
    newType: MediaType,
    fileSize: number,
  ) {
    const media = await this.prisma.media.findUnique({
      where: { id: mediaId },
      include: { product: true },
    });

    if (!media) throw new NotFoundException('Média introuvable');
    if (!canManage(access, media.product.vendorId))
      throw new ForbiddenException('Accès refusé');

    this.validateFile(newType, fileSize);

    const updated = await this.prisma.media.update({
      where: { id: mediaId },
      data: { url: newUrl, type: newType },
    });
    deleteUpload(media.url);
    return updated;
  }

  async deleteProductMedia(mediaId: number, access: ShopAccess) {
    const media = await this.prisma.media.findUnique({
      where: { id: mediaId },
      include: { product: true },
    });

    if (!media) throw new NotFoundException('Média introuvable');
    if (!canManage(access, media.product.vendorId))
      throw new ForbiddenException('Accès refusé');

    await this.prisma.media.delete({ where: { id: mediaId } });
    deleteUpload(media.url);

    return { message: 'Média supprimé' };
  }

  async findByProduct(productId: number) {
    return this.prisma.media.findMany({
      where: { productId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                              VARIANT MEDIA ⭐                               */
  /* -------------------------------------------------------------------------- */

  async addVariantMedia(
    variantId: number,
    access: ShopAccess,
    url: string,
    type: MediaType,
    fileSize: number,
  ) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { product: true },
    });

    if (!variant) throw new NotFoundException('Variant introuvable');

    if (!canManage(access, variant.product.vendorId))
      throw new ForbiddenException('Accès refusé');

    this.validateFile(type, fileSize);

    return this.prisma.media.create({
      data: {
        variantId,
        productId: variant.productId,
        url,
        type,
      },
    });
  }

  async updateVariantMedia(
    mediaId: number,
    access: ShopAccess,
    newUrl: string,
    newType: MediaType,
    fileSize: number,
  ) {
    const media = await this.prisma.media.findUnique({
      where: { id: mediaId },
      include: {
        variant: {
          include: { product: true },
        },
      },
    });

    if (!media || !media.variant)
      throw new NotFoundException('Média variant introuvable');

    if (!canManage(access, media.variant.product.vendorId))
      throw new ForbiddenException('Accès refusé');

    this.validateFile(newType, fileSize);

    const updated = await this.prisma.media.update({
      where: { id: mediaId },
      data: {
        url: newUrl,
        type: newType,
      },
    });
    deleteUpload(media.url);
    return updated;
  }

  async deleteVariantMedia(mediaId: number, access: ShopAccess) {
    const media = await this.prisma.media.findUnique({
      where: { id: mediaId },
      include: {
        variant: {
          include: { product: true },
        },
      },
    });

    if (!media || !media.variant)
      throw new NotFoundException('Média variant introuvable');

    if (!canManage(access, media.variant.product.vendorId))
      throw new ForbiddenException('Accès refusé');

    await this.prisma.media.delete({ where: { id: mediaId } });
    deleteUpload(media.url);

    return { message: 'Média variant supprimé' };
  }

  async findByVariant(variantId: number) {
    return this.prisma.media.findMany({
      where: { variantId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                              HELPERS                                       */
  /* -------------------------------------------------------------------------- */

  private validateFile(type: MediaType, size: number) {
    if (type === MediaType.IMAGE && size > MAX_IMAGE_SIZE) {
      throw new BadRequestException('Photo trop lourde (5 Mo maximum)');
    }
  }
}
