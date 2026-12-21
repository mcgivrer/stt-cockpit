// Second facteur TOTP (RG_29_15) : mise en place depuis Mon compte (QR code, code de contrôle, dix codes de secours
// montrés une fois), connexion en deux temps, désactivation, réinitialisation par un admin. Le secret est scellé par le
// coffre (secrets.ts) ; les codes de secours ne sont gardés que par leur condensat.
import type { User } from './auth.ts';
import { newToken, sha256 } from './auth.ts';
import { type Db, now } from './db.ts';
import { Problem } from './projects.ts';
import type { Vault } from './secrets.ts';
import { newSecret, normRecovery, otpauthUri, recoveryCodes, verifyTotp } from './totp.ts';

/** Mise en place en attente de son code de contrôle : 15 minutes. */
const PENDING_MS = 15 * 60_000;
/** Second temps de la connexion : 5 minutes, 5 essais. */
const CHALLENGE_MS = 5 * 60_000;
const CHALLENGE_TRIES = 5;

export interface MfaStatus { enabled: boolean; enabled_at: number | null; recovery_left: number }
interface Challenge { userId: string; keys: string[]; expires: number; tries: number }

export class Mfa {
  private db: Db;
  private vault: Vault;
  private pending = new Map<string, { secret: string; expires: number }>();
  private challenges = new Map<string, Challenge>();

  constructor(db: Db, vault: Vault) {
    this.db = db;
    this.vault = vault;
  }

  status(userId: string): MfaStatus {
    const r = this.db.prepare('SELECT mfa_enabled_at FROM users WHERE id = ?').get(userId) as { mfa_enabled_at: number | null } | undefined;
    const left = (this.db.prepare('SELECT COUNT(*) AS n FROM mfa_recovery WHERE user_id = ? AND used_at IS NULL').get(userId) as { n: number }).n;
    return { enabled: !!r?.mfa_enabled_at, enabled_at: r?.mfa_enabled_at ?? null, recovery_left: left };
  }

  enabled(userId: string): boolean {
    return this.status(userId).enabled;
  }

  /** Premier temps de la mise en place : un secret neuf, montré en QR code et en clair, pas encore actif. */
  begin(u: User): { secret: string; uri: string; expires_at: number } {
    if (this.enabled(u.id)) throw new Problem(409, 'mfa_enabled', 'Le second facteur est déjà actif : désactive-le d’abord pour en changer.');
    const secret = newSecret();
    const expires = now() + PENDING_MS;
    this.pending.set(u.id, { secret, expires });
    return { secret, uri: otpauthUri(secret, u.email), expires_at: expires };
  }

  /** Second temps : le code de l'application prouve qu'elle a le secret ; le facteur devient actif, avec ses codes de secours. */
  enable(u: User, code: string): { recovery_codes: string[] } {
    const p = this.pending.get(u.id);
    if (!p || p.expires < now()) {
      this.pending.delete(u.id);
      throw new Problem(410, 'mfa_expired', 'Mise en place expirée (15 min) : recommence.');
    }
    const step = verifyTotp(p.secret, code, now());
    if (step === null) throw new Problem(400, 'bad_code', 'Code incorrect : vérifie l’heure du téléphone et saisis le code affiché.');
    this.pending.delete(u.id);
    this.db.prepare('UPDATE users SET mfa_secret = ?, mfa_enabled_at = ?, mfa_last_step = ? WHERE id = ?').run(this.vault.seal(p.secret), now(), step, u.id);
    return { recovery_codes: this.newRecovery(u.id) };
  }

  /** Nouveaux codes de secours : les anciens ne servent plus. */
  newRecovery(userId: string): string[] {
    const codes = recoveryCodes();
    this.db.prepare('DELETE FROM mfa_recovery WHERE user_id = ?').run(userId);
    const ins = this.db.prepare('INSERT INTO mfa_recovery (user_id, code_hash, created_at) VALUES (?,?,?)');
    for (const c of codes) ins.run(userId, sha256(normRecovery(c)), now());
    return codes;
  }

  /**
   * Vérifie un code : TOTP (un code ne sert qu'une fois), sinon code de secours (consommé). `null` : refusé. Un secret
   * scellé avec une autre clé (base restaurée sans son master.key) ne vérifie plus rien : restent les codes de secours.
   */
  verify(userId: string, code: string): 'totp' | 'recovery' | null {
    const r = this.db.prepare('SELECT mfa_secret, mfa_last_step FROM users WHERE id = ? AND mfa_enabled_at IS NOT NULL').get(userId) as
      | { mfa_secret: string | null; mfa_last_step: number | null }
      | undefined;
    if (!r) return null;
    const secret = this.vault.open(r.mfa_secret);
    if (secret) {
      const step = verifyTotp(secret, code, now(), r.mfa_last_step);
      if (step !== null) {
        this.db.prepare('UPDATE users SET mfa_last_step = ? WHERE id = ?').run(step, userId);
        return 'totp';
      }
    }
    const norm = normRecovery(code);
    if (norm.length !== 10) return null;
    const used = this.db.prepare('UPDATE mfa_recovery SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').run(now(), userId, sha256(norm));
    return used.changes ? 'recovery' : null;
  }

  /** Retire le second facteur (le compte lui-même, après vérification, ou un admin pour un autre compte). */
  clear(userId: string): void {
    this.pending.delete(userId);
    this.db.prepare('UPDATE users SET mfa_secret = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL WHERE id = ?').run(userId);
    this.db.prepare('DELETE FROM mfa_recovery WHERE user_id = ?').run(userId);
  }

  // ---- connexion en deux temps --------------------------------------------------------------------------------------------

  /** Mot de passe bon, second facteur attendu : un jeton de 5 minutes, à usage unique, que seul le code complète. */
  challenge(userId: string, keys: string[]): { mfa_token: string; expires_at: number } {
    const t = now();
    for (const [k, c] of this.challenges) if (c.expires < t) this.challenges.delete(k);
    const token = newToken('sttm');
    const expires = t + CHALLENGE_MS;
    this.challenges.set(sha256(token), { userId, keys, expires, tries: 0 });
    return { mfa_token: token, expires_at: expires };
  }

  /** Le défi d'un jeton encore valable ; null s'il est inconnu, expiré ou épuisé. */
  pendingChallenge(token: string): Challenge | null {
    const c = this.challenges.get(sha256(String(token)));
    if (!c || c.expires < now() || c.tries >= CHALLENGE_TRIES) return null;
    return c;
  }

  /** Un essai raté ; au cinquième, le défi tombe et il faut repasser par le mot de passe. */
  failed(token: string): void {
    const k = sha256(String(token)), c = this.challenges.get(k);
    if (c && ++c.tries >= CHALLENGE_TRIES) this.challenges.delete(k);
  }

  done(token: string): void {
    this.challenges.delete(sha256(String(token)));
  }
}
