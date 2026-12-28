import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CourierProfile, NotificationType, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { kmFromPlace } from '../common/gabon';
import { deleteUpload, signKycUrl } from '../common/uploads';
import { EmailService } from '../email/email.service';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { contractVersion, courierContract } from './contract';
import { contractPdf } from './contract-pdf';
import {
  ApplyCourierDto,
  AskDetailsDto,
  CourierDetailsDto,
  CourierSettingsDto,
  CourierStatusDto,
} from './dto';
import { assertCourierSettled, UNSETTLED } from './settled';

const BAD_LINK = 'Ce lien n’est plus valable. Demandez le nouveau à FoconShop.';

type Documents = { idUrl?: string; photoUrl?: string };

const DETAILS = {
  birthDate: 'date de naissance',
  address: 'adresse',
  vehicle: 'moyen de transport',
  emergencyName: 'personne à prévenir',
  emergencyPhone: 'téléphone de la personne à prévenir',
  idType: 'type de pièce d’identité',
  idNumber: 'numéro de la pièce',
  idUrl: 'photo de la pièce',
  photoUrl: 'photo du visage',
} as const;
type Detail = keyof typeof DETAILS;
const missingIn = (courier: Pick<CourierProfile, Detail>) =>
  (Object.keys(DETAILS) as Detail[]).filter((key) => !courier[key]);

function assertAdult(birthDate: string | undefined) {
  const adult = new Date();
  adult.setFullYear(adult.getFullYear() - 18);
  if (birthDate && new Date(birthDate) > adult) {
    throw new BadRequestException('Il faut avoir au moins 18 ans');
  }
}

/** Dossiers des livreurs : inscription par lien, contrat, validation. */
@Injectable()
export class CouriersService {
  private readonly logger = new Logger(CouriersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly email: EmailService,
  ) {}

  settings() {
    return this.prisma.courierSettings.upsert({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    });
  }

  saveSettings(dto: CourierSettingsDto) {
    return this.prisma.courierSettings.upsert({
      where: { id: 1 },
      create: { id: 1, ...dto },
      update: dto,
    });
  }

  /** Un seul lien à la fois : en créer un coupe l'ancien. */
  async renewLink() {
    const settings = await this.settings();
    if (!settings.companyRep) {
      throw new BadRequestException(
        'Complétez d’abord votre entreprise : elle figure dans le contrat',
      );
    }
    return this.prisma.courierSettings.update({
      where: { id: 1 },
      data: { inviteCode: randomBytes(18).toString('base64url') },
    });
  }

  async invite(code: string) {
    const settings = await this.prisma.courierSettings.findUnique({
      where: { id: 1 },
    });
    if (!settings?.inviteCode || settings.inviteCode !== code) {
      throw new NotFoundException(BAD_LINK);
    }
    const company = {
      name: settings.companyName,
      representative: settings.companyRep,
      address: settings.companyAddress,
    };
    const contract = courierContract(company);
    return { company, contract, version: contractVersion(contract) };
  }

  async apply(
    user: { sub: number; role: string },
    dto: ApplyCourierDto,
    files: Documents,
    ip: string | undefined,
  ) {
    const { company, contract, version } = await this.invite(dto.code);
    if (version !== dto.contractVersion) {
      throw new ConflictException(
        'Le contrat vient de changer : relisez-le, puis signez de nouveau',
      );
    }
    assertAdult(dto.birthDate);
    const old = await this.prisma.courierProfile.findUnique({
      where: { userId: user.sub },
    });
    if (old && old.status !== 'PENDING' && old.status !== 'REJECTED') {
      throw new BadRequestException('Vous avez déjà un compte livreur');
    }
    const data = {
      fullName: dto.fullName,
      phone: dto.phone,
      birthDate: dto.birthDate ?? null,
      address: dto.address ?? null,
      vehicle: dto.vehicle ?? null,
      plate: dto.plate || null,
      emergencyName: dto.emergencyName ?? null,
      emergencyPhone: dto.emergencyPhone ?? null,
      idType: dto.idType ?? null,
      idNumber: dto.idNumber ?? null,
      signature: dto.signature,
      // Une pièce déjà envoyée reste, sauf si une autre la remplace.
      idUrl: files.idUrl ?? old?.idUrl ?? null,
      photoUrl: files.photoUrl ?? old?.photoUrl ?? null,
      status: 'PENDING' as const,
      contract: contract as unknown as Prisma.InputJsonValue,
      company,
      signedAt: new Date(),
      signedIp: ip,
      note: null,
      approvedAt: null,
      approvedBy: null,
      askedAt: null,
      askedBy: null,
      askedNote: null,
    };
    // Une image de signature abîmée se voit maintenant, pas le jour d'un litige.
    await contractPdf(data).catch(() => {
      throw new BadRequestException('Signature illisible : signez de nouveau');
    });
    await this.prisma.courierProfile.upsert({
      where: { userId: user.sub },
      create: { userId: user.sub, ...data },
      update: data,
    });
    if (files.idUrl) deleteUpload(old?.idUrl);
    if (files.photoUrl) deleteUpload(old?.photoUrl);
    const missing = missingIn(data).length;
    // Le dossier est enregistré : une alerte en panne ne doit pas le défaire.
    await this.notifications
      .notifyAdmins({
        title: 'Nouveau livreur à valider',
        message: `${dto.fullName} (${dto.phone}) a signé le contrat. ${missing ? `Dossier incomplet : ${missing} information(s) à demander.` : 'Dossier complet.'}`,
        type: NotificationType.COURIER,
      })
      .catch((error) => this.logger.error('Alerte livreur en échec', error));
    return this.mine(user.sub);
  }

