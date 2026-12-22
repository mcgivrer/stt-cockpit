import { randomUUID } from 'node:crypto';
import { type CardAnswer, extractCards } from './cards.ts';
import { type Db, json, now, parse } from './db.ts';
import type { Hub, RunnerConn } from './hub.ts';
import type { Machines } from './machines.ts';
import type { Notifications } from './notifications.ts';
import { type Persona, type Personas, clampEffort, parseMentions } from './personas.ts';
import type { Projects } from './projects.ts';
import type { Effort, GitResult, Provider, RunnerToServer, Usage, Workspace } from './protocol.ts';

type Ended = Extract<RunnerToServer, { type: 'run.ended' }>;

export interface RunRow {
  id: string;
  /** Exécution demandée par le message d'un humain (et non par le serveur). */
  human?: number;
  thread_id: string;
  persona_id: string;
  user_id: string;
  machine_uuid: string | null;
  provider: Provider;
  model: string | null;
  effort: Effort;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  session_id: string | null;
  prompt: string;
  text: string | null;
  usage: Usage | null;
  cost_usd: number | null;
  /**
   * reported : donné par le CLI (RG_26_02) ; computed : calculé d'après pricing.yaml (RG_26_03) ; forfait : le CLI déclare
   * 0 $, le modèle est couvert par un abonnement, et `cost_usd` est l'équivalent API s'il a un tarif (RG_26_04) ; null : inconnu.
   */
  cost_source: 'reported' | 'computed' | 'forfait' | null;
  wall_ms: number | null;
  error: string | null;
  task_id: string | null;
  /** Réponse attendue : `lead` (réponse et plan éventuel de la cheffe de projet), `report` (rapport de fin de tâche). */
  output: RunOutput;
  /** Sortie structurée native rendue par le CLI. */
  structured: Record<string, unknown> | null;
  /** Bilan git de l'exécution (worktree en mode branche). */
  git: GitResult | null;
  /** En file : ce qu'elle attend, dit à l'utilisateur (aucune machine qui a le modèle, toutes occupées…). */
  waiting: string | null;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
}

export type RunOutput = 'lead' | 'report' | null;

type Refusal = 'offline' | 'updating' | 'provider' | 'model' | 'git' | 'reserved' | 'placement';

/**
 * Le modèle d'une persona est-il annoncé par la machine ? Oui sans modèle (défaut du CLI) ou si la machine n'annonce rien
 * (Codex, Antigravity, Vibe sans déclaration : on ne sait pas, on laisse partir). Sinon, le nom exact, ou un alias annoncé
 * qui est un segment du nom complet : « opus » pour « claude-opus-4-1 ».
 */
export function modelAnnounced(models: string[], model: string | null): boolean {
  if (!model || !models.length) return true;
  const m = model.toLowerCase();
  return models.some((a) => {
    const x = a.toLowerCase();
    return x === m || `-${m}-`.includes(`-${x}-`);
  });
}

/** Ce qu'une exécution emporte en plus de son prompt : schéma de sortie et worktree. */
export interface RunExtras {
  output_schema: Record<string, unknown> | null;
  workspace: Workspace | null;
}

/** Points d'accroche du travail planifié (plans, tâches) : branchés par `Work`, sans dépendance circulaire. */
export interface RunHooks {
  /** Contexte ajouté au prompt d'une persona (état du projet pour la cheffe de projet, RG_25_01) et réponse attendue. */
  prompt?(thread: ThreadRow, persona: Persona, prompt: string): { prompt: string; output: RunOutput };
  /** Au moment d'envoyer l'exécution : schéma de sortie (S2b) et worktree (RG_33_05). */
  start?(run: RunRow, persona: Persona): RunExtras;
  /** Texte affiché dans le fil pour une réponse (une sortie structurée n'est pas montrée brute). */
  render?(run: RunRow, text: string, structured: Record<string, unknown> | null): string;
  /** Une demande directe vient d'être créée (RG_33_13). */
  directRequest?(thread: ThreadRow, persona: Persona, run: RunRow): void;
  /** Une exécution est finie (terminée, en échec ou annulée), après la réponse postée dans le fil. */
  finished?(run: RunRow): void;
}

