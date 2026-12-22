// Nouveau projet sans dépôt existant (RG_33_16 à RG_33_19) : le superviseur fournit l'adresse d'un dépôt vide, un runner
// y fait le premier commit (README, .gitignore de la pile, consignes des agents, vérification .stt/check) et crée la
// branche principale ; un sujet « Cadrer le projet » attend ensuite le superviseur. Les gabarits sont dans
// pack/templates/projet, pour qu'on les adapte sans toucher au code.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Audit } from './audit.ts';
import type { User } from './auth.ts';
import { type Db, now } from './db.ts';
import type { Hub } from './hub.ts';
import type { Notifications } from './notifications.ts';
import { type Project, Problem, type Projects, type Sujets } from './projects.ts';
import type { InitFile, RepoInitResult } from './protocol.ts';

/** Piles proposées : elles choisissent le .gitignore et la vérification du premier commit. */
export const STACKS = {
  node: { label: 'Node.js et TypeScript', check: 'npm ci puis npm test, dès qu’il y a un package.json.' },
  'java-maven': { label: 'Java avec Maven', check: 'mvn verify (ou ./mvnw), dès qu’il y a un pom.xml.' },
  'java-gradle': { label: 'Java avec Gradle', check: 'gradle check (ou ./gradlew), dès qu’il y a un build.gradle.' },
  rust: { label: 'Rust', check: 'cargo test, dès qu’il y a un Cargo.toml.' },
  python: { label: 'Python', check: 'pytest, dès qu’il y a un pyproject.toml ou un requirements.txt.' },
  autre: { label: 'Autre pile', check: 'à compléter selon la pile du projet.' },
} as const;
export type Stack = keyof typeof STACKS;
export const isStack = (s: unknown): s is Stack => typeof s === 'string' && Object.hasOwn(STACKS, s);

/** pret : branche principale présente ; a-initialiser : attend un runner ; en-cours : premier commit en route ; echec. */
export type RepoState = 'pret' | 'a-initialiser' | 'en-cours' | 'echec';

/** Protocole à partir duquel un runner sait initialiser un dépôt. */
const MIN_PROTOCOL = 4;

export class RepoInits {
  db: Db;
  hub: Hub;
  projects: Projects;
  sujets: Sujets;
  packDir: string;
  notes: Notifications | null = null;
  audit: Audit | null = null;
  /** Appelé quand un dépôt devient prêt : l'explorateur relit le dépôt, les tâches peuvent partir. */
  onReady: (p: Project) => void = () => {};
  private pending = new Map<string, { project_id: string; uuid: string }>();

  constructor(db: Db, hub: Hub, projects: Projects, sujets: Sujets, packDir: string) {
    this.db = db;
    this.hub = hub;
    this.projects = projects;
    this.sujets = sujets;
    this.packDir = packDir;
  }

  private tpl(rel: string): string {
    return readFileSync(join(this.packDir, 'templates', 'projet', rel), 'utf8');
  }

  /** Fichiers du premier commit, gabarits remplis. */
  files(p: Project): InitFile[] {
    const stack: Stack = isStack(p.repo_stack) ? p.repo_stack : 'autre';
    const vars: Record<string, string> = {
      nom: p.name,
      description: p.description || 'Description à compléter.',
      branche: p.main_branch,
      pile: STACKS[stack].label,
      verification: STACKS[stack].check,
    };
    const fill = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
    const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');
    return [
      { path: 'README.md', content: fill(this.tpl('LISEZMOI.md')), executable: false },
      { path: 'AGENTS.md', content: fill(this.tpl('AGENTS.md')), executable: false },
      { path: 'CLAUDE.md', content: fill(this.tpl('CLAUDE.md')), executable: false },
      { path: '.gitignore', content: this.tpl('gitignore/commun.gitignore') + this.tpl(`gitignore/${stack}.gitignore`), executable: false },
      { path: '.stt/check', content: this.tpl(`check/${stack}.sh`), executable: true },
      { path: '.stt/check.cmd', content: crlf(this.tpl(`check/${stack}.cmd`)), executable: false },
    ];
  }

  private set(p: Project, state: RepoState, note: string | null): Project {
    this.db.prepare('UPDATE projects SET repo_state = ?, repo_note = ?, updated_at = ? WHERE id = ?').run(state, note, now(), p.id);
    const after = this.projects.get(p.id)!;
    this.hub.broadcast({ type: 'project.updated', project: after }, { userIds: this.projects.audience(after) });
    return after;
  }

  private supervisor(p: Project): { name: string; email: string } {
    const u = this.db.prepare('SELECT name, email FROM users WHERE id = ?').get(p.supervisor_id) as { name: string; email: string } | undefined;
    return u ?? { name: 'STT Cockpit', email: 'cockpit@stt.local' };
  }

  /** Confie le premier commit à une machine qui sait le faire (git, protocole 4) ; sans machine, il attend (RG_33_17). */
  request(p: Project): void {
    if (p.repo_state !== 'a-initialiser' || p.status === 'archive') return;
    const online = [...this.hub.runners.values()].filter((c) => c.git && (c.protocol ?? 0) >= MIN_PROTOCOL && c.socket.readyState === 1 && !c.updating);
    const conn = online.sort((a, b) => a.running.size / Math.max(1, a.slots) - b.running.size / Math.max(1, b.slots))[0];
    if (!conn) return;
    const req_id = `in-${randomUUID()}`;
    const sent = this.hub.sendRunner(conn.uuid, {
      type: 'repo.init',
      req_id,
      project_id: p.id,
      repo_url: p.repo_url,
      main_branch: p.main_branch,
      message: `Initialisation de ${p.name} par STT Cockpit`,
      author: this.supervisor(p),
      files: this.files(p),
    });
    if (!sent) return;
    this.pending.set(req_id, { project_id: p.id, uuid: conn.uuid });
    this.set(p, 'en-cours', `Premier commit confié à ${conn.name}.`);
  }

