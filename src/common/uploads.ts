import { BadRequestException } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import * as fs from 'fs';
import { diskStorage } from 'multer';
import { basename, join } from 'path';

export const uploadDir = () =>
  process.env.UPLOAD_DIR || join(process.cwd(), 'uploads');
/** Pièces d'identité des vendeurs et des livreurs : jamais servies sans lien signé. */
export const kycDir = () =>
  process.env.KYC_UPLOAD_DIR || join(uploadDir(), 'kyc');

const MB = 1024 * 1024;
const KYC_PREFIX = '/uploads/kyc/';

// L'extension vient du type vérifié, jamais du nom envoyé. Pas de SVG : il
// peut contenir du code.
const MEDIA_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};
const KYC_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'application/pdf': '.pdf',
};

const options = (
  dir: () => string,
  prefix: string,
  types: Record<string, string>,
  maxSize: number,
): MulterOptions => ({
  storage: diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(dir(), { recursive: true });
      cb(null, dir());
    },
    filename: (_req, file, cb) =>
      cb(null, `${prefix}${randomUUID()}${types[file.mimetype]}`),
  }),
  limits: { fileSize: maxSize, files: 1 },
  fileFilter: (_req, file, cb) =>
    types[file.mimetype]
      ? cb(null, true)
      : cb(new BadRequestException('Format de fichier non accepté'), false),
});

export const MAX_IMAGE_SIZE = 5 * MB;
export const MAX_VIDEO_SIZE = 20 * MB;
export const mediaUpload = options(uploadDir, '', MEDIA_TYPES, MAX_VIDEO_SIZE);
export const kycUpload = options(kycDir, 'kyc-', KYC_TYPES, 5 * MB);

/** Pièce d'identité et photo du livreur, envoyées ensemble avec sa signature. */
export const courierUpload: MulterOptions = {
  ...kycUpload,
  limits: { fileSize: 5 * MB, files: 2, fieldSize: 400 * 1024 },
};

/** Supprime le fichier d'un média. Un fichier déjà absent n'est pas une erreur. */
export function deleteUpload(url: string | null | undefined) {
  if (!url?.startsWith('/uploads/')) return;
  const dir = url.startsWith(KYC_PREFIX) ? kycDir() : uploadDir();
  fs.rmSync(join(dir, basename(url)), { force: true });
}

const sign = (path: string, expires: number) =>
  createHmac('sha256', process.env.JWT_SECRET ?? '')
    .update(`kyc|${path}|${expires}`)
    .digest('hex');

/** Lien valable une heure, donné seulement à qui a le droit de voir la pièce. */
export function signKycUrl(url: string) {
  if (!url.startsWith(KYC_PREFIX)) return url;
  const expires = Date.now() + 60 * 60 * 1000;
  return `${url}?expires=${expires}&signature=${sign(url, expires)}`;
}

export const signKycDocs = <T extends { url: string }>(docs: T[]) =>
  docs.map((doc) => ({ ...doc, url: signKycUrl(doc.url) }));

export function isKycLinkValid(path: string, query: Record<string, unknown>) {
  const expires = Number(query.expires);
  const signature = String(query.signature ?? '');
  if (!process.env.JWT_SECRET || !(expires > Date.now())) return false;
  const expected = Buffer.from(sign(path, expires));
  const received = Buffer.from(signature);
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}
