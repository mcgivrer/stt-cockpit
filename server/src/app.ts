import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server as HttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { Audit } from './audit.ts';
import { Mfa } from './mfa.ts';
import { Vault } from './secrets.ts';
import { type Endpoints, type Identity, PROVIDER_NAME, PROVIDERS, type Provider, Sso } from './sso.ts';
import { Auth, type Role, type User, bearer, passwordProblem, requireRole, sha256 } from './auth.ts';
import { Comptes } from './comptes.ts';
import { UsageBoard } from './usage.ts';
import { Cards } from './cards.ts';
import { type Config, loadConfig } from './config.ts';
import { type Db, now, openDb } from './db.ts';
import { Hub } from './hub.ts';
import { Machines } from './machines.ts';
import { Notifications, Presence } from './notifications.ts';
import { isLeadRole, opensNewVersion, type Persona, Personas } from './personas.ts';
import { Prompts } from './prompts.ts';
import { Work } from './plans.ts';
import { type Project, Problem, Projects, Sujets } from './projects.ts';
import { Repos } from './repos.ts';
import { RepoInits } from './repoinit.ts';
import { enrollmentCode, fingerprintOf, type LanInfo, listenLan, showFingerprint } from './lan.ts';
import { PROTOCOL_MIN, PROTOCOL_VERSION, type RunnerToServer } from './protocol.ts';
import { Releases } from './releases.ts';
import { Runs } from './runs.ts';
import { delayText, LoginThrottle } from './throttle.ts';

