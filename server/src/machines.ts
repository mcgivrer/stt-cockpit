import { randomUUID } from 'node:crypto';
import { newToken, sha256 } from './auth.ts';
import { type Db, json, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import { Problem } from './projects.ts';
import type { HarnessProbe } from './protocol.ts';

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u;
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,31}$/u;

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
  /** Lot S5 : canal (RG_15_21), version épinglée, cible (triplet Rust), protocole du runner. */
  channel: 'stable' | 'canary';
  pinned_version: string | null;
  target: string | null;
  protocol: number | null;
  /** Le runner embarque une clé de release : il se met à jour seul. */
  updates: boolean;
  /** Version gardée en `.prev`, pour « Revenir en … ». */
  prev_version: string | null;
  /** Mise à jour en cours ou dernière connue (phase, version visée, erreur, fin de probation). */
  update: { phase: string; version: string; from: string | null; at: number; error: string | null; until: number | null; asked?: boolean } | null;
  /** Version dont la machine est revenue : elle n'y repart pas d'office. */
  blocked_version: string | null;
  /** Dossier du runner sur la machine (`~/.stt-cockpit/runners/<nom>`) : un projet y est dans `<workdir>/<projet>`. Inconnu d'un runner plus ancien. */
  workdir: string | null;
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

  /** Jeton d'enrôlement à usage unique ; `ownerId` : compte auquel la machine sera rattachée dès son arrivée (RG_28_06). */
  createEnrollment(userId: string, label: string | null, ownerId: string | null = null): { token: string; expires_at: number; owner_id: string | null } {
    if (ownerId && !this.activeUser(ownerId)) throw new Problem(400, 'invalid', 'Compte de rattachement inconnu ou inactif.');
    const token = newToken('sttj');
    const expires = now() + this.enrollmentHours * 3600_000;
    this.db.prepare('INSERT INTO enrollments (token_hash, created_by, label, expires_at, owner_id) VALUES (?,?,?,?,?)').run(sha256(token), userId, label, expires, ownerId);
    return { token, expires_at: expires, owner_id: ownerId };
  }

  private activeUser(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'actif'").get(id);
  }

  // Un jeton d'enrôlement s'utilise une seule fois ; le runner reçoit ensuite son propre jeton de machine.
  enroll(enrollToken: string, hello: { uuid: string; name: string; os: string; arch: string; version: string; labels: string[]; slots: number; harnesses: HarnessProbe[] }): string | null {
    const row = this.db.prepare('SELECT * FROM enrollments WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').get(sha256(enrollToken), now()) as
      | { created_by: string; owner_id: string | null }
      | undefined;
    if (!row) return null;
    const machineToken = newToken('sttm');
    const uuid = hello.uuid || randomUUID();
    this.db.prepare('UPDATE enrollments SET used_at = ? WHERE token_hash = ?').run(now(), sha256(enrollToken));
    this.db
      .prepare(
        `INSERT INTO machines (uuid, name, token_hash, os, arch, version, labels, harnesses, slots, last_seen, created_at, owner_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(uuid) DO UPDATE SET token_hash = excluded.token_hash, name = excluded.name, owner_id = COALESCE(excluded.owner_id, owner_id)`,
      )
      .run(uuid, hello.name, sha256(machineToken), hello.os, hello.arch, hello.version, json(hello.labels), json(hello.harnesses), hello.slots, now(), now(), row.owner_id ?? null);
    return machineToken;
  }

  authenticate(uuid: string, machineToken: string): boolean {
    const row = this.db.prepare('SELECT token_hash FROM machines WHERE uuid = ?').get(uuid) as { token_hash: string } | undefined;
    return !!row && row.token_hash === sha256(machineToken);
  }

  touch(uuid: string, hello: { version: string; os: string; arch: string; labels: string[]; harnesses: HarnessProbe[]; slots: number; workdir?: string | null }): void {
    // Le dossier vient du runner : un chemin court et lisible, sans retour à la ligne, sinon on l'ignore.
    const workdir = typeof hello.workdir === 'string' && hello.workdir.length <= 400 && !/[\r\n\0]/.test(hello.workdir) ? hello.workdir : null;
    this.db
      .prepare('UPDATE machines SET version = ?, os = ?, arch = ?, harnesses = ?, last_seen = ?, workdir = ?, labels = CASE WHEN labels = \'[]\' THEN ? ELSE labels END WHERE uuid = ?')
      .run(hello.version, hello.os, hello.arch, json(hello.harnesses), now(), workdir, json(hello.labels), uuid);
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
    if (patch.name !== undefined && !NAME.test(String(patch.name).trim())) throw new Problem(400, 'invalid', 'Nom de machine : 1 à 64 caractères, lettres, chiffres, espace, point, tiret.');
    if (patch.name !== undefined) patch.name = String(patch.name).trim();
    if (patch.slots !== undefined && (!Number.isInteger(patch.slots) || patch.slots < 1 || patch.slots > 64)) throw new Problem(400, 'invalid', 'Slots : un entier de 1 à 64.');
    if (patch.labels !== undefined && (!Array.isArray(patch.labels) || patch.labels.length > 20 || !patch.labels.every((l) => typeof l === 'string' && LABEL.test(l)))) {
      throw new Problem(400, 'invalid', 'Labels : 20 au plus, de 1 à 32 caractères (lettres, chiffres, point, tiret).');
    }
    if (patch.owner_id && !this.activeUser(patch.owner_id)) throw new Problem(400, 'invalid', 'Compte de rattachement inconnu ou inactif.');
    // Une machine partagée n'est réservée à personne.
    const owner = patch.owner_id === undefined ? cur.owner_id : patch.owner_id;
    if (!owner) patch.reserved = false;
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
      channel: r.channel === 'canary' ? 'canary' : 'stable',
      pinned_version: (r.pinned_version as string) ?? null,
      target: (r.target as string) ?? null,
      protocol: (r.protocol as number) ?? null,
      updates: !!r.updates,
      prev_version: (r.prev_version as string) ?? null,
      update: parse<MachineRow['update']>((r.update_state as string) ?? null, null),
      blocked_version: (r.blocked_version as string) ?? null,
      workdir: (r.workdir as string) ?? null,
    };
  }
}
