import { pathToFileURL } from 'node:url';
import { buildApp } from './app.ts';

export async function main(): Promise<void> {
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
