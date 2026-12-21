import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type Db, now } from './db.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type Role = 'user' | 'superviseur' | 'admin';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: string;
}

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
export const newToken = (prefix: string): string => `${prefix}_${randomBytes(32).toString('base64url')}`;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [kind, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(expected, actual);
}

// Règle minimale ; le cockpit affiche une jauge de robustesse côté interface.
export function passwordProblem(pw: string): string | null {
  // RG_29_02 : 12 caractères au minimum.
  if (pw.length < 12) return 'Le mot de passe doit contenir au moins 12 caractères.';
  if (!/[a-z]/.test(pw) || !/[A-Z0-9]/.test(pw)) return 'Mélange minuscules et majuscules ou chiffres.';
  return null;
}

export class Auth {
  db: Db;
  sessionHours: number;
  constructor(db: Db, sessionHours: number) {
    this.db = db;
    this.sessionHours = sessionHours;
  }

  userCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }

  async createUser(input: { email: string; name: string; role: Role; password: string | null }): Promise<User> {
    const id = `u-${randomUUID()}`;
    const hash = input.password ? await hashPassword(input.password) : null;
    this.db
      .prepare('INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?,?,?,?,?,?)')
      .run(id, input.email.toLowerCase(), input.name, input.role, hash, now());
    return { id, email: input.email.toLowerCase(), name: input.name, role: input.role, status: 'actif' };
  }

  /** Le compte actif dont c'est le mot de passe, sans ouvrir de session (le second facteur peut encore manquer). */
  async checkPassword(email: string, password: string): Promise<User | null> {
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase()) as
      | (User & { password_hash: string | null })
      | undefined;
    // Même coût de calcul que l'utilisateur existe ou non, pour ne pas révéler les comptes.
    const ok = await verifyPassword(password, row?.password_hash ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
    if (!row || !ok || row.status !== 'actif') return null;
    return { id: row.id, email: row.email, name: row.name, role: row.role, status: row.status };
  }

  /** Mot de passe et session d'un coup : pour un compte sans second facteur. */
  async login(email: string, password: string): Promise<{ token: string; user: User } | null> {
    const user = await this.checkPassword(email, password);
    return user ? { token: this.openSession(user.id), user } : null;
  }

  /** Un compte actif, par son identifiant. */
  userById(id: string): User | null {
    const row = this.db.prepare('SELECT id, email, name, role, status FROM users WHERE id = ?').get(id) as User | undefined;
    return row && row.status === 'actif' ? row : null;
  }

  /** Nouvelle session pour un compte (connexion, ou compte tout juste créé par une invitation) ; note la dernière connexion. */
  openSession(userId: string): string {
    const token = newToken('stts');
    const t = now();
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)')
      .run(sha256(token), userId, t, t + this.sessionHours * 3600_000);
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(t, userId);
    return token;
  }

  logout(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }

  userFromToken(token: string | undefined | null): User | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.name, u.role, u.status FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(sha256(token), now()) as User | undefined;
    return row && row.status === 'actif' ? row : null;
  }

  purgeExpired(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
  }
}

export function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7).trim();
  return null;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

export function requireRole(auth: Auth, ...roles: Role[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = auth.userFromToken(bearer(req));
    if (!user) return reply.code(401).send({ error: 'unauthenticated', message: 'Connexion requise.' });
    if (roles.length && !roles.includes(user.role) && user.role !== 'admin') {
      return reply.code(403).send({ error: 'forbidden', message: 'Droits insuffisants.' });
    }
    req.user = user;
  };
}
