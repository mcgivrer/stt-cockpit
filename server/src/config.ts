import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  packDir: string;
  webDir: string | null;
  corsOrigins: string[];
  sessionHours: number;
  enrollmentHours: number;
  heartbeatSeconds: number;
  /** Dépôts `file:///…` acceptés : serveur et runners sur la même machine (tests, poste unique). */
  allowFileRepos: boolean;
  /** Écoute réseau local en HTTPS (lot D) : port (0 = au choix du système), adresse, certificat et clé PEM. */
  lanPort: number | null;
  lanHost: string;
  tlsCert: string | null;
  tlsKey: string | null;
  version: string;
  /** Lot S5 : adresse des releases du runner (`<base>/runner-v<version>/manifest.json`), GitHub ou un miroir. */
  /** Derrière un proxy inverse : l'adresse du client vient de X-Forwarded-For (délai après échecs par adresse, RG_29_03). */
  trustProxy: boolean;
  /** RG_29_08 : clé maîtresse du coffre des secrets (STT_MASTER_KEY) ; sinon `master.key` dans le dossier des données. */
  masterKey: string | null;
  /** Adresse publique du cockpit (STT_PUBLIC_URL), pour l'adresse de retour du SSO ; sinon celle de la requête. */
  publicUrl: string | null;
  /** Adresses des fournisseurs SSO (STT_SSO_ENDPOINTS, JSON) : pour les tests, avec un fournisseur simulé. */
  ssoEndpoints: Record<string, Record<string, unknown>>;
  runnerReleasesUrl: string;
}

// Origines acceptées par défaut : le navigateur lui-même (même origine), le serveur de développement de Vite/Tauri,
// et les origines des webviews Tauri (tauri://localhost sous macOS et Linux, http(s)://tauri.localhost sous Windows et Android).
const DEFAULT_CORS = [
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'http://localhost:1420',
  'http://127.0.0.1:1420',
];

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const web = env.STT_WEB_DIR ?? join(repoRoot, 'web');
  const cfg: Config = {
    host: env.STT_HOST ?? '127.0.0.1',
    port: Number(env.STT_PORT ?? 7420),
    dataDir: resolve(env.STT_DATA_DIR ?? join(repoRoot, 'data')),
    packDir: resolve(env.STT_PACK_DIR ?? join(repoRoot, 'pack')),
    webDir: existsSync(web) ? resolve(web) : null,
    corsOrigins: env.STT_CORS_ORIGINS ? env.STT_CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_CORS,
    sessionHours: Number(env.STT_SESSION_HOURS ?? 12),
    enrollmentHours: Number(env.STT_ENROLLMENT_HOURS ?? 24),
    heartbeatSeconds: Number(env.STT_HEARTBEAT_S ?? 15),
    allowFileRepos: env.STT_ALLOW_FILE_REPOS === '1',
    lanPort: env.STT_LAN_PORT ? Number(env.STT_LAN_PORT) : null,
    lanHost: env.STT_LAN_HOST ?? '0.0.0.0',
    tlsCert: env.STT_TLS_CERT ?? null,
    tlsKey: env.STT_TLS_KEY ?? null,
    version: '0.1.0',
    runnerReleasesUrl: env.STT_RUNNER_RELEASES_URL ?? 'https://github.com/mcgivrer/stt-cockpit/releases/download',
    trustProxy: env.STT_TRUST_PROXY === '1',
    masterKey: env.STT_MASTER_KEY || null,
    publicUrl: env.STT_PUBLIC_URL ? env.STT_PUBLIC_URL.replace(/\/+$/, '') : null,
    ssoEndpoints: env.STT_SSO_ENDPOINTS ? (JSON.parse(env.STT_SSO_ENDPOINTS) as Record<string, Record<string, unknown>>) : {},
  };
  return { ...cfg, ...overrides };
}
