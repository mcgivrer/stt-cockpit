// Cartes des fils (RG_34_07, RG_34_08, lot S4) : décisions publiées par les personas dans un bloc ```card, et cartes du
// cockpit (revue prête, échec, livrable). Une carte a quatre boutons au plus ; les actions forment une liste fermée.
// Une seule réponse par carte : qui a agi et quand restent sur la carte.
import type { User } from './auth.ts';
import { type Db, now } from './db.ts';
import type { Hub } from './hub.ts';
import { Problem, type Projects } from './projects.ts';
import type { MessageRow, Runs } from './runs.ts';
import type { UsageBoard } from './usage.ts';

export const CARD_KINDS = ['decision', 'alerte', 'info', 'revue', 'tache', 'livrable', 'echec'] as const;
export type CardKind = (typeof CARD_KINDS)[number];
export type CardLevel = 'info' | 'warn' | 'bad' | 'good';
/** choose : répondre dans le fil ; goto : page du cockpit ; open-doc : fichier du dépôt ; merge : valider la revue d'une tâche ;
 *  prompt : valider une nouvelle version de prompt (admins). */
export type CardAct = 'choose' | 'goto' | 'open-doc' | 'merge' | 'prompt';

export interface CardAction {
  label: string;
  act: CardAct;
  arg: unknown;
  primary?: boolean;
}

export interface Card {
  kind: CardKind;
  level: CardLevel;
  title: string;
  text: string;
  fields: Array<[string, string]>;
  actions: CardAction[];
}

export interface CardAnswer {
  action: number;
  label: string;
  by_id: string;
  by_name: string;
  note: string | null;
  at: number;
}

const LEVEL_OF: Record<CardKind, CardLevel> = { decision: 'info', alerte: 'warn', info: 'info', revue: 'warn', tache: 'info', livrable: 'good', echec: 'bad' };
const TITLE_OF: Record<CardKind, string> = { decision: 'Décision', alerte: 'Alerte', info: 'Information', revue: 'Revue', tache: 'Tâche', livrable: 'Livrable', echec: 'Échec' };
const PERSONA_ACTS: CardAct[] = ['choose', 'goto'];
const COCKPIT_ACTS: CardAct[] = ['choose', 'goto', 'open-doc', 'merge', 'prompt'];
/** Pages qu'une carte peut ouvrir (`goto`). */
export const GOTO = ['accueil', 'equipe', 'taches', 'consommation', 'projet', 'projets', 'compte', 'prompts'];
/** Actions qui comptent comme la réponse à la carte ; goto et open-doc ne font que naviguer. */
export const ANSWERING: CardAct[] = ['choose', 'merge', 'prompt'];

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Carte nettoyée, ou null si ce n'est pas un objet. Une persona (`trusted` faux) n'a que choose et goto : les autres
 * actions sont retirées, comme un goto vers une page inconnue ; au-delà de quatre, les actions sont ignorées.
 */
export function cleanCard(c: unknown, trusted: boolean): Card | null {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const o = c as Record<string, unknown>;
  const kind = (CARD_KINDS as readonly string[]).includes(o.kind as string) ? (o.kind as CardKind) : 'info';
  const allowed = trusted ? COCKPIT_ACTS : PERSONA_ACTS;
  const actions = (Array.isArray(o.actions) ? o.actions : [])
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
    .filter((a) => allowed.includes(a.act as CardAct) && (a.act !== 'goto' || GOTO.includes(a.arg as string)))
    .slice(0, 4)
    .map((a): CardAction => {
      const act = a.act as CardAct;
      const arg = act === 'choose' ? str(a.arg || a.label, 400) : act === 'goto' ? a.arg : trusted ? a.arg : null;
      return { label: str(a.label, 40) || 'Choisir', act, arg, ...(a.primary ? { primary: true } : {}) };
    });
  const level = ['info', 'warn', 'bad', 'good'].includes(o.level as string) ? (o.level as CardLevel) : LEVEL_OF[kind];
  return {
    kind,
    level,
    title: str(o.title, 120) || TITLE_OF[kind],
    text: String(o.text ?? '').trim().slice(0, 500),
    fields: (Array.isArray(o.fields) ? o.fields : []).slice(0, 6).map((f) => [str((f as unknown[])?.[0], 40), str((f as unknown[])?.[1], 140)] as [string, string]),
    actions,
  };
}

