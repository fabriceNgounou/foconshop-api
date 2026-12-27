import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { NotificationService } from '../notifications/notification.service';
import { BackupService, dateOf, expired } from './backup.service';
import * as database from './database';
import { restoreFiles } from './files';
import { BackupStorage } from './storage';

/** Espace de copie en mémoire. */
class FakeStorage {
  files = new Map<string, Buffer>();
  down = false;
  sent: string[] = [];
  list(prefix: string) {
    if (this.down) return Promise.reject(new Error('réponse 503'));
    return Promise.resolve(
      [...this.files]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, body]) => ({ key, size: body.length })),
    );
  }
  put(key: string, body: Buffer) {
    this.sent.push(key);
    this.files.set(key, body);
    return Promise.resolve();
  }
  get = (key: string) => Promise.resolve(this.files.get(key)!);
  remove(key: string) {
    this.files.delete(key);
    return Promise.resolve();
  }
}

const NOW = new Date('2026-12-28T02:00:00Z');
const daysAgo = (days: number) =>
  `base/${new Date(+NOW - days * 864e5).toISOString().slice(0, 10)}T02-00-00.dump`;

describe('Sauvegarde de nuit', () => {
  let storage: FakeStorage;
  let dir: string;
  let dump: jest.SpyInstance;
  const notifyAdmins = jest.fn().mockResolvedValue(undefined);
  const service = new BackupService({
    notifyAdmins,
  } as unknown as NotificationService);
  const lastAlert = () =>
    (notifyAdmins.mock.calls as [{ title: string; message: string }][]).at(
      -1,
    )?.[0];

  beforeEach(() => {
    storage = new FakeStorage();
    dir = mkdtempSync(join(tmpdir(), 'sauvegarde-'));
    process.env.UPLOAD_DIR = dir;
    mkdirSync(join(dir, 'kyc'));
    writeFileSync(join(dir, 'photo.jpg'), 'photo');
    writeFileSync(join(dir, 'kyc', 'piece.pdf'), 'piece');
    notifyAdmins.mockClear();
    jest
      .spyOn(BackupStorage, 'fromEnv')
      .mockReturnValue(storage as unknown as BackupStorage);
    dump = jest
      .spyOn(database, 'dumpDatabase')
      .mockResolvedValue(Buffer.from('base'));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(dir, { recursive: true });
    delete process.env.UPLOAD_DIR;
  });

  it('copie la base et tous les fichiers, puis seulement les nouveaux', async () => {
    expect(await service.run(NOW)).toBe(true);
    expect(storage.sent.sort()).toEqual([
      daysAgo(0),
      'fichiers/kyc/piece.pdf',
      'fichiers/photo.jpg',
    ]);
    expect(lastAlert()?.title).toBe('Sauvegarde en marche');

    storage.sent = [];
    notifyAdmins.mockClear();
    writeFileSync(join(dir, 'neuve.jpg'), 'neuve');
    await service.run(new Date(+NOW + 864e5));
    expect(storage.sent).toHaveLength(2);
    expect(storage.sent).toContain('fichiers/neuve.jpg');
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('garde dans la copie une photo effacée du site, et la remet', async () => {
    await service.run(NOW);
    rmSync(join(dir, 'photo.jpg'));
    await service.run(new Date(+NOW + 864e5));
    expect(storage.files.has('fichiers/photo.jpg')).toBe(true);

    writeFileSync(join(dir, 'kyc', 'piece.pdf'), 'plus récente');
    storage.files.set('fichiers/../../dehors.txt', Buffer.from('x'));
    expect(await restoreFiles(storage as unknown as BackupStorage)).toBe(1);
    expect(readFileSync(join(dir, 'photo.jpg'), 'utf8')).toBe('photo');
    expect(readFileSync(join(dir, 'kyc', 'piece.pdf'), 'utf8')).toBe(
      'plus récente',
    );
  });

  it('efface après 30 jours, mais garde toujours les 7 dernières', () => {
    const many = Array.from({ length: 40 }, (_, i) => daysAgo(i));
    expect(expired(many, NOW)).toHaveLength(9);
    expect(expired(many, NOW)).not.toContain(daysAgo(30));
    const old = Array.from({ length: 8 }, (_, i) => daysAgo(100 + i));
    expect(expired(old, NOW)).toEqual([daysAgo(107)]);
    expect(expired(['base/note.txt'], NOW)).toEqual([]);
    expect(dateOf(daysAgo(0))).toEqual(NOW);
  });

  it("n'efface rien et prévient l'administrateur si la copie échoue", async () => {
    for (let i = 1; i <= 40; i++) {
      storage.files.set(daysAgo(i), Buffer.from('vieille'));
    }
    dump.mockRejectedValueOnce(new Error('pg_dump a échoué'));
    expect(await service.run(NOW)).toBe(false);
    expect(storage.files.size).toBe(40);
    expect(lastAlert()?.title).toBe('La sauvegarde a échoué');

    storage.down = true;
    expect(await service.run(NOW)).toBe(false);
    expect(lastAlert()?.message).toContain('503');
  });

  it('rattrape une nuit manquée, sans refaire une copie récente', async () => {
    storage.files.set(daysAgo(0), Buffer.from('base'));
    await service.catchUp(new Date(+NOW + 12 * 36e5));
    expect(dump).not.toHaveBeenCalled();
    await service.catchUp(new Date(+NOW + 26 * 36e5));
    expect(dump).toHaveBeenCalledTimes(1);
  });
});

describe("Réglages de l'espace de copie", () => {
  const env = {
    BACKUP_S3_ENDPOINT: 'https://compte.r2.cloudflarestorage.com',
    BACKUP_S3_BUCKET: 'copies',
    BACKUP_S3_KEY_ID: 'id',
    BACKUP_S3_SECRET: 'secret',
  };
  it('reste éteint sans réglage et signale un réglage oublié', () => {
    expect(BackupStorage.fromEnv({})).toBeNull();
    expect(BackupStorage.fromEnv(env)).not.toBeNull();
    expect(() =>
      BackupStorage.fromEnv({ ...env, BACKUP_S3_SECRET: '' }),
    ).toThrow('Réglage manquant : BACKUP_S3_SECRET');
  });
});
