import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
  /** Prompt de rôle propre à la persona, à la place du fichier `prompt` du pack (version validée par un admin). */
  prompt_text?: string;
  review_by?: string | null;
  consignes?: string;
  budget: { tokens_per_day: number; usd_equiv_per_day: number; usd_equiv_per_task: number };
  [k: string]: unknown;
}

// Ajv et ajv-formats sont des modules CommonJS : selon le chargeur, le constructeur est sur `.default`.
const Ajv2020 = ((AjvModule as unknown as { default?: unknown }).default ?? AjvModule) as unknown as new (o: object) => { compile(s: object): ValidateFunction };
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as unknown as (a: unknown) => void;

const effIdx = (e: string): number => EFFORTS.indexOf(e as Effort);
/** Casse et accents ignorés : @Léa, @lea et @LEA désignent la même persona. */
export const normHandle = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
/** Ce qui change ce que le CLI reçoit : une nouvelle version, donc une nouvelle session au message suivant (RG_30_14). */
const PROMPT_FIELDS = ['name', 'role', 'prompt', 'prompt_text', 'consignes', 'provider', 'model'] as const;
/** Ce qui fait le texte du prompt de la persona : une version de prompt est notée quand l'un d'eux change. */
const TEXT_FIELDS = ['prompt', 'prompt_text', 'consignes'] as const;
export const opensNewVersion = (cur: Persona, next: Persona): boolean => PROMPT_FIELDS.some((k) => (cur[k] ?? null) !== (next[k] ?? null));
/** Le rôle de chef de projet (RG_30_13), au masculin comme au féminin. */
export const isLeadRole = (role: string): boolean => ['cheffe de projet', 'chef de projet'].includes(normHandle(role ?? ''));
/** Même fiche, quel que soit l'ordre des clés. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => a.localeCompare(b))) : x));

export interface ImportRow { id: string; name: string; kind: 'ajout' | 'modification' | 'erreur'; errors: string[] }

/** Une version de prompt : règles communes, ou prompt de rôle et consignes d'une persona, tels que le CLI les reçoit. */
export interface PromptVersion {
  version: number;
  text: string;
  role_path: string | null;
  role_override: boolean;
  consignes: string | null;
  note: string | null;
  by_user: string | null;
  proposal_id: string | null;
  created_at: number;
}
/** Pourquoi une version existe, et qui l'a faite (journal des versions de prompt). */
export interface VersionNote { note: string; by?: string | null; proposal_id?: string | null }

export class Personas {
  db: Db;
  packDir: string;
  validate: ValidateFunction;
  /** Règles communes du pack : la version 0, tant qu'aucune version n'a été validée dans le cockpit. */
  packCommon: string;

  /** Fiches du pack : la configuration par défaut (RG_30_01), et les modèles de rôle de l'éditeur (RG_30_04). */
  defaults: Persona[];

  constructor(db: Db, packDir: string) {
    this.db = db;
    this.packDir = packDir;
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const schema = JSON.parse(readFileSync(join(packDir, 'schemas', 'persona.schema.json'), 'utf8'));
    this.validate = ajv.compile(schema);
    this.packCommon = this.readPrompt('prompts/_commun.md');
    this.defaults = readdirSync(join(packDir, 'personas'))
      .filter((x) => x.endsWith('.yaml'))
      .sort()
      .map((f) => YAML.parse(readFileSync(join(packDir, 'personas', f), 'utf8')) as Persona);
  }

  /** Règles communes en service : la dernière version validée, sinon celles du pack (version 0). */
  common(): { version: number; text: string } {
    const r = this.db.prepare("SELECT version, text FROM prompt_versions WHERE scope = 'commun' ORDER BY version DESC LIMIT 1").get() as { version: number; text: string } | undefined;
    return r ?? { version: 0, text: this.packCommon };
  }

  /** Prompt de rôle d'une fiche : le sien s'il en a un, sinon le fichier du pack. */
  roleText(p: Pick<Persona, 'prompt' | 'prompt_text'>): string {
    return p.prompt_text ?? this.readPrompt(p.prompt);
  }

  /** Versions des règles communes, de la plus récente à la version du pack. */
  commonVersions(): PromptVersion[] {
    const rows = (this.db.prepare("SELECT * FROM prompt_versions WHERE scope = 'commun' ORDER BY version DESC").all() as unknown as Array<Omit<PromptVersion, 'role_override'> & { role_override: number }>).map((r) => ({ ...r, role_override: !!r.role_override }));
    return [...rows, { version: 0, text: this.packCommon, role_path: null, role_override: false, consignes: null, note: 'règles du pack', by_user: null, proposal_id: null, created_at: 0 }];
  }