export interface App {
  fastify: FastifyInstance;
  config: Config;
  db: Db;
  auth: Auth;
  hub: Hub;
  machines: Machines;
  personas: Personas;
  runs: Runs;
  projects: Projects;
  sujets: Sujets;
  work: Work;
  repos: Repos;
  notifications: Notifications;
  /** Lot S5 : releases des runners et déploiement par machine. */
  releases: Releases;
  cards: Cards;
  comptes: Comptes;
  presence: Presence;
  /** Journal d'audit (RG_28_10). */
  audit: Audit;
  /** Consommation et indicateurs (lot W8, lot indicateurs). */
  usage: UsageBoard;
  /** Second facteur TOTP (RG_29_15) et coffre des secrets (RG_29_08). */
  mfa: Mfa;
  vault: Vault;
  /** SSO Google et GitHub (RG_29_06 à RG_29_09). */
  sso: Sso;
  /** Écoute réseau local en cours (lot D), ou null. */
  lan: LanInfo | null;
  /** Démarre l'écoute HTTPS du réseau local (config.lanPort, tlsCert, tlsKey), après `fastify.listen`. */
  listenLan(): Promise<LanInfo>;
  close(): Promise<void>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function buildApp(overrides: Partial<Config> = {}): Promise<App> {
  const config = loadConfig(process.env, overrides);
  const db = openDb(config.dataDir === ':memory:' ? ':memory:' : join(config.dataDir, 'stt.db'));
  const hub = new Hub();
  // RG_29_08 : coffre des secrets gardés en base ; RG_29_15 : second facteur.
  const vault = new Vault(config.dataDir === ':memory:' ? ':memory:' : config.dataDir, config.masterKey);
  const mfa = new Mfa(db, vault);
  const sso = new Sso(db, vault, config.ssoEndpoints as Partial<Endpoints>);
  let closing = false; // vrai pendant close() : les fermetures de sockets ne touchent plus la base
  const auth = new Auth(db, config.sessionHours);
  const machines = new Machines(db, hub, config.enrollmentHours);
  const personas = new Personas(db, config.packDir);
  personas.seedIfEmpty();
  const runs = new Runs(db, hub, machines, personas);
  const projects = new Projects(db, hub, personas);
  projects.allowFileRepos = config.allowFileRepos;
  runs.projects = projects;
  const sujets = new Sujets(db, hub, projects, runs);
  const work = new Work(db, hub, projects, sujets, runs, personas, config.packDir).install();
  // RG_33_16 à RG_33_19 : nouveau projet, premier commit du dépôt vide confié à un runner.
  const repoInits = new RepoInits(db, hub, projects, sujets, config.packDir);
  // RG_33_09 : clones en lecture seule pour l'explorateur ; base en mémoire (tests) : dossier temporaire supprimé à l'arrêt.
  const reposDir = config.dataDir === ':memory:' ? mkdtempSync(join(tmpdir(), 'stt-repos-')) : join(config.dataDir, 'repos');
  const repos = new Repos(reposDir);
  work.repos = repos;
  repoInits.onReady = (p) => {
    void repos.refresh(p).catch(() => undefined);
    work.dispatch();
  };
  // Lot S4 : notifications (RG_35), présence des machines (RG_35_05), cartes des fils (RG_34_07, RG_34_08).
  const notifications = new Notifications(db, hub, projects, personas);
  runs.notes = notifications;
  work.notes = notifications;
  sujets.notes = notifications;
  repoInits.notes = notifications;
  const presence = new Presence(notifications, machines, hub, config.heartbeatSeconds);
  const cards = new Cards(db, hub, runs, projects);
  // RG_30_18 à RG_30_21 : prompts versionnés, proposés par la cheffe de projet, validés par un admin.
  const prompts = new Prompts(db, hub, personas, runs);
  prompts.notes = notifications;
  work.prompts = prompts;
  cards.handlers = { merge: (u, arg) => work.cardMerge(u, arg), prompt: (u, arg) => prompts.cardValidate(u, arg) };
  // Lot W : comptes, invitations, liens de réinitialisation, profil (RG_28_09, RG_28_16, RG_29_04, RG_29_05, RG_29_14).
  const comptes = new Comptes(db, hub, auth);
  const usageBoard = new UsageBoard(db, projects, personas, config.packDir);
  const releases = new Releases(db, hub, machines, notifications, config.packDir, config.runnerReleasesUrl);
  runs.priceOf = (provider, model, usage) => usageBoard.costOf(provider, model, usage);
  work.usage = usageBoard;
  cards.usage = usageBoard;

  const loginThrottle = new LoginThrottle();
  const fastify = Fastify({ logger: process.env.STT_LOG === '1' ? { level: 'info' } : false, bodyLimit: 1_000_000, trustProxy: config.trustProxy });
  fastify.decorateRequest('user', null);
  // Journal d'audit (RG_28_10) : les routes inscrites se déclarent avec audit.route(garde, {...}).
  const audit = new Audit(db, hub);
  audit.attach(fastify);
  work.audit = audit;
  prompts.audit = audit;
  repoInits.audit = audit;

  // CORS : les webviews Tauri n'ont pas la même origine que le serveur. Les jetons voyagent dans l'en-tête Authorization,
  // jamais dans des cookies, donc aucun risque de requête forgée depuis un autre site.
  await fastify.register(cors, {
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin) || config.corsOrigins.includes('*')),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
  await fastify.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });

  const user = requireRole(auth);
  const adminRole = requireRole(auth, 'admin');
  const supervisor = requireRole(auth, 'superviseur');
  // RG_29_15 : quand le réglage l'exige, un admin sans second facteur n'a pas les routes réservées aux admins ; il garde
  // Mon compte pour l'activer.
  const require2fa = () => (db.prepare("SELECT value FROM settings WHERE key = 'require_2fa_admins'").get() as { value: string } | undefined)?.value === '1';
  const admin = async (req: Parameters<typeof adminRole>[0], reply: Parameters<typeof adminRole>[1]) => {
    const r = await adminRole(req, reply);
    if (r) return r;
    if (require2fa() && !mfa.enabled(req.user!.id)) {
      return reply.code(403).send({ error: 'mfa_required', message: 'Le second facteur est obligatoire pour les admins : active-le dans Mon compte.' });
    }
  };

  // États gardés au journal d'audit : des champs choisis, les comptes par leur nom.
  const nameOf = (id: string | null | undefined): string | null =>
    id ? ((db.prepare('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? id) : null;
  const accountOf = (id: string) => (db.prepare('SELECT name, role, status FROM users WHERE id = ?').get(id) as { name: string; role: string; status: string } | undefined) ?? null;
  const accountTarget = (id: string | null | undefined, label?: string | null) => (id ? { kind: 'compte', id, label: label ?? nameOf(id) } : null);
  const machineOf = (uuid: string) => {
    const m = machines.get(uuid);
    return m && { name: m.name, owner: nameOf(m.owner_id), reserved: m.reserved, slots: m.slots, labels: m.labels, channel: m.channel, pinned_version: m.pinned_version };
  };
  const projectOf = (p: Project | null) =>
    p && { name: p.name, description: p.description, repo_url: p.repo_url, main_branch: p.main_branch, status: p.status, launch_mode: p.launch_mode, supervisor: nameOf(p.supervisor_id), members: p.members.map(nameOf), personas: p.personas };
  const personaOf = (id: string) => {
    const p = personas.get(id);
    return p ? { ...p } : null;
  };
  const personaTarget = (id: string) => ({ kind: 'persona', id, label: personas.get(id)?.name ?? id });
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

  // ---- public -------------------------------------------------------------------------------------------------------------
  // Écoute réseau local : son certificat est connu dès le départ, son port une fois l'écoute ouverte.
  const tls = config.tlsCert && config.tlsKey ? { cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) } : null;
  const fingerprint = tls ? fingerprintOf(tls.cert) : null;
  const lan: { info: LanInfo | null; server: HttpsServer | null } = { info: null, server: null };

  fastify.get('/api/v1/info', async () => ({
    name: 'stt-cockpit',
    version: config.version,
    protocol: PROTOCOL_VERSION,
    setup_required: auth.userCount() === 0,
    // RG_01_11, RG_01_13, RG_01_03 : moyens de connexion ouverts, rien d'autre.
    sso: sso.publicView(),
    // L'empreinte annoncée ici n'est qu'une information : le runner se fie à celle de son code d'enrôlement.
    lan: lan.info ? { port: lan.info.port, urls: lan.info.urls, fingerprint: showFingerprint(lan.info.fingerprint) } : null,
  }));

  const setupAudit = audit.route(null, {
    action: 'compte.premier_admin',
    actor: (_q, res) => (res?.user ? { id: res.user.id, name: res.user.name } : null),
    target: (_q, res) => accountTarget(res?.user?.id, res?.user?.name),
    after: (_q, res) => (res?.user ? { ...accountOf(res.user.id), email: res.user.email } : null),
  });
  fastify.post<{ Body: { email: string; name: string; password: string } }>('/api/v1/setup', setupAudit, async (req, reply) => {
    if (auth.userCount() > 0) return reply.code(409).send({ error: 'already_setup', message: 'Le serveur est déjà initialisé.' });
    const b = req.body ?? ({} as never);
    if (!EMAIL.test(b.email ?? '') || !b.name) return reply.code(400).send({ error: 'invalid', message: 'E-mail et nom requis.' });
    const problem = passwordProblem(b.password ?? '');
    if (problem) return reply.code(400).send({ error: 'weak_password', message: problem });
    const u = await auth.createUser({ email: b.email, name: b.name, role: 'admin', password: b.password });
    return reply.code(201).send({ user: u });
  });

  // RG_29_03 : après 5 échecs, un délai croissant, par compte et par adresse IP ; pendant le délai, aucun mot de passe n'est vérifié.
  fastify.post<{ Body: { email: string; password: string } }>('/api/v1/auth/login', async (req, reply) => {
    const b = req.body ?? ({} as never);
    const email = String(b.email ?? '');
    const keys = [`compte:${email.trim().toLowerCase()}`, `ip:${req.ip}`];
    const wait = loginThrottle.wait(keys);
    if (wait > 0) {
      const s = Math.ceil(wait / 1000);
      return reply
        .code(429)
        .header('retry-after', String(s))
        .send({ error: 'too_many_attempts', message: `Trop d'échecs de connexion : réessaie dans ${delayText(wait)}.`, retry_after: s });
    }
    const u = await auth.checkPassword(email, String(b.password ?? ''));
    if (!u) {
      const next = loginThrottle.fail(keys);
      const tail = next > 0 ? ` Trop d'échecs : prochain essai dans ${delayText(next)}.` : '';
      return reply.code(401).send({ error: 'bad_credentials', message: `Identifiants incorrects.${tail}`, retry_after: next > 0 ? Math.ceil(next / 1000) : null });
    }
    // RG_01_03, RG_29_09 : le mot de passe coupé pour les utilisateurs quand un SSO est actif ; les admins le gardent.
    if (u.role !== 'admin' && !sso.config().password_users) {
      return reply.code(403).send({ error: 'password_disabled', message: 'La connexion par mot de passe est réservée aux admins : continue avec Google ou GitHub.' });
    }
    // RG_29_15 : avec un second facteur, le mot de passe ne suffit pas. Le délai n'est remis à zéro qu'une fois le code
    // donné : repasser par le mot de passe ne rouvre pas les essais du code.
    if (mfa.enabled(u.id)) return { mfa_required: true, ...mfa.challenge(u.id, [...keys, `mfa:${u.id}`]) };
    loginThrottle.succeed(keys);
    return { token: auth.openSession(u.id), user: u };
  });
  // RG_29_15 : second temps de la connexion, le code de l'application ou un code de secours.
  fastify.post<{ Body: { mfa_token?: string; code?: string } }>(
    '/api/v1/auth/login/2fa',
    audit.route(null, {
      action: (_q, res) => (res?.mfa_used === 'recovery' ? 'compte.2fa_secours' : null),
      actor: (_q, res) => (res?.user ? { id: res.user.id, name: res.user.name } : null),
      target: (_q, res) => (res?.user ? { kind: 'compte', id: res.user.id, label: res.user.name } : null),
      note: (_q, res) => `connexion avec un code de secours ; ${res?.recovery_left ?? 0} restant(s)`,
    }),
    async (req, reply) => {
      const token = String(req.body?.mfa_token ?? '');
      const c = mfa.pendingChallenge(token);
      if (!c) return reply.code(401).send({ error: 'mfa_expired', message: 'Étape expirée ou trop d’essais : reconnecte-toi avec ton mot de passe.' });
      const wait = loginThrottle.wait(c.keys);
      if (wait > 0) {
        const sec = Math.ceil(wait / 1000);
        return reply.code(429).header('retry-after', String(sec)).send({ error: 'too_many_attempts', message: `Trop d'échecs : réessaie dans ${delayText(wait)}.`, retry_after: sec });
      }
      const used = mfa.verify(c.userId, String(req.body?.code ?? ''));
      if (!used) {
        mfa.failed(token);
        const next = loginThrottle.fail(c.keys);
        const tail = next > 0 ? ` Trop d'échecs : prochain essai dans ${delayText(next)}.` : '';
        return reply.code(401).send({ error: 'bad_code', message: `Code incorrect.${tail}`, retry_after: next > 0 ? Math.ceil(next / 1000) : null });
      }
      mfa.done(token);
      loginThrottle.succeed(c.keys);
      const user = auth.userById(c.userId);
      if (!user) return reply.code(401).send({ error: 'mfa_expired', message: 'Compte introuvable ou suspendu.' });
      return { token: auth.openSession(user.id), user, mfa_used: used, recovery_left: mfa.status(user.id).recovery_left };
    },
  );
  fastify.post('/api/v1/auth/logout', { preHandler: user }, async (req) => {
    const t = bearer(req);
    if (t) auth.logout(t);
    return { ok: true };
  });
  fastify.get('/api/v1/auth/me', { preHandler: user }, async (req) => {
    const u = req.user!;
    const pw = (db.prepare('SELECT password_hash IS NOT NULL AS p FROM users WHERE id = ?').get(u.id) as { p: number }).p === 1;
    return { user: { ...u, mfa: mfa.status(u.id), has_password: pw, identities: sso.identitiesOf(u.id) } };
  });

  // ---- utilisateurs (admin) ---------------------------------------------------------------------------------------------
  fastify.get('/api/v1/users', { preHandler: admin }, async () => ({ users: comptes.list() }));
  // Annuaire des comptes actifs (nom et rôle, sans e-mail) : ce qu'il faut pour choisir les membres d'un projet.
  fastify.get('/api/v1/users/directory', { preHandler: supervisor }, async () => ({
    users: db.prepare("SELECT id, name, role FROM users WHERE status = 'actif' ORDER BY name").all(),
  }));
  fastify.post<{ Body: { email: string; name: string; role: Role; password: string } }>(
    '/api/v1/users',
    audit.route(admin, {
      action: 'compte.cree',
      target: (_q, res) => accountTarget(res?.user?.id, res?.user?.name),
      after: (_q, res) => (res?.user ? { ...accountOf(res.user.id), email: res.user.email } : null),
    }),
    async (req, reply) => {
    const b = req.body ?? ({} as never);
    if (!EMAIL.test(b.email ?? '') || !b.name || !['user', 'superviseur', 'admin'].includes(b.role)) return reply.code(400).send({ error: 'invalid', message: 'E-mail, nom et rôle valides requis.' });
    const problem = passwordProblem(b.password ?? '');
    if (problem) return reply.code(400).send({ error: 'weak_password', message: problem });
    try {
      return reply.code(201).send({ user: await auth.createUser(b) });
    } catch {
      return reply.code(409).send({ error: 'exists', message: 'Cet e-mail est déjà utilisé.' });
    }
  },
  );
  // RG_16_04 : rôle et état d'un compte, inscrits à l'audit.
  fastify.patch<{ Params: { id: string }; Body: { role?: Role; status?: string } }>(
    '/api/v1/users/:id',
    audit.route(admin, {
      action: 'compte.modifie',
      before: (req) => accountOf((req.params as { id: string }).id),
      after: (req) => accountOf((req.params as { id: string }).id),
      target: (req) => accountTarget((req.params as { id: string }).id),
    }),
    async (req) => ({ user: comptes.update(req.user!, req.params.id, req.body ?? {}) }),
  );
  fastify.post<{ Params: { id: string } }>(
    '/api/v1/users/:id/sessions/revoke',
    audit.route(admin, {
      action: 'compte.sessions_fermees',
      target: (req) => accountTarget((req.params as { id: string }).id),
      note: (_q, res) => plural(res?.closed ?? 0, 'session fermée', 'sessions fermées'),
    }),
    async (req) => {
      if (req.params.id === req.user!.id) throw new Problem(400, 'self', 'Pour tes propres sessions, passe par Mon compte.');
      return { closed: comptes.revokeSessions(req.params.id) };
    },
  );
  // RG_29_05 : lien de réinitialisation du mot de passe, transmis par l'admin (pas de SMTP). Le lien n'entre pas au journal.
  fastify.post<{ Params: { id: string } }>(
    '/api/v1/users/:id/reset-link',
    audit.route(admin, {
      action: 'compte.lien_reinit',
      target: (req) => accountTarget((req.params as { id: string }).id),
      note: () => 'lien de réinitialisation créé, valable 72 h',
    }),
    async (req, reply) => reply.code(201).send(comptes.resetLink(req.user!, req.params.id)),
  );
  // RG_29_04, RG_16_02 : invitations, lien à usage unique valable 72 h, inscrites à l'audit.
  const invitationTarget = (l: { id: string; email: string } | null | undefined) => (l ? { kind: 'invitation', id: l.id, label: l.email } : null);
  const invitationOf = (id: string) => {
    const l = comptes.invitations().find((x) => x.id === id);
    return l ? { email: l.email, role: l.role } : null;
  };
  fastify.get('/api/v1/invitations', { preHandler: admin }, async () => ({ invitations: comptes.invitations() }));
  fastify.post<{ Body: { email?: string; role?: string } }>(
    '/api/v1/invitations',
    audit.route(admin, { action: 'invitation.creee', target: (_q, res) => invitationTarget(res?.link), after: (_q, res) => (res?.link ? { email: res.link.email, role: res.link.role } : null) }),
    async (req, reply) => reply.code(201).send(comptes.invite(req.user!, req.body ?? {})),
  );
  fastify.post<{ Params: { id: string } }>(
    '/api/v1/invitations/:id/renew',
    audit.route(admin, { action: 'invitation.renouvelee', target: (_q, res) => invitationTarget(res?.link), note: () => 'nouveau lien, valable 72 h' }),
    async (req) => comptes.renew(req.user!, req.params.id),
  );
  fastify.delete<{ Params: { id: string } }>(
    '/api/v1/invitations/:id',
    audit.route(admin, {
      action: 'invitation.revoquee',
      before: (req) => invitationOf((req.params as { id: string }).id),
      target: (req, _r, before) => ({ kind: 'invitation', id: (req.params as { id: string }).id, label: before?.email ?? null }),
      after: () => null,
    }),
    async (req) => {
      comptes.revoke(req.params.id);
      return { ok: true };
    },
  );
  // Page d'arrivée d'un lien (public) : ce qu'il ouvre, puis son usage (création du compte, ou nouveau mot de passe).
  fastify.get<{ Params: { token: string } }>('/api/v1/links/:token', async (req) => ({ link: comptes.peek(req.params.token) }));
  // Usage d'un lien, inscrit au nom du compte qui s'en sert ; ni le lien ni le mot de passe n'entrent au journal.
  const linkUser = (before: { kind?: string; email?: string } | null, res: { user?: { id: string; name: string } } | null) =>
    res?.user ?? (before?.email ? ((db.prepare('SELECT id, name FROM users WHERE email = ?').get(before.email) as { id: string; name: string } | undefined) ?? null) : null);
  fastify.post<{ Params: { token: string }; Body: { name?: string; password?: string } }>(
    '/api/v1/links/:token',
    audit.route(null, {
      action: (_q, _r, before) => (before?.kind === 'invitation' ? 'invitation.acceptee' : 'compte.mdp_reinitialise'),
      before: (req) => comptes.peek((req.params as { token: string }).token),
      actor: (_q, res, before) => linkUser(before, res),
      target: (_q, res, before) => {
        const u = linkUser(before, res);
        return u ? accountTarget(u.id, u.name) : null;
      },
      note: (_q, _r, before) => (before?.kind === 'invitation' ? `compte créé au rôle ${before.role ?? 'user'}` : 'mot de passe changé par lien, sessions fermées'),
    }),
    async (req) => comptes.use(req.params.token, req.body ?? {}),
  );

  // ---- compte connecté (Mon compte) ------------------------------------------------------------------------------------------------
  // RG_17_21 : profil enregistré, inscrit à l'audit.
  fastify.patch<{ Body: { name?: string } }>(
    '/api/v1/auth/me',
    audit.route(user, {
      action: 'profil.modifie',
      before: (req) => ({ name: req.user!.name }),
      after: (_q, res) => (res?.user ? { name: res.user.name } : null),
      target: (req) => accountTarget(req.user!.id),
    }),
    async (req) => ({ user: comptes.rename(req.user!, String(req.body?.name ?? '')) }),
  );
  fastify.post<{ Body: { current?: string; password?: string } }>(
    '/api/v1/auth/password',
    audit.route(user, {
      action: 'compte.mdp_change',
      target: (req) => accountTarget(req.user!.id),
      note: (_q, res) => `autres sessions fermées : ${res?.closed ?? 0}`,
    }),
    async (req) => ({
      closed: await comptes.changePassword(req.user!, bearer(req)!, String(req.body?.current ?? ''), String(req.body?.password ?? '')),
    }),
  );
  // RG_29_14 : fermer toutes ses autres sessions.
  fastify.post(
    '/api/v1/auth/sessions/close-others',
    audit.route(user, {
      action: 'compte.sessions_fermees',
      target: (req) => accountTarget(req.user!.id),
      note: (_q, res) => `par le compte lui-même : ${plural(res?.closed ?? 0, 'session fermée', 'sessions fermées')}`,
    }),
    async (req) => ({ closed: comptes.revokeSessions(req.user!.id, sha256(bearer(req)!)) }),
  );

  // ---- SSO Google et GitHub (RG_29_06 à RG_29_09, écrans 01 et 16) -----------------------------------------------------------
  const originOf = (req: { protocol: string; headers: Record<string, unknown> }) => config.publicUrl ?? `${req.protocol}://${String(req.headers.host ?? 'localhost')}`;
  const providerOf = (v: unknown): Provider => {
    if (!PROVIDERS.includes(v as Provider)) throw new Problem(404, 'not_found', 'Fournisseur inconnu : google ou github.');
    return v as Provider;
  };
  /**
   * Le compte d'une identité vérifiée : déjà lié ; sinon le compte de cette adresse, lié à cette occasion (RG_17_17,
   * e-mail vérifié par le fournisseur) ; sinon une invitation en cours (RG_29_06) ; sinon la création automatique si
   * elle est active (RG_16_23, RG_16_24) ; sinon refusé.
   */
  async function ssoAccount(i: Identity, ip: string | null): Promise<{ user: User; how: 'lie' | 'liaison' | 'invitation' | 'creation' }> {
    const via = PROVIDER_NAME[i.provider];
    const linked = sso.linkedUser(i);
    const suspended = () => new Problem(403, 'suspended', 'Ce compte est suspendu : vois avec un admin.');
    if (linked) {
      const u = auth.userById(linked);
      if (!u) throw suspended();
      sso.link(u.id, i);
      return { user: u, how: 'lie' };
    }
    const row = db.prepare('SELECT id, status FROM users WHERE email = ?').get(i.email) as { id: string; status: string } | undefined;
    if (row) {
      const u = auth.userById(row.id);
      if (!u) throw suspended();
      sso.link(u.id, i);
      audit.record({ actor: u, action: 'compte.sso_lie', target: { kind: 'compte', id: u.id, label: u.name }, after: { fournisseur: via, email: i.email }, note: `${via} lié à la connexion, e-mail vérifié par ${via}`, ip });
      return { user: u, how: 'liaison' };
    }
    const inv = await comptes.acceptBySso(i.email, i.name);
    if (inv) {
      sso.link(inv.user.id, i);
      audit.record({ actor: inv.user, action: 'invitation.acceptee', target: { kind: 'compte', id: inv.user.id, label: inv.user.name }, note: `compte créé au rôle ${inv.role}, par ${via}`, ip });
      return { user: inv.user, how: 'invitation' };
    }
    const c = sso.config();
    if (c.auto_create) {
      const u = await auth.createUser({ email: i.email, name: i.name.slice(0, 80), role: c.default_role, password: null });
      sso.link(u.id, i);
      audit.record({ actor: u, action: 'compte.cree', target: { kind: 'compte', id: u.id, label: u.name }, after: { name: u.name, role: u.role, email: u.email }, note: `création automatique par ${via} (RG_16_24)`, ip });
      return { user: u, how: 'creation' };
    }
    throw new Problem(403, 'no_account', `Pas de compte pour ${i.email} : demande une invitation à un admin.`);
  }
  // Réglages, vus par l'admin et le journal : jamais un secret, seulement qu'il est défini (et s'il a changé).
  const ssoAudit = () => {
    const c = sso.config(), key = (sealed: string | null) => (sealed ? `définie · ${sha256(sealed).slice(0, 6)}` : 'absente');
    return {
      password_users: c.password_users, auto_create: c.auto_create, default_role: c.default_role,
      google_enabled: c.google.enabled, google_client_id: c.google.client_id, google_cle: key(c.google.secret), google_domains: c.google.domains,
      github_enabled: c.github.enabled, github_client_id: c.github.client_id, github_cle: key(c.github.secret), github_orgs: c.github.orgs,
    };
  };
  fastify.get('/api/v1/settings/sso', { preHandler: admin }, async (req) => ({ sso: sso.view(originOf(req)) }));
  fastify.patch<{ Body: Parameters<Sso['update']>[0] }>(
    '/api/v1/settings/sso',
    audit.route(admin, { action: 'reglages.sso', before: () => ssoAudit(), after: () => ssoAudit(), target: () => ({ kind: 'reglages', id: 'sso', label: 'Connexion : mot de passe et SSO' }) }),
    async (req) => {
      sso.update(req.body ?? {});
      return { sso: sso.view(originOf(req)) };
    },
  );
  // Aller : l'adresse du fournisseur. `test` (admin) : un essai des réglages, sans connexion (RG_16_16).
  fastify.post<{ Params: { provider: string }; Body: { mode?: string } }>('/api/v1/auth/sso/:provider/start', async (req, reply) => {
    const p = providerOf(req.params.provider);
    const mode = req.body?.mode === 'test' ? 'test' : 'login';
    let userId: string | null = null;
    if (mode === 'test') {
      const r = await admin(req, reply);
      if (r) return r;
      userId = req.user!.id;
    }
    return sso.start(p, mode, userId, originOf(req));
  });
  // Retour du fournisseur (navigation du navigateur) : le résultat est gardé contre un code, et le navigateur renvoyé au cockpit.
  fastify.get<{ Params: { provider: string }; Querystring: { code?: string; state?: string; error?: string } }>('/api/v1/auth/sso/:provider/callback', async (req, reply) => {
    const p = providerOf(req.params.provider);
    const st = sso.takeState(p, req.query.state ?? '');
    if (!st) return reply.redirect(`${originOf(req)}/#sso/${sso.keep({ kind: 'error', provider: p, message: 'Retour inattendu ou expiré : recommence la connexion.' })}`);
    const back = (v: Record<string, unknown>) => reply.redirect(`${st.origin}/#sso/${sso.keep({ provider: p, mode: st.mode, ...v })}`);
    if (req.query.error) return back({ kind: 'error', message: req.query.error === 'access_denied' ? 'Connexion annulée chez le fournisseur.' : `Le fournisseur a refusé la connexion (${String(req.query.error).slice(0, 80)}).` });
    try {
      const i = await sso.identity(st, String(req.query.code ?? ''));
      if (st.mode === 'test') {
        sso.markTested(p);
        const by = st.userId ? auth.userById(st.userId) : null;
        audit.record({ actor: by, action: 'reglages.sso_teste', target: { kind: 'reglages', id: 'sso', label: `SSO ${PROVIDER_NAME[p]}` }, note: `connexion testée avec ${i.email}`, ip: req.ip });
        return back({ kind: 'test', email: i.email, name: i.name });
      }
      const { user: u, how } = await ssoAccount(i, req.ip);
      // RG_29_15 : le second facteur s'applique aussi après le SSO.
      if (mfa.enabled(u.id)) return back({ kind: 'mfa', ...mfa.challenge(u.id, [`compte:${u.email}`, `ip:${req.ip}`, `mfa:${u.id}`]) });
      return back({ kind: 'session', how, token: auth.openSession(u.id), user: u });
    } catch (e) {
      if (!(e instanceof Problem)) req.log.error(e);
      return back({ kind: 'error', message: e instanceof Problem ? e.message : 'Échec de la connexion SSO : le fournisseur n’a pas répondu comme prévu.' });
    }
  });
  fastify.post<{ Body: { code?: string } }>('/api/v1/auth/sso/exchange', async (req, reply) => {
    const v = sso.take(String(req.body?.code ?? ''));
    if (!v) return reply.code(410).send({ error: 'sso_expired', message: 'Retour SSO expiré ou déjà utilisé : recommence la connexion.' });
    return v;
  });

  // ---- second facteur (RG_29_15) ---------------------------------------------------------------------------------------------
  // Essais de code d'un compte connecté (désactiver, nouveaux codes de secours) : même délai qu'à la connexion.
  const mfaKeys = (u: { id: string }) => [`mfa:${u.id}`];
  const checkCode = (u: { id: string }, code: unknown): 'totp' | 'recovery' => {
    const keys = mfaKeys(u), wait = loginThrottle.wait(keys);
    if (wait > 0) throw new Problem(429, 'too_many_attempts', `Trop d'échecs : réessaie dans ${delayText(wait)}.`);
    const used = mfa.verify(u.id, String(code ?? ''));
    if (!used) {
      const next = loginThrottle.fail(keys);
      throw new Problem(400, 'bad_code', `Code incorrect.${next > 0 ? ` Trop d'échecs : prochain essai dans ${delayText(next)}.` : ''}`);
    }
    loginThrottle.succeed(keys);
    return used;
  };
  const selfTarget = (req: { user: { id: string; name: string } | null }) => ({ kind: 'compte', id: req.user!.id, label: req.user!.name });
  fastify.get('/api/v1/auth/2fa', { preHandler: user }, async (req) => ({ mfa: mfa.status(req.user!.id), required: req.user!.role === 'admin' && require2fa() }));
  fastify.post('/api/v1/auth/2fa/setup', { preHandler: user }, async (req) => mfa.begin(req.user!));
  fastify.post<{ Body: { code?: string } }>(
    '/api/v1/auth/2fa/enable',
    audit.route(user, { action: 'compte.2fa_active', target: (req) => selfTarget(req), note: () => 'second facteur TOTP activé, 10 codes de secours remis' }),
    async (req) => ({ ...mfa.enable(req.user!, String(req.body?.code ?? '')), mfa: mfa.status(req.user!.id) }),
  );
  fastify.post<{ Body: { password?: string; code?: string } }>(
    '/api/v1/auth/2fa/disable',
    audit.route(user, { action: 'compte.2fa_desactive', target: (req) => selfTarget(req), note: (_q, res) => (res?.used === 'recovery' ? 'avec un code de secours' : null) }),
    async (req) => {
      const u = req.user!;
      if (!mfa.enabled(u.id)) throw new Problem(409, 'mfa_disabled', 'Le second facteur n’est pas actif.');
      if (u.role === 'admin' && require2fa()) throw new Problem(409, 'mfa_required', 'Le second facteur est obligatoire pour les admins : il ne se désactive pas tant que le réglage l’exige.');
      if (!(await auth.checkPassword(u.email, String(req.body?.password ?? '')))) throw new Problem(400, 'bad_password', 'Mot de passe incorrect.');
      const used = checkCode(u, req.body?.code);
      mfa.clear(u.id);
      return { mfa: mfa.status(u.id), used };
    },
  );
  fastify.post<{ Body: { code?: string } }>(
    '/api/v1/auth/2fa/recovery',
    audit.route(user, { action: 'compte.2fa_codes', target: (req) => selfTarget(req), note: () => '10 nouveaux codes de secours ; les anciens ne servent plus' }),
    async (req) => {
      const u = req.user!;
      if (!mfa.enabled(u.id)) throw new Problem(409, 'mfa_disabled', 'Le second facteur n’est pas actif.');
      checkCode(u, req.body?.code);
      return { recovery_codes: mfa.newRecovery(u.id), mfa: mfa.status(u.id) };
    },
  );
  // Appareil perdu : un admin retire le second facteur d'un autre compte, qui le remet en place à sa prochaine connexion.
  fastify.post<{ Params: { id: string } }>(
    '/api/v1/users/:id/2fa/reset',
    audit.route(admin, { action: 'compte.2fa_reinit', target: (req) => accountTarget((req.params as { id: string }).id), note: () => 'second facteur retiré par un admin' }),
    async (req) => {
      const id = req.params.id;
      if (id === req.user!.id) throw new Problem(400, 'self', 'Pour ton propre second facteur, passe par Mon compte.');
      if (!auth.userById(id) && !db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) throw new Problem(404, 'not_found', 'Compte introuvable.');
      if (!mfa.enabled(id)) throw new Problem(409, 'mfa_disabled', 'Ce compte n’a pas de second facteur.');
      mfa.clear(id);
      return { ok: true };
    },
  );

  // ---- personas -------------------------------------------------------------------------------------------------------------
  fastify.get<{ Querystring: { archived?: string } }>('/api/v1/personas', { preHandler: user }, async (req) => ({ personas: personas.list(req.query.archived === '1') }));
  // Lot W7 : modèles de rôle, prompts et réserve de prénoms de l'éditeur ; prompt assemblé d'une fiche en cours d'édition.
  fastify.get('/api/v1/personas/catalog', { preHandler: admin }, async () => personas.catalog());
  fastify.post<{ Body: Persona }>('/api/v1/personas/preview', { preHandler: admin }, async (req) => {
    const p = { ...(req.body ?? {}) } as Persona;
    delete (p as { status?: string }).status;
    const cur = typeof p.id === 'string' ? personas.get(p.id) : null;
    p.version = cur?.version ?? 1;
    const problems = personas.check(p);
    if (!problems.length) problems.push(...personas.checkAmong(p));
    // Version qu'aurait la fiche enregistrée telle quelle : la suivante si ce que reçoit le CLI change (RG_30_14).
    const version = cur ? cur.version + (opensNewVersion(cur, p) ? 1 : 0) : 1;
    return { problems, prompt: problems.some((x) => x.startsWith('prompt')) ? '' : personas.systemPrompt(p), version };
  });
  fastify.get<{ Querystring: { archived?: string } }>(
    '/api/v1/personas/export',
    audit.route(admin, {
      action: 'personas.exportees',
      note: (req) => ((req.query as { archived?: string }).archived === '1' ? 'export YAML, archivées comprises' : 'export YAML des fiches actives'),
    }),
    async (req, reply) =>
      reply.type('application/yaml; charset=utf-8').send(personas.exportYaml(req.query.archived === '1')),
  );
  const importNote = (rows: { kind: string; name: string }[] = []) => {
    const n = (k: string) => rows.filter((r) => r.kind === k).length;
    return `${plural(n('ajout'), 'ajout', 'ajouts')}, ${plural(n('modification'), 'modification', 'modifications')} : ${rows
      .filter((r) => r.kind !== 'erreur')
      .map((r) => r.name)
      .join(', ')}`;
  };
  fastify.post<{ Body: { yaml?: string; apply?: boolean } }>(
    '/api/v1/personas/import',
    audit.route(admin, { action: (_q, res) => (res?.applied ? 'personas.importees' : null), note: (_q, res) => importNote(res?.rows) }),
    async (req, reply) => {
    if (typeof req.body?.yaml !== 'string' || !req.body.yaml.trim()) return reply.code(400).send({ error: 'invalid', message: 'Colle au moins une fiche.' });
    if (req.body.yaml.length > 512_000) return reply.code(413).send({ error: 'too_large', message: 'Import limité à 500 Ko.' });
    const r = personas.importYaml(req.body.yaml, !!req.body.apply, req.user!.id);
    if ('fatal' in r) return reply.code(400).send({ error: 'invalid', message: r.fatal });
    if (r.applied) for (const row of r.rows) hub.broadcast({ type: 'persona.updated', persona: personas.get(row.id) });
    return r;
  },
  );
  fastify.post<{ Body: { mode?: string } }>(
    '/api/v1/personas/restore',
    audit.route(admin, {
      action: 'personas.par_defaut',
      note: (req, res) =>
        `${(req.body as { mode?: string })?.mode === 'replace' ? 'tout remplacer' : 'ajouter les manquantes'} : ` +
        [['ajoutées', res?.added], ['remplacées', res?.replaced], ['archivées', res?.archived], ['occupées, laissées', res?.busy]]
          .filter(([, l]) => (l as string[] | undefined)?.length)
          .map(([k, l]) => `${k} ${(l as string[]).join(', ')}`)
          .join(' ; '),
    }),
    async (req, reply) => {
    const mode = req.body?.mode;
    if (mode !== 'add' && mode !== 'replace') return reply.code(400).send({ error: 'invalid', message: 'Mode : add ou replace.' });
    const r = personas.restoreDefaults(mode, req.user!.id);
    for (const id of [...r.added, ...r.replaced, ...r.archived]) hub.broadcast({ type: 'persona.updated', persona: personas.get(id) });
    return r;
  },
  );
  // ---- prompts versionnés (RG_30_18 à RG_30_21) : propositions de la cheffe de projet, versions, rétablissement ------------------
  fastify.get('/api/v1/prompts', { preHandler: admin }, async () => {
    const common = personas.common();
    return {
      common: { version: common.version, text: common.text },
      personas: personas.list().map((p) => ({ id: p.id, name: p.name, role: p.role, version: p.version, own_role: !!p.prompt_text, role_text: personas.roleText(p), consignes: p.consignes ?? null })),
      proposals: prompts.proposals(),
    };
  });
  fastify.post<{ Params: { id: string }; Body: { action?: string; note?: string } }>('/api/v1/prompts/proposals/:id', { preHandler: admin }, async (req) => ({
    proposal: prompts.decide(req.user!, req.params.id, String(req.body?.action ?? 'validate'), String(req.body?.note ?? '')),
  }));
  fastify.get<{ Params: { target: string } }>('/api/v1/prompts/:target/versions', { preHandler: admin }, async (req) => prompts.versions(req.user!, req.params.target));
  fastify.post<{ Params: { target: string; version: string } }>('/api/v1/prompts/:target/versions/:version/restore', { preHandler: admin }, async (req) => {
    const v = Number(req.params.version);
    if (!Number.isInteger(v) || v < 0) throw new Problem(400, 'invalid', 'Numéro de version invalide.');
    return prompts.restore(req.user!, req.params.target, v);
  });
  fastify.get<{ Params: { id: string } }>('/api/v1/personas/:id/history', { preHandler: admin }, async (req, reply) => {
    if (!personas.get(req.params.id)) return reply.code(404).send({ error: 'not_found', message: 'Persona inconnue.' });
    return { history: personas.history(req.params.id) };
  });
  fastify.post<{ Body: Persona }>(
    '/api/v1/personas',
    audit.route(admin, { action: 'persona.creee', target: (_q, res) => (res?.persona ? personaTarget(res.persona.id) : null), after: (_q, res) => (res?.persona ? personaOf(res.persona.id) : null) }),
    async (req, reply) => {
    const p = { ...(req.body ?? {}) } as Persona;
    delete (p as { status?: string }).status;
    if (typeof p.id === 'string' && personas.get(p.id)) return reply.code(409).send({ error: 'exists', message: 'Cet identifiant est déjà pris.' });
    p.version = 1;
    const problems = personas.check(p);
    if (!problems.length) problems.push(...personas.checkAmong(p));
    if (problems.length) return reply.code(400).send({ error: 'invalid', message: problems.join(' ; ') });
    const saved = personas.commit(p, req.user!.id);
    hub.broadcast({ type: 'persona.updated', persona: personas.get(saved.id) });
    return reply.code(201).send({ persona: personas.get(saved.id) });
  },
  );
  const pid = (req: { params: unknown }) => (req.params as { id: string }).id;
  fastify.put<{ Params: { id: string }; Body: Persona }>(
    '/api/v1/personas/:id',
    audit.route(admin, { action: 'persona.modifiee', before: (req) => personaOf(pid(req)), after: (req) => personaOf(pid(req)), target: (req) => personaTarget(pid(req)) }),
    async (req, reply) => {
    const cur = personas.get(req.params.id);
    if (!cur) return reply.code(404).send({ error: 'not_found', message: 'Persona inconnue.' });
    const next = { ...req.body, id: cur.id } as Persona;
    delete (next as { status?: string }).status; // l'état (active/archived) se change par /archive et /restore
    next.version = cur.version; // la version suit ce que reçoit le CLI (RG_30_14), pas le client
    const problems = personas.check(next);
    if (!problems.length) problems.push(...personas.checkAmong(next));
    if (cur.status === 'active' && isLeadRole(cur.role) && !isLeadRole(next.role) && personas.leads().length < 2) problems.push('role : la seule cheffe de projet active garde son rôle (RG_30_13)');
    if (problems.length) return reply.code(400).send({ error: 'invalid', message: problems.join(' ; ') });
    personas.commit(next, req.user!.id);
    hub.broadcast({ type: 'persona.updated', persona: personas.get(cur.id) });
    return { persona: personas.get(cur.id) };
  },
  );
  fastify.post<{ Params: { id: string; action: string } }>(
    '/api/v1/personas/:id/:action',
    audit.route(admin, {
      action: (req) => ({ archive: 'persona.archivee', restore: 'persona.restauree' })[(req.params as { action: string }).action] ?? null,
      target: (req) => personaTarget(pid(req)),
    }),
    async (req, reply) => {
    const p = personas.get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'not_found', message: 'Persona inconnue.' });
    if (req.params.action === 'archive') {
      // RG_30_13 : une cheffe de projet active reste ; RG_30_15 : l'archivage attend la fin des exécutions de la persona.
      if (p.status === 'active' && isLeadRole(p.role) && personas.leads().length < 2) return reply.code(409).send({ error: 'last_lead', message: `${p.name} est la seule cheffe de projet active : active une autre cheffe de projet avant de l’archiver.` });
      const n = personas.busy(p.id);
      if (n) return reply.code(409).send({ error: 'busy', message: `${p.name} a ${n} exécution${n > 1 ? 's' : ''} en file ou en cours : l’archivage attend la fin.` });
      personas.setStatus(p.id, 'archived');
    } else if (req.params.action === 'restore') {
      personas.setStatus(p.id, 'active');
    } else return reply.code(404).send({ error: 'not_found', message: 'Action inconnue.' });
    hub.broadcast({ type: 'persona.updated', persona: personas.get(p.id) });
    return { persona: personas.get(p.id) };
  },
  );

  // ---- machines ---------------------------------------------------------------------------------------------------------------
  fastify.get('/api/v1/machines', { preHandler: user }, async () => ({ machines: machines.list() }));
  // Réglages du cockpit : RG_28_06, les utilisateurs enrôlent eux-mêmes leurs machines, rattachées à eux.
  const setting = (key: string, fallback: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? fallback;
  const settingsView = () => ({ user_enroll: setting('user_enroll', '0') === '1', require_2fa_admins: setting('require_2fa_admins', '0') === '1' });
  fastify.get('/api/v1/settings', { preHandler: user }, async () => ({ settings: settingsView() }));
  fastify.patch<{ Body: { user_enroll?: boolean; require_2fa_admins?: boolean } }>(
    '/api/v1/settings',
    audit.route(admin, { action: 'reglages.modifies', before: () => settingsView(), after: () => settingsView(), target: () => ({ kind: 'reglages', id: null, label: 'Réglages du cockpit' }) }),
    async (req) => {
    if (req.body?.user_enroll !== undefined) {
      if (typeof req.body.user_enroll !== 'boolean') throw new Problem(400, 'invalid', 'user_enroll : vrai ou faux.');
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('user_enroll', req.body.user_enroll ? '1' : '0');
    }
    // RG_29_15 : exiger le second facteur des admins ; celui qui l'exige l'a lui-même, pour ne pas se fermer la porte.
    if (req.body?.require_2fa_admins !== undefined) {
      if (typeof req.body.require_2fa_admins !== 'boolean') throw new Problem(400, 'invalid', 'require_2fa_admins : vrai ou faux.');
      if (req.body.require_2fa_admins && !mfa.enabled(req.user!.id)) throw new Problem(409, 'mfa_required', 'Active d’abord ton propre second facteur (Mon compte) avant de l’exiger des admins.');
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('require_2fa_admins', req.body.require_2fa_admins ? '1' : '0');
    }
    return { settings: settingsView() };
  },
  );
  const mid = (req: { params: unknown }) => (req.params as { uuid: string }).uuid;
  const machineTarget = (uuid: string) => ({ kind: 'machine', id: uuid, label: machines.get(uuid)?.name ?? null });
  // Un admin enrôle une machine, partagée ou rattachée à un compte ; un utilisateur, si un admin l'autorise, la sienne seulement.
  fastify.post<{ Body: { label?: string; owner_id?: string | null } }>(
    '/api/v1/machines/enrollments',
    audit.route(user, {
      action: 'machine.code_enrolement',
      target: (req) => ({ kind: 'machine', id: null, label: (req.body as { label?: string } | null)?.label || null }),
      note: (_q, res) => `code valable jusqu’au ${new Date(res?.expires_at ?? 0).toISOString().slice(0, 16).replace('T', ' ')} UTC${res?.owner_id ? `, rattachée à ${nameOf(res.owner_id)}` : ', partagée'}`,
    }),
    async (req, reply) => {
    const u = req.user!;
    if (u.role !== 'admin' && !settingsView().user_enroll) throw new Problem(403, 'forbidden', 'Seul un admin enrôle une machine ; il peut autoriser chacun à enrôler les siennes.');
    const owner = u.role === 'admin' ? (req.body?.owner_id ?? null) : u.id;
    const e = machines.createEnrollment(u.id, req.body?.label ?? null, owner);
    // Lot D : le code porte l'empreinte du certificat ; le runner l'épingle. Sans écoute réseau local, le jeton seul.
    return reply.code(201).send({
      ...e,
      code: enrollmentCode(e.token, fingerprint),
      fingerprint: fingerprint ? showFingerprint(fingerprint) : null,
      urls: lan.info?.urls ?? [],
    });
  },
  );
  fastify.patch<{ Params: { uuid: string }; Body: { name?: string; owner_id?: string | null; reserved?: boolean; slots?: number; labels?: string[] } }>(
    '/api/v1/machines/:uuid',
    audit.route(admin, { action: 'machine.modifiee', before: (req) => machineOf(mid(req)), after: (req) => machineOf(mid(req)), target: (req) => machineTarget(mid(req)) }),
    async (req, reply) => {
      const m = machines.update(req.params.uuid, req.body ?? {});
      if (!m) return reply.code(404).send({ error: 'not_found', message: 'Machine inconnue.' });
      hub.broadcast({ type: 'machine.updated', machine: m });
      runs.drainQueue();
      return { machine: m };
    },
  );
  fastify.delete<{ Params: { uuid: string } }>(
    '/api/v1/machines/:uuid',
    audit.route(admin, {
      action: 'machine.revoquee',
      before: (req) => machineOf(mid(req)),
      after: () => null,
      target: (req, _r, before) => ({ kind: 'machine', id: mid(req), label: before?.name ?? null }),
    }),
    async (req, reply) => {
      if (!machines.revoke(req.params.uuid)) return reply.code(404).send({ error: 'not_found', message: 'Machine inconnue.' });
      hub.broadcast({ type: 'machine.removed', uuid: req.params.uuid });
      return { ok: true };
    },
  );

  // Erreurs métier (projets, sujets) : code HTTP et message tels quels.
  // Un POST sans corps (ouvrir un cadrage, annuler) peut arriver avec un content-type JSON : corps vide = objet vide.
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    if (!String(body).trim()) return done(null, {});
    try {
      done(null, JSON.parse(String(body)));
    } catch {
      done(Object.assign(new Error('JSON invalide.'), { statusCode: 400 }), undefined);
    }
  });
  fastify.setErrorHandler((err: Error & { validation?: unknown; statusCode?: number }, _req, reply) => {
    if (err instanceof Problem) return reply.code(err.status).send({ error: err.code, message: err.message });
    if (err.validation) return reply.code(400).send({ error: 'invalid', message: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'invalid', message: err.message });
    fastify.log.error(err);
    return reply.code(500).send({ error: 'internal', message: 'Erreur interne du serveur.' });
  });

  // ---- projets (RG_33) -------------------------------------------------------------------------------------------------------
  fastify.get('/api/v1/projects', { preHandler: user }, async (req) => ({ projects: projects.list(req.user!) }));
  const prid = (req: { params: unknown }) => (req.params as { id: string }).id;
  const projectTarget = (id: string, label?: string | null) => ({ kind: 'projet', id, label: label ?? projects.get(id)?.name ?? id });
  fastify.post<{ Body: Record<string, unknown> }>(
    '/api/v1/projects',
    audit.route(user, {
      action: 'projet.cree',
      target: (_q, res) => (res?.project ? projectTarget(res.project.id, res.project.name) : null),
      after: (_q, res) => (res?.project ? projectOf(projects.get(res.project.id)) : null),
    }),
    async (req, reply) => {
      const p = projects.create(req.user!, (req.body ?? {}) as never);
      repoInits.request(p); // nouveau dépôt : le premier commit part tout de suite si une machine le peut
      return reply.code(201).send({ project: projects.get(p.id) });
    },
  );
  // RG_33_18 : après un échec du premier commit, relancer, ou garder le dépôt tel quel s'il n'était pas vide.
  fastify.post<{ Params: { id: string }; Body: { action?: string } }>(
    '/api/v1/projects/:id/repo/init',
    audit.route(user, {
      action: (req) => ((req.body as { action?: string } | undefined)?.action === 'keep' ? 'projet.depot-garde' : 'projet.depot-relance'),
      target: (req) => projectTarget(prid(req)),
    }),
    async (req) => ({ project: repoInits.act(req.user!, req.params.id, req.body?.action) }),
  );
  fastify.get<{ Params: { id: string } }>('/api/v1/projects/:id', { preHandler: user }, async (req, reply) => {
    const p = projects.get(req.params.id);
    if (!p || !projects.canSee(p, req.user!)) return reply.code(404).send({ error: 'not_found', message: 'Projet introuvable.' });
    // Noms des comptes et fiches de l'équipe : de quoi afficher le projet sans droit admin sur /users.
    const people = db.prepare(`SELECT id, name, role FROM users WHERE id IN (${[p.supervisor_id, ...p.members].map(() => '?').join(',')})`).all(p.supervisor_id, ...p.members);
    return { project: p, people, team: projects.team(p), lead: projects.lead(p)?.id ?? null };
  });
  // RG_03_21 : archivage et restauration ; RG_04_13 : tout changement d'équipe (superviseur, membres, personas).
  fastify.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/v1/projects/:id',
    audit.route(user, {
      action: (_q, res, before) =>
        before?.status !== res?.project?.status ? (res?.project?.status === 'archive' ? 'projet.archive' : 'projet.restaure') : 'projet.modifie',
      before: (req) => projectOf(projects.get(prid(req))),
      after: (req) => projectOf(projects.get(prid(req))),
      target: (req) => projectTarget(prid(req)),
    }),
    async (req) => {
      const project = projects.update(req.user!, req.params.id, (req.body ?? {}) as never);
      work.dispatch(); // un projet restauré reprend ses tâches
      return { project };
    },
  );
  // RG_03_23 : suppression définitive, inscrite à l'audit avec l'état du projet.
  fastify.delete<{ Params: { id: string } }>(
    '/api/v1/projects/:id',
    audit.route(user, {
      action: 'projet.supprime',
      before: (req) => projectOf(projects.get(prid(req))),
      after: () => null,
      target: (req, _r, before) => projectTarget(prid(req), before?.name),
    }),
    async (req) => {
      projects.remove(req.user!, req.params.id);
      return { ok: true };
    },
  );
  fastify.get<{ Params: { id: string } }>('/api/v1/projects/:id/threads', { preHandler: user }, async (req, reply) => {
    const p = projects.get(req.params.id);
    if (!p || !projects.canSee(p, req.user!)) return reply.code(404).send({ error: 'not_found', message: 'Projet introuvable.' });
    return { threads: runs.projectThreads(p.id, req.user!).map((t) => runs.threadSummary(t)) };
  });
  // Ouvre (ou retrouve) le fil privé du compte avec une persona de l'équipe, ou le fil de réunion du projet.
  fastify.post<{ Params: { id: string }; Body: { persona_id?: string; kind?: string } }>('/api/v1/projects/:id/threads', { preHandler: user }, async (req, reply) => {
    const p = projects.writable(req.params.id, req.user!);
    if (req.body?.kind === 'reunion') {
      const existing = runs.projectThreads(p.id, { id: '', role: 'admin' }).find((t) => t.kind === 'reunion');
      return reply.code(existing ? 200 : 201).send({ thread: existing ?? runs.createThread(req.user!.id, null, `Réunion · ${p.name}`, { project_id: p.id, kind: 'reunion' }) });
    }
    const pid = String(req.body?.persona_id ?? '');
    if (!p.personas.includes(pid) || !projects.team(p).some((x) => x.id === pid)) {
      return reply.code(400).send({ error: 'invalid', message: 'Cette persona ne fait pas partie de l’équipe active du projet.' });
    }
    const existing = runs.projectThreads(p.id, req.user!).find((t) => t.kind === 'direct' && t.user_id === req.user!.id && t.persona_id === pid);
    return reply.code(existing ? 200 : 201).send({ thread: existing ?? runs.createThread(req.user!.id, pid, `Fil privé · ${personas.get(pid)!.name}`, { project_id: p.id, kind: 'direct' }) });
  });

  // ---- plans, lots et tâches (lot S2) -----------------------------------------------------------------------------------------
  fastify.get<{ Params: { id: string } }>('/api/v1/projects/:id/tasks', { preHandler: user }, async (req) => work.kanban(req.user!, req.params.id));
  fastify.get<{ Params: { id: string } }>('/api/v1/projects/:id/plans', { preHandler: user }, async (req) => ({ plans: work.plansOf(req.user!, req.params.id) }));
  fastify.get<{ Params: { id: string } }>('/api/v1/plans/:id', { preHandler: user }, async (req) => ({ plan: work.getPlan(req.user!, req.params.id) }));
  fastify.post<{ Params: { id: string }; Body: { action?: string; plan?: never } }>('/api/v1/plans/:id/decision', { preHandler: user }, async (req) => ({
    plan: work.decide(req.user!, req.params.id, req.body ?? {}),
  }));
  fastify.get<{ Params: { id: string } }>('/api/v1/tasks/:id', { preHandler: user }, async (req) => ({ task: work.getTask(req.user!, req.params.id) }));
  fastify.post<{ Params: { id: string }; Body: { assignee?: string } }>('/api/v1/tasks/:id/retry', { preHandler: user }, async (req) => ({
    task: work.retry(req.user!, req.params.id, req.body ?? {}),
  }));
  fastify.post<{ Params: { id: string } }>('/api/v1/tasks/:id/cancel', { preHandler: user }, async (req) => ({ task: work.cancel(req.user!, req.params.id) }));
  fastify.post<{ Params: { id: string } }>('/api/v1/tasks/:id/close', { preHandler: user }, async (req) => ({ task: work.close(req.user!, req.params.id) }));
  // Kanban : glisser une tâche vers une colonne (en-cours, a-faire, annulee, terminee).
  fastify.post<{ Params: { id: string }; Body: { to?: string } }>('/api/v1/tasks/:id/move', { preHandler: user }, async (req) =>
    work.move(req.user!, req.params.id, String(req.body?.to ?? '')),
  );
  // RG_33_12 : validation humaine de la revue ; RG_25_08 : reprise demandée par un humain ; RG_33_07 : fusion par le superviseur ou un admin.
  fastify.post<{ Params: { id: string }; Body: { action?: string; note?: string } }>('/api/v1/tasks/:id/review', { preHandler: user }, async (req) => {
    const action = req.body?.action ?? 'validate';
    if (action === 'rework') return { task: work.rework(req.user!, req.params.id, String(req.body?.note ?? '')) };
    if (action !== 'validate') throw new Problem(400, 'invalid', 'Action : validate ou rework.');
    return { task: work.validateReview(req.user!, req.params.id) };
  });
  // RG_33_14 : toute fusion attend le DP ; son geste l'autorise (action par défaut), ou la refuse avec une raison.
  fastify.post<{ Params: { id: string }; Body: { action?: string; note?: string } }>('/api/v1/tasks/:id/merge', { preHandler: user }, async (req) => {
    const action = req.body?.action ?? 'authorize';
    if (action === 'refuse') return { task: work.refuseMerge(req.user!, req.params.id, String(req.body?.note ?? '')) };
    if (action !== 'authorize') throw new Problem(400, 'invalid', 'Action : authorize ou refuse.');
    return { task: work.merge(req.user!, req.params.id) };
  });
  fastify.get<{ Params: { id: string } }>('/api/v1/tasks/:id/diff', { preHandler: user }, async (req) => {
    const t = work.getTask(req.user!, req.params.id);
    if (!t.branch) throw new Problem(404, 'not_found', 'Cette tâche n’a pas de branche.');
    const p = projects.get(t.project_id)!;
    return { branch: t.branch, main_branch: p.main_branch, ...(await repos.diff(p, t.branch)) };
  });

  // ---- explorateur du dépôt (RG_33_09, RG_34_06) ------------------------------------------------------------------------------
  const visible = (id: string, u: { id: string; role: string }) => {
    const p = projects.get(id);
    if (!p || !projects.canSee(p, u as never)) throw new Problem(404, 'not_found', 'Projet introuvable.');
    if (p.repo_state !== 'pret') throw new Problem(409, 'repo_not_ready', 'Le dépôt attend son premier commit : rien à explorer pour l’instant.');
    return p;
  };
  fastify.get<{ Params: { id: string } }>('/api/v1/projects/:id/repo/branches', { preHandler: user }, async (req) => ({ branches: await repos.branches(visible(req.params.id, req.user!)) }));
  fastify.get<{ Params: { id: string }; Querystring: { ref?: string; path?: string } }>('/api/v1/projects/:id/repo/tree', { preHandler: user }, async (req) =>
    repos.tree(visible(req.params.id, req.user!), req.query.ref, req.query.path),
  );
  fastify.get<{ Params: { id: string }; Querystring: { ref?: string; path?: string } }>('/api/v1/projects/:id/repo/file', { preHandler: user }, async (req) =>
    repos.file(visible(req.params.id, req.user!), req.query.ref, req.query.path),
  );
  fastify.get<{ Params: { id: string }; Querystring: { ref?: string; ahead?: string; since?: string; limit?: string } }>(
    '/api/v1/projects/:id/repo/commits',
    { preHandler: user },
    async (req) => ({
      commits: await repos.log(visible(req.params.id, req.user!), {
        ref: req.query.ref || undefined,
        ahead: req.query.ahead === '1',
        since: req.query.since ? Number(req.query.since) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      }),
    }),
  );
  // Diff d'une branche depuis son départ de la branche principale (explorateur), comme celui d'une tâche.
  fastify.get<{ Params: { id: string }; Querystring: { ref?: string } }>('/api/v1/projects/:id/repo/diff', { preHandler: user }, async (req) => {
    const p = visible(req.params.id, req.user!);
    if (!req.query.ref) throw new Problem(400, 'invalid', 'Branche attendue (ref).');
    return { branch: req.query.ref, main_branch: p.main_branch, ...(await repos.diff(p, req.query.ref)) };
  });

  // ---- sujets (RG_36) --------------------------------------------------------------------------------------------------------
  fastify.get<{ Querystring: { project?: string; assignee?: string; state?: string; q?: string } }>('/api/v1/sujets', { preHandler: user }, async (req) => ({
    sujets: sujets.list(req.user!, req.query),
  }));
  fastify.post<{ Body: Record<string, string> }>('/api/v1/sujets', { preHandler: user }, async (req, reply) => {
    return reply.code(201).send({ sujet: sujets.create(req.user!, req.body ?? {}) });
  });
  fastify.get<{ Params: { id: string } }>('/api/v1/sujets/:id', { preHandler: user }, async (req) => ({
    sujet: sujets.get(req.user!, req.params.id),
    history: sujets.history(req.user!, req.params.id),
  }));
  fastify.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/v1/sujets/:id', { preHandler: user }, async (req) => ({
    sujet: sujets.update(req.user!, req.params.id, (req.body ?? {}) as never),
  }));
  fastify.post<{ Params: { id: string } }>('/api/v1/sujets/:id/cadrage', { preHandler: user }, async (req, reply) => {
    const res = sujets.cadrage(req.user!, req.params.id);
    return reply.code(res.started ? 201 : 200).send(res);
  });

  // ---- fils, messages, exécutions ------------------------------------------------------------------------------------------
  const readable = (id: string, u: { id: string; role: string }) => {
    const t = runs.threadOf(id);
    return t && runs.canRead(t, u) ? t : null;
  };
  fastify.get('/api/v1/threads', { preHandler: user }, async (req) => ({ threads: runs.listThreads(req.user!.id, false) }));
  fastify.post<{ Body: { persona_id?: string | null; title?: string } }>('/api/v1/threads', { preHandler: user }, async (req, reply) => {
    const pid = req.body?.persona_id ?? null;
    if (pid && !personas.get(pid)) return reply.code(400).send({ error: 'invalid', message: 'Persona inconnue.' });
    const title = req.body?.title?.trim() || (pid ? `Fil privé · ${personas.get(pid)!.name}` : 'Nouveau fil');
    return reply.code(201).send({ thread: runs.createThread(req.user!.id, pid, title) });
  });
  fastify.get<{ Params: { id: string } }>('/api/v1/threads/:id/messages', { preHandler: user }, async (req, reply) => {
    const t = readable(req.params.id, req.user!);
    if (!t) return reply.code(404).send({ error: 'not_found', message: 'Fil introuvable.' });
    // RG_07_12 : un admin qui lit le fil privé d'un autre compte est inscrit à l'audit (une fois par heure et par fil).
    if (req.user!.role === 'admin' && t.kind !== 'reunion' && t.user_id !== req.user!.id) audit.threadRead(req.user!, t, nameOf(t.user_id), req.ip);
    return { messages: runs.messages(req.params.id) };
  });
  fastify.post<{ Params: { id: string }; Body: { text: string } }>('/api/v1/threads/:id/messages', { preHandler: user }, async (req, reply) => {
    const t = readable(req.params.id, req.user!);
    if (!t) return reply.code(404).send({ error: 'not_found', message: 'Fil introuvable.' });
    // RG_33_10 : un projet archivé est en lecture seule.
    if (t.project_id) projects.writable(t.project_id, req.user!);
    const text = String(req.body?.text ?? '').trim();
    if (!text) return reply.code(400).send({ error: 'invalid', message: 'Message vide.' });
    if (text.length > 100_000) return reply.code(413).send({ error: 'too_large', message: 'Message trop long.' });
    const res = runs.postUserMessage(req.user!.id, t.id, text);
    return reply.code(201).send(res);
  });
  fastify.get<{ Params: { id: string } }>('/api/v1/runs/:id', { preHandler: user }, async (req, reply) => {
    const r = runs.getRun(req.params.id);
    if (!r || (r.user_id !== req.user!.id && req.user!.role !== 'admin')) return reply.code(404).send({ error: 'not_found', message: 'Exécution introuvable.' });
    return { run: r, events: runs.events(r.id) };
  });
  fastify.post<{ Params: { id: string } }>('/api/v1/runs/:id/cancel', { preHandler: user }, async (req, reply) => {
    const r = runs.getRun(req.params.id);
    if (!r || (r.user_id !== req.user!.id && req.user!.role !== 'admin')) return reply.code(404).send({ error: 'not_found', message: 'Exécution introuvable.' });
    return { run: runs.cancel(r.id) };
  });
  // RG_34_08 : réponse à une carte d'un fil, une seule par carte.
  fastify.post<{ Params: { id: string; n: string }; Body: { action?: number } }>('/api/v1/messages/:id/cards/:n', { preHandler: user }, async (req) => {
    const n = Number(req.params.n);
    const action = Number(req.body?.action);
    if (!Number.isInteger(n) || n < 0 || !Number.isInteger(action) || action < 0) throw new Problem(400, 'invalid', 'Carte et action : des rangs (0, 1, 2…).');
    return cards.answer(req.user!, req.params.id, n, action);
  });

  // ---- notifications (RG_35) ------------------------------------------------------------------------------------------------
  fastify.get('/api/v1/notifications', { preHandler: user }, async (req) => notifications.list(req.user!.id));
  fastify.post('/api/v1/notifications/read-all', { preHandler: user }, async (req) => ({ unread: notifications.readAll(req.user!.id) }));
  fastify.post<{ Params: { id: string } }>('/api/v1/notifications/:id/read', { preHandler: user }, async (req, reply) => {
    if (!notifications.read(req.user!.id, req.params.id)) return reply.code(404).send({ error: 'not_found', message: 'Notification introuvable.' });
    return { unread: notifications.unread(req.user!.id) };
  });

  // Consommation du compte connecté depuis `since` (ms ; par défaut 24 h, un an au plus) : « Ma consommation du jour ».
  fastify.get<{ Querystring: { since?: string } }>('/api/v1/usage/me', { preHandler: user }, async (req) => {
    const floor = now() - 366 * 86400_000;
    return runs.usageOf(req.user!.id, Math.max(floor, Number(req.query.since) || now() - 86400_000));
  });
  // Activité du compte par jour local, pour Mon compte : prompts, tokens et temps machine (six mois au plus).
  fastify.get<{ Querystring: { since?: string; tz?: string } }>('/api/v1/usage/me/days', { preHandler: user }, async (req) => ({
    days: comptes.days(req.user!.id, Math.max(now() - 190 * 86400_000, Number(req.query.since) || now() - 190 * 86400_000), Number(req.query.tz) || 0),
  }));
  // Lot S5 + W9 : releases des runners (écran 15, admins).
  fastify.get('/api/v1/releases', { preHandler: admin }, async () => releases.view());
  // Inscrits à l'audit : publication, promotion (RG_15_05), retrait (RG_15_19), politique, déploiement d'un canal,
  // canal et épinglage d'une machine (RG_15_22), mise à jour et retour arrière d'une machine.
  const releaseTarget = (version: string | null | undefined) => (version ? { kind: 'release', id: version, label: version } : null);
  fastify.post<{ Body: { version?: string; channel?: string; notes?: string } }>(
    '/api/v1/releases',
    audit.route(admin, { action: 'release.publiee', target: (_q, res) => releaseTarget(res?.release?.version), note: (_q, res) => (res?.release ? `canal ${res.release.channel}` : null) }),
    async (req, reply) => reply.code(201).send({ release: await releases.publish(req.user!.id, req.body ?? {}) }),
  );
  fastify.post(
    '/api/v1/releases/promote',
    audit.route(admin, {
      action: 'release.promue',
      before: () => releases.channels(),
      after: () => releases.channels(),
      target: (_q, res) => releaseTarget(res?.release?.version),
    }),
    async () => ({ release: releases.promote() }),
  );
  fastify.post<{ Params: { version: string } }>(
    '/api/v1/releases/:version/yank',
    audit.route(admin, {
      action: 'release.retiree',
      before: () => releases.channels(),
      after: () => releases.channels(),
      target: (req) => releaseTarget((req.params as { version: string }).version),
    }),
    async (req) => releases.yank(req.params.version, req.user!.id),
  );
  fastify.patch<{ Body: Partial<{ auto: boolean; window: 'immediat' | 'creuses' | 'manuel'; drain: boolean; probation_min: 5 | 10 | 30 }> }>(
    '/api/v1/releases/policy',
    audit.route(admin, {
      action: 'release.politique',
      before: () => ({ ...releases.policy() }),
      after: () => ({ ...releases.policy() }),
      target: () => ({ kind: 'reglages', id: 'releases', label: 'Politique de mise à jour' }),
    }),
    async (req) => ({ policy: releases.setPolicy(req.body ?? {}) }),
  );
  // RG_15_06 : « Déployer maintenant » un canal, hors fenêtre.
  fastify.post<{ Params: { channel: string } }>(
    '/api/v1/releases/channels/:channel/deploy',
    audit.route(admin, {
      action: 'release.deploiement',
      target: (req) => {
        const ch = (req.params as { channel: string }).channel as 'stable' | 'canary';
        return { kind: 'canal', id: ch, label: `${ch} · ${releases.channels()[ch] ?? 'aucune version'}` };
      },
      note: (_q, res) => `proposée à ${plural(Array.isArray(res?.offered) ? res.offered.length : Number(res?.offered ?? 0), 'machine', 'machines')}`,
    }),
    async (req, reply) => {
      const ch = req.params.channel;
      if (ch !== 'stable' && ch !== 'canary') return reply.code(400).send({ error: 'invalid', message: 'Canal : stable ou canary.' });
      return { offered: releases.tick(releases.clock(), ch) };
    },
  );
  const machineRelease = (uuid: string) => {
    const m = machines.get(uuid);
    return m && { channel: m.channel, pinned_version: m.pinned_version, version: m.version };
  };
  fastify.patch<{ Params: { uuid: string }; Body: { channel?: string; pinned_version?: string | null } }>(
    '/api/v1/machines/:uuid/release',
    audit.route(admin, { action: 'machine.canal', before: (req) => machineRelease(mid(req)), after: (req) => machineRelease(mid(req)), target: (req) => machineTarget(mid(req)) }),
    async (req) => ({ machine: releases.setMachine(req.params.uuid, req.body ?? {}) }),
  );
  fastify.post<{ Params: { uuid: string } }>(
    '/api/v1/machines/:uuid/update',
    audit.route(admin, { action: 'machine.mise_a_jour', target: (req) => machineTarget(mid(req)), note: (_q, res) => (res?.machine?.update ? `vers ${res.machine.update.version}` : null) }),
    async (req) => ({ machine: releases.updateNow(req.params.uuid) }),
  );
  fastify.post<{ Params: { uuid: string } }>(
    '/api/v1/machines/:uuid/rollback',
    audit.route(admin, {
      action: 'machine.retour_arriere',
      before: (req) => machineRelease(mid(req)),
      target: (req) => machineTarget(mid(req)),
      note: (_q, res, before) => `depuis ${before?.version ?? '?'} vers ${res?.machine?.update?.version ?? 'la version gardée'}`,
    }),
    async (req) => ({ machine: releases.rollback(req.params.uuid) }),
  );

  // Lot W8 : tableau de bord de la consommation (RG_26_07 à RG_26_12, RG_28_04) et battement du temps humain actif (RG_26_05).
  fastify.get<{ Querystring: { scope?: string; days?: string; tz?: string } }>('/api/v1/usage/board', { preHandler: user }, async (req) =>
    usageBoard.board(req.user!, String(req.query.scope ?? 'all'), Math.min(90, Math.max(1, Number(req.query.days) || 30)), Number(req.query.tz) || 0),
  );
  // RG_26_05 : battement du temps humain, avec ce qui est au premier plan (tâche ou plan, et s'il s'agit d'une revue).
  fastify.post<{ Body: { project_id?: string | null; task_id?: string | null; plan_id?: string | null; review?: boolean } }>('/api/v1/usage/heartbeat', { preHandler: user }, async (req, reply) => {
    const b = req.body ?? {};
    const pid = b.project_id;
    if (pid != null && typeof pid !== 'string') return reply.code(400).send({ error: 'invalid', message: 'project_id : identifiant de projet ou null.' });
    const str = (v: unknown) => (typeof v === 'string' && v.length <= 80 ? v : null);
    return { counted_ms: usageBoard.beat(req.user!, pid ?? null, { task_id: str(b.task_id), plan_id: str(b.plan_id), review: b.review === true }) };
  });
  // RG_26_05, saisie manuelle : réunion, essai sur banc, travail hors outil. Chacun voit et retire les siennes.
  fastify.get<{ Querystring: { all?: string } }>('/api/v1/usage/manual', { preHandler: user }, async (req) => ({ entries: usageBoard.manualList(req.user!, req.query.all === '1') }));
  fastify.post<{ Body: { project_id?: string | null; lot_id?: string | null; day?: string; minutes?: number; label?: string } }>(
    '/api/v1/usage/manual',
    { preHandler: user },
    async (req, reply) => {
      return reply.code(201).send({ entry: usageBoard.manualAdd(req.user!, req.body ?? {}) });
    },
  );
  fastify.delete<{ Params: { id: string } }>('/api/v1/usage/manual/:id', { preHandler: user }, async (req) => {
    return { ok: true, entry: usageBoard.manualRemove(req.user!, req.params.id) };
  });
  fastify.get<{ Querystring: { days?: string } }>('/api/v1/usage', { preHandler: supervisor }, async (req) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days ?? 7)));
    return runs.usage(now() - days * 86400_000);
  });

  // RG_11_03 : « Copier en CSV » de la consommation, inscrit à l'audit. La copie se fait dans le navigateur, sur des
  // données déjà affichées : l'écran déclare l'export, le serveur l'inscrit.
  fastify.post<{ Body: { scope?: string; days?: number; rows?: number } }>(
    '/api/v1/usage/export',
    audit.route(user, {
      action: 'consommation.exportee',
      target: (req) => {
        const scope = String((req.body as { scope?: string } | null)?.scope ?? 'all').slice(0, 64);
        return scope === 'all' ? { kind: 'consommation', id: null, label: 'Tous les projets visibles' } : projectTarget(scope);
      },
      note: (req) => {
        const b = (req.body ?? {}) as { days?: number; rows?: number };
        return `CSV, ${plural(Math.max(0, Math.trunc(Number(b.rows) || 0)), 'ligne', 'lignes')}, ${plural(Math.min(366, Math.max(1, Math.trunc(Number(b.days) || 1))), 'jour', 'jours')}`;
      },
    }),
    async () => ({ ok: true }),
  );

  // ---- journal d'audit (RG_28_10, admins) ---------------------------------------------------------------------------------------
  fastify.get<{ Querystring: { action?: string; actor?: string; q?: string; before?: string; limit?: string } }>('/api/v1/audit', { preHandler: admin }, async (req) => {
    const q = req.query;
    return {
      ...audit.list({ action: q.action || undefined, actor: q.actor || undefined, q: q.q?.slice(0, 200), before: Number(q.before) || undefined, limit: Number(q.limit) || undefined }),
      actors: audit.actors(),
    };
  });

  // ---- WebSocket clients (navigateur, Tauri) --------------------------------------------------------------------------------
  fastify.get<{ Querystring: { token?: string } }>('/ws/client', { websocket: true }, (socket, req) => {
    const u = auth.userFromToken(req.query.token);
    if (!u) {
      socket.close(4401, 'unauthenticated');
      return;
    }
    const conn = { socket, userId: u.id, role: u.role, tokenHash: sha256(String(req.query.token)) };
    hub.clients.add(conn);
    socket.send(JSON.stringify({ type: 'hello', user: u, protocol: PROTOCOL_VERSION }));
    socket.on('close', () => hub.clients.delete(conn));
    socket.on('error', () => hub.clients.delete(conn));
  });

  // ---- WebSocket runners ---------------------------------------------------------------------------------------------------------
  fastify.get('/ws/runner', { websocket: true }, (socket, req) => {
    if (closing) return socket.close(1001, 'arrêt');
    const token = bearer(req) ?? '';
    let uuid: string | null = null;
    const timer = setTimeout(() => {
      if (!uuid) socket.close(4400, 'hello attendu');
    }, 10_000);

    socket.on('message', (raw) => {
      if (closing) return;
      let msg: RunnerToServer;
      try {
        msg = JSON.parse(raw.toString()) as RunnerToServer;
      } catch {
        socket.close(4400, 'JSON invalide');
        return;
      }
      if (!uuid) {
        if (msg.type !== 'hello') return socket.close(4400, 'hello attendu');
        // RG_22_06 : le protocole courant et le précédent ; un runner trop ancien ou trop récent est refusé.
        if (!(msg.protocol >= PROTOCOL_MIN && msg.protocol <= PROTOCOL_VERSION)) {
          const hint = msg.protocol < PROTOCOL_MIN ? ' Mettez stt-runner à jour.' : ' Mettez le serveur à jour.';
          socket.send(JSON.stringify({ type: 'reject', reason: `Protocole ${msg.protocol} non pris en charge (serveur : ${PROTOCOL_MIN} à ${PROTOCOL_VERSION}).${hint}` }));
          return socket.close(4426, 'protocole');
        }
        let machineToken: string | null = null;
        if (token.startsWith('sttj_')) {
          machineToken = machines.enroll(token, msg);
          if (!machineToken) {
            socket.send(JSON.stringify({ type: 'reject', reason: "Jeton d'enrôlement invalide, expiré ou déjà utilisé." }));
            return socket.close(4401, 'enrôlement');
          }
        } else if (!machines.authenticate(msg.uuid, token)) {
          socket.send(
            JSON.stringify({
              type: 'reject',
              reason: 'Jeton de machine invalide : machine révoquée, ou enrôlée sur un autre cockpit. Ré-enrôle-la avec un nouveau code : stt-runner --join-token <code>.',
            }),
          );
          return socket.close(4401, 'authentification');
        }
        uuid = msg.uuid;
        clearTimeout(timer);
        // Une seule connexion par machine : la nouvelle remplace l'ancienne.
        const old = hub.runners.get(uuid);
        if (old) old.socket.close(4409, 'remplacée');
        machines.touch(uuid, msg);
        hub.runners.set(uuid, {
          uuid,
          name: msg.name,
          socket,
          labels: msg.labels,
          slots: msg.slots,
          harnesses: msg.harnesses,
          git: msg.git ?? null,
          running: new Set(),
          lastSeen: now(),
          protocol: msg.protocol,
          target: msg.target ?? null,
          updates: !!msg.updates,
        });
        releases.onHello(uuid, msg);
        socket.send(JSON.stringify({ type: 'welcome', machine_uuid: uuid, machine_token: machineToken, heartbeat_s: config.heartbeatSeconds }));
        hub.broadcast({ type: 'machine.updated', machine: machines.get(uuid) });
        presence.back(uuid);
        runs.drainQueue();
        work.drainMerges();
        repoInits.drain();
        return;
      }
      const conn = hub.runners.get(uuid);
      if (!conn || conn.socket !== socket) return;
      conn.lastSeen = now();
      if (msg.type === 'heartbeat') {
        // Le runner est la source de vérité sur ce qui tourne chez lui.
        for (const id of [...conn.running]) if (!msg.running.includes(id)) conn.running.delete(id);
      } else if (msg.type === 'run.event') runs.onEvent(uuid, msg);
      else if (msg.type === 'run.ended') runs.onEnded(uuid, msg);
      else if (msg.type === 'merge.result') work.onMergeResult(uuid, msg);
      else if (msg.type === 'repo.init.result') repoInits.onResult(uuid, msg);
      else if (msg.type === 'update.status') releases.onStatus(uuid, msg);
    });

    const gone = () => {
      clearTimeout(timer);
      // À l'arrêt du serveur, la base se ferme avant que les sockets aient fini de se fermer : rien à remettre en file.
      if (!uuid || closing) return;
      const conn = hub.runners.get(uuid);
      if (conn && conn.socket === socket) {
        hub.runners.delete(uuid);
        runs.onRunnerGone(uuid, conn.running);
        presence.gone(uuid);
        repoInits.drain(); // un premier commit en route sur cette machine attend une autre machine
      }
    };
    socket.on('close', gone);
    socket.on('error', gone);
  });

  // ---- interface web ------------------------------------------------------------------------------------------------------------------
  if (config.webDir) await fastify.register(fastifyStatic, { root: config.webDir, wildcard: false, index: 'index.html' });
  fastify.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found', message: 'Route inconnue.' });
    return reply.code(404).send('Introuvable');
  });

  const purge = setInterval(() => {
    auth.purgeExpired();
    notifications.purge(); // RG_35_06 : 30 jours au plus
  }, 3600_000);
  purge.unref();

  return {
    fastify,
    config,
    db,
    repos,
    auth,
    hub,
    machines,
    personas,
    runs,
    projects,
    sujets,
    work,
    audit,
    usage: usageBoard,
    mfa,
    vault,
    sso,
    notifications,
    releases,
    cards,
    comptes,
    presence,
    get lan() {
      return lan.info;
    },
    async listenLan() {
      if (!tls) throw new Error('Écoute réseau local : STT_TLS_CERT et STT_TLS_KEY sont nécessaires.');
      if (config.lanPort === null) throw new Error('Écoute réseau local : STT_LAN_PORT manquant.');
      const started = await listenLan(fastify, { host: config.lanHost, port: config.lanPort, ...tls });
      lan.server = started.server;
      lan.info = started.info;
      return started.info;
    },
    async close() {
      closing = true;
      clearInterval(purge);
      presence.stop();
      releases.stop();
      for (const r of hub.runners.values()) r.socket.close(1001, 'arrêt');
      for (const c of hub.clients) c.socket.close(1001, 'arrêt');
      if (lan.server) {
        const srv = lan.server;
        srv.closeAllConnections();
        // Les WebSocket montées sur cette écoute ne sont pas suivies par Node : 2 s au plus pour qu'elles se ferment.
        await Promise.race([new Promise<void>((r) => srv.close(() => r())), new Promise((r) => setTimeout(r, 2000))]);
      }
      await fastify.close();
      db.close();
      if (config.dataDir === ':memory:') rmSync(reposDir, { recursive: true, force: true });
    },
  };
}
