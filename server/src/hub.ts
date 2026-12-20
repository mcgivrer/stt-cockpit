import type { WebSocket } from 'ws';
import type { ClientEvent, HarnessProbe, ServerToRunner } from './protocol.ts';

export interface RunnerConn {
  uuid: string;
  name: string;
  socket: WebSocket;
  labels: string[];
  slots: number;
  harnesses: HarnessProbe[];
  /** Version de git de la machine (protocole 2) ; null : pas d'exécution dans un worktree. */
  git: string | null;
  running: Set<string>;
  lastSeen: number;
}

export interface ClientConn {
  socket: WebSocket;
  userId: string;
  role: string;
}

// Registre des connexions : runners (une par machine) et clients (navigateur, appli Tauri).
export class Hub {
  runners = new Map<string, RunnerConn>();
  clients = new Set<ClientConn>();

  sendRunner(uuid: string, msg: ServerToRunner): boolean {
    const r = this.runners.get(uuid);
    if (!r || r.socket.readyState !== 1) return false;
    r.socket.send(JSON.stringify(msg));
    return true;
  }

  // `audience` limite la diffusion à un ou plusieurs utilisateurs ; les admins reçoivent tout.
  broadcast(ev: ClientEvent, audience?: { userId?: string; userIds?: string[] }): void {
    const data = JSON.stringify(ev);
    const allowed = audience ? new Set([...(audience.userIds ?? []), ...(audience.userId ? [audience.userId] : [])]) : null;
    for (const c of this.clients) {
      if (c.socket.readyState !== 1) continue;
      if (allowed && !allowed.has(c.userId) && c.role !== 'admin') continue;
      c.socket.send(data);
    }
  }

  /** Aux seuls comptes nommés, admins compris : une notification ne part qu'à son public (RG_35_01). */
  sendTo(userIds: string[], ev: ClientEvent): void {
    const data = JSON.stringify(ev);
    const to = new Set(userIds);
    for (const c of this.clients) if (c.socket.readyState === 1 && to.has(c.userId)) c.socket.send(data);
  }

  isOnline(uuid: string): boolean {
    const r = this.runners.get(uuid);
    return !!r && r.socket.readyState === 1;
  }
}
