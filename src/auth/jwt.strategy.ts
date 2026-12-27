import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  /**
   * Le compte est relu à chaque appel : supprimer un compte, retirer un rôle ou
   * suspendre une boutique prend effet tout de suite.
   */
  async validate(payload: { sub: number }) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        username: true,
        email: true,
        phone: true,
        role: true,
        place: true,
        sex: true,
        ageRange: true,
        vendor: {
          where: { status: 'APPROVED' },
          orderBy: { id: 'asc' },
          take: 1,
          select: { id: true },
        },
        courier: { select: { id: true, status: true } },
      },
    });
    if (!user) throw new UnauthorizedException();
    const { vendor, courier, ...account } = user;
    return {
      ...account,
      sub: user.id,
      vendorId: vendor[0]?.id ?? null,
      courierStatus: courier?.status ?? null,
      // Vide tant que l'administrateur n'a pas validé, ou s'il a suspendu.
      courierId: courier?.status === 'APPROVED' ? courier.id : null,
    };
  }
}
