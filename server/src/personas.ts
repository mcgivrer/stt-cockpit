import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import YAML from 'yaml';
import { type Db, json, now, parse } from './db.ts';
import { EFFORTS, type Effort } from './protocol.ts';

export interface Persona {
  id: string;
  name: string;
  aliases?: string[];
  role: string;
  version: number;
  provider: string;
  model: string | null;
  effort: Effort;
  effort_bounds: [Effort, Effort];
  access: 'read-only' | 'docs-only' | 'write';
  paths: string[];
  allowed_commands?: string[];
  placement: { labels?: string[]; machine?: string };
  prompt: string;
  review_by?: string;
  budget: { tokens_per_day: number; usd_equiv_per_day: number; usd_equiv_per_task: number };
  [k: string]: unknown;
}

// Ajv et ajv-formats sont des modules CommonJS : selon le chargeur, le constructeur est sur `.default`.
const Ajv2020 = ((AjvModule as unknown as { default?: unknown }).default ?? AjvModule) as unknown as new (o: object) => { compile(s: object): ValidateFunction };
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as unknown as (a: unknown) => void;

const effIdx = (e: string): number => EFFORTS.indexOf(e as Effort);

export class Personas {
  db: Db;
  packDir: string;
  validate: ValidateFunction;
  commonPrompt: string;

  constructor(db: Db, packDir: string) {
    this.db = db;
    this.packDir = packDir;
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const schema = JSON.parse(readFileSync(join(packDir, 'schemas', 'persona.schema.json'), 'utf8'));
    this.validate = ajv.compile(schema);
    this.commonPrompt = this.readPrompt('prompts/_commun.md');
  }

  private readPrompt(rel: string): string {
    try {
      return readFileSync(join(this.packDir, rel), 'utf8');
    } catch {
      return '';
    }
  }

  // Au premier démarrage, charge les fiches du pack. Ensuite la base fait foi : les admins éditent depuis le cockpit.
  seedIfEmpty(): number {
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM personas').get() as { n: number }).n;
    if (n > 0) return 0;
    let count = 0;
    for (const f of readdirSync(join(this.packDir, 'personas')).filter((x) => x.endsWith('.yaml')).sort()) {
      const p = YAML.parse(readFileSync(join(this.packDir, 'personas', f), 'utf8')) as Persona;
      const problems = this.check(p);
      if (problems.length) throw new Error(`Fiche ${f} invalide : ${problems.join(' ; ')}`);
      this.db.prepare('INSERT INTO personas (id, data, status, updated_at) VALUES (?,?,?,?)').run(p.id, json(p), 'active', now());
      count++;
    }
    return count;
  }

  check(p: Persona): string[] {
    const errs: string[] = [];
    if (!this.validate(p)) {
      for (const e of this.validate.errors ?? []) errs.push(`${e.instancePath || '/'} ${e.message}`);
      return errs;
    }
    const [lo, hi] = p.effort_bounds;
    if (effIdx(lo) > effIdx(hi)) errs.push('effort_bounds : minimum supérieur au maximum');
    if (effIdx(p.effort) < effIdx(lo) || effIdx(p.effort) > effIdx(hi)) errs.push('effort hors des bornes');
    return errs;
  }

  list(includeArchived = false): Array<Persona & { status: string }> {
    const rows = this.db.prepare('SELECT data, status FROM personas ORDER BY rowid').all() as Array<{ data: string; status: string }>;
    return rows
      .filter((r) => includeArchived || r.status === 'active')
      .map((r) => ({ ...parse<Persona>(r.data, {} as Persona), status: r.status }));
  }

  get(id: string): (Persona & { status: string }) | null {
    const r = this.db.prepare('SELECT data, status FROM personas WHERE id = ?').get(id) as { data: string; status: string } | undefined;
    return r ? { ...parse<Persona>(r.data, {} as Persona), status: r.status } : null;
  }

  // Résout un @nom : id exact, puis alias, sans tenir compte de la casse ni des accents.
  resolve(handle: string): (Persona & { status: string }) | null {
    const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const h = norm(handle);
    const all = this.list();
    return all.find((p) => norm(p.id) === h) ?? all.find((p) => (p.aliases ?? []).some((a) => norm(a) === h)) ?? null;
  }

  save(p: Persona, status = 'active'): void {
    this.db
      .prepare(
        `INSERT INTO personas (id, data, status, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, status = excluded.status, updated_at = excluded.updated_at`,
      )
      .run(p.id, json(p), status, now());
  }

  setStatus(id: string, status: 'active' | 'archived'): void {
    this.db.prepare('UPDATE personas SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), id);
  }

  // Prompt système = règles communes + prompt du rôle (le runner l'applique selon le CLI).
  systemPrompt(p: Persona): string {
    const role = this.readPrompt(p.prompt);
    return [this.commonPrompt, role].filter(Boolean).join('\n\n---\n\n');
  }
}

// @lea, @lea!high, @Léa : les mentions d'un message, dans l'ordre, sans doublon.
export function parseMentions(text: string): Array<{ handle: string; effort: Effort | null }> {
  const out: Array<{ handle: string; effort: Effort | null }> = [];
  const re = /(^|[\s(])@([\p{L}][\p{L}\p{N}_-]*)(?:!(low|medium|high|xhigh|max))?/gu;
  for (const m of text.matchAll(re)) {
    const handle = m[2];
    if (!out.some((o) => o.handle.toLowerCase() === handle.toLowerCase())) out.push({ handle, effort: (m[3] as Effort) ?? null });
  }
  return out;
}

export function clampEffort(p: Persona, requested: Effort | null): { effort: Effort; error: string | null } {
  if (!requested) return { effort: p.effort, error: null };
  const [lo, hi] = p.effort_bounds;
  if (effIdx(requested) < effIdx(lo) || effIdx(requested) > effIdx(hi)) {
    return { effort: p.effort, error: `Effort ${requested} hors des bornes de ${p.name} (${lo} à ${hi}).` };
  }
  return { effort: requested, error: null };
}
