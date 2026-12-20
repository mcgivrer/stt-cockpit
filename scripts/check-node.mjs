// Avant `npm install` : le serveur exécute ses fichiers .ts directement (retrait des types natif de Node 22.18).
// Écrit pour tourner aussi sur un vieux Node, afin de dire clairement quoi faire.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`\nNode ${process.versions.node} est trop ancien : le cockpit demande Node 22.18 ou plus récent.`);
  console.error('Le serveur exécute ses fichiers .ts directement, ce que Node ne sait faire qu’à partir de 22.18.');
  console.error('Avec nvm : nvm install && nvm use   (la version vient de .nvmrc), puis relance npm install.\n');
  process.exit(1);
}
