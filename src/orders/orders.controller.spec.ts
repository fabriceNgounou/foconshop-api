import { ExecutionContext, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

jest.mock('./orders.service', () => ({ OrdersService: class {} }));

describe('Routes vendeur de /orders', () => {
  let app: NestExpressApplication;
  let user: { sub: number; role: string; vendorId: number | null };
  const service = {
    setStep: jest.fn().mockResolvedValue({}),
    findOrdersForVendor: jest.fn().mockResolvedValue([]),
  };
  const vendors: Record<number, string> = { 7: 'APPROVED', 8: 'PENDING' };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        { provide: OrdersService, useValue: service },
        {
          provide: PrismaService,
          useValue: {
            vendorProfile: {
              findUnique: ({ where }: { where: { id: number } }) =>
                Promise.resolve(
                  vendors[where.id]
                    ? { id: where.id, status: vendors[where.id] }
                    : null,
                ),
            },
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest<{ user: unknown }>().user = user;
          return true;
        },
      })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());
  afterAll(() => app.close());

  const markPaid = () =>
    request(app.getHttpServer())
      .patch('/orders/vendor/1/status')
      .send({ status: 'PAID' });

  it.each([
    ['un client', null],
    ['un vendeur non approuvé', 8],
  ])('interdit à %s de marquer une commande payée', async (_, vendorId) => {
    user = { sub: 1, role: 'CLIENT', vendorId };
    await markPaid().expect(403);
    expect(service.setStep).not.toHaveBeenCalled();
  });

  it('laisse un vendeur approuvé faire avancer sa commande', async () => {
    user = { sub: 2, role: 'VENDOR', vendorId: 7 };
    await markPaid().expect(200);
    expect(service.setStep).toHaveBeenCalledWith(1, 'DELIVERED', {
      role: 'vendor',
      vendorId: 7,
    });
  });

  it('refuse un statut inconnu', async () => {
    user = { sub: 2, role: 'VENDOR', vendorId: 7 };
    await request(app.getHttpServer())
      .patch('/orders/vendor/1/status')
      .send({ status: 'GRATUIT' })
      .expect(400);
    expect(service.setStep).not.toHaveBeenCalled();
  });

  it('interdit à un client de lister les commandes vendeur', async () => {
    user = { sub: 1, role: 'CLIENT', vendorId: null };
    await request(app.getHttpServer())
      .get('/orders/vendor/my-orders')
      .expect(403);
  });

  it('laisse un vendeur approuvé lister ses commandes', async () => {
    user = { sub: 2, role: 'VENDOR', vendorId: 7 };
    await request(app.getHttpServer())
      .get('/orders/vendor/my-orders')
      .expect(200);
    expect(service.findOrdersForVendor).toHaveBeenCalledWith(7);
  });
});
