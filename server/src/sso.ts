// SSO Google et GitHub (RG_29_06 à RG_29_09, écrans 01 et 16). Google : OpenID Connect, flux code avec PKCE, nonce et
// state ; GitHub : OAuth 2.0, flux code avec state, e-mail principal vérifié, organisations autorisées (read:org).
//
// Le navigateur part chez le fournisseur avec l'adresse que donne `start`, revient sur `callback` (côté serveur), qui
// échange le code, vérifie l'identité, retrouve ou crée le compte, puis renvoie le navigateur sur `#sso/<code>`. Ce code
// à usage unique s'échange contre le résultat (session, second facteur attendu, ou refus motivé) : aucun jeton de
// session ne passe dans une adresse. Les secrets client sont scellés par le coffre (RG_29_08) et jamais réaffichés.
import { createHash, randomBytes } from 'node:crypto';
import type { Role } from './auth.ts';
import { type Db, now } from './db.ts';
import { Problem } from './projects.ts';
import type { Vault } from './secrets.ts';

export type Provider = 'google' | 'github';
export const PROVIDERS: Provider[] = ['google', 'github'];
export const PROVIDER_NAME: Record<Provider, string> = { google: 'Google', github: 'GitHub' };

/** Adresses des fournisseurs ; remplaçables (STT_SSO_ENDPOINTS) pour les tests, avec un fournisseur simulé. */
export interface Endpoints {
  google: { auth: string; token: string; issuers: string[] };
  github: { auth: string; token: string; api: string };
}
export const DEFAULT_ENDPOINTS: Endpoints = {
  google: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', issuers: ['https://accounts.google.com', 'accounts.google.com'] },
  github: { auth: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', api: 'https://api.github.com' },
};

interface ProviderConfig { enabled: boolean; client_id: string; secret: string | null; domains: string[]; orgs: string[]; tested: string | null }
export interface SsoConfig { google: ProviderConfig; github: ProviderConfig; password_users: boolean; auto_create: boolean; default_role: Role }

/** Ce qu'un fournisseur a vérifié du compte. */
export interface Identity { provider: Provider; subject: string; email: string; name: string }

const STATE_MS = 10 * 60_000;
const RESULT_MS = 2 * 60_000;
const ROLES: Role[] = ['user', 'superviseur', 'admin'];
const b64url = (b: Buffer) => b.toString('base64url');
const blank = (): ProviderConfig => ({ enabled: false, client_id: '', secret: null, domains: [], orgs: [], tested: null });

interface Pending { provider: Provider; mode: 'login' | 'test'; userId: string | null; verifier: string; nonce: string; redirect: string; origin: string; expires: number }

export class Sso {
  private db: Db;
  private vault: Vault;
  endpoints: Endpoints;
  private states = new Map<string, Pending>();
  private results = new Map<string, { value: unknown; expires: number }>();

  constructor(db: Db, vault: Vault, endpoints: Partial<Endpoints> = {}) {
    this.db = db;
    this.vault = vault;
    this.endpoints = { google: { ...DEFAULT_ENDPOINTS.google, ...endpoints.google }, github: { ...DEFAULT_ENDPOINTS.github, ...endpoints.github } };
  }

  // ---- réglages (écran 16) ----------------------------------------------------------------------------------------------

  config(): SsoConfig {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = 'sso'").get() as { value: string } | undefined;
    const c = r ? (JSON.parse(r.value) as Partial<SsoConfig>) : {};
    return {
      google: { ...blank(), ...c.google },
      github: { ...blank(), ...c.github },
      password_users: c.password_users ?? true,
      auto_create: c.auto_create ?? false,
      default_role: c.default_role ?? 'user',
    };
  }

  private save(c: SsoConfig): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('sso', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(c));
  }

  /** Empreinte de ce qu'un test de connexion valide : identifiant client et secret. */
  private fingerprint(p: ProviderConfig): string {
    return createHash('sha256').update(`${p.client_id}\u0000${this.vault.open(p.secret) ?? ''}`).digest('hex').slice(0, 16);
  }

  /** Ce que l'admin voit : jamais le secret, seulement qu'il est défini (RG_16_16). */
  view(origin: string) {
    const c = this.config();
    const one = (p: Provider) => {
      const x = c[p];
      return { enabled: x.enabled, client_id: x.client_id, secret_set: !!x.secret, domains: x.domains, orgs: x.orgs, tested: !!x.tested && x.tested === this.fingerprint(x), redirect_uri: `${origin}/api/v1/auth/sso/${p}/callback` };
    };
    return { google: one('google'), github: one('github'), password_users: c.password_users, auto_create: c.auto_create, default_role: c.default_role };
  }

  /** Moyens de connexion ouverts, pour l'écran de connexion (sans rien révéler d'autre). */
  publicView() {
    const c = this.config();
    return { google: c.google.enabled, github: c.github.enabled, password_users: c.password_users };
  }

  update(patch: {
    google?: Partial<{ enabled: boolean; client_id: string; secret: string; domains: string[] }>;
    github?: Partial<{ enabled: boolean; client_id: string; secret: string; orgs: string[] }>;
    password_users?: boolean; auto_create?: boolean; default_role?: string;
  }): SsoConfig {
    const c = this.config();
    for (const p of PROVIDERS) {
      const q = patch[p] as Record<string, unknown> | undefined;
      if (!q) continue;
      const x = c[p];
      if (q.client_id !== undefined) {
        const id = String(q.client_id).trim();
        if (id.length > 200 || /\s/.test(id)) throw new Problem(400, 'invalid', `${PROVIDER_NAME[p]} : identifiant client invalide.`);
        if (id !== x.client_id) Object.assign(x, { client_id: id, tested: null, enabled: false });
      }
      if (q.secret !== undefined && String(q.secret) !== '') {
        const sec = String(q.secret).trim();
        if (sec.length > 400) throw new Problem(400, 'invalid', `${PROVIDER_NAME[p]} : secret trop long.`);
        Object.assign(x, { secret: this.vault.seal(sec), tested: null, enabled: false });
      }
      const list = (v: unknown, re: RegExp, what: string) => {
        if (!Array.isArray(v) || v.length > 50) throw new Problem(400, 'invalid', `${what} : une liste (50 au plus).`);
        const out = [...new Set(v.map((s) => String(s).trim().toLowerCase()).filter(Boolean))];
        const bad = out.find((s) => !re.test(s));
        if (bad) throw new Problem(400, 'invalid', `${what} : « ${bad} » n’est pas valable.`);
        return out;
      };
      if (p === 'google' && q.domains !== undefined) x.domains = list(q.domains, /^[a-z0-9.-]+\.[a-z]{2,}$/, 'Domaines autorisés');
      if (p === 'github' && q.orgs !== undefined) x.orgs = list(q.orgs, /^[a-z0-9](?:[a-z0-9-]{0,38})$/, 'Organisations autorisées');
      if (q.enabled !== undefined) {
        if (typeof q.enabled !== 'boolean') throw new Problem(400, 'invalid', 'enabled : vrai ou faux.');
        if (q.enabled) {
          if (!x.client_id || !x.secret) throw new Problem(409, 'not_configured', `${PROVIDER_NAME[p]} : identifiant client et secret d’abord.`);
          // RG_16_16 : un test de connexion réussi, avec cet identifiant et ce secret, avant l'activation.
          if (x.tested !== this.fingerprint(x)) throw new Problem(409, 'not_tested', `${PROVIDER_NAME[p]} : teste d’abord la connexion avec ces réglages.`);
        }
        x.enabled = q.enabled;
      }
    }
    if (patch.auto_create !== undefined) {
      if (typeof patch.auto_create !== 'boolean') throw new Problem(400, 'invalid', 'auto_create : vrai ou faux.');
      c.auto_create = patch.auto_create;
    }
    if (patch.default_role !== undefined) {
      if (!ROLES.includes(patch.default_role as Role)) throw new Problem(400, 'invalid', 'Rôle par défaut : user, superviseur ou admin.');
      c.default_role = patch.default_role as Role;
    }
    const anySso = c.google.enabled || c.github.enabled;
    if (patch.password_users !== undefined) {
      if (typeof patch.password_users !== 'boolean') throw new Problem(400, 'invalid', 'password_users : vrai ou faux.');
      // RG_16_14 : impossible de couper le mot de passe sans SSO actif.
      if (!patch.password_users && !anySso) throw new Problem(409, 'no_sso', 'Active d’abord Google ou GitHub : sinon personne ne pourrait plus se connecter.');
      c.password_users = patch.password_users;
    }
    // Le dernier SSO coupé rouvre le mot de passe à tous.
    if (!anySso) c.password_users = true;
    this.save(c);
    return c;
  }

  // ---- aller : vers le fournisseur ------------------------------------------------------------------------------------------

  start(p: Provider, mode: 'login' | 'test', userId: string | null, origin: string): { url: string } {
    const x = this.config()[p];
    if (mode === 'login' && !x.enabled) throw new Problem(409, 'disabled', `La connexion ${PROVIDER_NAME[p]} n’est pas activée.`);
    if (!x.client_id || !x.secret) throw new Problem(409, 'not_configured', `${PROVIDER_NAME[p]} : identifiant client et secret d’abord.`);
    const t = now();
    for (const [k, s] of this.states) if (s.expires < t) this.states.delete(k);
    const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(32)), nonce = b64url(randomBytes(16));
    const redirect = `${origin}/api/v1/auth/sso/${p}/callback`;
    this.states.set(state, { provider: p, mode, userId, verifier, nonce, redirect, origin, expires: t + STATE_MS });
    const q = new URLSearchParams();
    if (p === 'google') {
      q.set('client_id', x.client_id);
      q.set('redirect_uri', redirect);
      q.set('response_type', 'code');
      q.set('scope', 'openid email profile');
      q.set('state', state);
      q.set('nonce', nonce);
      q.set('code_challenge', b64url(createHash('sha256').update(verifier).digest()));
      q.set('code_challenge_method', 'S256');
      q.set('prompt', 'select_account');
      if (x.domains.length === 1) q.set('hd', x.domains[0]);
      return { url: `${this.endpoints.google.auth}?${q}` };
    }
    q.set('client_id', x.client_id);
    q.set('redirect_uri', redirect);
    q.set('scope', x.orgs.length ? 'read:user user:email read:org' : 'read:user user:email');
    q.set('state', state);
    q.set('allow_signup', 'false');
    return { url: `${this.endpoints.github.auth}?${q}` };
  }

  // ---- retour : l'identité vérifiée -----------------------------------------------------------------------------------------

  /** Le state du retour, à usage unique ; null s'il est inconnu, expiré, ou d'un autre fournisseur. */
  takeState(p: Provider, state: string): Pending | null {
    const s = this.states.get(String(state));
    this.states.delete(String(state));
    return s && s.provider === p && s.expires >= now() ? s : null;
  }

  /** Échange le code et vérifie l'identité ; une erreur dit pourquoi elle est refusée. */
  async identity(st: Pending, code: string): Promise<Identity> {
    const x = this.config()[st.provider];
    const secret = this.vault.open(x.secret);
    if (!secret) throw new Problem(409, 'not_configured', `${PROVIDER_NAME[st.provider]} : secret illisible (clé maîtresse changée ?) : saisis-le à nouveau.`);
    return st.provider === 'google' ? this.google(st, code, x, secret) : this.github(st, code, x, secret);
  }

  private async post(url: string, form: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await fetch(url, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || j.error) throw new Problem(502, 'provider', `Le fournisseur a refusé l’échange du code (${String(j.error_description ?? j.error ?? res.status)}).`);
    return j;
  }

  private async google(st: Pending, code: string, x: ProviderConfig, secret: string): Promise<Identity> {
    const j = await this.post(this.endpoints.google.token, {
      grant_type: 'authorization_code', code, redirect_uri: st.redirect, client_id: x.client_id, client_secret: secret, code_verifier: st.verifier,
    });
    // Jeton d'identité reçu directement du point d'échange, en TLS : OpenID Connect Core 3.1.3.7 (6) admet la validation
    // du serveur TLS à la place de la signature. Émetteur, audience, expiration et nonce sont vérifiés.
    const parts = String(j.id_token ?? '').split('.');
    if (parts.length !== 3) throw new Problem(502, 'provider', 'Google n’a pas renvoyé de jeton d’identité.');
    let c: Record<string, unknown>;
    try {
      c = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw new Problem(502, 'provider', 'Jeton d’identité illisible.');
    }
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (!this.endpoints.google.issuers.includes(String(c.iss))) throw new Problem(401, 'sso_refused', 'Jeton d’identité d’un autre émetteur.');
    if (!aud.includes(x.client_id)) throw new Problem(401, 'sso_refused', 'Jeton d’identité destiné à une autre application.');
    if (typeof c.exp !== 'number' || c.exp * 1000 < now()) throw new Problem(401, 'sso_refused', 'Jeton d’identité expiré.');
    if (c.nonce !== st.nonce) throw new Problem(401, 'sso_refused', 'Nonce invalide : recommence la connexion.');
    // RG_01_12 : e-mail vérifié exigé ; RG_16_17 : domaine contrôlé par la claim hd.
    if (c.email_verified !== true || typeof c.email !== 'string') throw new Problem(401, 'sso_refused', 'Ce compte Google n’a pas d’adresse e-mail vérifiée.');
    if (x.domains.length && !x.domains.includes(String(c.hd ?? '').toLowerCase())) {
      throw new Problem(401, 'sso_refused', `Compte Google hors des domaines autorisés (${x.domains.join(', ')}).`);
    }
    return { provider: 'google', subject: String(c.sub), email: c.email.toLowerCase(), name: String(c.name ?? '').trim() || c.email.split('@')[0] };
  }

  private async github(st: Pending, code: string, x: ProviderConfig, secret: string): Promise<Identity> {
    const j = await this.post(this.endpoints.github.token, { code, redirect_uri: st.redirect, client_id: x.client_id, client_secret: secret });
    const token = String(j.access_token ?? '');
    if (!token) throw new Problem(502, 'provider', 'GitHub n’a pas renvoyé de jeton d’accès.');
    const get = async (path: string) => {
      const res = await fetch(`${this.endpoints.github.api}${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'stt-cockpit' } });
      if (!res.ok) throw new Problem(502, 'provider', `GitHub a refusé ${path} (${res.status}).`);
      return res.json() as Promise<unknown>;
    };
    const user = (await get('/user')) as { id?: number; login?: string; name?: string | null };
    if (!user.id) throw new Problem(502, 'provider', 'Compte GitHub illisible.');
    // RG_01_14 : e-mail principal vérifié, via /user/emails.
    const emails = (await get('/user/emails')) as Array<{ email: string; primary: boolean; verified: boolean }>;
    const primary = Array.isArray(emails) ? emails.find((e) => e.primary && e.verified) : undefined;
    if (!primary) throw new Problem(401, 'sso_refused', 'Ce compte GitHub n’a pas d’adresse principale vérifiée.');
    // RG_16_21 : appartenance à une organisation autorisée, vérifiée à chaque connexion (portée read:org).
    if (x.orgs.length) {
      const ms = (await get('/user/memberships/orgs?state=active&per_page=100')) as Array<{ organization?: { login?: string } }>;
      const mine = (Array.isArray(ms) ? ms : []).map((m) => String(m.organization?.login ?? '').toLowerCase());
      if (!x.orgs.some((o) => mine.includes(o))) throw new Problem(401, 'sso_refused', `Compte GitHub hors des organisations autorisées (${x.orgs.join(', ')}).`);
    }
    return { provider: 'github', subject: String(user.id), email: primary.email.toLowerCase(), name: String(user.name ?? '').trim() || String(user.login ?? primary.email.split('@')[0]) };
  }

  /** Un test réussi valide ces réglages (RG_16_16). */
  markTested(p: Provider): void {
    const c = this.config();
    c[p].tested = this.fingerprint(c[p]);
    this.save(c);
  }

  // ---- comptes liés --------------------------------------------------------------------------------------------------------

  linkedUser(i: Identity): string | null {
    return (this.db.prepare('SELECT user_id FROM user_identities WHERE provider = ? AND subject = ?').get(i.provider, i.subject) as { user_id: string } | undefined)?.user_id ?? null;
  }

  link(userId: string, i: Identity): void {
    this.db
      .prepare('INSERT INTO user_identities (provider, subject, user_id, email, created_at, last_login_at) VALUES (?,?,?,?,?,?) ON CONFLICT(provider, subject) DO UPDATE SET email = excluded.email, last_login_at = excluded.last_login_at')
      .run(i.provider, i.subject, userId, i.email, now(), now());
  }

  identitiesOf(userId: string): Array<{ provider: Provider; email: string; created_at: number; last_login_at: number | null }> {
    return this.db.prepare('SELECT provider, email, created_at, last_login_at FROM user_identities WHERE user_id = ? ORDER BY provider').all(userId) as never;
  }

  // ---- résultat du retour, contre un code à usage unique --------------------------------------------------------------------

  keep(value: unknown): string {
    const t = now();
    for (const [k, r] of this.results) if (r.expires < t) this.results.delete(k);
    const code = b64url(randomBytes(24));
    this.results.set(code, { value, expires: t + RESULT_MS });
    return code;
  }

  take(code: string): unknown | null {
    const r = this.results.get(String(code));
    this.results.delete(String(code));
    return r && r.expires >= now() ? r.value : null;
  }
}
