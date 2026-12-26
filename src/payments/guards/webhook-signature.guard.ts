import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  RawBodyRequest,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

export const WEBHOOK_SIGNATURE_HEADER = 'x-webhook-signature';
export const WEBHOOK_TIMESTAMP_HEADER = 'x-webhook-timestamp';

const MIN_SECRET_LENGTH = 32;
const MAX_AGE_SECONDS = 5 * 60;

/**
 * N'accepte que les appels signés avec PAYMENT_WEBHOOK_SECRET :
 *   signature = HMAC-SHA256(secret, `${timestamp}.${corps brut}`) en hexadécimal
 *   timestamp = heure Unix en secondes, valable 5 minutes
 *
 * Sans secret configuré, tous les appels sont refusés.
 */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  private readonly logger = new Logger(WebhookSignatureGuard.name);

  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const secret = this.config.get<string>('PAYMENT_WEBHOOK_SECRET');
    if (!secret || secret.length < MIN_SECRET_LENGTH) {
      this.logger.error(
        `PAYMENT_WEBHOOK_SECRET absent ou trop court (minimum ${MIN_SECRET_LENGTH} caractères) : webhook refusé`,
      );
      throw new ServiceUnavailableException('Webhook de paiement désactivé');
    }

    const req = context.switchToHttp().getRequest<RawBodyRequest<Request>>();
    const timestamp = req.header(WEBHOOK_TIMESTAMP_HEADER) ?? '';
    const signature = req.header(WEBHOOK_SIGNATURE_HEADER) ?? '';

    if (
      !req.rawBody ||
      !this.isRecent(timestamp) ||
      !this.isValid(secret, timestamp, req.rawBody, signature)
    ) {
      this.logger.warn('Webhook de paiement refusé : signature invalide');
      throw new UnauthorizedException('Signature invalide');
    }

    return true;
  }

  private isRecent(timestamp: string): boolean {
    if (!/^\d{1,12}$/.test(timestamp)) return false;
    return Math.abs(Date.now() / 1000 - Number(timestamp)) <= MAX_AGE_SECONDS;
  }

  private isValid(
    secret: string,
    timestamp: string,
    rawBody: Buffer,
    signature: string,
  ): boolean {
    if (!/^[0-9a-f]{64}$/i.test(signature)) return false;
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest();
    return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  }
}
