// Second facteur TOTP (RG_29_15) et coffre des secrets (RG_29_08) : RFC 6238, mise en place, connexion en deux temps,
// codes de secours, rejeu refusé, désactivation, réinitialisation par un admin ou en ligne de commande, réglage qui
// l'exige des admins, délai après des échecs.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { reset2fa } from '../src/main.ts';
import { parseKey, Vault } from '../src/secrets.ts';
import { base32, fromBase32, hotp, stepAt, verifyTotp } from '../src/totp.ts';
import { client, PWD } from './helpers.ts';

describe('TOTP (RFC 6238) et coffre', () => {
  it('vecteurs de la RFC 6238 (SHA-1), base32 aller-retour', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.equal(fromBase32(secret).toString(), '12345678901234567890');
    assert.equal(hotp(secret, stepAt(59_000)), '287082');
    assert.equal(hotp(secret, stepAt(1_111_111_109_000)), '081804');
    assert.equal(hotp(secret, stepAt(2_000_000_000_000)), '279037');
  });
  it('fenêtre de ±30 s, code déjà utilisé refusé, format contrôlé', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    const t = 1_111_111_109_000, s = stepAt(t);
    assert.equal(verifyTotp(secret, hotp(secret, s - 1), t), s - 1);
    assert.equal(verifyTotp(secret, hotp(secret, s + 1), t), s + 1);
    assert.equal(verifyTotp(secret, hotp(secret, s + 2), t), null, 'au-delà de 30 s : refusé');
    assert.equal(verifyTotp(secret, hotp(secret, s), t, s), null, 'pas déjà utilisé : refusé');
    assert.equal(verifyTotp(secret, '12a456', t), null);
    assert.equal(verifyTotp(secret, hotp(secret, s).replace(/^(\d{3})/, '$1 '), t), s, 'une espace au milieu passe');
  });
  it('RG_29_08 : coffre AES-256-GCM, clé de STT_MASTER_KEY ou fichier master.key en 0600', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-vault-'));
    try {
      const v1 = new Vault(dir, null);
      const sealed = v1.seal('JBSWY3DPEHPK3PXP');
      assert.match(sealed, /^v1:/);
      assert.ok(!sealed.includes('JBSWY3DPEHPK3PXP'));
      assert.equal(v1.open(sealed), 'JBSWY3DPEHPK3PXP');
      const keyFile = join(dir, 'master.key');
      if (process.platform !== 'win32') assert.equal(statSync(keyFile).mode & 0o777, 0o600);
      assert.equal(new Vault(dir, null).open(sealed), 'JBSWY3DPEHPK3PXP', 'la même clé au redémarrage');
      assert.equal(new Vault(':memory:', null).open(sealed), null, 'une autre clé ne l’ouvre pas');
      const env = readFileSync(keyFile, 'utf8').trim();
      assert.equal(new Vault('/nulle-part', env).open(sealed), 'JBSWY3DPEHPK3PXP', 'clé passée par STT_MASTER_KEY');
      assert.ok(parseKey('a'.repeat(64)));
      assert.throws(() => new Vault(dir, 'trop-courte'), /STT_MASTER_KEY/);
      assert.equal(v1.open('v1:abîmé'), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

let app: App;
let api: ReturnType<typeof client>;
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};
let secret = '';
let recovery: string[] = [];
/** Le code de l'application pour un pas donné (0 : maintenant, 1 : le suivant). */
const code = (s: string, shift = 0) => hotp(s, stepAt(Date.now()) + shift);
const audit = async (action: string) => (await api(`/api/v1/audit?action=${action}`, { token: tok.admin })).json.entries;

describe('second facteur des comptes', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    api = client(`http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Alice Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    uid.admin = (await api('/api/v1/auth/me', { token: tok.admin })).json.user.id;
    for (const [k, role] of [['bob', 'admin'], ['ana', 'user']] as const) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k, role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
  });
  after(async () => {
    await app.close();
  });

  it('mise en place : secret montré une fois, code de contrôle, dix codes de secours ; secret scellé en base', async () => {
    assert.deepEqual((await api('/api/v1/auth/2fa', { token: tok.admin })).json.mfa, { enabled: false, enabled_at: null, recovery_left: 0 });
    const s = (await api('/api/v1/auth/2fa/setup', { token: tok.admin, body: {} })).json;
    secret = s.secret;
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.match(s.uri, /^otpauth:\/\/totp\/STT%20Cockpit%3Aadmin%40exemple\.fr\?secret=[A-Z2-7]+&issuer=STT%20Cockpit/);
    assert.equal((await api('/api/v1/auth/2fa/enable', { token: tok.admin, body: { code: '000000' } })).status, 400);
    const ok = await api('/api/v1/auth/2fa/enable', { token: tok.admin, body: { code: code(secret) } });
    assert.equal(ok.status, 200);
    recovery = ok.json.recovery_codes;
    assert.equal(recovery.length, 10);
    assert.ok(recovery.every((c: string) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c)));
    assert.equal(ok.json.mfa.recovery_left, 10);
    const row = app.db.prepare('SELECT mfa_secret FROM users WHERE id = ?').get(uid.admin) as { mfa_secret: string };
    assert.match(row.mfa_secret, /^v1:/);
    assert.ok(!row.mfa_secret.includes(secret), 'le secret n’est pas en clair dans la base');
    const hashes = app.db.prepare('SELECT code_hash FROM mfa_recovery WHERE user_id = ?').all(uid.admin) as Array<{ code_hash: string }>;
    assert.ok(hashes.every((h) => !recovery.some((c) => h.code_hash.includes(c.replace('-', '')))), 'codes de secours : condensats seulement');
    assert.equal((await api('/api/v1/auth/2fa/setup', { token: tok.admin, body: {} })).status, 409, 'déjà actif');
    assert.equal((await audit('compte.2fa_active'))[0].actor_id, uid.admin);
    const me = (await api('/api/v1/auth/me', { token: tok.admin })).json.user;
    assert.equal(me.mfa.enabled, true);
    assert.ok(!JSON.stringify(me).includes(secret));
    assert.equal((await api('/api/v1/users', { token: tok.admin })).json.users.find((u: any) => u.id === uid.admin).mfa, true);
  });

  it('connexion en deux temps : le mot de passe seul n’ouvre pas de session ; un code ne se rejoue pas', async () => {
    const step1 = await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } });
    assert.equal(step1.status, 200);
    assert.equal(step1.json.mfa_required, true);
    assert.equal(step1.json.token, undefined, 'pas de session avant le code');
    assert.match(step1.json.mfa_token, /^sttm_/);
    assert.equal((await api('/api/v1/auth/me', { token: step1.json.mfa_token })).status, 401, 'le jeton du défi n’est pas une session');
    const bad = await api('/api/v1/auth/login/2fa', { body: { mfa_token: step1.json.mfa_token, code: '123456' } });
    assert.deepEqual([bad.status, bad.json.error], [401, 'bad_code']);
    // Le code qui a servi à l'activation ne se rejoue pas ; celui du pas suivant (décalage de 30 s admis) passe.
    const replay = await api('/api/v1/auth/login/2fa', { body: { mfa_token: step1.json.mfa_token, code: code(secret, -1) } });
    assert.equal(replay.status, 401);
    const ok = await api('/api/v1/auth/login/2fa', { body: { mfa_token: step1.json.mfa_token, code: code(secret, 1) } });
    assert.equal(ok.status, 200);
    assert.match(ok.json.token, /^stts_/);
    assert.equal(ok.json.mfa_used, 'totp');
    assert.equal((await api('/api/v1/auth/me', { token: ok.json.token })).status, 200);
    assert.equal((await api('/api/v1/auth/login/2fa', { body: { mfa_token: step1.json.mfa_token, code: code(secret, 1) } })).json.error, 'mfa_expired', 'le défi est à usage unique');
  });

  it('code de secours : une seule fois, inscrit au journal', async () => {
    const t = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.mfa_token;
    const ok = await api('/api/v1/auth/login/2fa', { body: { mfa_token: t, code: recovery[0].toUpperCase() } });
    assert.deepEqual([ok.status, ok.json.mfa_used, ok.json.recovery_left], [200, 'recovery', 9]);
    const e = (await audit('compte.2fa_secours'))[0];
    assert.deepEqual([e.actor_id, e.note], [uid.admin, 'connexion avec un code de secours ; 9 restant(s)']);
    const t2 = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.mfa_token;
    assert.equal((await api('/api/v1/auth/login/2fa', { body: { mfa_token: t2, code: recovery[0] } })).status, 401, 'déjà utilisé');
    tok.admin = (await api('/api/v1/auth/login/2fa', { body: { mfa_token: t2, code: recovery[1] } })).json.token;
  });

  it('nouveaux codes de secours : avec un code, les anciens ne servent plus', async () => {
    assert.equal((await api('/api/v1/auth/2fa/recovery', { token: tok.admin, body: { code: '000000' } })).status, 400);
    const r = await api('/api/v1/auth/2fa/recovery', { token: tok.admin, body: { code: recovery[2] } });
    assert.equal(r.status, 200);
    assert.equal(r.json.mfa.recovery_left, 10);
    const t = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.mfa_token;
    assert.equal((await api('/api/v1/auth/login/2fa', { body: { mfa_token: t, code: recovery[3] } })).status, 401, 'ancien code');
    recovery = r.json.recovery_codes;
    tok.admin = (await api('/api/v1/auth/login/2fa', { body: { mfa_token: t, code: recovery[0] } })).json.token;
    assert.ok(tok.admin);
  });

  it('RG_29_15 : exigé des admins ; celui qui l’exige l’a ; un admin sans lui perd les routes d’admin, pas Mon compte', async () => {
    assert.equal((await api('/api/v1/settings', { method: 'PATCH', token: tok.bob, body: { require_2fa_admins: true } })).status, 409, 'Bob ne l’a pas lui-même');
    const on = await api('/api/v1/settings', { method: 'PATCH', token: tok.admin, body: { require_2fa_admins: true } });
    assert.equal(on.json.settings.require_2fa_admins, true);
    const refused = await api('/api/v1/users', { token: tok.bob });
    assert.deepEqual([refused.status, refused.json.error], [403, 'mfa_required']);
    assert.equal((await api('/api/v1/auth/me', { token: tok.bob })).status, 200);
    assert.equal((await api('/api/v1/projects', { token: tok.bob })).status, 200, 'les écrans de travail restent ouverts');
    assert.equal((await api('/api/v1/auth/2fa', { token: tok.bob })).json.required, true);
    assert.equal((await api('/api/v1/users', { token: tok.ana })).status, 403, 'une utilisatrice reste sans droit d’admin');
    assert.equal((await api('/api/v1/auth/2fa', { token: tok.ana })).json.required, false);
    // Bob met en place le sien : les routes d'admin lui reviennent.
    const s = (await api('/api/v1/auth/2fa/setup', { token: tok.bob, body: {} })).json.secret;
    await api('/api/v1/auth/2fa/enable', { token: tok.bob, body: { code: code(s) } });
    assert.equal((await api('/api/v1/users', { token: tok.bob })).status, 200);
    // Tant que le réglage l'exige, un admin ne le désactive pas.
    const off = await api('/api/v1/auth/2fa/disable', { token: tok.admin, body: { password: PWD, code: recovery[1] } });
    assert.deepEqual([off.status, off.json.error], [409, 'mfa_required']);
    await api('/api/v1/settings', { method: 'PATCH', token: tok.admin, body: { require_2fa_admins: false } });
  });

  it('désactiver : mot de passe et code ; un admin retire celui d’un autre compte, pas le sien', async () => {
    const s = (await api('/api/v1/auth/2fa/setup', { token: tok.ana, body: {} })).json.secret;
    const codes = (await api('/api/v1/auth/2fa/enable', { token: tok.ana, body: { code: code(s) } })).json.recovery_codes;
    assert.equal((await api('/api/v1/auth/2fa/disable', { token: tok.ana, body: { password: 'faux-mot-de-passe', code: codes[0] } })).json.error, 'bad_password');
    assert.equal((await api('/api/v1/auth/2fa/disable', { token: tok.ana, body: { password: PWD, code: '000000' } })).json.error, 'bad_code');
    assert.equal((await api(`/api/v1/users/${uid.ana}/2fa/reset`, { token: tok.ana, body: {} })).status, 403);
    assert.equal((await api(`/api/v1/users/${uid.admin}/2fa/reset`, { token: tok.admin, body: {} })).json.error, 'self');
    const r = await api(`/api/v1/users/${uid.ana}/2fa/reset`, { token: tok.admin, body: {} });
    assert.equal(r.status, 200);
    const e = (await audit('compte.2fa_reinit'))[0];
    assert.deepEqual([e.actor_id, e.target_id], [uid.admin, uid.ana]);
    const login = await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } });
    assert.match(login.json.token, /^stts_/, 'Ana se reconnecte avec son seul mot de passe');
    assert.equal((await api(`/api/v1/users/${uid.ana}/2fa/reset`, { token: tok.admin, body: {} })).json.error, 'mfa_disabled');
    // Bob désactive le sien, réglage levé.
    const sb = await api('/api/v1/auth/2fa/disable', { token: tok.bob, body: { password: PWD, code: recovery[1] } });
    assert.equal(sb.json.error, 'bad_code', 'les codes de secours d’Alice ne valent pas pour Bob');
    const dump = JSON.stringify((await api('/api/v1/audit?limit=200', { token: tok.admin })).json.entries);
    assert.ok(!dump.includes(secret) && !recovery.some((c) => dump.includes(c)), 'ni secret ni code au journal');
  });

  it('RG_29_03 : cinq mauvais codes, et le délai tombe sur le compte et l’adresse ; repasser par le mot de passe ne le lève pas', async () => {
    const t = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.mfa_token;
    let last: any;
    for (let i = 0; i < 5; i++) last = await api('/api/v1/auth/login/2fa', { body: { mfa_token: t, code: '000000' } });
    assert.ok(last.json.retry_after > 0, 'le cinquième échec annonce le délai');
    assert.equal((await api('/api/v1/auth/login/2fa', { body: { mfa_token: t, code: code(secret, 1) } })).json.error, 'mfa_expired', 'défi épuisé');
    const again = await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } });
    assert.equal(again.status, 429, 'mot de passe bon, mais le délai court toujours');
  });
});

describe('accès de secours en ligne de commande', () => {
  it('--reset-2fa retire le second facteur d’un compte et l’inscrit au journal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-reset2fa-'));
    const prev = process.env.STT_DATA_DIR;
    try {
      const a = await buildApp({ dataDir: dir, webDir: null });
      const u = await a.auth.createUser({ email: 'seul@exemple.fr', name: 'Seul Admin', role: 'admin', password: PWD });
      const s = a.mfa.begin(u).secret;
      a.mfa.enable(u, hotp(s, stepAt(Date.now())));
      assert.equal(a.mfa.enabled(u.id), true);
      await a.close();
      process.env.STT_DATA_DIR = dir;
      assert.equal(await reset2fa('inconnu@exemple.fr'), 1);
      assert.equal(await reset2fa('Seul@Exemple.fr'), 0);
      const b = await buildApp({ dataDir: dir, webDir: null });
      assert.equal(b.mfa.enabled(u.id), false);
      const e = b.audit.list({ action: 'compte.2fa_reinit' }).entries[0];
      assert.deepEqual([e.actor_id, e.target_id], [null, u.id]);
      await b.close();
    } finally {
      if (prev === undefined) delete process.env.STT_DATA_DIR;
      else process.env.STT_DATA_DIR = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
