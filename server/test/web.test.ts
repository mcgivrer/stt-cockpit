// Interface web livrée avec ses bibliothèques et ses polices : rien n'est chargé d'Internet (serveur embarqué hors ligne).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const web = join(root, 'web');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// Adresses écrites dans le code mais jamais chargées : exemples et textes d'aide, espace de noms SVG, adresse de base d'URL,
// adresses de réseau privé des données de démonstration (serveur embarqué sur le réseau local).
const ALLOWED = /^https?:\/\/(([a-z0-9-]+\.)*exemple\.fr\b|www\.w3\.org\b|localhost\b|…|(10|192\.168)\.\d+\.\d+(\.\d+)?\b)/;

describe('interface web hors ligne', () => {
  it('ne référence aucune ressource externe en dehors de web/vendor', () => {
    const found: string[] = [];
    for (const f of walk(web).filter((p) => /\.(html|js|css|mjs)$/.test(p) && !p.includes(`${join(web, 'vendor')}`))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/https?:\/\/[^\s'"`)<>]+/g)) {
        if (!ALLOWED.test(m[0])) found.push(`${f.slice(root.length + 1)} : ${m[0]}`);
      }
    }
    assert.deepEqual(found, [], 'charger ces fichiers depuis web/vendor (npm run vendor:web)');
  });

  it('web/vendor correspond exactement aux versions de package.json', () => {
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'vendor-web.mjs'), '--check'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });

  it('chaque script, feuille et police appelés par la page existe', () => {
    const html = readFileSync(join(web, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"#?]+)"/g)].map((m) => m[1]);
    const css = readFileSync(join(web, 'vendor', 'fonts.css'), 'utf8');
    const fonts = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => `vendor/${m[1]}`);
    assert.ok(refs.includes('vendor/vue.global.prod.js') && fonts.length > 50);
    for (const r of [...refs, ...fonts, 'vendor/mermaid.min.js', 'vendor/temml.min.js', 'vendor/three.min.js']) {
      assert.ok(existsSync(join(web, r)), `absent : web/${r}`);
    }
  });

  describe('servie par le serveur', () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let base = '';
    before(async () => {
      app = await buildApp({ dataDir: ':memory:', webDir: web, port: 0, host: '127.0.0.1' });
      await app.fastify.listen({ host: '127.0.0.1', port: 0 });
      const addr = app.fastify.server.address();
      base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    });
    after(() => app.close());

    it('sert les bibliothèques et les polices avec le bon type', async () => {
      for (const [path, type] of [
        ['/vendor/vue.global.prod.js', 'javascript'],
        ['/vendor/mermaid.min.js', 'javascript'],
        ['/vendor/fonts.css', 'text/css'],
        ['/vendor/fonts/inter-latin-400-normal.woff2', 'font/woff2'],
      ]) {
        const res = await fetch(base + path);
        assert.equal(res.status, 200, path);
        assert.match(res.headers.get('content-type') ?? '', new RegExp(type), path);
      }
    });
  });
});
