// Protocole entre le serveur et les runners (WebSocket /ws/runner, JSON, une trame par message).
// Version 4 (v2 : sortie structurée, worktrees, fusion ; v3 : mises à jour signées ; v4 : initialisation du dépôt
// vide d'un nouveau projet). Toute évolution incrémente
// PROTOCOL_VERSION ; pendant une transition, le serveur accepte aussi la version précédente (RG_22_06, RG_37_13) et
// ne lui envoie que ce qu'elle connaît. Miroir : runner/src/protocol.rs.

export const PROTOCOL_VERSION = 4;
/** Plus ancienne version acceptée : un runner en v2 travaille, mais ne se met pas à jour seul. */
export const PROTOCOL_MIN = 2;

export const PROVIDERS = ['claude', 'codex', 'agy', 'vibe', 'ollama'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export type Access = 'read-only' | 'docs-only' | 'write';

export interface HarnessProbe {
  provider: Provider;
  ok: boolean;
  version: string | null;
  models: string[];
  error: string | null;
}

export interface Usage {
  input: number;
  cached_input: number;
  cache_write: number;
  output: number;
  reasoning: number;
}

export interface Person {
  name: string;
  email: string;
}

/** Worktree d'une exécution de projet (RG_33_05). `branch` : branche de travail commitée et poussée ; `read` : copie détachée. */
export interface Workspace {
  project_id: string;
  repo_url: string;
  main_branch: string;
  /** Dossier du worktree, stable pour une tâche ou un fil : la session du CLI y est rattachée. */
  key: string;
  mode: 'branch' | 'read';
  branch: string | null;
  ref: string | null;
  sync_main: boolean;
  author: Person | null;
  co_author: Person | null;
  commit_message: string | null;
}

export interface GitResult {
  branch: string | null;
  head: string | null;
  base: string | null;
  commits: number;
  files: string[];
  committed: boolean;
  pushed: boolean;
  rejected: string[];
  conflicts: string[];
  error: string | null;
}

export const ZERO_USAGE: Usage = { input: 0, cached_input: 0, cache_write: 0, output: 0, reasoning: 0 };

// runner -> serveur
export type RunnerToServer =
  | {
      type: 'hello';
      protocol: number;
      uuid: string;
      name: string;
      version: string;
      os: string;
      arch: string;
      labels: string[];
      slots: number;
      harnesses: HarnessProbe[];
      /** Version de git ; sans git, la machine ne reçoit pas d'exécution de projet. */
      git: string | null;
      /** v3 : triplet Rust du binaire (RG_23_01). */
      target?: string;
      /** v3 : version gardée en `.prev`, pour un retour arrière. */
      prev_version?: string | null;
      /** v3 : le binaire embarque une clé de release et peut se mettre à jour seul. */
      updates?: boolean;
      /** v3 : dossier du runner (`~/.stt-cockpit/runners/<nom>`, `~` pour le dossier personnel) ; les projets sont dans `<workdir>/<projet>`. */
      workdir?: string | null;
    }
  | {
      /** v3 : avancement d'une mise à jour (RG_23_04 à RG_23_07). */
      type: 'update.status';
      version: string;
      from: string;
      phase: 'draining' | 'downloading' | 'installing' | 'probation' | 'done' | 'failed' | 'rolled_back';
      error: string | null;
      until: number | null;
    }
  | { type: 'heartbeat'; running: string[] }
  | { type: 'run.event'; run_id: string; seq: number; kind: 'text' | 'tool' | 'status' | 'raw'; data: unknown }
  | {
      type: 'run.ended';
      run_id: string;
      status: 'done' | 'error' | 'cancelled';
      session_id: string | null;
      text: string;
      usage: Usage;
      wall_ms: number;
      cost_usd: number | null;
      error: string | null;
      /** Sortie structurée native du CLI, quand il a reçu un schéma et sait le suivre. */
      structured: Record<string, unknown> | null;
      git: GitResult | null;
    }
  | {
      type: 'merge.result';
      req_id: string;
      status: 'merged' | 'conflict' | 'checks_failed' | 'error';
      head: string | null;
      conflicts: string[];
      output: string;
    }
  | RepoInitResult;

/** v4 : résultat du premier commit d'un nouveau projet ; not_empty : le dépôt avait déjà une référence, rien n'est écrit. */
export interface RepoInitResult {
  type: 'repo.init.result';
  req_id: string;
  status: 'initialized' | 'not_empty' | 'error';
  head: string | null;
  output: string;
}

// serveur -> runner
export interface RunStart {
  type: 'run.start';
  run_id: string;
  persona_id: string;
  provider: Provider;
  model: string | null;
  effort: Effort;
  access: Access;
  paths: string[];
  session_id: string | null;
  system_prompt: string;
  prompt: string;
  max_usd: number | null;
  output_schema: Record<string, unknown> | null;
  workspace: Workspace | null;
}

export interface MergeRequest {
  type: 'merge.request';
  req_id: string;
  project_id: string;
  repo_url: string;
  main_branch: string;
  branch: string;
  message: string;
  author: Person;
  check: boolean;
}

/** v4 : premier commit d'un nouveau projet dans son dépôt distant vide (RG_33_16). */
export interface RepoInit {
  type: 'repo.init';
  req_id: string;
  project_id: string;
  repo_url: string;
  main_branch: string;
  message: string;
  author: Person;
  files: InitFile[];
}

export interface InitFile {
  /** Chemin relatif, séparateur « / ». */
  path: string;
  content: string;
  /** Rendu exécutable dans l'index de git (`.stt/check`). */
  executable: boolean;
}

export type ServerToRunner =
  | { type: 'welcome'; machine_uuid: string; machine_token: string | null; heartbeat_s: number }
  | { type: 'reject'; reason: string }
  | RunStart
  | { type: 'run.cancel'; run_id: string }
  | MergeRequest
  | RepoInit
  | { type: 'worktree.remove'; project_id: string; key: string }
  // v3 : version à installer, avec le manifeste signé de sa release ; retour à la version gardée en `.prev`.
  | { type: 'update.offer'; version: string; manifest: string; signature: string; drain: boolean; drain_timeout_s: number; probation_s: number }
  | { type: 'update.rollback'; drain: boolean; drain_timeout_s: number };

// serveur -> clients (web, Tauri)
export type ClientEvent =
  | { type: 'message.created'; message: unknown }
  | { type: 'run.updated'; run: unknown }
  | { type: 'run.event'; run_id: string; seq: number; kind: string; data: unknown }
  | { type: 'machine.updated'; machine: unknown }
  // Lot W : machine révoquée, retirée du cockpit.
  | { type: 'machine.removed'; uuid: string }
  // Lot S5 : releases des runners publiées, promues ou retirées, politique changée.
  | { type: 'release.updated' }
  | { type: 'persona.updated'; persona: unknown }
  | { type: 'project.updated'; project: unknown }
  | { type: 'project.deleted'; project_id: string }
  | { type: 'sujet.updated'; sujet: unknown }
  | { type: 'plan.updated'; plan: unknown }
  | { type: 'task.updated'; task: unknown }
  // Lot S4 : notifications (au seul destinataire) et réponses aux cartes des fils.
  | { type: 'notification.created'; notification: unknown; unread: number }
  | { type: 'notification.read'; ids: string[] | 'all'; unread: number }
  | { type: 'card.answered'; message_id: string; card: number; answer: unknown }
  // Journal d'audit : une entrée inscrite (aux admins seulement).
  | { type: 'audit.created'; entry: unknown }
  // Prompts versionnés : une proposition, une validation, un refus ou un rétablissement (aux admins seulement).
  | { type: 'prompts.updated' };
