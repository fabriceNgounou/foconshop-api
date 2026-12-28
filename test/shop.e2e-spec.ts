/**
 * Parcours complet avec une vraie base de TEST (jamais la production) :
 * DATABASE_URL=postgresql://…@localhost:5433/shop_test npm run test:e2e
 */
import { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { claimKey } from '../src/orders/claim-key';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request = require('supertest');
import { DeliveriesService } from '../src/couriers/deliveries.service';
import { CartReminderService } from '../src/cart/cart-reminder.service';
import { setupApp } from '../src/setup-app';

interface Mail {
  to: string;
  subject: string;
  html: string;
  attachments?: unknown[];
}
const mails: Mail[] = [];
let mailDown = false;
jest.mock('resend', () => ({
  Resend: class {
    emails = {
      send: (mail: Mail) => {
        if (mailDown) {
          return Promise.resolve({ error: { message: 'quota dépassé' } });
        }
        mails.push(mail);
        return Promise.resolve({ data: { id: '1' }, error: null });
      },
    };
  },
}));

if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '')) {
  throw new Error('Ces tests effacent la base : base locale obligatoire.');
}
process.env.JWT_SECRET = 'cle-de-test';
process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'foconshop-'));
const uploads = process.env.UPLOAD_DIR;

const prisma = new PrismaClient();
let app: NestExpressApplication;
let jwt: JwtService;
const ids: Record<string, number> = {};

const as = (who?: string) => {
  const send =
    (method: 'get' | 'post' | 'patch' | 'put' | 'delete') =>
    (url: string, body?: object) => {
      const req = request(app.getHttpServer())[method](url);
      if (who)
        req.set('Authorization', `Bearer ${jwt.sign({ sub: ids[who] })}`);
      return body ? req.send(body) : req;
    };
  return {
    get: send('get'),
    post: send('post'),
    patch: send('patch'),
    put: send('put'),
    delete: send('delete'),
  };
};

