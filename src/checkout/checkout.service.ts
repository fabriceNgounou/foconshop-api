import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';

/** Commande passée depuis le panier enregistré du client connecté. */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
  ) {}

  private async load(userId: number, addressId: number) {
    const [cart, address] = await Promise.all([
      this.prisma.cart.findUnique({
        where: { userId },
        include: { items: true },
      }),
      this.prisma.address.findFirst({ where: { id: addressId, userId } }),
    ]);
    if (!cart || cart.items.length === 0) {
      throw new BadRequestException('Votre panier est vide');
    }
    if (!address) throw new NotFoundException('Adresse introuvable');
    return { cart, address };
  }

  async quote(userId: number, addressId: number) {
    const { cart, address } = await this.load(userId, addressId);
    return this.ordersService.quote(cart.items, address.city, address.country);
  }

  async confirmCheckout(userId: number, addressId: number) {
    const { cart, address } = await this.load(userId, addressId);
    const order = await this.ordersService.placeOrder(
      userId,
      { address, items: cart.items },
      address.id,
    );
    await this.prisma.cartItem.deleteMany({
      where: { id: { in: cart.items.map((item) => item.id) } },
    });
    return order;
  }
}
