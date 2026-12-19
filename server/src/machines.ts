import { randomUUID } from 'node:crypto';
import { newToken, sha256 } from './auth.ts';
import { type Db, json, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import type { HarnessProbe } from './protocol.ts';

export interface MachineRow {
  uuid: string;
  name: string;
  os: string | null;
  arch: string | null;
  version: string | null;
  labels: string[];
  harnesses: HarnessProbe[];
  /** Version de git de la machine en ligne. */
  git: string | null;
  owner_id: string | null;
  reserved: boolean;
  slots: number;
  last_seen: number | null;
  online: boolean;
  running: number;
}

export class Machines {
  db: Db;
  hub: Hub;
  enrollmentHours: number;
  constructor(db: Db, hub: Hub, enrollmentHours: number) {
    this.db = db;
    this.hub = hub;
    this.enrollmentHours = enrollmentHours;
  }

  createEnrollment(userId: string, label: string | null): { token: string; expires_at: number } {
    const token = newToken('sttj');
    const expires = now() + this.enrollmentHours * 3600_000;
    this.db.prepare('INSERT INTO enrollments (token_hash, created_by, label, expires_at) VALUES (?,?,?,?)').run(sha256(token), userId, label, expires);
    return { token, expires_at: expires };
  }

  // Un jeton d'enrôlement s'utilise une seule fois ; le runner reçoit ensuite son propre jeton de machine.
  enroll(enrollToken: string, hello: { uuid: string; name: string; os: string; arch: string; version: string; labels: string[]; slots: number; harnesses: HarnessProbe[] }): string | null {
    const row = this.db.prepare('SELECT * FROM enrollments WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').get(sha256(enrollToken), now()) as
      | { created_by: string }
      | undefined;
    if (!row) return null;
    const machineToken = newToken('sttm');
    const uuid = hello.uuid || randomUUID();
    this.db.prepare('UPDATE enrollments SET used_at = ? WHERE token_hash = ?').run(now(), sha256(enrollToken));
    this.db
      .prepare(
        `INSERT INTO machines (uuid, name, token_hash, os, arch, version, labels, harnesses, slots, last_seen, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(uuid) DO UPDATE SET token_hash = excluded.token_hash, name = excluded.name`,
      )
      .run(uuid, hello.name, sha256(machineToken), hello.os, hello.arch, hello.version, json(hello.labels), json(hello.harnesses), hello.slots, now(), now());
    return machineToken;
  }

  authenticate(uuid: string, machineToken: string): boolean {
    const row = this.db.prepare('SELECT token_hash FROM machines WHERE uuid = ?').get(uuid) as { token_hash: string } | undefined;
    return !!row && row.token_hash === sha256(machineToken);
  }

  touch(uuid: string, hello: { version: string; os: string; arch: string; labels: string[]; harnesses: HarnessProbe[]; slots: number }): void {
    this.db
      .prepare('UPDATE machines SET version = ?, os = ?, arch = ?, harnesses = ?, last_seen = ?, labels = CASE WHEN labels = \'[]\' THEN ? ELSE labels END WHERE uuid = ?')
      .run(hello.version, hello.os, hello.arch, json(hello.harnesses), now(), json(hello.labels), uuid);
  }

  get(uuid: string): MachineRow | null {
    const r = this.db.prepare('SELECT * FROM machines WHERE uuid = ?').get(uuid) as Record<string, unknown> | undefined;
    return r ? this.shape(r) : null;
  }

  list(): MachineRow[] {
    return (this.db.prepare('SELECT * FROM machines ORDER BY created_at').all() as Array<Record<string, unknown>>).map((r) => this.shape(r));
  }

  update(uuid: string, patch: { name?: string; owner_id?: string | null; reserved?: boolean; slots?: number; labels?: string[] }): MachineRow | null {
    const cur = this.get(uuid);
    if (!cur) return null;
    this.db
      .prepare('UPDATE machines SET name = ?, owner_id = ?, reserved = ?, slots = ?, labels = ? WHERE uuid = ?')
      .run(
        patch.name ?? cur.name,
        patch.owner_id === undefined ? cur.owner_id : patch.owner_id,
        (patch.reserved ?? cur.reserved) ? 1 : 0,
        patch.slots ?? cur.slots,
        json(patch.labels ?? cur.labels),
        uuid,
      );
    return this.get(uuid);
  }

  revoke(uuid: string): boolean {
    const r = this.db.prepare('DELETE FROM machines WHERE uuid = ?').run(uuid);
    const conn = this.hub.runners.get(uuid);
    if (conn) conn.socket.close(4001, 'revoked');
    return r.changes > 0;
  }

  private shape(r: Record<string, unknown>): MachineRow {
    const conn = this.hub.runners.get(r.uuid as string);
    const online = this.hub.isOnline(r.uuid as string);
    return {
      uuid: r.uuid as string,
      name: r.name as string,
      os: (r.os as string) ?? null,
      arch: (r.arch as string) ?? null,
      version: (r.version as string) ?? null,
      labels: parse<string[]>(r.labels as string, []),
      // Les harness d'une machine en ligne viennent de la dernière sonde ; hors ligne, de la dernière connue.
      harnesses: conn ? conn.harnesses : parse<HarnessProbe[]>(r.harnesses as string, []),
      git: conn ? conn.git : null,
      owner_id: (r.owner_id as string) ?? null,
      reserved: !!r.reserved,
      slots: r.slots as number,
      last_seen: (r.last_seen as number) ?? null,
      online,
      running: conn ? conn.running.size : 0,
    };
  }
}
