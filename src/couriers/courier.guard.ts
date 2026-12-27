import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/** Livreur validé et non suspendu, relu en base à chaque appel. */
@Injectable()
export class CourierGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: { courierId: number | null } }>();
    if (!user?.courierId) {
      throw new ForbiddenException('Compte livreur non validé ou suspendu');
    }
    return true;
  }
}