  /** Nouvelle version des règles communes ; toutes les personas ouvrent une nouvelle session au message suivant. */
  setCommon(text: string, why: VersionNote): number {
    const version = this.common().version + 1;
    this.db
      .prepare('INSERT INTO prompt_versions (scope, version, text, note, by_user, proposal_id, created_at) VALUES (?,?,?,?,?,?,?)')
      .run('commun', version, text, why.note, why.by ?? null, why.proposal_id ?? null, now());
    // RG_30_14 : un changement de prompt ouvre une nouvelle session ; les règles communes valent pour toute l'équipe.
    this.db.exec('DELETE FROM persona_sessions');
    return version;
  }

  /** Versions du prompt d'une persona, de la plus récente à la plus ancienne ; la version en service est toujours notée. */
  promptVersions(id: string): PromptVersion[] {
    const cur = this.get(id);
    if (cur) this.noteVersion(cur, { note: 'version en service avant le suivi des versions' }, true);
    return (this.db.prepare('SELECT * FROM prompt_versions WHERE scope = ? ORDER BY version DESC').all(`persona:${id}`) as unknown as Array<Omit<PromptVersion, 'role_override'> & { role_override: number }>).map((r) => ({ ...r, role_override: !!r.role_override }));
  }

  /** Note la version de prompt d'une fiche ; `ifMissing` : seulement si cette version n'est pas encore notée. */
  private noteVersion(p: Persona, why: VersionNote, ifMissing = false): void {
    this.db
      .prepare(`INSERT OR ${ifMissing ? 'IGNORE' : 'REPLACE'} INTO prompt_versions (scope, version, role_path, role_override, text, consignes, note, by_user, proposal_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(`persona:${p.id}`, p.version, p.prompt, p.prompt_text ? 1 : 0, this.roleText(p), p.consignes ?? null, why.note, why.by ?? null, why.proposal_id ?? null, now());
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
    for (const p of this.defaults) {
      const problems = this.check(p);
      if (problems.length) throw new Error(`Fiche ${p.id} invalide : ${problems.join(' ; ')}`);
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
    if (p.name.trim() !== p.name || p.name.length < 2 || p.name.length > 32) errs.push('name : 2 à 32 caractères, sans espace autour');
    if (p.access === 'read-only' && p.paths.length) errs.push('paths : vide pour un accès read-only');
    if (p.access !== 'read-only' && !p.paths.length) errs.push(`paths : au moins un chemin pour l’accès ${p.access}`);
    for (const x of p.paths) if (x.startsWith('/') || /^[a-z]:/i.test(x) || x.split('/').includes('..')) errs.push(`paths : ${x} doit rester dans le dépôt`);
    if (!existsSync(join(this.packDir, p.prompt))) errs.push(`prompt : ${p.prompt} absent du pack`);
    if (p.review_by === p.id) errs.push('review_by : une persona ne se relit pas elle-même');
    return errs;
  }

  /**
   * Règles entre fiches : prénom, id et alias uniques, casse et accents ignorés, archivées comprises (RG_30_08) ;
   * relecteur : une autre persona active (RG_30_17). `batch` : fiches enregistrées en même temps (import).
   */
  checkAmong(p: Persona, batch: Persona[] = []): string[] {
    const errs: string[] = [];
    const others = [...this.list(true).filter((x) => x.id !== p.id && !batch.some((b) => b.id === x.id)), ...batch.filter((b) => b.id !== p.id)];
    const mine = [p.id, p.name, ...(p.aliases ?? [])].map(normHandle);
    for (const o of others) {
      const theirs = new Set([o.id, o.name, ...(o.aliases ?? [])].map(normHandle));
      const clash = mine.find((h) => theirs.has(h));
      if (clash) errs.push(`@${clash} est déjà pris par ${o.name}`);
    }
    if (p.review_by) {
      const r = others.find((o) => o.id === p.review_by);
      if (!r || (r as { status?: string }).status === 'archived') errs.push(`review_by : ${p.review_by} n’est pas une persona active`);
    }
    return errs;
  }

  /** Personas actives qui tiennent le rôle de chef de projet (RG_30_13). */
  leads(): Array<Persona & { status: string }> {
    return this.list().filter((p) => isLeadRole(p.role));
  }

  /** Exécutions en file ou en cours d'une persona : l'archivage les attend (RG_30_15). */
  busy(id: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE persona_id = ? AND status IN ('queued','running')").get(id) as { n: number }).n;
  }

  /** Fiches remplacées, de la plus récente à la plus ancienne (RG_30_14). */
  history(id: string): Array<{ version: number; name: string; replaced_at: number; replaced_by: string | null }> {
    const rows = this.db.prepare('SELECT version, data, replaced_at, replaced_by FROM persona_history WHERE persona_id = ? ORDER BY replaced_at DESC, rowid DESC').all(id) as Array<{ version: number; data: string; replaced_at: number; replaced_by: string | null }>;
    return rows.map((r) => ({ version: r.version, name: parse<Persona>(r.data, {} as Persona).name, replaced_at: r.replaced_at, replaced_by: r.replaced_by }));
  }

  /**
   * Enregistre une fiche nouvelle ou modifiée : version suivante si ce que reçoit le CLI change, fiche remplacée gardée
   * dans l'historique. `next` doit déjà être validée.
   */
  commit(next: Persona, userId: string | null, status?: 'active' | 'archived', why?: VersionNote): Persona {
    const cur = this.get(next.id);
    const out = { ...next } as Persona;
    delete (out as { status?: string }).status;
    if (!out.prompt_text) delete out.prompt_text;
    if (!cur) {
      out.version = 1;
      this.save(out, status ?? 'active');
      this.noteVersion(out, why ?? { note: 'création de la persona', by: userId });
      return out;
    }
    const { status: curStatus, ...curData } = cur;
    out.version = opensNewVersion(curData as Persona, out) ? cur.version + 1 : cur.version;
    if (canon(curData) === canon(out) && (status ?? curStatus) === curStatus) return out;
    // Prompt changé : la version remplacée est notée si elle ne l'était pas (fiches d'avant le suivi), puis la nouvelle.
    const textChanged = TEXT_FIELDS.some((k) => (curData[k] ?? null) !== (out[k] ?? null));
    if (textChanged) this.noteVersion(curData as Persona, { note: 'version en service avant le suivi des versions' }, true);
    this.db.prepare('INSERT INTO persona_history (persona_id, version, data, replaced_at, replaced_by) VALUES (?,?,?,?,?)').run(cur.id, cur.version, json(curData), now(), userId);
    this.save(out, status ?? (curStatus as 'active' | 'archived'));
    if (textChanged) this.noteVersion(out, why ?? { note: 'fiche modifiée', by: userId });
    return out;
  }

  /** Ce que l'éditeur propose : modèles de rôle (fiches du pack), prompts, réserve de prénoms (RG_30_04, RG_30_07). */
  catalog(): { templates: Persona[]; prompts: Record<string, string>; prenoms: string[] } {
    const prompts: Record<string, string> = { _commun: this.common().text };
    for (const f of readdirSync(join(this.packDir, 'prompts')).filter((x) => x.endsWith('.md') && x !== '_commun.md')) prompts[`prompts/${f}`] = this.readPrompt(`prompts/${f}`);
    let prenoms: string[] = [];
    try {
      prenoms = (YAML.parse(readFileSync(join(this.packDir, 'config', 'prenoms.yaml'), 'utf8')) as { prenoms?: string[] }).prenoms ?? [];
    } catch {
      /* réserve absente : l'éditeur laisse saisir le prénom */
    }
    return { templates: this.defaults, prompts, prenoms };
  }

  /** Fiches au format du pack, une par document YAML (RG_30_03). */
  exportYaml(includeArchived = false): string {
    return this.list(includeArchived)
      .map(({ status: _s, ...p }) => YAML.stringify(p, { lineWidth: 100 }))
      .join('---\n');
  }

  /**
   * Import (RG_30_03) : un ou plusieurs documents YAML, chacun une fiche, une liste de fiches ou `{personas: [...]}`.
   * Rien n'est enregistré si une fiche est invalide. `apply` faux : analyse seule.
   */
  importYaml(text: string, apply: boolean, userId: string | null): { rows: ImportRow[]; applied: boolean } | { fatal: string } {
    let docs: unknown[];
    try {
      const parsed = YAML.parseAllDocuments(text);
      const bad = parsed.find((d) => d.errors.length);
      if (bad) return { fatal: `YAML illisible : ${bad.errors[0].message}` };
      docs = parsed.map((d) => d.toJS()).flatMap((d) => (Array.isArray(d) ? d : d && typeof d === 'object' && Array.isArray((d as { personas?: unknown }).personas) ? (d as { personas: unknown[] }).personas : [d])).filter((d) => d != null);
    } catch (e) {
      return { fatal: `YAML illisible : ${(e as Error).message}` };
    }
    if (!docs.length) return { fatal: 'Aucune fiche dans ce texte.' };
    const batch = docs.filter((d): d is Persona => !!d && typeof d === 'object') as Persona[];
    const rows: ImportRow[] = docs.map((d, i) => {
      if (!d || typeof d !== 'object') return { id: '?', name: '', kind: 'erreur', errors: ['fiche illisible'] };
      const p = { ...(d as Persona) };
      const cur = typeof p.id === 'string' ? this.get(p.id) : null;
      if (cur && p.version == null) p.version = cur.version;
      if (!cur && p.version == null) p.version = 1;
      const dup = batch.findIndex((b) => b.id === p.id) !== i ? ['id présent deux fois dans l’import'] : [];
      const errors = [...dup, ...this.check(p)];
      if (!errors.length) errors.push(...this.checkAmong(p, batch));
      return { id: String(p.id ?? '?'), name: String(p.name ?? ''), kind: errors.length ? 'erreur' : cur ? 'modification' : 'ajout', errors };
    });
    if (!apply || rows.some((r) => r.kind === 'erreur')) return { rows, applied: false };
    this.db.exec('BEGIN');
    try {
      for (const p of batch) this.commit({ ...p }, userId);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return { rows, applied: true };
  }

  /**
   * Configuration par défaut (RG_30_02) : `add` remet les fiches du pack manquantes ou archivées ; `replace` remet aussi
   * les autres à leurs réglages par défaut et archive les personas hors du pack, sauf celles qui travaillent encore.
   */
  restoreDefaults(mode: 'add' | 'replace', userId: string | null): { added: string[]; replaced: string[]; archived: string[]; busy: string[] } {
    const out = { added: [] as string[], replaced: [] as string[], archived: [] as string[], busy: [] as string[] };
    this.db.exec('BEGIN');
    try {
      for (const d of this.defaults) {
        const cur = this.get(d.id);
        if (!cur || cur.status !== 'active') {
          this.commit({ ...d }, userId, 'active');
          out.added.push(d.id);
        } else if (mode === 'replace') {
          const { status: _s, ...data } = cur;
          if (canon({ ...data, version: d.version }) !== canon(d)) {
            this.commit({ ...d }, userId);
            out.replaced.push(d.id);
          }
        }
      }
      if (mode === 'replace') {
        for (const p of this.list()) {
          if (this.defaults.some((d) => d.id === p.id)) continue;
          if (this.busy(p.id)) out.busy.push(p.id);
          else {
            this.setStatus(p.id, 'archived');
            out.archived.push(p.id);
          }
        }
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return out;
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

  /**
   * Prompt système = règles communes + prompt du rôle, au nom de la persona (le titre du prompt du pack porte le prénom de
   * la persona d'origine : « # Léa, développeuse » devient « # Zoé, développeuse »), puis ses consignes propres.
   * Le runner l'applique selon le CLI.
   */
  systemPrompt(p: Persona): string {
    let role = this.roleText(p);
    if (role) role = /^# .*$/m.test(role) ? role.replace(/^# .*$/m, `# ${p.name}, ${p.role}`) : `# ${p.name}, ${p.role}\n\n${role}`;
    if (p.consignes?.trim()) role += `\n\n## Consignes propres\n\n${p.consignes.trim()}\n`;
    return [this.teamPrompt(p), role].filter(Boolean).join('\n\n---\n\n');
  }

  /** Règles communes, avec le tableau de l'équipe tiré des personas actives (celui du pack ne connaît que les 8 d'origine). */
  private teamPrompt(p: Persona): string {
    const team = this.list();
    if (!team.some((x) => x.id === p.id)) team.push({ ...p, status: 'active' });
    const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    const table = ['| Nom | id | Rôle |', '| --- | --- | --- |', ...team.map((x) => `| ${x.name} | ${x.id} | ${cap(x.role)} |`)].join('\n');
    return this.common().text.replace(/(^## L.équipe\s*\n\n)(\|[^\n]*\n)+/m, `$1${table}\n`);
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
