// src/address/address.service.ts
import { normalizeCountry } from '../common/country';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAddressDto } from './dto/create-address.dto';

@Injectable()
export class AddressService {
  constructor(private prisma: PrismaService) {}

  create(userId: number, dto: CreateAddressDto) {
    return this.prisma.address.create({
      data: {
        userId,
        fullName: dto.fullName,
        phone: dto.phone,
        addressLine: dto.addressLine ?? '',
        city: dto.city ?? '',
        country: normalizeCountry(dto.country),
      },
    });
  }

  findMyAddresses(userId: number) {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Détachée du compte et non effacée : d'anciennes commandes l'utilisent. */
  async remove(userId: number, id: number) {
    const { count } = await this.prisma.address.updateMany({
      where: { id, userId },
      data: { userId: null },
    });
    if (count === 0) throw new NotFoundException('Adresse introuvable');
    return { message: 'Adresse supprimée' };
  }
}
