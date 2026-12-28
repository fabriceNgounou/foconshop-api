import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CouriersService } from './couriers.service';
import { DeliveriesService } from './deliveries.service';
import {
  AmountDto,
  AskDetailsDto,
  CourierSettingsDto,
  CourierStatusDto,
  PayDecisionDto,
  PriceDto,
  ProposeDto,
  SettleDto,
} from './dto';

@Controller('admin/couriers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminCouriersController {
  constructor(
    private readonly couriers: CouriersService,
    private readonly deliveries: DeliveriesService,
  ) {}

  @Get()
  overview() {
    return this.couriers.overview();
  }

  @Get('available')
  available() {
    return this.deliveries.available();
  }

  @Put('settings')
  async saveSettings(@Body() dto: CourierSettingsDto) {
    await this.couriers.saveSettings(dto);
    return this.couriers.overview();
  }

  @Post('link')
  @HttpCode(200)
  async renewLink() {
    await this.couriers.renewLink();
    return this.couriers.overview();
  }

  @Post('orders/:orderId')
  @HttpCode(200)
  propose(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: ProposeDto,
  ) {
    return this.deliveries.propose(orderId, dto, { role: 'admin' });
  }

  @Post('orders/:orderId/price')
  @HttpCode(200)
  priceOrder(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: AmountDto,
  ) {
    return this.deliveries.priceOrder(orderId, dto, { role: 'admin' });
  }

  @Delete('orders/:orderId')
  withdraw(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.deliveries.withdraw(orderId, { role: 'admin' });
  }

  @Post('deliveries/:id/decision')
  @HttpCode(200)
  decide(@Param('id', ParseIntPipe) id: number, @Body() dto: PayDecisionDto) {
    return this.deliveries.decide(id, dto);
  }

  /** Le bouton WhatsApp a été touché : le code est chez le client. */
  @Post('deliveries/:id/code-sent')
  @HttpCode(200)
  codeSent(@Param('id', ParseIntPipe) id: number) {
    return this.deliveries.codeSent(id);
  }

  @Post(':id/price')
  @HttpCode(200)
  price(@Param('id', ParseIntPipe) id: number, @Body() dto: PriceDto) {
    return this.deliveries.price(id, dto);
  }

  @Post(':id/ask')
  @HttpCode(200)
  ask(@Param('id', ParseIntPipe) id: number, @Body() dto: AskDetailsDto) {
    return this.couriers.ask(id, dto);
  }

  @Get(':id/contract')
  async contract(@Param('id', ParseIntPipe) id: number) {
    return new StreamableFile(await this.couriers.pdf({ id }), {
      type: 'application/pdf',
      disposition: `attachment; filename="contrat-livreur-${id}.pdf"`,
    });
  }

  @Patch(':id/status')
  setStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CourierStatusDto,
    @Req() req: Request & { user: { username: string } },
  ) {
    return this.couriers.setStatus(id, dto, req.user.username);
  }

  @Post(':id/settle')
  @HttpCode(200)
  settle(@Param('id', ParseIntPipe) id: number, @Body() dto: SettleDto) {
    return this.deliveries.settle(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.couriers.remove(id);
  }
}
