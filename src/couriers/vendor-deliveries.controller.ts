import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VendorApprovedGuard } from '../vendor/guards/vendor-approved.guard';
import { DeliveriesService } from './deliveries.service';
import { AmountDto, ProposeDto } from './dto';

type VendorRequest = Request & { user: { vendorId: number } };

/** Le vendeur propose ses propres commandes aux livreurs validés. */
@Controller('vendor-deliveries')
@UseGuards(JwtAuthGuard, VendorApprovedGuard)
export class VendorDeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  @Get('available')
  available() {
    return this.deliveries.available();
  }

  @Post('orders/:orderId')
  @HttpCode(200)
  propose(
    @Req() req: VendorRequest,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: ProposeDto,
  ) {
    return this.deliveries.propose(orderId, dto, {
      role: 'vendor',
      vendorId: req.user.vendorId,
    });
  }

  @Post('orders/:orderId/price')
  @HttpCode(200)
  price(
    @Req() req: VendorRequest,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: AmountDto,
  ) {
    return this.deliveries.priceOrder(orderId, dto, {
      role: 'vendor',
      vendorId: req.user.vendorId,
    });
  }

  @Delete('orders/:orderId')
  withdraw(
    @Req() req: VendorRequest,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.deliveries.withdraw(orderId, {
      role: 'vendor',
      vendorId: req.user.vendorId,
    });
  }
}
