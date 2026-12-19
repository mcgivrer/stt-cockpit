// RG_37_12 : copie de la base avant une migration ; base plus récente que le serveur refusée.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.ts';

const V1 = ['CREATE TABLE a (x TEXT);'];
const V2 = [...V1, 'CREATE TABLE b (y TEXT);'];

describe('sauvegarde avant migration', () => {
  it('copie la base telle qu’elle était, puis migre', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-sauvegarde-'));
    try {
      const file = join(dir, 'stt.db');
      const db1 = openDb(file, V1);
      db1.prepare('INSERT INTO a VALUES (?)').run('avant');
      db1.close();
      assert.ok(!existsSync(join(dir, 'sauvegardes')), 'pas de copie à la création de la base');

      const db2 = openDb(file, V2);
      assert.equal((db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 2);
      db2.close();
      const copies = readdirSync(join(dir, 'sauvegardes'));
      assert.equal(copies.length, 1);
      assert.match(copies[0], /^stt-schema1-\d{8}-\d{6}-\d{3}\.db$/);
      const old = new DatabaseSync(join(dir, 'sauvegardes', copies[0]), { readOnly: true });
      assert.equal((old.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
      assert.deepEqual(old.prepare('SELECT x FROM a').all().map((r) => (r as { x: string }).x), ['avant']);
      assert.equal(old.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'b'").get()!.n, 0);
      old.close();

      openDb(file, V2).close();
      assert.equal(readdirSync(join(dir, 'sauvegardes')).length, 1, 'aucune copie sans migration');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('garde les cinq copies les plus récentes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-sauvegarde-'));
    try {
      const file = join(dir, 'stt.db');
      const steps = Array.from({ length: 8 }, (_, i) => `CREATE TABLE t${i} (v);`);
      for (let n = 1; n <= steps.length; n++) openDb(file, steps.slice(0, n)).close();
      const copies = readdirSync(join(dir, 'sauvegardes')).sort();
      assert.equal(copies.length, 5);
      assert.ok(copies.some((f) => f.includes('schema7')), 'la plus récente est gardée');
      assert.ok(!copies.some((f) => f.includes('schema1-')), 'la plus ancienne est retirée');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuse une base plus récente que le serveur', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-sauvegarde-'));
    try {
      const file = join(dir, 'stt.db');
      openDb(file, V2).close();
      assert.throws(() => openDb(file, V1), /plus récente que ce serveur \(schéma 2, ce serveur en connaît 1\)/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
