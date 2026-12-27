import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NotificationType } from '@prisma/client';
import { NotificationService } from '../notifications/notification.service';
import { dumpDatabase } from './database';
import { saveFiles } from './files';
import { BackupStorage } from './storage';

export const DATABASE = 'base/';
const HOUR = 60 * 60 * 1000;
const KEEP_DAYS = 30;
/** Même très vieilles, les dernières copies ne sont jamais effacées. */
const KEEP_AT_LEAST = 7;

/** « base/2026-12-27T02-00-00.dump », à l'heure universelle */
const nameFor = (date: Date) =>
  `${DATABASE}${date.toISOString().slice(0, 19).replace(/:/g, '-')}.dump`;

export function dateOf(key: string) {
  const [, day, h, m, s] =
    /^base\/(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)\.dump$/.exec(key) ?? [];
  return day ? new Date(`${day}T${h}:${m}:${s}Z`) : null;
}

/** Copies de la base trop vieilles, la plus récente en tête des gardées. */
export function expired(keys: string[], now: Date) {
  const limit = now.getTime() - KEEP_DAYS * 24 * HOUR;
  return keys
    .filter((key) => dateOf(key))
    .sort()
    .reverse()
    .slice(KEEP_AT_LEAST)
    .filter((key) => dateOf(key)!.getTime() < limit);
}

@Injectable()
export class BackupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BackupService.name);
  private running = false;

  constructor(private readonly notifications: NotificationService) {}

  /** Rattrape la copie de la nuit si le serveur était arrêté. */
  onApplicationBootstrap() {
    setTimeout(() => void this.catchUp(), 60 * 1000).unref();
  }

  async catchUp(now = new Date()) {
    try {
      const storage = BackupStorage.fromEnv();
      if (!storage) return;
      const dates = (await storage.list(DATABASE)).map(({ key }) =>
        Number(dateOf(key)),
      );
      if (Math.max(0, ...dates) > now.getTime() - 25 * HOUR) return;
    } catch (error) {
      return this.warn(error);
    }
    await this.run(now);
  }

  @Cron('0 3 * * *', { timeZone: 'Africa/Libreville' })
  async nightly() {
    await this.run();
  }

  /** Vrai si la base et tous les fichiers sont copiés. */
  async run(now = new Date()): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      const storage = BackupStorage.fromEnv();
      if (!storage) {
        this.logger.warn('Aucun espace de copie réglé : pas de sauvegarde');
        return false;
      }
      const before = (await storage.list(DATABASE)).map(({ key }) => key);
      const key = nameFor(now);
      const dump = await dumpDatabase();
      await storage.put(key, dump);

      const sent = await saveFiles(storage);
      // Le ménage vient en dernier, quand la nouvelle copie est à l'abri.
      for (const old of expired([...before, key], now)) {
        await storage.remove(old);
      }
      this.logger.log(
        `Sauvegarde faite : ${key} (${dump.length} octets), ${sent} fichier(s) envoyé(s)`,
      );
      if (!before.length) {
        await this.tell(
          'Sauvegarde en marche',
          'La première copie de la base et des photos est faite. La suite se fait chaque nuit à 3 h.',
        );
      }
      return true;
    } catch (error) {
      await this.warn(error);
      return false;
    } finally {
      this.running = false;
    }
  }

  private async warn(error: unknown) {
    this.logger.error('Sauvegarde en échec', error);
    await this.tell(
      'La sauvegarde a échoué',
      `La copie de la base ou des photos n'a pas marché. Prévenez la personne qui s'occupe du site. Détail : ${(error as Error).message.slice(0, 300)}`,
    );
  }

  private async tell(title: string, message: string) {
    await this.notifications
      .notifyAdmins({ title, message, type: NotificationType.ANNOUNCEMENT })
      .catch((error) => this.logger.error('Alerte non envoyée', error));
  }
}
