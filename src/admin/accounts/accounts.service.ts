import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OFFICIAL_SHOP_SLUG } from '../../common/shop-access';
import { assertCourierSettled } from '../../couriers/settled';
import { deleteUpload, signKycDocs } from '../../common/uploads';

// Liste explicite : le mot de passe chiffré ne sort jamais de l'API.
const ACCOUNT = {
  id: true,
  username: true,
  email: true,
  phone: true,
  role: true,
  place: true,
  sex: true,
  ageRange: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

/** Comptes et boutiques, gérés par l'administrateur. */
@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  /* ------------------------------ BOUTIQUES ------------------------------- */

  findAllVendors() {
    return this.prisma.vendorProfile.findMany({
      include: { user: { select: ACCOUNT }, products: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getVendorKycDocuments(vendorId: number) {
    const vendor = await this.prisma.vendorProfile.findUnique({
      where: { id: vendorId },
      include: { kycDocs: true },
    });
    if (!vendor) throw new NotFoundException('Boutique introuvable');
    return {
      vendorId: vendor.id,
      businessName: vendor.businessName,
      kycDocuments: signKycDocs(vendor.kycDocs),
    };
  }

  /** Supprime la boutique, ses produits et leurs photos. Les commandes restent. */
  async deleteVendor(vendorId: number) {
    const vendor = await this.prisma.vendorProfile.findUnique({
      where: { id: vendorId },
    });
    if (!vendor) throw new NotFoundException('Boutique introuvable');
    if (vendor.slug === OFFICIAL_SHOP_SLUG) {
      throw new BadRequestException(
        'La boutique officielle porte vos propres produits : supprimez plutôt les produits un par un',
      );
    }
    const files = await this.shopFiles({ id: vendorId });
    await this.prisma.$transaction(async (tx) => {
      await tx.vendorProfile.delete({ where: { id: vendorId } });
      // Sans boutique, le vendeur redevient un simple client.
      const others = await tx.vendorProfile.count({
        where: { userId: vendor.userId, status: 'APPROVED' },
      });
      if (others === 0) {
        await tx.user.updateMany({
          where: { id: vendor.userId, role: Role.VENDOR },
          data: { role: Role.CLIENT },
        });
      }
    });
    files.forEach(deleteUpload);
    return { message: `Boutique ${vendor.businessName} supprimée` };
  }

  private async shopFiles(where: Prisma.VendorProfileWhereInput) {
    const [media, docs] = await Promise.all([
      this.prisma.media.findMany({
        where: { product: { vendor: where } },
        select: { url: true },
      }),
      this.prisma.kycDocument.findMany({
        where: { vendorProfile: where },
        select: { url: true },
      }),
    ]);
    return [...media, ...docs].map(({ url }) => url);
  }

  /* ------------------------------- COMPTES -------------------------------- */

  findAllUsers() {
    return this.prisma.user.findMany({
      select: {
        ...ACCOUNT,
        vendor: true,
        _count: { select: { orders: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  listAdmins() {
    return this.prisma.user.findMany({
      where: { role: Role.ADMIN },
      select: ACCOUNT,
      orderBy: { createdAt: 'desc' },
    });
  }

  private async getUser(id: number) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { ...ACCOUNT, vendor: true },
    });
    if (!user) throw new NotFoundException('Compte introuvable');
    return user;
  }

  /** Supprime le compte et ses boutiques. Ses commandes restent, sans compte. */
  async deleteUser(id: number, adminId: number) {
    if (id === adminId) {
      throw new BadRequestException(
        'Vous ne pouvez pas supprimer votre propre compte',
      );
    }
    const user = await this.getUser(id);
    if (user.role === Role.ADMIN) {
      throw new BadRequestException(
        "Retirez d'abord le rôle administrateur de ce compte",
      );
    }
    const courier = await this.prisma.courierProfile.findUnique({
      where: { userId: id },
    });
    if (courier) await assertCourierSettled(this.prisma, courier.id);
    const files = await this.shopFiles({
      userId: id,
      NOT: { slug: OFFICIAL_SHOP_SLUG },
    });
    await this.prisma.$transaction([
      // La boutique officielle survit à l'ancien administrateur qui l'a créée.
      this.prisma.vendorProfile.updateMany({
        where: { userId: id, slug: OFFICIAL_SHOP_SLUG },
        data: { userId: adminId },
      }),
      this.prisma.passwordReset.deleteMany({ where: { email: user.email } }),
      this.prisma.user.delete({ where: { id } }),
    ]);
    files.forEach(deleteUpload);
    deleteUpload(courier?.idUrl);
    deleteUpload(courier?.photoUrl);
    return { message: `Compte de ${user.username} supprimé` };
  }

  async makeAdmin(id: number) {
    const user = await this.getUser(id);
    if (user.role === Role.ADMIN) {
      throw new BadRequestException('Ce compte est déjà administrateur');
    }
    return this.prisma.user.update({
      where: { id },
      data: { role: Role.ADMIN },
      select: ACCOUNT,
    });
  }

  async removeAdmin(id: number, adminId: number) {
    if (id === adminId) {
      throw new BadRequestException(
        'Vous ne pouvez pas retirer votre propre rôle administrateur',
      );
    }
    const user = await this.getUser(id);
    if (user.role !== Role.ADMIN) {
      throw new BadRequestException("Ce compte n'est pas administrateur");
    }
    const hasShop = user.vendor.some(
      (v) => v.status === 'APPROVED' && v.slug !== OFFICIAL_SHOP_SLUG,
    );
    const [, updated] = await this.prisma.$transaction([
      this.prisma.vendorProfile.updateMany({
        where: { userId: id, slug: OFFICIAL_SHOP_SLUG },
        data: { userId: adminId },
      }),
      this.prisma.user.update({
        where: { id },
        data: { role: hasShop ? Role.VENDOR : Role.CLIENT },
        select: ACCOUNT,
      }),
    ]);
    return updated;
  }
}
