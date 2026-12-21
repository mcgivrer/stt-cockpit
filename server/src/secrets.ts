// Coffre des secrets gardés en base (RG_29_08) : chiffrés au repos en AES-256-GCM avec une clé maîtresse. La clé vient de
// STT_MASTER_KEY (32 octets en base64 ou en hexadécimal), sinon d'un fichier `master.key` créé au premier besoin dans le
// dossier des données (droits 0600) : une copie de la base seule ne livre aucun secret. Base en mémoire (tests) : une clé
// au hasard, le temps du processus.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PREFIX = 'v1:';

/** Clé de 32 octets lue en base64 ou en hexadécimal ; null si elle n'en a pas la forme. */
export function parseKey(text: string): Buffer | null {
  const t = text.trim();
  if (/^[0-9a-f]{64}$/i.test(t)) return Buffer.from(t, 'hex');
  const b = Buffer.from(t, 'base64');
  return b.length === 32 ? b : null;
}

export class Vault {
  private key: Buffer;
  /** D'où vient la clé : variable d'environnement, fichier du dossier des données, ou clé du processus. */
  readonly source: 'env' | 'file' | 'memory';

  constructor(dataDir: string, envKey: string | null | undefined) {
    if (envKey) {
      const k = parseKey(envKey);
      if (!k) throw new Error('STT_MASTER_KEY : 32 octets attendus, en base64 ou en hexadécimal (openssl rand -base64 32).');
      this.key = k;
      this.source = 'env';
    } else if (dataDir === ':memory:') {
      this.key = randomBytes(32);
      this.source = 'memory';
    } else {
      const file = join(dataDir, 'master.key');
      if (existsSync(file)) {
        const k = parseKey(readFileSync(file, 'utf8'));
        if (!k) throw new Error(`${file} : clé maîtresse illisible (32 octets en base64 attendus).`);
        this.key = k;
      } else {
        mkdirSync(dataDir, { recursive: true });
        this.key = randomBytes(32);
        writeFileSync(file, `${this.key.toString('base64')}\n`, { mode: 0o600 });
        try {
          chmodSync(file, 0o600);
        } catch {
          /* Windows : droits gérés autrement */
        }
      }
      this.source = 'file';
    }
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  /** Le secret en clair, ou null s'il a été scellé avec une autre clé (base restaurée sans sa clé) ou abîmé. */
  open(sealed: string | null | undefined): string | null {
    if (!sealed || !sealed.startsWith(PREFIX)) return null;
    try {
      const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64');
      const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
