// Comptes (lot W, écran Utilisateurs et accès, et Mon compte) : invitations et liens de réinitialisation à usage unique
// (RG_29_04, RG_29_05), rôles et suspension (RG_28_09, RG_28_16), sessions (RG_29_14), profil et mot de passe du compte
// connecté. Les jetons des liens ne sont gardés que condensés ; le lien n'est montré qu'une fois, à sa création.
import { randomUUID } from 'node:crypto';
import { type Auth, hashPassword, newToken, passwordProblem, type Role, sha256, type User, verifyPassword } from './auth.ts';
import { type Db, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import { Problem } from './projects.ts';
import type { Usage } from './protocol.ts';

const LINK_MS = 72 * 3600_000;
const ROLES: Role[] = ['user', 'superviseur', 'admin'];
const STATUSES = ['actif', 'suspendu'];
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AccountLink {
  id: string;
  kind: 'invitation' | 'reinit';
  email: string;
  role: Role | null;
  user_id: string | null;
  created_by: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

export interface UserRow extends User {
  created_at: number;
  last_login_at: number | null;
  has_password: boolean;
  /** RG_29_15 : second facteur actif. */
  mfa: boolean;
  /** RG_16_06 : fournisseurs SSO liés au compte. */
  sso: string[];
  sessions: number;
}

/** Code de fermeture des événements en direct quand les droits du compte changent : la page se reconnecte et relit tout. */
export const WS_RIGHTS_CHANGED = 4000;

export class Comptes {
  db: Db;
  hub: Hub;
  auth: Auth;

  constructor(db: Db, hub: Hub, auth: Auth) {
    this.db = db;
    this.hub = hub;
    this.auth = auth;
  }

  // ---- comptes (admin) ------------------------------------------------------------------------------------------------------

  list(): UserRow[] {
    const rows = this.db
      .prepare(
        `SELECT u.id, u.email, u.name, u.role, u.status, u.created_at, u.last_login_at, u.password_hash IS NOT NULL AS has_password,
                u.mfa_enabled_at IS NOT NULL AS mfa,
                (SELECT group_concat(provider) FROM user_identities i WHERE i.user_id = u.id) AS sso,
                (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS sessions
         FROM users u ORDER BY u.created_at`,
      )
      .all(now()) as unknown as Array<Omit<UserRow, 'has_password' | 'mfa' | 'sso'> & { has_password: number; mfa: number; sso: string | null }>;
    return rows.map((r) => ({ ...r, has_password: !!r.has_password, mfa: !!r.mfa, sso: r.sso ? r.sso.split(',').sort() : [] }));
  }

  private row(id: string): UserRow {
    const r = this.list().find((u) => u.id === id);
    if (!r) throw new Problem(404, 'not_found', 'Compte introuvable.');
    return r;
  }

  private activeAdmins(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'actif'").get() as { n: number }).n;
  }

  /** Rôle et état d'un compte. Personne ne retire ses propres droits ; le cockpit garde toujours un admin actif (RG_28_16). */
  update(by: User, id: string, patch: { role?: string; status?: string }): UserRow {
    const cur = this.row(id);
    const role = patch.role ?? cur.role;
    const status = patch.status ?? cur.status;
    if (!ROLES.includes(role as Role)) throw new Problem(400, 'invalid', 'Rôle inconnu : user, superviseur ou admin.');
    if (!STATUSES.includes(status)) throw new Problem(400, 'invalid', 'État inconnu : actif ou suspendu.');
    if (id === by.id && (role !== 'admin' || status !== 'actif')) throw new Problem(400, 'self', 'Tu ne peux pas retirer tes propres droits ni suspendre ton compte.');
    const wasActiveAdmin = cur.role === 'admin' && cur.status === 'actif';
    if (wasActiveAdmin && (role !== 'admin' || status !== 'actif') && this.activeAdmins() <= 1) {
      throw new Problem(409, 'last_admin', 'Il faut garder au moins un admin actif.');
    }
    this.db.prepare('UPDATE users SET role = ?, status = ? WHERE id = ?').run(role, status, id);
    if (status !== 'actif' && cur.status === 'actif') this.revokeSessions(id);
    else if (role !== cur.role) this.hub.closeUser(id, WS_RIGHTS_CHANGED, 'droits changés');
    return this.row(id);
  }

  /** Ferme toutes les sessions d'un compte, et ses événements en direct (RG_29_14). */
  revokeSessions(id: string, keepTokenHash: string | null = null): number {
    const res = keepTokenHash
      ? this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(id, keepTokenHash)
      : this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    this.hub.closeUser(id, 4401, 'session fermée', keepTokenHash);
    return Number(res.changes);
  }

  // ---- liens à usage unique ---------------------------------------------------------------------------------------------------

  private link(id: string): AccountLink | null {
    return (this.db.prepare('SELECT id, kind, email, role, user_id, created_by, created_at, expires_at, used_at FROM account_links WHERE id = ?').get(id) as AccountLink | undefined) ?? null;
  }

  private newLink(kind: AccountLink['kind'], by: User, o: { email: string; role?: Role | null; userId?: string | null }): { link: AccountLink; token: string } {
    const token = newToken(kind === 'invitation' ? 'stti' : 'sttr');
    const id = `al-${randomUUID()}`;
    const t = now();
    this.db
      .prepare('INSERT INTO account_links (id, kind, token_hash, email, role, user_id, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, kind, sha256(token), o.email, o.role ?? null, o.userId ?? null, by.id, t, t + LINK_MS);
    return { link: this.link(id)!, token };
  }

  /** RG_29_04 : invitation d'un admin, lien valable 72 h. Une nouvelle invitation remplace celle qui attendait pour le même e-mail. */
  invite(by: User, body: { email?: string; role?: string }): { link: AccountLink; token: string } {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw new Problem(400, 'invalid', 'Adresse e-mail invalide.');
    const role = (body.role ?? 'user') as Role;
    if (!ROLES.includes(role)) throw new Problem(400, 'invalid', 'Rôle inconnu : user, superviseur ou admin.');
    if (this.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new Problem(409, 'exists', 'Un compte existe déjà avec cette adresse.');
    this.db.prepare("DELETE FROM account_links WHERE kind = 'invitation' AND email = ? AND used_at IS NULL").run(email);
    return this.newLink('invitation', by, { email, role });
  }

  invitations(): AccountLink[] {
    return this.db
      .prepare("SELECT id, kind, email, role, user_id, created_by, created_at, expires_at, used_at FROM account_links WHERE kind = 'invitation' AND used_at IS NULL ORDER BY created_at DESC")
      .all() as unknown as AccountLink[];
  }

  /** Relance : nouveau lien, de nouveau valable 72 h ; l'ancien ne sert plus. */
  renew(by: User, id: string): { link: AccountLink; token: string } {
    const l = this.link(id);
    if (!l || l.kind !== 'invitation' || l.used_at) throw new Problem(404, 'not_found', 'Invitation introuvable.');
    this.db.prepare('DELETE FROM account_links WHERE id = ?').run(id);
    return this.newLink('invitation', by, { email: l.email, role: l.role });
  }

  revoke(id: string): void {
    const res = this.db.prepare("DELETE FROM account_links WHERE id = ? AND kind = 'invitation' AND used_at IS NULL").run(id);
    if (!res.changes) throw new Problem(404, 'not_found', 'Invitation introuvable.');
  }

  /** RG_29_05 : sans SMTP, un admin génère le lien de réinitialisation et le transmet lui-même. */
  resetLink(by: User, userId: string): { link: AccountLink; token: string } {
    const u = this.row(userId);
    if (u.status !== 'actif') throw new Problem(409, 'suspended', 'Compte suspendu : réactive-le d’abord.');
    this.db.prepare("DELETE FROM account_links WHERE kind = 'reinit' AND user_id = ? AND used_at IS NULL").run(userId);
    return this.newLink('reinit', by, { email: u.email, userId });
  }

  /** Lien valide, sinon une erreur qui dit pourquoi : inconnu, déjà utilisé, expiré. */
  private valid(token: string): AccountLink {
    const l = this.db.prepare('SELECT id FROM account_links WHERE token_hash = ?').get(sha256(String(token))) as { id: string } | undefined;
    const link = l ? this.link(l.id) : null;
    if (!link) throw new Problem(404, 'invalid_link', 'Ce lien n’est pas valable : demande-en un nouveau à un admin.');
    if (link.used_at) throw new Problem(410, 'used_link', 'Ce lien a déjà servi : demande-en un nouveau à un admin.');
    if (link.expires_at <= now()) throw new Problem(410, 'expired_link', 'Ce lien a expiré (72 h) : demande-en un nouveau à un admin.');
    return link;
  }

  /** Ce que la page d'arrivée d'un lien montre : pour qui, quel rôle, jusqu'à quand. */
  peek(token: string): { kind: AccountLink['kind']; email: string; role: Role | null; name: string | null; expires_at: number } {
    const l = this.valid(token);
    const name = l.user_id ? ((this.db.prepare('SELECT name FROM users WHERE id = ?').get(l.user_id) as { name: string } | undefined)?.name ?? null) : null;
    return { kind: l.kind, email: l.email, role: l.role, name, expires_at: l.expires_at };
  }

  /** Invitation : crée le compte et ouvre sa session. Réinitialisation : nouveau mot de passe, toutes les sessions fermées. */
  async use(token: string, body: { name?: string; password?: string }): Promise<{ kind: AccountLink['kind']; token?: string; user?: User }> {
    const l = this.valid(token);
    const pw = String(body.password ?? '');
    const problem = passwordProblem(pw);
    if (problem) throw new Problem(400, 'weak_password', problem);
    if (l.kind === 'invitation') {
      const name = String(body.name ?? '').trim();
      if (!name || name.length > 80) throw new Problem(400, 'invalid', 'Nom requis (80 caractères au plus).');
      if (this.db.prepare('SELECT 1 FROM users WHERE email = ?').get(l.email)) throw new Problem(409, 'exists', 'Un compte existe déjà avec cette adresse.');
      const user = await this.auth.createUser({ email: l.email, name, role: l.role ?? 'user', password: pw });
      this.db.prepare('UPDATE account_links SET used_at = ?, user_id = ? WHERE id = ?').run(now(), user.id, l.id);
      return { kind: l.kind, token: this.auth.openSession(user.id), user };
    }
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(pw), l.user_id);
    this.db.prepare('UPDATE account_links SET used_at = ? WHERE id = ?').run(now(), l.id);
    this.revokeSessions(l.user_id!);
    return { kind: l.kind };
  }

  /**
   * RG_29_06 : première connexion SSO d'une adresse invitée. Le compte est créé au rôle de l'invitation, sans mot de passe,
   * et l'invitation est consommée. null : pas d'invitation en cours pour cette adresse.
   */
  async acceptBySso(email: string, name: string): Promise<{ user: User; role: Role; link: string } | null> {
    const l = this.db
      .prepare("SELECT id, role FROM account_links WHERE kind = 'invitation' AND email = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC")
      .get(email.toLowerCase(), now()) as { id: string; role: Role | null } | undefined;
    if (!l) return null;
    const user = await this.auth.createUser({ email, name: name.slice(0, 80), role: l.role ?? 'user', password: null });
    this.db.prepare('UPDATE account_links SET used_at = ?, user_id = ? WHERE id = ?').run(now(), user.id, l.id);
    return { user, role: l.role ?? 'user', link: l.id };
  }

  // ---- compte connecté ----------------------------------------------------------------------------------------------------------

  rename(u: User, name: string): User {
    const n = String(name ?? '').trim();
    if (!n || n.length > 80) throw new Problem(400, 'invalid', 'Nom requis (80 caractères au plus).');
    this.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(n, u.id);
    return { ...u, name: n };
  }

  /** Nouveau mot de passe : l'actuel est vérifié ; les autres sessions du compte sont fermées. */
  async changePassword(u: User, token: string, current: string, next: string): Promise<number> {
    const row = this.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id) as { password_hash: string | null };
    if (!(await verifyPassword(String(current ?? ''), row.password_hash))) throw new Problem(400, 'wrong_password', 'Mot de passe actuel incorrect.');
    const problem = passwordProblem(String(next ?? ''));
    if (problem) throw new Problem(400, 'weak_password', problem);
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(next), u.id);
    return this.revokeSessions(u.id, sha256(token));
  }

  /** Activité du compte par jour local (`tzMinutes` : décalage du navigateur, comme `Date#getTimezoneOffset`). */
  days(userId: string, since: number, tzMinutes: number): Record<string, { p: number; t: number; m: number }> {
    const shift = Math.max(-840, Math.min(840, Math.round(tzMinutes || 0))) * 60_000;
    const day = (t: number) => new Date(t - shift).toISOString().slice(0, 10);
    const out: Record<string, { p: number; t: number; m: number }> = {};
    const at = (k: string) => (out[k] ??= { p: 0, t: 0, m: 0 });
    for (const r of this.db.prepare("SELECT created_at FROM messages WHERE from_kind = 'user' AND from_id = ? AND created_at >= ?").all(userId, since) as Array<{ created_at: number }>) {
      at(day(r.created_at)).p++;
    }
    const runs = this.db
      .prepare("SELECT created_at, usage, wall_ms FROM runs WHERE user_id = ? AND created_at >= ? AND status IN ('done','error','cancelled')")
      .all(userId, since) as Array<{ created_at: number; usage: string | null; wall_ms: number | null }>;
    for (const r of runs) {
      const u = parse<Usage | null>(r.usage, null);
      const d = at(day(r.created_at));
      d.t += (u?.input ?? 0) + (u?.output ?? 0);
      d.m += r.wall_ms ?? 0;
    }
    return out;
  }
}
