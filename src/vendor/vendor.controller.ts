// src/vendor/vendor.controller.ts
import {
  Controller,
  Post,
  Get,
  Body,
  Req,
  UseGuards,
  Patch,
  Param,
  Delete,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { deleteUpload, kycUpload } from '../common/uploads';
import { OrdersService } from '../orders/orders.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Role } from '@prisma/client';
import { VendorService } from './vendor.service';
import { UpdateVendorStatusDto } from './dto/update-vendor-status.dto';
import { CreateVendorDto } from './dto/create-vendor.dto';

/** Efface le fichier reçu quand l'enregistrement est refusé. */
const discard = (file: Express.Multer.File) => (error: unknown) => {
  deleteUpload(`/uploads/kyc/${file.filename}`);
  throw error;
};

@Controller('vendors')
@UseGuards(JwtAuthGuard, RolesGuard)
export class VendorController {
  constructor(
    private readonly vendorService: VendorService,
    private readonly ordersService: OrdersService,
  ) {}

  /**
   * CLIENT → demander à devenir vendeur
   */
  @Post()
  @Roles(Role.CLIENT, Role.VENDOR)
  becomeVendor(@Req() req: any, @Body() dto: CreateVendorDto) {
    return this.vendorService.createVendor(req.user.sub, dto);
  }

  // =========================
  // 🏪 GESTION DES BOUTIQUES
  // =========================

  /**
   * ✅ VENDOR → Voir toutes mes boutiques (privé)
   */
  @Get('my-shops')
  @Roles(Role.CLIENT, Role.VENDOR, Role.ADMIN)
  getMyShops(@Req() req: any) {
    return this.vendorService.getMyShops(req.user.sub);
  }

  /**
   * ✅ VENDOR → Statistiques de mes boutiques
   */
  @Get('my-shops/stats')
  @Roles(Role.CLIENT, Role.VENDOR, Role.ADMIN)
  getMyShopsStats(@Req() req: any) {
    return this.vendorService.getMyShopsCount(req.user.sub);
  }

  /**
   * ✅ PUBLIC → Voir les boutiques approuvées d'un vendeur (par userId)
   */
  @Get('user/:userId/shops')
  getPublicShopsByUser(@Param('userId') userId: string) {
    return this.vendorService.getPublicShops(Number(userId));
  }

  // =========================
  //  Upload avec fichiers physiques
  // =========================

  /**
   * VENDOR → Upload document KYC avec fichier
   */
  @Post('me/kyc/upload')
  @Roles(Role.CLIENT, Role.VENDOR, Role.ADMIN)
  @UseInterceptors(FileInterceptor('file', kycUpload))
  async uploadKycDocumentWithFile(
    @UploadedFile() file: Express.Multer.File,
    @Body('type') type: string,
    @Req() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('Fichier requis');
    }

    if (!type) {
      throw new BadRequestException('Type de document requis');
    }

    const validTypes = [
      'ID_CARD',
      'CNI',
      'PASSPORT',
      'BUSINESS_LICENSE',
      'TAX_CERTIFICATE',
      'PROOF_OF_ADDRESS',
    ];

    if (!validTypes.includes(type)) {
      throw new BadRequestException(
        `Type invalide. Types acceptés: ${validTypes.join(', ')}`,
      );
    }

    return this.vendorService
      .addKycDocumentWithFile(
        req.user.sub,
        `/uploads/kyc/${file.filename}`,
        type,
      )
      .catch(discard(file));
  }

  /**
   * VENDOR → Mettre à jour un document KYC
   */
  @Patch('me/kyc/:kycDocId')
  @Roles(Role.CLIENT, Role.VENDOR, Role.ADMIN)
  @UseInterceptors(FileInterceptor('file', kycUpload))
  async updateKycDocument(
    @Param('kycDocId') kycDocId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: any,
  ) {
    if (!file) {
      throw new BadRequestException('Fichier requis');
    }

    return this.vendorService
      .updateKycDocument(
        Number(kycDocId),
        req.user.sub,
        `/uploads/kyc/${file.filename}`,
      )
      .catch(discard(file));
  }

  /**
   * VENDOR → Supprimer un document KYC
   */
  @Delete('me/kyc/:kycDocId')
  @Roles(Role.CLIENT, Role.VENDOR, Role.ADMIN)
  async deleteKycDocument(
    @Param('kycDocId') kycDocId: string,
    @Req() req: any,
  ) {
    return this.vendorService.deleteKycDocument(Number(kycDocId), req.user.sub);
  }

  /**
   * ADMIN → valider / rejeter vendeur
   */
  @Patch(':id/status')
  @Roles(Role.ADMIN)
  updateVendorStatus(
    @Param('id') id: string,
    @Body() dto: UpdateVendorStatusDto,
  ) {
    return this.vendorService.updateStatus(Number(id), dto.status);
  }

  /**
   * ADMIN → vendeurs en attente
   */
  @Get('pending')
  @Roles(Role.ADMIN)
  getPendingVendors() {
    return this.vendorService.getPendingVendors();
  }

  /**
   * VENDOR → Récupérer les commandes d'un vendeur
   */
  @Get('orders')
  getMyOrders(@Req() req: any) {
    return req.user.vendorId
      ? this.ordersService.findOrdersForVendor(req.user.vendorId)
      : [];
  }

  /**
   * VENDOR → voir son profil
   */
  @Get('me')
  getMyVendorProfile(@Req() req: any) {
    return this.vendorService.getMyVendorProfile(req.user.sub);
  }

  /**
   * VENDOR → Liste mes documents KYC
   */
  @Get('my-kyc-documents')
  getMyKycDocuments(@Req() req: any) {
    return this.vendorService.getMyKycDocuments(req.user.sub);
  }
}
