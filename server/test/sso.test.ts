// SSO Google et GitHub (RG_29_06 à RG_29_09, RG_01_11 à RG_01_14, RG_16_13 à RG_16_26) avec des fournisseurs simulés :
// réglages et secret scellé, test avant activation, PKCE, nonce et state, e-mail vérifié, domaines et organisations,
// invitation, liaison à un compte existant, création automatique, second facteur après le SSO, mot de passe coupé.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { hotp, stepAt } from '../src/totp.ts';
import { client, PWD } from './helpers.ts';

/** Fournisseur simulé : Google (jeton et id_token) et GitHub (jeton, /user, /user/emails, appartenances). */
class FakeIdp {
  server: Server;
  base = '';
  codes = new Map<string, { kind: 'google' | 'github'; claims?: Record<string, unknown>; challenge?: string; user?: Record<string, unknown>; emails?: unknown[]; orgs?: string[] }>();
  tokens = new Map<string, { user: Record<string, unknown>; emails: unknown[]; orgs: string[] }>();
  seen: Array<Record<string, string>> = [];
  constructor() {
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      let body = '';
      for await (const c of req) body += c;
      const form = Object.fromEntries(new URLSearchParams(body));
      const json = (code: number, o: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (url.pathname === '/google/token') {
        this.seen.push(form);
        const c = this.codes.get(form.code);
        this.codes.delete(form.code);
        if (!c || c.kind !== 'google' || form.client_secret !== 'secret-g' || form.client_id !== 'client-g') return json(400, { error: 'invalid_grant' });
        // PKCE : le vérificateur doit correspondre au défi de l'aller.
        if (createHash('sha256').update(form.code_verifier).digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE' });
        const payload = Buffer.from(JSON.stringify(c.claims)).toString('base64url');
        return json(200, { access_token: 'at', id_token: `eyJhbGciOiJSUzI1NiJ9.${payload}.signature` });
      }
      if (url.pathname === '/github/token') {
        const c = this.codes.get(form.code);
        this.codes.delete(form.code);
        if (!c || c.kind !== 'github' || form.client_secret !== 'secret-h') return json(200, { error: 'bad_verification_code' });
        const t = `gho_${Math.random().toString(36).slice(2)}`;
        this.tokens.set(t, { user: c.user!, emails: c.emails!, orgs: c.orgs ?? [] });
        return json(200, { access_token: t, token_type: 'bearer' });
      }
      const t = this.tokens.get(String(req.headers.authorization ?? '').replace('Bearer ', ''));
      if (!t) return json(401, { message: 'Bad credentials' });
      if (url.pathname === '/github/api/user') return json(200, t.user);
      if (url.pathname === '/github/api/user/emails') return json(200, t.emails);
      if (url.pathname === '/github/api/user/memberships/orgs') return json(200, t.orgs.map((o) => ({ state: 'active', organization: { login: o } })));
      json(404, {});
    });
  }
  async listen() {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', () => r()));
    this.base = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
}

const idp = new FakeIdp();
let app: App;
let api: ReturnType<typeof client>;
let base = '';
const tok: Record<string, string> = {};

/** Un aller-retour complet : start, consentement simulé, retour sur le serveur, échange du code. */
async function sso(provider: 'google' | 'github', identity: Record<string, unknown>, o: { token?: string; mode?: string; tamper?: (q: URLSearchParams) => void } = {}) {
  const start = await api(`/api/v1/auth/sso/${provider}/start`, { token: o.token, body: { mode: o.mode ?? 'login' } });
  if (start.status !== 200) return { start };
  const q = new URL(start.json.url).searchParams;
  const code = `code-${Math.random().toString(36).slice(2)}`;
  if (provider === 'google') {
    idp.codes.set(code, { kind: 'google', challenge: q.get('code_challenge')!, claims: { iss: 'https://accounts.google.com', aud: 'client-g', exp: Math.floor(Date.now() / 1000) + 600, nonce: q.get('nonce'), email_verified: true, ...identity } });
  } else {
    idp.codes.set(code, { kind: 'github', user: identity.user as Record<string, unknown>, emails: identity.emails as unknown[], orgs: identity.orgs as string[] });
  }
  const back = new URLSearchParams({ code, state: q.get('state')! });
  o.tamper?.(back);
  const cb = await fetch(`${base}/api/v1/auth/sso/${provider}/callback?${back}`, { redirect: 'manual' });
  const loc = cb.headers.get('location') ?? '';
  const m = /\/#sso\/([\w-]+)$/.exec(loc);
  const result = m ? (await api('/api/v1/auth/sso/exchange', { body: { code: m[1] } })).json : null;
  return { start, q, loc, result, code: m?.[1] };
}
const google = (email: string, extra: Record<string, unknown> = {}) => ({ sub: `g-${email}`, email, name: email.split('@')[0], ...extra });
const audit = async (action: string) => (await api(`/api/v1/audit?action=${action}`, { token: tok.admin })).json.entries;

describe('SSO Google et GitHub', () => {
  before(async () => {
    await idp.listen();
    app = await buildApp({
      dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1',
      ssoEndpoints: { google: { auth: `${idp.base}/google/auth`, token: `${idp.base}/google/token` }, github: { auth: `${idp.base}/github/auth`, token: `${idp.base}/github/token`, api: `${idp.base}/github/api` } },
    });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
    api = client(base);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Alice Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    await api('/api/v1/users', { token: tok.admin, body: { email: 'ana@exemple.fr', name: 'Ana Lopez', role: 'user', password: PWD } });
  });
  after(async () => {
    await app.close();
    idp.server.close();
  });

  it('RG_16_16 : réglages admin ; secret scellé, jamais réaffiché ; activation après un test réussi seulement', async () => {
    assert.deepEqual((await api('/api/v1/info')).json.sso, { google: false, github: false, password_users: true });
    assert.equal((await api('/api/v1/auth/sso/google/start', { body: {} })).json.error, 'disabled');
    assert.equal((await api('/api/v1/settings/sso', { token: (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token })).status, 403);
    let r = await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { client_id: 'client-g', secret: 'secret-g', domains: ['Exemple.fr'] } } });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.sso.google.secret_set, r.json.sso.google.tested, r.json.sso.google.enabled, r.json.sso.google.domains], [true, false, false, ['exemple.fr']]);
    assert.match(r.json.sso.google.redirect_uri, /\/api\/v1\/auth\/sso\/google\/callback$/);
    assert.ok(!JSON.stringify(r.json).includes('secret-g'), 'le secret n’est jamais renvoyé');
    const stored = (app.db.prepare("SELECT value FROM settings WHERE key = 'sso'").get() as { value: string }).value;
    assert.ok(!stored.includes('secret-g') && /"secret":"v1:/.test(stored), 'secret scellé en base');
    assert.equal((await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { enabled: true } } })).json.error, 'not_tested');
    assert.equal((await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { password_users: false } })).json.error, 'no_sso', 'RG_16_14');
    assert.equal((await api('/api/v1/auth/sso/google/start', { body: { mode: 'test' } })).status, 401, 'le test est réservé aux admins');
    // Test de connexion : le compte Google de l'admin, sans connexion ni liaison.
    const t = await sso('google', google('alice@exemple.fr', { hd: 'exemple.fr' }), { token: tok.admin, mode: 'test' });
    assert.deepEqual([t.result.kind, t.result.email], ['test', 'alice@exemple.fr']);
    assert.equal(t.result.token, undefined);
    r = await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { enabled: true } } });
    assert.deepEqual([r.json.sso.google.tested, r.json.sso.google.enabled], [true, true]);
    assert.deepEqual((await api('/api/v1/info')).json.sso, { google: true, github: false, password_users: true });
    // Un autre secret : le test est à refaire, et Google se coupe.
    r = await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { secret: 'autre' } } });
    assert.deepEqual([r.json.sso.google.tested, r.json.sso.google.enabled], [false, false]);
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { secret: 'secret-g' } } });
    await sso('google', google('alice@exemple.fr', { hd: 'exemple.fr' }), { token: tok.admin, mode: 'test' });
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { enabled: true } } });
    const log = await audit('reglages.sso');
    assert.ok(log.length >= 3 && !JSON.stringify(log).includes('secret-g') && log.some((e: any) => /^définie · /.test(e.after?.google_cle ?? '')));
    assert.equal((await audit('reglages.sso_teste')).length, 2);
  });

  it('RG_01_12 : PKCE, nonce, state à usage unique, e-mail vérifié, domaine (hd)', async () => {
    const pk = await sso('google', google('ana@exemple.fr', { hd: 'exemple.fr' }));
    assert.equal(pk.q!.get('code_challenge_method'), 'S256');
    assert.equal(pk.q!.get('hd'), 'exemple.fr', 'un seul domaine : indice hd');
    assert.ok(idp.seen.at(-1)!.code_verifier, 'le vérificateur PKCE part à l’échange');
    assert.equal(pk.result.kind, 'session');
    const reused = await fetch(`${base}/api/v1/auth/sso/google/callback?code=x&state=${pk.q!.get('state')}`, { redirect: 'manual' });
    const again = (await api('/api/v1/auth/sso/exchange', { body: { code: /#sso\/([\w-]+)$/.exec(reused.headers.get('location')!)![1] } })).json;
    assert.deepEqual([again.kind, again.message], ['error', 'Retour inattendu ou expiré : recommence la connexion.'], 'state déjà utilisé');
    assert.equal((await api('/api/v1/auth/sso/exchange', { body: { code: pk.code } })).status, 410, 'le code du retour ne sert qu’une fois');
    const nonce = await sso('google', { ...google('ana@exemple.fr', { hd: 'exemple.fr' }), nonce: 'autre' });
    assert.match(nonce.result.message, /Nonce invalide/);
    const unverified = await sso('google', google('ana@exemple.fr', { hd: 'exemple.fr', email_verified: false }));
    assert.match(unverified.result.message, /pas d’adresse e-mail vérifiée/);
    const hd = await sso('google', google('ana@gmail.com'));
    assert.match(hd.result.message, /hors des domaines autorisés/);
    const aud = await sso('google', google('ana@exemple.fr', { hd: 'exemple.fr', aud: 'une-autre-appli' }));
    assert.match(aud.result.message, /autre application/);
    const cancelled = await sso('google', google('ana@exemple.fr'), { tamper: (q) => { q.delete('code'); q.set('error', 'access_denied'); } });
    assert.equal(cancelled.result.message, 'Connexion annulée chez le fournisseur.');
  });

  it('RG_29_06, RG_17_17 : compte existant lié à la connexion ; invitation ; refus sans compte ; création automatique', async () => {
    // Ana a déjà un compte : Google lui est lié, avec audit.
    const ana = await sso('google', google('ana@exemple.fr', { hd: 'exemple.fr' }));
    assert.equal(ana.result.kind, 'session');
    const me = (await api('/api/v1/auth/me', { token: ana.result.token })).json.user;
    assert.deepEqual([me.email, me.identities.map((i: any) => i.provider)], ['ana@exemple.fr', ['google']]);
    assert.equal((await audit('compte.sso_lie')).filter((e: any) => e.target_label === 'Ana Lopez').length, 1, 'liée une seule fois');
    // Sans compte ni invitation : refusé.
    const nobody = await sso('google', google('zoe@exemple.fr', { hd: 'exemple.fr' }));
    assert.deepEqual([nobody.result.kind, nobody.result.message], ['error', 'Pas de compte pour zoe@exemple.fr : demande une invitation à un admin.']);
    // Invitée : le compte est créé au rôle de l'invitation, sans mot de passe.
    await api('/api/v1/invitations', { token: tok.admin, body: { email: 'zoe@exemple.fr', role: 'superviseur' } });
    const zoe = await sso('google', google('zoe@exemple.fr', { hd: 'exemple.fr', name: 'Zoé Martin' }));
    assert.deepEqual([zoe.result.kind, zoe.result.how, zoe.result.user.role, zoe.result.user.name], ['session', 'invitation', 'superviseur', 'Zoé Martin']);
    const users = (await api('/api/v1/users', { token: tok.admin })).json.users;
    const z = users.find((u: any) => u.email === 'zoe@exemple.fr');
    assert.deepEqual([z.has_password, z.sso], [false, ['google']], 'RG_16_06 : moyens du compte');
    assert.equal((await api('/api/v1/invitations', { token: tok.admin })).json.invitations.length, 0, 'invitation consommée');
    assert.match((await audit('invitation.acceptee'))[0].note, /par Google$/);
    // Création automatique, au rôle par défaut.
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { auto_create: true, default_role: 'superviseur' } });
    const leo = await sso('google', google('leo@exemple.fr', { hd: 'exemple.fr', name: 'Léo' }));
    assert.deepEqual([leo.result.how, leo.result.user.role], ['creation', 'superviseur']);
    assert.match((await audit('compte.cree'))[0].note, /création automatique par Google/);
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { auto_create: false, default_role: 'user' } });
    // Compte suspendu : refusé.
    await api(`/api/v1/users/${leo.result.user.id}`, { method: 'PATCH', token: tok.admin, body: { status: 'suspendu' } });
    assert.match((await sso('google', google('leo@exemple.fr', { hd: 'exemple.fr' }))).result.message, /suspendu/);
  });

  it('RG_01_14, RG_16_21 : GitHub, e-mail principal vérifié et organisation autorisée vérifiée à chaque connexion', async () => {
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { github: { client_id: 'client-h', secret: 'secret-h', orgs: ['mcgivrer'] } } });
    const ghAna = { user: { id: 4242, login: 'ana-l', name: 'Ana Lopez' }, emails: [{ email: 'ana@exemple.fr', primary: true, verified: true }], orgs: ['McGivrer'] };
    const t = await sso('github', ghAna, { token: tok.admin, mode: 'test' });
    assert.equal(t.result.kind, 'test');
    assert.equal(t.q!.get('scope'), 'read:user user:email read:org', 'RG_16_22 : read:org demandé');
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { github: { enabled: true } } });
    const ok = await sso('github', ghAna);
    assert.deepEqual([ok.result.kind, ok.result.user.email], ['session', 'ana@exemple.fr']);
    const outside = await sso('github', { ...ghAna, orgs: ['autre'] });
    assert.match(outside.result.message, /hors des organisations autorisées \(mcgivrer\)/);
    const unverified = await sso('github', { ...ghAna, emails: [{ email: 'ana@exemple.fr', primary: true, verified: false }, { email: 'x@y.fr', primary: false, verified: true }] });
    assert.match(unverified.result.message, /pas d’adresse principale vérifiée/);
    const me = (await api('/api/v1/auth/me', { token: ok.result.token })).json.user;
    assert.deepEqual(me.identities.map((i: any) => i.provider), ['github', 'google']);
  });

  it('RG_29_15 : un compte avec second facteur passe par son code après le SSO', async () => {
    const t = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
    const secret = (await api('/api/v1/auth/2fa/setup', { token: t, body: {} })).json.secret;
    await api('/api/v1/auth/2fa/enable', { token: t, body: { code: hotp(secret, stepAt(Date.now())) } });
    const r = await sso('google', google('ana@exemple.fr', { hd: 'exemple.fr' }));
    assert.equal(r.result.kind, 'mfa');
    assert.equal(r.result.token, undefined, 'pas de session avant le code');
    const done = await api('/api/v1/auth/login/2fa', { body: { mfa_token: r.result.mfa_token, code: hotp(secret, stepAt(Date.now()) + 1) } });
    assert.match(done.json.token, /^stts_/);
  });

  it('RG_01_03, RG_29_09 : mot de passe coupé pour les utilisateurs ; les admins le gardent ; le dernier SSO coupé le rouvre', async () => {
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { password_users: false } });
    assert.equal((await api('/api/v1/info')).json.sso.password_users, false);
    const ana = await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } });
    assert.deepEqual([ana.status, ana.json.error], [403, 'password_disabled']);
    assert.match((await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token, /^stts_/);
    await api('/api/v1/settings/sso', { method: 'PATCH', token: tok.admin, body: { google: { enabled: false }, github: { enabled: false } } });
    assert.deepEqual((await api('/api/v1/info')).json.sso, { google: false, github: false, password_users: true });
  });
});
