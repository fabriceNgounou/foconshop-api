/**
 * Parcours complet avec une vraie base de TEST (jamais la production) :
 * DATABASE_URL=postgresql://…@localhost:5433/shop_test npm run test:e2e
 */
import { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { existsSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request = require('supertest');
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
    ['avec un panier vide', { items: [] }],
    ['avec un prix envoyé par le client', { totalAmount: 1 }],
  ])('est refusée %s', async (_, extra) => {
    await guestOrder(extra).expect(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it('compte la livraison selon la ville et envoie le bon de commande', async () => {
    const near = await guestOrder({
      address: { ...address, city: ' douala ' },
      guestEmail: 'awa@test.local',
    }).expect(201);
    expect(near.body.deliveryFee).toBe(500);
    await settle();
    const mail = mails.find((m) => m.to === 'awa@test.local');
    expect(mail?.attachments).toHaveLength(1);
    const far = await guestOrder({
      address: { ...address, city: 'Yaoundé' },
      items: [{ variantId: ids.vendeurNoir, quantity: 1 }],
    }).expect(201);
    expect(far.body.totalAmount).toBe(11500);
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

describe('Vente au Gabon', () => {
  const gabon = { ...address, phone: '074 81 52 26', country: ' gabon ' };
  const sell = (data: object) =>
    as('vendeur').patch(
      `/products/${ids.vendeurProduct}/variants/${ids.vendeurRouge}`,
      data,
    );

  it('refuse un modèle sans prix Gabon, sans toucher au stock', async () => {
    const { body } = await guestOrder({ address: gabon }).expect(400);
    expect(body.message).toContain("n'est pas encore vendu au Gabon");
    expect(await stock(ids.vendeurRouge)).toBe(5);
    expect(await prisma.order.count()).toBe(0);
  });

  it('applique le prix et les frais du Gabon, pas ceux du Cameroun', async () => {
    await sell({ priceGabon: 20000 }).expect(200);
    const quote = (extra: object) =>
      as().post('/orders/quote', {
        items: [{ variantId: ids.vendeurRouge, quantity: 2 }],
        ...extra,
      });
    expect((await quote({ city: 'Libreville' })).body).toMatchObject({
      subtotal: 24000,
      deliveryFee: null,
    });
    // Frais vides : jamais ceux du Cameroun, même avec une ville.
    expect(
      (await quote({ country: 'Gabon', city: 'Libreville' })).body,
    ).toMatchObject({ subtotal: 40000, deliveryFee: null, total: 40000 });

    await sell({ deliveryFeeGabon: 3000 }).expect(200);
    const { body } = await guestOrder({ address: gabon }).expect(201);
    expect(body).toMatchObject({
      subtotal: 40000,
      deliveryFee: 3000,
      totalAmount: 43000,
      deliveryType: 'INTER_CITY',
      address: { country: 'Gabon' },
      payment: { amount: 43000 },
    });
    expect((await quote({ city: 'Douala' })).body).toMatchObject({
      subtotal: 24000,
      deliveryFee: 500,
    });
    await settle();
    expect(mails[0].html).toContain('Gabon');
  });

  it('applique la promotion au prix du Gabon et garde les deux prix au panier', async () => {
    await sell({ priceGabon: 20000 }).expect(200);
    await prisma.promotion.create({
      data: {
        productId: ids.vendeurProduct,
        type: 'PERCENTAGE',
        value: 10,
        startAt: new Date(Date.now() - 1000),
        endAt: new Date(Date.now() + 1e6),
      },
    });
    const { body } = await guestOrder({ address: gabon }).expect(201);
    expect(body.items[0]).toMatchObject({
      unitPrice: 18000,
      originalUnitPrice: 20000,
    });
    for (const variantId of [ids.vendeurRouge, ids.vendeurNoir]) {
      await as('client')
        .post('/cart/items', { variantId, quantity: 1 })
        .expect(201);
    }
    const cart = await as('client').get('/cart').expect(200);
    expect(cart.body.items).toMatchObject([
      { unitPrice: 10800, unitPriceGabon: 18000 },
      { unitPrice: 9000, unitPriceGabon: null },
    ]);
  });

  it('laisse le vendeur retirer un modèle du Gabon, mais pas le brader à 0', async () => {
    await sell({ priceGabon: 0 }).expect(400);
    await sell({ priceGabon: 20000 }).expect(200);
    await sell({ priceGabon: null, deliveryFeeGabon: null }).expect(200);
    await guestOrder({ address: gabon }).expect(400);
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
