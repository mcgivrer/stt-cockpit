// RG_29_03 : après 5 échecs de connexion, un délai croissant, par compte et par adresse IP.
//
// Le délai part de 30 s au 5e échec et double à chaque échec suivant, jusqu'à 15 min. Pendant le délai, la connexion est
// refusée sans vérifier le mot de passe (429) : ni calcul coûteux, ni indice sur le mot de passe. Une connexion réussie
// remet le compte et l'adresse à zéro ; un compteur sans échec depuis une heure est oublié. En mémoire : un redémarrage
// du serveur remet tout à zéro, ce qui ne donne à un attaquant que quelques essais de plus.

export const MAX_FREE = 5;
export const FIRST_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 15 * 60_000;
const FORGET_MS = 3600_000;

interface Entry {
  fails: number;
  last: number;
  until: number;
}

export class LoginThrottle {
  private entries = new Map<string, Entry>();
  private clock: () => number;
  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  /** Délai qu'il reste à attendre (ms) avant un nouvel essai, le plus long des compteurs ; 0 : essai permis. */
  wait(keys: string[]): number {
    const t = this.clock();
    this.forget(t);
    return Math.max(0, ...keys.map((k) => (this.entries.get(k)?.until ?? 0) - t));
  }

  /** Échec : compté sur chaque clé ; rend le délai qui s'applique désormais (0 sous le seuil). */
  fail(keys: string[]): number {
    const t = this.clock();
    for (const k of keys) {
      const e = this.entries.get(k) ?? { fails: 0, last: t, until: 0 };
      e.fails += 1;
      e.last = t;
      if (e.fails >= MAX_FREE) e.until = t + Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (e.fails - MAX_FREE));
      this.entries.set(k, e);
    }
    return this.wait(keys);
  }

  succeed(keys: string[]): void {
    for (const k of keys) this.entries.delete(k);
  }

  private forget(t: number): void {
    for (const [k, e] of this.entries) if (t - e.last > FORGET_MS && t > e.until) this.entries.delete(k);
  }
}

/** « 30 s », « 2 min », « 15 min » : le délai, arrondi à la seconde ou à la minute supérieure. */
export function delayText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.ceil(s / 60)} min`;
}
