// Prompts versionnés (RG_30_18 à RG_30_21) : à la demande d'un humain, la cheffe de projet propose une nouvelle version des
// règles communes, du prompt de rôle ou des consignes d'une persona ; un admin la valide ou la refuse. Chaque version est
// gardée, et une version précédente se rétablit : c'est alors une nouvelle version, qui reprend son texte.
import { randomUUID } from 'node:crypto';
import type { Audit } from './audit.ts';
import type { User } from './auth.ts';
import { type CardAction, cleanCard } from './cards.ts';
import { type Db, now } from './db.ts';
import type { Hub } from './hub.ts';
import type { Notifications } from './notifications.ts';
import { type Persona, type Personas, type PromptVersion } from './personas.ts';
import { Problem } from './projects.ts';
import type { RunRow, Runs, ThreadRow } from './runs.ts';

export type PromptPart = 'regles' | 'role' | 'consignes';
export type ProposalStatus = 'proposee' | 'validee' | 'refusee' | 'remplacee';

export interface ProposalRow {
  id: string;
  /** « commun » pour les règles communes, sinon l'id de la persona. */
  target: string;
  part: PromptPart;
  text: string;
  /** Texte en service quand la proposition a été faite : la base du diff, et la garde contre une modification entre-temps. */
  base: string;
  summary: string | null;
  status: ProposalStatus;
  project_id: string | null;
  thread_id: string | null;
  run_id: string | null;
  proposed_by: string | null;
  requested_by: string | null;
  decided_by: string | null;
  decided_at: number | null;
  note: string | null;
  version: number | null;
  created_at: number;
}

/** Propositions au plus par réponse de la cheffe de projet. */
export const MAX_PROMPT_CHANGES = 3;
const MAX_TEXT = { regles: 20_000, role: 20_000, consignes: 4_000 } as const;
const PART_LABEL: Record<PromptPart, string> = { regles: 'règles communes', role: 'prompt de rôle', consignes: 'consignes propres' };

const lines = (s: string) => (s ? s.split('\n').length : 0);

export class Prompts {
  db: Db;
  hub: Hub;
  personas: Personas;
  runs: Runs;
  notes: Notifications | null = null;
  audit: Audit | null = null;

  constructor(db: Db, hub: Hub, personas: Personas, runs: Runs) {
    this.db = db;
    this.hub = hub;
    this.personas = personas;
    this.runs = runs;
  }

  /** Texte en service d'une cible : règles communes, prompt de rôle ou consignes d'une persona. */
  current(target: string, part: PromptPart): string {
    if (target === 'commun') return this.personas.common().text;
    const p = this.personas.get(target);
    if (!p) return '';
    return part === 'role' ? this.personas.roleText(p) : (p.consignes ?? '');
  }

  label(target: string, part: PromptPart): string {
    if (target === 'commun') return 'Règles communes';
    return `${this.personas.get(target)?.name ?? target} · ${PART_LABEL[part]}`;
  }

  get(id: string): ProposalRow | null {
    return (this.db.prepare('SELECT * FROM prompt_proposals WHERE id = ?').get(id) as ProposalRow | undefined) ?? null;
  }

  /** Propositions en attente, puis les 30 dernières tranchées. */
  proposals(): ProposalRow[] {
    const open = this.db.prepare("SELECT * FROM prompt_proposals WHERE status = 'proposee' ORDER BY created_at DESC").all() as unknown as ProposalRow[];
    const done = this.db.prepare("SELECT * FROM prompt_proposals WHERE status <> 'proposee' ORDER BY coalesce(decided_at, created_at) DESC LIMIT 30").all() as unknown as ProposalRow[];
    return [...open, ...done];
  }