  async mine(userId: number) {
    const courier = await this.prisma.courierProfile.findUnique({
      where: { userId },
      omit: {
        contract: true,
        company: true,
        signature: true,
        signedIp: true,
        approvedBy: true,
      },
    });
    if (!courier) return { courier: null };
    // Les adresses des fichiers restent réservées à l'administrateur.
    return {
      courier: {
        ...courier,
        idUrl: undefined,
        photoUrl: undefined,
        missing: missingIn(courier),
      },
    };
  }

  /** Remplit les cases vides seulement : ce qui a été vérifié ne change pas en douce. */
  async complete(userId: number, dto: CourierDetailsDto, files: Documents) {
    assertAdult(dto.birthDate);
    const sent = { ...dto, ...files };
    const done = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CourierProfile" WHERE "userId" = ${userId} FOR UPDATE`;
      const courier = await tx.courierProfile.findUnique({ where: { userId } });
      if (!courier) throw new NotFoundException('Livreur introuvable');
      const added = missingIn(courier).filter((key) => sent[key]);
      if (!added.length) {
        throw new BadRequestException('Remplissez au moins une information');
      }
      const next = await tx.courierProfile.update({
        where: { userId },
        data: {
          ...Object.fromEntries(added.map((key) => [key, sent[key]])),
          ...(!courier.plate && dto.plate && { plate: dto.plate }),
        },
      });
      const left = missingIn(next);
      if (!left.length) {
        await tx.courierProfile.update({
          where: { userId },
          data: { askedAt: null, askedBy: null, askedNote: null },
        });
      }
      return { courier, added, left };
    });
    for (const key of ['idUrl', 'photoUrl'] as const) {
      if (!done.added.includes(key)) deleteUpload(files[key]);
    }
    await this.notifications
      .notifyAdmins({
        title: `Dossier livreur ${done.left.length ? 'avancé' : 'complet'}`,
        message: `${done.courier.fullName} a ajouté : ${done.added.map((key) => DETAILS[key]).join(', ')}.`,
        type: NotificationType.COURIER,
      })
      .catch((error) => this.logger.error('Alerte livreur en échec', error));
    return this.mine(userId);
  }

  /** Demande au livreur ce qui manque, quand l'administrateur le décide. */
  async ask(id: number, { by, note }: AskDetailsDto) {
    const courier = await this.find(id);
    const missing = missingIn(courier);
    if (!missing.length) {
      throw new BadRequestException('Ce dossier est déjà complet');
    }
    await this.prisma.courierProfile.update({
      where: { id },
      data: {
        askedAt: new Date(),
        askedBy: by ?? null,
        askedNote: note || null,
      },
    });
    void this.tell(
      courier,
      'Complétez votre dossier livreur',
      [
        note,
        `Il manque : ${missing.map((key) => DETAILS[key]).join(', ')}.`,
        by &&
          `Envoyez-le avant le ${by.split('-').reverse().join('/')}, sinon votre compte pourra être bloqué.`,
        'Ouvrez votre espace livreur pour le faire.',
      ]
        .filter(Boolean)
        .join(' '),
    );
    return this.overview();
  }

  async pdf(where: { id: number } | { userId: number }) {
    const courier = await this.prisma.courierProfile.findUnique({ where });
    if (!courier) throw new NotFoundException('Livreur introuvable');
    return contractPdf(courier);
  }

  /* ---------------------------- ADMINISTRATEUR ---------------------------- */

  async overview() {
    const [settings, couriers, deliveries] = await Promise.all([
      this.settings(),
      this.prisma.courierProfile.findMany({
        include: { user: { select: { email: true } } },
        // Le texte du contrat et la signature sont dans le PDF.
        omit: { contract: true, company: true, signature: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.delivery.findMany({
        where: {
          OR: [
            { status: { in: ['PROPOSED', 'REFUSED'] } },
            // Gardées trois mois : preuves de livraison, et livreur qui annule trop.
            {
              OR: [{ cancelReason: { not: null } }, { status: 'DELIVERED' }],
              closedAt: { gte: new Date(Date.now() - 90 * 86_400_000) },
            },
            ...UNSETTLED.OR,
          ],
        },
        include: {
          points: { orderBy: { at: 'asc' } },
          order: {
            select: { totalAmount: true, status: true, address: true },
          },
        },
        orderBy: { id: 'desc' },
      }),
    ]);
    // Une proposition refusée puis reprise par un autre n'attend plus rien.
    const latest = await this.prisma.delivery.groupBy({
      by: ['orderId'],
      where: { orderId: { in: deliveries.map((d) => d.orderId) } },
      _max: { id: true },
    });
    const last = new Set(latest.map((l) => l._max.id));
    return {
      settings,
      couriers: couriers.map((c) => ({
        ...c,
        missing: missingIn(c),
        idUrl: c.idUrl && signKycUrl(c.idUrl),
        photoUrl: c.photoUrl && signKycUrl(c.photoUrl),
      })),
      deliveries: deliveries
        .filter(
          (d) =>
            d.status !== 'REFUSED' ||
            (last.has(d.id) && d.order.status === 'CONFIRMED'),
        )
        .map(({ order, ...d }) => ({
          ...d,
          placePhotoUrl: d.placePhotoUrl && signKycUrl(d.placePhotoUrl),
          // Quartier connu : à quelle distance de son centre était le livreur ?
          points: d.points.map((p) => ({
            ...p,
            km: kmFromPlace(
              order.address.addressLine.split(', ')[0],
              p.lat,
              p.lng,
            ),
          })),
          customer: order.address.fullName,
          customerPhone: order.address.phone,
          place: [order.address.addressLine, order.address.city]
            .filter(Boolean)
            .join(', '),
          totalAmount: order.totalAmount,
        })),
    };
  }

  async setStatus(id: number, dto: CourierStatusDto, adminName: string) {
    const courier = await this.find(id);
    if (courier.status === dto.status) return this.overview();
    if (dto.status === 'REJECTED' && courier.status !== 'PENDING') {
      throw new BadRequestException('Suspendez plutôt ce livreur');
    }
    if (dto.status === 'SUSPENDED' && courier.status !== 'APPROVED') {
      throw new BadRequestException('Ce livreur n’est pas validé');
    }
    if (dto.status === 'APPROVED' && courier.status === 'REJECTED') {
      throw new BadRequestException(
        'Ce dossier a été refusé : le livreur doit le renvoyer avec le lien',
      );
    }
    await this.prisma.$transaction([
      this.prisma.courierProfile.update({
        where: { id },
        data: {
          status: dto.status,
          note: dto.note || null,
          // La première validation fait commencer le contrat.
          ...(dto.status === 'APPROVED' &&
            !courier.approvedAt && {
              approvedAt: new Date(),
              approvedBy: adminName,
            }),
        },
      }),
      // Ce qui lui était proposé attend un autre livreur.
      ...(dto.status === 'SUSPENDED'
        ? [
            this.prisma.delivery.updateMany({
              where: { courierId: id, status: 'PROPOSED' },
              data: { status: 'REFUSED', closedAt: new Date() },
            }),
          ]
        : []),
    ]);
    const [title, message] = {
      APPROVED: [
        'Votre compte livreur est validé',
        'Ouvrez votre espace livreur pour voir les livraisons proposées.',
      ],
      REJECTED: [
        'Votre dossier livreur est refusé',
        'Vous pouvez le corriger et le renvoyer avec le même lien.',
      ],
      SUSPENDED: [
        'Votre compte livreur est suspendu',
        'Rapportez les colis et l’argent que vous avez. Appelez FoconShop.',
      ],
    }[dto.status];
    void this.tell(
      courier,
      title,
      [dto.note, message].filter(Boolean).join(' '),
    );
    return this.overview();
  }

  /** Notification et e-mail ; une panne d'e-mail ne bloque rien. */
  async tell(
    courier: Pick<CourierProfile, 'id' | 'userId'>,
    title: string,
    message: string,
    offer?: { lines: string[]; deliveryId: number },
  ) {
    try {
      await this.notifications.notifyCourier(courier.id, { title, message });
      const user = await this.prisma.user.findUnique({
        where: { id: courier.userId },
        select: { email: true },
      });
      if (user) {
        await this.email.sendCourierNotice(user.email, title, message, offer);
      }
    } catch (error) {
      this.logger.error(`Livreur ${courier.id} : message en échec`, error);
    }
  }

  async remove(id: number) {
    const courier = await this.find(id);
    await this.prisma.$transaction(async (tx) => {
      // Verrou : une livraison acceptée au même moment attend la suppression.
      await tx.$queryRaw`SELECT id FROM "CourierProfile" WHERE id = ${id} FOR UPDATE`;
      await assertCourierSettled(tx, id);
      await tx.delivery.updateMany({
        where: { courierId: id, status: 'PROPOSED' },
        data: { status: 'REFUSED', closedAt: new Date() },
      });
      await tx.courierProfile.delete({ where: { id } });
    });
    deleteUpload(courier.idUrl);
    deleteUpload(courier.photoUrl);
    return this.overview();
  }

  private async find(id: number) {
    const courier = await this.prisma.courierProfile.findUnique({
      where: { id },
    });
    if (!courier) throw new NotFoundException('Livreur introuvable');
    return courier;
  }
}
