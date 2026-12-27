import {
  ConflictException,
  Injectable,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { InitiateRegisterDto } from './dto/initiate-register.dto';
import { ProfileDto } from './dto/profile.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { LoginDto } from './dto/login.dto';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { LoyaltySource, VendorStatus } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyResetOtpDto } from './dto/verify-reset-otp.dto';

/** Nombre d'essais permis pour un même code. */
export const MAX_OTP_ATTEMPTS = 5;
/** Nombre de codes de réinitialisation permis par compte sur 24 h. */
export const MAX_RESET_CODES_PER_DAY = 10;

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private readonly loyaltyService: LoyaltyService,
    private readonly emailService: EmailService,
  ) {}

  private async hashPassword(password: string) {
    const saltRounds = 10;
    return bcrypt.hash(password, saltRounds);
  }

  private async comparePassword(password: string, hash: string) {
    return bcrypt.compare(password, hash);
  }

  private generateOtp(): string {
    return randomInt(100000, 1000000).toString();
  }

  /**
   * Vérifie un code de réinitialisation. Chaque essai est compté en base AVANT
   * la comparaison, de façon atomique : des essais simultanés ne peuvent pas
   * dépasser la limite.
   */
  private async checkResetCode(email: string, otpCode: string) {
    const resetRequest = await this.prisma.passwordReset.findFirst({
      where: { email, isUsed: false },
      orderBy: { createdAt: 'desc' },
    });

    if (!resetRequest) {
      throw new BadRequestException('Invalid or expired reset code');
    }

    const attempt = await this.prisma.passwordReset.updateMany({
      where: {
        id: resetRequest.id,
        isUsed: false,
        attempts: { lt: MAX_OTP_ATTEMPTS },
      },
      data: { attempts: { increment: 1 } },
    });

    if (attempt.count === 0 || resetRequest.otpCode !== otpCode) {
      throw new BadRequestException('Invalid or expired reset code');
    }

    if (new Date() > resetRequest.otpExpiry) {
      await this.prisma.passwordReset.update({
        where: { id: resetRequest.id },
        data: { isUsed: true },
      });
      throw new BadRequestException('Reset code has expired');
    }

    return resetRequest;
  }

  /** Limite le nombre de codes, donc le nombre total d'essais par jour. */
  private async resetCodeLimitReached(email: string) {
    const count = await this.prisma.passwordReset.count({
      where: {
        email,
        createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });
    return count >= MAX_RESET_CODES_PER_DAY;
  }

  /**
   * ÉTAPE 1 : Initier l'inscription et envoyer l'OTP
   */
  async initiateRegister(dto: InitiateRegisterDto) {
    // Vérifier si l'email existe déjà
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existingUser) {
      throw new ConflictException('Email already in use');
    }
    // Sinon le refus n'arriverait qu'après le code, sans explication.
    if (
      dto.phone &&
      (await this.prisma.user.findUnique({ where: { phone: dto.phone } }))
    ) {
      throw new ConflictException('Phone already in use');
    }

    // Générer l'OTP
    const otpCode = this.generateOtp();
    const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Hasher le mot de passe
    const hashedPassword = await this.hashPassword(dto.password);

    // Supprimer toute tentative précédente avec cet email
    await this.prisma.pendingRegistration.deleteMany({
      where: { email: dto.email },
    });

    // Créer l'enregistrement temporaire
    await this.prisma.pendingRegistration.create({
      data: {
        email: dto.email,
        username: dto.username,
        phone: dto.phone,
        password: hashedPassword,
        place: dto.place,
        sex: dto.sex,
        ageRange: dto.ageRange,
        otpCode,
        otpExpiry,
      },
    });

    // Envoyer l'OTP par email
    await this.emailService.sendOtpEmail(dto.email, otpCode);

    return {
      message: 'OTP sent to your email',
      email: dto.email,
    };
  }

  /**
   * ÉTAPE 2 : Vérifier l'OTP et créer le compte
   */
  async verifyOtpAndRegister(dto: VerifyOtpDto) {
    // Récupérer l'enregistrement temporaire
    const pending = await this.prisma.pendingRegistration.findUnique({
      where: { email: dto.email },
    });

    if (!pending) {
      throw new BadRequestException('No pending registration found');
    }

    // Vérifier si l'OTP a expiré
    if (new Date() > pending.otpExpiry) {
      await this.prisma.pendingRegistration.delete({
        where: { email: dto.email },
      });
      throw new BadRequestException('OTP has expired');
    }

    // Compter l'essai avant de comparer le code
    const attempt = await this.prisma.pendingRegistration.updateMany({
      where: { email: dto.email, attempts: { lt: MAX_OTP_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count === 0) {
      throw new BadRequestException(
        'Too many attempts, please request a new code',
      );
    }

    // Vérifier le code OTP
    if (pending.otpCode !== dto.otpCode) {
      throw new BadRequestException('Invalid OTP code');
    }

    // Créer l'utilisateur
    const user = await this.prisma.user.create({
      data: {
        username: pending.username,
        email: pending.email,
        phone: pending.phone,
        password: pending.password, // Déjà hashé
        place: pending.place,
        sex: pending.sex,
        ageRange: pending.ageRange,
      },
      select: {
        id: true,
        username: true,
        email: true,
        phone: true,
        role: true,
        place: true,
        sex: true,
        ageRange: true,
        createdAt: true,
      },
    });

    // L'adresse vient d'être vérifiée : ses commandes sans compte la rejoignent.
    await this.prisma.order.updateMany({
      where: {
        userId: null,
        guestEmail: { equals: user.email, mode: 'insensitive' },
      },
      data: { userId: user.id },
    });

    // Supprimer l'enregistrement temporaire
    await this.prisma.pendingRegistration.delete({
      where: { email: dto.email },
    });

    // Ajouter les points de fidélité
    await this.loyaltyService.addPoints(
      user.id,
      250,
      LoyaltySource.SIGNUP,
      `SIGNUP_${user.id}`,
    );

    return { 
      message: 'Account created successfully',
      // Sans cette clé, le client semble connecté mais chaque demande est refusée.
      access_token: this.jwtService.sign({
        sub: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        vendorId: null,
      }),
      user,
    };
  }

  updateProfile(userId: number, dto: ProfileDto) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { place: dto.place, sex: dto.sex, ageRange: dto.ageRange },
      select: { place: true, sex: true, ageRange: true },
    });
  }

  /**
   * RENVOYER L'OTP
   */
  async resendOtp(email: string) {
    const pending = await this.prisma.pendingRegistration.findUnique({
      where: { email },
    });

    if (!pending) {
      throw new BadRequestException('No pending registration found');
    }

    // Générer un nouveau code
    const otpCode = this.generateOtp();
    const otpExpiry = new Date(Date.now() + 10 * 60 * 1000);

    // Mettre à jour
    await this.prisma.pendingRegistration.update({
      where: { email },
      data: { otpCode, otpExpiry, attempts: 0 },
    });

    // Renvoyer l'email
    await this.emailService.sendOtpEmail(email, otpCode);

    return { message: 'OTP resent successfully' };
  }

  async validateUser(email: string, pass: string) {
    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    if (!user) return null;
    const matched = await this.comparePassword(pass, user.password);
    if (!matched) return null;
    const { password, ...rest } = user as any;
    return rest;
  }

  async login(dto: LoginDto) {
  const user = await this.prisma.user.findUnique({
    where: { email: dto.email },
    include: {
      vendor: true,
      courier: { select: { status: true } },
    },
  });

  if (!user) {
    throw new UnauthorizedException('Invalid credentials');
  }

  const valid = await this.comparePassword(dto.password, user.password);
  if (!valid) {
    throw new UnauthorizedException('Invalid credentials');
  }

  // ✅ ASSERTION DE TYPE : Forcer user.vendor en tant que tableau
  const vendors = (user.vendor || []) as Array<{
    id: number;
    status: VendorStatus;
    businessName: string;
  }>;

  const approvedVendor = vendors.find((v) => v.status === 'APPROVED');
  const vendorId = approvedVendor?.id ?? null;

  const payload = {
    sub: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    vendorId,
  };

  const accessToken = this.jwtService.sign(payload);

  return {
    access_token: accessToken,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      vendorId,
      phone: user.phone,
      place: user.place,
      sex: user.sex,
      ageRange: user.ageRange,
      courierStatus: user.courier?.status ?? null,
    },
  };
}
  /**
   * ÉTAPE 1 : Demander la réinitialisation du mot de passe
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    // Vérifier si l'utilisateur existe
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      // Pour des raisons de sécurité, on ne révèle pas si l'email existe ou non
      return {
        message: 'If this email exists, a reset code has been sent',
      };
    }

    // Limite atteinte : même réponse, mais aucun nouveau code
    if (await this.resetCodeLimitReached(dto.email)) {
      return {
        message: 'If this email exists, a reset code has been sent',
        email: dto.email,
      };
    }

    // Générer l'OTP
    const otpCode = this.generateOtp();
    const otpExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Invalider tous les codes précédents non utilisés pour cet email
    await this.prisma.passwordReset.updateMany({
      where: {
        email: dto.email,
        isUsed: false,
      },
      data: {
        isUsed: true,
      },
    });

    // Créer une nouvelle demande de réinitialisation
    await this.prisma.passwordReset.create({
      data: {
        email: dto.email,
        otpCode,
        otpExpiry,
      },
    });

    // Envoyer l'OTP par email
    await this.emailService.sendPasswordResetOtp(dto.email, otpCode);

    return {
      message: 'If this email exists, a reset code has been sent',
      email: dto.email,
    };
  }

  /**
   * ÉTAPE 2 : Vérifier l'OTP de réinitialisation (optionnel)
   * Cette méthode permet de vérifier le code avant de soumettre le nouveau mot de passe
   */
  async verifyResetOtp(dto: VerifyResetOtpDto) {
    const resetRequest = await this.checkResetCode(dto.email, dto.otpCode);

    // Code correct : ne pas pénaliser les fautes de frappe à l'étape suivante
    await this.prisma.passwordReset.update({
      where: { id: resetRequest.id },
      data: { attempts: 0 },
    });

    return {
      message: 'OTP verified successfully',
      valid: true,
    };
  }

  /**
   * ÉTAPE 3 : Réinitialiser le mot de passe
   */
  async resetPassword(dto: ResetPasswordDto) {
    // Vérifier si l'utilisateur existe
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      throw new BadRequestException('Invalid request');
    }

    // Vérifier le code OTP
    const resetRequest = await this.checkResetCode(dto.email, dto.otpCode);

    // Hasher le nouveau mot de passe
    const hashedPassword = await this.hashPassword(dto.newPassword);

    // Consommer le code : il ne peut servir qu'une fois
    const consumed = await this.prisma.passwordReset.updateMany({
      where: { id: resetRequest.id, isUsed: false },
      data: { isUsed: true },
    });
    if (consumed.count === 0) {
      throw new BadRequestException('Invalid or expired reset code');
    }

    // Mettre à jour le mot de passe
    await this.prisma.user.update({
      where: { email: dto.email },
      data: { password: hashedPassword },
    });

    // Envoyer un email de confirmation
    await this.emailService.sendPasswordResetConfirmation(dto.email);

    return {
      message: 'Password reset successfully',
    };
  }

  /**
   * Renvoyer l'OTP de réinitialisation
   */
  async resendResetOtp(email: string) {
    // Vérifier si l'utilisateur existe
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      // Pour des raisons de sécurité, on ne révèle pas si l'email existe ou non
      return {
        message: 'If this email exists, a new code has been sent',
      };
    }

    // Vérifier s'il y a une demande en cours
    const existingRequest = await this.prisma.passwordReset.findFirst({
      where: {
        email,
        isUsed: false,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Limiter le renvoi (par exemple, pas plus d'un renvoi toutes les 2 minutes)
    if (existingRequest) {
      const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
      if (existingRequest.createdAt > twoMinutesAgo) {
        throw new BadRequestException(
          'Please wait before requesting a new code',
        );
      }
    }

    // Limite atteinte : même réponse, mais aucun nouveau code
    if (await this.resetCodeLimitReached(email)) {
      return {
        message: 'If this email exists, a new code has been sent',
      };
    }

    // Invalider tous les codes précédents
    await this.prisma.passwordReset.updateMany({
      where: {
        email,
        isUsed: false,
      },
      data: {
        isUsed: true,
      },
    });

    // Générer un nouveau code
    const otpCode = this.generateOtp();
    const otpExpiry = new Date(Date.now() + 10 * 60 * 1000);

    // Créer une nouvelle demande
    await this.prisma.passwordReset.create({
      data: {
        email,
        otpCode,
        otpExpiry,
      },
    });

    // Renvoyer l'email
    await this.emailService.sendPasswordResetOtp(email, otpCode);

    return {
      message: 'If this email exists, a new code has been sent',
    };
  }
}