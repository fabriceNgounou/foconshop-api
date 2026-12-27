import {
  BadRequestException,
  Body,
  CallHandler,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  NestInterceptor,
  Param,
  ParseIntPipe,
  Post,
  Req,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { catchError, throwError } from 'rxjs';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { courierUpload, deleteUpload } from '../common/uploads';
import { CourierGuard } from './courier.guard';
import { CouriersService } from './couriers.service';
import { DeliveriesService } from './deliveries.service';
import {
  ApplyCourierDto,
  CancelDeliveryDto,
  DeliverDto,
  ProblemDto,
} from './dto';

type CourierRequest = Request & {
  user: { sub: number; role: string; courierId: number };
};
type Files = {
  idDocument?: Express.Multer.File[];
  photo?: Express.Multer.File[];
};

const urlOf = (file: Express.Multer.File) => `/uploads/kyc/${file.filename}`;

/** Un dossier refusé, même par un champ mal rempli, ne laisse aucune pièce d'identité. */
@Injectable()
class DiscardOnError implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(
      catchError((error: unknown) => {
        const files = context.switchToHttp().getRequest<Request>()
          .files as Files;
        for (const file of [
          ...(files?.idDocument ?? []),
          ...(files?.photo ?? []),
        ])
          deleteUpload(urlOf(file));
        return throwError(() => error);
      }),
    );
  }
}

@Controller('couriers')
export class CouriersController {
  constructor(
    private readonly couriers: CouriersService,
    private readonly deliveries: DeliveriesService,
  ) {}

  /* ------------------------------ INSCRIPTION ----------------------------- */

  @UseGuards(RateLimitGuard)
  @RateLimit(60, 15 * 60)
  @Get('invite/:code')
  invite(@Param('code') code: string) {
    return this.couriers.invite(code);
  }

  @UseGuards(RateLimitGuard, JwtAuthGuard)
  @RateLimit(20, 60 * 60)
  @Post('apply')
  @UseInterceptors(
    DiscardOnError,
    FileFieldsInterceptor(
      [
        { name: 'idDocument', maxCount: 1 },
        { name: 'photo', maxCount: 1 },
      ],
      courierUpload,
    ),
  )
  apply(
    @Req() req: CourierRequest,
    @Body() dto: ApplyCourierDto,
    @UploadedFiles() files: Files,
  ) {
    const id = files?.idDocument?.[0];
    const photo = files?.photo?.[0];
    if (!id) throw new BadRequestException('Ajoutez votre pièce d’identité');
    if (!photo?.mimetype.startsWith('image/')) {
      throw new BadRequestException('Ajoutez une photo de votre visage');
    }
    return this.couriers.apply(
      req.user,
      dto,
      { idUrl: urlOf(id), photoUrl: urlOf(photo) },
      req.header('x-real-ip') ?? req.ip,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@Req() req: CourierRequest) {
    return this.couriers.mine(req.user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me/contract')
  async contract(@Req() req: CourierRequest) {
    return new StreamableFile(
      await this.couriers.pdf({ userId: req.user.sub }),
      {
        type: 'application/pdf',
        disposition: 'attachment; filename="contrat-livreur.pdf"',
      },
    );
  }

  /* ------------------------------ LIVRAISONS ------------------------------ */

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Get('deliveries')
  list(@Req() req: CourierRequest) {
    return this.deliveries.mine(req.user.courierId);
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/accept')
  @HttpCode(200)
  accept(@Req() req: CourierRequest, @Param('id', ParseIntPipe) id: number) {
    return this.deliveries.accept(id, req.user.courierId);
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/refuse')
  @HttpCode(200)
  refuse(@Req() req: CourierRequest, @Param('id', ParseIntPipe) id: number) {
    return this.deliveries.refuse(id, req.user.courierId);
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/pickup')
  @HttpCode(200)
  pickup(@Req() req: CourierRequest, @Param('id', ParseIntPipe) id: number) {
    return this.deliveries.advance(id, req.user.courierId, 'IN_TRANSIT');
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/depart')
  @HttpCode(200)
  depart(@Req() req: CourierRequest, @Param('id', ParseIntPipe) id: number) {
    return this.deliveries.advance(id, req.user.courierId, 'OUT_FOR_DELIVERY');
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/deliver')
  @HttpCode(200)
  deliver(
    @Req() req: CourierRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DeliverDto,
  ) {
    return this.deliveries.deliver(id, req.user.courierId, dto.code);
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/cancel')
  @HttpCode(200)
  cancel(
    @Req() req: CourierRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelDeliveryDto,
  ) {
    return this.deliveries.cancel(id, req.user.courierId, dto.reason);
  }

  @UseGuards(JwtAuthGuard, CourierGuard)
  @Post('deliveries/:id/problem')
  @HttpCode(200)
  problem(
    @Req() req: CourierRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ProblemDto,
  ) {
    return this.deliveries.report(id, req.user.courierId, dto.text);
  }
}