  /** Ce que la cheffe de projet a besoin de savoir pour proposer, ajouté à son prompt quand le message parle de prompts. */
  brief(team: Persona[], message: string): string {
    const help = [
      '## Prompts de l’équipe',
      'Si le DP te demande de changer le prompt d’une persona ou les règles communes à toute l’équipe, propose la nouvelle version dans `prompt_changes` ' +
        '(ta sortie structurée, sinon un bloc ```json {"prompt_changes": [...]} à la fin de ta réponse). Chaque entrée : ' +
        '{"target": "commun" ou l’id de la persona, "part": "regles" (règles communes) | "role" (prompt de rôle) | "consignes" (consignes propres), "text": le texte complet tel qu’il doit devenir, "summary": ce qui change et pourquoi}. ' +
        `${MAX_PROMPT_CHANGES} au plus. Un admin valide ou refuse chaque proposition : rien ne change avant. Ne propose rien que le DP n’a pas demandé. Sans proposition, \`prompt_changes\` vaut null.`,
    ];
    if (!/prompt|consigne|r[eè]gle|instruction/i.test(message)) return help.join('\n');
    const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const msg = norm(message);
    const named = team.filter((p) => msg.includes(norm(p.name)) || new RegExp(`\\b${norm(p.id)}\\b`).test(msg));
    const shown = named.length ? named : team;
    const common = this.personas.common();
    const parts = [
      ...help,
      '',
      `### Règles communes en service (version ${common.version}${common.version ? '' : ', celles du pack'})`,
      '```markdown',
      common.text.trim(),
      '```',
    ];
    for (const p of shown) {
      parts.push('', `### ${p.name} (${p.id}) · prompt de rôle en service, version ${p.version}`, '```markdown', this.personas.roleText(p).trim(), '```');
      parts.push(`Consignes propres : ${p.consignes?.trim() ? `\n\`\`\`markdown\n${p.consignes.trim()}\n\`\`\`` : 'aucune.'}`);
    }
    return parts.join('\n');
  }

  /**
   * Propositions d'une réponse de la cheffe de projet. Seulement en réponse à un humain (runs.human) : un compte rendu de
   * tâche n'en fait pas. Chacune est vérifiée ; une nouvelle proposition pour la même cible remplace celle qui attendait.
   */
  fromLead(run: RunRow & { human?: number }, thread: ThreadRow, persona: Persona, items: unknown): void {
    if (!Array.isArray(items) || !items.length) return;
    if (!run.human) {
      this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, run_id: run.id, text: `Modifications de prompt ignorées : ${persona.name} ne les propose qu’à la demande d’un humain.` });
      return;
    }
    const lines_: string[] = [];
    for (const raw of items.slice(0, MAX_PROMPT_CHANGES) as Array<Record<string, unknown>>) {
      const target = String(raw?.target ?? '').trim();
      const part = String(raw?.part ?? '') as PromptPart;
      const text = typeof raw?.text === 'string' ? raw.text.replace(/\r\n/g, '\n').trim() : '';
      const summary = String(raw?.summary ?? '').trim().slice(0, 600) || null;
      const why = this.check(target, part, text);
      const label = target === 'commun' || this.personas.get(target) ? this.label(target, part) : target || '(sans cible)';
      if (why) {
        lines_.push(`- ${label} : refusée, ${why}.`);
        continue;
      }
      const base = this.current(target, part);
      for (const old of this.db.prepare("SELECT id FROM prompt_proposals WHERE target = ? AND part = ? AND status = 'proposee'").all(target, part) as Array<{ id: string }>) {
        this.db.prepare("UPDATE prompt_proposals SET status = 'remplacee', decided_at = ? WHERE id = ?").run(now(), old.id);
      }
      const id = `pp-${randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO prompt_proposals (id, target, part, text, base, summary, status, project_id, thread_id, run_id, proposed_by, requested_by, created_at)
           VALUES (?,?,?,?,?,?,'proposee',?,?,?,?,?,?)`,
        )
        .run(id, target, part, text, base, summary, thread.project_id, thread.id, run.id, persona.id, run.user_id, now());
      this.card(this.get(id)!, persona);
      lines_.push(`- ${label} : proposée, à valider par un admin.`);
      this.announce();
    }
    if (lines_.length) this.runs.addMessage({ thread_id: thread.id, from_kind: 'system', from_id: null, run_id: run.id, text: `Modifications de prompt proposées par ${persona.name} :\n${lines_.join('\n')}` });
  }

  /** Raison du refus d'une proposition, ou null si elle est recevable. */
  private check(target: string, part: PromptPart, text: string): string | null {
    if (!['regles', 'role', 'consignes'].includes(part)) return '« part » vaut regles, role ou consignes';
    if (target === 'commun') {
      if (part !== 'regles') return 'les règles communes se proposent avec « part » : « regles »';
    } else {
      const p = this.personas.get(target);
      if (!p || p.status !== 'active') return `${target} n’est pas une persona active`;
      if (part === 'regles') return 'les règles communes se proposent avec « target » : « commun »';
    }
    if (!text && part !== 'consignes') return 'le texte est vide';
    if (text.length > MAX_TEXT[part]) return `texte trop long (${MAX_TEXT[part].toLocaleString('fr-FR')} caractères au plus)`;
    if (text === this.current(target, part).trim()) return 'le texte ne change rien';
    return null;
  }

  /** Carte dans le fil de la demande, et notification aux admins, qui seuls valident (RG_30_18). */
  private card(pp: ProposalRow, persona: Persona): void {
    if (!pp.thread_id) return;
    const label = this.label(pp.target, pp.part);
    const requester = pp.requested_by ? (this.db.prepare('SELECT name FROM users WHERE id = ?').get(pp.requested_by) as { name: string } | undefined)?.name : null;
    const actions: CardAction[] = [
      { label: 'Voir la proposition', act: 'goto', arg: 'prompts' },
      { label: 'Valider la version', act: 'prompt', arg: { proposal_id: pp.id }, primary: true },
    ];
    const card = cleanCard(
      {
        kind: 'decision',
        level: 'warn',
        title: `Prompt à valider : ${label}`,
        text: `${pp.summary ?? `${persona.name} propose une nouvelle version.`} Un admin valide la nouvelle version, ou la refuse, dans l’écran Prompts ; rien ne change avant.`,
        fields: [
          ['Cible', label],
          ['Lignes', `${lines(pp.base)} → ${lines(pp.text)}`],
          ['Proposée par', persona.name],
          ...(requester ? [['À la demande de', requester]] : []),
        ],
        actions,
      },
      true,
    )!;
    this.runs.addMessage({ thread_id: pp.thread_id, from_kind: 'system', from_id: null, text: `${card.title}. ${card.text}`, meta: { cards: [card], prompt_id: pp.id } });
    this.notes?.notify(this.notes.admins(), {
      kind: 'prompt.a-valider',
      level: 'info',
      title: `Prompt à valider : ${label}`,
      text: pp.summary ?? `${persona.name} propose une nouvelle version.`,
      project_id: pp.project_id ?? undefined,
      link: { screen: 'prompts', prompt_id: pp.id },
    });
  }

  private announce(): void {
    this.hub.broadcast({ type: 'prompts.updated' }, { userIds: [] }); // admins seulement
  }

  private adminOnly(u: User): void {
    if (u.role !== 'admin') throw new Problem(403, 'forbidden', 'Seuls les admins valident, refusent ou rétablissent un prompt.');
  }

  /** RG_30_19 : un admin valide (nouvelle version) ou refuse une proposition. */
  decide(u: User, id: string, action: string, note = ''): ProposalRow {
    this.adminOnly(u);
    const pp = this.get(id);
    if (!pp) throw new Problem(404, 'not_found', 'Proposition introuvable.');
    if (pp.status !== 'proposee') throw new Problem(409, 'state', 'Cette proposition a déjà été tranchée.');
    const why = note.trim().slice(0, 2000) || null;
    const label = this.label(pp.target, pp.part);
    if (action === 'refuse') {
      this.db.prepare("UPDATE prompt_proposals SET status = 'refusee', decided_by = ?, decided_at = ?, note = ? WHERE id = ?").run(u.id, now(), why, id);
      this.say(pp, `Proposition refusée par ${u.name} : ${label}${why ? `. ${why}` : '.'}`);
      this.audit?.record({ actor: u, action: 'prompt.refuse', target: this.target(pp), note: why });
      this.announce();
      return this.get(id)!;
    }
    if (action !== 'validate') throw new Problem(400, 'invalid', 'Action : validate ou refuse.');
    // La base a bougé (autre validation, édition de la fiche) : le diff montré à l'admin ne correspond plus.
    if (this.current(pp.target, pp.part).trim() !== pp.base.trim()) {
      throw new Problem(409, 'stale', 'Le prompt a changé depuis cette proposition : demande à la cheffe de projet de la refaire.');
    }
    const requester = pp.requested_by ? (this.db.prepare('SELECT name FROM users WHERE id = ?').get(pp.requested_by) as { name: string } | undefined)?.name : null;
    const lead = pp.proposed_by ? (this.personas.get(pp.proposed_by)?.name ?? pp.proposed_by) : 'la cheffe de projet';
    const vnote = `proposée par ${lead}${requester ? ` à la demande de ${requester}` : ''}, validée par ${u.name}${pp.summary ? ` : ${pp.summary}` : ''}`;
    const version = this.apply(u, pp.target, pp.part, pp.text, { note: vnote, by: u.id, proposal_id: pp.id });
    this.db.prepare("UPDATE prompt_proposals SET status = 'validee', decided_by = ?, decided_at = ?, note = ?, version = ? WHERE id = ?").run(u.id, now(), why, version, id);
    this.say(pp, `Nouvelle version validée par ${u.name} : ${label}, version ${version}. ${pp.target === 'commun' ? 'Toutes les personas ouvrent' : `${this.personas.get(pp.target)?.name ?? pp.target} ouvre`} une nouvelle session au prochain message.`);
    this.audit?.record({ actor: u, action: 'prompt.valide', target: this.target(pp), note: `${label}, version ${version}${pp.summary ? ` : ${pp.summary}` : ''}` });
    this.announce();
    return this.get(id)!;
  }

  /** Applique un texte : nouvelle version des règles communes, ou de la fiche de la persona. Rend le numéro de version. */
  private apply(u: User, target: string, part: PromptPart, text: string, why: { note: string; by: string; proposal_id?: string | null }): number {
    if (target === 'commun') return this.personas.setCommon(text, why);
    const cur = this.personas.get(target);
    if (!cur) throw new Problem(404, 'not_found', 'Persona inconnue.');
    const { status: _s, ...next } = cur;
    if (part === 'role') next.prompt_text = text;
    else if (text) next.consignes = text;
    else delete next.consignes;
    const problems = this.personas.check(next as Persona);
    if (problems.length) throw new Problem(400, 'invalid', problems.join(' ; '));
    const saved = this.personas.commit(next as Persona, u.id, undefined, why);
    this.hub.broadcast({ type: 'persona.updated', persona: this.personas.get(saved.id) });
    return saved.version;
  }

  /** RG_30_20 : historique des versions d'une cible ; « commun » ou l'id d'une persona. */
  versions(u: User, target: string): { current: number; versions: PromptVersion[] } {
    this.adminOnly(u);
    if (target === 'commun') return { current: this.personas.common().version, versions: this.personas.commonVersions() };
    const p = this.personas.get(target);
    if (!p) throw new Problem(404, 'not_found', 'Persona inconnue.');
    return { current: p.version, versions: this.personas.promptVersions(target) };
  }

  /** RG_30_21 : rétablir une version précédente crée une nouvelle version, qui reprend son texte. */
  restore(u: User, target: string, version: number): { version: number } {
    this.adminOnly(u);
    if (target === 'commun') {
      const v = this.personas.commonVersions().find((x) => x.version === version);
      if (!v) throw new Problem(404, 'not_found', 'Version introuvable.');
      if (v.version === this.personas.common().version) throw new Problem(409, 'state', 'C’est déjà la version en service.');
      const out = this.personas.setCommon(v.text, { note: `rétablie depuis la version ${version} par ${u.name}`, by: u.id });
      this.audit?.record({ actor: u, action: 'prompt.retabli', target: { kind: 'prompt', id: 'commun', label: 'Règles communes' }, note: `version ${version} rétablie en version ${out}` });
      this.announce();
      return { version: out };
    }
    const cur = this.personas.get(target);
    if (!cur) throw new Problem(404, 'not_found', 'Persona inconnue.');
    const v = this.personas.promptVersions(target).find((x) => x.version === version);
    if (!v) throw new Problem(404, 'not_found', 'Version introuvable.');
    if (v.version === cur.version) throw new Problem(409, 'state', 'C’est déjà la version en service.');
    const { status: _s, ...next } = cur;
    if (v.role_path) next.prompt = v.role_path;
    // Prompt de rôle : le sien si la version en avait un ; sinon le fichier du pack, sauf s'il a changé depuis.
    if (v.role_override || (v.role_path && this.personas.roleText({ prompt: v.role_path }) !== v.text)) next.prompt_text = v.text;
    else delete next.prompt_text;
    if (v.consignes) next.consignes = v.consignes;
    else delete next.consignes;
    const problems = this.personas.check(next as Persona);
    if (problems.length) throw new Problem(400, 'invalid', problems.join(' ; '));
    const saved = this.personas.commit(next as Persona, u.id, undefined, { note: `rétablie depuis la version ${version} par ${u.name}`, by: u.id });
    this.hub.broadcast({ type: 'persona.updated', persona: this.personas.get(saved.id) });
    this.audit?.record({ actor: u, action: 'prompt.retabli', target: { kind: 'persona', id: cur.id, label: cur.name }, note: `prompt de la version ${version} rétabli en version ${saved.version}` });
    this.announce();
    return { version: saved.version };
  }

  private target(pp: ProposalRow) {
    return pp.target === 'commun' ? { kind: 'prompt', id: 'commun', label: 'Règles communes' } : { kind: 'persona', id: pp.target, label: this.personas.get(pp.target)?.name ?? pp.target };
  }

  private say(pp: ProposalRow, text: string): void {
    if (pp.thread_id && this.runs.threadOf(pp.thread_id)) this.runs.addMessage({ thread_id: pp.thread_id, from_kind: 'system', from_id: null, text, meta: { prompt_id: pp.id } });
  }

  /** Action « prompt » d'une carte : valide la proposition (admins seulement). */
  cardValidate(u: User, arg: unknown): string {
    const id = String((arg as { proposal_id?: unknown } | null)?.proposal_id ?? '');
    const pp = this.decide(u, id, 'validate');
    return `Version ${pp.version} validée par ${u.name}.`;
  }
}