export interface ThreadRow {
  id: string;
  user_id: string;
  persona_id: string | null;
  title: string;
  project_id: string | null;
  sujet_id: string | null;
  /** direct : fil privé avec une persona ; reunion : fil commun du projet ; cadrage : fil privé d'un sujet avec la cheffe de projet ;
   *  tache : fil d'exécution d'une tâche de plan. */
  kind: 'direct' | 'reunion' | 'cadrage' | 'tache';
  created_at: number;
}

export interface MessageRow {
  id: string;
  thread_id: string;
  from_kind: 'user' | 'persona' | 'system';
  from_id: string | null;
  text: string;
  run_id: string | null;
  meta: unknown;
  created_at: number;
  /** Réponses données aux cartes du message (RG_34_08), par rang de carte. */
  answers?: Record<number, CardAnswer>;
}

export class Runs {
  db: Db;
  hub: Hub;
  machines: Machines;
  personas: Personas;
  /** Branché après construction (les sujets dépendent eux-mêmes des exécutions). */
  projects: Projects | null = null;
  hooks: RunHooks = {};
  /** Notifications (lot S4) : budget du jour des personas après chaque exécution. */
  notes: Notifications | null = null;

  /** RG_26_03 : équivalent coût calculé quand le CLI ne le rapporte pas (posé par l'application, d'après pricing.yaml). */
  priceOf: ((provider: string, model: string | null, usage: Usage | null) => number | null) | null = null;

  constructor(db: Db, hub: Hub, machines: Machines, personas: Personas) {
    this.db = db;
    this.hub = hub;
    this.machines = machines;
    this.personas = personas;
  }

  // ---- fils et messages -------------------------------------------------------------------------------------------

