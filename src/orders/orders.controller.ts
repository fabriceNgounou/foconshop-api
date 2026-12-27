import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { OrdersService } from './orders.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VendorApprovedGuard } from '../vendor/guards/vendor-approved.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { CreateOrderDto, QuoteOrderDto } from './dto/create-order-item-dto';
import { ClaimOrdersDto } from './dto/claim-orders.dto';
import {
  toOrderStep,
  TrackOrderDto,
  UpdateOrderDetailsDto,
  UpdateOrderStatusDto,
} from './dto/update-order-status.dto';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  /* ========================= PUBLIC ========================= */

  /** Prix réels et frais de livraison, sans créer de commande. */
  @Post('quote')
  @HttpCode(200)
  quote(@Body() dto: QuoteOrderDto) {
    return this.ordersService.quote(dto.items, dto.place ?? dto.city);
  }

  @UseGuards(RateLimitGuard)
  @RateLimit(60, 60 * 60)
  @Post('guest')
  createGuestOrder(@Body() dto: CreateOrderDto) {
    return this.ordersService.createGuestOrder(dto);
  }

  @UseGuards(RateLimitGuard)
  @RateLimit(30, 15 * 60)
  @Post('track')
  @HttpCode(200)
  track(@Body() dto: TrackOrderDto) {
    return this.ordersService.track(dto.orderId, dto.phone, dto.key);
  }

  /* ========================= CLIENT ========================= */

  @UseGuards(JwtAuthGuard)
  @Post('authenticated')
  createAuthenticatedOrder(@Req() req: any, @Body() dto: CreateOrderDto) {
    return this.ordersService.createAuthenticatedUserOrder(req.user.sub, dto);
  }

  /** Commandes passées sans compte sur ce téléphone, ajoutées au compte. */
  @UseGuards(JwtAuthGuard)
  @Post('claim')
  @HttpCode(200)
  claim(@Req() req: any, @Body() dto: ClaimOrdersDto) {
    return this.ordersService.claim(req.user.sub, dto.orders);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  getMyOrders(@Req() req: any) {
    return this.ordersService.findMyOrders(req.user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/pdf')
  async getPdf(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return new StreamableFile(await this.ordersService.getPdf(id, req.user), {
      type: 'application/pdf',
      disposition: `attachment; filename="commande-${id}.pdf"`,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  getMyOrder(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.ordersService.findOneMyOrder(id, req.user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/cancel')
  cancelOrder(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.ordersService.setStep(id, 'CANCELLED', {
      role: 'client',
      userId: req.user.sub,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/status')
  getStatus(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.ordersService.getOrderStatus(id, req.user.sub);
  }

  /* ========================= VENDEUR ========================= */

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Get('vendor/my-orders')
  getVendorOrders(@Req() req: any) {
    return this.ordersService.findOrdersForVendor(req.user.vendorId);
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch('vendor/:id/status')
  updateOrderStatusByVendor(
    @Param('id', ParseIntPipe) orderId: number,
    @Body() dto: UpdateOrderStatusDto,
    @Req() req: any,
  ) {
    return this.ordersService.setStep(orderId, toOrderStep(dto.status), {
      role: 'vendor',
      vendorId: req.user.vendorId,
    });
  }

  /** Frais, jour et lieu convenus par le vendeur avec son client. */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch('vendor/:id')
  updateDetailsByVendor(
    @Param('id', ParseIntPipe) orderId: number,
    @Body() dto: UpdateOrderDetailsDto,
    @Req() req: any,
  ) {
    return this.ordersService.updateDetails(orderId, dto, {
      role: 'vendor',
      vendorId: req.user.vendorId,
    });
  }
}
