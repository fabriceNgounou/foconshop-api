import { spawn } from 'child_process';

/** Copies gardées dans la même base : inutile de les copier encore. */
const KEPT_ASIDE = ['copie_*', 'avant_*'];

/**
 * Réglages de connexion pour les outils Postgres. Le mot de passe passe par
 * l'environnement : il n'apparaît ni dans la commande ni dans une erreur.
 */
function connection() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  const ssl = url.searchParams.get('sslmode');
  return {
    PATH: process.env.PATH,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGCONNECT_TIMEOUT: '30',
    ...(ssl && { PGSSLMODE: ssl }),
  };
}

function run(command: string, args: string[], input?: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, {
      env: connection() as unknown as NodeJS.ProcessEnv,
      timeout: 10 * 60 * 1000,
    });
    const output: Buffer[] = [];
    let problem = '';
    child.stdout.on('data', (part: Buffer) => output.push(part));
    child.stderr.on('data', (part: Buffer) => {
      problem = (problem + part.toString()).slice(-1000);
    });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve(Buffer.concat(output))
        : reject(new Error(`${command} a échoué : ${problem.trim()}`)),
    );
    // Une commande qui s'arrête avant d'avoir tout lu est signalée par « close ».
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

/** Copie de toute la base, relue pour s'assurer qu'elle contient des tables. */
export async function dumpDatabase() {
  const dump = await run('pg_dump', [
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    ...KEPT_ASIDE.map((name) => `--exclude-schema=${name}`),
  ]);
  const content = (await run('pg_restore', ['--list'], dump)).toString();
  if (!content.includes('TABLE DATA public Product ')) {
    throw new Error('La copie de la base est incomplète');
  }
  return dump;
}

/**
 * Remet la base dans l'état de la copie, d'un seul coup : si quelque chose
 * échoue, rien ne change. L'état actuel est gardé à part, sous le nom rendu.
 */
export async function restoreDatabase(dump: Buffer, now = new Date()) {
  const aside = `avant_${now.toISOString().replace(/\D/g, '').slice(0, 14)}`;
  const sql = await run('pg_restore', ['--no-owner', '--file=-'], dump);
  await run(
    'psql',
    ['--quiet', '--no-psqlrc', '--single-transaction', '-v', 'ON_ERROR_STOP=1'],
    Buffer.concat([
      Buffer.from(
        `ALTER SCHEMA public RENAME TO ${aside}; CREATE SCHEMA public;\n`,
      ),
      sql,
    ]),
  );
  return aside;
}
