// src/media/media.controller.ts
import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  Req,
  BadRequestException,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';
import { shopAccess } from '../common/shop-access';
import { deleteUpload, mediaUpload } from '../common/uploads';

import { MediaService } from './media.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VendorApprovedGuard } from '../vendor/guards/vendor-approved.guard';
import { MediaType } from '@prisma/client';

/** Efface le fichier reçu quand l'enregistrement est refusé. */
const discard = (file: Express.Multer.File) => (error: unknown) => {
  deleteUpload(`/uploads/${file.filename}`);
  throw error;
};

@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  private getMediaType(file: Express.Multer.File): MediaType {
    if (file.mimetype.startsWith('image/')) return MediaType.IMAGE;
    if (file.mimetype.startsWith('video/')) return MediaType.VIDEO;

    throw new BadRequestException('Type non supporté');
  }

  /* -------------------------------------------------------------------------- */
  /*                            PRODUCT MEDIA                                   */
  /* -------------------------------------------------------------------------- */

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Post('products/:productId')
  @UseInterceptors(FileInterceptor('file', mediaUpload))
  async uploadProductMedia(
    @Param('productId') productId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    if (!file) throw new BadRequestException('Fichier requis');

    return this.mediaService
      .addProductMedia(
        Number(productId),
        shopAccess(req.user),
        `/uploads/${file.filename}`,
        this.getMediaType(file),
        file.size,
      )
      .catch(discard(file));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch(':mediaId')
  @UseInterceptors(FileInterceptor('file', mediaUpload))
  async updateProductMedia(
    @Param('mediaId') mediaId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    if (!file) throw new BadRequestException('Fichier requis');

    return this.mediaService
      .updateProductMedia(
        Number(mediaId),
        shopAccess(req.user),
        `/uploads/${file.filename}`,
        this.getMediaType(file),
        file.size,
      )
      .catch(discard(file));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Delete(':mediaId')
  deleteProductMedia(@Param('mediaId') id: string, @Req() req: any) {
    return this.mediaService.deleteProductMedia(
      Number(id),
      shopAccess(req.user),
    );
  }

  @Get('products/:productId')
  findByProduct(@Param('productId') id: string) {
    return this.mediaService.findByProduct(Number(id));
  }

  /* -------------------------------------------------------------------------- */
  /*                            VARIANT MEDIA                               */
  /* -------------------------------------------------------------------------- */

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Post('variants/:variantId')
  @UseInterceptors(FileInterceptor('file', mediaUpload))
  async uploadVariantMedia(
    @Param('variantId') variantId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    if (!file) throw new BadRequestException('Fichier requis');

    return this.mediaService
      .addVariantMedia(
        Number(variantId),
        shopAccess(req.user),
        `/uploads/${file.filename}`,
        this.getMediaType(file),
        file.size,
      )
      .catch(discard(file));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch('variants/:mediaId')
  @UseInterceptors(FileInterceptor('file', mediaUpload))
  async updateVariantMedia(
    @Param('mediaId') mediaId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    if (!file) throw new BadRequestException('Fichier requis');

    return this.mediaService
      .updateVariantMedia(
        Number(mediaId),
        shopAccess(req.user),
        `/uploads/${file.filename}`,
        this.getMediaType(file),
        file.size,
      )
      .catch(discard(file));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Delete('variants/:mediaId')
  deleteVariantMedia(@Param('mediaId') id: string, @Req() req: any) {
    return this.mediaService.deleteVariantMedia(
      Number(id),
      shopAccess(req.user),
    );
  }

  @Get('variants/:variantId')
  findByVariant(@Param('variantId') id: string) {
    return this.mediaService.findByVariant(Number(id));
  }
}
