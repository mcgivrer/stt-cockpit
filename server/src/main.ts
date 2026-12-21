import { pathToFileURL } from 'node:url';
import { buildApp } from './app.ts';

/**
 * RG_29_15, accès de secours : `node server/src/main.ts --reset-2fa <e-mail>` retire le second facteur d'un compte (le
 * seul admin a perdu son téléphone et ses codes de secours). Demande l'accès à la machine du serveur ; inscrit à l'audit.
 */
export async function reset2fa(email: string): Promise<number> {
  const app = await buildApp();
  try {
    const u = app.db.prepare('SELECT id, name FROM users WHERE email = ?').get(String(email).trim().toLowerCase()) as { id: string; name: string } | undefined;
    if (!u) {
      console.error(`Aucun compte pour ${email}.`);
      return 1;
    }
    if (!app.mfa.enabled(u.id)) {
      console.log(`${u.name} n'a pas de second facteur.`);
      return 0;
    }
    app.mfa.clear(u.id);
    app.audit.record({ actor: null, action: 'compte.2fa_reinit', target: { kind: 'compte', id: u.id, label: u.name }, note: 'second facteur retiré en ligne de commande, sur la machine du serveur' });
    console.log(`Second facteur de ${u.name} retiré : connexion avec le seul mot de passe, puis le remettre en place dans Mon compte.`);
    return 0;
  } finally {
    await app.close();
  }
}

export async function main(): Promise<void> {
  const i = process.argv.indexOf('--reset-2fa');
  if (i > 0) process.exit(await reset2fa(process.argv[i + 1] ?? ''));
  const app = await buildApp();
  const { host, port } = app.config;
  await app.fastify.listen({ host, port });
  const url = `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`;
  console.log(`STT Cockpit ${app.config.version} sur ${url}`);
  console.log(`Données : ${app.config.dataDir}`);
  if (app.auth.userCount() === 0) {
    console.log(`Aucun compte : ouvre ${url}/api/v1/info puis crée l'admin avec POST /api/v1/setup (ou depuis l'application).`);
  }
  if (app.config.lanPort !== null) {
    const lan = await app.listenLan();
    console.log(`Réseau local (HTTPS) : ${lan.urls.join(', ') || `port ${lan.port}`}`);
    console.log(`Empreinte du certificat : sha256:${lan.fingerprint}`);
  }
  if (host !== '127.0.0.1' && host !== 'localhost') {
    console.log('Le serveur écoute hors de cette machine en HTTP : place-le derrière HTTPS (reverse proxy), ou utilise STT_LAN_PORT avec un certificat.');
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // Serveur embarqué (lot D) : l'application de bureau garde l'entrée standard ouverte. Sa fermeture, quand l'application
  // s'arrête ou plante, arrête proprement le serveur, sur tous les OS, sans laisser un processus orphelin tenir les ports.
  if (process.env.STT_STOP_ON_STDIN_CLOSE === '1') {
    process.stdin.on('end', stop);
    process.stdin.on('close', stop);
    process.stdin.resume();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
