import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as express from 'express';
import { isKycLinkValid, kycDir, uploadDir } from './common/uploads';
import * as fs from 'fs';

/** Réglages communs au serveur et aux tests. */
export function setupApp(app: NestExpressApplication) {
  app.disable('x-powered-by');
  // Railway est devant l'API : l'adresse du client est dans l'en-tête transmis.
  app.set('trust proxy', 1);

  app.enableCors({
    origin: [
      'https://foconshop-web.vercel.app',
      'https://foconshop.com',
      'https://www.foconshop.com',
      'https://localhost:3000',
      'http://localhost:3000',
    ],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Range'],
    exposedHeaders: ['Content-Length', 'Content-Range'],
    credentials: true,
    maxAge: 86400,
  });

  fs.mkdirSync(uploadDir(), { recursive: true });
  const noSniff = (res: express.Response) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  };
  app.use(
    '/uploads/kyc',
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      const path = `/uploads/kyc${req.path}`;
      if (!isKycLinkValid(path, req.query)) {
        res.status(403).json({ message: 'Lien expiré ou non autorisé' });
        return;
      }
      res.setHeader('Cache-Control', 'private, no-store');
      next();
    },
    express.static(kycDir(), { setHeaders: noSniff, cacheControl: false }),
    (_req: express.Request, res: express.Response) => {
      res.status(404).json({ message: 'Fichier introuvable' });
    },
  );
  // Chaque fichier a un nom unique : le navigateur peut le garder longtemps.
  app.use(
    '/uploads',
    // Seulement les fichiers à la racine : une adresse réécrite (« %6byc »)
    // ne doit pas atteindre le dossier des pièces d'identité.
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      let name = '/';
      try {
        name = decodeURIComponent(req.path).slice(1);
      } catch {
        // adresse mal formée : refusée ci-dessous
      }
      if (/[\\/]/.test(name)) {
        res.status(403).json({ message: 'Accès refusé' });
        return;
      }
      next();
    },
    express.static(uploadDir(), {
      setHeaders: noSniff,
      maxAge: '365d',
      immutable: true,
    }),
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
