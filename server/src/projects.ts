// Projets (RG_33) et sujets (RG_36).
// Un projet réunit un dépôt, un superviseur, des membres et une équipe de personas ; un sujet est un besoin confié à une
// personne d'un projet, qu'elle cadre avec la cheffe de projet avant qu'il se réalise par les lots d'un plan.

import { randomUUID } from 'node:crypto';
import type { User } from './auth.ts';
import { type Db, now } from './db.ts';
import type { Hub } from './hub.ts';
import type { Notifications } from './notifications.ts';
import { type Persona, type Personas, clampEffort, isLeadRole } from './personas.ts';
import type { Runs, ThreadRow } from './runs.ts';

/** Erreur métier : renvoyée telle quelle au client avec son code HTTP. */
export class Problem extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface Project {
  id: string;
  name: string;
  /** Une phrase, 200 caractères au plus. */
  description: string;
  repo_url: string;
  main_branch: string;
  supervisor_id: string;
  status: 'actif' | 'archive';
  /** Lancement des tâches : automatique dès que leurs dépendances sont terminées, ou piloté par la cheffe de projet et les humains. */
  launch_mode: LaunchMode;
  /** RG_33_16 : dépôt prêt, ou dépôt vide qui attend (puis reçoit) le premier commit du cockpit. */
  repo_state: 'pret' | 'a-initialiser' | 'en-cours' | 'echec';
  /** Pile choisie à la création d'un nouveau dépôt (gabarits du premier commit). */
  repo_stack: string | null;
  /** Dernière étape ou raison d'un échec de l'initialisation. */
  repo_note: string | null;
  members: string[];
  personas: string[];
  created_at: number;
  updated_at: number;
}

export type LaunchMode = 'auto' | 'pilote';
const LAUNCH_MODES: LaunchMode[] = ['auto', 'pilote'];

const PROJECT_ID = /^[a-z0-9][a-z0-9-]{1,47}$/; // RG_33_01 : minuscules, chiffres, tirets
const REPO = /^(https:\/\/[^\s]+|ssh:\/\/[^\s]+|[\w.-]+@[\w.-]+:[^\s]+)$/; // https ou ssh (ssh:// ou git@hôte:chemin)
const FILE_REPO = /^file:\/\/\/[^\s]+$/; // dépôt local : tests, ou serveur et runners sur la même machine
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;
/** Piles des gabarits d'un nouveau dépôt (détail dans repoinit.ts). */
const STACK_IDS = ['node', 'java-maven', 'java-gradle', 'rust', 'python', 'autre'];

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
/** La cheffe de projet est la persona dont le rôle est « cheffe de projet » (ou « chef de projet »). */
export const isLead = (p: Persona) => isLeadRole(p.role ?? '');

export class Projects {
  db: Db;
  hub: Hub;
  personas: Personas;

  /** Accepte aussi les dépôts `file:///…` (STT_ALLOW_FILE_REPOS=1) : seulement quand serveur et runners partagent le disque. */
  allowFileRepos = false;

  constructor(db: Db, hub: Hub, personas: Personas) {
    this.db = db;
    this.hub = hub;
    this.personas = personas;
  }

