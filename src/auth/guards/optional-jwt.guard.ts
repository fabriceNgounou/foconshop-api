import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Reconnaît le client s'il est connecté, sans l'exiger. */
@Injectable()
export class OptionalJwtGuard extends AuthGuard('jwt') {
  handleRequest<T>(_error: unknown, user: T): T {
    return (user || null) as T;
  }
}
