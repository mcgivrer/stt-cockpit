import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user','superviseur','admin')),
    password_hash TEXT,
    status TEXT NOT NULL DEFAULT 'actif',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE personas (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE enrollments (
    token_hash TEXT PRIMARY KEY,
    created_by TEXT NOT NULL REFERENCES users(id),
    label TEXT,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE machines (
    uuid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    os TEXT, arch TEXT, version TEXT,
    labels TEXT NOT NULL DEFAULT '[]',
    harnesses TEXT NOT NULL DEFAULT '[]',
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reserved INTEGER NOT NULL DEFAULT 0,
    slots INTEGER NOT NULL DEFAULT 1,
    last_seen INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    persona_id TEXT,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id),
    persona_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    machine_uuid TEXT,
    provider TEXT NOT NULL,
    model TEXT,
    effort TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','done','error','cancelled')),
    session_id TEXT,
    prompt TEXT NOT NULL,
    text TEXT,
    usage TEXT,
    cost_usd REAL,
    wall_ms INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER
  );
  CREATE INDEX runs_status ON runs(status);
  CREATE INDEX runs_day ON runs(created_at);
  CREATE TABLE run_events (
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (run_id, seq)
  );
  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    from_kind TEXT NOT NULL CHECK (from_kind IN ('user','persona','system')),
    from_id TEXT,
    text TEXT NOT NULL,
    run_id TEXT,
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_thread ON messages(thread_id, created_at);
  CREATE TABLE persona_sessions (
    persona_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    provider TEXT NOT NULL,
    session_id TEXT NOT NULL,
    PRIMARY KEY (persona_id, user_id, version, provider)
  );
  `,
  // 2 : une session de CLI vit sur le disque de la machine qui l'a créée. On la note pour y renvoyer les tours suivants.
  `
  ALTER TABLE persona_sessions ADD COLUMN machine_uuid TEXT;
  `,
  // 3 : projets (RG_33) et sujets (RG_36). Les fils se rattachent à un projet, et à un sujet pour le cadrage.
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    repo_url TEXT NOT NULL,
    main_branch TEXT NOT NULL DEFAULT 'main',
    supervisor_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'actif' CHECK (status IN ('actif','archive')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE project_members (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, user_id)
  );
  CREATE TABLE project_personas (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    persona_id TEXT NOT NULL,
    PRIMARY KEY (project_id, persona_id)
  );
  CREATE TABLE sujets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normale' CHECK (priority IN ('haute','normale','basse')),
    assignee_id TEXT NOT NULL REFERENCES users(id),
    created_by TEXT NOT NULL REFERENCES users(id),
    closed_at INTEGER,
    abandoned_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX sujets_project ON sujets(project_id);
  CREATE INDEX sujets_assignee ON sujets(assignee_id);
  CREATE TABLE sujet_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sujet_id TEXT NOT NULL REFERENCES sujets(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    by_id TEXT,
    what TEXT NOT NULL
  );
  ALTER TABLE threads ADD COLUMN project_id TEXT REFERENCES projects(id);
  ALTER TABLE threads ADD COLUMN sujet_id TEXT REFERENCES sujets(id);
  ALTER TABLE threads ADD COLUMN kind TEXT NOT NULL DEFAULT 'direct';
  CREATE INDEX threads_project ON threads(project_id);
  -- Une session de CLI par fil : deux projets, ou un cadrage et un fil privé, ne partagent plus le contexte d'une persona.
  CREATE TABLE persona_sessions_v3 (
    persona_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    thread_id TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL,
    provider TEXT NOT NULL,
    session_id TEXT NOT NULL,
    machine_uuid TEXT,
    PRIMARY KEY (persona_id, user_id, thread_id, version, provider)
  );
  INSERT INTO persona_sessions_v3 (persona_id, user_id, thread_id, version, provider, session_id, machine_uuid)
    SELECT persona_id, user_id, '', version, provider, session_id, machine_uuid FROM persona_sessions;
  DROP TABLE persona_sessions;
  ALTER TABLE persona_sessions_v3 RENAME TO persona_sessions;
  `,
  // 4 : plans de la cheffe de projet, lots et tâches (RG_25, RG_33_11, RG_33_13, RG_36_08).
  `
  CREATE TABLE plans (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL,
    sujet_id TEXT REFERENCES sujets(id) ON DELETE SET NULL,
    run_id TEXT,
    proposed_by TEXT NOT NULL,
    data TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('proposee','validee','refusee','remplacee')),
    decided_by TEXT REFERENCES users(id),
    decided_at INTEGER,
    response_ms INTEGER,
    lot_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX plans_project ON plans(project_id);
  CREATE TABLE lots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('plan','direct')),
    sujet_id TEXT REFERENCES sujets(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX lots_project ON lots(project_id);
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    brief TEXT NOT NULL DEFAULT '',
    acceptance TEXT NOT NULL DEFAULT '[]',
    assignee TEXT NOT NULL,
    effort TEXT NOT NULL,
    deps TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL CHECK (status IN ('a-faire','prete','en-cours','en-revue','terminee','bloquee','echec','annulee')),
    estimate_human_h REAL,
    needs_review INTEGER NOT NULL DEFAULT 0,
    origin TEXT NOT NULL CHECK (origin IN ('plan','direct')),
    thread_id TEXT,
    run_id TEXT,
    report TEXT,
    feedback TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER
  );
  CREATE INDEX tasks_project ON tasks(project_id, status);
  CREATE INDEX tasks_assignee ON tasks(assignee, status);
  ALTER TABLE runs ADD COLUMN task_id TEXT;
  `,
  // 5 : sortie structurée (S2b), worktrees, branches et fusion des tâches (S3, RG_33_05 à 08, RG_33_12).
  `
  ALTER TABLE runs ADD COLUMN output TEXT;
  ALTER TABLE runs ADD COLUMN structured TEXT;
  ALTER TABLE runs ADD COLUMN git TEXT;
  ALTER TABLE tasks ADD COLUMN branch TEXT;
  ALTER TABLE tasks ADD COLUMN wt_key TEXT;
  ALTER TABLE tasks ADD COLUMN wt_machine TEXT;
  ALTER TABLE tasks ADD COLUMN head TEXT;
  ALTER TABLE tasks ADD COLUMN commits INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN files TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE tasks ADD COLUMN merge_state TEXT;
  ALTER TABLE tasks ADD COLUMN merge_note TEXT;
  ALTER TABLE tasks ADD COLUMN review_ok_by TEXT;
  ALTER TABLE tasks ADD COLUMN merged_by TEXT;
  ALTER TABLE tasks ADD COLUMN merged_at INTEGER;
  ALTER TABLE tasks ADD COLUMN resolves TEXT;
  `,
  // 6 : notifications (RG_35) et réponses aux cartes des fils (RG_34_08), lot S4.
  `
  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('info','good','warn','bad')),
    title TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    project_id TEXT,
    link TEXT NOT NULL DEFAULT '{}',
    dedup TEXT,
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE INDEX notifications_user ON notifications(user_id, created_at);
  CREATE UNIQUE INDEX notifications_dedup ON notifications(user_id, dedup) WHERE dedup IS NOT NULL;
  CREATE TABLE card_answers (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    card INTEGER NOT NULL,
    action INTEGER NOT NULL,
    label TEXT NOT NULL,
    by_id TEXT NOT NULL REFERENCES users(id),
    note TEXT,
    at INTEGER NOT NULL,
    PRIMARY KEY (message_id, card)
  );
  `,
  // 7 : description d'un projet (lot W, écran Projets).
  `
  ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT '';
  `,
  // 8 : comptes (lot W) : dernière connexion, liens à usage unique d'invitation et de réinitialisation (RG_29_04, RG_29_05).
  `
  ALTER TABLE users ADD COLUMN last_login_at INTEGER;
  CREATE TABLE account_links (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('invitation','reinit')),
    token_hash TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    role TEXT CHECK (role IS NULL OR role IN ('user','superviseur','admin')),
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE INDEX account_links_email ON account_links(email);
  `,
  // 9 : réglages du cockpit (RG_28_06 : les utilisateurs enrôlent leurs machines) ; rattachement décidé à l'enrôlement.
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  ALTER TABLE enrollments ADD COLUMN owner_id TEXT REFERENCES users(id) ON DELETE SET NULL;
  `,
  // 10 : historique des fiches de personas (RG_30_14) : chaque enregistrement garde la fiche qu'il remplace.
  `
  CREATE TABLE persona_history (
    persona_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    data TEXT NOT NULL,
    replaced_at INTEGER NOT NULL,
    replaced_by TEXT REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX persona_history_id ON persona_history(persona_id, replaced_at);
  `,
  // 11 : consommation (lot W8) : source de l'équivalent coût (RG_26_02, RG_26_03) ; temps humain actif par compte, projet
  // ('' : hors projet) et heure (RG_26_05), ramené au jour local de chacun à la lecture.
  `
  ALTER TABLE runs ADD COLUMN cost_source TEXT;
  CREATE TABLE human_time (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    hour INTEGER NOT NULL,
    ms INTEGER NOT NULL,
    PRIMARY KEY (user_id, project_id, hour)
  );
  `,
  // 12 : releases des runners (lot S5) : versions importées avec leur manifeste signé tel quel ; par machine, canal,
  // épinglage, cible, protocole, version gardée en .prev, état de la mise à jour et version dont elle est revenue.
  `
  CREATE TABLE runner_releases (
    version TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    manifest TEXT NOT NULL,
    signature TEXT NOT NULL,
    protocol INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    promoted_at INTEGER
  );
  ALTER TABLE machines ADD COLUMN channel TEXT NOT NULL DEFAULT 'stable';
  ALTER TABLE machines ADD COLUMN pinned_version TEXT;
  ALTER TABLE machines ADD COLUMN target TEXT;
  ALTER TABLE machines ADD COLUMN protocol INTEGER;
  ALTER TABLE machines ADD COLUMN updates INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE machines ADD COLUMN prev_version TEXT;
  ALTER TABLE machines ADD COLUMN update_state TEXT;
  ALTER TABLE machines ADD COLUMN blocked_version TEXT;
  `,
  // 13 : dossier du runner sur sa machine (~/.stt-cockpit/runners/<nom>), annoncé dans hello : chemin local des projets.
  `
  ALTER TABLE machines ADD COLUMN workdir TEXT;
  `,
  // 14 : ce qu'attend une exécution en file (aucune machine en ligne, aucune qui a le modèle, toutes occupées…).
  `
  ALTER TABLE runs ADD COLUMN waiting TEXT;
  `,
  // 15 : journal d'audit (RG_28_10) : qui a fait quoi, quand, depuis où, sur quoi, avant et après. Nom de l'auteur gardé
  // tel qu'il était (pas de clé étrangère : l'entrée survit au compte). Jamais de secret (voir audit.ts).
  `
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor_id TEXT,
    actor_name TEXT,
    action TEXT NOT NULL,
    target_kind TEXT,
    target_id TEXT,
    target_label TEXT,
    before TEXT,
    after TEXT,
    note TEXT,
    ip TEXT
  );
  CREATE INDEX audit_log_action ON audit_log(action, id);
  CREATE INDEX audit_log_actor ON audit_log(actor_id, id);
  `,
  // 16 : indicateurs restants (RG_26_05, RG_26_09 à RG_26_11). Temps humain imputé aussi au lot au premier plan, et
  // distingué entre actif et revue ('' : aucun lot ; 'plan:<id>' : plan pas encore validé) ; saisie manuelle ; attentes
  // de décision (plan, question d'une persona, revue), avec celles des plans déjà tranchés ; reprises des tâches.
  `
  CREATE TABLE human_time_v16 (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    lot_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'active' CHECK (kind IN ('active','review')),
    hour INTEGER NOT NULL,
    ms INTEGER NOT NULL,
    PRIMARY KEY (user_id, project_id, lot_id, kind, hour)
  );
  INSERT INTO human_time_v16 (user_id, project_id, lot_id, kind, hour, ms) SELECT user_id, project_id, '', 'active', hour, ms FROM human_time;
  DROP TABLE human_time;
  ALTER TABLE human_time_v16 RENAME TO human_time;
  CREATE TABLE human_manual (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    lot_id TEXT NOT NULL DEFAULT '',
    day TEXT NOT NULL,
    ms INTEGER NOT NULL,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX human_manual_day ON human_manual(day);
  CREATE TABLE decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    project_id TEXT NOT NULL,
    lot_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('plan','question','revue')),
    asked_at INTEGER NOT NULL,
    answered_at INTEGER NOT NULL,
    wait_ms INTEGER NOT NULL
  );
  CREATE INDEX decisions_at ON decisions(answered_at);
  INSERT INTO decisions (user_id, project_id, lot_id, kind, asked_at, answered_at, wait_ms)
    SELECT decided_by, project_id, coalesce(lot_id, ''), 'plan', created_at, decided_at, coalesce(response_ms, decided_at - created_at)
    FROM plans WHERE decided_at IS NOT NULL;
  ALTER TABLE tasks ADD COLUMN reworks INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN retries INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN review_asked_at INTEGER;
  `,
  // 17 : second facteur TOTP (RG_29_15) : secret scellé par le coffre (secrets.ts), dernier pas de temps utilisé (un code
  // ne se rejoue pas), codes de secours gardés par leur condensat.
  `
  ALTER TABLE users ADD COLUMN mfa_secret TEXT;
  ALTER TABLE users ADD COLUMN mfa_enabled_at INTEGER;
  ALTER TABLE users ADD COLUMN mfa_last_step INTEGER;
  CREATE TABLE mfa_recovery (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_at INTEGER,
    PRIMARY KEY (user_id, code_hash)
  );
  `,
  // 18 : comptes liés à Google ou GitHub (RG_29_06, RG_29_07, RG_16_06) : identité du fournisseur (sub Google, identifiant
  // numérique GitHub), e-mail vérifié au moment de la liaison. Réglages du SSO dans settings (clé 'sso', secrets scellés).
  `
  CREATE TABLE user_identities (
    provider TEXT NOT NULL CHECK (provider IN ('google','github')),
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER,
    PRIMARY KEY (provider, subject)
  );
  CREATE INDEX user_identities_user ON user_identities(user_id);
  `,
  // 19 : kanban piloté. Lancement des tâches par projet : automatique (dès que les dépendances sont terminées) ou piloté
  // (par la cheffe de projet et les humains). Une tâche au backlog (held) ne part pas d'elle-même, même en automatique.
  `
  ALTER TABLE projects ADD COLUMN launch_mode TEXT NOT NULL DEFAULT 'auto';
  ALTER TABLE tasks ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
  `,
  // 20 : fusion demandée par la cheffe de projet (sa persona), après la revue approuvée de la persona relectrice.
  `
  ALTER TABLE tasks ADD COLUMN merged_by_persona TEXT;
  `,
  // 21 : toute fusion attend l'autorisation du DP (superviseur du projet ou admin). Depuis quand elle l'attend, et
  // l'attente mesurée comme une décision (RG_26_05) : la contrainte des types de décision est reprise avec « fusion ».
  `
  ALTER TABLE tasks ADD COLUMN merge_asked_at INTEGER;
  CREATE TABLE decisions_21 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    project_id TEXT NOT NULL,
    lot_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('plan','question','revue','fusion')),
    asked_at INTEGER NOT NULL,
    answered_at INTEGER NOT NULL,
    wait_ms INTEGER NOT NULL
  );
  INSERT INTO decisions_21 (id, user_id, project_id, lot_id, kind, asked_at, answered_at, wait_ms)
    SELECT id, user_id, project_id, lot_id, kind, asked_at, answered_at, wait_ms FROM decisions;
  DROP TABLE decisions;
  ALTER TABLE decisions_21 RENAME TO decisions;
  CREATE INDEX decisions_at ON decisions(answered_at);
  `,
  // 22 : prompts versionnés. Règles communes (scope « commun ») et prompt de chaque persona (« persona:<id> ») : chaque
  // version garde le texte tel que le CLI l'a reçu, et pourquoi elle existe. Propositions de la cheffe de projet, faites à
  // la demande d'un humain (runs.human) et validées par un admin.
  `
  ALTER TABLE runs ADD COLUMN human INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE prompt_versions (
    scope TEXT NOT NULL,
    version INTEGER NOT NULL,
    role_path TEXT,
    role_override INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL,
    consignes TEXT,
    note TEXT,
    by_user TEXT,
    proposal_id TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (scope, version)
  );
  CREATE TABLE prompt_proposals (
    id TEXT PRIMARY KEY,
    target TEXT NOT NULL,
    part TEXT NOT NULL CHECK (part IN ('regles','role','consignes')),
    text TEXT NOT NULL,
    base TEXT NOT NULL,
    summary TEXT,
    status TEXT NOT NULL CHECK (status IN ('proposee','validee','refusee','remplacee')),
    project_id TEXT,
    thread_id TEXT,
    run_id TEXT,
    proposed_by TEXT,
    requested_by TEXT,
    decided_by TEXT,
    decided_at INTEGER,
    note TEXT,
    version INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX prompt_proposals_status ON prompt_proposals(status, created_at);
  `,
  // 23 : nouveau projet sans dépôt existant (RG_33_16 à RG_33_19). Le dépôt vide fourni reçoit son premier commit d'un
  // runner ; état du dépôt (pret, a-initialiser, en-cours, echec), pile choisie pour les gabarits, dernière note.
  `
  ALTER TABLE projects ADD COLUMN repo_state TEXT NOT NULL DEFAULT 'pret' CHECK (repo_state IN ('pret','a-initialiser','en-cours','echec'));
  ALTER TABLE projects ADD COLUMN repo_stack TEXT;
  ALTER TABLE projects ADD COLUMN repo_note TEXT;
  `,
];

export function openDb(file: string, migrations: string[] = MIGRATIONS): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (current > migrations.length) {
    db.close();
    throw new Error(
      `base de données plus récente que ce serveur (schéma ${current}, ce serveur en connaît ${migrations.length}) : ` +
        'installez une version plus récente, ou restaurez une copie du dossier sauvegardes/',
    );
  }
  // RG_37_12 : une nouvelle version ne touche pas à la base sans en avoir gardé une copie.
  if (file !== ':memory:' && current > 0 && current < migrations.length) backup(db, file, current);
  for (let v = current; v < migrations.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(migrations[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

/**
 * Copie cohérente de la base (VACUUM INTO, valable en WAL) dans `sauvegardes/` à côté d'elle, avant une migration.
 * Garde les `keep` plus récentes.
 */
export function backup(db: Db, file: string, version: number, keep = 5): string {
  const dir = join(dirname(file), 'sauvegardes');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '');
  const out = join(dir, `${basename(file, '.db')}-schema${version}-${stamp}.db`);
  db.exec(`VACUUM INTO '${out.replaceAll("'", "''")}'`);
  const copies = readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t || b.f.localeCompare(a.f));
  for (const { f } of copies.slice(keep)) rmSync(join(dir, f), { force: true });
  return out;
}

export const now = (): number => Date.now();
export const json = (v: unknown): string => JSON.stringify(v);
export const parse = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
