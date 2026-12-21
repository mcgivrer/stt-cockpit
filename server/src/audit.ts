// Journal d'audit (RG_28_10, table audit_log de la spec) : les actions sensibles, qui, quand, depuis quelle adresse, sur
// quoi, et ce qui a changé. Consulté par les admins seulement.
//
// Inscrit par les routes elles-mêmes : une route se déclare avec `audit.route(garde, {...})`, qui lit l'état d'avant
// une fois le compte vérifié ; le crochet `onSend` inscrit l'entrée si la réponse réussit (2xx). N'y entrent que des
// champs choisis, jamais un mot de passe, un jeton ni un lien d'accès ; les longs textes (prompts) n'y laissent que leur
// longueur.

import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { User } from './auth.ts';
import type { Hub } from './hub.ts';

export interface Target {
  kind: string;
  id: string | null;
  label?: string | null;
}

export interface AuditEntry {
  id: number;
  at: number;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  target_kind: string | null;
  target_id: string | null;
  target_label: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  ip: string | null;
}

/** Ce qu'une route inscrite déclare : l'action, sa cible, l'état d'avant et d'après, une note. `res` : la réponse JSON. */
export interface AuditSpec {
  action: string | ((req: FastifyRequest, res: any, before: any) => string | null);
  target?: (req: FastifyRequest, res: any, before: any) => Target | null;
  /** État lu avant le traitement, compte déjà vérifié. */
  before?: (req: FastifyRequest) => unknown;
  /** État d'après ; avec `before`, seuls les champs qui changent restent. */
  after?: (req: FastifyRequest, res: any, before: any) => unknown;
  note?: (req: FastifyRequest, res: any, before: any) => string | null;
  /** Qui agit, quand la requête n'a pas de compte connecté (premier compte, lien d'invitation ou de réinitialisation). */
  actor?: (req: FastifyRequest, res: any, before: any) => { id: string; name: string } | null;
}

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** Champs qui n'entrent jamais au journal. */
const SECRET = /password|passwd|secret|cookie|private_key|api_?key|^token$|_token$|_hash$|^hash$|^code$|^link$|^current$/i;
const LONG = 160;

/** Valeur gardée au journal : les longs textes réduits à leur longueur, les secrets retirés. */
function keep(v: unknown): unknown {
  if (typeof v === 'string') return v.length > LONG ? `(${v.length} caractères)` : v;
  if (Array.isArray(v)) return v.length > 40 ? `(${v.length} éléments)` : v.map(keep);
  if (v && typeof v === 'object') return pick(v as Record<string, unknown>, keep);
  return v;
}

/** Les champs d'un état, sans secret ; `f` transforme les valeurs gardées. */
function pick(o: unknown, f: (v: unknown) => unknown = (v) => v): Record<string, unknown> | null {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (!SECRET.test(k) && v !== undefined) out[k] = f(v);
  return Object.keys(out).length ? out : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Ce qui entre au journal : avec les deux états, les seuls champs qui changent (comparés en entier, réduits ensuite) ;
 * avec un seul (création, suppression), cet état. Un état sans changement donne null des deux côtés.
 */
export function diff(before: unknown, after: unknown): { before: Record<string, unknown> | null; after: Record<string, unknown> | null } {
  const b = pick(before), a = pick(after);
  if (!b || !a) return { before: b && pick(b, keep), after: a && pick(a, keep) };
  const kb: Record<string, unknown> = {}, ka: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (same(b[k], a[k])) continue;
    kb[k] = keep(b[k] ?? null);
    ka[k] = keep(a[k] ?? null);
  }
  return { before: Object.keys(kb).length ? kb : null, after: Object.keys(ka).length ? ka : null };
}

const now = () => Date.now();

export class Audit {
  private db: DatabaseSync;
  private hub: Hub;
  /** RG_07_12 : une consultation de fil par admin est inscrite une fois par heure, pas à chaque rafraîchissement. */
  private seen = new Map<string, number>();
  /** État d'avant, par requête. */
  private befores = new WeakMap<FastifyRequest, unknown>();

  constructor(db: DatabaseSync, hub: Hub) {
    this.db = db;
    this.hub = hub;
  }

  record(e: { actor: { id: string; name: string } | null; action: string; target?: Target | null; before?: unknown; after?: unknown; note?: string | null; ip?: string | null }): AuditEntry {
    const d = diff(e.before, e.after);
    const r = this.db
      .prepare('INSERT INTO audit_log (at, actor_id, actor_name, action, target_kind, target_id, target_label, before, after, note, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(now(), e.actor?.id ?? null, e.actor?.name ?? null, e.action, e.target?.kind ?? null, e.target?.id ?? null, e.target?.label ?? null, d.before ? JSON.stringify(d.before) : null, d.after ? JSON.stringify(d.after) : null, e.note ?? null, e.ip ?? null);
    const entry = this.get(Number(r.lastInsertRowid))!;
    this.hub.broadcast({ type: 'audit.created', entry }, { userIds: [] }); // admins seulement
    return entry;
  }

