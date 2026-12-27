// src/vendor/vendor.service.ts
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { VendorStatus, Role } from '@prisma/client';
import { CreateVendorDto } from './dto/create-vendor.dto';
import { NotificationType } from '@prisma/client';
import { NotificationService } from '../notifications/notification.service';
import slugify from 'slugify';
import { EmailService } from '../email/email.service';
import { OFFICIAL_SHOP_SLUG } from '../common/shop-access';
import { deleteUpload, signKycDocs } from '../common/uploads';

@Injectable()
export class VendorService {
  private readonly logger = new Logger(VendorService.name);

  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
    private emailService: EmailService,
  ) {}

  /** Boutique du compte, même en attente : les pièces servent à la valider. */
  private async findMyShop(userId: number) {
    const shops = await this.prisma.vendorProfile.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
    });
    const shop = shops.find((s) => s.status === 'APPROVED') ?? shops[0];
    if (!shop) throw new NotFoundException('Boutique introuvable');
    return shop;
  }

  async createVendor(userId: number, dto: CreateVendorDto) {
    const shopCount = await this.prisma.vendorProfile.count({
      where: { userId },
    });
    if (shopCount >= 5)
      throw new BadRequestException('5 boutiques au maximum par compte');

    const baseSlug = slugify(dto.businessName, { lower: true, strict: true });
    const slug = `${baseSlug}-${Date.now()}`;

    const vendor = await this.prisma.vendorProfile.create({
      data: {
        businessName: dto.businessName,
        description: dto.description,
        categoryId: dto.categoryId,
        phone: dto.phone,
        address: dto.address,
        city: dto.city,
        region: dto.region,
        slug,
        userId,
      },
    });

    // ⚡ Notification aux admins
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true },
    });

    await Promise.all(
      admins.map((admin) =>
        this.notificationService.createNotification({
          userId: admin.id,
          title: 'Nouveau vendeur',
          message: `Un vendeur (${vendor.businessName}) demande validation`,
          type: NotificationType.NEW_VENDOR,
        }),
      ),
    );

    return vendor;
  }

  // ✅ NOUVELLE : Récupérer toutes mes boutiques avec détails
  async getMyShops(userId: number) {
    const vendors = await this.prisma.vendorProfile.findMany({
      where: { userId },
      include: {
        kycDocs: true,
        products: {
          select: {
            id: true,
            title: true,
            isActive: true,
          },
        },
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      totalShops: vendors.length,
      remainingSlots: 5 - vendors.length,
      shops: vendors.map((vendor) => ({
        id: vendor.id,
        businessName: vendor.businessName,
        slug: vendor.slug,
        description: vendor.description,
        status: vendor.status,
        codeUnique: vendor.codeUnique,
        category: vendor.category,
        phone: vendor.phone,
        address: vendor.address,
        city: vendor.city,
        region: vendor.region,
        createdAt: vendor.createdAt,
        productsCount: vendor.products.length,
        kycDocsCount: vendor.kycDocs.length,
        kycDocs: signKycDocs(vendor.kycDocs),
      })),
    };
  }

  // ✅ NOUVELLE : Version publique des boutiques
  async getPublicShops(userId: number) {
    const vendors = await this.prisma.vendorProfile.findMany({
      where: {
        userId,
        status: 'APPROVED',
      },
      include: {
        products: {
          where: { isActive: true },
          select: {
            id: true,
            title: true,
            slug: true,
          },
        },
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      totalShops: vendors.length,
      shops: vendors.map((vendor) => ({
        id: vendor.id,
        businessName: vendor.businessName,
        slug: vendor.slug,
        description: vendor.description,
        codeUnique: vendor.codeUnique,
        category: vendor.category,
        city: vendor.city,
        region: vendor.region,
        createdAt: vendor.createdAt,
        productsCount: vendor.products.length,
      })),
    };
  }

  // ✅ NOUVELLE : Stats des boutiques
  async getMyShopsCount(userId: number) {
    const count = await this.prisma.vendorProfile.count({
      where: { userId },
    });

    const approvedCount = await this.prisma.vendorProfile.count({
      where: {
        userId,
        status: 'APPROVED',
      },
    });

    const pendingCount = await this.prisma.vendorProfile.count({
      where: {
        userId,
        status: 'PENDING',
      },
    });

    const rejectedCount = await this.prisma.vendorProfile.count({
      where: {
        userId,
        status: 'REJECTED',
      },
    });

    return {
      total: count,
      approved: approvedCount,
      pending: pendingCount,
      rejected: rejectedCount,
      remainingSlots: 5 - count,
    };
  }

  // Upload de document KYC avec fichier physique
  async addKycDocumentWithFile(userId: number, url: string, type: string) {
    const { id: vendorId } = await this.findMyShop(userId);

    // ✅ Vérifier le nombre de documents existants pour ce type
    const docCount = await this.prisma.kycDocument.count({
      where: {
        vendorProfileId: vendorId,
        type,
      },
    });

    if (docCount >= 1) {
      throw new BadRequestException(
        `Un document de type ${type} existe déjà. Veuillez le supprimer avant d'en ajouter un nouveau.`,
      );
    }

    return this.prisma.kycDocument.create({
      data: {
        vendorProfileId: vendorId,
        type,
        url,
        status: 'PENDING',
      },
    });
  }

  // Mettre à jour un document KYC
  async updateKycDocument(kycDocId: number, userId: number, newUrl: string) {
    const kycDoc = await this.prisma.kycDocument.findUnique({
      where: { id: kycDocId },
      include: { vendorProfile: { select: { userId: true } } },
    });

    if (!kycDoc) {
      throw new NotFoundException('Document KYC introuvable');
    }

    if (kycDoc.vendorProfile.userId !== userId) {
      throw new ForbiddenException('Accès refusé à ce document');
    }

    const updated = await this.prisma.kycDocument.update({
      where: { id: kycDocId },
      data: { url: newUrl, status: 'PENDING' },
    });
    deleteUpload(kycDoc.url);
    return updated;
  }

  //  Supprimer un document KYC
  async deleteKycDocument(kycDocId: number, userId: number) {
    const kycDoc = await this.prisma.kycDocument.findUnique({
      where: { id: kycDocId },
      include: { vendorProfile: { select: { userId: true } } },
    });

    if (!kycDoc) {
      throw new NotFoundException('Document KYC introuvable');
    }

    if (kycDoc.vendorProfile.userId !== userId) {
      throw new ForbiddenException('Accès refusé à ce document');
    }

    await this.prisma.kycDocument.delete({
      where: { id: kycDocId },
    });

    deleteUpload(kycDoc.url);
    return { message: 'Document KYC supprimé avec succès' };
  }

  private generateCodeUnique(vendorId: number) {
    const year = new Date().getFullYear();
    const padded = String(vendorId).padStart(6, '0');
    return `VEND-${year}-${padded}`;
  }

  async updateStatus(vendorId: number, status: VendorStatus) {
    const vendor = await this.prisma.vendorProfile.findUnique({
      where: { id: vendorId },
      include: { user: true },
    });

    if (!vendor) {
      throw new NotFoundException('Boutique introuvable');
    }

    if (vendor.slug === OFFICIAL_SHOP_SLUG) {
      throw new BadRequestException('La boutique officielle reste ouverte');
    }

    if (vendor.status === status) {
      throw new BadRequestException('La boutique a déjà ce statut');
    }

    if (status !== VendorStatus.APPROVED && status !== VendorStatus.REJECTED) {
      throw new BadRequestException('Statut de boutique invalide');
    }

    const codeUnique =
      status === VendorStatus.APPROVED
        ? (vendor.codeUnique ?? this.generateCodeUnique(vendor.id))
        : vendor.codeUnique;

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedVendor = await tx.vendorProfile.update({
        where: { id: vendorId },
        data: {
          status,
          codeUnique,
        },
      });

      if (status === VendorStatus.APPROVED) {
        // Un administrateur qui ouvre une boutique reste administrateur.
        await tx.user.updateMany({
          where: { id: vendor.userId, role: Role.CLIENT },
          data: { role: Role.VENDOR },
        });
      }

      return updatedVendor;
    });

    const approved = status === VendorStatus.APPROVED;
    await this.notificationService.createNotification({
      userId: vendor.userId,
      title: approved ? 'Boutique validée' : 'Boutique non validée',
      message: approved
        ? `${vendor.businessName} est ouverte : ajoutez vos produits.`
        : `${vendor.businessName} n'est pas validée pour le moment. Écrivez-nous pour en savoir plus.`,
      type: NotificationType.NEW_VENDOR,
    });
    void this.emailService
      .sendShopDecision(vendor.user.email, vendor.businessName, approved)
      .catch((error) =>
        this.logger.error('E-mail de boutique en échec', error),
      );
    return result;
  }

  async getPendingVendors() {
    const vendors = await this.prisma.vendorProfile.findMany({
      where: { status: 'PENDING' },
      include: {
        user: { select: { email: true, phone: true } },
        kycDocs: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    return vendors.map((v) => ({ ...v, kycDocs: signKycDocs(v.kycDocs) }));
  }

  async getMyVendorProfile(userId: number) {
    const { id } = await this.findMyShop(userId);
    const vendor = await this.prisma.vendorProfile.findUniqueOrThrow({
      where: { id },
      include: { kycDocs: true, products: true },
    });
    return { ...vendor, kycDocs: signKycDocs(vendor.kycDocs) };
  }

  /** Vitrine publique : ni téléphone, ni adresse, ni pièces du vendeur. */
  async getVendorProfile(vendorId: number) {
    const vendor = await this.prisma.vendorProfile.findFirst({
      where: { id: vendorId, status: 'APPROVED' },
      select: {
        id: true,
        businessName: true,
        slug: true,
        description: true,
        status: true,
        codeUnique: true,
        categoryId: true,
        city: true,
        region: true,
        createdAt: true,
        products: { where: { isActive: true } },
      },
    });
    if (!vendor) throw new NotFoundException('Boutique introuvable');
    return vendor;
  }

  async getMyKycDocuments(userId: number) {
    const { id } = await this.findMyShop(userId);
    return signKycDocs(
      await this.prisma.kycDocument.findMany({
        where: { vendorProfileId: id },
      }),
    );
  }
}
