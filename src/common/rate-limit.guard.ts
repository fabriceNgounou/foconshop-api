import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';

const KEY = 'rateLimit';

/** Au plus `max` appels par adresse IP (et e-mail visé) en `seconds` secondes. */
export const RateLimit = (max: number, seconds: number) =>
  SetMetadata(KEY, { max, seconds });

/**
 * Compteur en mémoire : suffisant tant que l'API tourne sur une seule machine.
 * Il repart de zéro à chaque redémarrage.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private static readonly hits = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rule = this.reflector.get<{ max: number; seconds: number }>(
      KEY,
      context.getHandler(),
    );
    if (!rule) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const email = (request.body as { email?: unknown } | undefined)?.email;
    const target = typeof email === 'string' ? email.toLowerCase().trim() : '';
    const route = `${context.getClass().name}.${context.getHandler().name}`;
    // Railway donne l'adresse réelle du client dans X-Real-IP.
    const ip = request.header('x-real-ip') ?? request.ip;
    this.count(`${route}|${ip}|${target}`, rule.max, rule.seconds);
    // Large, car beaucoup de clients mobiles partagent une même adresse IP.
    if (target) this.count(`${route}|${ip}`, rule.max * 20, rule.seconds);
    return true;
  }

  private count(key: string, max: number, seconds: number) {
    const { hits } = RateLimitGuard;
    const now = Date.now();
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    const hit = hits.get(key);
    if (!hit || hit.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + seconds * 1000 });
      return;
    }
    if (++hit.count > max) {
      throw new HttpException(
        'Trop de tentatives. Réessayez dans quelques minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