  createThread(
    userId: string,
    personaId: string | null,
    title: string,
    opts: { project_id?: string | null; sujet_id?: string | null; kind?: ThreadRow['kind'] } = {},
  ): ThreadRow {
    const id = `th-${randomUUID()}`;
    this.db
      .prepare('INSERT INTO threads (id, user_id, persona_id, title, project_id, sujet_id, kind, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, userId, personaId, title, opts.project_id ?? null, opts.sujet_id ?? null, opts.kind ?? 'direct', now());
    return this.threadOf(id)!;
  }

  threadOf(id: string): ThreadRow | null {
    return (this.db.prepare('SELECT id, user_id, persona_id, title, project_id, sujet_id, kind, created_at FROM threads WHERE id = ?').get(id) as ThreadRow | undefined) ?? null;
  }

  /** Fils hors projet du compte (le cockpit d'avant les projets). */
  listThreads(userId: string, all: boolean): unknown[] {
    const sql = all ? 'SELECT * FROM threads ORDER BY created_at DESC' : 'SELECT * FROM threads WHERE user_id = ? AND project_id IS NULL ORDER BY created_at DESC';
    return (all ? this.db.prepare(sql).all() : this.db.prepare(sql).all(userId)) as unknown[];
  }

  /** Fils d'un projet visibles du compte : les siens (privés, cadrages) et le fil de réunion ; un admin voit tout. */
  projectThreads(projectId: string, u: { id: string; role: string }): ThreadRow[] {
    const rows = this.db.prepare('SELECT * FROM threads WHERE project_id = ? ORDER BY created_at').all(projectId) as unknown as ThreadRow[];
    return rows.filter((t) => u.role === 'admin' || t.kind === 'reunion' || t.user_id === u.id);
  }

  /** Ce que la liste des fils d'un projet montre en plus : nombre de messages, dernier message, exécutions en cours. */
  threadSummary(t: ThreadRow): ThreadRow & { messages: number; last_at: number | null; active_runs: unknown[] } {
    const m = this.db.prepare('SELECT COUNT(*) AS n, MAX(created_at) AS last FROM messages WHERE thread_id = ?').get(t.id) as { n: number; last: number | null };
    const active = this.db
      .prepare("SELECT id, persona_id, user_id, status, effort, task_id, machine_uuid, created_at, started_at FROM runs WHERE thread_id = ? AND status IN ('queued','running') ORDER BY created_at")
      .all(t.id) as unknown[];
    return { ...t, messages: m.n, last_at: m.last, active_runs: active };
  }

  /** Lecture d'un fil : le sien, le fil de réunion d'un projet visible, ou tout fil pour un admin. */
  canRead(t: ThreadRow, u: { id: string; role: string }): boolean {
    if (u.role === 'admin' || t.user_id === u.id) return true;
    if (t.kind !== 'reunion' || !t.project_id || !this.projects) return false;
    const p = this.projects.get(t.project_id);
    return !!p && this.projects.canSee(p, u);
  }

  /** Qui reçoit les événements d'un fil : son propriétaire, ou tout le projet pour le fil de réunion. */
  audienceOf(threadId: string): string[] {
    const t = this.threadOf(threadId);
    if (!t) return [];
    if (t.kind === 'reunion' && t.project_id && this.projects) {
      const p = this.projects.get(t.project_id);
      if (p) return this.projects.audience(p);
    }
    return [t.user_id];
  }

  addMessage(
    m: { thread_id: string; from_kind: MessageRow['from_kind']; from_id: string | null; text: string; run_id?: string | null; meta?: unknown },
    audience: string | string[] = this.audienceOf(m.thread_id),
  ): MessageRow {
    const row: MessageRow = {
      id: `m-${randomUUID()}`,
      thread_id: m.thread_id,
      from_kind: m.from_kind,
      from_id: m.from_id,
      text: m.text,
      run_id: m.run_id ?? null,
      meta: m.meta ?? null,
      created_at: now(),
    };
    this.db
      .prepare('INSERT INTO messages (id, thread_id, from_kind, from_id, text, run_id, meta, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(row.id, row.thread_id, row.from_kind, row.from_id, row.text, row.run_id, row.meta === null ? null : json(row.meta), row.created_at);
    this.hub.broadcast({ type: 'message.created', message: row }, { userIds: Array.isArray(audience) ? audience : [audience] });
    return row;
  }

  messages(threadId: string): MessageRow[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at, rowid').all(threadId) as Array<Record<string, unknown>>;
    return this.messagesWithAnswers(rows.map((r) => ({ ...(r as unknown as MessageRow), meta: parse(r.meta as string | null, null) })));
  }

  message(id: string): MessageRow | null {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? { ...(r as unknown as MessageRow), meta: parse(r.meta as string | null, null) } : null;
  }

  /** Ajoute aux messages qui portent des cartes les réponses qu'elles ont reçues : qui, quoi et quand (RG_34_08). */
  messagesWithAnswers(rows: MessageRow[]): MessageRow[] {
    const ids = rows.filter((m) => (m.meta as { cards?: unknown[] } | null)?.cards?.length).map((m) => m.id);
    if (!ids.length) return rows;
    const found = this.db
      .prepare(
        `SELECT a.message_id, a.card, a.action, a.label, a.by_id, u.name AS by_name, a.note, a.at FROM card_answers a JOIN users u ON u.id = a.by_id
         WHERE a.message_id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(...ids) as unknown as Array<CardAnswer & { message_id: string; card: number }>;
    const by = new Map<string, Record<number, CardAnswer>>();
    for (const { message_id, card, ...a } of found) by.set(message_id, { ...(by.get(message_id) ?? {}), [card]: { ...a } });
    return rows.map((m) => (ids.includes(m.id) ? { ...m, answers: by.get(m.id) ?? {} } : m));
  }

  // Message d'un utilisateur : une exécution par persona mentionnée, ou la persona du fil privé.
  postUserMessage(userId: string, threadId: string, text: string): { message: MessageRow; runs: RunRow[]; errors: string[] } {
    const thread = this.threadOf(threadId)!;
    const message = this.addMessage({ thread_id: threadId, from_kind: 'user', from_id: userId, text });
    // RG_33_04 : dans un projet, seules les personas de son équipe répondent.
    const project = thread.project_id && this.projects ? this.projects.get(thread.project_id) : null;
    const targets: Array<{ persona: Persona; effort: Effort | null }> = [];
    const errors: string[] = [];
    const mentions = parseMentions(text);
    // Effort libre (`!high`, sans mention accrochée) : il vaut pour les personas visées sans effort propre ; retiré du prompt.
    const loose = /(^|\s)!(low|medium|high|xhigh|max)\b/u.exec(text);
    const prompt = loose ? text.replace(/(^|\s)!(low|medium|high|xhigh|max)\b/u, '$1').trim() : text;
    for (const m of mentions) {
      const p = this.personas.resolve(m.handle);
      if (!p) errors.push(`Aucune persona ne répond à @${m.handle}.`);
      else if (project && !project.personas.includes(p.id)) errors.push(`${p.name} ne fait pas partie de l’équipe du projet ${project.name}.`);
      else targets.push({ persona: p, effort: m.effort });
    }
    // La persona du fil répond quand personne n'est mentionné ; dans un fil de projet sans persona (réunion), c'est la
    // cheffe de projet (RG_30_13, RG_25_01). Une mention refusée ne fait répondre personne à la place.
    if (!mentions.length) {
      const p = thread.persona_id ? this.personas.get(thread.persona_id) : project && this.projects ? this.projects.lead(project) : null;
      if (p && p.status === 'active') targets.push({ persona: p, effort: null });
    }
    if (!targets.length && !errors.length) errors.push('Mentionne une persona avec @nom, par exemple @lea.');
    const runs: RunRow[] = [];
    for (const t of targets) {
      const eff = clampEffort(t.persona, t.effort ?? ((loose?.[2] as Effort | undefined) ?? null));
      if (eff.error) {
        errors.push(eff.error);
        continue;
      }
      const run = this.createRun(userId, threadId, t.persona, eff.effort, prompt);
      // RG_30_18 : exécution demandée par un humain ; seule celle-là peut proposer une nouvelle version de prompt.
      this.db.prepare('UPDATE runs SET human = 1 WHERE id = ?').run(run.id);
      runs.push({ ...run, human: 1 });
      if (project) this.hooks.directRequest?.(thread, t.persona, run);
    }
    for (const e of errors) this.addMessage({ thread_id: threadId, from_kind: 'system', from_id: null, text: e });
    for (const r of runs) this.dispatch(r.id);
    return { message, runs, errors };
  }

  // ---- exécutions -------------------------------------------------------------------------------------------------

  createRun(userId: string, threadId: string, persona: Persona, effort: Effort, prompt: string, taskId: string | null = null, output: RunOutput = null): RunRow {
    const id = `run-${randomUUID()}`;
    const thread = this.threadOf(threadId);
    let full = prompt;
    if (thread && this.hooks.prompt && output === null) ({ prompt: full, output } = this.hooks.prompt(thread, persona, prompt));
    this.db
      .prepare(
        `INSERT INTO runs (id, thread_id, persona_id, user_id, provider, model, effort, status, prompt, task_id, output, created_at)
         VALUES (?,?,?,?,?,?,?,'queued',?,?,?,?)`,
      )
      .run(id, threadId, persona.id, userId, persona.provider, persona.model, effort, full, taskId, output, now());
    const run = this.getRun(id)!;
    this.hub.broadcast({ type: 'run.updated', run }, { userIds: this.audienceOf(threadId) });
    void userId;
    return run;
  }

  getRun(id: string): RunRow | null {
    const r = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      ...(r as unknown as RunRow),
      usage: parse<Usage | null>(r.usage as string | null, null),
      structured: parse<Record<string, unknown> | null>(r.structured as string | null, null),
      git: parse<GitResult | null>(r.git as string | null, null),
    };
  }

  private setRun(id: string, patch: Record<string, unknown>): RunRow {
    const keys = Object.keys(patch);
    this.db.prepare(`UPDATE runs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...(keys.map((k) => (typeof patch[k] === 'object' && patch[k] !== null ? json(patch[k]) : patch[k])) as never[]), id);
    const run = this.getRun(id)!;
    this.hub.broadcast({ type: 'run.updated', run }, { userIds: this.audienceOf(run.thread_id) });
    return run;
  }

  events(runId: string): unknown[] {
    return (this.db.prepare('SELECT seq, kind, data, at FROM run_events WHERE run_id = ? ORDER BY seq').all(runId) as Array<Record<string, unknown>>).map((e) => ({
      ...e,
      data: parse(e.data as string, null),
    }));
  }

  // ---- placement ----------------------------------------------------------------------------------------------------

  // Machine éligible : en ligne, harness du fournisseur opérationnel, modèle annoncé, réservation et placement respectés
  // (créneau libre à part). `refusal` dit la première condition qui manque, pour expliquer une exécution en file.
  private eligible(conn: RunnerConn, run: RunRow, persona: Persona, needsGit = false): boolean {
    return this.refusal(conn, run, persona, needsGit) === null;
  }

  private refusal(conn: RunnerConn, run: RunRow, persona: Persona, needsGit: boolean): Refusal | null {
    if (conn.socket.readyState !== 1) return 'offline';
    // RG_15_11 : une machine en cours de mise à jour ne reçoit plus d'exécution.
    if (conn.updating) return 'updating';
    const h = conn.harnesses.find((x) => x.provider === run.provider);
    if (!h || !h.ok) return 'provider';
    // RG_30_16 : une machine qui annonce ses modèles et pas celui de la persona ne la reçoit pas (abonnement trop juste).
    if (!modelAnnounced(h.models ?? [], run.model)) return 'model';
    if (needsGit && !conn.git) return 'git';
    const row = this.machines.get(conn.uuid);
    if (!row) return 'offline';
    if (row.reserved && row.owner_id !== run.user_id) return 'reserved';
    const pl = persona.placement ?? {};
    if (pl.machine && pl.machine !== conn.uuid) return 'placement';
    if (pl.labels?.length && !pl.labels.every((l) => row.labels.includes(l))) return 'placement';
    return null;
  }

  /** Pourquoi aucune machine ne prend l'exécution : la raison de la machine qui en est la plus proche. */
  private whyQueued(run: RunRow, persona: Persona, needsGit: boolean, home: boolean): string {
    if (home) return `attend la machine qui garde sa session (${persona.name} y a son contexte), occupée pour l'instant`;
    const conns = [...this.hub.runners.values()];
    const order: Refusal[] = ['offline', 'updating', 'provider', 'model', 'git', 'reserved', 'placement'];
    const refusals = conns.map((c) => this.refusal(c, run, persona, needsGit));
    if (refusals.some((r) => r === null)) return 'toutes les machines qui peuvent la prendre sont occupées';
    const best = refusals.reduce<Refusal | null>((a, r) => (a === null || order.indexOf(r!) > order.indexOf(a) ? r : a), null);
    const engine = run.provider;
    switch (best) {
      case null:
      case 'offline':
        return 'aucune machine en ligne';
      case 'updating':
        return 'les machines qui peuvent la prendre se mettent à jour';
      case 'provider':
        return `aucune machine en ligne n'a ${engine} en état de marche`;
      case 'model':
        return `aucune machine n'annonce le modèle ${run.model} pour ${engine} : déclare-le sur une machine (stt-runner --models ${engine}=…) ou change le modèle de ${persona.name}`;
      case 'git':
        return 'aucune machine en ligne n’a git, nécessaire pour travailler dans le dépôt du projet';
      case 'reserved':
        return 'les machines qui ont ce qu’il faut sont réservées à d’autres comptes';
      case 'placement':
        return `aucune machine en ligne ne correspond au placement de ${persona.name}`;
    }
  }

  private hasSlot(conn: RunnerConn): boolean {
    return conn.running.size < this.slotsOf(conn);
  }

  // Parmi les machines éligibles avec un créneau libre : la moins chargée ; à égalité, celle de l'utilisateur.
  private pickMachine(run: RunRow, persona: Persona, needsGit: boolean): RunnerConn | null {
    const candidates = [...this.hub.runners.values()].filter((c) => this.eligible(c, run, persona, needsGit) && this.hasSlot(c));
    candidates.sort((a, b) => {
      const la = a.running.size / this.slotsOf(a);
      const lb = b.running.size / this.slotsOf(b);
      if (la !== lb) return la - lb;
      const oa = this.machines.get(a.uuid)?.owner_id === run.user_id ? 0 : 1;
      const ob = this.machines.get(b.uuid)?.owner_id === run.user_id ? 0 : 1;
      return oa - ob;
    });
    return candidates[0] ?? null;
  }

  // Choix de la machine et de la session à reprendre.
  // - La machine qui détient la session est éligible : on y va, ou on attend qu'elle se libère.
  // - Elle a disparu ou n'est plus éligible : nouvelle session sur une autre machine (le contexte du fil est perdu pour le CLI).
  // Une exécution de projet a besoin de git sur la machine (worktree).
  private placement(run: RunRow, persona: Persona, needsGit: boolean): { conn: RunnerConn; sessionId: string | null } | 'wait' | null {
    const session = this.db
      .prepare('SELECT session_id, machine_uuid FROM persona_sessions WHERE persona_id = ? AND user_id = ? AND thread_id = ? AND version = ? AND provider = ?')
      .get(persona.id, run.user_id, run.thread_id, persona.version, run.provider) as { session_id: string; machine_uuid: string | null } | undefined;
    if (session?.machine_uuid) {
      const home = this.hub.runners.get(session.machine_uuid);
      if (home && this.eligible(home, run, persona, needsGit)) {
        return this.hasSlot(home) ? { conn: home, sessionId: session.session_id } : 'wait';
      }
    }
    const conn = this.pickMachine(run, persona, needsGit);
    if (!conn) return null;
    // Session d'avant la migration 2 (machine inconnue) : reprise tentée là où l'on va.
    const sessionId = session && !session.machine_uuid ? session.session_id : null;
    return { conn, sessionId };
  }

  private slotsOf(conn: RunnerConn): number {
    return Math.max(1, this.machines.get(conn.uuid)?.slots ?? conn.slots);
  }

  dispatch(runId: string): boolean {
    const run = this.getRun(runId);
    if (!run || run.status !== 'queued') return false;
    const persona = this.personas.get(run.persona_id);
    if (!persona) {
      this.fail(run, 'Persona introuvable.');
      return false;
    }
    let extras: RunExtras = { output_schema: null, workspace: null };
    try {
      extras = this.hooks.start?.(run, persona) ?? extras;
    } catch (e) {
      this.fail(run, e instanceof Error ? e.message : String(e));
      return false;
    }
    const place = this.placement(run, persona, !!extras.workspace);
    if (!place || place === 'wait') {
      const waiting = this.whyQueued(run, persona, !!extras.workspace, place === 'wait');
      if (waiting !== run.waiting) this.setRun(run.id, { waiting });
      return false;
    }
    const { conn, sessionId } = place;
    const sent = this.hub.sendRunner(conn.uuid, {
      type: 'run.start',
      run_id: run.id,
      persona_id: persona.id,
      provider: run.provider,
      model: run.model,
      effort: run.effort,
      access: persona.access,
      paths: persona.paths,
      session_id: sessionId,
      system_prompt: this.personas.systemPrompt(persona),
      prompt: run.prompt,
      max_usd: persona.budget?.usd_equiv_per_task ?? null,
      output_schema: extras.output_schema,
      workspace: extras.workspace,
    });
    if (!sent) return false;
    conn.running.add(run.id);
    this.setRun(run.id, { status: 'running', machine_uuid: conn.uuid, started_at: now(), waiting: null });
    this.hub.broadcast({ type: 'machine.updated', machine: this.machines.get(conn.uuid) });
    return true;
  }

  // Appelé à chaque changement de capacité (connexion, fin d'exécution) : relance les exécutions en attente, les plus anciennes d'abord.
  drainQueue(): void {
    const queued = this.db.prepare("SELECT id FROM runs WHERE status = 'queued' ORDER BY created_at").all() as Array<{ id: string }>;
    for (const q of queued) this.dispatch(q.id);
  }

  // ---- retours des runners --------------------------------------------------------------------------------------------

  onEvent(uuid: string, msg: Extract<RunnerToServer, { type: 'run.event' }>): void {
    const run = this.getRun(msg.run_id);
    if (!run || run.machine_uuid !== uuid) return;
    this.db.prepare('INSERT OR IGNORE INTO run_events (run_id, seq, kind, data, at) VALUES (?,?,?,?,?)').run(msg.run_id, msg.seq, msg.kind, json(msg.data), now());
    this.hub.broadcast({ type: 'run.event', run_id: msg.run_id, seq: msg.seq, kind: msg.kind, data: msg.data }, { userIds: this.audienceOf(run.thread_id) });
  }

  onEnded(uuid: string, msg: Ended): void {
    const run = this.getRun(msg.run_id);
    this.hub.runners.get(uuid)?.running.delete(msg.run_id);
    if (!run || run.machine_uuid !== uuid || ['done', 'error', 'cancelled'].includes(run.status)) {
      this.drainQueue();
      return;
    }
    // RG_26_02 : coût rapporté par le CLI s'il le donne ; sinon calculé d'après les tarifs (RG_26_03), ou inconnu.
    // RG_26_04 : 0 $ pour des tokens consommés, c'est un abonnement qui couvre le modèle (Vibe le déclare ainsi) : le
    // vrai coût reste le forfait, et l'équivalent API, calculé d'après les tarifs, sert à comparer.
    const flat = msg.cost_usd === 0 && (msg.usage?.input ?? 0) + (msg.usage?.output ?? 0) > 0;
    const computed = (msg.cost_usd == null || flat) && this.priceOf ? this.priceOf(run.provider, run.model, msg.usage) : null;
    const updated = this.setRun(run.id, {
      status: msg.status,
      session_id: msg.session_id,
      text: msg.text,
      usage: msg.usage,
      cost_usd: flat ? computed : (msg.cost_usd ?? computed),
      cost_source: flat ? 'forfait' : msg.cost_usd != null ? 'reported' : computed != null ? 'computed' : null,
      wall_ms: msg.wall_ms,
      error: msg.error,
      structured: msg.structured ?? null,
      git: msg.git ?? null,
      ended_at: now(),
    });
    const persona = this.personas.get(run.persona_id);
    if (msg.session_id && persona) {
      this.db
        .prepare(
          `INSERT INTO persona_sessions (persona_id, user_id, thread_id, version, provider, session_id, machine_uuid) VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(persona_id, user_id, thread_id, version, provider) DO UPDATE SET session_id = excluded.session_id, machine_uuid = excluded.machine_uuid`,
        )
        .run(persona.id, run.user_id, run.thread_id, persona.version, run.provider, msg.session_id, uuid);
    }
    const shown = this.hooks.render ? this.hooks.render(updated, msg.text, msg.structured ?? null) : msg.text;
    const body = msg.status === 'done' ? shown : msg.status === 'cancelled' ? 'Exécution interrompue.' : `Échec : ${msg.error ?? 'erreur inconnue'}`;
    // RG_34_07 : les cartes de décision de la persona, nettoyées (actions choose et goto, quatre au plus) ; null : bloc illisible.
    const cards = msg.status === 'done' ? extractCards(body) : [];
    this.addMessage(
      {
        thread_id: run.thread_id,
        from_kind: msg.status === 'done' ? 'persona' : 'system',
        from_id: msg.status === 'done' ? run.persona_id : null,
        text: body,
        run_id: run.id,
        meta: {
          tokens: msg.usage.input + msg.usage.output,
          usage: msg.usage,
          ms: msg.wall_ms,
          machine: uuid,
          effort: run.effort,
          model: run.model,
          provider: run.provider,
          ...(cards.length ? { cards } : {}),
        },
      },
    );
    this.hub.broadcast({ type: 'machine.updated', machine: this.machines.get(uuid) });
    this.hooks.finished?.(updated);
    this.notes?.afterRun(updated);
    this.drainQueue();
  }

  private fail(run: RunRow, error: string): void {
    const after = this.setRun(run.id, { status: 'error', error, ended_at: now() });
    this.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, text: `Échec : ${error}`, run_id: run.id });
    this.hooks.finished?.(after);
  }