const address = { fullName: 'Awa', phone: '+237 690 11 22 33' };
const stock = async (id: number) =>
  (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stock;
const settle = () => new Promise((r) => setTimeout(r, 250));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

beforeAll(async () => {
  const { AppModule } = await import('../src/app.module');
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication<NestExpressApplication>({
    rawBody: true,
    logger: false,
  });
  setupApp(app);
  await app.init();
  jwt = module.get(JwtService, { strict: false });
});

beforeEach(async () => {
  await settle();
  await prisma.$executeRawUnsafe(
    'TRUNCATE "User","Address","Order","Category","ContactMessage","Coupon","CartReminder" RESTART IDENTITY CASCADE',
  );
  mails.length = 0;
  mailDown = false;
  for (const [name, role] of [
    ['admin', Role.ADMIN],
    ['vendeur', Role.VENDOR],
    ['rival', Role.VENDOR],
    ['client', Role.CLIENT],
  ] as const) {
    const user = await prisma.user.create({
      data: {
        username: name,
        email: `${name}@test.local`,
        password: 'hash-secret',
        role,
      },
    });
    ids[name] = user.id;
  }
  const category = await prisma.category.create({
    data: { name: 'Mode', slug: 'mode' },
  });
  ids.category = category.id;
  for (const name of ['vendeur', 'rival']) {
    const shop = await prisma.vendorProfile.create({
      data: {
        userId: ids[name],
        businessName: `Boutique ${name}`,
        slug: name,
        phone: '1',
        address: 'x',
        city: 'Douala',
        region: 'Littoral',
        status: 'APPROVED',
      },
    });
    ids[`${name}Shop`] = shop.id;
    const product = await prisma.product.create({
      data: {
        title: `Sac ${name}`,
        slug: `sac-${name}`,
        vendorId: shop.id,
        categoryId: category.id,
        variants: {
          create: [
            { name: 'Noir', price: 10000, stock: 3 },
            { name: 'Rouge <b>', price: 12000, stock: 5 },
          ],
        },
      },
      include: { variants: { orderBy: { id: 'asc' } } },
    });
    ids[`${name}Product`] = product.id;
    ids[`${name}Noir`] = product.variants[0].id;
    ids[`${name}Rouge`] = product.variants[1].id;
  }
});

afterAll(async () => {
  await settle();
  await app.close();
  await prisma.$disconnect();
});

const guestOrder = (extra: object = {}, variantId = ids.vendeurRouge) =>
  as().post('/orders/guest', {
    address,
    items: [{ variantId, quantity: 2 }],
    ...extra,
  });

describe('Commande à la livraison', () => {
  it('se passe avec un prénom et un téléphone, et garde le modèle', async () => {
    const { body } = await guestOrder().expect(201);
    expect(body).toMatchObject({
      status: 'PENDING',
      subtotal: 24000,
      deliveryFee: null,
      totalAmount: 24000,
      items: [{ name: 'Sac vendeur', variantName: 'Rouge <b>', quantity: 2 }],
      payment: { method: 'COD', status: 'PENDING', amount: 24000 },
      shipment: { status: 'CREATED' },
    });
    expect(await stock(ids.vendeurRouge)).toBe(3);

    await settle();
    const [admin, vendor, rival] = await Promise.all(
      ['admin', 'vendeur', 'rival'].map((who) =>
        as(who).get('/notifications').expect(200),
      ),
    );
    expect(admin.body).toHaveLength(1);
    expect(admin.body[0].message).toContain('modèle : Rouge');
    expect(admin.body[0].message).toContain('690 11 22 33');
    expect(vendor.body).toHaveLength(1);
    expect(rival.body).toHaveLength(0);
    expect(mails.map((m) => m.to).sort()).toEqual([
      'admin@test.local',
      'vendeur@test.local',
    ]);
    expect(mails[0].html).toContain('Modèle : Rouge &lt;b&gt;');
  });

  it.each([
    ['sans prénom', { address: { phone: '690112233' } }],
    ['sans téléphone', { address: { fullName: 'Awa' } }],
    ['avec un faux téléphone', { address: { fullName: 'Awa', phone: '12' } }],
    ['avec un sexe inconnu', { address: { ...address, sex: 'X' } }],
    ['avec un jour impossible', { wishedDay: '2027-02-31' }],
    ['avec un moment inconnu', { wishedTime: 'minuit' }],
    ['avec un message trop long', { note: 'a'.repeat(501) }],
    ['avec un panier vide', { items: [] }],
    ['avec un prix envoyé par le client', { totalAmount: 1 }],
  ])('est refusée %s', async (_, extra) => {
    await guestOrder(extra).expect(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it('garde le sexe facultatif, même quand le lieu est corrigé', async () => {
    const without = await guestOrder().expect(201);
    expect(without.body.address.sex).toBeNull();
    const { body } = await guestOrder(
      { address: { ...address, sex: 'F' } },
      ids.vendeurNoir,
    ).expect(201);
    expect(body.address.sex).toBe('F');
    const changed = await as('admin')
      .patch(`/admin/orders/${body.id}`, { city: 'Oyem' })
      .expect(200);
    expect(changed.body.address).toMatchObject({ sex: 'F', city: 'Oyem' });
  });

  it('garde le jour souhaité et le message, facultatifs', async () => {
    const without = await guestOrder().expect(201);
    expect(without.body).toMatchObject({
      wishedDay: null,
      wishedTime: null,
      note: null,
    });
    await settle();
    mails.length = 0;
    const { body } = await guestOrder(
      {
        guestEmail: 'awa@test.local',
        wishedDay: '2027-01-05',
        wishedTime: 'matin',
        note: '  Appelez avant <b>',
      },
      ids.vendeurNoir,
    ).expect(201);
    expect(body).toMatchObject({
      wishedDay: '2027-01-05',
      wishedTime: 'matin',
      note: 'Appelez avant <b>',
    });
    await settle();
    expect(mails.map((m) => m.to)).toContain('awa@test.local');
    for (const mail of mails) {
      expect(mail.html).toContain('mardi 5 janvier, le matin');
      expect(mail.html).toContain('Appelez avant &lt;b&gt;');
    }
  });

  it('envoie le bon de commande par e-mail', async () => {
    await guestOrder({ guestEmail: 'awa@test.local' }).expect(201);
    await settle();
    const mail = mails.find((m) => m.to === 'awa@test.local');
    expect(mail?.attachments).toHaveLength(1);
  });

  it('aboutit même si les e-mails sont en panne', async () => {
    mailDown = true;
    await guestOrder({ guestEmail: 'awa@test.local' }).expect(201);
  });

  it('ne vend jamais deux fois le dernier exemplaire', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        guestOrder({ items: [{ variantId: ids.vendeurNoir, quantity: 1 }] }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 400)).toHaveLength(3);
    expect(await stock(ids.vendeurNoir)).toBe(0);
    await settle();
    const { body } = await as('vendeur').get('/notifications');
    expect(
      body.some((n: { type: string }) => n.type === 'PRODUCT_OUT_OF_STOCK'),
    ).toBe(true);
  });

  it('refuse un produit masqué ou une boutique suspendue', async () => {
    await prisma.product.update({
      where: { id: ids.rivalProduct },
      data: { isActive: false },
    });
    await guestOrder({}, ids.rivalNoir).expect(404);
    await prisma.vendorProfile.update({
      where: { id: ids.vendeurShop },
      data: { status: 'REJECTED' },
    });
    await guestOrder().expect(404);
    expect((await as().get('/products')).body).toHaveLength(0);
  });

  it('se suit sans compte avec le téléphone, pas sans', async () => {
    const { body } = await guestOrder();
    const track = (phone: string) =>
      as().post('/orders/track', { orderId: body.id, phone });
    const ok = await track('690112233').expect(200);
    expect(ok.body.items[0].variantName).toBe('Rouge <b>');
    await track('699999999').expect(404);
    await track('').expect(404);
  });

  it('passe depuis le panier du client connecté et le vide', async () => {
    await as('client')
      .post('/cart/items', { variantId: ids.vendeurNoir, quantity: 2 })
      .expect(201);
    await as('client')
      .post('/cart/items', { variantId: ids.vendeurNoir, quantity: 2 })
      .expect(400);
    const saved = await as('client').post('/addresses', address).expect(201);
    const { body } = await as('client')
      .post('/checkout/confirm', { addressId: saved.body.id })
      .expect(201);
    expect(body.items[0].variantName).toBe('Noir');
    expect((await as('client').get('/cart')).body.items).toHaveLength(0);
    await as('rival').get(`/orders/${body.id}`).expect(404);
    await as('rival').get(`/orders/${body.id}/pdf`).expect(404);
    for (const who of ['client', 'vendeur', 'admin']) {
      const pdf = await as(who).get(`/orders/${body.id}/pdf`).expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
    }
  });
});

describe('Livraison décidée par le vendeur', () => {
  const plan = {
    from: 'Glass',
    near: 1000,
    mid: 2000,
    far: null,
    days: 1,
    start: '14:00',
    end: '18:00',
    sunday: true,
    places: [{ place: 'Port-Gentil', fee: 6000, days: 3 }],
  };
  const setPlan = (delivery: object = plan, who = 'vendeur') =>
    as(who).patch(`/products/${ids[`${who}Product`]}`, { delivery });
  const quote = async (place?: string, variants = [ids.vendeurRouge]) =>
    (
      await as()
        .post('/orders/quote', {
          items: variants.map((variantId) => ({ variantId, quantity: 1 })),
          place,
        })
        .expect(200)
    ).body;
  const at = (place: string, extra: object = {}) =>
    guestOrder({ address: { ...address, place }, ...extra });
  const inDays = (days: number) =>
    new Date(Date.now() + 3600e3 + days * 864e5).toISOString().slice(0, 10);

  it('suit la distance, la ville et le délai du vendeur', async () => {
    expect((await quote('London')).deliveryFee).toBeNull();
    await setPlan().expect(200);
    const near = await quote('London');
    expect(near).toMatchObject({ deliveryFee: 1000, total: 13000 });
    expect(near.deliveryStart).toBe(`${inDays(1)}T13:00:00.000Z`);
    expect(near.deliveryEnd).toBe(`${inDays(1)}T17:00:00.000Z`);
    expect((await quote('Nzeng Ayong')).deliveryFee).toBe(2000);
    const trip = await quote('Port-Gentil');
    expect(trip.deliveryFee).toBe(6000);
    expect(trip.deliveryStart).toBe(`${inDays(3)}T13:00:00.000Z`);
    for (const place of ['Okala', 'Oyem', 'Ailleurs', undefined]) {
      expect(await quote(place)).toMatchObject({
        deliveryFee: null,
        deliveryStart: null,
        total: 12000,
      });
    }
  });

  it('compte un colis par boutique, et attend le jour du dernier', async () => {
    await setPlan();
    const both = [ids.vendeurRouge, ids.rivalNoir];
    expect((await quote('London', both)).deliveryFee).toBeNull();
    await setPlan({ ...plan, near: 30000, days: 5 }, 'rival').expect(200);
    const sum = await quote('London', both);
    expect(sum.deliveryFee).toBe(31000);
    expect(sum.deliveryStart).toContain(inDays(5));
    const same = await quote('London', [ids.vendeurRouge, ids.vendeurNoir]);
    expect(same.deliveryFee).toBe(1000);
  });

  it.each([
    ['un quartier inconnu', { from: 'Paris' }],
    ['des frais négatifs', { near: -1 }],
    ['des frais oubliés', { near: undefined }],
    ['des heures à l’envers', { start: '18:00', end: '14:00' }],
    ['une heure impossible', { start: '25:00' }],
    ['trop de jours', { days: 400 }],
    ['une ville inconnue', { places: [{ place: 'X', fee: 1, days: 1 }] }],
    [
      'une ville en double',
      { places: [plan.places[0], { ...plan.places[0], fee: 1 }] },
    ],
    ['un champ inconnu', { remise: 1 }],
    ['un montant minimum nul', { freeFrom: 0 }],
    [
      'une livraison gratuite avec un quartier payant',
      {
        near: 0,
        mid: 0,
        far: 0,
        places: [{ place: 'Okala', fee: 1, days: 1 }],
      },
    ],
  ])('refuse %s', async (_, extra) => {
    await setPlan({ ...plan, ...extra }).expect(400);
  });

  it('offre la livraison dès le montant choisi, sauf hors de Libreville', async () => {
    await setPlan({ ...plan, freeFrom: 22000 }).expect(200);
    expect(await quote('London')).toMatchObject({
      deliveryFee: 1000,
      freeDeliveryIn: 10000,
    });
    const both = [ids.vendeurRouge, ids.vendeurNoir];
    expect(await quote('London', both)).toMatchObject({
      deliveryFee: 0,
      freeDeliveryIn: null,
      total: 22000,
    });
    expect((await quote('Port-Gentil', both)).deliveryFee).toBe(6000);
    // Les achats dans une autre boutique ne comptent pas.
    await setPlan(plan, 'rival').expect(200);
    const other = await quote('London', [ids.vendeurRouge, ids.rivalNoir]);
    expect(other.deliveryFee).toBe(2000);
  });

  describe('avec des promotions', () => {
    const promote = (extra: object, who = 'vendeur') =>
      as(who).post('/promotions', {
        productId: ids.vendeurProduct,
        type: 'PERCENTAGE',
        value: 10,
        startAt: new Date(Date.now() - 1000).toISOString(),
        endAt: new Date(Date.now() + 3600e3).toISOString(),
        ...extra,
      });

    it('applique toujours la plus avantageuse', async () => {
      await promote({ value: 5 }).expect(201);
      await promote({ type: 'FIXED', value: 5000 }).expect(201);
      const { items } = await quote();
      expect(items[0]).toMatchObject({
        unitPrice: 7000,
        originalUnitPrice: 12000,
      });
    });

    it('fait le rabais dès 2 articles, modèles mélangés, jusque dans la commande', async () => {
      await promote({ minQuantity: 2 }).expect(201);
      expect((await quote()).subtotal).toBe(12000);
      const both = [ids.vendeurRouge, ids.vendeurNoir];
      expect((await quote(undefined, both)).subtotal).toBe(19800);
      const { body } = await guestOrder().expect(201);
      expect(body.totalAmount).toBe(21600);

      const cart = as('client');
      for (const variantId of both) {
        await cart.post('/cart/items', { variantId, quantity: 1 }).expect(201);
      }
      const { body: seen } = await cart.get('/cart').expect(200);
      expect(
        seen.items.map((i: { unitPrice: number }) => i.unitPrice).sort(),
      ).toEqual([10800, 9000]);
    });

    it('refuse une commande dont la promotion vient de finir', async () => {
      const { body: promo } = await promote({}).expect(201);
      const { subtotal } = await quote();
      await prisma.promotion.update({
        where: { id: promo.id },
        data: { endAt: new Date(Date.now() - 500) },
      });
      const items = [{ variantId: ids.vendeurRouge, quantity: 1 }];
      const late = await guestOrder({ items, agreedSubtotal: subtotal });
      expect(late.status).toBe(409);
      expect(await stock(ids.vendeurRouge)).toBe(5);
      await guestOrder({ items, agreedSubtotal: 12000 }).expect(201);
    });

    it.each([{ minQuantity: 0 }, { minQuantity: 1.5 }, { value: 96 }])(
      'refuse %j',
      async (extra) => {
        await promote(extra).expect(400);
      },
    );
  });

  it('ne compte que les ventes livrées', async () => {
    const { body } = await guestOrder().expect(201);
    const sold = async () =>
      (await as().get(`/products/${ids.vendeurProduct}`).expect(200)).body.sold;
    expect(await sold()).toBe(0);
    await prisma.order.update({
      where: { id: body.id },
      data: { status: 'PAID' },
    });
    expect(await sold()).toBe(2);
  });

  it("n'est modifiable que par le vendeur ou l'administrateur", async () => {
    const url = `/products/${ids.vendeurProduct}`;
    await as('rival').patch(url, { delivery: plan }).expect(403);
    await as('client').patch(url, { delivery: plan }).expect(403);
    await as('admin').patch(url, { delivery: plan }).expect(200);
    // Changer le nom seul garde la livraison.
    await as('vendeur').patch(url, { title: 'Sac neuf' }).expect(200);
    expect((await quote('London')).deliveryFee).toBe(1000);
  });

  it('n’annonce pas un jour quand le client en souhaite un autre', async () => {
    await setPlan();
    const { deliveryFee: fee, deliveryStart: start } = await quote('London');
    const agreedDelivery = { fee, start };
    const same = await at('London', {
      agreedDelivery,
      wishedDay: start.slice(0, 10),
      wishedTime: 'soir',
    }).expect(201);
    expect(same.body.deliveryStart).toBe(start);
    const other = await at('London', {
      agreedDelivery,
      wishedDay: '2099-01-05',
    }).expect(201);
    expect(other.body).toMatchObject({
      deliveryFee: 1000,
      deliveryStart: null,
      deliveryEnd: null,
      wishedDay: '2099-01-05',
    });
    const tracked = await as()
      .post('/orders/track', { orderId: other.body.id, phone: '690112233' })
      .expect(200);
    expect(tracked.body.wishedDay).toBe('2099-01-05');
  });

  it('garde le jour, les frais et le lieu acceptés par le client', async () => {
    await setPlan();
    const { deliveryFee: fee, deliveryStart: start } = await quote('London');
    await at('London', { agreedDelivery: { fee: 1, start } }).expect(409);
    await at('London', {
      agreedDelivery: { fee, start: '2020-01-01T00:00:00Z' },
    }).expect(409);
    expect(await stock(ids.vendeurRouge)).toBe(5);
    const { body } = await at('London', {
      agreedDelivery: { fee, start },
      guestEmail: 'awa@test.local',
    }).expect(201);
    expect(body).toMatchObject({
      deliveryFee: 1000,
      deliveryStart: start,
      totalAmount: 25000,
      prepayDelivery: false,
      address: {
        addressLine: 'London',
        city: 'Grand Libreville',
        country: 'Gabon',
      },
    });
    await settle();
    const mail = mails.find((m) => m.to === 'awa@test.local');
    expect(mail?.html).toMatch(/Livraison prévue.*entre 14:00 et 18:00/);
    // Un nouveau tarif ne change pas une commande déjà passée.
    await setPlan({ ...plan, near: 9000 });
    const old = await prisma.order.findUniqueOrThrow({
      where: { id: body.id },
    });
    expect(old.deliveryFee).toBe(1000);
  });

  it('laisse payer les frais avant le voyage du colis', async () => {
    await setPlan();
    const { body } = await at('Port-Gentil', { prepayDelivery: true }).expect(
      201,
    );
    expect(body).toMatchObject({
      prepayDelivery: true,
      deliveryPaidAt: null,
      deliveryType: 'INTER_CITY',
      totalAmount: 30000,
      address: { city: 'Port-Gentil', addressLine: '' },
    });
    await settle();
    const { body: notes } = await as('vendeur').get('/notifications');
    expect(notes[0].message).toContain('payer la livraison avant');

    const change = (who: string, dto: object) =>
      as(who).patch(
        who === 'admin'
          ? `/admin/orders/${body.id}`
          : `/orders/vendor/${body.id}`,
        dto,
      );
    await change('rival', { deliveryPaid: true }).expect(404);
    const start = '2027-01-05T09:00:00.000Z';
    await change('vendeur', {
      deliveryPaid: true,
      deliveryStart: start,
    }).expect(200);
    await change('vendeur', { deliveryFee: 1 }).expect(400);
    await change('vendeur', { deliveryEnd: '2027-01-05T08:00:00Z' }).expect(
      400,
    );
    const { body: seen } = await as()
      .post('/orders/track', { orderId: body.id, phone: '690112233' })
      .expect(200);
    expect(seen).toMatchObject({ deliveryStart: start, deliveryEnd: null });
    expect(seen.deliveryPaidAt).not.toBeNull();
    expect(seen.tracking.map((t: { label: string }) => t.label)).toEqual(
      expect.arrayContaining([
        'Frais de livraison reçus',
        'Livraison prévue mardi 5 janvier à 10:00',
      ]),
    );
    await change('admin', { deliveryPaid: false, deliveryFee: 5000 }).expect(
      200,
    );
    // Sans tarif, il n'y a rien à payer d'avance.
    const unknown = await at('Oyem', { prepayDelivery: true }).expect(201);
    expect(unknown.body.prepayDelivery).toBe(false);
    await as('admin')
      .patch(`/admin/orders/${unknown.body.id}`, { deliveryPaid: true })
      .expect(400);
  });

  it('ne laisse pas un vendeur toucher une commande partagée', async () => {
    const { body } = await guestOrder({
      items: [
        { variantId: ids.vendeurNoir, quantity: 1 },
        { variantId: ids.rivalNoir, quantity: 1 },
      ],
    }).expect(201);
    await as('vendeur')
      .patch(`/orders/vendor/${body.id}`, { deliveryFee: 1 })
      .expect(403);
  });

  it('donne la liste des quartiers et des villes', async () => {
    const { body } = await as().get('/products/delivery-places').expect(200);
    expect(body.districts.length).toBeGreaterThan(90);
    expect(body.cities).toContain('Port-Gentil');
  });
});

describe('Suivi de la commande', () => {
  const place = async (items?: object[]) =>
    (
      await as('client')
        .post('/orders/authenticated', {
          address,
          items: items ?? [{ variantId: ids.vendeurRouge, quantity: 2 }],
        })
        .expect(201)
    ).body as { id: number };
  const step = (who: string, id: number, status: string) =>
    as(who).patch(
      who === 'admin'
        ? `/admin/orders/${id}/status`
        : `/orders/vendor/${id}/status`,
      { status },
    );

  it('va de la confirmation à la livraison encaissée', async () => {
    const { id } = await place();
    await as('admin')
      .patch(`/admin/orders/${id}`, { deliveryFee: 1000, city: 'Kribi' })
      .expect(200);
    for (const s of [
      'CONFIRMED',
      'IN_TRANSIT',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]) {
      await step('admin', id, s).expect(200);
    }
    await step('admin', id, 'DELIVERED').expect(400);
    const { body } = await as('client').get(`/orders/${id}`).expect(200);
    expect(body).toMatchObject({
      status: 'PAID',
      totalAmount: 25000,
      payment: { status: 'SUCCESS', amount: 25000 },
      shipment: { status: 'DELIVERED' },
      address: { city: 'Kribi' },
    });
    expect((await as('client').get('/loyalty/wallet')).body.balance).toBe(250);
    await settle();
    const { body: notes } = await as('client').get('/notifications');
    expect(notes.map((n: { type: string }) => n.type)).toEqual([
      'ORDER_DELIVERED',
      'ORDER_SHIPPED',
      'ORDER_SHIPPED',
      'ORDER_CONFIRMED',
      'ORDER_CREATED',
    ]);
  });

  it("rend le stock une seule fois à l'annulation", async () => {
    const { id } = await place();
    const cancel = () => as('client').patch(`/orders/${id}/cancel`);
    const results = await Promise.all([cancel(), cancel()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await stock(ids.vendeurRouge)).toBe(5);
  });

  it('donne droit à un avis sans compte, seulement une fois livrée', async () => {
    const { body: order } = await guestOrder().expect(201);
    const review = (extra: object = {}) =>
      as().post('/reviews/order', {
        orderId: order.id,
        phone: '074 00 00 00',
        productId: ids.vendeurProduct,
        value: 5,
        comment: ' Très beau sac ',
        ...extra,
      });
    const phone = address.phone;
    await review().expect(404);
    await review({ phone }).expect(400);
    await prisma.order.update({
      where: { id: order.id },
      data: { status: 'PAID' },
    });
    await review({ phone, productId: ids.rivalProduct }).expect(404);
    for (const value of [0, 6, 2.5, '5']) {
      await review({ phone, value }).expect(400);
    }
    await review({ phone }).expect(201);
    // Le client change d'avis : une seule note, le commentaire reste.
    await review({ phone, value: 4, comment: '' }).expect(201);

    const path = `/reviews/product/${ids.vendeurProduct}`;
    const { body: reviews } = await as().get(path).expect(200);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ value: 4, content: 'Très beau sac' });
    expect(JSON.stringify(reviews)).not.toContain(phone);
    const card = async () =>
      (await as().get(`/products/${ids.vendeurProduct}`)).body;
    expect(await card()).toMatchObject({ rating: 4, reviewCount: 1 });
    const tracked = await as()
      .post('/orders/track', { orderId: order.id, phone })
      .expect(200);
    expect(tracked.body.items[0]).toMatchObject({
      productId: ids.vendeurProduct,
      rating: 4,
    });
    const news = (await as('vendeur').get('/notifications')).body.filter(
      (n: { type: string }) => n.type === 'NEW_REVIEW',
    );
    expect(news).toHaveLength(1);

    const all = (await as('admin').get('/admin/reviews').expect(200)).body;
    await as('admin').delete(`/admin/reviews/${all[0].id}`).expect(200);
    expect(await card()).toMatchObject({ rating: null, reviewCount: 0 });
  });

  it("n'est plus annulable par le client une fois en route", async () => {
    const { id } = await place();
    await step('vendeur', id, 'IN_TRANSIT').expect(200);
    await as('client').patch(`/orders/${id}/cancel`).expect(400);
  });

  it("n'est pas modifiable par un autre vendeur ni partagée à tort", async () => {
    const { id } = await place();
    await step('rival', id, 'DELIVERED').expect(404);
    const shared = await place([
      { variantId: ids.vendeurNoir, quantity: 1 },
      { variantId: ids.rivalNoir, quantity: 1 },
    ]);
    await step('vendeur', shared.id, 'DELIVERED').expect(403);
    const { body } = await as('rival').get('/orders/vendor/my-orders');
    expect(body).toHaveLength(1);
    expect(body[0].items).toHaveLength(1);
  });

  it('applique le code promo et les points côté serveur', async () => {
    await prisma.coupon.create({
      data: { code: 'NOEL', type: 'PERCENTAGE', value: 10, maxUses: 1 },
    });
    await prisma.loyaltyWallet.create({
      data: { userId: ids.client, balance: 1500 },
    });
    const { body } = await as('client')
      .post('/orders/authenticated', {
        address,
        items: [{ variantId: ids.vendeurRouge, quantity: 1 }],
        couponCode: ' noel ',
        useLoyaltyPoints: true,
      })
      .expect(201);
    expect(body).toMatchObject({
      discountAmount: 1200,
      loyaltyPointsUsed: 1500,
      totalAmount: 9300,
    });
    await as('client').patch(`/orders/${body.id}/cancel`).expect(200);
    expect((await as('client').get('/loyalty/wallet')).body.balance).toBe(1500);
    expect((await prisma.coupon.findFirstOrThrow()).usedCount).toBe(0);
  });
});

describe('Vêtements', () => {
  it('vend une couleur dans une taille, et garde la photo de la couleur', async () => {
    const seller = as('vendeur');
    const { body: product } = await seller
      .post('/products', { title: 'Robe', categoryId: ids.category })
      .expect(201);
    const add = async (color: string, size: string, stock: number) =>
      (
        await seller
          .post(`/products/${product.id}/variants`, {
            name: `${color}, ${size}`,
            color,
            size,
            price: 9000,
            stock,
          })
          .expect(201)
      ).body as { id: number };
    const redM = await add('Rouge', 'M', 1);
    const redL = await add('Rouge', 'L', 0);
    await add('Bleu', 'M', 3);
    await request(app.getHttpServer())
      .post(`/media/variants/${redM.id}`)
      .set('Authorization', `Bearer ${jwt.sign({ sub: ids.vendeur })}`)
      .attach('file', PNG, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);

    const read = async () =>
      (await as().get(`/products/${product.id}`).expect(200)).body.variants;
    expect((await read())[0]).toMatchObject({ color: 'Rouge', size: 'M' });

    // Chaque taille a son propre stock.
    const { body: order } = await guestOrder({
      items: [{ variantId: redM.id, quantity: 1 }],
    }).expect(201);
    expect(order.items[0].variantName).toBe('Rouge, M');
    await guestOrder({ items: [{ variantId: redM.id, quantity: 1 }] }).expect(
      400,
    );
    await guestOrder({ items: [{ variantId: redL.id, quantity: 1 }] }).expect(
      400,
    );

    await seller
      .delete(`/products/${product.id}/variants/${redM.id}`)
      .expect(200);
    const left = (await read()).find((v: { id: number }) => v.id === redL.id);
    expect(left.media).toHaveLength(1);
    await as().get(left.media[0].url).expect(200);
    await seller
      .patch(`/products/${product.id}/variants/${redL.id}`, { size: null })
      .expect(200);
  });
});

describe("Pouvoirs de l'administrateur", () => {
  it('publie un produit avec modèles et photo, puis le supprime', async () => {
    const admin = as('admin');
    const { body: product } = await admin
      .post('/products', { title: 'Montre', categoryId: ids.category })
      .expect(201);
    const { body: variant } = await admin
      .post(`/products/${product.id}/variants`, {
        name: 'Dorée',
        price: 5000,
        stock: 2,
      })
      .expect(201);
    const upload = (name: string, type: string, content: Buffer) =>
      request(app.getHttpServer())
        .post(`/media/products/${product.id}`)
        .set('Authorization', `Bearer ${jwt.sign({ sub: ids.admin })}`)
        .attach('file', content, { filename: name, contentType: type });
    const { body: media } = await upload('a.html', 'image/png', PNG).expect(
      201,
    );
    expect(media.url).toMatch(/\.png$/);
    await upload('a.svg', 'image/svg+xml', PNG).expect(400);
    const file = join(uploads, media.url.replace('/uploads/', ''));
    expect(existsSync(file)).toBe(true);

    const { body: order } = await guestOrder({}, variant.id).expect(201);
    await admin
      .post('/admin/products/delete', { ids: [product.id] })
      .expect(201);
    expect(existsSync(file)).toBe(false);
    const { body: orders } = await admin.get('/admin/orders').expect(200);
    expect(orders[0]).toMatchObject({
      id: order.id,
      items: [{ name: 'Montre', variantName: 'Dorée', variantId: null }],
    });
    await admin.delete(`/admin/orders/${order.id}`).expect(200);
    expect(await prisma.order.count()).toBe(0);
  });

  it('supprime un vendeur, et son accès cesse aussitôt', async () => {
    await guestOrder();
    await as('admin').delete(`/admin/vendors/${ids.vendeurShop}`).expect(200);
    expect(await prisma.product.count()).toBe(1);
    expect(await prisma.order.count()).toBe(1);
    await as('vendeur')
      .post('/products', { title: 'X', categoryId: ids.category })
      .expect(403);
  });

  it('supprime un compte mais jamais le sien', async () => {
    await as('client').post('/orders/authenticated', {
      address,
      items: [{ variantId: ids.vendeurNoir, quantity: 1 }],
    });
    await as('admin').delete(`/admin/users/${ids.client}`).expect(200);
    await as('client').get('/auth/me').expect(401);
    expect(await prisma.order.count()).toBe(1);
    await as('admin').delete(`/admin/users/${ids.admin}`).expect(400);
  });

  it('garde la boutique officielle quand son créateur part', async () => {
    await as('admin').post('/products', {
      title: 'Montre',
      categoryId: ids.category,
    });
    await as('admin')
      .patch(`/admin/users/${ids.client}/make-admin`)
      .expect(200);
    await as('client')
      .patch(`/admin/users/${ids.admin}/remove-admin`)
      .expect(200);
    await as('client').delete(`/admin/users/${ids.admin}`).expect(200);
    expect(await prisma.product.count({ where: { title: 'Montre' } })).toBe(1);
  });

  it('ajoute des catégories et sous-catégories à la main', async () => {
    const add = (name: string, parentId?: number) =>
      as('admin').post('/categories', { name, parentId });
    await as('vendeur').post('/categories', { name: 'Pirate' }).expect(403);
    const { body: clothes } = await add('Homme', ids.category).expect(201);
    const { body: bags } = await add('Accessoires', ids.category).expect(201);
    // Le même nom est permis dans un autre rayon, pas deux fois au même endroit.
    const { body: a } = await add('Accessoires', clothes.id).expect(201);
    await add(' accessoires ', clothes.id).expect(409);
    const { body: b } = await add('Ceintures', a.id).expect(201);
    expect(b.level).toBe(4);
    await add('Trop bas', b.id).expect(400);

    const flat = (await as().get('/categories/flat').expect(200)).body;
    expect(flat.map((c: { breadcrumb: string }) => c.breadcrumb)).toContain(
      'Mode > Homme > Accessoires > Ceintures',
    );
    const { body: tree } = await as().get('/categories/tree').expect(200);
    expect(tree).toHaveLength(1);
    expect(tree[0].children.map((c: { name: string }) => c.name)).toEqual([
      'Accessoires',
      'Homme',
    ]);

    const move = (id: number, name: string, parentId: number | null) =>
      as('admin').patch(`/categories/${id}`, { name, parentId });
    await move(clothes.id, 'Homme', a.id).expect(400);
    await move(clothes.id, 'Homme', bags.id).expect(400);
    const { body: root } = await move(clothes.id, 'Pour homme', null);
    expect(root).toMatchObject({
      name: 'Pour homme',
      level: 1,
      parentId: null,
    });
    const moved = await prisma.category.findUnique({ where: { id: b.id } });
    expect(moved?.level).toBe(3);
  });

  it('supprime une catégorie sans perdre les produits', async () => {
    await as('admin').delete(`/categories/${ids.category}`).expect(200);
    expect(await prisma.product.count()).toBe(2);
  });

  it('ne montre jamais les mots de passe', async () => {
    await guestOrder();
    for (const url of [
      'users',
      'users/admins',
      'vendors',
      'orders',
      'disputes',
      'returns',
      'reviews',
      'products',
    ]) {
      const { text } = await as('admin').get(`/admin/${url}`).expect(200);
      expect(text).not.toContain('hash-secret');
    }
  });
});

describe('Accès interdits', () => {
  it.each([
    ['get', '/admin/orders'],
    ['get', '/admin/users'],
    ['get', '/admin/messages'],
    ['get', '/admin/products'],
    ['get', '/resolutions/1'],
    ['delete', '/admin/vendors/1'],
    ['delete', '/admin/users/1'],
    ['post', '/admin/products/delete'],
  ] as const)('%s %s est réservé à l’administrateur', async (method, url) => {
    await as()[method](url).expect(401);
    await as('client')[method](url).expect(403);
    await as('vendeur')[method](url).expect(403);
  });

  it('un vendeur ne touche pas aux produits ni aux promos des autres', async () => {
    const rival = as('rival');
    await rival.delete(`/products/${ids.vendeurProduct}`).expect(403);
    await rival
      .patch(`/products/${ids.vendeurProduct}/variants/${ids.vendeurNoir}`, {
        price: 1,
      })
      .expect(403);
    const promo = {
      productId: ids.vendeurProduct,
      type: 'PERCENTAGE',
      value: 50,
      startAt: new Date(Date.now() - 1000).toISOString(),
      endAt: new Date(Date.now() + 1e7).toISOString(),
    };
    await as().post('/promotions', promo).expect(401);
    await as('client').post('/promotions', promo).expect(403);
    await rival.post('/promotions', promo).expect(403);
    await as('vendeur').post('/promotions', promo).expect(201);
    expect((await guestOrder()).body.subtotal).toBe(12000);
  });

  it('personne ne se donne des points', async () => {
    await as('client').post('/loyalty/earn', { points: 9999 }).expect(404);
  });

  it('les notifications restent personnelles', async () => {
    await guestOrder();
    await settle();
    expect((await as('client').get('/notifications')).body).toEqual([]);
    await as('client').patch('/notifications/read-all').expect(200);
    expect((await as('admin').get('/notifications/unread-count')).text).toBe(
      '1',
    );
  });

  it("les pièces d'identité exigent un lien signé", async () => {
    writeFileSync(join(uploads, 'x.png'), PNG);
    await as().get('/uploads/x.png').expect(200);
    const { body: doc } = await request(app.getHttpServer())
      .post('/vendors/me/kyc/upload')
      .set('Authorization', `Bearer ${jwt.sign({ sub: ids.vendeur })}`)
      .field('type', 'CNI')
      .attach('file', PNG, { filename: 'cni.png', contentType: 'image/png' })
      .expect(201);
    await as().get(doc.url).expect(403);
    await as().get(doc.url.replace('/kyc/', '/%6byc/')).expect(403);
    await as().get(doc.url.replace('/kyc/', '/%6byc%2f')).expect(403);
    await as().get(doc.url.replace('/kyc/', '//kyc/')).expect(403);
    await as().get(doc.url.replace('/kyc/', '/KYC/')).expect(403);
    const { body } = await as('admin').get(
      `/admin/vendors/${ids.vendeurShop}/kyc-documents`,
    );
    await as().get(body.kycDocuments[0].url).expect(200);
    await as().get(`${body.kycDocuments[0].url}0`).expect(403);
  });
});

describe('Messagerie', () => {
  it("va du visiteur à l'administrateur et revient", async () => {
    await as()
      .post('/contact', { name: 'Awa', message: 'Bonjour' })
      .expect(400);
    await as()
      .post('/contact', {
        name: 'Awa',
        email: 'awa@test.local',
        message: 'Livrez-vous à Kribi ?',
      })
      .expect(201);
    await settle();
    expect(mails.map((m) => m.to)).toEqual(['admin@test.local']);
    const { body } = await as('admin').get('/admin/messages').expect(200);
    const reply = await as('admin')
      .post(`/admin/messages/${body[0].id}/reply`, { reply: 'Oui !' })
      .expect(201);
    expect(reply.body.emailed).toBe(true);
    expect(mails[1].to).toBe('awa@test.local');
  });

  it('prévient le client connecté de la réponse', async () => {
    const { body } = await as('client')
      .post('/contact', { name: 'Client', message: 'Aide' })
      .expect(201);
    await as('admin').post(`/admin/messages/${body.id}/reply`, {
      reply: 'Voilà',
    });
    expect((await as('client').get('/contact/me')).body[0].reply).toBe('Voilà');
    expect((await as('client').get('/notifications')).body[0].type).toBe(
      'NEW_MESSAGE',
    );
  });

  it('rappelle un panier oublié une seule fois', async () => {
    await as('client').post('/cart/items', {
      variantId: ids.vendeurNoir,
      quantity: 1,
    });
    const reminders = app.get(CartReminderService, { strict: false });
    await reminders.remindAbandonedCarts();
    expect(mails).toHaveLength(0);
    await prisma.cartItem.updateMany({
      data: { createdAt: new Date(Date.now() - 4 * 3600_000) },
    });
    await reminders.remindAbandonedCarts();
    await reminders.remindAbandonedCarts();
    expect(mails.map((m) => m.to)).toEqual(['client@test.local']);
    expect(mails[0].html).toContain('Sac vendeur (Noir)');
  });
});

it('ouvre et suspend une boutique, avec ses pièces envoyées avant validation', async () => {
  const { body: shop } = await as('client')
    .post('/vendors', {
      businessName: 'Chez Awa',
      description: '',
      categoryId: ids.category,
      phone: '690',
      address: 'x',
      city: 'Douala',
      region: 'Littoral',
    })
    .expect(201);
  await request(app.getHttpServer())
    .post('/vendors/me/kyc/upload')
    .set('Authorization', `Bearer ${jwt.sign({ sub: ids.client })}`)
    .field('type', 'CNI')
    .attach('file', PNG, { filename: 'cni.png', contentType: 'image/png' })
    .expect(201);
  const add = () =>
    as('client').post('/products', { title: 'X', categoryId: ids.category });
  await add().expect(403);
  await as('admin')
    .patch(`/vendors/${shop.id}/status`, { status: 'APPROVED' })
    .expect(200);
  await add().expect(201);
  await as('admin')
    .patch(`/vendors/${shop.id}/status`, { status: 'REJECTED' })
    .expect(200);
  await add().expect(403);
});

it('bloque les essais de mot de passe répétés', async () => {
  const login = () =>
    as().post('/auth/login', { email: 'admin@test.local', password: 'x' });
  const codes: number[] = [];
  for (let i = 0; i < 12; i++) codes.push((await login()).status);
  expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
  expect(codes.slice(10)).toEqual([429, 429]);
});

describe('Livreurs', () => {
  const company = {
    companyName: 'FoconShop',
    companyRep: 'Fabrice Essai',
    companyAddress: 'Libreville',
  };
  const dossier = {
    fullName: 'Jean Moussavou',
    phone: '074 55 66 77',
    birthDate: '1998-04-21',
    address: 'Nzeng Ayong, Libreville',
    vehicle: 'Moto',
    plate: 'AB-123',
    emergencyName: 'Marie',
    emergencyPhone: '066 11 22 33',
    idType: 'Passeport',
    idNumber: 'PA12345',
    accepted: 'oui',
    signature: `data:image/png;base64,${PNG.toString('base64')}`,
  };
  const link = async () => {
    await as('admin').put('/admin/couriers/settings', company).expect(200);
    const { body } = await as('admin').post('/admin/couriers/link').expect(200);
    return body.settings.inviteCode as string;
  };
  let applied = 0;
  const apply = async (
    who: string,
    code: string,
    extra: Record<string, string> = {},
    files = ['idDocument', 'photo'],
  ) => {
    const invite = await as().get(`/couriers/invite/${code}`);
    const req = as(who)
      .post('/couriers/apply')
      // Une adresse par dossier : la limite d'inscriptions n'est pas testée ici.
      .set('x-real-ip', `10.1.0.${++applied}`);
    const fields = {
      ...dossier,
      code,
      contractVersion: invite.body.version ?? 'x',
      ...extra,
    };
    for (const [k, v] of Object.entries(fields)) void req.field(k, v);
    for (const f of files)
      void req.attach(f, PNG, {
        filename: `${f}.png`,
        contentType: 'image/png',
      });
    return req;
  };
  const overview = async () =>
    (await as('admin').get('/admin/couriers').expect(200)).body;
  /** Un livreur validé. */
  const hire = async (who: string, code: string, extra = {}) => {
    const sent = await apply(who, code, extra);
    expect(sent.status).toBe(201);
    const courier = (await overview()).couriers.find(
      (c: { userId: number }) => c.userId === ids[who],
    );
    await as('admin')
      .patch(`/admin/couriers/${courier.id}/status`, { status: 'APPROVED' })
      .expect(200);
    return courier.id as number;
  };
  const confirmed = async (extra = {}) => {
    const { body } = await guestOrder({
      address: { ...address, place: 'London', addressLine: 'Portail bleu' },
      note: 'Sonnez deux fois',
      ...extra,
    }).expect(201);
    await as('admin')
      .patch(`/admin/orders/${body.id}/status`, { status: 'CONFIRMED' })
      .expect(200);
    return body.id as number;
  };
  const here = { lat: 0.4, lng: 9.45, accuracy: 12 };
  const drop = (d: number, code: string, photo = true, at: object = here) => {
    const req = as('client').post(`/couriers/deliveries/${d}/deliver`);
    for (const [k, v] of Object.entries({ code, ...at }))
      void req.field(k, String(v));
    if (photo)
      void req.attach('placePhoto', PNG, {
        filename: 'lieu.png',
        contentType: 'image/png',
      });
    return req;
  };
  const price = (courier: number, ids: number[], total: number) =>
    as('admin').post(`/admin/couriers/${courier}/price`, { ids, total });
  const tasks = async (who: string) =>
    (await as(who).get('/couriers/deliveries').expect(200)).body;
  const track = async (orderId: number, key?: string) =>
    (
      await as()
        .post('/orders/track', { orderId, phone: address.phone, key })
        .expect(200)
    ).body;
  const kycFiles = () => {
    const dir = join(uploads, 'kyc');
    return existsSync(dir) ? readdirSync(dir).length : 0;
  };

  beforeEach(() => prisma.courierSettings.deleteMany().then(() => undefined));

  it('réserve le lien à l’administrateur et coupe l’ancien', async () => {
    await as('client').get('/admin/couriers').expect(403);
    await as('vendeur').post('/admin/couriers/link').expect(403);
    await as('admin').post('/admin/couriers/link').expect(400);
    const first = await link();
    await as().get(`/couriers/invite/${first}`).expect(200);
    const second = await link();
    expect(second).not.toBe(first);
    await as().get(`/couriers/invite/${first}`).expect(404);
    expect((await apply('client', first)).status).toBe(404);
  });

  it('refuse un dossier faux et ne garde aucun fichier refusé', async () => {
    const code = await link();
    const before = kycFiles();
    for (const [extra, files] of [
      [{ birthDate: '2015-01-01' }],
      [{ birthDate: '1998-02-31' }],
      [{ fullName: 'Jean' }],
      [{ accepted: 'non' }],
      [{ signature: 'data:image/png;base64,AAAA' }],
      [{ status: 'APPROVED' }],
    ] as [Record<string, string>, string[]?][]) {
      expect((await apply('client', code, extra, files)).status).toBe(400);
    }
    const old = await apply('client', code, { contractVersion: 'ancien' });
    expect(old.status).toBe(409);
    await as().post('/couriers/apply', {}).expect(401);
    expect(await prisma.courierProfile.count()).toBe(0);
    expect(kycFiles()).toBe(before);
  });

  it('attend la validation de l’administrateur, avec les pièces protégées', async () => {
    const code = await link();
    expect((await apply('client', code)).status).toBe(201);
    await as('client').get('/couriers/deliveries').expect(403);
    const { couriers } = await overview();
    expect(couriers[0]).toMatchObject({
      status: 'PENDING',
      idNumber: 'PA12345',
    });
    expect(couriers[0]).not.toHaveProperty('signature');
    await as().get(couriers[0].idUrl).expect(200);
    await as().get(couriers[0].idUrl.split('?')[0]).expect(403);
    await as('vendeur')
      .patch(`/admin/couriers/${couriers[0].id}/status`, { status: 'APPROVED' })
      .expect(403);
    await as('rival')
      .get(`/admin/couriers/${couriers[0].id}/contract`)
      .expect(403);
    const pdf = await as('client').get('/couriers/me/contract').expect(200);
    expect(pdf.headers['content-type']).toContain('pdf');
    // Un dossier renvoyé remplace l'ancien, fichiers compris.
    const before = kycFiles();
    expect((await apply('client', code)).status).toBe(201);
    expect(kycFiles()).toBe(before);
    await as('admin')
      .patch(`/admin/couriers/${couriers[0].id}/status`, { status: 'APPROVED' })
      .expect(200);
    await as('client').get('/couriers/deliveries').expect(200);
    expect((await apply('client', code)).status).toBe(400);
    expect((await as('client').get('/auth/me')).body.courierStatus).toBe(
      'APPROVED',
    );
  });

  it('va de la proposition à l’argent remis, visible par tous', async () => {
    const id = await hire('client', await link());
    const orderId = await confirmed();
    await as('vendeur')
      .post(`/vendor-deliveries/orders/${orderId}`, {})
      .expect(200);
    let list = await tasks('client');
    expect(list.offers).toHaveLength(1);
    expect(list.offers[0]).toMatchObject({
      pay: null,
      place: 'London, Grand Libreville',
    });
    // Rien qui identifie le client avant l'accord du livreur.
    const offer = JSON.stringify(list.offers);
    for (const secret of ['Awa', '690', 'Portail', 'Sonnez'])
      expect(offer).not.toContain(secret);
    const d = list.offers[0].id;
    await price(id, [d], 1500).expect(400);

    await as('client').post(`/couriers/deliveries/${d}/pickup`).expect(404);
    list = (
      await as('client').post(`/couriers/deliveries/${d}/accept`).expect(200)
    ).body;
    expect(list.active[0]).toMatchObject({
      customer: 'Awa',
      phone: address.phone,
      address: 'London, Portail bleu, Grand Libreville',
      note: 'Sonnez deux fois',
    });
    expect(JSON.stringify(list)).not.toContain('code"');
    await price(id, [d], 1500).expect(200);
    await as('client').post(`/couriers/deliveries/${d}/depart`).expect(400);
    await as('client')
      .post(`/couriers/deliveries/${d}/pickup`, { lat: 200, lng: 9 })
      .expect(400);
    await as('client')
      .post(`/couriers/deliveries/${d}/pickup`, here)
      .expect(200);
    expect(await track(orderId)).toMatchObject({
      shipmentStatus: 'IN_TRANSIT',
    });
    await drop(d, '1234').expect(400);
    await as('client').post(`/couriers/deliveries/${d}/depart`).expect(200);

    const seen = await track(orderId);
    expect(seen.shipmentStatus).toBe('OUT_FOR_DELIVERY');
    // Le livreur a ce numéro et ce téléphone : ils ne lui donnent pas le code.
    expect(seen.courier).toEqual({
      name: 'Jean',
      phone: dossier.phone,
      code: null,
    });
    expect((await track(orderId, '0'.repeat(64))).courier.code).toBeNull();
    const code = (await track(orderId, claimKey(orderId))).courier.code;
    expect(code).toMatch(/^\d{4}$/);
    expect(seen.tracking.map((t: { label: string }) => t.label)).toEqual(
      expect.arrayContaining(['Colis récupéré par Jean', 'En route avec Jean']),
    );
    // Le vendeur voit le livreur, mais ni le code ni un raccourci.
    const sold = (await as('vendeur').get('/orders/vendor/my-orders')).body[0];
    expect(sold.deliveries[0]).toMatchObject({
      status: 'ON_THE_WAY',
      courierName: 'Jean Moussavou',
    });
    expect(JSON.stringify(sold)).not.toContain(`"${code}"`);
    await as('vendeur')
      .patch(`/orders/vendor/${orderId}/status`, { status: 'DELIVERED' })
      .expect(403);
    await as('vendeur')
      .delete(`/vendor-deliveries/orders/${orderId}`)
      .expect(403);

    const wrong = code === '1111' ? '2222' : '1111';
    const photos = kycFiles();
    expect((await drop(d, code, false).expect(400)).body.message).toContain(
      'photo du lieu',
    );
    const bad = await drop(d, wrong).expect(400);
    expect(kycFiles()).toBe(photos);
    for (const lat of [0.41, 0.42])
      await as('client')
        .post(`/couriers/deliveries/${d}/position`, { ...here, lat })
        .expect(200);
    await as('rival')
      .post(`/couriers/deliveries/${d}/position`, here)
      .expect(403);
    expect(bad.body.message).toContain('Encore 4');
    list = (await drop(d, code).expect(200)).body;
    const proof = (await overview()).deliveries[0];
    expect(
      proof.points.map((p: { step: string; lat: number }) => [p.step, p.lat]),
    ).toEqual([
      ['PICKUP', 0.4],
      ['ROUTE', 0.42],
      ['ARRIVAL', 0.4],
    ]);
    expect(proof.points[2].km).toBeGreaterThan(0);
    await as().get(proof.placePhotoUrl).expect(200);
    await as().get(proof.placePhotoUrl.split('?')[0]).expect(403);
    const vendorSees = JSON.stringify(
      (await as('vendeur').get('/orders/vendor/my-orders')).body,
    );
    expect(vendorSees).not.toContain('placePhoto');
    expect(vendorSees).not.toContain('"lat"');
    const { totalAmount, status } = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
    });
    expect(status).toBe('PAID');
    expect(list).toMatchObject({
      active: [],
      cashDue: totalAmount,
      payDue: 1500,
    });
    expect((await track(orderId)).courier).toBeNull();
    expect(JSON.stringify(list.done)).not.toContain('Awa');

    // Ni le livreur ni la commande ne disparaissent avant le règlement.
    await as('admin').delete(`/admin/couriers/${id}`).expect(400);
    await as('admin').delete(`/admin/orders/${orderId}`).expect(400);
    await as('admin').delete(`/admin/users/${ids.client}`).expect(400);
    await as('client')
      .post(`/admin/couriers/${id}/settle`, { what: 'cash', ids: [d] })
      .expect(403);
    await as('admin')
      .post(`/admin/couriers/${id}/settle`, { what: 'cash', ids: [d] })
      .expect(200);
    expect(await tasks('client')).toMatchObject({ cashDue: 0, payDue: 1500 });
    await as('admin')
      .post(`/admin/couriers/${id}/settle`, { what: 'pay', ids: [d] })
      .expect(200);
    const before = kycFiles();
    await as('admin').delete(`/admin/couriers/${id}`).expect(200);
    expect(kycFiles()).toBe(before - 2);
    // Les preuves s'effacent après 90 jours, pas avant.
    const service = app.get(DeliveriesService);
    await service.forgetProofs();
    expect(await prisma.deliveryPoint.count()).toBe(3);
    await service.forgetProofs(Date.now() + 91 * 86_400_000);
    expect(await prisma.deliveryPoint.count()).toBe(0);
    expect(kycFiles()).toBe(before - 3);
    await as('client').get('/couriers/deliveries').expect(403);
    expect(await prisma.delivery.findFirst()).toMatchObject({
      courierId: null,
      courierName: 'Jean Moussavou',
    });
  });

  it('envoie la commande au livreur choisi, par e-mail et avec sa direction', async () => {
    const id = await hire('client', await link());
    const orderId = await confirmed();
    mails.length = 0;
    await as('vendeur')
      .post(`/vendor-deliveries/orders/${orderId}`, { courierId: id })
      .expect(200);
    await settle();
    const d = (await tasks('client')).offers[0].id as number;
    const mail = mails.find((m) => m.subject.includes(`n° ${orderId}`))!;
    expect(mail.html).toContain(`/livreur?livraison=${d}`);
    expect(mail.html).toContain('London');
    expect(mail.html).toContain('À encaisser');
    for (const secret of ['Awa', '690', 'Portail', 'Sonnez'])
      expect(mail.html).not.toContain(secret);
    // Le vendeur a le numéro du livreur pour lui écrire, le client non.
    const mine = (
      await as('vendeur').get('/orders/vendor/my-orders').expect(200)
    ).body;
    const order = mine.find((o: { id: number }) => o.id === orderId);
    expect(order.deliveries[0].courier.phone).toBeTruthy();
    expect(
      JSON.stringify(await track(orderId, claimKey(orderId))),
    ).not.toContain(order.deliveries[0].courier.phone);
    const list = async () =>
      (await as('vendeur').get('/vendor-deliveries/available').expect(200))
        .body;
    expect((await list())[0]).toMatchObject({ id, busy: 0, places: [] });
    await as('client').post(`/couriers/deliveries/${d}/accept`).expect(200);
    expect((await list())[0]).toMatchObject({
      busy: 1,
      places: ['London, Grand Libreville'],
    });
  });

  it('cumule les montants écrits par le vendeur ou l’administrateur jusqu’à la paye', async () => {
    const id = await hire('client', await link());
    const finish = async () => {
      const orderId = await confirmed();
      await as('vendeur')
        .post(`/vendor-deliveries/orders/${orderId}`, { courierId: id })
        .expect(200);
      const d = (await tasks('client')).offers[0].id as number;
      for (const step of ['accept', 'pickup', 'depart'])
        await as('client')
          .post(`/couriers/deliveries/${d}/${step}`)
          .expect(200);
      await as('vendeur')
        .post(`/vendor-deliveries/orders/${orderId}/price`, { amount: 1500 })
        .expect(400);
      const { code } = (await track(orderId, claimKey(orderId))).courier;
      await drop(d, code).expect(200);
      return { orderId, d };
    };
    const one = await finish();
    const two = await finish();
    const vendor = (orderId: number, amount: unknown, who = 'vendeur') =>
      as(who).post(`/vendor-deliveries/orders/${orderId}/price`, { amount });
    await vendor(one.orderId, 1500, 'rival').expect(404);
    await vendor(one.orderId, -1).expect(400);
    await vendor(one.orderId, 1500).expect(200);
    expect((await tasks('client')).payDue).toBe(1500);
    // Le vendeur ne revient pas dessus, l'administrateur corrige.
    await vendor(one.orderId, 9000).expect(400);
    const admin = (orderId: number, amount: number) =>
      as('admin').post(`/admin/couriers/orders/${orderId}/price`, { amount });
    await admin(one.orderId, 2000).expect(200);
    await admin(two.orderId, 1000).expect(200);
    expect((await tasks('client')).payDue).toBe(3000);
    await as('vendeur')
      .post(`/admin/couriers/${id}/settle`, { what: 'pay', ids: [one.d] })
      .expect(403);
    await as('admin')
      .post(`/admin/couriers/${id}/settle`, {
        what: 'pay',
        ids: [one.d, two.d],
      })
      .expect(200);
    expect((await tasks('client')).payDue).toBe(0);
    await admin(one.orderId, 5000).expect(400);
  });

  it('bloque le code après cinq essais ; l’administrateur peut confirmer', async () => {
    await hire('client', await link());
    const orderId = await confirmed();
    await as('admin').post(`/admin/couriers/orders/${orderId}`, {}).expect(200);
    const d = (await tasks('client')).offers[0].id;
    for (const step of ['accept', 'pickup', 'depart'])
      await as('client').post(`/couriers/deliveries/${d}/${step}`).expect(200);
    const { code } = (await track(orderId, claimKey(orderId))).courier;
    const wrong = code === '1111' ? '2222' : '1111';
    for (let i = 0; i < 5; i++) await drop(d, wrong).expect(400);
    await drop(d, code).expect(403);
    await as('admin')
      .patch(`/admin/orders/${orderId}/status`, { status: 'DELIVERED' })
      .expect(200);
    expect((await tasks('client')).cashDue).toBeGreaterThan(0);
  });

  it('donne une offre ouverte au premier seulement', async () => {
    const code = await link();
    const first = await hire('client', code);
    await hire('rival', code, { fullName: 'Paul Ondo' });
    const orderId = await confirmed();
    await as('admin')
      .post(`/admin/couriers/orders/${orderId}`, { pay: 2000 })
      .expect(200);
    const d = (await tasks('client')).offers[0].id;
    const results = await Promise.all([
      as('client').post(`/couriers/deliveries/${d}/accept`),
      as('rival').post(`/couriers/deliveries/${d}/accept`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    const winner = results[0].status === 200 ? 'client' : 'rival';
    const loser = winner === 'client' ? 'rival' : 'client';
    expect((await tasks(loser)).offers).toHaveLength(0);
    await as(loser).post(`/couriers/deliveries/${d}/pickup`).expect(404);
    await as('admin')
      .post(`/admin/couriers/orders/${orderId}`, { courierId: first })
      .expect(400);

    // Colis repris en route : il doit revenir avant une nouvelle proposition.
    await as(winner).post(`/couriers/deliveries/${d}/pickup`).expect(200);
    await as(winner)
      .post(`/couriers/deliveries/${d}/problem`, { text: 'Client absent' })
      .expect(200);
    await as('admin').delete(`/admin/couriers/orders/${orderId}`).expect(200);
    expect((await tasks(winner)).toReturn).toHaveLength(1);
    await as('admin').post(`/admin/couriers/orders/${orderId}`, {}).expect(400);
    const { courierId } = await prisma.delivery.findUniqueOrThrow({
      where: { id: d },
    });
    await as('admin')
      .post(`/admin/couriers/${courierId}/settle`, { what: 'return', ids: [d] })
      .expect(200);
    await as('admin').post(`/admin/couriers/orders/${orderId}`, {}).expect(200);
  });

  it('prévient d’un refus, d’une annulation et d’une suspension', async () => {
    const id = await hire('client', await link());
    const orderId = await confirmed();
    const pending = await guestOrder({}, ids.vendeurNoir).expect(201);
    await as('admin')
      .post(`/admin/couriers/orders/${pending.body.id}`, {})
      .expect(400);
    await as('rival')
      .post(`/vendor-deliveries/orders/${orderId}`, {})
      .expect(404);
    await as('admin')
      .post(`/admin/couriers/orders/${orderId}`, { courierId: id })
      .expect(200);
    const d = (await tasks('client')).offers[0].id;
    await as('client').post(`/couriers/deliveries/${d}/refuse`).expect(200);
    expect((await overview()).deliveries[0].status).toBe('REFUSED');
    await as('admin')
      .post(`/admin/couriers/orders/${orderId}`, { courierId: id })
      .expect(200);
    const next = (await tasks('client')).offers[0].id;
    await as('client').post(`/couriers/deliveries/${next}/accept`).expect(200);
    await as('admin')
      .patch(`/admin/orders/${orderId}/status`, { status: 'CANCELLED' })
      .expect(200);
    await settle();
    expect((await tasks('client')).active).toHaveLength(0);
    const notes = (await as('client').get('/notifications')).body;
    expect(JSON.stringify(notes)).toContain(`Commande #${orderId} annulée`);
    await as('admin')
      .patch(`/admin/couriers/${id}/status`, {
        status: 'SUSPENDED',
        note: 'Retard',
      })
      .expect(200);
    await as('client').get('/couriers/deliveries').expect(403);
  });

  it('accepte un dossier incomplet, que l’administrateur fait compléter quand il veut', async () => {
    const code = await link();
    const { version } = (await as().get(`/couriers/invite/${code}`)).body;
    const send = (extra: Record<string, string>) => {
      // Une autre adresse : la limite d'envois ne compte pas les autres tests.
      const req = as('client')
        .post('/couriers/apply')
        .set('x-real-ip', '10.0.0.9');
      const fields = {
        code,
        contractVersion: version,
        fullName: dossier.fullName,
        phone: dossier.phone,
        signature: dossier.signature,
        accepted: 'oui',
        ...extra,
      };
      for (const [k, v] of Object.entries(fields)) void req.field(k, v);
      return req;
    };
    await send({ birthDate: '2015-01-01' }).expect(400);
    const { courier } = (await send({ vehicle: 'Moto' }).expect(201)).body;
    expect(courier.missing).toHaveLength(8);
    expect(courier).not.toHaveProperty('signature');
    await as('client').get('/couriers/me/contract').expect(200);
    const { id } = (await overview()).couriers[0];
    await as('admin')
      .patch(`/admin/couriers/${id}/status`, { status: 'APPROVED' })
      .expect(200);
    await as('client').get('/couriers/deliveries').expect(200);

    await as('client').post(`/admin/couriers/${id}/ask`, {}).expect(403);
    await as('admin')
      .post(`/admin/couriers/${id}/ask`, { by: '2027-01-15', note: 'Merci' })
      .expect(200);
    await settle();
    const notes = JSON.stringify(
      (await as('client').get('/notifications')).body,
    );
    expect(notes).toContain('15/01/2027');
    expect(notes).toContain('photo de la pièce');

    const complete = (fields: Record<string, string>, files: string[] = []) => {
      const req = as('client').post('/couriers/me/complete');
      for (const [k, v] of Object.entries(fields)) void req.field(k, v);
      for (const f of files)
        void req.attach(f, PNG, {
          filename: 'a.png',
          contentType: 'image/png',
        });
      return req;
    };
    await complete({}).expect(400);
    // Une case déjà remplie ne change pas.
    const some = await complete({ vehicle: 'Vélo', address: 'Glass' }).expect(
      200,
    );
    expect(some.body.courier).toMatchObject({
      vehicle: 'Moto',
      address: 'Glass',
      askedBy: '2027-01-15',
    });
    const { birthDate, emergencyName, emergencyPhone, idType, idNumber } =
      dossier;
    const all = await complete(
      { birthDate, emergencyName, emergencyPhone, idType, idNumber },
      ['idDocument', 'photo'],
    ).expect(200);
    expect(all.body.courier).toMatchObject({ missing: [], askedAt: null });
    await as('admin').post(`/admin/couriers/${id}/ask`, {}).expect(400);
  });

  it('partage un prix convenu entre plusieurs commandes', async () => {
    const id = await hire('client', await link());
    const list: number[] = [];
    for (let i = 0; i < 2; i++) {
      const orderId = await confirmed({
        items: [{ variantId: ids.vendeurRouge, quantity: 1 }],
      });
      await as('admin')
        .post(`/admin/couriers/orders/${orderId}`, { courierId: id })
        .expect(200);
    }
    for (const { id: d } of (await tasks('client')).offers) {
      await as('client').post(`/couriers/deliveries/${d}/accept`).expect(200);
      list.push(d);
    }
    await price(id, list, 2501).expect(200);
    const pays = (await tasks('client')).active.map(
      (a: { pay: number }) => a.pay,
    );
    expect(pays).toEqual([1251, 1250]);
    await as('vendeur')
      .post(`/admin/couriers/${id}/price`, { ids: list, total: 9 })
      .expect(403);
    await as('admin')
      .post(`/admin/couriers/deliveries/${list[0]}/code-sent`)
      .expect(200);
    expect(
      (await overview()).deliveries.filter(
        (x: { codeSentAt: string | null }) => x.codeSentAt,
      ),
    ).toHaveLength(1);
  });

  it('garde un quartier écrit par le client', async () => {
    const { body } = await guestOrder({
      address: { ...address, place: 'Derrière l’école du Lac' },
    }).expect(201);
    expect(
      (
        await prisma.order.findUniqueOrThrow({
          where: { id: body.id },
          include: { address: true },
        })
      ).address.city,
    ).toBe('Derrière l’école du Lac');
  });

  it('laisse le livreur annuler avec une raison, puis l’administrateur décide de le payer', async () => {
    const id = await hire('client', await link());
    const start = async (...steps: string[]) => {
      const orderId = await confirmed();
      await as('admin')
        .post(`/admin/couriers/orders/${orderId}`, { courierId: id })
        .expect(200);
      const d = (await tasks('client')).offers[0].id as number;
      for (const step of steps)
        await as('client')
          .post(`/couriers/deliveries/${d}/${step}`)
          .expect(200);
      return { orderId, d };
    };
    const cancel = (who: string, d: number, reason?: string) =>
      as(who).post(`/couriers/deliveries/${d}/cancel`, { reason });
    const decide = (d: number, body: object, who = 'admin') =>
      as(who).post(`/admin/couriers/deliveries/${d}/decision`, body);

    const a = await start('accept', 'pickup');
    await cancel('client', a.d).expect(400);
    await cancel('client', a.d, '   ').expect(400);
    await cancel('rival', a.d, 'Il ne veut plus').expect(403);
    const { items } = await prisma.order.findUniqueOrThrow({
      where: { id: a.orderId },
      include: { items: true },
    });
    const before = await stock(items[0].variantId!);
    await decide(a.d, { pay: true }).expect(400);
    const list = (
      await cancel('client', a.d, 'Il a acheté ailleurs').expect(200)
    ).body;
    expect(await stock(items[0].variantId!)).toBe(before + items[0].quantity);
    expect(list).toMatchObject({
      active: [],
      payDue: 0,
      toReturn: [{ orderId: a.orderId }],
      cancelled: [{ cancelReason: 'Il a acheté ailleurs', payApproved: null }],
    });
    await cancel('client', a.d, 'Encore').expect(404);
    await settle();
    const sold = (await as('vendeur').get('/orders/vendor/my-orders')).body[0];
    expect(sold.deliveries[0].cancelReason).toBe('Il a acheté ailleurs');
    expect(JSON.stringify(await track(a.orderId))).not.toContain('ailleurs');
    expect(
      JSON.stringify((await as('admin').get('/notifications')).body),
    ).toContain('Il a acheté ailleurs');
    expect(
      JSON.stringify((await as('client').get('/notifications')).body),
    ).not.toContain(`Commande #${a.orderId} annulée`);

    // Colis rendu, mais sans décision le livreur ne disparaît pas.
    await as('admin')
      .post(`/admin/couriers/${id}/settle`, { what: 'return', ids: [a.d] })
      .expect(200);
    await as('admin').delete(`/admin/couriers/${id}`).expect(400);
    await as('admin').post(`/admin/couriers/${id}/settle`, {
      what: 'pay',
      ids: [a.d],
    });
    await decide(a.d, { pay: true }, 'client').expect(403);
    await decide(a.d, { pay: true }).expect(400);
    await decide(a.d, { pay: true, amount: 1500 }).expect(200);
    expect((await tasks('client')).payDue).toBe(1500);
    await as('admin')
      .post(`/admin/couriers/${id}/settle`, { what: 'pay', ids: [a.d] })
      .expect(200);
    expect((await tasks('client')).payDue).toBe(0);
    await decide(a.d, { pay: false, note: 'Trop tard' }).expect(400);

    const b = await start('accept');
    await cancel('client', b.d, 'Il ne veut plus').expect(200);
    expect((await tasks('client')).toReturn).toHaveLength(0);
    await decide(b.d, { pay: false }).expect(400);
    await decide(b.d, { pay: false, note: 'Pas de déplacement' }).expect(200);
    const mine = await tasks('client');
    expect(mine.payDue).toBe(0);
    expect(mine.cancelled[0].payNote).toBe('Pas de déplacement');
    await as('admin').delete(`/admin/couriers/${id}`).expect(200);
  });

  it('ajoute au compte une commande passée sans compte', async () => {
    const { body } = await guestOrder().expect(201);
    expect(body.claimKey).toHaveLength(64);
    // Seul l'administrateur reçoit cette clé, pour inviter le client.
    expect((await as('admin').get('/admin/orders')).body[0].claimKey).toBe(
      body.claimKey,
    );
    expect(
      JSON.stringify(
        (await as('vendeur').get('/orders/vendor/my-orders')).body,
      ),
    ).not.toContain(body.claimKey);
    expect(await track(body.id)).not.toHaveProperty('claimKey');
    const claim = (key: string) =>
      as('client')
        .post('/orders/claim', { orders: [{ id: body.id, key }] })
        .expect(200);
    expect((await claim('0'.repeat(64))).body.added).toBe(0);
    expect((await as('client').get('/orders/me')).body).toHaveLength(0);
    expect((await claim(body.claimKey)).body.added).toBe(1);
    expect((await as('client').get('/orders/me')).body[0].id).toBe(body.id);
    await as('rival')
      .post('/orders/claim', { orders: [{ id: body.id, key: body.claimKey }] })
      .expect(200);
    expect((await as('rival').get('/orders/me')).body).toHaveLength(0);
  });
});

describe('Compte client', () => {
  const signup = {
    username: 'Awa Ndong',
    email: 'awa@test.local',
    phone: '+24177000000',
    password: 'Secret-123',
  };
  const open = async (more: object = {}) => {
    await as()
      .post('/auth/register/initiate', { ...signup, ...more })
      .expect(201);
    const { otpCode } = await prisma.pendingRegistration.findUniqueOrThrow({
      where: { email: signup.email },
    });
    return (
      await as()
        .post('/auth/register/verify', { email: signup.email, otpCode })
        .expect(201)
    ).body;
  };
  const withKey = (key: string, url: string) =>
    request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${key}`);

  beforeEach(() => prisma.pendingRegistration.deleteMany());

  it("connecte vraiment le client dès l'inscription et garde ses réponses", async () => {
    const about = { place: 'Glass', sex: 'F', ageRange: '25-29' };
    const { access_token, user } = await open(about);
    expect(user).toMatchObject(about);
    expect(user).not.toHaveProperty('password');
    const me = await withKey(access_token, '/auth/me').expect(200);
    expect(me.body).toMatchObject({ ...about, phone: signup.phone });
    await withKey(access_token, '/orders/me').expect(200);
    const users = (await as('admin').get('/admin/users').expect(200)).body;
    expect(
      users.find((u: { email: string }) => u.email === signup.email),
    ).toMatchObject(about);
  });

  it('accepte une inscription sans ces réponses et refuse les fausses', async () => {
    await as()
      .post('/auth/register/initiate', { ...signup, ageRange: '26' })
      .expect(400);
    await as()
      .post('/auth/register/initiate', { ...signup, sex: 'X' })
      .expect(400);
    const { user } = await open();
    expect(user).toMatchObject({ place: null, sex: null, ageRange: null });
    // Adresse ou téléphone déjà pris : dit tout de suite, pas après le code.
    await as().post('/auth/register/initiate', signup).expect(409);
    await as()
      .post('/auth/register/initiate', { ...signup, email: 'b@test.local' })
      .expect(409);
  });

  it('laisse chacun modifier ses propres réponses, et rien d’autre', async () => {
    await as().patch('/auth/me', { place: 'Glass' }).expect(401);
    await as('client')
      .patch('/auth/me', { place: ' Glass ', ageRange: '30-34' })
      .expect(200);
    await as('client').patch('/auth/me', { ageRange: null }).expect(200);
    const me = (await as('client').get('/auth/me')).body;
    expect(me).toMatchObject({ place: 'Glass', ageRange: null, sex: null });
    await as('client').patch('/auth/me', { role: 'ADMIN' }).expect(400);
  });

  it('refuse une connexion expirée sans créer de commande', async () => {
    await request(app.getHttpServer())
      .post('/orders/authenticated')
      .set('Authorization', 'Bearer vieille-cle')
      .send({ address, items: [] })
      .expect(401);
    expect(await prisma.order.count()).toBe(0);
  });
});
