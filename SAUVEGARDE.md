# Sauvegarde de FoconShop

Chaque nuit à 3 h (heure de Libreville), le serveur copie toute la base, puis les
nouvelles photos et les documents, dans un espace Cloudflare R2.

- Copies de la base : gardées 30 jours. Les 7 dernières ne sont jamais effacées.
- Photos et documents : envoyés une seule fois, jamais effacés de la copie, même
  s'ils sont supprimés du site. Pour effacer une pièce d'identité partout, il faut
  aussi l'effacer à la main dans l'espace (`fichiers/kyc/`).
- Si la copie échoue, les administrateurs reçoivent une notification sur le site.
- Si le serveur était arrêté la nuit, la copie se fait une minute après son retour.

L'espace contient des données de clients : il doit rester **privé**.

## Mise en place

1. Dans Cloudflare, activer **R2** et créer un espace, par exemple
   `foconshop-sauvegarde`. Ne pas activer l'accès public.
2. Page R2, **API Tokens > Manage** : créer une clé **Object Read & Write**,
   limitée à cet espace.
3. Dans Railway, service `foconshop-api`, onglet **Variables**, ajouter :

| Nom | Valeur |
| --- | --- |
| `BACKUP_S3_ENDPOINT` | `https://<numéro de compte>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET` | le nom de l'espace |
| `BACKUP_S3_KEY_ID` | Access Key ID |
| `BACKUP_S3_SECRET` | Secret Access Key |

La première copie part une minute après le redémarrage. Les administrateurs
reçoivent alors la notification « Sauvegarde en marche ».

## Remettre une sauvegarde en place

Ouvrir un terminal sur le serveur (`railway ssh`), puis :

```bash
node dist/backup/restore.js liste
node dist/backup/restore.js photos
node dist/backup/restore.js base base/2026-12-27T02-00-00.dump --oui
```

- `liste` ne change rien.
- `photos` remet seulement les fichiers absents du disque.
- `base` remet toute la base dans l'état de la copie. Les commandes passées depuis
  n'y seront plus, mais l'état d'avant est gardé à part, dans un schéma
  `avant_<date>`. En cas d'erreur, rien ne change.

Si la copie est plus ancienne que la dernière mise à jour du serveur, lancer
ensuite `npx prisma migrate deploy`.

Refaire un essai tous les trois mois, sur une base d'essai : une sauvegarde
jamais testée n'est pas sûre.