  // Un runner qui tombe laisse des exécutions orphelines : elles sont remises en file, jamais perdues en silence.
  onRunnerGone(uuid: string, running: Iterable<string>): void {
    for (const id of running) {
      const run = this.getRun(id);
      if (run && run.status === 'running') {
        this.setRun(id, { status: 'queued', machine_uuid: null, started_at: null });
        this.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, text: 'La machine a perdu la connexion : la demande repart en file.', run_id: id });
      }
    }
    this.hub.broadcast({ type: 'machine.updated', machine: this.machines.get(uuid) });
  }

  cancel(runId: string): RunRow | null {
    const run = this.getRun(runId);
    if (!run) return null;
    if (run.status === 'queued') {
      const u = this.setRun(runId, { status: 'cancelled', ended_at: now() });
      this.addMessage({ thread_id: run.thread_id, from_kind: 'system', from_id: null, text: 'Demande annulée avant exécution.', run_id: runId });
      this.hooks.finished?.(u);
      return u;
    }
    if (run.status === 'running' && run.machine_uuid) this.hub.sendRunner(run.machine_uuid, { type: 'run.cancel', run_id: runId });
    return run;
  }

  // ---- consommation ---------------------------------------------------------------------------------------------------

  /** Consommation d'un compte depuis `sinceMs` : ses exécutions finies (dont celles des tâches des plans qu'il a validés). */
  usageOf(userId: string, sinceMs: number): { since: number; runs: number; tokens: number; machine_ms: number; cost_usd: number } {
    const rows = this.db
      .prepare("SELECT usage, cost_usd, wall_ms FROM runs WHERE user_id = ? AND created_at >= ? AND status IN ('done','error','cancelled')")
      .all(userId, sinceMs) as Array<{ usage: string | null; cost_usd: number | null; wall_ms: number | null }>;
    const out = { since: sinceMs, runs: rows.length, tokens: 0, machine_ms: 0, cost_usd: 0 };
    for (const r of rows) {
      const u = parse<Usage | null>(r.usage, null);
      out.tokens += (u?.input ?? 0) + (u?.output ?? 0);
      out.machine_ms += r.wall_ms ?? 0;
      out.cost_usd += r.cost_usd ?? 0;
    }
    return out;
  }

  usage(sinceMs: number): unknown {
    const rows = this.db
      .prepare("SELECT persona_id, provider, user_id, machine_uuid, usage, cost_usd, wall_ms, created_at FROM runs WHERE created_at >= ? AND status IN ('done','error','cancelled')")
      .all(sinceMs) as Array<Record<string, unknown>>;
    const by = (key: string) => {
      const acc: Record<string, { runs: number; tokens: number; machine_ms: number; cost_usd: number }> = {};
      for (const r of rows) {
        const k = String(r[key] ?? '—');
        const u = parse<Usage | null>(r.usage as string | null, null);
        const a = (acc[k] ??= { runs: 0, tokens: 0, machine_ms: 0, cost_usd: 0 });
        a.runs++;
        a.tokens += (u?.input ?? 0) + (u?.output ?? 0);
        a.machine_ms += (r.wall_ms as number) ?? 0;
        a.cost_usd += (r.cost_usd as number) ?? 0;
      }
      return acc;
    };
    return { since: sinceMs, runs: rows.length, by_persona: by('persona_id'), by_provider: by('provider'), by_user: by('user_id'), by_machine: by('machine_uuid') };
  }
}
