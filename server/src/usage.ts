// Consommation (lot W8, écran Consommation) : tokens, équivalent coût et temps machine des exécutions, temps humain actif
// mesuré par le cockpit (RG_26_05), budgets du jour des personas (RG_26_12). Ce que chacun voit suit RG_28_04 : les totaux
// de l'équipe sur les projets qu'il voit, sa propre part, et le détail par utilisateur pour les admins.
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

  /** Battement : ajoute le temps actif écoulé depuis le précédent, 15 s au plus, au compte, au projet et à l'heure. */
  beat(u: User, projectId: string | null): number {
    if (projectId) {
      const p = this.projects.get(projectId);
      if (!p || !this.projects.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
    }
    const t = now(), last = this.lastBeat.get(u.id);
    // Deux onglets ou un battement en double : on ne compte pas deux fois la même seconde.
    if (last && t - last < BEAT_MS / 3) return 0;
    const add = last ? Math.min(BEAT_MS, t - last) : BEAT_MS;
    this.lastBeat.set(u.id, t);
    this.db
      .prepare('INSERT INTO human_time (user_id, project_id, hour, ms) VALUES (?,?,?,?) ON CONFLICT(user_id, project_id, hour) DO UPDATE SET ms = ms + excluded.ms')
      .run(u.id, projectId ?? '', Math.floor(t / HOUR), add);
    return add;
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

    // Temps humain actif : heures dans la période, ramenées au jour local.
    const human = new Map<string, { k: string; user: string | null; project: string | null; ms: number }>();
    const beats = this.db
      .prepare(`SELECT user_id, project_id, hour, ms FROM human_time WHERE hour >= ? AND (project_id IN (${ids.map(() => '?').join(',') || "''"})${withLoose ? " OR project_id = ''" : ''})`)
      .all(Math.floor(since / HOUR), ...ids) as Array<{ user_id: string; project_id: string; hour: number; ms: number }>;
    for (const b of beats) {
      const k = dayOf(b.hour * HOUR), user = who(b.user_id), project = b.project_id || null;
      const key = [k, user, project].join('\u0000');
      const h = human.get(key) ?? { k, user, project, ms: 0 };
      h.ms += b.ms;
      human.set(key, h);
    }

    return {
      scope: scope === 'all' ? 'all' : ids[0],
      projects: ids,
      since,
      days,
      rows: [...rows.values()],
      human: [...human.values()],
      budgets: this.budgets(),
    };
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
