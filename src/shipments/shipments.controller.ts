import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ShipmentsService } from './shipments.service';

/** Suivi pour le client. L'avancement passe par /orders et /admin/orders. */
@Controller('shipments')
@UseGuards(JwtAuthGuard)
export class ShipmentsController {
  constructor(private readonly shipmentsService: ShipmentsService) {}

  @Get(':orderId')
  getShipment(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Req() req: any,
  ) {
    return this.shipmentsService.getShipmentByOrder(orderId, req.user.sub);
  }
}
