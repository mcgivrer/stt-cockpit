// Consommation (lot W8, écran Consommation) : tokens, équivalent coût et temps machine des exécutions, temps humain actif
// mesuré par le cockpit (RG_26_05), budgets du jour des personas (RG_26_12). Ce que chacun voit suit RG_28_04 : les totaux
// de l'équipe sur les projets qu'il voit, sa propre part, et le détail par utilisateur pour les admins.
// Lot « indicateurs » : temps humain par type (actif, revue, saisie manuelle) et par lot, attentes de décision (RG_26_09),
// et par lot la charge estimée, le levier (RG_26_10), les temps machine et écoulé (RG_26_08), le taux de reprise (RG_26_11).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import type { User } from './auth.ts';
import { type Db, now, parse } from './db.ts';
import type { Personas } from './personas.ts';
import { Problem, type Projects } from './projects.ts';
import type { Usage } from './protocol.ts';

/** Prix par million de tokens (`config/pricing.yaml`) ; null : non renseigné. */
interface Price { input: number | null; cached_input: number | null; cache_write: number | null; output: number | null }

/** Battement du cockpit (RG_26_05) : toutes les 15 s, onglet visible et saisie ou clic dans la minute. */
export const BEAT_MS = 15_000;
const HOUR = 3_600_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Saisie manuelle : 1 min à 12 h par entrée, sur les 90 derniers jours. */
export const MANUAL_MAX_MS = 12 * HOUR;
const MANUAL_DAYS = 90;
/** Sous une minute de temps humain sur un lot, le levier n'est pas mesuré. */
const LEVER_MIN_MS = 60_000;

/** Ce que le compte a au premier plan quand il bat : une tâche ou un plan, et s'il en fait la revue. */
export interface Focus { task_id?: string | null; plan_id?: string | null; review?: boolean }
export type DecisionKind = 'plan' | 'question' | 'revue' | 'fusion';
export interface ManualEntry { id: string; user_id: string; project_id: string | null; lot_id: string | null; day: string; ms: number; label: string; created_at: number }

/** Indicateurs d'un lot de plan, sur toute sa durée. */
export interface LotStats {
  id: string; project: string; code: string; title: string; created_at: number;
  tasks: number; done: number; open: number;
  /** RG_26_06 : charge humaine estimée (heures), somme des tâches estimées ; null si aucune ne l'est. */
  estimate_h: number | null; estimated: number;
  /** Temps humain sur le lot : actif (revue comprise), dont revue, saisie manuelle. */
  human_ms: number; review_ms: number; manual_ms: number;
  /** RG_26_10 : charge estimée ÷ temps humain ; null sans estimation ou sous une minute de temps humain. */
  lever: number | null;
  /** RG_26_08 : temps machine cumulé et temps écoulé (première exécution → dernière fin, ou maintenant si le lot tourne). */
  machine_ms: number; elapsed_ms: number | null;
  /** RG_26_11 : tâches reprises (renvoyées par la revue ou relancées) sur les tâches lancées au moins une fois. */
  reworked: number; started: number; reworks: number; retries: number;
  /** Attentes de décision sur le lot. */
  decisions: number; wait_ms: number;
}

/** `priced` : exécutions dont l'équivalent coût est connu ; `flat` : exécutions couvertes par un abonnement (RG_26_04). */
export interface BoardRow { k: string; persona: string; provider: string; machine: string | null; user: string | null; project: string | null; t: number; input: number; cached: number; c: number; priced: number; flat: number; ms: number; runs: number }

export class UsageBoard {
  db: Db;
  projects: Projects;
  personas: Personas;
  prices: Record<string, Price> = {};
  private lastBeat = new Map<string, number>();

  constructor(db: Db, projects: Projects, personas: Personas, packDir: string) {
    this.db = db;
    this.projects = projects;
    this.personas = personas;
    try {
      const y = YAML.parse(readFileSync(join(packDir, 'config', 'pricing.yaml'), 'utf8')) as { models?: Record<string, Price> };
      this.prices = y?.models ?? {};
    } catch {
      /* pas de tarifs : seul le coût rapporté par le CLI compte */
    }
  }

