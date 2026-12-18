// Travail planifié (lot S2) : plans de la cheffe de projet, lots, tâches et dispatcher.
// RG_25_01 à 09 (plan, validation, dispatcher, brief, rapport, compte rendu, revue, relance), RG_33_11 et 13 (tâches du projet,
// demandes directes), RG_36_05 et 08 (sujet en réalisation).
//
// Plans et rapports arrivent comme un bloc ```json à la fin de la réponse de la persona, validé par les schémas du pack
// (plan.schema.json, report.schema.json). Cela marche avec tous les CLI ; la sortie structurée native viendra en renfort (S2b).

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ValidateFunction } from 'ajv';
import AjvModule from 'ajv/dist/2020.js';
import type { User } from './auth.ts';
import { type Db, json, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import type { Persona, Personas } from './personas.ts';
import { isLead, Problem, type Project, type Projects, type Sujets } from './projects.ts';
import { EFFORTS, type Effort, type Usage } from './protocol.ts';
import type { RunRow, Runs, ThreadRow } from './runs.ts';

const Ajv2020 = ((AjvModule as unknown as { default?: unknown }).default ?? AjvModule) as unknown as new (o: object) => { compile(s: object): ValidateFunction };

export type TaskStatus = 'a-faire' | 'prete' | 'en-cours' | 'en-revue' | 'terminee' | 'bloquee' | 'echec' | 'annulee';
const OPEN: TaskStatus[] = ['a-faire', 'prete', 'en-cours', 'en-revue', 'bloquee', 'echec'];

interface PlanTask {
  id: string;
  title: string;
  brief: string;
  acceptance: string[];
  assignee: string;
  effort: Effort;
  depends_on: string[];
  estimate_human_h: number;
  needs_review: boolean;
}
export interface PlanData {
  lot: { id: string; title: string; goal: string; is_new: boolean };
  summary: string;
  tasks: PlanTask[];
  risks: string[];
  questions_for_dp: string[];
}
interface Report {
  task_id: string;
  status: 'done' | 'partial' | 'blocked' | 'failed';
  summary: string;
  review: null | { verdict: 'approved' | 'approved_with_comments' | 'changes_requested'; findings: Array<{ file: string; line: number | null; severity: string; comment: string; suggestion: string | null }> };
  [k: string]: unknown;
}

export interface PlanRow {
  id: string;
  project_id: string;
  thread_id: string;
  sujet_id: string | null;
  run_id: string | null;
  proposed_by: string;
  data: PlanData;
  status: 'proposee' | 'validee' | 'refusee' | 'remplacee';
  decided_by: string | null;
  decided_at: number | null;
  response_ms: number | null;
  lot_id: string | null;
  created_at: number;
}
export interface LotRow {
  id: string;
  project_id: string;
  code: string;
  title: string;
  goal: string;
  kind: 'plan' | 'direct';
  sujet_id: string | null;
  created_at: number;
}
export interface TaskRow {
  id: string;
  project_id: string;
  lot_id: string;
  code: string;
  title: string;
  brief: string;
  acceptance: string[];
  assignee: string;
  effort: Effort;
  deps: string[];
  status: TaskStatus;
  estimate_human_h: number | null;
  needs_review: boolean;
  origin: 'plan' | 'direct';
  thread_id: string | null;
  run_id: string | null;
  report: Report | null;
  feedback: string | null;
  attempts: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  ended_at: number | null;
}

/** Blocs JSON d'un texte, dans l'ordre : blocs ```json (ou ``` contenant un objet), sinon le texte entier s'il est un objet. */
export function extractJson(text: string): unknown[] {
  const out: unknown[] = [];
  for (const m of text.matchAll(/```(?:json)?[ \t]*\n([\s\S]*?)```/g)) {
    try {
      const v = JSON.parse(m[1]);
      if (v && typeof v === 'object') out.push(v);
    } catch {
      /* bloc de code qui n'est pas du JSON */
    }
  }
  if (!out.length && text.trim().startsWith('{')) {
    try {
      out.push(JSON.parse(text.trim()));
    } catch {
      /* texte qui ressemble à du JSON sans en être */
    }
  }
  return out;
}

/** Effort ramené dans les bornes de la fiche (le plan peut demander plus ou moins que permis). */
export function clampTo(p: Persona, e: Effort): Effort {
  const i = EFFORTS.indexOf(e);
  const lo = EFFORTS.indexOf(p.effort_bounds[0]);
  const hi = EFFORTS.indexOf(p.effort_bounds[1]);
  return EFFORTS[Math.min(hi, Math.max(lo, i))];
}

const errorsOf = (v: ValidateFunction) => (v.errors ?? []).slice(0, 4).map((e) => `${e.instancePath || '/'} ${e.message}`).join(' ; ');

export class Work {
  db: Db;
  hub: Hub;
  projects: Projects;
  sujets: Sujets;
  runs: Runs;
  personas: Personas;
  validatePlan: ValidateFunction;
  validateReport: ValidateFunction;
  planSchema: string;
  reportSchema: string;
  /** Vrai pendant que le serveur crée ses propres demandes à la cheffe de projet (compte rendu) : pas de contexte ajouté. */
  private internal = false;

  constructor(db: Db, hub: Hub, projects: Projects, sujets: Sujets, runs: Runs, personas: Personas, packDir: string) {
    this.db = db;
    this.hub = hub;
    this.projects = projects;
    this.sujets = sujets;
    this.runs = runs;
    this.personas = personas;
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const plan = JSON.parse(readFileSync(join(packDir, 'schemas', 'plan.schema.json'), 'utf8'));
    const report = JSON.parse(readFileSync(join(packDir, 'schemas', 'report.schema.json'), 'utf8'));
    this.validatePlan = ajv.compile(plan);
    this.validateReport = ajv.compile(report);
    this.planSchema = JSON.stringify(plan);
    this.reportSchema = JSON.stringify(report);
  }

  /** Branche les points d'accroche dans les exécutions et les sujets. */
  install(): this {
    this.runs.hooks = {
      prompt: (thread, persona, prompt) => this.promptFor(thread, persona, prompt),
      directRequest: (thread, persona, run) => this.directRequest(thread, persona, run),
      finished: (run) => this.finished(run),
    };
    this.sujets.attachedLots = (s) => (this.db.prepare('SELECT COUNT(*) AS n FROM lots WHERE sujet_id = ?').get(s.id) as { n: number }).n;
    this.sujets.openTasks = (s) =>
      (
        this.db
          .prepare(`SELECT COUNT(*) AS n FROM tasks WHERE lot_id IN (SELECT id FROM lots WHERE sujet_id = ?) AND status IN (${OPEN.map(() => '?').join(',')})`)
          .get(s.id, ...OPEN) as { n: number }
      ).n;
    return this;
  }

  // ---- lecture ---------------------------------------------------------------------------------------------------------

  plan(id: string): PlanRow | null {
    const r = this.db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? ({ ...(r as unknown as PlanRow), data: parse<PlanData>(r.data as string, {} as PlanData) } as PlanRow) : null;
  }

  task(id: string): TaskRow | null {
    const r = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? this.taskOf(r) : null;
  }

  private taskOf(r: Record<string, unknown>): TaskRow {
    return {
      ...(r as unknown as TaskRow),
      acceptance: parse<string[]>(r.acceptance as string, []),
      deps: parse<string[]>(r.deps as string, []),
      report: parse<Report | null>(r.report as string | null, null),
      needs_review: !!r.needs_review,
    };
  }

  private lot(id: string): LotRow | null {
    return (this.db.prepare('SELECT * FROM lots WHERE id = ?').get(id) as LotRow | undefined) ?? null;
  }

  /** Consommation imputée à une tâche (RG_33_13) : somme de ses exécutions. */
  private usageOf(taskId: string): { runs: number; tokens: number; machine_ms: number; cost_usd: number } {
    const rows = this.db.prepare("SELECT usage, wall_ms, cost_usd FROM runs WHERE task_id = ? AND status IN ('done','error','cancelled')").all(taskId) as Array<{
      usage: string | null;
      wall_ms: number | null;
      cost_usd: number | null;
    }>;
    const acc = { runs: rows.length, tokens: 0, machine_ms: 0, cost_usd: 0 };
    for (const r of rows) {
      const u = parse<Usage | null>(r.usage, null);
      acc.tokens += (u?.input ?? 0) + (u?.output ?? 0);
      acc.machine_ms += r.wall_ms ?? 0;
      acc.cost_usd += r.cost_usd ?? 0;
    }
    return acc;
  }

  private visibleProject(id: string, u: User): Project {
    const p = this.projects.get(id);
    if (!p || !this.projects.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
    return p;
  }

  /** Kanban du projet (RG_33_11) : lots et tâches, avec la consommation imputée. */
  kanban(u: User, projectId: string): { lots: LotRow[]; tasks: Array<TaskRow & { usage: ReturnType<Work['usageOf']> }> } {
    const p = this.visibleProject(projectId, u);
    const lots = this.db.prepare('SELECT * FROM lots WHERE project_id = ? ORDER BY created_at').all(p.id) as unknown as LotRow[];
    const tasks = (this.db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at, rowid').all(p.id) as Array<Record<string, unknown>>).map((r) => {
      const t = this.taskOf(r);
      return { ...t, usage: this.usageOf(t.id) };
    });
    return { lots, tasks };
  }

  plansOf(u: User, projectId: string): PlanRow[] {
    const p = this.visibleProject(projectId, u);
    return (this.db.prepare('SELECT id FROM plans WHERE project_id = ? ORDER BY created_at DESC').all(p.id) as Array<{ id: string }>).map((r) => this.plan(r.id)!);
  }

  getPlan(u: User, id: string): PlanRow {
    const pl = this.plan(id);
    const t = pl ? this.runs.threadOf(pl.thread_id) : null;
    if (!pl || !t || !this.runs.canRead(t, u)) throw new Problem(404, 'not_found', 'Plan introuvable.');
    return pl;
  }

  getTask(u: User, id: string): TaskRow & { usage: ReturnType<Work['usageOf']> } {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    this.visibleProject(t.project_id, u);
    return { ...t, usage: this.usageOf(t.id) };
  }

  // ---- contexte de la cheffe de projet (RG_25_01) ---------------------------------------------------------------------------

  private promptFor(thread: ThreadRow, persona: Persona, prompt: string): string {
    if (this.internal || !thread.project_id || !isLead(persona)) return prompt;
    const p = this.projects.get(thread.project_id);
    if (!p) return prompt;
    const team = this.projects
      .team(p)
      .filter((x) => x.id !== persona.id)
      .map((x) => `- ${x.id} (${x.name}) : ${x.role}, effort ${x.effort_bounds[0]} à ${x.effort_bounds[1]}${x.review_by ? `, relu par ${x.review_by}` : ''}`);
    const lots = (this.db.prepare("SELECT * FROM lots WHERE project_id = ? AND kind = 'plan' ORDER BY created_at").all(p.id) as unknown as LotRow[]).map((l) => {
      const ts = (this.db.prepare('SELECT code, title, assignee, status FROM tasks WHERE lot_id = ? ORDER BY created_at, rowid').all(l.id) as Array<Record<string, string>>);
      const done = ts.filter((t) => t.status === 'terminee').length;
      const open = ts.filter((t) => t.status !== 'terminee' && t.status !== 'annulee').map((t) => `  - ${t.code} ${t.title} (${t.assignee}) : ${t.status}`);
      return [`- ${l.code} ${l.title} : ${done}/${ts.length} tâches terminées`, ...open].join('\n');
    });
    return [
      `## État du projet ${p.name}`,
      `Équipe disponible :\n${team.join('\n') || '- (aucune autre persona)'}`,
      `Lots ouverts :\n${lots.join('\n') || '- (aucun)'}`,
      '',
      'Quand tu proposes un plan, termine ta réponse par un bloc ```json qui contient l’objet du plan, conforme à ce schéma ; ' +
        'les tâches ne vont qu’aux personas de l’équipe ci-dessus :',
      this.planSchema,
      '',
      '---',
      '',
      prompt,
    ].join('\n');
  }

  // ---- plans (RG_25_02, RG_25_03) -----------------------------------------------------------------------------------------------

  /** Problèmes d'un plan au regard du projet : équipe, identifiants, dépendances. */
  private planIssues(p: Project, data: PlanData): string[] {
    const issues: string[] = [];
    const team = new Set(this.projects.team(p).map((x) => x.id));
    const ids = new Set<string>();
    for (const t of data.tasks) {
      if (ids.has(t.id)) issues.push(`identifiant de tâche en double : ${t.id}`);
      ids.add(t.id);
      if (!team.has(t.assignee)) issues.push(`${t.id} confiée à ${t.assignee}, hors de l’équipe active du projet`);
    }
    for (const t of data.tasks) for (const d of t.depends_on) if (!ids.has(d)) issues.push(`${t.id} dépend de ${d}, absente du plan`);
    // Cycle : parcours en profondeur.
    const state = new Map<string, number>();
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    const visit = (id: string): boolean => {
      if (state.get(id) === 1) return true;
      if (state.get(id) === 2) return false;
      state.set(id, 1);
      for (const d of byId.get(id)?.depends_on ?? []) if (byId.has(d) && visit(d)) return true;
      state.set(id, 2);
      return false;
    };
    if (data.tasks.some((t) => visit(t.id))) issues.push('les dépendances forment un cycle');
    return issues;
  }

  private announcePlan(pl: PlanRow): void {
    const p = this.projects.get(pl.project_id);
    this.hub.broadcast({ type: 'plan.updated', plan: pl }, { userIds: this.runs.audienceOf(pl.thread_id).concat(p ? [p.supervisor_id] : []) });
  }

  /** Une réponse de la cheffe de projet contient un plan : il est enregistré « proposé » et affiché dans le fil. */
  private proposeFrom(run: RunRow, thread: ThreadRow): void {
    const p = this.projects.get(thread.project_id!);
    if (!p) return;
    const blocks = extractJson(run.text ?? '').filter((b) => typeof b === 'object' && b !== null && 'tasks' in (b as object));
    if (!blocks.length) return;
    const data = blocks[blocks.length - 1] as PlanData;
    if (!this.validatePlan(data)) {
      this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, text: `Le plan proposé n’est pas conforme au schéma : ${errorsOf(this.validatePlan)}.`, run_id: run.id });
      return;
    }
    const issues = this.planIssues(p, data);
    if (issues.length) {
      this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, text: `Le plan proposé ne peut pas être validé : ${issues.join(' ; ')}.`, run_id: run.id });
      return;
    }
    // Un nouveau plan dans le même fil remplace celui qui attendait encore.
    for (const old of this.db.prepare("SELECT id FROM plans WHERE thread_id = ? AND status = 'proposee'").all(thread.id) as Array<{ id: string }>) {
      this.db.prepare("UPDATE plans SET status = 'remplacee' WHERE id = ?").run(old.id);
      this.announcePlan(this.plan(old.id)!);
    }
    const id = `pl-${randomUUID()}`;
    this.db
      .prepare('INSERT INTO plans (id, project_id, thread_id, sujet_id, run_id, proposed_by, data, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, p.id, thread.id, thread.sujet_id, run.id, run.persona_id, json(data), 'proposee', now());
    const hours = data.tasks.reduce((a, t) => a + t.estimate_human_h, 0);
    this.runs.addMessage({
      thread_id: thread.id,
      from_kind: 'system',
      from_id: null,
      text: `Plan proposé : ${data.lot.title} — ${data.tasks.length} tâche(s), ${String(hours).replace('.', ',')} h de charge humaine estimée. À valider, amender ou refuser.`,
      run_id: run.id,
      meta: { card: 'plan', plan_id: id },
    });
    this.announcePlan(this.plan(id)!);
  }

  /** RG_25_03 : la personne du fil (ou le superviseur, un admin) valide, amende ou refuse ; le temps de réponse est mesuré. */
  decide(u: User, planId: string, body: { action?: string; plan?: PlanData }): PlanRow {
    const pl = this.getPlan(u, planId);
    const p = this.projects.writable(pl.project_id, u);
    const thread = this.runs.threadOf(pl.thread_id)!;
    if (thread.user_id !== u.id && !this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls la personne du fil, le superviseur ou un admin décident du plan.');
    if (pl.status !== 'proposee') throw new Problem(409, 'decided', 'Ce plan n’attend plus de décision.');
    const t = now();
    if (body.action === 'refuse') {
      this.db.prepare("UPDATE plans SET status = 'refusee', decided_by = ?, decided_at = ?, response_ms = ? WHERE id = ?").run(u.id, t, t - pl.created_at, pl.id);
      this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, text: `Plan refusé par ${u.name}.`, meta: { card: 'plan', plan_id: pl.id } });
      const after = this.plan(pl.id)!;
      this.announcePlan(after);
      return after;
    }
    if (body.action !== 'validate') throw new Problem(400, 'invalid', 'Action : validate ou refuse.');
    let data = pl.data;
    if (body.plan) {
      if (!this.validatePlan(body.plan)) throw new Problem(400, 'invalid', `Plan amendé non conforme : ${errorsOf(this.validatePlan)}.`);
      data = body.plan;
    }
    const issues = this.planIssues(p, data);
    if (issues.length) throw new Problem(400, 'invalid', `Plan invalide : ${issues.join(' ; ')}.`);

    const sujet = pl.sujet_id ? (this.db.prepare('SELECT id, title FROM sujets WHERE id = ?').get(pl.sujet_id) as { id: string; title: string } | undefined) : undefined;
    this.db.exec('BEGIN');
    let lotId: string;
    try {
      const existing = !data.lot.is_new
        ? (this.db.prepare("SELECT id FROM lots WHERE project_id = ? AND code = ? AND kind = 'plan' ORDER BY created_at DESC").get(p.id, data.lot.id) as { id: string } | undefined)
        : undefined;
      lotId = existing?.id ?? `lot-${randomUUID()}`;
      if (!existing) {
        // RG_36_08 : le plan validé dans le fil d'un sujet forme un lot « Sujet · titre » rattaché au sujet.
        const title = sujet ? `Sujet · ${sujet.title}` : data.lot.title;
        this.db.prepare('INSERT INTO lots (id, project_id, code, title, goal, kind, sujet_id, created_at) VALUES (?,?,?,?,?,?,?,?)').run(lotId, p.id, data.lot.id, title, data.lot.goal, 'plan', sujet?.id ?? null, t);
      }
      const ids = new Map(data.tasks.map((x) => [x.id, `tk-${randomUUID()}`]));
      for (const x of data.tasks) {
        const persona = this.personas.get(x.assignee)!;
        this.db
          .prepare(
            `INSERT INTO tasks (id, project_id, lot_id, code, title, brief, acceptance, assignee, effort, deps, status, estimate_human_h, needs_review, origin, created_by, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            ids.get(x.id)!,
            p.id,
            lotId,
            x.id,
            x.title,
            x.brief,
            json(x.acceptance),
            x.assignee,
            clampTo(persona, x.effort),
            json(x.depends_on.map((d) => ids.get(d)!)),
            x.depends_on.length ? 'a-faire' : 'prete',
            x.estimate_human_h,
            x.needs_review ? 1 : 0,
            'plan',
            u.id,
            t,
            t,
          );
      }
      this.db.prepare("UPDATE plans SET status = 'validee', data = ?, decided_by = ?, decided_at = ?, response_ms = ?, lot_id = ? WHERE id = ?").run(json(data), u.id, t, t - pl.created_at, lotId, pl.id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    const lot = this.lot(lotId)!;
    this.runs.addMessage({
      thread_id: thread.id,
      from_kind: 'system',
      from_id: null,
      text: `Plan validé par ${u.name} : lot ${lot.code} « ${lot.title} », ${data.tasks.length} tâche(s) au kanban du projet.`,
      meta: { card: 'plan', plan_id: pl.id, lot_id: lotId },
    });
    for (const r of this.db.prepare('SELECT id FROM tasks WHERE lot_id = ?').all(lotId) as Array<{ id: string }>) this.announceTask(r.id);
    const after = this.plan(pl.id)!;
    this.announcePlan(after);
    if (sujet) this.touchSujet(sujet.id);
    this.dispatch();
    return after;
  }

  private touchSujet(id: string): void {
    this.db.prepare('INSERT INTO sujet_events (sujet_id, at, by_id, what) VALUES (?,?,?,?)').run(id, now(), null, 'Plan validé : sujet en réalisation');
    this.db.prepare('UPDATE sujets SET updated_at = ? WHERE id = ?').run(now(), id);
    const s = this.db.prepare('SELECT * FROM sujets WHERE id = ?').get(id) as never;
    const p = this.projects.get((s as { project_id: string }).project_id);
    const view = this.sujets.view(s);
    this.hub.broadcast({ type: 'sujet.updated', sujet: view }, { userIds: [view.assignee_id, view.created_by, ...(p ? [p.supervisor_id] : [])] });
  }

  // ---- tâches --------------------------------------------------------------------------------------------------------------------

  private announceTask(id: string): void {
    const t = this.task(id);
    if (!t) return;
    const p = this.projects.get(t.project_id);
    if (p) this.hub.broadcast({ type: 'task.updated', task: { ...t, usage: this.usageOf(t.id) } }, { userIds: this.projects.audience(p) });
  }

  private setTask(id: string, patch: Record<string, unknown>): TaskRow {
    const keys = Object.keys(patch);
    const vals = keys.map((k) => (patch[k] !== null && typeof patch[k] === 'object' ? json(patch[k]) : patch[k]));
    this.db.prepare(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...(vals as never[]), now(), id);
    this.announceTask(id);
    return this.task(id)!;
  }

  /** La tâche `t` est-elle la revue de `dep` ? Oui si elle revient à la persona qui relit l'auteur de `dep` (review_by). */
  private isReviewOf(t: TaskRow, dep: TaskRow): boolean {
    return this.personas.get(dep.assignee)?.review_by === t.assignee;
  }

  /** Une dépendance est satisfaite quand elle est terminée ; une revue peut partir dès que la tâche relue attend sa revue. */
  private depsSatisfied(t: TaskRow): boolean {
    return t.deps.every((d) => {
      const dep = this.task(d);
      return !!dep && (dep.status === 'terminee' || (dep.status === 'en-revue' && this.isReviewOf(t, dep)));
    });
  }

  /**
   * RG_25_04 : lance les tâches dont les dépendances sont satisfaites, une seule à la fois par persona (une session reste
   * séquentielle) ; les créneaux des machines sont gérés par la file des exécutions.
   */
  dispatch(): void {
    for (const r of this.db.prepare("SELECT * FROM tasks WHERE origin = 'plan' AND status = 'a-faire' ORDER BY created_at, rowid").all() as Array<Record<string, unknown>>) {
      const t = this.taskOf(r);
      if (this.depsSatisfied(t)) this.setTask(t.id, { status: 'prete' });
    }
    const busy = new Set((this.db.prepare("SELECT DISTINCT assignee FROM tasks WHERE origin = 'plan' AND status = 'en-cours'").all() as Array<{ assignee: string }>).map((x) => x.assignee));
    for (const r of this.db.prepare("SELECT * FROM tasks WHERE origin = 'plan' AND status = 'prete' ORDER BY created_at, rowid").all() as Array<Record<string, unknown>>) {
      const t = this.taskOf(r);
      if (busy.has(t.assignee)) continue;
      const p = this.projects.get(t.project_id);
      const persona = this.personas.get(t.assignee);
      if (!p || p.status === 'archive' || !persona || persona.status !== 'active') continue;
      this.start(t, p, persona);
      busy.add(t.assignee);
    }
  }

  /** RG_25_05 : chaque exécution reçoit un brief autonome et la consigne de rendre un rapport. */
  private start(t: TaskRow, p: Project, persona: Persona): void {
    const owner = t.created_by ?? p.supervisor_id;
    const threadId = t.thread_id ?? this.runs.createThread(owner, persona.id, `${t.code} · ${t.title}`, { project_id: p.id, kind: 'tache' }).id;
    const lot = this.lot(t.lot_id)!;
    const reviewed = t.deps.map((d) => this.task(d)!).filter((d) => d.status === 'en-revue' && this.isReviewOf(t, d));
    const prompt = [
      `# Tâche ${t.code} · ${t.title}`,
      `Projet : ${p.name} (dépôt ${p.repo_url}, branche ${p.main_branch}). Lot ${lot.code} « ${lot.title} »${lot.goal ? ` : ${lot.goal}` : ''}.`,
      '',
      t.brief,
      '',
      'Critères d’acceptation :',
      ...t.acceptance.map((a) => `- ${a}`),
      ...(reviewed.length ? ['', 'Tu relis :', ...reviewed.map((d) => `- ${d.code} · ${d.title} (${d.assignee}) : ${d.report?.summary ?? 'pas de rapport'}`)] : []),
      ...(t.feedback ? ['', 'Corrections demandées à la tentative précédente :', t.feedback] : []),
      ...(persona.paths.length ? ['', `Fichiers et dossiers concernés : ${persona.paths.join(', ')}`] : []),
      '',
      `Termine ta réponse par un bloc \`\`\`json contenant ton rapport de fin de tâche (task_id « ${t.code} »), conforme à ce schéma :`,
      this.reportSchema,
    ].join('\n');
    const run = this.runs.createRun(owner, threadId, persona, clampTo(persona, t.effort), prompt, t.id);
    this.setTask(t.id, { status: 'en-cours', thread_id: threadId, run_id: run.id, started_at: now(), attempts: t.attempts + 1 });
    this.runs.dispatch(run.id);
  }

  /** RG_33_13 : une demande directe à une persona du projet (hors cheffe de projet) devient une tâche « Demandes directes ». */
  private directRequest(thread: ThreadRow, persona: Persona, run: RunRow): void {
    if (isLead(persona) || !thread.project_id || thread.kind === 'tache') return;
    let lot = this.db.prepare("SELECT id FROM lots WHERE project_id = ? AND kind = 'direct'").get(thread.project_id) as { id: string } | undefined;
    if (!lot) {
      lot = { id: `lot-${randomUUID()}` };
      this.db.prepare('INSERT INTO lots (id, project_id, code, title, goal, kind, created_at) VALUES (?,?,?,?,?,?,?)').run(lot.id, thread.project_id, 'DD', 'Demandes directes', '', 'direct', now());
    }
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE lot_id = ?').get(lot.id) as { n: number }).n;
    const id = `tk-${randomUUID()}`;
    const title = run.prompt.replace(/\s+/g, ' ').trim().slice(0, 80);
    const t = now();
    this.db
      .prepare(
        `INSERT INTO tasks (id, project_id, lot_id, code, title, brief, assignee, effort, status, origin, thread_id, run_id, attempts, created_by, created_at, updated_at, started_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(id, thread.project_id, lot.id, `D${n + 1}`, title, run.prompt, persona.id, run.effort, 'en-cours', 'direct', thread.id, run.id, 1, run.user_id, t, t, t);
    this.db.prepare('UPDATE runs SET task_id = ? WHERE id = ?').run(id, run.id);
    this.announceTask(id);
  }

  // ---- fin d'exécution (RG_25_06 à 09) ---------------------------------------------------------------------------------------

  private finished(run: RunRow): void {
    if (run.task_id) {
      this.taskRunFinished(run);
      return;
    }
    const thread = this.runs.threadOf(run.thread_id);
    const persona = this.personas.get(run.persona_id);
    if (run.status === 'done' && thread?.project_id && persona && isLead(persona) && thread.kind !== 'tache') this.proposeFrom(run, thread);
  }

  private taskRunFinished(run: RunRow): void {
    const t = this.task(run.task_id!);
    if (!t || t.run_id !== run.id) return;
    const ended = now();
    if (t.origin === 'direct') {
      this.setTask(t.id, { status: run.status === 'done' ? 'terminee' : run.status === 'cancelled' ? 'annulee' : 'echec', ended_at: ended });
      return;
    }
    if (run.status !== 'done') {
      this.setTask(t.id, { status: run.status === 'cancelled' ? 'annulee' : 'echec', ended_at: ended, feedback: run.error ?? t.feedback });
      this.dispatch();
      return;
    }
    const reports = extractJson(run.text ?? '').filter((b) => this.validateReport(b)) as Report[];
    const report = reports[reports.length - 1];
    if (!report) {
      this.validateReport(extractJson(run.text ?? '').pop() ?? {});
      const why = `Rapport de fin de tâche absent ou non conforme (${errorsOf(this.validateReport) || 'aucun bloc JSON'}) : la tâche attend une vérification.`;
      this.setTask(t.id, { status: 'bloquee', ended_at: ended, feedback: why });
      this.runs.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, text: why, run_id: run.id });
      this.dispatch();
      return;
    }
    const next: TaskStatus = report.status === 'done' ? (t.needs_review ? 'en-revue' : 'terminee') : report.status === 'failed' ? 'echec' : 'bloquee';
    let after = this.setTask(t.id, { status: next, report, ended_at: ended });
    // RG_25_08 : une revue tranche le sort de la tâche relue.
    for (const dep of t.deps.map((d) => this.task(d)!).filter((d) => d && d.status === 'en-revue' && this.isReviewOf(t, d))) {
      const verdict = report.review?.verdict;
      if (verdict === 'approved' || verdict === 'approved_with_comments') {
        this.setTask(dep.id, { status: 'terminee' });
      } else if (verdict === 'changes_requested') {
        const findings = (report.review?.findings ?? []).map((f) => `- ${f.file}${f.line ? `:${f.line}` : ''} (${f.severity}) ${f.comment}${f.suggestion ? ` → ${f.suggestion}` : ''}`);
        this.setTask(dep.id, { status: 'prete', feedback: [report.summary, ...findings].join('\n') });
        // La revue repassera une fois les corrections faites.
        after = this.setTask(t.id, { status: 'a-faire' });
      }
    }
    this.notifyLead(after, run);
    this.dispatch();
  }

  /** RG_25_06 / 07 : la cheffe de projet reçoit le rapport et les chiffres du serveur, et rend compte dans le fil du plan. */
  private notifyLead(t: TaskRow, run: RunRow): void {
    const p = this.projects.get(t.project_id);
    const lead = p ? this.projects.lead(p) : null;
    const plan = this.db.prepare("SELECT thread_id FROM plans WHERE lot_id = ? AND status = 'validee' ORDER BY decided_at DESC").get(t.lot_id) as { thread_id: string } | undefined;
    if (!p || !lead || !plan || p.status === 'archive') return;
    const thread = this.runs.threadOf(plan.thread_id);
    if (!thread) return;
    const lot = this.lot(t.lot_id)!;
    const counts = this.db.prepare('SELECT status, COUNT(*) AS n FROM tasks WHERE lot_id = ? GROUP BY status').all(t.lot_id) as Array<{ status: string; n: number }>;
    const total = counts.reduce((a, c) => a + c.n, 0);
    const done = counts.find((c) => c.status === 'terminee')?.n ?? 0;
    const u = this.usageOf(t.id);
    const prompt = [
      `Rapport de fin de tâche ${t.code} · ${t.title} (${t.assignee}), statut dans le kanban : ${t.status}.`,
      '```json',
      JSON.stringify(t.report),
      '```',
      `Chiffres du serveur : ${u.tokens} tokens, ${u.cost_usd.toFixed(2)} $ équivalent, ${Math.round(u.machine_ms / 1000)} s de temps machine, ${t.estimate_human_h ?? 0} h de charge humaine estimée.`,
      `Avancement du lot ${lot.code} « ${lot.title} » : ${done} tâche(s) terminée(s) sur ${total}.`,
      'Rédige ton compte rendu de fin de tâche.',
    ].join('\n');
    this.internal = true;
    try {
      const r = this.runs.createRun(thread.user_id, thread.id, lead, clampTo(lead, 'low'), prompt);
      this.runs.dispatch(r.id);
    } finally {
      this.internal = false;
    }
    void run;
  }

  // ---- gestes sur les tâches (RG_25_09) --------------------------------------------------------------------------------------

  private manageable(u: User, id: string): { t: TaskRow; p: Project } {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u) && t.created_by !== u.id) throw new Problem(403, 'forbidden', 'Seuls le superviseur, un admin ou la personne qui a lancé la tâche agissent dessus.');
    return { t, p };
  }

  /** Une tâche échouée, bloquée ou annulée repart de « prête », éventuellement réassignée. */
  retry(u: User, id: string, body: { assignee?: string }): TaskRow {
    const { t, p } = this.manageable(u, id);
    if (t.origin !== 'plan') throw new Problem(409, 'direct', 'Une demande directe se relance en écrivant à nouveau dans son fil.');
    if (!['echec', 'bloquee', 'annulee'].includes(t.status)) throw new Problem(409, 'state', 'Seule une tâche en échec, bloquée ou annulée se relance.');
    const assignee = body.assignee ?? t.assignee;
    if (!this.projects.team(p).some((x) => x.id === assignee)) throw new Problem(400, 'invalid', 'La persona doit faire partie de l’équipe active du projet.');
    // Nouvelle persona : nouveau fil, donc nouvelle session.
    const after = this.setTask(t.id, { assignee, status: 'a-faire', thread_id: assignee === t.assignee ? t.thread_id : null });
    this.dispatch();
    return this.task(after.id)!;
  }

  cancel(u: User, id: string): TaskRow {
    const { t } = this.manageable(u, id);
    if (t.status === 'terminee' || t.status === 'annulee') throw new Problem(409, 'state', 'La tâche est déjà close.');
    if (t.status === 'en-cours' && t.run_id) {
      const r = this.runs.cancel(t.run_id);
      // En file : l'annulation est immédiate ; en cours : la tâche passe « annulée » à la fin de l'exécution.
      if (r?.status === 'cancelled') return this.task(t.id)!;
      return t;
    }
    const after = this.setTask(t.id, { status: 'annulee', ended_at: now() });
    this.dispatch();
    return after;
  }

  /** Le superviseur ou un admin clôt une tâche à la main (rapport vérifié hors du cockpit, par exemple). */
  close(u: User, id: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet ou un admin clôturent une tâche à la main.');
    if (t.status === 'en-cours') throw new Problem(409, 'state', 'Annule d’abord l’exécution en cours.');
    const after = this.setTask(t.id, { status: 'terminee', ended_at: now() });
    this.dispatch();
    return after;
  }
}
