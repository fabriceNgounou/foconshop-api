import { AwsClient } from 'aws4fetch';
import { createHash } from 'crypto';

export interface StoredFile {
  key: string;
  size: number;
}

const VARIABLES = [
  'BACKUP_S3_ENDPOINT',
  'BACKUP_S3_BUCKET',
  'BACKUP_S3_KEY_ID',
  'BACKUP_S3_SECRET',
] as const;

const xml = (text: string) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');

const tag = (text: string, name: string) =>
  new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1];

/** Espace de copie extérieur (Cloudflare R2, ou tout service compatible S3). */
export class BackupStorage {
  private constructor(
    private readonly base: string,
    private readonly client: AwsClient,
  ) {}

  /** Null tant qu'aucun réglage n'est posé ; erreur s'il en manque une partie. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): BackupStorage | null {
    const missing = VARIABLES.filter((name) => !env[name]?.trim());
    if (missing.length === VARIABLES.length) return null;
    if (missing.length) {
      throw new Error(`Réglage manquant : ${missing.join(', ')}`);
    }
    const [endpoint, bucket, accessKeyId, secretAccessKey] = VARIABLES.map(
      (name) => env[name]!.trim(),
    );
    return new BackupStorage(
      // Cloudflare affiche parfois l'adresse avec le nom de l'espace au bout.
      `${new URL(endpoint).origin}/${bucket}`,
      new AwsClient({
        accessKeyId,
        secretAccessKey,
        service: 's3',
        region: 'auto',
        retries: 4,
      }),
    );
  }

  private async send(path: string, init: RequestInit = {}) {
    const response = await this.client.fetch(`${this.base}${path}`, {
      ...init,
      signal: AbortSignal.timeout(5 * 60 * 1000),
    });
    if (!response.ok) {
      const code = tag(await response.text(), 'Code');
      throw new Error(
        `Espace de copie : réponse ${response.status}${code ? ` (${code})` : ''}`,
      );
    }
    return response;
  }

  private path(key: string) {
    return `/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  async list(prefix: string): Promise<StoredFile[]> {
    const files: StoredFile[] = [];
    let token: string | undefined;
    do {
      const query = new URLSearchParams({ 'list-type': '2', prefix });
      if (token) query.set('continuation-token', token);
      const body = await (await this.send(`?${query}`)).text();
      for (const [, item] of body.matchAll(
        /<Contents>([\s\S]*?)<\/Contents>/g,
      )) {
        files.push({
          key: xml(tag(item, 'Key') ?? ''),
          size: Number(tag(item, 'Size')),
        });
      }
      token =
        tag(body, 'IsTruncated') === 'true'
          ? xml(tag(body, 'NextContinuationToken') ?? '')
          : undefined;
    } while (token);
    return files;
  }

  /** L'empreinte est vérifiée à l'arrivée : un envoi abîmé est refusé. */
  async put(key: string, body: Buffer) {
    await this.send(this.path(key), {
      method: 'PUT',
      body: new Uint8Array(body),
      headers: {
        'X-Amz-Content-Sha256': createHash('sha256').update(body).digest('hex'),
      },
    });
  }

  async get(key: string) {
    return Buffer.from(await (await this.send(this.path(key))).arrayBuffer());
  }

  async remove(key: string) {
    await this.send(this.path(key), { method: 'DELETE' });
  }
}