  /** Consultation d'un fil privé d'un autre compte par un admin (RG_07_12), au plus une fois par heure. */
  threadRead(admin: User, thread: { id: string; user_id: string; title: string | null }, owner: string | null, ip: string | null): void {
    const k = `${admin.id}:${thread.id}`, t = now();
    if (t - (this.seen.get(k) ?? 0) < 3600_000) return;
    this.seen.set(k, t);
    this.record({ actor: admin, action: 'fil.consulte', target: { kind: 'fil', id: thread.id, label: thread.title }, note: owner ? `fil de ${owner}` : null, ip });
  }

  get(id: number): AuditEntry | null {
    const r = this.db.prepare('SELECT * FROM audit_log WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? shape(r) : null;
  }

  /**
   * Entrées les plus récentes d'abord, 50 par page (`before` : l'id de la dernière reçue). Filtres : `action` (exacte ou
   * préfixe suivi d'un point, « persona. »), `actor` (id), `q` (texte dans la cible, la note, l'auteur ou les valeurs).
   */
  list(f: { action?: string; actor?: string; q?: string; before?: number; limit?: number }): { entries: AuditEntry[]; next: number | null } {
    const where: string[] = [], args: (string | number)[] = [];
    if (f.action) {
      if (f.action.endsWith('.')) {
        where.push('action LIKE ?');
        args.push(`${f.action.replace(/[%_]/g, '')}%`);
      } else {
        where.push('action = ?');
        args.push(f.action);
      }
    }
    if (f.actor) {
      where.push('actor_id = ?');
      args.push(f.actor);
    }
    if (f.q?.trim()) {
      const q = `%${f.q.trim().toLowerCase().replace(/[%_]/g, '')}%`;
      where.push("(lower(coalesce(target_label,'') || ' ' || coalesce(target_id,'') || ' ' || coalesce(note,'') || ' ' || coalesce(actor_name,'') || ' ' || coalesce(before,'') || ' ' || coalesce(after,'')) LIKE ?)");
      args.push(q);
    }
    if (f.before) {
      where.push('id < ?');
      args.push(f.before);
    }
    const limit = Math.max(1, Math.min(200, f.limit ?? 50));
    const rows = this.db
      .prepare(`SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`)
      .all(...args, limit + 1) as Record<string, unknown>[];
    const more = rows.length > limit;
    const entries = rows.slice(0, limit).map(shape);
    return { entries, next: more ? entries[entries.length - 1].id : null };
  }

  /** Les auteurs présents au journal, pour le filtre de l'écran. */
  actors(): { id: string; name: string }[] {
    return this.db.prepare('SELECT actor_id AS id, max(actor_name) AS name FROM audit_log WHERE actor_id IS NOT NULL GROUP BY actor_id ORDER BY name').all() as { id: string; name: string }[];
  }

  /** Options d'une route inscrite : la garde (compte, rôle) puis la lecture de l'état d'avant. */
  route(guard: Guard | null, spec: AuditSpec) {
    const keepBefore = async (req: FastifyRequest) => {
      if (!spec.before) return;
      try {
        this.befores.set(req, spec.before(req));
      } catch {
        this.befores.set(req, null);
      }
    };
    return { preHandler: guard ? [guard, keepBefore] : [keepBefore], config: { audit: spec } };
  }

  /** Inscrit, à l'envoi d'une réponse 2xx, l'action déclarée par la route. */
  attach(fastify: FastifyInstance): void {
    fastify.addHook('onSend', async (req, reply, payload) => {
      const spec = (req.routeOptions?.config as { audit?: AuditSpec } | undefined)?.audit;
      if (!spec || reply.statusCode < 200 || reply.statusCode >= 300) return payload;
      let res: any = null;
      if (typeof payload === 'string') {
        try {
          res = JSON.parse(payload);
        } catch {
          res = null;
        }
      }
      try {
        const before = this.befores.get(req) ?? null;
        const action = typeof spec.action === 'function' ? spec.action(req, res, before) : spec.action;
        if (!action) return payload;
        const u = req.user as User | null | undefined;
        const actor = u ? { id: u.id, name: u.name } : (spec.actor?.(req, res, before) ?? null);
        this.record({
          actor,
          action,
          target: spec.target?.(req, res, before) ?? null,
          before: spec.after ? before : null,
          after: spec.after?.(req, res, before) ?? null,
          note: spec.note?.(req, res, before) ?? null,
          ip: req.ip ?? null,
        });
      } catch (e) {
        req.log.error(e); // le journal ne fait jamais échouer l'action
      }
      return payload;
    });
  }
}

function shape(r: Record<string, unknown>): AuditEntry {
  const j = (v: unknown) => (typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : null);
  return {
    id: r.id as number,
    at: r.at as number,
    actor_id: (r.actor_id as string) ?? null,
    actor_name: (r.actor_name as string) ?? null,
    action: r.action as string,
    target_kind: (r.target_kind as string) ?? null,
    target_id: (r.target_id as string) ?? null,
    target_label: (r.target_label as string) ?? null,
    before: j(r.before),
    after: j(r.after),
    note: (r.note as string) ?? null,
    ip: (r.ip as string) ?? null,
  };
}
