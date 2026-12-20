// RG_29_03 : après 5 échecs de connexion, un délai croissant, par compte et par adresse IP.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { delayText, FIRST_DELAY_MS, LoginThrottle, MAX_DELAY_MS } from '../src/throttle.ts';
import { PWD } from './helpers.ts';

describe('RG_29_03 : délai après des échecs de connexion', () => {
  it('compteur : libre jusqu’au 5e échec, puis 30 s doublées à chaque échec, plafond 15 min, oubli après 1 h', () => {
    let t = 1_000_000;
    const th = new LoginThrottle(() => t);
    const k = ['compte:a@x.fr', 'ip:1.2.3.4'];
    for (let i = 1; i <= 4; i++) assert.equal(th.fail(k), 0, `échec ${i} : pas de délai`);
    assert.equal(th.fail(k), FIRST_DELAY_MS, '5e échec : 30 s');
    assert.equal(th.wait(k), FIRST_DELAY_MS);
    t += FIRST_DELAY_MS;
    assert.equal(th.wait(k), 0, 'délai passé : un essai permis');
    assert.equal(th.fail(k), 2 * FIRST_DELAY_MS, '6e échec : 1 min');
    t += 2 * FIRST_DELAY_MS;
    assert.equal(th.fail(k), 4 * FIRST_DELAY_MS, '7e échec : 2 min');
    for (let i = 0; i < 10; i++) {
      t += MAX_DELAY_MS;
      th.fail(k);
    }
    assert.equal(th.wait(k), MAX_DELAY_MS, 'plafond de 15 min');
    // Le compteur d'une autre adresse ne dépend que de ses propres échecs ; celui du compte bloque toutes les adresses.
    assert.equal(th.wait(['ip:5.6.7.8']), 0);
    assert.equal(th.wait(['compte:a@x.fr', 'ip:5.6.7.8']), MAX_DELAY_MS);
    t += MAX_DELAY_MS + 3600_000 + 1;
    assert.equal(th.wait(k), 0);
    assert.equal(th.fail(k), 0, 'oublié après une heure sans échec : on repart de zéro');
    th.succeed(k);
    assert.equal(th.wait(k), 0);
    assert.equal(delayText(30_000), '30 s');
    assert.equal(delayText(61_000), '2 min');
  });

  let app: App;
  let base = '';
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', trustProxy: true });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
    await fetch(`${base}/api/v1/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'fred@exemple.fr', name: 'Fred', password: PWD }),
    });
  });
  after(() => app.close());

  const login = async (email: string, password: string, ip: string) => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email, password }),
    });
    return { status: res.status, retry: res.headers.get('retry-after'), json: (await res.json()) as any };
  };

  it('serveur : 5e échec annoncé, puis 429 sans vérifier le mot de passe, par compte et par adresse', async () => {
    for (let i = 1; i <= 4; i++) {
      const r = await login('fred@exemple.fr', 'mauvais-mot-de-passe', '10.0.0.1');
      assert.equal(r.status, 401);
      assert.equal(r.json.retry_after, null);
    }
    const fifth = await login('fred@exemple.fr', 'mauvais-mot-de-passe', '10.0.0.1');
    assert.equal(fifth.status, 401);
    assert.equal(fifth.json.retry_after, 30);
    assert.match(fifth.json.message, /Trop d'échecs : prochain essai dans 30 s\./);

    // Même avec le bon mot de passe, pendant le délai : refusé, et le délai est dit.
    const blocked = await login('fred@exemple.fr', PWD, '10.0.0.1');
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error, 'too_many_attempts');
    assert.ok(Number(blocked.retry) > 0 && Number(blocked.retry) <= 30);
    assert.match(blocked.json.message, /réessaie dans \d+ s/);
    // Le compte visé est protégé depuis une autre adresse aussi.
    assert.equal((await login('fred@exemple.fr', PWD, '10.0.0.2')).status, 429);
    // L'adresse qui a échoué est bloquée pour un autre compte ; une autre adresse, pour un autre compte, passe (401 normal).
    assert.equal((await login('autre@exemple.fr', 'x', '10.0.0.1')).status, 429);
    assert.equal((await login('autre@exemple.fr', 'x', '10.0.0.3')).status, 401);
  });
});
