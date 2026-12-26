import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createHmac } from 'crypto';
import * as request from 'supertest';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

const SECRET = 'cle-de-test-uniquement-0123456789abcdef';
const now = () => Math.floor(Date.now() / 1000);

describe('POST /payments/webhook', () => {
  let app: NestExpressApplication;
  let secret: string | undefined;
  const handleWebhook = jest.fn().mockResolvedValue({ message: 'ok' });
  const body = JSON.stringify({ reference: 'PAY-1', status: 'SUCCESS' });

  const sign = (ts: number | string, payload = body, key = SECRET) =>
    createHmac('sha256', key).update(`${ts}.${payload}`).digest('hex');

  const send = (headers: Record<string, string> = {}, payload = body) =>
    request(app.getHttpServer())
      .post('/payments/webhook')
      .set({ 'Content-Type': 'application/json', ...headers })
      .send(payload);

  const signed = (ts: number, payload = body, key = SECRET) => ({
    'x-webhook-timestamp': String(ts),
    'x-webhook-signature': sign(ts, payload, key),
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [
        { provide: PaymentsService, useValue: { handleWebhook } },
        { provide: ConfigService, useValue: { get: () => secret } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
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

  beforeEach(() => {
    secret = SECRET;
    handleWebhook.mockClear();
  });
  afterAll(() => app.close());

  it('accepte un appel correctement signé', async () => {
    await send(signed(now())).expect(201);
    expect(handleWebhook).toHaveBeenCalledWith('PAY-1', 'SUCCESS');
  });

  describe('refuse sans toucher au paiement', () => {
    afterEach(() => expect(handleWebhook).not.toHaveBeenCalled());

    it('un appel sans signature', () => send().expect(401));

    it('une signature faite avec une autre clé', () =>
      send(signed(now(), body, 'x'.repeat(40))).expect(401));

    it('un corps modifié après signature', () =>
      send(
        signed(now()),
        JSON.stringify({ reference: 'PAY-2', status: 'SUCCESS' }),
      ).expect(401));

    it('un appel signé trop ancien', () =>
      send(signed(now() - 600)).expect(401));

    it('un horodatage changé après signature', () =>
      send({
        ...signed(now()),
        'x-webhook-timestamp': String(now() - 60),
      }).expect(401));

    it('une signature mal formée', () =>
      send({
        'x-webhook-timestamp': String(now()),
        'x-webhook-signature': 'abc',
      }).expect(401));

    it.each([undefined, '', 'trop-court'])(
      'tous les appels si le secret vaut %p',
      async (value) => {
        secret = value;
        await send(signed(now(), body, value || 'x')).expect(503);
      },
    );
  });
});
