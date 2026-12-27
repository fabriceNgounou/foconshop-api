import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { InitiateRegisterDto } from './dto/initiate-register.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyResetOtpDto } from './dto/verify-reset-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ProfileDto } from './dto/profile.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';

@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(private authService: AuthService) {}

  // ========== INSCRIPTION ==========
  @RateLimit(6, 15 * 60)
  @Post('register/initiate')
  async initiateRegister(@Body() dto: InitiateRegisterDto) {
    return this.authService.initiateRegister(dto);
  }

  @RateLimit(15, 15 * 60)
  @Post('register/verify')
  async verifyOtpAndRegister(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtpAndRegister(dto);
  }

  @RateLimit(6, 15 * 60)
  @Post('register/resend-otp')
  async resendOtp(@Body('email') email: string) {
    return this.authService.resendOtp(email);
  }

  // ========== CONNEXION ==========
  @HttpCode(HttpStatus.OK)
  @RateLimit(10, 15 * 60)
  @Post('login')
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(@Req() req: any) {
    return req.user;
  }

  /** Quartier, sexe et tranche d'âge, modifiables par le client. */
  @UseGuards(JwtAuthGuard)
  @Patch('me')
  updateMe(@Req() req: { user: { sub: number } }, @Body() dto: ProfileDto) {
    return this.authService.updateProfile(req.user.sub, dto);
  }

  // ========== RÉINITIALISATION MOT DE PASSE ==========

  /**
   * Étape 1 : Demander un code de réinitialisation
   */
  @RateLimit(6, 15 * 60)
  @Post('password/forgot')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  /**
   * Étape 2 (optionnelle) : Vérifier le code avant de réinitialiser
   */
  @RateLimit(15, 15 * 60)
  @Post('password/verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyResetOtp(@Body() dto: VerifyResetOtpDto) {
    return this.authService.verifyResetOtp(dto);
  }

  /**
   * Étape 3 : Réinitialiser le mot de passe
   */
  @RateLimit(15, 15 * 60)
  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  /**
   * Renvoyer le code de réinitialisation
   */
  @RateLimit(6, 15 * 60)
  @Post('password/resend-otp')
  @HttpCode(HttpStatus.OK)
  async resendResetOtp(@Body('email') email: string) {
    return this.authService.resendResetOtp(email);
  }
}
