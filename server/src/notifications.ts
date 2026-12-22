// Notifications (RG_35, lot S4) : chaque événement notable crée une notification par compte de son public, et seulement
// pour lui. La lecture est propre à chaque compte ; les notifications sont gardées 30 jours, 200 au plus par compte, et
// transmises en direct sur /ws/client (au seul destinataire, admins compris).
import { randomUUID } from 'node:crypto';
import { type Db, json, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import type { Machines } from './machines.ts';
import type { Personas } from './personas.ts';
import type { Projects } from './projects.ts';
import type { Usage } from './protocol.ts';
import type { RunRow } from './runs.ts';

export type Level = 'info' | 'good' | 'warn' | 'bad';

/** Où mène la notification (RG_35_03) : l'écran, l'onglet, et l'objet à ouvrir. */
export interface Link {
  screen: 'accueil' | 'equipe' | 'taches' | 'projet' | 'consommation' | 'machines' | 'acces' | 'releases' | 'prompts';
  tab?: string;
  thread_id?: string;
  task_id?: string;
  plan_id?: string;
  sujet_id?: string;
  /** Proposition de prompt à valider (RG_30_18). */
  prompt_id?: string;
  machine_uuid?: string;
  persona_id?: string;
}

export interface NotificationInput {
  /** plan.a-valider, tache.revue, tache.terminee, tache.echec, fusion, budget, machine.hors-ligne, machine.retour, sujet.assigne, sujet.plan-valide */
  kind: string;
  level: Level;
  title: string;
  text?: string;
  /** Projet concerné : un compte qui ne le voit pas ne reçoit rien (RG_35_01). */
  project_id?: string | null;
  link: Link;
  /** Clé de déduplication par compte : une seule notification par clé (budget : persona, seuil et jour). */
  dedup?: string;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  kind: string;
  level: Level;
  title: string;
  text: string;
  project_id: string | null;
  link: Link;
  created_at: number;
  read_at: number | null;
}

export const KEEP_DAYS = 30;
export const KEEP_MAX = 200;
/** Le panneau montre les quarante plus récentes (RG_35_02). */
export const SHOWN = 40;

const DAY = 86_400_000;

/** Jour local du serveur, `2026-12-20` : clé des seuils de budget. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export class Notifications {
  private db: Db;
  private hub: Hub;
  private projects: Projects;
  private personas: Personas;

  constructor(db: Db, hub: Hub, projects: Projects, personas: Personas) {
    this.db = db;
    this.hub = hub;
    this.projects = projects;
    this.personas = personas;
  }

  private shape(r: Record<string, unknown>): NotificationRow {
    return { ...(r as unknown as NotificationRow), link: parse<Link>(r.link as string, { screen: 'accueil' }) };
  }

  /**
   * Une notification par compte du public. Sont écartés : les comptes inactifs, ceux qui ne voient pas le projet
   * (RG_35_01), et ceux qui ont déjà la notification de même clé `dedup`.
   */
  notify(userIds: Iterable<string>, n: NotificationInput): NotificationRow[] {
    const p = n.project_id ? this.projects.get(n.project_id) : null;
    const out: NotificationRow[] = [];
    for (const uid of new Set(userIds)) {
      const u = this.db.prepare("SELECT id, role FROM users WHERE id = ? AND status = 'actif'").get(uid) as { id: string; role: string } | undefined;
      if (!u) continue;
      if (n.project_id && (!p || !this.projects.canSee(p, u))) continue;
      if (n.dedup && this.db.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND dedup = ?').get(uid, n.dedup)) continue;
      const row: NotificationRow = {
        id: `nt-${randomUUID()}`,
        user_id: uid,
        kind: n.kind,
        level: n.level,
        title: n.title.slice(0, 160),
        text: (n.text ?? '').slice(0, 600),
        project_id: n.project_id ?? null,
        link: n.link,
        created_at: now(),
        read_at: null,
      };
      this.db
        .prepare('INSERT INTO notifications (id, user_id, kind, level, title, text, project_id, link, dedup, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(row.id, uid, row.kind, row.level, row.title, row.text, row.project_id, json(row.link), n.dedup ?? null, row.created_at);
      this.trim(uid);
      this.hub.sendTo([uid], { type: 'notification.created', notification: row, unread: this.unread(uid) });
      out.push(row);
    }
    return out;
  }

  /** RG_35_06 : 200 notifications au plus par compte, les plus anciennes partent d'abord. */
  private trim(uid: string): void {
    this.db
      .prepare(
        `DELETE FROM notifications WHERE user_id = ? AND id NOT IN (
           SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP_MAX})`,
      )
      .run(uid, uid);
  }

  /** RG_35_06 : 30 jours au plus. */
  purge(at = now()): number {
    return Number(this.db.prepare('DELETE FROM notifications WHERE created_at < ?').run(at - KEEP_DAYS * DAY).changes);
  }

  unread(uid: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(uid) as { n: number }).n;
  }

  list(uid: string): { notifications: NotificationRow[]; unread: number } {
    const rows = this.db.prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${SHOWN}`).all(uid) as Array<Record<string, unknown>>;
    return { notifications: rows.map((r) => this.shape(r)), unread: this.unread(uid) };
  }

  /** Marque lue une notification du compte (RG_35_03) ; ses autres sessions l'apprennent. */
  read(uid: string, id: string): boolean {
    const r = this.db.prepare('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?').run(now(), id, uid);
    if (!r.changes) return false;
    this.hub.sendTo([uid], { type: 'notification.read', ids: [id], unread: this.unread(uid) });
    return true;
  }

  readAll(uid: string): number {
    this.db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), uid);
    this.hub.sendTo([uid], { type: 'notification.read', ids: 'all', unread: 0 });
    return 0;
  }

  // ---- publics -----------------------------------------------------------------------------------------------------

  admins(): string[] {
    return (this.db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'actif'").all() as Array<{ id: string }>).map((r) => r.id);
  }

  /** Membres du projet : superviseur et membres (les admins qui n'en sont pas ne suivent pas chaque projet). */
  projectAudience(projectId: string): string[] {
    const p = this.projects.get(projectId);
    return p ? this.projects.audience(p) : [];
  }

  /** Comptes qui voient une persona : les admins, et les comptes des projets actifs dont elle est dans l'équipe. */
  personaAudience(personaId: string): string[] {
    const ids = new Set(this.admins());
    for (const r of this.db.prepare("SELECT p.id FROM projects p JOIN project_personas pp ON pp.project_id = p.id WHERE pp.persona_id = ? AND p.status = 'actif'").all(personaId) as Array<{ id: string }>) {
      for (const u of this.projectAudience(r.id)) ids.add(u);
    }
    return [...ids];
  }

  // ---- budget (RG_26_12, RG_35_05) -------------------------------------------------------------------------------

  /**
   * Après chaque exécution : part du budget du jour de la persona, en tokens ou en équivalent dollars (le plus haut des
   * deux). Franchir 80 % puis 100 % notifie, une seule fois par seuil, par persona et par jour.
   */
  afterRun(run: RunRow): void {
    const persona = this.personas.get(run.persona_id);
    const b = persona?.budget;
    if (!persona || !b || (!(b.tokens_per_day > 0) && !(b.usd_equiv_per_day > 0))) return;
    const at = run.ended_at ?? now();
    const rows = this.db
      .prepare("SELECT id, usage, cost_usd FROM runs WHERE persona_id = ? AND ended_at >= ? AND ended_at <= ? AND status IN ('done','error','cancelled')")
      .all(persona.id, startOfDay(at), at) as Array<{ id: string; usage: string | null; cost_usd: number | null }>;
    const tokensOf = (r: { usage: string | null }) => {
      const u = parse<Usage | null>(r.usage, null);
      return (u?.input ?? 0) + (u?.output ?? 0);
    };
    const ratio = (rs: typeof rows) => {
      const tokens = rs.reduce((a, r) => a + tokensOf(r), 0);
      const usd = rs.reduce((a, r) => a + (r.cost_usd ?? 0), 0);
      return { tokens, usd, r: Math.max(b.tokens_per_day > 0 ? tokens / b.tokens_per_day : 0, b.usd_equiv_per_day > 0 ? usd / b.usd_equiv_per_day : 0) };
    };
    const after = ratio(rows);
    const before = ratio(rows.filter((r) => r.id !== run.id));
    const day = dayKey(at);
    const used = `${after.tokens.toLocaleString('fr-FR')} tokens et ${after.usd.toFixed(2).replace('.', ',')} $ équivalent aujourd’hui.`;
    const link: Link = { screen: 'consommation', persona_id: persona.id };
    if (before.r < 1 && after.r >= 1) {
      this.notify(this.personaAudience(persona.id), {
        kind: 'budget',
        level: 'bad',
        title: `Budget du jour de ${persona.name} atteint`,
        text: `${used} Ajuste son budget ou l’effort demandé.`,
        link,
        dedup: `budget:${persona.id}:100:${day}`,
      });
    } else if (before.r < 0.8 && after.r >= 0.8) {
      this.notify(this.personaAudience(persona.id), {
        kind: 'budget',
        level: 'warn',
        title: `Budget du jour de ${persona.name} à ${Math.floor(after.r * 100)} %`,
        text: used,
        link,
        dedup: `budget:${persona.id}:80:${day}`,
      });
    }
  }
}

/**
 * RG_35_05 : une machine est signalée hors ligne après 3 battements manqués (45 s par défaut), et de retour quand elle
 * se reconnecte, aux admins. Une connexion qui ne bat plus depuis ce délai est fermée.
 */
export class Presence {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private down = new Set<string>();
  private sweeper: ReturnType<typeof setInterval>;
  readonly graceMs: number;
  private notes: Notifications;
  private machines: Machines;
  private hub: Hub;

  constructor(notes: Notifications, machines: Machines, hub: Hub, heartbeatSeconds: number) {
    this.notes = notes;
    this.machines = machines;
    this.hub = hub;
    this.graceMs = 3 * heartbeatSeconds * 1000;
    this.sweeper = setInterval(() => this.sweep(), Math.max(250, heartbeatSeconds * 1000));
    this.sweeper.unref();
  }

  /** Connexion perdue : si la machine n'est pas revenue au bout du délai, les admins sont prévenus. */
  gone(uuid: string): void {
    clearTimeout(this.timers.get(uuid));
    const t = setTimeout(() => {
      this.timers.delete(uuid);
      if (!this.hub.isOnline(uuid)) this.signalDown(uuid);
    }, this.graceMs);
    t.unref();
    this.timers.set(uuid, t);
  }

  /** Machine (re)connectée : de retour si son absence avait été signalée. */
  back(uuid: string): void {
    clearTimeout(this.timers.get(uuid));
    this.timers.delete(uuid);
    if (!this.down.delete(uuid)) return;
    const m = this.machines.get(uuid);
    if (!m) return;
    this.notes.notify(this.notes.admins(), {
      kind: 'machine.retour',
      level: 'good',
      title: `${m.name} est de retour en ligne`,
      text: 'Les exécutions en attente peuvent repartir.',
      link: { screen: 'machines', machine_uuid: uuid },
    });
  }

  private signalDown(uuid: string): void {
    const m = this.machines.get(uuid); // une machine révoquée n'est plus signalée
    if (!m || this.down.has(uuid)) return;
    this.down.add(uuid);
    this.notes.notify(this.notes.admins(), {
      kind: 'machine.hors-ligne',
      level: 'bad',
      title: `${m.name} est hors ligne`,
      text: `Plus de nouvelles depuis ${Math.round(this.graceMs / 1000)} s. Ses exécutions repartent en file ; vérifie la machine ou relance stt-runner.`,
      link: { screen: 'machines', machine_uuid: uuid },
    });
  }

  /** Connexions ouvertes mais muettes depuis trois battements : fermées et signalées. */
  sweep(at = now()): void {
    for (const c of [...this.hub.runners.values()]) {
      if (at - c.lastSeen < this.graceMs) continue;
      this.signalDown(c.uuid);
      c.socket.close(4408, 'battements manqués');
    }
  }

  stop(): void {
    clearInterval(this.sweeper);
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