/** Cartes des blocs ```card d'une réponse de persona, dans l'ordre ; un bloc illisible donne null (le cockpit le signale). */
export function extractCards(text: string): Array<Card | null> {
  const out: Array<Card | null> = [];
  for (const m of text.matchAll(/```card[^\n]*\n([\s\S]*?)```/g)) {
    try {
      out.push(cleanCard(JSON.parse(m[1]), false));
    } catch {
      out.push(null);
    }
  }
  return out;
}

/** Ce que font les actions des cartes du cockpit ; branché par `Work` (validation de revue, fusion). */
export interface CardHandlers {
  merge(u: User, arg: unknown): string;
  prompt(u: User, arg: unknown): string;
}

export class Cards {
  handlers: CardHandlers | null = null;
  /** RG_26_05 : la réponse à la question d'une persona mesure l'attente de décision. */
  usage: UsageBoard | null = null;
  private db: Db;
  private hub: Hub;
  private runs: Runs;
  private projects: Projects;

  constructor(db: Db, hub: Hub, runs: Runs, projects: Projects) {
    this.db = db;
    this.hub = hub;
    this.runs = runs;
    this.projects = projects;
  }

  /**
   * RG_34_08 : répond à la carte `n` d'un message par son action `index`. Une seule réponse par carte (409 ensuite) ;
   * choose écrit la réponse dans le fil, ce qui fait répondre la persona ; merge valide la revue de la tâche.
   */
  answer(u: User, messageId: string, n: number, index: number): { message: MessageRow; answer: CardAnswer } {
    const msg = this.runs.message(messageId);
    const thread = msg ? this.runs.threadOf(msg.thread_id) : null;
    if (!msg || !thread || !this.runs.canRead(thread, u)) throw new Problem(404, 'not_found', 'Message introuvable.');
    if (thread.project_id) this.projects.writable(thread.project_id, u);
    const card = ((msg.meta as { cards?: Array<Card | null> } | null)?.cards ?? [])[n];
    if (!card) throw new Problem(404, 'not_found', 'Carte introuvable.');
    const action = card.actions[index];
    if (!action) throw new Problem(400, 'invalid', 'Action inconnue sur cette carte.');
    if (!ANSWERING.includes(action.act)) throw new Problem(400, 'invalid', 'Cette action ne fait qu’ouvrir une page : rien à enregistrer.');
    if (this.db.prepare('SELECT 1 FROM card_answers WHERE message_id = ? AND card = ?').get(messageId, n)) {
      throw new Problem(409, 'answered', 'Cette carte a déjà reçu sa réponse.');
    }
    let note: string | null = null;
    if (action.act === 'merge') {
      if (msg.from_kind !== 'system' || !this.handlers) throw new Problem(400, 'invalid', 'Seule une carte du cockpit fusionne.');
      note = this.handlers.merge(u, action.arg);
    }
    if (action.act === 'prompt') {
      if (msg.from_kind !== 'system' || !this.handlers) throw new Problem(400, 'invalid', 'Seule une carte du cockpit valide un prompt.');
      note = this.handlers.prompt(u, action.arg);
    }
    const at = now();
    this.db.prepare('INSERT INTO card_answers (message_id, card, action, label, by_id, note, at) VALUES (?,?,?,?,?,?,?)').run(messageId, n, index, action.label, u.id, note, at);
    const answer: CardAnswer = { action: index, label: action.label, by_id: u.id, by_name: u.name, note, at };
    this.hub.broadcast({ type: 'card.answered', message_id: messageId, card: n, answer }, { userIds: this.runs.audienceOf(thread.id) });
    if (action.act === 'choose' && msg.from_kind === 'persona' && thread.project_id) {
      const lot = this.db.prepare('SELECT lot_id FROM tasks WHERE thread_id = ? ORDER BY updated_at DESC').get(thread.id) as { lot_id: string } | undefined;
      this.usage?.decision(u.id, thread.project_id, lot?.lot_id ?? '', 'question', msg.created_at, at);
    }
    if (action.act === 'choose') {
      // Dans le fil de réunion, la réponse s'adresse à la persona qui a posé la question.
      const persona = msg.from_kind === 'persona' && msg.from_id ? this.runs.personas.get(msg.from_id) : null;
      const text = thread.kind === 'reunion' && persona ? `@${persona.id} ${action.arg}` : String(action.arg);
      this.runs.postUserMessage(u.id, thread.id, text);
    }
    return { message: this.runs.messagesWithAnswers([msg])[0], answer };
  }
}
