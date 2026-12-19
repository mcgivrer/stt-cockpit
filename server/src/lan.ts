// Écoute réseau local (lot D) : HTTPS avec le certificat du serveur embarqué, souvent auto-signé. Les runners en épinglent
// l'empreinte, transmise par le code d'enrôlement `stt1.<jeton>.<empreinte>`. Routes et WebSocket sont ceux de l'écoute
// principale (boucle locale, en HTTP pour la fenêtre de l'application) : la même instance Fastify sert les deux.
// Miroir du code d'enrôlement : crates/stt-net/src/enroll.rs.

import { X509Certificate } from 'node:crypto';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { FastifyInstance } from 'fastify';

export interface LanInfo {
  port: number;
  /** Empreinte SHA-256 du certificat, en hexadécimal minuscule (64 caractères). */
  fingerprint: string;
  /** Adresses où les machines du réseau local joignent le serveur. */
  urls: string[];
}

/** Empreinte SHA-256 (DER) d'un certificat PEM, en hexadécimal minuscule. */
export function fingerprintOf(certPem: string | Buffer): string {
  return new X509Certificate(certPem).fingerprint256.replace(/:/g, '').toLowerCase();
}

/** `sha256:ab12…`, la forme affichée aux personnes. */
export const showFingerprint = (hex: string) => `sha256:${hex}`;

/** Code d'enrôlement : le jeton, suivi de l'empreinte en base64url quand le serveur a un certificat à épingler. */
export function enrollmentCode(token: string, fingerprintHex: string | null): string {
  return fingerprintHex ? `stt1.${token}.${Buffer.from(fingerprintHex, 'hex').toString('base64url')}` : token;
}

/** Adresses IPv4 des interfaces réseau (hors boucle locale), pour les liens à donner aux machines. */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a): a is NonNullable<typeof a> => !!a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

/** Démarre l'écoute HTTPS ; la Fastify doit déjà écouter (son routage est prêt). */
export async function listenLan(
  fastify: FastifyInstance,
  opts: { host: string; port: number; cert: string | Buffer; key: string | Buffer },
): Promise<{ server: Server; info: LanInfo }> {
  const server = createServer({ cert: opts.cert, key: opts.key, minVersion: 'TLSv1.2' }, (req, res) => fastify.routing(req, res));
  // Les WebSocket (runners, clients) passent par le même gestionnaire que l'écoute principale.
  server.on('upgrade', (req, socket, head) => fastify.server.emit('upgrade', req, socket, head));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  const hosts = opts.host === '0.0.0.0' || opts.host === '::' ? lanAddresses() : [opts.host];
  return { server, info: { port, fingerprint: fingerprintOf(opts.cert), urls: hosts.map((h) => `https://${h}:${port}`) } };
}
