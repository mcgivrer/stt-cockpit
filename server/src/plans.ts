// Travail planifié (lot S2) : plans de la cheffe de projet, lots, tâches et dispatcher.
// RG_25_01 à 09 (plan, validation, dispatcher, brief, rapport, compte rendu, revue, relance), RG_33_11 et 13 (tâches du projet,
// demandes directes), RG_36_05 et 08 (sujet en réalisation).
//
// Plans et rapports (S2b) : le serveur impose un schéma de sortie aux CLI qui savent le suivre (Claude Code `--json-schema`,
// Codex `--output-schema`) ; pour les autres, il lit le dernier bloc ```json de la réponse. Dans les deux cas, l'objet est
// revalidé par les schémas du pack (plan.schema.json, report.schema.json).
//
// Worktrees, branches et fusion (S3, RG_33_05 à 08, RG_33_12, RG_33_14) : chaque tâche d'une persona qui écrit a sa branche
// `persona/<persona>/<tâche>-<titre>` ; le runner commite et pousse après chaque exécution. La tâche relue attend la
// validation humaine de sa revue, puis la fusion par le superviseur ou un admin. Toute fusion attend l'autorisation du DP
// (superviseur ou admin) : tâche sans relecteur, demande de la cheffe de projet, fusion qui repart après une résolution.
// Conflit ou vérification en échec : une tâche de résolution part chez la persona auteur.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ValidateFunction } from 'ajv';
import AjvModule from 'ajv/dist/2020.js';
import type { Audit } from './audit.ts';
import type { User } from './auth.ts';
import { type Card, type CardAction, cleanCard } from './cards.ts';
import { type Db, json, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import type { Link, Notifications } from './notifications.ts';
import type { Persona, Personas } from './personas.ts';
import { MAX_PROMPT_CHANGES, type Prompts } from './prompts.ts';
import { isLead, Problem, type Project, type Projects, type Sujets } from './projects.ts';
import { EFFORTS, type Effort, type Person, type RunnerToServer, type Usage, type Workspace } from './protocol.ts';
import type { Repos } from './repos.ts';
import type { RunExtras, RunOutput, RunRow, Runs, ThreadRow } from './runs.ts';
import type { UsageBoard } from './usage.ts';

const Ajv2020 = ((AjvModule as unknown as { default?: unknown }).default ?? AjvModule) as unknown as new (o: object) => { compile(s: object): ValidateFunction };

export type TaskStatus = 'a-faire' | 'prete' | 'en-cours' | 'en-revue' | 'terminee' | 'bloquee' | 'echec' | 'annulee';
const OPEN: TaskStatus[] = ['a-faire', 'prete', 'en-cours', 'en-revue', 'bloquee', 'echec'];
const STATUS_LABEL: Record<TaskStatus, string> = {
  'a-faire': 'à faire',
  prete: 'prête',
  'en-cours': 'en cours',
  'en-revue': 'en revue',
  terminee: 'terminée',
  bloquee: 'bloquée',
  echec: 'en échec',
  annulee: 'annulée',
};
const MOVE_LABEL: Record<string, string> = { 'en-cours': 'En cours', 'a-faire': 'À faire', annulee: 'Annulée', terminee: 'Terminée', 'en-revue': 'En revue', fusionnee: 'Fusion' };
/** Où en est la branche d'une tâche en revue, pour la cheffe de projet. */
const MERGE_LABEL: Record<MergeState, string> = {
  ouverte: 'revue de la persona relectrice attendue',
  'revue-approuvee': 'revue approuvée par la persona relectrice, fusion possible',
  'revue-validee': 'revue validée par un humain, fusion possible',
  'a-autoriser': 'fusion demandée, en attente de l’autorisation du DP',
  refusee: 'fusion refusée par le DP',
  'a-fusionner': 'fusion autorisée, envoyée à une machine',
  'en-cours': 'fusion en cours',
  fusionnee: 'fusionnée',
  conflit: 'fusion en conflit, résolution en cours',
  'tests-ko': 'vérification du dépôt en échec, résolution en cours',
  erreur: 'fusion impossible, le superviseur doit intervenir',
};
/** Déplacements au plus par réponse de la cheffe de projet. */
const MAX_MOVES = 20;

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
  /** Compte dont le message a produit le plan (celui de l'exécution de la cheffe de projet). */
  requested_by: string | null;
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
  /** RG_33_05 : branche de la tâche (null pour une persona en lecture seule et pour les demandes directes). */
  branch: string | null;
  /** Dossier du worktree sur la machine, et la machine qui l'a. */
  wt_key: string | null;
  wt_machine: string | null;
  head: string | null;
  commits: number;
  files: string[];
  /** Demande de fusion : ouverte, revue-approuvee (relecteur), revue-validee (membre), a-autoriser (attend le DP), refusee
   *  (par le DP), a-fusionner (autorisée), en-cours, fusionnee, conflit, tests-ko, erreur. */
  merge_state: MergeState | null;
  merge_note: string | null;
  review_ok_by: string | null;
  merged_by: string | null;
  merged_at: number | null;
  /** Tâche de résolution : la tâche dont la fusion a échoué. */
  resolves: string | null;
  /** RG_26_11 : renvois par la revue (relecteur ou humain) et relances après un échec. */
  reworks: number;
  retries: number;
  /** Depuis quand la revue attend un humain (RG_26_05, decision_wait). */
  review_asked_at: number | null;
  /** Remise au backlog : la tâche ne part pas d'elle-même, même quand le lancement du projet est automatique. */
  held: boolean;
  /** Fusion demandée par la cheffe de projet (sa persona), autorisée ensuite par le DP. */
  merged_by_persona: string | null;
  /** Depuis quand la fusion attend l'autorisation du DP (RG_26_05, decision_wait). */
  merge_asked_at: number | null;
}

export type TaskView = TaskRow & { usage: { runs: number; tokens: number; machine_ms: number; cost_usd: number }; run_machine: string | null };

export type MergeState = 'ouverte' | 'revue-approuvee' | 'revue-validee' | 'a-autoriser' | 'refusee' | 'a-fusionner' | 'en-cours' | 'fusionnee' | 'conflit' | 'tests-ko' | 'erreur';
type MergeResult = Extract<RunnerToServer, { type: 'merge.result' }>;

/** Schéma tel que les CLI l'acceptent : sans `$schema` ni `$id` (le mode strict d'OpenAI les refuse). */
function cliSchema(s: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _a, $id: _b, ...rest } = s;
  return rest;
}

