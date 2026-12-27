import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import {
  toOrderStep,
  UpdateOrderDetailsDto,
  UpdateOrderStatusDto,
} from '../../orders/dto/update-order-status.dto';
import { OrdersService } from '../../orders/orders.service';
import { PaymentsService } from '../../payments/payments.service';

@Controller('admin/orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminOrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly paymentsService: PaymentsService,
  ) {}

  @Get()
  findAll() {
    return this.ordersService.findAll();
  }

  @Get('vendor/:vendorId')
  findVendorOrders(@Param('vendorId', ParseIntPipe) vendorId: number) {
    return this.ordersService.findOrdersForVendor(vendorId);
  }

  @Get('payment/:reference')
  getPaymentByReference(@Param('reference') reference: string) {
    return this.paymentsService.findByReference(reference);
  }

  @Get(':orderId/payments')
  getPaymentsByOrder(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.paymentsService.findByOrder(orderId);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.ordersService.setStep(id, toOrderStep(dto.status), {
      role: 'admin',
    });
  }

  /** Frais de livraison et adresse convenus au téléphone. */
  @Patch(':id')
  updateDetails(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderDetailsDto,
  ) {
    return this.ordersService.updateDetails(id, dto, { role: 'admin' });
  }

  @Delete(':id')
  deleteOrder(@Param('id', ParseIntPipe) id: number) {
    return this.ordersService.deleteOrder(id);
  }
}
