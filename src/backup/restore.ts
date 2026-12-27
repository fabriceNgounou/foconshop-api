/**
 * Remise en place d'une sauvegarde, à lancer sur le serveur :
 *   node dist/backup/restore.js liste
 *   node dist/backup/restore.js photos
 *   node dist/backup/restore.js base base/2026-12-27T02-00-00.dump --oui
 * Voir SAUVEGARDE.md.
 */
import 'dotenv/config';
import { DATABASE } from './backup.service';
import { restoreDatabase } from './database';
import { FILES, restoreFiles } from './files';
import { BackupStorage } from './storage';

async function main([action, key, sure]: string[]) {
  const storage = BackupStorage.fromEnv();
  if (!storage) throw new Error('Aucun espace de copie réglé');

  if (action === 'liste') {
    const dumps = await storage.list(DATABASE);
    for (const { key, size } of dumps) console.log(`${key}  ${size} octets`);
    const files = await storage.list(FILES);
    console.log(
      `${dumps.length} copie(s) de la base, ${files.length} fichier(s)`,
    );
  } else if (action === 'photos') {
    console.log(`${await restoreFiles(storage)} fichier(s) remis en place`);
  } else if (action === 'base' && key && sure === '--oui') {
    const aside = await restoreDatabase(await storage.get(key));
    console.log(`Base remise à l'état de ${key}.`);
    console.log(`L'état d'avant est gardé dans le schéma ${aside}.`);
  } else {
    throw new Error('Choix : liste | photos | base <copie> --oui');
  }
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