  get(id: string): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Omit<Project, 'members' | 'personas'> | undefined;
    if (!r) return null;
    const members = (this.db.prepare('SELECT user_id FROM project_members WHERE project_id = ? ORDER BY user_id').all(id) as Array<{ user_id: string }>).map((x) => x.user_id);
    const personas = (this.db.prepare('SELECT persona_id FROM project_personas WHERE project_id = ? ORDER BY persona_id').all(id) as Array<{ persona_id: string }>).map((x) => x.persona_id);
    return { ...r, members, personas };
  }

  /** RG_33_02 : un admin voit tout, un superviseur ce qu'il supervise ou dont il est membre, un utilisateur ce dont il est membre. */
  canSee(p: Project, u: { id: string; role: string }): boolean {
    return u.role === 'admin' || p.supervisor_id === u.id || p.members.includes(u.id);
  }

  /** RG_33_03 : un superviseur gère les siens, un admin tous. */
  canManage(p: Project, u: { id: string; role: string }): boolean {
    return u.role === 'admin' || (u.role === 'superviseur' && p.supervisor_id === u.id);
  }

  /** Comptes qui voient le projet (hors admins, qui reçoivent tout). */
  audience(p: Project): string[] {
    return [...new Set([p.supervisor_id, ...p.members])];
  }

  list(u: { id: string; role: string }): Project[] {
    const ids = this.db.prepare('SELECT id FROM projects ORDER BY name').all() as Array<{ id: string }>;
    return ids.map((r) => this.get(r.id)!).filter((p) => this.canSee(p, u));
  }

  /** Projet visible et actif, sinon erreur : point d'entrée de toute écriture (RG_33_10). */
  writable(id: string, u: { id: string; role: string }): Project {
    const p = this.get(id);
    if (!p || !this.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
    if (p.status === 'archive') throw new Problem(409, 'archived', 'Projet archivé : il est en lecture seule.');
    return p;
  }

  /** Personas de l'équipe du projet, actives seulement. */
  team(p: Project): Persona[] {
    return p.personas.map((id) => this.personas.get(id)).filter((x): x is Persona & { status: string } => !!x && x.status === 'active');
  }

  lead(p: Project): Persona | null {
    return this.team(p).find(isLead) ?? null;
  }

  private userRole(id: string): string | null {
    const r = this.db.prepare("SELECT role FROM users WHERE id = ? AND status = 'actif'").get(id) as { role: string } | undefined;
    return r?.role ?? null;
  }

  private check(body: Partial<Project>, creating: boolean): void {
    if (creating && !PROJECT_ID.test(body.id ?? '')) throw new Problem(400, 'invalid', 'Identifiant invalide : 2 à 48 caractères, minuscules, chiffres et tirets.');
    if (body.name !== undefined && !String(body.name).trim()) throw new Problem(400, 'invalid', 'Nom requis.');
    if (body.name !== undefined && String(body.name).trim().length > 80) throw new Problem(400, 'invalid', 'Nom trop long : 80 caractères au plus.');
    if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 200)) throw new Problem(400, 'invalid', 'Description trop longue : 200 caractères au plus.');
    const url = String(body.repo_url ?? '');
    if (body.repo_url !== undefined && !REPO.test(url) && !(this.allowFileRepos && FILE_REPO.test(url))) {
      throw new Problem(400, 'invalid', 'Dépôt invalide : adresse https ou ssh attendue.');
    }
    if (body.main_branch !== undefined && !BRANCH.test(String(body.main_branch))) throw new Problem(400, 'invalid', 'Branche principale invalide.');
    if (body.launch_mode !== undefined && !LAUNCH_MODES.includes(body.launch_mode)) throw new Problem(400, 'invalid', 'Lancement des tâches : « auto » ou « pilote ».');
    for (const m of body.members ?? []) if (!this.userRole(m)) throw new Problem(400, 'invalid', `Compte inconnu ou inactif : ${m}.`);
    for (const pid of body.personas ?? []) if (!this.personas.get(pid)) throw new Problem(400, 'invalid', `Persona inconnue : ${pid}.`);
    if (body.supervisor_id !== undefined) {
      const role = this.userRole(body.supervisor_id);
      if (role !== 'superviseur' && role !== 'admin') throw new Problem(400, 'invalid', 'Le superviseur doit avoir le rôle superviseur ou admin.');
    }
  }

  private writeLinks(id: string, members?: string[], personas?: string[]): void {
    if (members) {
      this.db.prepare('DELETE FROM project_members WHERE project_id = ?').run(id);
      for (const m of new Set(members)) this.db.prepare('INSERT INTO project_members (project_id, user_id) VALUES (?,?)').run(id, m);
    }
    if (personas) {
      this.db.prepare('DELETE FROM project_personas WHERE project_id = ?').run(id);
      for (const p of new Set(personas)) this.db.prepare('INSERT INTO project_personas (project_id, persona_id) VALUES (?,?)').run(id, p);
    }
  }

  private announce(p: Project): Project {
    this.hub.broadcast({ type: 'project.updated', project: p }, { userIds: this.audience(p) });
    return p;
  }

  /**
   * `repo_init: { stack }` (RG_33_16) : le dépôt fourni est vide ; un runner y fera le premier commit des gabarits de cette
   * pile. Sans lui, le dépôt existe déjà avec sa branche principale.
   */
  create(u: User, body: Partial<Project> & { repo_init?: { stack?: unknown } | null }): Project {
    if (u.role !== 'superviseur' && u.role !== 'admin') throw new Problem(403, 'forbidden', 'Seuls un superviseur ou un admin créent un projet.');
    const supervisor = u.role === 'admin' && body.supervisor_id ? body.supervisor_id : u.id;
    const { repo_init, repo_state: _s, repo_stack: _k, repo_note: _n, ...rest } = body;
    const data = { ...rest, supervisor_id: supervisor, main_branch: rest.main_branch ?? 'main' };
    this.check(data, true);
    if (!data.repo_url) throw new Problem(400, 'invalid', 'Dépôt requis : adresse https ou ssh.');
    const stack = repo_init ? repo_init.stack ?? 'autre' : null;
    if (repo_init && !STACK_IDS.includes(String(stack))) throw new Problem(400, 'invalid', `Pile inconnue : ${STACK_IDS.join(', ')}.`);
    if (this.get(data.id!)) throw new Problem(409, 'exists', 'Un projet porte déjà cet identifiant.');
    const t = now();
    this.db
      .prepare('INSERT INTO projects (id, name, description, repo_url, main_branch, supervisor_id, status, launch_mode, repo_state, repo_stack, repo_note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        data.id!,
        String(data.name).trim(),
        String(data.description ?? '').trim(),
        data.repo_url!,
        data.main_branch,
        supervisor,
        'actif',
        data.launch_mode ?? 'auto',
        repo_init ? 'a-initialiser' : 'pret',
        stack === null ? null : String(stack),
        repo_init ? 'En attente d’une machine pour le premier commit.' : null,
        t,
        t,
      );
    this.writeLinks(data.id!, data.members ?? [], data.personas ?? []);
    return this.announce(this.get(data.id!)!);
  }

  /** Modification, archivage (`status: 'archive'`) ou restauration (`status: 'actif'`). */
  update(u: User, id: string, patch: Partial<Project>): Project {
    const p = this.get(id);
    if (!p || !this.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
    if (!this.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet ou un admin le gèrent.');
    if (patch.supervisor_id !== undefined && patch.supervisor_id !== p.supervisor_id && u.role !== 'admin') {
      throw new Problem(403, 'forbidden', 'Seul un admin change le superviseur.');
    }
    const restoring = patch.status === 'actif' && p.status === 'archive';
    if (p.status === 'archive' && !restoring) throw new Problem(409, 'archived', 'Projet archivé : restaure-le avant de le modifier.');
    if (patch.status !== undefined && patch.status !== 'actif' && patch.status !== 'archive') throw new Problem(400, 'invalid', 'État inconnu.');
    this.check(patch, false);
    const next = { ...p, ...patch };
    this.db
      .prepare('UPDATE projects SET name = ?, description = ?, repo_url = ?, main_branch = ?, supervisor_id = ?, status = ?, launch_mode = ?, updated_at = ? WHERE id = ?')
      .run(String(next.name).trim(), String(next.description ?? '').trim(), next.repo_url, next.main_branch, next.supervisor_id, next.status, next.launch_mode, now(), id);
    this.writeLinks(id, patch.members, patch.personas);
    const after = this.get(id)!;
    // Un membre retiré ne doit plus recevoir les événements : il est prévenu une dernière fois.
    const gone = this.audience(p).filter((x) => !this.audience(after).includes(x));
    if (gone.length) this.hub.broadcast({ type: 'project.deleted', project_id: id }, { userIds: gone });
    return this.announce(after);
  }

  /** RG_33_03 : seul un admin supprime, et seulement un projet archivé. Le dépôt distant n'est pas touché. */
  remove(u: User, id: string): void {
    const p = this.get(id);
    if (!p || !this.canSee(p, u)) throw new Problem(404, 'not_found', 'Projet introuvable.');
    if (u.role !== 'admin') throw new Problem(403, 'forbidden', 'Seul un admin supprime un projet.');
    if (p.status !== 'archive') throw new Problem(409, 'not_archived', 'Archive le projet avant de le supprimer.');
    const threads = (this.db.prepare('SELECT id FROM threads WHERE project_id = ?').all(id) as Array<{ id: string }>).map((t) => t.id);
    this.db.exec('BEGIN');
    try {
      for (const t of threads) {
        this.db.prepare('DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE thread_id = ?)').run(t);
        this.db.prepare('DELETE FROM runs WHERE thread_id = ?').run(t);
        this.db.prepare('DELETE FROM threads WHERE id = ?').run(t);
      }
      this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.hub.broadcast({ type: 'project.deleted', project_id: id }, { userIds: this.audience(p) });
  }
}

// ---- sujets ----------------------------------------------------------------------------------------------------------

export type SujetState = 'a-cadrer' | 'cadrage' | 'realisation' | 'clos' | 'abandonne';
const STATE_ORDER: SujetState[] = ['a-cadrer', 'cadrage', 'realisation', 'clos', 'abandonne'];
const PRIORITIES = ['haute', 'normale', 'basse'] as const;
type Priority = (typeof PRIORITIES)[number];

interface SujetRow {
  id: string;
  project_id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee_id: string;
  created_by: string;
  closed_at: number | null;
  abandoned_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface SujetView extends SujetRow {
  state: SujetState;
  /** Quelque chose attend la personne assignée (RG_36_11) : sujet à cadrer, ou dernière parole à la cheffe de projet. */
  waiting: boolean;
  last_activity: number;
  cadrage_thread_id: string | null;
}

export class Sujets {
  db: Db;
  hub: Hub;
  projects: Projects;
  runs: Runs;
  /** Lot S4 : la personne à qui l'on confie un sujet est prévenue (RG_36_02, RG_36_09). */
  notes: Notifications | null = null;

  constructor(db: Db, hub: Hub, projects: Projects, runs: Runs) {
    this.db = db;
    this.hub = hub;
    this.projects = projects;
    this.runs = runs;
  }

  private row(id: string): SujetRow | null {
    return (this.db.prepare('SELECT * FROM sujets WHERE id = ?').get(id) as SujetRow | undefined) ?? null;
  }

  private cadrageThread(s: SujetRow, userId = s.assignee_id): { id: string } | null {
    return (this.db.prepare("SELECT id FROM threads WHERE sujet_id = ? AND user_id = ? AND kind = 'cadrage'").get(s.id, userId) as { id: string } | undefined) ?? null;
  }

  /** Lots rattachés au sujet : le lot S2 (plans et tâches) branchera ce compteur. */
  attachedLots(_s: SujetRow): number {
    return 0;
  }

  /** RG_36_05 : l'état se déduit des données ; seuls « clos » et « abandonné » se posent à la main. */
  view(s: SujetRow): SujetView {
    const th = this.cadrageThread(s);
    const last = th
      ? (this.db.prepare('SELECT from_kind, created_at FROM messages WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(th.id) as
          | { from_kind: string; created_at: number }
          | undefined)
      : undefined;
    let state: SujetState;
    if (s.abandoned_at) state = 'abandonne';
    else if (s.closed_at) state = 'clos';
    else if (this.attachedLots(s) > 0) state = 'realisation';
    else if (last) state = 'cadrage';
    else state = 'a-cadrer';
    const open = state === 'a-cadrer' || state === 'cadrage' || state === 'realisation';
    const waiting = open && (state === 'a-cadrer' || last?.from_kind === 'persona');
    return { ...s, state, waiting, last_activity: Math.max(s.updated_at, last?.created_at ?? 0), cadrage_thread_id: th?.id ?? null };
  }

  /** RG_36_03 : visible de l'assigné, du créateur, du superviseur et des admins, jamais d'un compte qui ne voit pas le projet. */
  canSee(s: SujetRow, u: { id: string; role: string }): boolean {
    const p = this.projects.get(s.project_id);
    if (!p || !this.projects.canSee(p, u)) return false;
    return u.role === 'admin' || s.assignee_id === u.id || s.created_by === u.id || p.supervisor_id === u.id;
  }

  private audience(s: SujetRow): string[] {
    const p = this.projects.get(s.project_id);
    return [...new Set([s.assignee_id, s.created_by, ...(p ? [p.supervisor_id] : [])])];
  }

  private log(s: SujetRow, by: User | null, what: string): void {
    this.db.prepare('INSERT INTO sujet_events (sujet_id, at, by_id, what) VALUES (?,?,?,?)').run(s.id, now(), by?.id ?? null, what);
  }

  private announce(id: string): SujetView {
    const s = this.row(id)!;
    const v = this.view(s);
    this.hub.broadcast({ type: 'sujet.updated', sujet: v }, { userIds: this.audience(s) });
    return v;
  }

  private userName(id: string): string {
    return (this.db.prepare('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? id;
  }

  get(u: User, id: string): SujetView {
    const s = this.row(id);
    if (!s || !this.canSee(s, u)) throw new Problem(404, 'not_found', 'Sujet introuvable.');
    return this.view(s);
  }

  history(u: User, id: string): Array<{ at: number; by_id: string | null; what: string }> {
    this.get(u, id);
    return this.db.prepare('SELECT at, by_id, what FROM sujet_events WHERE sujet_id = ? ORDER BY id').all(id) as never;
  }

  /**
   * RG_36_04 : par défaut, les sujets ouverts assignés au compte, tous projets confondus.
   * `assignee` : un superviseur filtre parmi les membres de ses projets, un admin parmi tous ; la visibilité tranche de toute façon.
   * RG_36_11 : ce qui attend la personne d'abord, puis l'état, la priorité et l'activité la plus récente.
   */
  list(u: User, f: { project?: string; assignee?: string; state?: string; q?: string }): SujetView[] {
    const assignee = f.assignee === 'all' ? null : f.assignee || u.id;
    const rows = this.db.prepare('SELECT * FROM sujets ORDER BY created_at DESC').all() as unknown as SujetRow[];
    const q = f.q ? norm(f.q) : null;
    const state = f.state || 'ouverts';
    return rows
      .filter((s) => this.canSee(s, u))
      .filter((s) => !f.project || s.project_id === f.project)
      .filter((s) => !assignee || s.assignee_id === assignee)
      .filter((s) => !q || norm(`${s.title} ${s.description}`).includes(q))
      .map((s) => this.view(s))
      .filter((v) => state === 'tous' || (state === 'ouverts' ? v.state !== 'clos' && v.state !== 'abandonne' : v.state === state))
      .sort(
        (a, b) =>
          Number(b.waiting) - Number(a.waiting) ||
          STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) ||
          PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
          b.last_activity - a.last_activity,
      );
  }

  /** RG_36_02 : tout membre d'un projet actif crée un sujet pour lui-même ; l'assigner à un autre revient au superviseur ou à un admin. */
  create(u: User, body: { project_id?: string; title?: string; description?: string; priority?: string; assignee_id?: string }): SujetView {
    const p = this.projects.writable(String(body.project_id ?? ''), u);
    const title = String(body.title ?? '').trim();
    if (!title) throw new Problem(400, 'invalid', 'Titre requis.');
    const priority = (body.priority ?? 'normale') as Priority;
    if (!PRIORITIES.includes(priority)) throw new Problem(400, 'invalid', 'Priorité : haute, normale ou basse.');
    const assignee = body.assignee_id || u.id;
    if (assignee !== u.id && !this.projects.canManage(p, u)) {
      throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet et les admins assignent un sujet à un autre membre.');
    }
    if (!this.projects.audience(p).includes(assignee)) throw new Problem(400, 'invalid', 'La personne assignée doit être membre du projet.');
    const id = `su-${randomUUID()}`;
    const t = now();
    this.db
      .prepare('INSERT INTO sujets (id, project_id, title, description, priority, assignee_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, p.id, title, String(body.description ?? '').trim(), priority, assignee, u.id, t, t);
    const s = this.row(id)!;
    this.log(s, u, assignee === u.id ? 'Sujet créé' : `Sujet créé et assigné à ${this.userName(assignee)}`);
    if (assignee !== u.id) this.notifyAssigned(s, u, p, 'Nouveau sujet');
    return this.announce(id);
  }

  private notifyAssigned(s: SujetRow, u: User, p: Project, what: string): void {
    const lead = this.projects.lead(p);
    this.notes?.notify([s.assignee_id], {
      kind: 'sujet.assigne',
      level: 'info',
      title: `${what} : ${s.title}`,
      text: `${u.name} te confie ce sujet dans ${p.name}. Cadre-le avec ${lead?.name ?? 'la cheffe de projet'} depuis l’accueil.`,
      project_id: p.id,
      link: { screen: 'accueil', sujet_id: s.id },
    });
  }

  /** Modifie, réassigne (RG_36_09), clôt, abandonne ou rouvre (RG_36_10). */
  update(
    u: User,
    id: string,
    patch: { title?: string; description?: string; priority?: string; assignee_id?: string; action?: 'close' | 'abandon' | 'reopen'; confirm?: boolean },
  ): SujetView {
    const s = this.row(id);
    if (!s || !this.canSee(s, u)) throw new Problem(404, 'not_found', 'Sujet introuvable.');
    const p = this.projects.writable(s.project_id, u);
    const manager = this.projects.canManage(p, u);
    const involved = manager || s.assignee_id === u.id || s.created_by === u.id;
    if (!involved) throw new Problem(403, 'forbidden', 'Droits insuffisants sur ce sujet.');
    const v = this.view(s);
    const changes: string[] = [];
    const sets: Record<string, unknown> = {};

    if (patch.title !== undefined) {
      const t = String(patch.title).trim();
      if (!t) throw new Problem(400, 'invalid', 'Titre requis.');
      if (t !== s.title) (sets.title = t), changes.push(`Titre : ${t}`);
    }
    if (patch.description !== undefined && String(patch.description).trim() !== s.description) {
      sets.description = String(patch.description).trim();
      changes.push('Description modifiée');
    }
    if (patch.priority !== undefined && patch.priority !== s.priority) {
      if (!PRIORITIES.includes(patch.priority as Priority)) throw new Problem(400, 'invalid', 'Priorité : haute, normale ou basse.');
      sets.priority = patch.priority;
      changes.push(`Priorité : ${patch.priority}`);
    }
    if (patch.assignee_id !== undefined && patch.assignee_id !== s.assignee_id) {
      if (!manager) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet et les admins réassignent un sujet.');
      if (!this.projects.audience(p).includes(patch.assignee_id)) throw new Problem(400, 'invalid', 'La personne assignée doit être membre du projet.');
      sets.assignee_id = patch.assignee_id;
      changes.push(`Réassigné à ${this.userName(patch.assignee_id)}`);
    }
    if (patch.action === 'close') {
      if (v.state === 'clos' || v.state === 'abandonne') throw new Problem(409, 'closed', 'Le sujet est déjà fermé.');
      // RG_36_10 : avec des tâches ouvertes, confirmation demandée (le lot S2 fournira le décompte).
      const open = this.openTasks(s);
      if (open > 0 && !patch.confirm) throw new Problem(409, 'confirm', `${open} tâche(s) encore ouverte(s) : confirme la clôture.`);
      sets.closed_at = now();
      changes.push('Sujet clos');
    } else if (patch.action === 'abandon') {
      if (v.state === 'clos' || v.state === 'abandonne') throw new Problem(409, 'closed', 'Le sujet est déjà fermé.');
      if (this.attachedLots(s) > 0) throw new Problem(409, 'has_plan', 'Un sujet dont un plan a été validé ne peut pas être abandonné : clos-le.');
      sets.abandoned_at = now();
      changes.push('Sujet abandonné');
    } else if (patch.action === 'reopen') {
      if (v.state !== 'clos' && v.state !== 'abandonne') throw new Problem(409, 'open', 'Le sujet est déjà ouvert.');
      sets.closed_at = null;
      sets.abandoned_at = null;
      changes.push('Sujet rouvert');
    } else if (patch.action !== undefined) {
      throw new Problem(400, 'invalid', 'Action inconnue : close, abandon ou reopen.');
    }
    if (!changes.length) return v;
    const cols = Object.keys(sets);
    this.db.prepare(`UPDATE sujets SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...(cols.map((c) => sets[c]) as never[]), now(), id);
    for (const c of changes) this.log(s, u, c);
    // L'ancien assigné garde la vue de ce qu'il a cadré : il reçoit la mise à jour lui aussi.
    const after = this.announce(id);
    if (sets.assignee_id) {
      this.hub.broadcast({ type: 'sujet.updated', sujet: after }, { userId: s.assignee_id });
      if (sets.assignee_id !== u.id) this.notifyAssigned(this.row(id)!, u, p, 'Sujet réassigné');
    }
    return after;
  }

  /** Tâches ouvertes du sujet : le lot S2 (plans et tâches) branchera ce compteur. */
  openTasks(_s: SujetRow): number {
    return 0;
  }

  /**
   * RG_36_06 : la personne assignée ouvre (ou reprend) son fil de cadrage, privé, avec la cheffe de projet du projet.
   * Au premier passage, le cockpit y pose la fiche du sujet et la cheffe de projet ouvre le cadrage (RG_36_07).
   */
  cadrage(u: User, id: string): { thread: ThreadRow; started: boolean; run_id: string | null } {
    const s = this.row(id);
    if (!s || !this.canSee(s, u)) throw new Problem(404, 'not_found', 'Sujet introuvable.');
    if (s.assignee_id !== u.id) throw new Problem(403, 'forbidden', 'Seule la personne assignée ouvre le cadrage du sujet.');
    const p = this.projects.writable(s.project_id, u);
    const v = this.view(s);
    if (v.state === 'clos' || v.state === 'abandonne') throw new Problem(409, 'closed', 'Sujet fermé : rouvre-le pour reprendre le cadrage.');
    const lead = this.projects.lead(p);
    if (!lead) throw new Problem(409, 'no_lead', 'Aucune cheffe de projet active dans l’équipe du projet : le cadrage est impossible.');
    const existing = this.cadrageThread(s, u.id);
    if (existing && this.runs.messages(existing.id).length) {
      return { thread: this.runs.threadOf(existing.id)!, started: false, run_id: null };
    }
    const thread = existing ? this.runs.threadOf(existing.id)! : this.runs.createThread(u.id, lead.id, `Cadrage · ${s.title}`, { project_id: p.id, sujet_id: s.id, kind: 'cadrage' });
    const fiche = [
      `**Sujet** : ${s.title}`,
      `**Projet** : ${p.name}`,
      `**Priorité** : ${s.priority}`,
      `**Confié à** : ${this.userName(s.assignee_id)}`,
      s.description ? `\n${s.description}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, text: fiche, meta: { card: 'sujet', sujet_id: s.id } }, [u.id]);
    const prompt =
      `${fiche}\n\n---\n\nOuvre le cadrage de ce sujet avec ${this.userName(u.id)}. ` +
      'Tant que le périmètre, le critère de fin ou une contrainte importante manquent, pose au plus trois questions, au besoin avec une carte de choix (bloc card), et ne propose pas de plan. ' +
      `Une fois le besoin clair, propose un plan dont l’objectif est le titre du sujet : « ${s.title} ».`;
    const eff = clampEffort(lead, null);
    const run = this.runs.createRun(u.id, thread.id, lead, eff.effort, prompt);
    this.runs.dispatch(run.id);
    this.log(s, u, 'Cadrage ouvert avec la cheffe de projet');
    this.announce(s.id);
    return { thread, started: true, run_id: run.id };
  }
}
