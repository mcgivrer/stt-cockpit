// Protocole entre le serveur et les runners (WebSocket /ws/runner, JSON, une trame par message).
// Version 1. Toute évolution incompatible incrémente PROTOCOL_VERSION ; le serveur refuse les runners d'une autre version.

export const PROTOCOL_VERSION = 1;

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
    };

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
}

export type ServerToRunner =
  | { type: 'welcome'; machine_uuid: string; machine_token: string | null; heartbeat_s: number }
  | { type: 'reject'; reason: string }
  | RunStart
  | { type: 'run.cancel'; run_id: string };

// serveur -> clients (web, Tauri)
export type ClientEvent =
  | { type: 'message.created'; message: unknown }
  | { type: 'run.updated'; run: unknown }
  | { type: 'run.event'; run_id: string; seq: number; kind: string; data: unknown }
  | { type: 'machine.updated'; machine: unknown }
  | { type: 'persona.updated'; persona: unknown }
  | { type: 'project.updated'; project: unknown }
  | { type: 'project.deleted'; project_id: string }
  | { type: 'sujet.updated'; sujet: unknown }
  | { type: 'plan.updated'; plan: unknown }
  | { type: 'task.updated'; task: unknown };