  /** À chaque arrivée ou départ de machine : relance ce qui attend, et ce que portait une machine partie. */
  drain(): void {
    for (const [k, m] of this.pending) if (!this.hub.runners.has(m.uuid)) this.pending.delete(k);
    const live = new Set([...this.pending.values()].map((m) => m.project_id));
    for (const r of this.db.prepare("SELECT id FROM projects WHERE repo_state IN ('a-initialiser','en-cours') AND status = 'actif'").all() as Array<{ id: string }>) {
      if (live.has(r.id)) continue;
      const p = this.projects.get(r.id)!;
      this.request(p.repo_state === 'en-cours' ? this.set(p, 'a-initialiser', 'La machine qui faisait le premier commit est partie : il attend une autre machine.') : p);
    }
  }

  onResult(uuid: string, msg: RepoInitResult): void {
    const pending = this.pending.get(msg.req_id);
    if (!pending || pending.uuid !== uuid) return;
    this.pending.delete(msg.req_id);
    const p = this.projects.get(pending.project_id);
    if (!p || p.repo_state !== 'en-cours') return;
    const machine = this.hub.runners.get(uuid)?.name ?? uuid;
    if (msg.status === 'initialized') {
      const after = this.set(p, 'pret', `Premier commit ${String(msg.head ?? '').slice(0, 12)} poussé par ${machine}.`);
      this.audit?.record({ actor: null, action: 'projet.depot-initialise', target: { kind: 'projet', id: p.id, label: p.name }, note: `${p.main_branch} créée (${String(msg.head ?? '').slice(0, 12)}) par ${machine}` });
      const sujet = this.cadrage(after);
      this.notes?.notify([p.supervisor_id], {
        kind: 'projet.depot',
        level: 'good',
        title: `Dépôt de ${p.name} initialisé`,
        text: `La branche ${p.main_branch} existe, avec le README, les consignes des agents et la vérification. ${sujet ? 'Le sujet « Cadrer le projet » t’attend sur l’accueil.' : ''}`.trim(),
        project_id: p.id,
        link: sujet ? { screen: 'accueil', sujet_id: sujet } : { screen: 'projet' },
      });
      this.onReady(after);
      return;
    }
    const note =
      msg.status === 'not_empty'
        ? `Le dépôt n’est pas vide (${msg.output.replace(/^le dépôt contient déjà : /, '')}) : rien n’y a été écrit. Vide-le, ou garde-le tel quel.`
        : `Premier commit impossible : ${msg.output.trim().split('\n').slice(-3).join(' ').slice(0, 500)}`;
    this.set(p, 'echec', note);
    this.notes?.notify([p.supervisor_id], { kind: 'projet.depot', level: 'warn', title: `Dépôt de ${p.name} non initialisé`, text: note, project_id: p.id, link: { screen: 'projet' } });
  }

  /** RG_33_19 : premier sujet du projet, confié au superviseur, à cadrer avec la cheffe de projet. */
  private cadrage(p: Project): string | null {
    const u = this.db.prepare("SELECT * FROM users WHERE id = ? AND status = 'actif'").get(p.supervisor_id) as User | undefined;
    if (!u) return null;
    const lead = this.projects.lead(p);
    const s = this.sujets.create(u, {
      project_id: p.id,
      title: 'Cadrer le projet',
      description: `Projet neuf : définir avec ${lead?.name ?? 'la cheffe de projet'} le but, l’architecture, la pile (${STACKS[isStack(p.repo_stack) ? p.repo_stack : 'autre'].label}) et le squelette du code, puis le plan de démarrage. ${p.description}`.trim(),
      priority: 'haute',
    });
    return s.id;
  }

  /** Relance après un échec, ou garde le dépôt tel quel quand il n'était pas vide (RG_33_18). */
  act(u: User, id: string, action: unknown): Project {
    const p = this.projects.writable(id, u);
    if (!this.projects.canManage(p, u)) throw new Problem(403, 'forbidden', 'Seuls le superviseur du projet ou un admin relancent l’initialisation.');
    if (action === 'retry') {
      if (p.repo_state !== 'echec') throw new Problem(409, 'state', 'Rien à relancer : l’initialisation n’a pas échoué.');
      const after = this.set(p, 'a-initialiser', `Relancée par ${u.name}.`);
      this.request(after);
      return this.projects.get(p.id)!;
    }
    if (action === 'keep') {
      if (p.repo_state !== 'echec') throw new Problem(409, 'state', 'Le dépôt n’attend pas de décision.');
      const after = this.set(p, 'pret', `Dépôt gardé tel quel par ${u.name}, sans premier commit du cockpit.`);
      this.onReady(after);
      return after;
    }
    throw new Problem(400, 'invalid', 'Action : « retry » (relancer) ou « keep » (garder le dépôt tel quel).');
  }
}
