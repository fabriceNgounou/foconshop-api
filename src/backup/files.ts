import type { Dirent } from 'fs';
import * as fs from 'fs/promises';
import { dirname, join, relative, resolve, sep } from 'path';
import { uploadDir } from '../common/uploads';
import type { BackupStorage } from './storage';

export const FILES = 'fichiers/';

async function localFiles(root: string) {
  const entries = await fs
    .readdir(root, { recursive: true, withFileTypes: true })
    .catch((error: NodeJS.ErrnoException): Dirent[] => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return {
          path,
          key: FILES + relative(root, path).split(sep).join('/'),
          size: (await fs.stat(path)).size,
        };
      }),
  );
}

/**
 * Envoie les photos et documents qui manquent dans l'espace de copie. Rien n'y
 * est jamais effacé : un disque vidé par erreur ne vide pas la copie.
 */
export async function saveFiles(storage: BackupStorage) {
  const stored = new Map(
    (await storage.list(FILES)).map(({ key, size }) => [key, size]),
  );
  let sent = 0;
  const failed: string[] = [];
  for (const file of await localFiles(uploadDir())) {
    if (stored.get(file.key) === file.size) continue;
    try {
      await storage.put(file.key, await fs.readFile(file.path));
      sent++;
    } catch (error) {
      // Supprimé par son propriétaire pendant la copie : rien à garder.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      failed.push(file.key);
      // L'espace ne répond plus : inutile d'essayer tous les autres.
      if (failed.length >= 3) break;
    }
  }
  if (failed.length) {
    throw new Error(`Photos non copiées : ${failed.join(', ')}`);
  }
  return sent;
}

/** Remet sur le disque les fichiers absents, sans toucher à ceux présents. */
export async function restoreFiles(storage: BackupStorage) {
  const root = resolve(uploadDir());
  let restored = 0;
  for (const { key } of await storage.list(FILES)) {
    const path = resolve(root, key.slice(FILES.length));
    if (!path.startsWith(root + sep)) continue;
    const present = await fs.access(path).then(
      () => true,
      () => false,
    );
    if (present) continue;
    const content = await storage.get(key);
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, content);
    restored++;
  }
  return restored;
}
