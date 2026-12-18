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
  if (host !== '127.0.0.1' && host !== 'localhost') {
    console.log('Le serveur écoute hors de cette machine : place-le derrière HTTPS (reverse proxy) avant de l’exposer.');
  }
  const stop = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