  /**
   * RG_26_03 : équivalent coût d'une exécution d'après `pricing.yaml` (modèle `moteur/modèle`, ou `moteur/default`), quand
   * le CLI ne le rapporte pas. `input` compte toute l'entrée, cache compris : la part lue du cache et la part écrite ont
   * leur prix, à défaut celui de l'entrée. Null si un prix manque.
   */
  costOf(provider: string, model: string | null, u: Usage | null): number | null {
    if (!u) return null;
    const p = this.prices[`${provider}/${model ?? 'default'}`];
    if (!p || p.input == null || p.output == null) return null;
    const cached = u.cached_input ?? 0, written = u.cache_write ?? 0;
    const fresh = Math.max(0, (u.input ?? 0) - cached - written);
    return (fresh * p.input + cached * (p.cached_input ?? p.input) + written * (p.cache_write ?? p.input) + (u.output ?? 0) * p.output) / 1e6;
  }

  /**
   * Battement : ajoute le temps actif écoulé depuis le précédent, 15 s au plus, au compte, au projet, au lot au premier
   * plan et à l'heure ; `review` : passé sur la revue d'un plan ou d'un livrable. Un plan pas encore validé garde son
   * temps sous `plan:<id>`, reporté sur le lot à la validation.
   */
  beat(u: User, projectId: string | null, focus: Focus = {}): number {
    let lot = '';
    if (projectId) {
      const p = this.projects.get(projectId);
      if (!p || !this.projects.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
      if (focus.task_id) {
        const t = this.db.prepare('SELECT lot_id FROM tasks WHERE id = ? AND project_id = ?').get(String(focus.task_id), projectId) as { lot_id: string } | undefined;
        lot = t?.lot_id ?? '';
      } else if (focus.plan_id) {
        const pl = this.db.prepare('SELECT id, lot_id FROM plans WHERE id = ? AND project_id = ?').get(String(focus.plan_id), projectId) as { id: string; lot_id: string | null } | undefined;
        lot = pl ? (pl.lot_id ?? `plan:${pl.id}`) : '';
      }
    }
    const kind = focus.review && lot ? 'review' : 'active';
    const t = now(), last = this.lastBeat.get(u.id);
    // Deux onglets ou un battement en double : on ne compte pas deux fois la même seconde.
    if (last && t - last < BEAT_MS / 3) return 0;
    const add = last ? Math.min(BEAT_MS, t - last) : BEAT_MS;
    this.lastBeat.set(u.id, t);
    this.db
      .prepare('INSERT INTO human_time (user_id, project_id, lot_id, kind, hour, ms) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id, project_id, lot_id, kind, hour) DO UPDATE SET ms = ms + excluded.ms')
      .run(u.id, projectId ?? '', lot, kind, Math.floor(t / HOUR), add);
    return add;
  }

  /** Temps humain gardé sous `from` (un plan) reporté sur le lot `to`, à la validation du plan. */
  moveLot(from: string, to: string): void {
    this.db
      .prepare('INSERT INTO human_time (user_id, project_id, lot_id, kind, hour, ms) SELECT user_id, project_id, ?, kind, hour, ms FROM human_time WHERE lot_id = ? ON CONFLICT(user_id, project_id, lot_id, kind, hour) DO UPDATE SET ms = ms + excluded.ms')
      .run(to, from);
    this.db.prepare('DELETE FROM human_time WHERE lot_id = ?').run(from);
  }

  /** RG_26_05, decision_wait : une demande (plan, question d'une persona, revue, autorisation de fusion) a eu sa réponse. */
  decision(userId: string | null, projectId: string, lotId: string, kind: DecisionKind, askedAt: number, at = now()): void {
    this.db
      .prepare('INSERT INTO decisions (user_id, project_id, lot_id, kind, asked_at, answered_at, wait_ms) VALUES (?,?,?,?,?,?,?)')
      .run(userId, projectId, lotId, kind, askedAt, at, Math.max(0, at - askedAt));
  }

  // ---- saisie manuelle (RG_26_05, manual) : réunion, essai sur banc, travail hors outil ----------------------------------

  /** Saisies du compte sur les 90 derniers jours, les plus récentes d'abord ; un admin peut demander celles de tous. */
  manualList(u: User, all = false): ManualEntry[] {
    const floor = new Date(now() - MANUAL_DAYS * 86_400_000).toISOString().slice(0, 10);
    const rows = (all && u.role === 'admin'
      ? this.db.prepare('SELECT * FROM human_manual WHERE day >= ? ORDER BY day DESC, created_at DESC').all(floor)
      : this.db.prepare('SELECT * FROM human_manual WHERE user_id = ? AND day >= ? ORDER BY day DESC, created_at DESC').all(u.id, floor)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...(r as unknown as ManualEntry), project_id: (r.project_id as string) || null, lot_id: (r.lot_id as string) || null }));
  }

  manualAdd(u: User, b: { project_id?: unknown; lot_id?: unknown; day?: unknown; minutes?: unknown; label?: unknown }): ManualEntry {
    const minutes = Number(b.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes * 60_000 > MANUAL_MAX_MS) throw new Problem(400, 'invalid', 'Durée : de 1 minute à 12 heures, en minutes entières.');
    const day = String(b.day ?? '');
    const today = new Date(now() + 14 * HOUR).toISOString().slice(0, 10); // le jour local le plus avancé (UTC+14)
    const floor = new Date(now() - MANUAL_DAYS * 86_400_000).toISOString().slice(0, 10);
    if (!DAY.test(day) || Number.isNaN(Date.parse(day)) || day > today || day < floor) throw new Problem(400, 'invalid', 'Jour : aujourd’hui ou l’un des 90 derniers jours (AAAA-MM-JJ).');
    const label = String(b.label ?? '').trim().replace(/\s+/g, ' ');
    if (!label || label.length > 120) throw new Problem(400, 'invalid', 'Dis ce que c’était (120 caractères au plus) : réunion, essai sur banc…');
    let projectId = '', lotId = '';
    if (b.project_id != null && b.project_id !== '') {
      const p = this.projects.get(String(b.project_id));
      if (!p || !this.projects.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
      projectId = p.id;
      if (b.lot_id != null && b.lot_id !== '') {
        const l = this.db.prepare("SELECT id FROM lots WHERE id = ? AND project_id = ? AND kind = 'plan'").get(String(b.lot_id), p.id) as { id: string } | undefined;
        if (!l) throw new Problem(400, 'invalid', 'Ce lot n’est pas un lot du projet.');
        lotId = l.id;
      }
    } else if (b.lot_id) throw new Problem(400, 'invalid', 'Un lot se choisit avec son projet.');
    const e = { id: `hm-${randomUUID()}`, user_id: u.id, project_id: projectId, lot_id: lotId, day, ms: minutes * 60_000, label, created_at: now() };
    this.db.prepare('INSERT INTO human_manual (id, user_id, project_id, lot_id, day, ms, label, created_at) VALUES (?,?,?,?,?,?,?,?)').run(e.id, e.user_id, e.project_id, e.lot_id, e.day, e.ms, e.label, e.created_at);
    return { ...e, project_id: projectId || null, lot_id: lotId || null };
  }

  /** Une saisie se retire par son auteur, ou par un admin. */
  manualRemove(u: User, id: string): ManualEntry {
    const r = this.db.prepare('SELECT * FROM human_manual WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r || (r.user_id !== u.id && u.role !== 'admin')) throw new Problem(404, 'not_found', 'Saisie introuvable.');
    this.db.prepare('DELETE FROM human_manual WHERE id = ?').run(id);
    return { ...(r as unknown as ManualEntry), project_id: (r.project_id as string) || null, lot_id: (r.lot_id as string) || null };
  }

  /**
   * Tableau de bord : lignes par jour local (`tz` : décalage du navigateur, comme `getTimezoneOffset`), persona, moteur,
   * machine, compte et projet. `scope` : un projet, ou `all` (les projets visibles ; pour un admin, aussi les fils hors
   * projet). Les autres comptes ne sont nommés que pour un admin (RG_28_04).
   */
  board(u: User, scope: string, days: number, tz: number) {
    const visible = this.projects.list(u);
    let ids: string[];
    if (scope === 'all') ids = visible.map((p) => p.id);
    else {
      const p = visible.find((x) => x.id === scope);
      if (!p) throw new Problem(404, 'not_found', 'Projet introuvable.');
      ids = [p.id];
    }
    const withLoose = scope === 'all' && u.role === 'admin';
    const shift = Math.max(-840, Math.min(840, Math.round(tz || 0))) * 60_000;
    const dayOf = (ms: number) => new Date(ms - shift).toISOString().slice(0, 10);
    // Début du premier jour local de la période.
    const today = new Date(now() - shift);
    today.setUTCHours(0, 0, 0, 0);
    const since = today.getTime() + shift - (days - 1) * 86_400_000;
    const admin = u.role === 'admin';
    const who = (id: string | null) => (admin || id === u.id ? id : null);

    const inScope = `(t.project_id IN (${ids.map(() => '?').join(',') || "''"})${withLoose ? ' OR t.project_id IS NULL' : ''})`;
    const runs = this.db
      .prepare(
        `SELECT r.persona_id, r.provider, r.model, r.machine_uuid, r.user_id, t.project_id, r.usage, r.cost_usd, r.cost_source, r.wall_ms, r.created_at
         FROM runs r JOIN threads t ON t.id = r.thread_id
         WHERE r.created_at >= ? AND r.status IN ('done','error','cancelled') AND ${inScope}`,
      )
      .all(since, ...ids) as Array<{ persona_id: string; provider: string; model: string | null; machine_uuid: string | null; user_id: string; project_id: string | null; usage: string | null; cost_usd: number | null; cost_source: string | null; wall_ms: number | null; created_at: number }>;
    const rows = new Map<string, BoardRow>();
    for (const r of runs) {
      const k = dayOf(r.created_at), user = who(r.user_id);
      const key = [k, r.persona_id, r.provider, r.machine_uuid, user, r.project_id].join('\u0000');
      const row = rows.get(key) ?? { k, persona: r.persona_id, provider: r.provider, machine: r.machine_uuid, user, project: r.project_id, t: 0, input: 0, cached: 0, c: 0, priced: 0, flat: 0, ms: 0, runs: 0 };
      const usage = parse<Usage | null>(r.usage, null);
      row.t += (usage?.input ?? 0) + (usage?.output ?? 0);
      row.input += usage?.input ?? 0;
      row.cached += usage?.cached_input ?? 0;
      if (r.cost_usd != null) {
        row.c += r.cost_usd;
        row.priced++;
      }
      if (r.cost_source === 'forfait') row.flat++;
      row.ms += r.wall_ms ?? 0;
      row.runs++;
      rows.set(key, row);
    }

    // Temps humain mesuré : heures dans la période, ramenées au jour local ; `kind` actif ou revue, `lot` au premier plan.
    const inIds = `(project_id IN (${ids.map(() => '?').join(',') || "''"})${withLoose ? " OR project_id = ''" : ''})`;
    const lotOf = (l: string) => (l && !l.startsWith('plan:') ? l : null);
    const human = new Map<string, { k: string; user: string | null; project: string | null; lot: string | null; kind: 'active' | 'review'; ms: number }>();
    const beats = this.db
      .prepare(`SELECT user_id, project_id, lot_id, kind, hour, ms FROM human_time WHERE hour >= ? AND ${inIds}`)
      .all(Math.floor(since / HOUR), ...ids) as Array<{ user_id: string; project_id: string; lot_id: string; kind: 'active' | 'review'; hour: number; ms: number }>;
    for (const b of beats) {
      const k = dayOf(b.hour * HOUR), user = who(b.user_id), project = b.project_id || null, lot = lotOf(b.lot_id);
      const key = [k, user, project, lot, b.kind].join('\u0000');
      const h = human.get(key) ?? { k, user, project, lot, kind: b.kind, ms: 0 };
      h.ms += b.ms;
      human.set(key, h);
    }
    // Saisie manuelle : le jour est celui qu'a donné son auteur.
    const manual = new Map<string, { k: string; user: string | null; project: string | null; lot: string | null; ms: number }>();
    for (const m of this.db.prepare(`SELECT user_id, project_id, lot_id, day, ms FROM human_manual WHERE day >= ? AND ${inIds}`).all(dayOf(since), ...ids) as Array<{ user_id: string; project_id: string; lot_id: string; day: string; ms: number }>) {
      const user = who(m.user_id), project = m.project_id || null, lot = m.lot_id || null;
      const key = [m.day, user, project, lot].join('\u0000');
      const x = manual.get(key) ?? { k: m.day, user, project, lot, ms: 0 };
      x.ms += m.ms;
      manual.set(key, x);
    }
    // Attentes de décision : par jour de la réponse, compte, projet et type.
    const decisions = new Map<string, { k: string; user: string | null; project: string; kind: DecisionKind; n: number; wait_ms: number }>();
    for (const d of this.db.prepare(`SELECT user_id, project_id, kind, answered_at, wait_ms FROM decisions WHERE answered_at >= ? AND project_id IN (${ids.map(() => '?').join(',') || "''"})`).all(since, ...ids) as Array<{ user_id: string | null; project_id: string; kind: DecisionKind; answered_at: number; wait_ms: number }>) {
      const k = dayOf(d.answered_at), user = who(d.user_id);
      const key = [k, user, d.project_id, d.kind].join('\u0000');
      const x = decisions.get(key) ?? { k, user, project: d.project_id, kind: d.kind, n: 0, wait_ms: 0 };
      x.n++;
      x.wait_ms += d.wait_ms;
      decisions.set(key, x);
    }

    return {
      scope: scope === 'all' ? 'all' : ids[0],
      projects: ids,
      since,
      days,
      rows: [...rows.values()],
      human: [...human.values()],
      manual: [...manual.values()],
      decisions: [...decisions.values()],
      lots: this.lots(ids),
      budgets: this.budgets(),
    };
  }

  /**
   * Lots de plan des projets donnés : ceux des 90 derniers jours et ceux qui ont encore des tâches ouvertes, 40 au plus,
   * les plus récents d'abord. Leurs indicateurs portent sur toute leur durée, toutes personnes confondues (totaux d'équipe).
   */
  lots(ids: string[]): LotStats[] {
    if (!ids.length) return [];
    const q = ids.map(() => '?').join(',');
    const lots = this.db
      .prepare(
        `SELECT l.id, l.project_id, l.code, l.title, l.created_at FROM lots l WHERE l.kind = 'plan' AND l.project_id IN (${q})
           AND (l.created_at >= ? OR EXISTS (SELECT 1 FROM tasks t WHERE t.lot_id = l.id AND t.status NOT IN ('terminee','annulee')))
         ORDER BY l.created_at DESC LIMIT 40`,
      )
      .all(...ids, now() - 90 * 86_400_000) as Array<{ id: string; project_id: string; code: string; title: string; created_at: number }>;
    if (!lots.length) return [];
    const lq = lots.map(() => '?').join(','), lids = lots.map((l) => l.id);
    const by = <T>(rows: T[], key: (r: T) => string) => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
      return m;
    };
    type T = { id: string; lot_id: string; status: string; estimate_human_h: number | null; attempts: number; reworks: number; retries: number };
    const tasks = by(this.db.prepare(`SELECT id, lot_id, status, estimate_human_h, attempts, reworks, retries FROM tasks WHERE lot_id IN (${lq})`).all(...lids) as T[], (r) => r.lot_id);
    const runs = by(
      this.db
        .prepare(`SELECT t.lot_id, r.wall_ms, r.started_at, r.ended_at, r.status FROM runs r JOIN tasks t ON t.id = r.task_id WHERE t.lot_id IN (${lq})`)
        .all(...lids) as Array<{ lot_id: string; wall_ms: number | null; started_at: number | null; ended_at: number | null; status: string }>,
      (r) => r.lot_id,
    );
    const sum = (sql: string) => new Map((this.db.prepare(sql).all(...lids) as Array<{ lot_id: string; ms: number }>).map((r) => [r.lot_id, r.ms]));
    const active = sum(`SELECT lot_id, SUM(ms) AS ms FROM human_time WHERE lot_id IN (${lq}) GROUP BY lot_id`);
    const review = sum(`SELECT lot_id, SUM(ms) AS ms FROM human_time WHERE kind = 'review' AND lot_id IN (${lq}) GROUP BY lot_id`);
    const manual = sum(`SELECT lot_id, SUM(ms) AS ms FROM human_manual WHERE lot_id IN (${lq}) GROUP BY lot_id`);
    const waits = new Map(
      (this.db.prepare(`SELECT lot_id, COUNT(*) AS n, SUM(wait_ms) AS ms FROM decisions WHERE lot_id IN (${lq}) GROUP BY lot_id`).all(...lids) as Array<{ lot_id: string; n: number; ms: number }>).map((r) => [r.lot_id, r]),
    );
    return lots.map((l) => {
      const ts = (tasks.get(l.id) ?? []).filter((t) => t.status !== 'annulee');
      const est = ts.filter((t) => t.estimate_human_h != null && t.estimate_human_h > 0);
      const estimate_h = est.length ? est.reduce((a, t) => a + (t.estimate_human_h ?? 0), 0) : null;
      const rs = runs.get(l.id) ?? [];
      const starts = rs.map((r) => r.started_at).filter((x): x is number => x != null);
      const running = rs.some((r) => r.status === 'running' || r.status === 'queued') || ts.some((t) => !['terminee', 'echec', 'bloquee'].includes(t.status));
      const ends = rs.map((r) => r.ended_at).filter((x): x is number => x != null);
      const first = starts.length ? Math.min(...starts) : null;
      const last = running ? now() : ends.length ? Math.max(...ends) : null;
      const manual_ms = manual.get(l.id) ?? 0;
      const human_ms = (active.get(l.id) ?? 0) + manual_ms;
      const started = ts.filter((t) => t.attempts > 0);
      const w = waits.get(l.id);
      return {
        id: l.id, project: l.project_id, code: l.code, title: l.title, created_at: l.created_at,
        tasks: ts.length, done: ts.filter((t) => t.status === 'terminee').length, open: ts.filter((t) => t.status !== 'terminee').length,
        estimate_h, estimated: est.length,
        human_ms, review_ms: review.get(l.id) ?? 0, manual_ms,
        lever: estimate_h != null && human_ms >= LEVER_MIN_MS ? (estimate_h * HOUR) / human_ms : null,
        machine_ms: rs.reduce((a, r) => a + (r.wall_ms ?? 0), 0),
        elapsed_ms: first != null && last != null ? Math.max(0, last - first) : null,
        reworked: started.filter((t) => t.reworks > 0 || t.retries > 0).length, started: started.length,
        reworks: ts.reduce((a, t) => a + t.reworks, 0), retries: ts.reduce((a, t) => a + t.retries, 0),
        decisions: w?.n ?? 0, wait_ms: w?.ms ?? 0,
      };
    });
  }

  /**
   * RG_26_12 : budget du jour de chaque persona active, toutes exécutions confondues (le budget est celui de la fiche,
   * pas d'un projet), sur le jour local du serveur, comme les alertes à 80 % et 100 %.
   */
  budgets(): Record<string, { tokens: number; usd: number; tokens_per_day: number | null; usd_equiv_per_day: number | null; ratio: number }> {
    const start = new Date(now());
    start.setHours(0, 0, 0, 0);
    const used = new Map<string, { tokens: number; usd: number }>();
    for (const r of this.db.prepare("SELECT persona_id, usage, cost_usd FROM runs WHERE ended_at >= ? AND status IN ('done','error','cancelled')").all(start.getTime()) as Array<{ persona_id: string; usage: string | null; cost_usd: number | null }>) {
      const u = parse<Usage | null>(r.usage, null);
      const x = used.get(r.persona_id) ?? { tokens: 0, usd: 0 };
      x.tokens += (u?.input ?? 0) + (u?.output ?? 0);
      x.usd += r.cost_usd ?? 0;
      used.set(r.persona_id, x);
    }
    const out: ReturnType<UsageBoard['budgets']> = {};
    for (const p of this.personas.list()) {
      const x = used.get(p.id) ?? { tokens: 0, usd: 0 };
      const tpd = p.budget?.tokens_per_day > 0 ? p.budget.tokens_per_day : null;
      const upd = p.budget?.usd_equiv_per_day > 0 ? p.budget.usd_equiv_per_day : null;
      out[p.id] = { ...x, tokens_per_day: tpd, usd_equiv_per_day: upd, ratio: Math.max(tpd ? x.tokens / tpd : 0, upd ? x.usd / upd : 0) };
    }
    return out;
  }
}