/** « Ajouter la file d'attente » -> « ajouter-la-file-d-attente » (noms de branche). */
export function slug(s: string, max = 40): string {
  const out = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return out || 'tache';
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
  repos: Repos | null = null;
  /** Lot S4 : notifications (RG_35). */
  notes: Notifications | null = null;
  /** Journal d'audit : les fusions réussies y sont inscrites (RG_05_14). */
  audit: Audit | null = null;
  /** Indicateurs : attentes de décision (RG_26_05) et temps humain d'un plan reporté sur son lot. */
  usage: UsageBoard | null = null;
  validatePlan: ValidateFunction;
  validateReport: ValidateFunction;
  validateLead: ValidateFunction;
  planSchema: string;
  reportSchema: string;
  /** Schémas passés aux CLI : rapport de tâche, et réponse de la cheffe de projet `{reply, plan}`. */
  reportOutput: Record<string, unknown>;
  leadOutput: Record<string, unknown>;
  /** Fusions envoyées à un runner : identifiant de la demande -> tâche et machine. */
  private pendingMerges = new Map<string, { task_id: string; uuid: string }>();
  /** Vrai pendant que le serveur crée ses propres demandes à la cheffe de projet (compte rendu) : pas de contexte ajouté. */
  private internal = false;
  /** RG_30_18 : propositions de prompt de la cheffe de projet. */
  prompts: Prompts | null = null;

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
    this.reportOutput = cliSchema(report);
    // Toutes les réponses de la cheffe de projet n'ont pas de plan : `plan` vaut null quand elle répond ou pose des questions.
    // Les déplacements de tâches dans le kanban valent null quand elle n'en demande pas.
    const moves = {
      description: 'Les tâches à déplacer dans le kanban, sinon null.',
      anyOf: [
        { type: 'null' },
        {
          type: 'array',
          maxItems: MAX_MOVES,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['task', 'to', 'reason'],
            properties: {
              task: { type: 'string', description: 'Lot et tâche, par exemple « L1/T3 ».' },
              to: { type: 'string', enum: ['en-cours', 'a-faire', 'annulee', 'fusionnee'] },
              reason: { type: 'string' },
            },
          },
        },
      ],
    };
    // RG_30_18 : nouvelles versions de prompt demandées par le DP, chacune validée ensuite par un admin ; null sinon.
    const promptChanges = {
      description: 'Les nouvelles versions de prompt que le DP t’a demandées, sinon null.',
      anyOf: [
        { type: 'null' },
        {
          type: 'array',
          maxItems: MAX_PROMPT_CHANGES,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['target', 'part', 'text', 'summary'],
            properties: {
              target: { type: 'string', description: '« commun » pour les règles communes à toute l’équipe, sinon l’id de la persona.' },
              part: { type: 'string', enum: ['regles', 'role', 'consignes'] },
              text: { type: 'string', description: 'Le texte complet, tel qu’il doit devenir.' },
              summary: { type: 'string', description: 'Ce qui change et pourquoi, en une ou deux phrases.' },
            },
          },
        },
      ],
    };
    this.leadOutput = {
      title: 'Réponse de la cheffe de projet',
      type: 'object',
      additionalProperties: false,
      required: ['reply', 'plan', 'moves', 'prompt_changes'],
      properties: {
        reply: { type: 'string', description: 'Ta réponse au DP, telle qu’il la lira dans le fil.' },
        plan: { description: 'Le plan quand tu en proposes un, sinon null.', anyOf: [{ type: 'null' }, cliSchema(plan)] },
        moves,
        prompt_changes: promptChanges,
      },
    };
    // Une réponse sans `moves` (outil plus ancien, ou réponse en texte) reste lisible.
    this.validateLead = ajv.compile({ ...this.leadOutput, required: ['reply', 'plan'] });
  }

  /** Branche les points d'accroche dans les exécutions et les sujets. */
  install(): this {
    this.runs.hooks = {
      prompt: (thread, persona, prompt) => this.promptFor(thread, persona, prompt),
      start: (run, persona) => this.extras(run, persona),
      render: (run, text, structured) => this.render(run, text, structured),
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
    const r = this.db.prepare('SELECT p.*, r.user_id AS requested_by FROM plans p LEFT JOIN runs r ON r.id = p.run_id WHERE p.id = ?').get(id) as Record<string, unknown> | undefined;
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
      held: !!r.held,
      files: parse<string[]>(r.files as string | null, []),
      commits: (r.commits as number) ?? 0,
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
  kanban(u: User, projectId: string): { lots: LotRow[]; tasks: TaskView[] } {
    const p = this.visibleProject(projectId, u);
    const lots = this.db.prepare('SELECT * FROM lots WHERE project_id = ? ORDER BY created_at').all(p.id) as unknown as LotRow[];
    const tasks = (this.db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at, rowid').all(p.id) as Array<Record<string, unknown>>).map((r) =>
      this.view(this.taskOf(r)),
    );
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

  getTask(u: User, id: string): TaskView {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    this.visibleProject(t.project_id, u);
    return this.view(t);
  }

  /** Ce que l'interface montre d'une tâche : sa consommation, et la machine de son exécution en cours. */
  private view(t: TaskRow): TaskView {
    const run = t.status === 'en-cours' && t.run_id ? this.runs.getRun(t.run_id) : null;
    return { ...t, usage: this.usageOf(t.id), run_machine: run?.machine_uuid ?? null };
  }

  // ---- contexte de la cheffe de projet (RG_25_01) ---------------------------------------------------------------------------

  private promptFor(thread: ThreadRow, persona: Persona, prompt: string): { prompt: string; output: RunOutput } {
    const plain = { prompt, output: null };
    if (!thread.project_id || !isLead(persona) || thread.kind === 'tache') return plain;
    const p = this.projects.get(thread.project_id);
    if (!p) return plain;
    // Demande du serveur (compte rendu, plan validé) : le kanban et les déplacements seulement, sans l'équipe ni le schéma du plan.
    if (this.internal) return { prompt: [`## Kanban du projet ${p.name}`, this.kanbanBrief(p), '', this.movesHelp(p), '', '---', '', prompt].join('\n'), output: 'lead' };
    const team = this.projects
      .team(p)
      .filter((x) => x.id !== persona.id)
      .map((x) => `- ${x.id} (${x.name}) : ${x.role}, effort ${x.effort_bounds[0]} à ${x.effort_bounds[1]}${x.review_by ? `, relu par ${x.review_by}` : ''}`);
    const text = [
      `## État du projet ${p.name}`,
      `Équipe disponible :\n${team.join('\n') || '- (aucune autre persona)'}`,
      `Lots ouverts :\n${this.kanbanBrief(p)}`,
      '',
      'Quand tu proposes un plan, donne l’objet du plan conforme à ce schéma : dans le champ `plan` de ta sortie structurée ' +
        'si ton outil t’en impose une, sinon dans un bloc ```json à la fin de ta réponse. Les tâches ne vont qu’aux personas de l’équipe ci-dessus :',
      this.planSchema,
      '',
      this.movesHelp(p),
      '',
      ...(this.prompts ? [this.prompts.brief(this.projects.team(p), prompt), ''] : []),
      '---',
      '',
      prompt,
    ].join('\n');
    return { prompt: text, output: 'lead' };
  }

  /** Lots ouverts du projet et leurs tâches, chacune avec sa référence (« L1/T3 »), son statut et ce qu'elle attend. */
  private kanbanBrief(p: Project): string {
    const lots = (this.db.prepare("SELECT * FROM lots WHERE project_id = ? AND kind = 'plan' ORDER BY created_at").all(p.id) as unknown as LotRow[]).map((l) => {
      const ts = (this.db.prepare('SELECT * FROM tasks WHERE lot_id = ? ORDER BY created_at, rowid').all(l.id) as Array<Record<string, unknown>>).map((r) => this.taskOf(r));
      const done = ts.filter((t) => t.status === 'terminee').length;
      const open = ts
        .filter((t) => t.status !== 'terminee' && t.status !== 'annulee')
        .map((t) => {
          const waits = t.deps.map((d) => this.task(d)).filter((d): d is TaskRow => !!d && !this.depOk(t, d));
          const why = [
            t.held ? 'au backlog' : '',
            waits.length ? `attend ${waits.map((d) => d.code).join(', ')}` : '',
            t.status === 'en-revue' && t.merge_state ? `${MERGE_LABEL[t.merge_state]}${t.merge_state === 'refusee' && t.merge_note ? ` (« ${t.merge_note} »)` : ''}` : '',
            t.branch && t.commits ? `branche ${t.branch}, ${t.commits} commit${t.commits > 1 ? 's' : ''}` : '',
          ]
            .filter(Boolean)
            .join(', ');
          return `  - ${l.code}/${t.code} ${t.title} (${t.assignee}) : ${STATUS_LABEL[t.status]}${why ? ` (${why})` : ''}`;
        });
      return [`- ${l.code} ${l.title} : ${done}/${ts.length} tâches terminées`, ...open].join('\n');
    });
    return lots.join('\n') || '- (aucun)';
  }

  /** Consigne des déplacements de tâches, selon le mode de lancement du projet. */
  private movesHelp(p: Project): string {
    return [
      p.launch_mode === 'pilote'
        ? 'Lancement des tâches : piloté. Aucune tâche ne part d’elle-même : c’est toi qui lances celles qui peuvent partir (dépendances terminées), une seule à la fois par persona ; les humains peuvent aussi en lancer.'
        : 'Lancement des tâches : automatique. Une tâche part dès que ses dépendances sont terminées et que sa persona est libre ; tu peux en remettre au backlog, en relancer une, ou en annuler.',
      'Pour déplacer des tâches dans le kanban, donne la liste `moves` : dans ta sortie structurée si ton outil t’en impose une, sinon dans un bloc ```json {"moves": [...]} à la fin de ta réponse. ' +
        'Chaque déplacement : {"task": "L1/T3", "to": "en-cours" | "a-faire" | "annulee" | "fusionnee", "reason": "pourquoi"}. « en-cours » lance la tâche si ses dépendances sont terminées ; ' +
        '« a-faire » la remet au backlog, en arrêtant son exécution si elle tourne ; « annulee » l’annule ; « fusionnee » demande au DP l’autorisation de fusionner dans la branche principale la branche ' +
        'd’une tâche en revue que sa persona relectrice a approuvée : quand il l’autorise, le cockpit la fusionne après la vérification du dépôt ; tu ne pousses jamais toi-même, et une fusion refusée par le DP ne se redemande pas. ' +
        'Le serveur refuse ce qui n’est pas permis et te le dit dans le fil. Sans déplacement, `moves` vaut null.',
      'Dans ta copie du dépôt, git se lit (status, log, diff, show, branch -a) : les branches des tâches sont sur origin, par exemple `git log origin/main..origin/<branche>`.',
    ].join('\n');
  }

  // ---- schéma de sortie et worktree d'une exécution (S2b, RG_33_05) -------------------------------------------------------

  private extras(run: RunRow, persona: Persona): RunExtras {
    return {
      output_schema: run.output === 'lead' ? this.leadOutput : run.output === 'report' ? this.reportOutput : null,
      workspace: this.workspaceFor(run, persona),
    };
  }

  /** Auteur des commits d'une persona (RG_33_06). */
  private personaPerson(p: Persona): Person {
    return { name: p.name, email: `${p.id}@personas.stt` };
  }

  private userPerson(id: string | null): Person | null {
    const u = id ? (this.db.prepare('SELECT name, email FROM users WHERE id = ?').get(id) as { name: string; email: string } | undefined) : undefined;
    return u ? { name: u.name, email: u.email } : null;
  }

  /**
   * Worktree d'une exécution de projet : branche de la tâche (persona qui écrit), copie de lecture de la branche relue
   * (revue), sinon copie de lecture de la branche principale propre au fil. Hors projet : aucun.
   */
  private workspaceFor(run: RunRow, persona: Persona): Workspace | null {
    const thread = this.runs.threadOf(run.thread_id);
    const p = thread?.project_id ? this.projects.get(thread.project_id) : null;
    // RG_33_17 : tant que le dépôt n'a pas son premier commit, les personas travaillent sans copie du dépôt.
    if (!thread || !p || p.repo_state !== 'pret') return null;
    const base: Workspace = {
      project_id: p.id,
      repo_url: p.repo_url,
      main_branch: p.main_branch,
      key: `th-${thread.id.replace(/[^A-Za-z0-9]/g, '').slice(-16)}`,
      mode: 'read',
      branch: null,
      ref: null,
      sync_main: false,
      author: null,
      co_author: null,
      commit_message: null,
    };
    const t = run.task_id ? this.task(run.task_id) : null;
    if (!t || t.origin !== 'plan' || !t.wt_key) return base;
    if (t.branch && persona.access !== 'read-only') {
      return {
        ...base,
        key: t.wt_key,
        mode: 'branch',
        branch: t.branch,
        sync_main: !!t.resolves,
        author: this.personaPerson(persona),
        co_author: this.userPerson(t.created_by),
        commit_message: t.resolves ? `${t.code} · résolution de la fusion de ${t.branch}` : `${t.code} · ${t.title}`,
      };
    }
    // Revue : le relecteur lit la branche de la tâche relue.
    const reviewed = t.deps.map((d) => this.task(d)).find((d) => d && d.branch && d.status === 'en-revue' && this.isReviewOf(t, d));
    return { ...base, key: t.wt_key, ref: reviewed?.branch ?? null };
  }

  /** Une sortie structurée n'est pas montrée brute : la réponse de la cheffe de projet, ou le résumé du rapport. */
  private render(run: RunRow, text: string, structured: Record<string, unknown> | null): string {
    const raw = text.trim();
    if (!structured || (raw && !raw.startsWith('{') && !raw.startsWith('```'))) return text;
    if (run.output === 'lead' && typeof structured.reply === 'string') return structured.reply;
    if (run.output === 'report' && typeof structured.summary === 'string') return `Rapport de fin de tâche (${String(structured.status)}) : ${structured.summary}`;
    return text;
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
    let data: PlanData | null = null;
    if (run.structured && this.validateLead(run.structured)) {
      // Sortie structurée native : `plan` vaut null quand la cheffe de projet répond sans plan.
      data = (run.structured as { plan: PlanData | null }).plan;
      if (!data) return;
    } else {
      const blocks = extractJson(run.text ?? '').filter((b) => typeof b === 'object' && b !== null && 'tasks' in (b as object));
      if (!blocks.length) return;
      data = blocks[blocks.length - 1] as PlanData;
    }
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
    // RG_35 : la personne qui a fait la demande est prévenue qu'un plan l'attend.
    this.notes?.notify([run.user_id], {
      kind: 'plan.a-valider',
      level: 'info',
      title: 'Plan à valider',
      text: `${this.personas.get(run.persona_id)?.name ?? run.persona_id} propose ${data.tasks.length} tâche(s) : ${data.lot.title}.`,
      project_id: p.id,
      link: { screen: 'equipe', thread_id: thread.id, plan_id: id },
    });
  }

  /** RG_25_03 : la personne du fil (ou le superviseur, un admin) valide, amende ou refuse ; le temps de réponse est mesuré. */
  decide(u: User, planId: string, body: { action?: string; plan?: PlanData }): PlanRow {
    const pl = this.getPlan(u, planId);
    const p = this.projects.writable(pl.project_id, u);
    const thread = this.runs.threadOf(pl.thread_id)!;
    // Dans le fil de réunion, partagé, c'est la personne dont le message a produit le plan qui décide.
    const owner = thread.kind === 'reunion' ? pl.requested_by : thread.user_id;
    if (owner !== u.id && !this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls la personne qui a fait la demande, le superviseur ou un admin décident du plan.');
    if (pl.status !== 'proposee') throw new Problem(409, 'decided', 'Ce plan n’attend plus de décision.');
    const t = now();
    if (body.action === 'refuse') {
      this.db.prepare("UPDATE plans SET status = 'refusee', decided_by = ?, decided_at = ?, response_ms = ? WHERE id = ?").run(u.id, t, t - pl.created_at, pl.id);
      this.usage?.decision(u.id, pl.project_id, '', 'plan', pl.created_at, t);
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
            x.depends_on.length || p.launch_mode === 'pilote' ? 'a-faire' : 'prete',
            x.estimate_human_h,
            x.needs_review ? 1 : 0,
            'plan',
            u.id,
            t,
            t,
          );
      }
      this.db.prepare("UPDATE plans SET status = 'validee', data = ?, decided_by = ?, decided_at = ?, response_ms = ?, lot_id = ? WHERE id = ?").run(json(data), u.id, t, t - pl.created_at, lotId, pl.id);
      // RG_26_10 : le temps passé à relire le plan compte pour son lot.
      this.usage?.decision(u.id, pl.project_id, lotId, 'plan', pl.created_at, t);
      this.usage?.moveLot(`plan:${pl.id}`, lotId);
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
    if (sujet) {
      this.touchSujet(sujet.id);
      // RG_36_08 : le créateur du sujet, s'il n'en est pas l'assigné, apprend que le plan est validé.
      const s = this.db.prepare('SELECT created_by, assignee_id, title FROM sujets WHERE id = ?').get(sujet.id) as { created_by: string; assignee_id: string; title: string };
      if (s.created_by !== s.assignee_id) {
        this.notes?.notify([s.created_by], {
          kind: 'sujet.plan-valide',
          level: 'good',
          title: `Sujet en réalisation : ${s.title}`,
          text: `${u.name} a validé le plan : ${data.tasks.length} tâche(s) dans le kanban de ${p.name}.`,
          project_id: p.id,
          link: { screen: 'accueil', sujet_id: sujet.id },
        });
      }
    }
    if (p.launch_mode === 'pilote') this.askLeadToLaunch(p, lot, thread.id);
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
    if (p) this.hub.broadcast({ type: 'task.updated', task: this.view(t) }, { userIds: this.projects.audience(p) });
  }

  private setTask(id: string, patch: Record<string, unknown>): TaskRow {
    const before = this.task(id);
    const keys = Object.keys(patch);
    const vals = keys.map((k) => (patch[k] !== null && typeof patch[k] === 'object' ? json(patch[k]) : patch[k]));
    this.db.prepare(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...(vals as never[]), now(), id);
    this.announceTask(id);
    const after = this.task(id)!;
    if (before) this.transition(before, after);
    return after;
  }

  // ---- notifications et cartes du cockpit (lot S4, RG_35, RG_34_07) ---------------------------------------------------------

  /** Fil où suivre une tâche : celui du plan validé de son lot, sinon le sien (demande directe). */
  private followThread(t: TaskRow): string | null {
    const plan = this.db.prepare("SELECT thread_id FROM plans WHERE lot_id = ? AND status = 'validee' ORDER BY decided_at DESC").get(t.lot_id) as { thread_id: string } | undefined;
    return plan?.thread_id ?? t.thread_id;
  }

  /** Une tâche de revue (de la persona qui relit l'auteur) dépend-elle de `t` ? */
  private hasReviewTask(t: TaskRow): boolean {
    return (this.db.prepare('SELECT * FROM tasks WHERE lot_id = ? AND deps LIKE ?').all(t.lot_id, `%${t.id}%`) as Array<Record<string, unknown>>)
      .map((r) => this.taskOf(r))
      .some((r) => r.deps.includes(t.id) && this.isReviewOf(r, t));
  }

  /** La revue attend un humain : la persona relectrice a approuvé, ou il n'y a pas de tâche de revue. */
  private humanReady(t: TaskRow): boolean {
    if (t.status !== 'en-revue' || !t.needs_review || t.resolves) return false;
    if (t.merge_state === 'revue-approuvee') return true;
    return (t.merge_state === 'ouverte' || t.merge_state === null) && !this.hasReviewTask(t);
  }

  private postCard(t: TaskRow, card: Card): void {
    const thread = this.followThread(t);
    const clean = cleanCard(card, true);
    if (!thread || !clean) return;
    this.runs.addMessage({ thread_id: thread, from_kind: 'system', from_id: null, text: `${clean.title}. ${clean.text}`.trim(), meta: { cards: [clean], task_id: t.id } });
  }

  private static filesField(files: string[]): string {
    return files.slice(0, 3).join(', ') + (files.length > 3 ? ` et ${files.length - 3} autre(s)` : '');
  }

  /** Changement d'état d'une tâche : notifications à son public et cartes dans le fil qui la suit. */
  private transition(b: TaskRow, a: TaskRow): void {
    const p = this.projects.get(a.project_id);
    if (!p) return;
    const persona = this.personas.get(a.assignee);
    const who = persona?.name ?? a.assignee;
    const label = `${a.code} · ${a.title}`;
    const link: Link = { screen: 'taches', task_id: a.id };
    const members = this.projects.audience(p);
    const notify = (to: string[], n: Parameters<Notifications['notify']>[1]) => this.notes?.notify(to, { project_id: p.id, ...n });
    const failed = (s: TaskStatus) => s === 'echec' || s === 'bloquee';

    if (b.status !== a.status) {
      if (a.status === 'en-revue' && a.needs_review && !a.resolves) {
        const reviewer = persona?.review_by && this.hasReviewTask(a) ? this.personas.get(persona.review_by)?.name : null;
        notify(members, {
          kind: 'tache.revue',
          level: 'info',
          title: `Revue demandée : ${label}`,
          text: `${who} a terminé ; ${reviewer ? `${reviewer} relit avant fusion.` : 'un membre du projet valide la revue.'}`,
          link,
        });
      }
      if (a.status === 'terminee' && a.origin === 'plan') {
        if (a.merge_state === 'fusionnee') {
          const by = a.merged_by ? this.userPerson(a.merged_by)?.name : null;
          notify(members, {
            kind: 'fusion',
            level: 'good',
            title: `Fusion : ${a.branch}`,
            text: `${label}, fusionnée dans ${p.main_branch}${by ? ` par ${by}` : ' d’office (pas de relecteur)'}.`,
            link: { screen: 'projet', tab: 'worktrees', task_id: a.id },
          });
          const actions: CardAction[] = [];
          if (a.files[0]) actions.push({ label: 'Voir le livrable', act: 'open-doc', arg: { project_id: p.id, branch: p.main_branch, path: a.files[0] } });
          actions.push({ label: 'Ouvrir le kanban', act: 'goto', arg: 'taches' });
          this.postCard(a, {
            kind: 'livrable',
            level: 'good',
            title: `Livré : ${label}`,
            text: `${who} a livré ; ${a.branch} est fusionnée dans ${p.main_branch}${by ? ` par ${by}` : ''}.`,
            fields: [
              ['Commit', a.merge_note?.slice(0, 12) || a.head?.slice(0, 12) || ''],
              ['Fichiers', Work.filesField(a.files)],
            ].filter((f) => f[1]) as Array<[string, string]>,
            actions,
          });
        } else {
          notify(members, { kind: 'tache.terminee', level: 'good', title: `Terminé : ${label}`, text: a.report?.summary ?? `${who} a terminé.`, link });
        }
      }
      if (failed(a.status) && !failed(b.status)) {
        const why = (a.feedback ?? a.report?.summary ?? '').split('\n')[0] || `${who} n’a pas abouti.`;
        const title = `${a.status === 'echec' ? 'Échec' : 'Bloquée'} : ${label}`;
        if (a.origin === 'direct') {
          // Une demande directe se suit dans son fil privé : seule la personne qui l'a faite est prévenue.
          notify(a.created_by ? [a.created_by] : [], { kind: 'tache.echec', level: 'bad', title, text: why, link: { screen: 'equipe', thread_id: a.thread_id ?? undefined, task_id: a.id } });
        } else {
          notify(members, { kind: 'tache.echec', level: 'bad', title, text: why, link });
          this.postCard(a, {
            kind: 'echec',
            level: 'bad',
            title,
            text: why,
            fields: [
              ['Persona', who],
              ['Tentatives', String(a.attempts)],
            ],
            actions: [{ label: 'Ouvrir le kanban', act: 'goto', arg: 'taches' }],
          });
        }
      }
    }
    if (!this.humanReady(b) && this.humanReady(a)) {
      const approved = a.merge_state === 'revue-approuvee' && persona?.review_by ? this.personas.get(persona.review_by)?.name : null;
      const actions: CardAction[] = [];
      if (a.branch && a.files[0]) actions.push({ label: 'Voir les changements', act: 'open-doc', arg: { project_id: p.id, branch: a.branch, path: a.files[0] } });
      actions.push({ label: 'Valider la revue', act: 'merge', arg: { task_id: a.id }, primary: true });
      actions.push({ label: 'Ouvrir le kanban', act: 'goto', arg: 'taches' });
      this.postCard(a, {
        kind: 'revue',
        level: 'warn',
        title: `Revue prête : ${label}`,
        text: `${who} a terminé${approved ? ` ; ${approved} a approuvé` : ''}. Valide la revue : le superviseur du projet ou un admin fusionne ensuite la branche.`,
        fields: [
          ['Branche', a.branch ?? ''],
          ['Commits', a.commits ? String(a.commits) : ''],
          ['Fichiers', Work.filesField(a.files)],
        ].filter((f) => f[1]) as Array<[string, string]>,
        actions,
      });
    }
    if (b.merge_state !== 'revue-validee' && a.merge_state === 'revue-validee') {
      // La revue validée par un membre attend la fusion : le superviseur est prévenu.
      notify([p.supervisor_id], {
        kind: 'fusion.a-faire',
        level: 'info',
        title: `Fusion à faire : ${label}`,
        text: `Revue validée par ${this.userPerson(a.review_ok_by)?.name ?? 'un membre'} ; la branche ${a.branch} attend ta fusion.`,
        link,
      });
    }
    if (b.merge_state !== 'a-autoriser' && a.merge_state === 'a-autoriser') {
      // RG_33_14 : la fusion attend l'autorisation du DP, qui est prévenu, avec une carte dans le fil qui suit la tâche.
      const lead = a.merged_by_persona ? (this.personas.get(a.merged_by_persona)?.name ?? a.merged_by_persona) : null;
      const reviewer = persona?.review_by ? this.personas.get(persona.review_by)?.name : null;
      const why =
        b.merge_state === 'conflit' || b.merge_state === 'tests-ko'
          ? `${who} a résolu la fusion refusée`
          : lead
            ? `${lead} demande la fusion${reviewer ? `, après la revue approuvée de ${reviewer}` : ''}`
            : `${who} a terminé, sans relecteur`;
      const commits = `${a.commits} commit${a.commits > 1 ? 's' : ''}`;
      notify([p.supervisor_id], {
        kind: 'fusion.a-autoriser',
        level: 'warn',
        title: `Fusion à autoriser : ${label}`,
        text: `${why} ; la branche ${a.branch} (${commits}) attend ton autorisation pour être fusionnée dans ${p.main_branch}.`,
        link,
      });
      const actions: CardAction[] = [];
      if (a.branch && a.files[0]) actions.push({ label: 'Voir les changements', act: 'open-doc', arg: { project_id: p.id, branch: a.branch, path: a.files[0] } });
      actions.push({ label: 'Autoriser la fusion', act: 'merge', arg: { task_id: a.id }, primary: true });
      actions.push({ label: 'Ouvrir le kanban', act: 'goto', arg: 'taches' });
      this.postCard(a, {
        kind: 'decision',
        level: 'warn',
        title: `Fusion à autoriser : ${label}`,
        text: `${why}. Le superviseur du projet ou un admin autorise la fusion dans ${p.main_branch}, ou la refuse depuis la fiche de la tâche ; une machine la fait ensuite, après la vérification du dépôt.`,
        fields: [
          ['Branche', a.branch ?? ''],
          ['Commits', a.commits ? String(a.commits) : ''],
          ['Fichiers', Work.filesField(a.files)],
        ].filter((f) => f[1]) as Array<[string, string]>,
        actions,
      });
    }
  }

  /** Action « merge » d'une carte de revue : valide la revue, ou fusionne une revue déjà validée (superviseur, admin). */
  cardMerge(u: User, arg: unknown): string {
    const id = String((arg as { task_id?: unknown } | null)?.task_id ?? '');
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    if (t.merge_state === 'a-autoriser') {
      this.merge(u, id);
      return `Fusion autorisée par ${u.name}.`;
    }
    if (t.merge_state === 'revue-validee') {
      this.merge(u, id);
      return `Fusion lancée par ${u.name}.`;
    }
    const after = this.validateReview(u, id);
    if (after.merge_state === 'revue-validee') return `Revue validée par ${u.name} : la fusion attend le superviseur du projet.`;
    if (after.status === 'terminee') return `Revue validée par ${u.name} : tâche terminée.`;
    return `Revue validée par ${u.name} : fusion lancée.`;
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
    // Lancement piloté, ou tâche remise au backlog : rien ne part sans un geste (humain ou cheffe de projet).
    const auto = "SELECT t.* FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.origin = 'plan' AND t.status = 'a-faire' AND t.held = 0 AND p.launch_mode = 'auto' ORDER BY t.created_at, t.rowid";
    for (const r of this.db.prepare(auto).all() as Array<Record<string, unknown>>) {
      const t = this.taskOf(r);
      if (this.depsSatisfied(t)) this.setTask(t.id, { status: 'prete' });
    }
    const busy = new Set((this.db.prepare("SELECT DISTINCT assignee FROM tasks WHERE origin = 'plan' AND status = 'en-cours'").all() as Array<{ assignee: string }>).map((x) => x.assignee));
    for (const r of this.db.prepare("SELECT * FROM tasks WHERE origin = 'plan' AND status = 'prete' ORDER BY created_at, rowid").all() as Array<Record<string, unknown>>) {
      const t = this.taskOf(r);
      if (busy.has(t.assignee)) continue;
      const p = this.projects.get(t.project_id);
      const persona = this.personas.get(t.assignee);
      // RG_33_17 : un dépôt pas encore initialisé n'a pas de branche principale d'où partir.
      if (!p || p.status === 'archive' || p.repo_state !== 'pret' || !persona || persona.status !== 'active') continue;
      this.start(t, p, persona);
      busy.add(t.assignee);
    }
  }

  /** RG_25_05 : chaque exécution reçoit un brief autonome et la consigne de rendre un rapport. */
  private start(t: TaskRow, p: Project, persona: Persona): void {
    const owner = t.created_by ?? p.supervisor_id;
    // RG_33_05 : au premier démarrage, une persona qui écrit reçoit sa branche ; chaque tâche a son worktree.
    if (!t.wt_key) {
      const key = `t-${slug(t.code, 12)}-${t.id.replace(/[^A-Za-z0-9]/g, '').slice(-8)}`;
      const branch = persona.access === 'read-only' ? null : `persona/${persona.id}/${slug(t.code, 12)}-${slug(t.title)}`;
      t = this.setTask(t.id, { wt_key: key, branch });
    }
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
      ...(t.branch && persona.access !== 'read-only'
        ? ['', `Tu travailles sur la branche ${t.branch}, dans ton dossier de travail. Ne commite pas et ne pousse pas : le cockpit le fait à la fin de ton exécution.`]
        : []),
      ...(persona.paths.length ? ['', `Fichiers et dossiers concernés : ${persona.paths.join(', ')}. Les modifications hors de ce périmètre sont annulées.`] : []),
      '',
      `Rends ton rapport de fin de tâche (task_id « ${t.code} ») conforme à ce schéma : en sortie structurée si ton outil t’en impose une, sinon dans un bloc \`\`\`json à la fin de ta réponse.`,
      this.reportSchema,
    ].join('\n');
    const run = this.runs.createRun(owner, threadId, persona, clampTo(persona, t.effort), prompt, t.id, 'report');
    this.setTask(t.id, { status: 'en-cours', thread_id: threadId, run_id: run.id, started_at: now(), attempts: t.attempts + 1 });
    // Partie sur une machine : le kanban la montre.
    if (this.runs.dispatch(run.id)) this.announceTask(t.id);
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
    if (run.status === 'done' && thread?.project_id && persona && isLead(persona) && thread.kind !== 'tache') {
      this.proposeFrom(run, thread);
      this.leadMoves(run, thread, persona);
      this.leadPromptChanges(run, thread, persona);
    }
  }

  private taskRunFinished(run: RunRow): void {
    const t = this.task(run.task_id!);
    if (!t || t.run_id !== run.id) return;
    const ended = now();
    if (t.origin === 'direct') {
      this.setTask(t.id, { status: run.status === 'done' ? 'terminee' : run.status === 'cancelled' ? 'annulee' : 'echec', ended_at: ended });
      return;
    }
    // RG_33_06 : bilan de la branche, quelle que soit l'issue de l'exécution (le travail partiel est commité aussi).
    const g = run.git;
    if (t.wt_key && run.machine_uuid) this.setTask(t.id, { wt_machine: run.machine_uuid });
    if (g) {
      this.setTask(t.id, { head: g.head, commits: g.commits, files: g.files });
      // La branche poussée doit se lire tout de suite (diff de la revue, visionneuse).
      const proj = g.pushed ? this.projects.get(t.project_id) : null;
      if (proj) this.repos?.stale(proj);
      if (g.rejected.length) {
        this.runs.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, run_id: run.id, text: `Modifications hors du périmètre de ${t.assignee}, annulées : ${g.rejected.join(', ')}.` });
      }
    }
    if (run.status === 'cancelled' && t.held) {
      // Arrêtée pour revenir au backlog : elle repartira sur sa branche, dans le même fil.
      this.setTask(t.id, { status: 'a-faire', ended_at: null });
      this.dispatch();
      return;
    }
    if (run.status !== 'done') {
      this.setTask(t.id, { status: run.status === 'cancelled' ? 'annulee' : 'echec', ended_at: ended, feedback: run.error ?? t.feedback });
      this.dispatch();
      return;
    }
    if (g?.error) {
      const why = `Le dépôt n’a pas pu être mis à jour : ${g.error}${g.conflicts.length ? ` (conflits restants : ${g.conflicts.join(', ')})` : ''}.`;
      this.setTask(t.id, { status: 'bloquee', ended_at: ended, feedback: why });
      this.runs.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, text: why, run_id: run.id });
      this.dispatch();
      return;
    }
    // S2b : la sortie structurée native d'abord, sinon le dernier bloc JSON conforme de la réponse.
    const structured = run.structured && this.validateReport(run.structured) ? (run.structured as unknown as Report) : null;
    const report = structured ?? (extractJson(run.text ?? '').filter((b) => this.validateReport(b)) as Report[]).pop();
    if (!report) {
      this.validateReport(run.structured ?? extractJson(run.text ?? '').pop() ?? {});
      const why = `Rapport de fin de tâche absent ou non conforme (${errorsOf(this.validateReport) || 'aucun bloc JSON'}) : la tâche attend une vérification.`;
      this.setTask(t.id, { status: 'bloquee', ended_at: ended, feedback: why });
      this.runs.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, text: why, run_id: run.id });
      this.dispatch();
      return;
    }
    let after: TaskRow;
    if (report.status !== 'done') {
      after = this.setTask(t.id, { status: report.status === 'failed' ? 'echec' : 'bloquee', report, ended_at: ended });
    } else if (t.resolves) {
      // RG_33_08 : la résolution est faite sur la branche de la tâche d'origine, dont la fusion repart.
      after = this.setTask(t.id, { status: 'terminee', report, ended_at: ended });
      const origin = this.task(t.resolves);
      if (origin && (origin.merge_state === 'conflit' || origin.merge_state === 'tests-ko')) {
        // La branche a changé : sa fusion repart, après une nouvelle autorisation du DP.
        this.setTask(origin.id, { merge_state: 'a-autoriser', merge_note: null, merge_asked_at: ended, merged_by: null, head: after.head, commits: after.commits, files: after.files });
      }
    } else if (t.needs_review) {
      // RG_33_07 : la tâche passe en revue, et sa branche fait l'objet d'une demande de fusion.
      after = this.setTask(t.id, { status: 'en-revue', report, ended_at: ended, merge_state: this.task(t.id)!.commits > 0 ? (t.merge_state ?? 'ouverte') : null, review_asked_at: ended });
    } else if (this.task(t.id)!.commits > 0) {
      // Pas de relecteur : la fusion est demandée au DP, puis faite après la vérification du dépôt.
      after = this.setTask(t.id, { status: 'en-revue', report, ended_at: ended, merge_state: 'a-autoriser', merge_asked_at: ended });
    } else {
      after = this.setTask(t.id, { status: 'terminee', report, ended_at: ended });
    }
    // RG_25_08 : une revue tranche le sort de la tâche relue.
    for (const dep of t.deps.map((d) => this.task(d)!).filter((d) => d && d.status === 'en-revue' && this.isReviewOf(t, d))) {
      const verdict = report.review?.verdict;
      if (report.status === 'done' && (verdict === 'approved' || verdict === 'approved_with_comments')) {
        // RG_33_12 : une branche relue attend la validation humaine de la revue, puis la fusion. Une revue déjà validée
        // par un humain pendant la relecture garde son état.
        if (dep.commits > 0) {
          if (!dep.merge_state || dep.merge_state === 'ouverte') this.setTask(dep.id, { merge_state: 'revue-approuvee' });
        }
        else this.setTask(dep.id, { status: 'terminee' });
      } else if (verdict === 'changes_requested') {
        const findings = (report.review?.findings ?? []).map((f) => `- ${f.file}${f.line ? `:${f.line}` : ''} (${f.severity}) ${f.comment}${f.suggestion ? ` → ${f.suggestion}` : ''}`);
        // RG_26_11 : renvoyée par la revue.
        this.setTask(dep.id, { status: 'prete', feedback: [report.summary, ...findings].join('\n'), reworks: dep.reworks + 1, review_asked_at: null });
        // La revue repassera une fois les corrections faites.
        after = this.setTask(t.id, { status: 'a-faire' });
      }
    }
    this.notifyLead(after, run);
    this.dispatch();
  }

  // ---- revue humaine et fusion (RG_33_07, RG_33_08, RG_33_12) --------------------------------------------------------------

  /**
   * RG_33_12 : un membre valide la revue d'une tâche. Venant du superviseur ou d'un admin, la branche part en fusion ;
   * venant d'un autre membre, la revue validée attend la fusion du superviseur.
   */
  validateReview(u: User, id: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u) && !this.isMember(p, u)) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    if (t.status !== 'en-revue' || !['ouverte', 'revue-approuvee', null].includes(t.merge_state)) {
      throw new Problem(409, 'state', 'Cette tâche n’attend pas de validation de revue.');
    }
    this.reviewAnswered(u, t);
    if (!t.commits) {
      const after = this.setTask(t.id, { status: 'terminee', review_ok_by: u.id, ended_at: now() });
      this.dispatch();
      return after;
    }
    if (!this.projects.canManage(p, u)) {
      this.note(t, `Revue validée par ${u.name} : la fusion attend le superviseur du projet.`);
      return this.setTask(t.id, { merge_state: 'revue-validee', review_ok_by: u.id });
    }
    const after = this.setTask(t.id, { merge_state: 'a-fusionner', review_ok_by: u.id, merged_by: u.id });
    this.requestMerge(after);
    return this.task(t.id)!;
  }

  /**
   * RG_25_08 : une revue négative renvoie la tâche à son auteur avec les corrections demandées ; ici, celle d'un humain.
   * La tâche repart (même branche, même fil, donc même session), et sa revue repassera une fois les corrections faites.
   */
  rework(u: User, id: string, note: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u) && !this.isMember(p, u)) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    if (t.origin !== 'plan') throw new Problem(409, 'direct', 'Une demande directe se reprend en écrivant à nouveau dans son fil.');
    if (t.status !== 'en-revue' || ['a-fusionner', 'en-cours', 'fusionnee'].includes(t.merge_state ?? '')) {
      throw new Problem(409, 'state', 'Seule une tâche en revue, pas encore partie en fusion, se renvoie en reprise.');
    }
    const why = note.trim();
    if (!why) throw new Problem(400, 'invalid', 'Dis ce qu’il faut corriger.');
    if (why.length > 4000) throw new Problem(413, 'too_large', 'Corrections trop longues (4 000 caractères au plus).');
    const feedback = `Reprise demandée par ${u.name} : ${why}`;
    this.reviewAnswered(u, t);
    this.mergeAnswered(u, t);
    const after = this.setTask(t.id, { status: 'prete', feedback, merge_state: null, merge_note: null, merge_asked_at: null, review_ok_by: null, ended_at: null, reworks: t.reworks + 1 });
    for (const r of this.db.prepare('SELECT id FROM tasks WHERE lot_id = ?').all(t.lot_id) as Array<{ id: string }>) {
      const rt = this.task(r.id)!;
      if (rt.deps.includes(t.id) && this.isReviewOf(rt, t) && rt.status === 'terminee') this.setTask(rt.id, { status: 'a-faire' });
    }
    this.note(t, feedback);
    this.dispatch();
    return this.task(after.id)!;
  }

  /** RG_26_05 : la demande d'autorisation de fusion a sa réponse (autorisée, refusée, reprise ou close) ; mesurée une fois. */
  private mergeAnswered(u: User, t: TaskRow): void {
    if (t.merge_state !== 'a-autoriser' || !t.merge_asked_at) return;
    this.usage?.decision(u.id, t.project_id, t.lot_id, 'fusion', t.merge_asked_at, now());
    this.setTask(t.id, { merge_asked_at: null });
  }

  /** RG_26_05 : la revue qui attendait un humain a sa réponse (validée ou renvoyée) ; l'attente est mesurée une fois. */
  private reviewAnswered(u: User, t: TaskRow): void {
    if (!t.review_asked_at) return;
    this.usage?.decision(u.id, t.project_id, t.lot_id, 'revue', t.review_asked_at, now());
    this.setTask(t.id, { review_asked_at: null });
  }

  /**
   * RG_33_07, RG_33_14 : le DP (superviseur du projet ou admin) fusionne une branche relue, autorise une fusion demandée
   * (tâche sans relecteur, cheffe de projet, résolution faite), revient sur un refus, ou relance une fusion qui a échoué.
   * Son geste vaut autorisation ; rien d'autre n'envoie une fusion à une machine.
   */
  merge(u: User, id: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet ou un admin fusionnent.');
    if (!t.branch || !t.commits) throw new Problem(409, 'state', 'Cette tâche n’a pas de branche à fusionner.');
    // Une tâche close à la main sans fusion garde sa branche : elle se fusionne encore depuis sa fiche.
    const closed = t.status === 'terminee' && !['a-fusionner', 'en-cours', 'fusionnee'].includes(t.merge_state ?? '');
    if (!closed && (t.status !== 'en-revue' || !t.merge_state || ['a-fusionner', 'en-cours', 'fusionnee'].includes(t.merge_state))) {
      throw new Problem(409, 'state', 'Cette tâche n’attend pas de fusion.');
    }
    const asked = t.merge_state === 'a-autoriser';
    this.mergeAnswered(u, t);
    const after = this.setTask(t.id, { merge_state: 'a-fusionner', merge_note: null, merge_asked_at: null, merged_by: u.id, review_ok_by: t.review_ok_by ?? u.id });
    if (asked) this.note(after, `Fusion de ${t.branch} autorisée par ${u.name}.`);
    this.requestMerge(after);
    return this.task(t.id)!;
  }

  /** RG_33_14 : le DP refuse une fusion demandée ; la branche reste en revue, et la raison va dans son fil. */
  refuseMerge(u: User, id: string, note: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet ou un admin autorisent ou refusent une fusion.');
    if (t.merge_state !== 'a-autoriser') throw new Problem(409, 'state', 'Aucune fusion de cette tâche n’attend d’autorisation.');
    const why = note.trim();
    if (why.length > 4000) throw new Problem(413, 'too_large', 'Raison trop longue (4 000 caractères au plus).');
    this.mergeAnswered(u, t);
    const after = this.setTask(t.id, { merge_state: 'refusee', merge_note: why || null, merge_asked_at: null });
    this.note(after, `Fusion de ${t.branch} refusée par ${u.name}${why ? ` : ${why}` : '.'}`);
    this.audit?.record({
      actor: { id: u.id, name: u.name },
      action: 'tache.fusion-refusee',
      target: { kind: 'tache', id: t.id, label: `${t.code} · ${t.title}` },
      note: `${t.branch} · projet ${t.project_id}`,
    });
    return after;
  }

  private isMember(p: Project, u: User): boolean {
    return !!this.db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(p.id, u.id);
  }

  private note(t: TaskRow, text: string): void {
    if (t.thread_id) this.runs.addMessage({ thread_id: t.thread_id, from_kind: 'system', from_id: null, text, meta: { card: 'merge', task_id: t.id } });
  }

  /** Envoie la fusion à une machine qui a git : celle du worktree de préférence. Sans machine, la fusion attend. */
  private requestMerge(t: TaskRow): void {
    const p = this.projects.get(t.project_id);
    if (!p || !t.branch || t.merge_state !== 'a-fusionner') return;
    const online = [...this.hub.runners.values()].filter((c) => c.git && c.socket.readyState === 1 && !c.updating);
    const conn = online.find((c) => c.uuid === t.wt_machine) ?? online.sort((a, b) => a.running.size / Math.max(1, a.slots) - b.running.size / Math.max(1, b.slots))[0];
    if (!conn) return;
    const persona = this.personas.get(t.assignee);
    const author = this.userPerson(t.merged_by) ?? (persona ? this.personaPerson(persona) : { name: 'STT Cockpit', email: 'cockpit@stt.local' });
    const req_id = `mg-${randomUUID()}`;
    const sent = this.hub.sendRunner(conn.uuid, {
      type: 'merge.request',
      req_id,
      project_id: p.id,
      repo_url: p.repo_url,
      main_branch: p.main_branch,
      branch: t.branch,
      message: `Fusion de ${t.code} · ${t.title} (${t.branch})`,
      author,
      check: true,
    });
    if (!sent) return;
    this.pendingMerges.set(req_id, { task_id: t.id, uuid: conn.uuid });
    this.setTask(t.id, { merge_state: 'en-cours' });
  }

  /** Fusions en attente d'une machine, ou perdues avec la machine qui les faisait : renvoyées. */
  drainMerges(): void {
    const live = new Set([...this.pendingMerges.values()].filter((m) => this.hub.runners.has(m.uuid)).map((m) => m.task_id));
    for (const [k, m] of this.pendingMerges) if (!this.hub.runners.has(m.uuid)) this.pendingMerges.delete(k);
    for (const r of this.db.prepare("SELECT id FROM tasks WHERE merge_state IN ('a-fusionner','en-cours')").all() as Array<{ id: string }>) {
      if (live.has(r.id)) continue;
      const t = this.task(r.id)!;
      this.requestMerge(t.merge_state === 'en-cours' ? this.setTask(t.id, { merge_state: 'a-fusionner' }) : t);
    }
  }

  onMergeResult(uuid: string, msg: MergeResult): void {
    const pending = this.pendingMerges.get(msg.req_id);
    if (!pending || pending.uuid !== uuid) return;
    this.pendingMerges.delete(msg.req_id);
    const t = this.task(pending.task_id);
    if (!t || t.merge_state !== 'en-cours') return;
    const p = this.projects.get(t.project_id);
    if (msg.status === 'merged') {
      const who = t.merged_by ? this.userPerson(t.merged_by)?.name : null;
      const lead = t.merged_by_persona ? (this.personas.get(t.merged_by_persona)?.name ?? t.merged_by_persona) : null;
      const how = lead ? ` à la demande de ${lead} (cheffe de projet)${who ? `, autorisée par ${who}` : ''}` : who ? ` par ${who}` : ' d’office (pas de relecteur)';
      const after = this.setTask(t.id, { status: 'terminee', merge_state: 'fusionnee', merged_at: now(), merge_note: msg.head, ended_at: t.ended_at ?? now() });
      this.note(after, `Branche ${t.branch} fusionnée dans ${p?.main_branch ?? 'la branche principale'}${how}.`);
      this.audit?.record({
        actor: t.merged_by ? { id: t.merged_by, name: who ?? t.merged_by } : null,
        action: 'tache.fusionnee',
        target: { kind: 'tache', id: t.id, label: `${t.code} · ${t.title}` },
        note: `${t.branch} → ${p?.main_branch ?? 'branche principale'} (${String(msg.head ?? '').slice(0, 12)})${lead ? `, demandée par ${lead} (cheffe de projet)` : who ? '' : ', d’office : pas de relecteur'} · projet ${t.project_id}`,
      });
      this.cleanWorktrees(after);
      if (p) void this.repos?.refresh(p).catch(() => undefined);
    } else {
      const state: MergeState = msg.status === 'conflict' ? 'conflit' : msg.status === 'checks_failed' ? 'tests-ko' : 'erreur';
      const detail = msg.status === 'conflict' ? `conflits : ${msg.conflicts.join(', ')}` : msg.output.slice(-1500);
      const after = this.setTask(t.id, { merge_state: state, merge_note: detail });
      const label = state === 'conflit' ? 'en conflit' : state === 'tests-ko' ? 'refusée : la vérification du dépôt échoue' : 'impossible';
      this.note(after, `Fusion de ${t.branch} ${label} (${detail.split('\n')[0]}).`);
      // RG_33_08 : une tâche de résolution est proposée à la persona auteur ; une erreur technique attend le superviseur.
      if (state !== 'erreur') this.resolution(after, state, detail);
    }
    this.drainMerges();
    this.dispatch();
  }

  private resolution(t: TaskRow, state: MergeState, detail: string): void {
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE resolves = ?').get(t.id) as { n: number }).n;
    const id = `tk-${randomUUID()}`;
    const brief = [
      `La fusion de la branche ${t.branch} dans la branche principale a été refusée (${state === 'conflit' ? 'conflits' : 'vérification du dépôt en échec'}).`,
      state === 'conflit' ? `Fichiers en conflit : ${detail.replace(/^conflits : /, '')}.` : `Sortie de la vérification :\n${detail}`,
      'La branche principale est déjà fusionnée dans ta branche, dans ton dossier de travail. Résous les conflits ou corrige ce qui fait échouer la vérification, sans rien perdre des deux côtés.',
      `Tâche d'origine : ${t.code} · ${t.title}.`,
    ].join('\n\n');
    const at = now();
    this.db
      .prepare(
        `INSERT INTO tasks (id, project_id, lot_id, code, title, brief, acceptance, assignee, effort, deps, status, needs_review, origin, created_by, created_at, updated_at, branch, wt_key, resolves)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        t.project_id,
        t.lot_id,
        `${t.code}-R${n + 1}`,
        `Résoudre la fusion de ${t.code}`,
        brief,
        json(['La branche principale est fusionnée dans la branche, sans conflit', 'La vérification du dépôt passe']),
        t.assignee,
        t.effort,
        '[]',
        'prete',
        0,
        'plan',
        t.created_by,
        at,
        at,
        t.branch,
        t.wt_key,
        t.id,
      );
    this.announceTask(id);
  }

  /** Après la fusion : le worktree de la tâche et ceux de ses revues ne servent plus (RG_33_07). */
  private cleanWorktrees(t: TaskRow): void {
    const reviews = (this.db.prepare("SELECT * FROM tasks WHERE lot_id = ? AND deps LIKE ?").all(t.lot_id, `%${t.id}%`) as Array<Record<string, unknown>>).map((r) => this.taskOf(r));
    for (const x of [t, ...reviews.filter((r) => this.isReviewOf(r, t))]) {
      if (x.wt_key && x.wt_machine) this.hub.sendRunner(x.wt_machine, { type: 'worktree.remove', project_id: t.project_id, key: x.wt_key });
    }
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
    // RG_26_11 : relancée après un échec, un blocage ou une annulation.
    let after = this.setTask(t.id, { assignee, status: 'a-faire', held: 0, thread_id: assignee === t.assignee ? t.thread_id : null, retries: t.retries + 1 });
    // En lancement piloté, relancer est un geste explicite : la tâche part si ses dépendances sont terminées.
    if (p.launch_mode === 'pilote' && this.depsSatisfied(after)) after = this.setTask(t.id, { status: 'prete' });
    this.dispatch();
    return this.task(after.id)!;
  }

  cancel(u: User, id: string): TaskRow {
    return this.cancelTask(this.manageable(u, id).t);
  }

  private cancelTask(t: TaskRow): TaskRow {
    if (t.status === 'terminee' || t.status === 'annulee') throw new Problem(409, 'state', 'La tâche est déjà close.');
    if (t.held) t = this.setTask(t.id, { held: 0 });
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

  // ---- kanban : glisser-déposer et déplacements de la cheffe de projet -------------------------------------------------------

  /**
   * Déplace une tâche vers une colonne du kanban : « en-cours » la lance (dépendances terminées, persona de l'équipe),
   * « a-faire » la remet au backlog, « annulee » l'annule, « terminee » la clôt à la main. « en-revue » ne se dépose pas.
   */
  move(u: User, id: string, to: string): { task: TaskRow; note: string } {
    if (to === 'terminee') return { task: this.close(u, id), note: 'Tâche close à la main.' };
    const { t, p } = this.manageable(u, id);
    return this.moveTask(t, p, to);
  }

  private moveTask(t: TaskRow, p: Project, to: string): { task: TaskRow; note: string } {
    if (to === 'en-cours') return this.launch(t, p);
    if (to === 'a-faire') return this.toBacklog(t);
    if (to === 'annulee') {
      const task = this.cancelTask(t);
      return { task, note: task.status === 'annulee' ? 'Tâche annulée.' : 'Annulation demandée : l’exécution s’arrête proprement.' };
    }
    if (to === 'en-revue') throw new Problem(409, 'state', 'Une tâche passe en revue à la fin de son exécution : elle ne s’y dépose pas.');
    throw new Problem(400, 'invalid', 'Colonne inconnue : en-cours, a-faire, annulee ou terminee.');
  }

  private depOk(t: TaskRow, dep: TaskRow): boolean {
    return dep.status === 'terminee' || (dep.status === 'en-revue' && this.isReviewOf(t, dep));
  }

  /** Lancement explicite : la tâche passe « prête » et part tout de suite si sa persona est libre, sinon après sa tâche en cours. */
  private launch(t: TaskRow, p: Project): { task: TaskRow; note: string } {
    if (t.origin !== 'plan') throw new Problem(409, 'direct', 'Une demande directe se relance en écrivant à nouveau dans son fil.');
    if (p.status === 'archive') throw new Problem(409, 'archived', 'Projet archivé : restaure-le avant de lancer ses tâches.');
    if (t.status === 'en-cours') return { task: t, note: 'La tâche est déjà en cours.' };
    if (t.status === 'en-revue') throw new Problem(409, 'state', 'La tâche est en revue : valide-la, ou demande une reprise depuis sa fiche.');
    if (t.status === 'terminee') throw new Problem(409, 'state', 'La tâche est terminée.');
    const persona = this.personas.get(t.assignee);
    if (!persona || persona.status !== 'active' || !this.projects.team(p).some((x) => x.id === t.assignee)) {
      throw new Problem(409, 'persona', `${persona?.name ?? t.assignee} n’est plus dans l’équipe active du projet : relance la tâche depuis sa fiche pour la réassigner.`);
    }
    const waits = t.deps.map((d) => this.task(d)).filter((d): d is TaskRow => !!d && !this.depOk(t, d));
    if (waits.length) throw new Problem(409, 'deps', `${t.code} attend ${waits.map((d) => `${d.code} (${STATUS_LABEL[d.status]})`).join(', ')}.`);
    // RG_26_11 : repartir après un échec, un blocage ou une annulation est une relance.
    const again = ['echec', 'bloquee', 'annulee'].includes(t.status);
    this.setTask(t.id, { status: 'prete', held: 0, ended_at: null, ...(again ? { retries: t.retries + 1 } : {}) });
    this.dispatch();
    const after = this.task(t.id)!;
    if (after.status === 'en-cours') return { task: after, note: `${persona.name} prend ${t.code}.` };
    const busy = this.db.prepare("SELECT code FROM tasks WHERE origin = 'plan' AND status = 'en-cours' AND assignee = ? ORDER BY started_at LIMIT 1").get(t.assignee) as { code: string } | undefined;
    return { task: after, note: busy ? `${persona.name} termine ${busy.code} d’abord : ${t.code} part ensuite.` : `${t.code} part dès que ${persona.name} est libre.` };
  }

  /** Remise au backlog : la tâche ne part plus d'elle-même ; une exécution en cours est arrêtée proprement. */
  private toBacklog(t: TaskRow): { task: TaskRow; note: string } {
    if (t.origin !== 'plan') throw new Problem(409, 'direct', 'Une demande directe ne va pas au backlog : arrête-la ou annule-la.');
    if (t.status === 'en-revue') throw new Problem(409, 'state', 'Une tâche en revue se renvoie depuis sa fiche, avec les corrections : « Demander une reprise ».');
    if (t.status === 'terminee') throw new Problem(409, 'state', 'La tâche est terminée.');
    if (t.status === 'a-faire' && t.held) return { task: t, note: 'La tâche est déjà au backlog.' };
    if (t.status === 'en-cours') {
      this.setTask(t.id, { held: 1 });
      if (t.run_id) this.runs.cancel(t.run_id);
      const after = this.task(t.id)!;
      return { task: after, note: after.status === 'a-faire' ? 'Tâche remise au backlog.' : 'Exécution arrêtée proprement : la tâche revient au backlog.' };
    }
    const again = ['echec', 'bloquee', 'annulee'].includes(t.status);
    const after = this.setTask(t.id, { status: 'a-faire', held: 1, ended_at: null, ...(again ? { retries: t.retries + 1 } : {}) });
    this.dispatch();
    return { task: after, note: 'Tâche remise au backlog : elle ne part plus d’elle-même.' };
  }

  /** La cheffe de projet déplace des tâches par sa réponse (`moves`) : le serveur applique ce qui est permis et le dit dans le fil. */
  /** RG_30_18 : propositions de prompt de la réponse (sortie structurée, sinon dernier bloc JSON qui en porte). */
  private leadPromptChanges(run: RunRow, thread: ThreadRow, persona: Persona): void {
    if (!this.prompts) return;
    const structured = run.structured as { prompt_changes?: unknown } | null;
    const items =
      structured && Array.isArray(structured.prompt_changes)
        ? structured.prompt_changes
        : ((extractJson(run.text ?? '').filter((b) => typeof b === 'object' && b !== null && 'prompt_changes' in (b as object)).pop() as { prompt_changes?: unknown } | undefined)?.prompt_changes ?? null);
    this.prompts.fromLead(run, thread, persona, items);
  }

  private leadMoves(run: RunRow, thread: ThreadRow, persona: Persona): void {
    const p = this.projects.get(thread.project_id!);
    if (!p || p.status === 'archive') return;
    let moves: unknown = null;
    // Chaque déplacement est vérifié ici : une sortie structurée imparfaite n'empêche pas les autres.
    const structured = run.structured as { moves?: unknown } | null;
    if (structured && Array.isArray(structured.moves)) moves = structured.moves;
    else moves = (extractJson(run.text ?? '').filter((b) => typeof b === 'object' && b !== null && 'moves' in (b as object)).pop() as { moves?: unknown } | undefined)?.moves ?? null;
    if (!Array.isArray(moves) || !moves.length) return;
    const lines: string[] = [];
    for (const m of moves.slice(0, MAX_MOVES) as Array<Record<string, unknown>>) {
      const ref = String(m?.task ?? '').trim();
      const to = String(m?.to ?? '');
      const t = this.byRef(p, ref);
      const label = MOVE_LABEL[to] ?? to;
      if (!t) {
        lines.push(`- ${ref || '(sans référence)'} → ${label} : refusé, tâche introuvable dans les lots du projet.`);
        continue;
      }
      if (!['en-cours', 'a-faire', 'annulee', 'fusionnee'].includes(to)) {
        lines.push(`- ${ref} → ${label} : refusé, seuls « en-cours », « a-faire », « annulee » et « fusionnee » sont permis.`);
        continue;
      }
      try {
        lines.push(`- ${ref} → ${label} : ${to === 'fusionnee' ? this.leadMerge(t, persona) : this.moveTask(t, p, to).note}`);
      } catch (e) {
        lines.push(`- ${ref} → ${label} : refusé, ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, run_id: run.id, text: `Déplacements demandés par ${persona.name} :\n${lines.join('\n')}` });
  }

  /**
   * La cheffe de projet demande la fusion de la branche d'une tâche en revue que sa persona relectrice a approuvée (ou
   * qu'un humain a validée) ; RG_33_14 : le DP l'autorise, puis la fusion suit le chemin habituel, vérification du dépôt
   * comprise. Elle ne pousse jamais elle-même, et ne redemande pas une fusion refusée.
   */
  private leadMerge(t: TaskRow, lead: Persona): string {
    if (t.merge_state === 'fusionnee') return 'déjà fusionnée.';
    if (t.merge_state === 'a-autoriser') return 'autorisation déjà demandée au DP.';
    if (!t.branch || !t.commits) throw new Problem(409, 'state', `${t.code} n’a pas de branche à fusionner.`);
    if (t.status !== 'en-revue' || !['revue-approuvee', 'revue-validee'].includes(t.merge_state ?? '')) {
      throw new Problem(
        409,
        'state',
        t.status === 'en-revue' && t.merge_state ? `${t.code} : ${MERGE_LABEL[t.merge_state]}.` : `${t.code} n’est pas en revue : seule une branche relue et approuvée se fusionne.`,
      );
    }
    // La revue n'attend plus d'humain : la décision qui reste est l'autorisation de la fusion, demandée au DP.
    const after = this.setTask(t.id, { merge_state: 'a-autoriser', merge_note: null, merged_by_persona: lead.id, review_asked_at: null, merge_asked_at: now() });
    this.note(after, `Fusion de ${t.branch} demandée par ${lead.name}, après la revue approuvée : elle attend l’autorisation du DP.`);
    return `autorisation de fusionner ${t.branch} demandée au DP ; le cockpit la fusionnera quand il l’aura autorisée, après la vérification du dépôt.`;
  }

  /** « L1/T3 », ou « T3 » quand un seul lot ouvert du projet a cette tâche. */
  private byRef(p: Project, ref: string): TaskRow | null {
    const [lot, code] = ref.includes('/') ? ref.split('/', 2) : [null, ref];
    const rows = (
      lot
        ? this.db.prepare("SELECT t.* FROM tasks t JOIN lots l ON l.id = t.lot_id WHERE t.project_id = ? AND t.origin = 'plan' AND l.code = ? AND t.code = ?").all(p.id, lot, code)
        : this.db.prepare("SELECT * FROM tasks WHERE project_id = ? AND origin = 'plan' AND code = ? AND status NOT IN ('terminee','annulee')").all(p.id, code)
    ) as Array<Record<string, unknown>>;
    return rows.length === 1 ? this.taskOf(rows[0]) : null;
  }

  /** Lancement piloté : à la validation d'un plan, la cheffe de projet lance les tâches qui peuvent partir. */
  private askLeadToLaunch(p: Project, lot: LotRow, threadId: string): void {
    const lead = this.projects.lead(p);
    const thread = this.runs.threadOf(threadId);
    if (!lead || !thread || p.status === 'archive') return;
    const prompt = `Le plan est validé : lot ${lot.code} « ${lot.title} ». Le lancement des tâches de ce projet est piloté : rien ne part sans toi. Lance les tâches qui peuvent partir maintenant, et dis en une phrase lesquelles et pourquoi.`;
    this.internal = true;
    try {
      const r = this.runs.createRun(thread.user_id, thread.id, lead, clampTo(lead, 'low'), prompt);
      this.runs.dispatch(r.id);
    } finally {
      this.internal = false;
    }
  }

  /** Le superviseur ou un admin clôt une tâche à la main (rapport vérifié hors du cockpit, par exemple). */
  close(u: User, id: string): TaskRow {
    const t = this.task(id);
    if (!t) throw new Problem(404, 'not_found', 'Tâche introuvable.');
    const p = this.projects.writable(t.project_id, u);
    if (!this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet ou un admin clôturent une tâche à la main.');
    if (t.status === 'en-cours') throw new Problem(409, 'state', 'Annule d’abord l’exécution en cours.');
    // Close sans fusion : une demande d'autorisation en attente a sa réponse, et la branche reste « non fusionnée ».
    this.mergeAnswered(u, t);
    const after = this.setTask(t.id, { status: 'terminee', ended_at: now(), ...(t.merge_state === 'a-autoriser' ? { merge_state: null, merge_asked_at: null } : {}) });
    this.dispatch();
    return after;
  }
}
