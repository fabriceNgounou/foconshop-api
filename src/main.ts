import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { setupApp } from './setup-app';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // nécessaire pour vérifier la signature du webhook de paiement
  });
  setupApp(app);
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
