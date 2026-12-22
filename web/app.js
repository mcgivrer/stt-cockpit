/* STT Cockpit — prototype cliquable (Vue 3 sans build, comme le cockpit cible).
   État de démonstration gardé dans le navigateur ; réponses des personas générées par Claude quand la page y a accès. */
{
const { createApp, reactive, computed, watch, ref, nextTick, onMounted, onBeforeUnmount } = Vue;
const D = window.STT_DATA;
const EFF = ['low', 'medium', 'high', 'xhigh', 'max'];
const ENGINES = {
  claude: { label: 'Claude', models: ['opus', 'sonnet', 'haiku'], cap: 'max' },
  codex: { label: 'Codex', models: ['gpt-5.6'], cap: 'xhigh' },
  agy: { label: 'Antigravity', models: ['défaut'], cap: 'max' },
  vibe: { label: 'Mistral Vibe', models: ['mistral-5-0-nano', 'mistral-medium-3.5', 'devstral-small', 'mistral-large-4-0'], cap: 'high' },
  ollama: { label: 'Ollama', models: ['qwen3-coder'], cap: 'high', off: 'Disponible au lot 6' },
};
const ACCESS = { lecture: 'Lecture seule', docs: 'Docs', ecriture: 'Écriture' };
const ROLES = { admin: 'Admin', superviseur: 'Superviseur', user: 'Utilisateur' };
const roleCls = r => (r === 'admin' ? 'admin' : r === 'superviseur' ? 'sup' : 'user');
const GENRES = { tous: 'Toutes', feminin: 'Féminines', masculin: 'Masculines', neutre: 'Neutres' };
const latest = ch => store.releases.channels[ch];
const TARGETS = ['x86_64-unknown-linux-musl', 'aarch64-unknown-linux-musl', 'x86_64-apple-darwin', 'aarch64-apple-darwin', 'x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc'];
const TARGET_OS = { 'x86_64-unknown-linux-musl': 'Linux x86_64', 'aarch64-unknown-linux-musl': 'Linux aarch64', 'x86_64-apple-darwin': 'macOS x86_64', 'aarch64-apple-darwin': 'macOS arm64', 'x86_64-pc-windows-msvc': 'Windows x86_64', 'aarch64-pc-windows-msvc': 'Windows arm64' };
const KEY = 'stt-cockpit-proto-v1';
const LANGS = { fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch', it: 'Italiano' };
const LANG_PROMPT = { fr: 'français', en: 'anglais', es: 'espagnol', de: 'allemand', it: 'italien' };
const LOCALE = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES', de: 'de-DE', it: 'it-IT' };
const FONTS = { inter: ['Inter', '"Inter", system-ui, sans-serif'], jetbrains: ['JetBrains Mono', '"JetBrains Mono", ui-monospace, monospace'], plex: ['IBM Plex Mono', '"IBM Plex Mono", ui-monospace, monospace'],
  fira: ['Fira Code', '"Fira Code", ui-monospace, monospace'], atkinson: ['Atkinson Hyperlegible', '"Atkinson Hyperlegible", system-ui, sans-serif'], serif: ['Source Serif 4', '"Source Serif 4", Georgia, serif'], system: ['Police du système', 'system-ui, sans-serif'] };
const PT_PRESETS = [
  { id: 'cockpit', name: 'Cockpit', font: 'inter', size: 15, lh: 1.6, bg: '#0e1528', fg: '#e7ecff', accent: '#4cc9f0', preset: true },
  { id: 'ambre', name: 'Terminal ambre', font: 'jetbrains', size: 14, lh: 1.55, bg: '#0d0b07', fg: '#ffb454', accent: '#ffd28a', preset: true },
  { id: 'phosphore', name: 'Phosphore', font: 'plex', size: 14, lh: 1.55, bg: '#04120c', fg: '#6ff0b4', accent: '#b9ffd9', preset: true },
  { id: 'papier', name: 'Papier', font: 'serif', size: 16, lh: 1.65, bg: '#fbfaf6', fg: '#1d2433', accent: '#0b7fb0', preset: true },
  { id: 'contraste', name: 'Contraste élevé', font: 'atkinson', size: 17, lh: 1.6, bg: '#000000', fg: '#ffffff', accent: '#ffd400', preset: true },
];
const COMMON_PWD = ['password', 'motdepasse', 'azerty', 'qwerty', '123456', 'soleil', 'bonjour', 'admin', 'welcome', 'cockpit', 'iloveyou', 'dragon', 'football', 'marseille', 'paris', 'loulou', 'chouchou', 'secret', 'letmein'];
const SEQS = ['abcdefghijklmnopqrstuvwxyz', '0123456789', 'azertyuiop', 'qwertyuiop', 'qsdfghjklm', 'asdfghjkl', 'wxcvbn', 'zxcvbnm'];
const GRADES = [['Très faible', '#f87171'], ['Faible', '#fb923c'], ['Moyen', '#fbbf24'], ['Bon', '#a3e635'], ['Excellent', '#34d399']];
function pwdStrength(pwd, ctx = []) {
  if (!pwd) return { score: 0, grade: -1, label: '', color: 'var(--surface-3)', tips: [] };
  const classes = [[/[a-z]/, 26], [/[A-Z]/, 26], [/[0-9]/, 10], [/[^A-Za-z0-9]/, 33]];
  let pool = classes.reduce((a, [re, n]) => a + (re.test(pwd) ? n : 0), 0);
  if (/[^\x00-\x7F]/.test(pwd)) pool += 20;
  let bits = pwd.length * Math.log2(Math.max(pool, 2));
  const low = norm(pwd), tips = [];
  if (/(.)\1{2,}/.test(pwd)) { bits -= 12; tips.push('Évite les caractères répétés.'); }
  const seq = SEQS.some(q => { for (let i = 0; i + 4 <= q.length; i++) { const sub = q.slice(i, i + 4); if (low.includes(sub) || low.includes([...sub].reverse().join(''))) return true; } return false; });
  if (seq) { bits -= 15; tips.push('Évite les suites comme 1234, abcd ou azerty.'); }
  if (COMMON_PWD.concat(ctx.map(norm)).some(w => w && w.length >= 3 && low.includes(w))) { bits -= 20; tips.push('Évite les mots courants, ton nom et ton identifiant.'); }
  if (pwd.length < 12) tips.push('Au moins 12 caractères.'); else if (pwd.length < 16) tips.push('16 caractères ou plus le renforcent nettement.');
  if (classes.filter(([re]) => !re.test(pwd)).length >= 2) tips.push('Mélange minuscules, majuscules, chiffres et symboles.');
  const score = Math.max(0, Math.min(100, Math.round(bits)));
  const grade = score < 25 ? 0 : score < 45 ? 1 : score < 60 ? 2 : score < 80 ? 3 : 4;
  return { score, grade, label: GRADES[grade][0], color: GRADES[grade][1], tips: tips.slice(0, 2) };
}
const LINE = 24, MIN_LINES = 3, MAX_LINES = 12, PAD = 22;

/* ---------- utilitaires ---------- */
const clone = o => JSON.parse(JSON.stringify(o));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
function uuid7() {
  const t = Date.now().toString(16).padStart(12, '0'), r = hex(10);
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-7${r.slice(0, 3)}-${(8 + (parseInt(r[3], 16) & 3)).toString(16)}${r.slice(4, 7)}-${r.slice(7, 19).padEnd(12, '0')}`;
}
const fr = (n, d = 1) => n.toFixed(d).replace('.', ',');
function fmtTok(n) { n = Math.round(n || 0); return n >= 1e6 ? fr(n / 1e6, 2) + ' M' : n >= 1000 ? fr(n / 1000) + ' k' : String(n); }
function fmtDur(ms) {
  const s = Math.round((ms || 0) / 1000);
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.round(s / 60) + ' min';
  return Math.floor(s / 3600) + ' h ' + String(Math.round((s % 3600) / 60)).padStart(2, '0');
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const timeStr = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
async function hashPwd(email, pwd) {
  try { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('stt-proto|' + email + '|' + pwd)); return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join(''); }
  catch (e) { return null; }
}
const GRAD = ['#cbd5ff,#7c8cff', '#99f6e4,#2dd4bf', '#fde68a,#f59e0b', '#e9d5ff,#a855f7', '#fecaca,#f87171', '#bbf7d0,#22c55e'];
const effIdx = e => EFF.indexOf(e);

let UID = 0;
function iconSvg(icon, color, size = 36, label = '') {
  const ic = D.icons[icon] || D.icons.robot, col = D.colors[color] || D.colors.cyan;
  const c1 = col[1], c2 = col[2], i = 'i' + (++UID);
  const g = ic.svg.replace(/class="f"/g, `fill="url(#g${i})" stroke="none"`).replace(/class="thick"/g, 'stroke-width="5"').replace(/class="lit"/g, `stroke="${c1}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="${esc(label || ic.label)}">
<defs><linearGradient id="g${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="b${i}" cx=".5" cy=".38" r=".7"><stop offset="0" stop-color="${c2}" stop-opacity=".34"/><stop offset=".55" stop-color="#0d1630"/><stop offset="1" stop-color="#060a16"/></radialGradient>
<filter id="w${i}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.8"/></filter></defs>
<path d="${D.hex}" fill="url(#b${i})" stroke="url(#g${i})" stroke-width="2.6" stroke-linejoin="round"/>
<path d="${D.hexIn}" fill="none" stroke="${c1}" stroke-opacity=".28" stroke-width="1" stroke-dasharray="1.5 2.5"/>
<g stroke="${c2}" stroke-opacity=".6" stroke-width="1.2" fill="none"><path d="M7.3 27H12L14.5 24.5M56.7 37H52L49.5 39.5"/></g>
<circle cx="14.5" cy="24.5" r="1.3" fill="${c1}" fill-opacity=".75"/><circle cx="49.5" cy="39.5" r="1.3" fill="${c1}" fill-opacity=".75"/>
<g fill="none" stroke="${c1}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" opacity=".55" filter="url(#w${i})">${g}</g>
<g fill="none" stroke="url(#g${i})" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${g}</g>
<circle cx="32" cy="7.6" r="2" fill="${c1}"/><circle cx="32" cy="7.6" r="3.6" fill="${c1}" fill-opacity=".25"/></svg>`;
}

const SVG = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  caret: '<path d="M7 10l5 5 5-5"/>',
  install: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.5"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  team: '<circle cx="9" cy="8" r="3"/><path d="M3 19c0-3.3 2.7-5 6-5s6 1.7 6 5"/><path d="M16 5.2a3 3 0 0 1 0 5.6"/><path d="M18 19c0-2-1-3.6-3-4.4"/>',
  tasks: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>',
  usage: '<path d="M5 20V11M11 20V5M17 20v-6M3 20h18"/>',
  machines: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  personas: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', reset: '<path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v5h5"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', up: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', send: '<path d="M4 12l16-8-6 16-2-7z"/>',
  shuffle: '<path d="M4 7h3c5 0 5 10 10 10h3M4 17h3c2 0 3-1.5 4-3.5M14 9.5c1-2 2-2.5 3-2.5h3"/><path d="M18 4l3 3-3 3M18 14l3 3-3 3"/>',
  check: '<path d="M5 12l5 5 9-10"/>', alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>', dots: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>', shrink: '<path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>', bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>', eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-11.2 7.5"/>',
  hash: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', git: '<circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="9" r="2.2"/><path d="M6 8.2v7.6M18 11.2c0 3.6-4.5 3.4-10.3 5.6"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>', chev: '<path d="M9 6l6 6-6 6"/>', merge: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10M8 5.8c5 .5 8 2.6 8 6.2"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  release: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  audit: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4M9 10h6M9 14h6M9 18h3"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  sideClose: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M16 10l-2 2 2 2"/>', sideOpen: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M14 10l2 2-2 2"/>',
  paneClose: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M8 10l2 2-2 2"/>', paneOpen: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M10 10l-2 2 2 2"/>', thread: '<path d="M4 5h16v11H9l-5 4z"/>', shield: '<path d="M12 3l8 3v6c0 4.5-3.4 7.8-8 9-4.6-1.2-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>', logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
};
const LOGO = `<svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc9f0"/><stop offset="1" stop-color="#7c6cff"/></linearGradient></defs><circle cx="16" cy="16" r="6.5" fill="url(#lg)"/><ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="url(#lg)" stroke-width="1.6" transform="rotate(-24 16 16)"/><circle cx="28.2" cy="10.6" r="1.8" fill="#e7ecff"/></svg>`;

/* ---------- état ---------- */
function demoPoint() { return '# Point du lot L1 · Runner v0\n\n' + seedReunion()[0].text + '\n'; }
function seedReunion() {
  const F = '```', d = n => { const x = new Date(Date.now() + n * 86400e3); return dayKey(x); }, now = Date.now();
  const bar = (y, w, label, v, c) => `<text x="0" y="${y + 11}" fill="#b7c1e6" font-size="11">${label}</text><rect x="70" y="${y}" width="${w}" height="14" rx="3" fill="${c}"/><text x="${76 + w}" y="${y + 11}" fill="#e7ecff" font-size="11">${v}</text>`;
  const dash = [
    'Point du lot **L1 · Runner v0** : 5 tâches sur 8 terminées, une en cours, une en revue. Le chemin critique passe par les mises à jour signées.',
    '', F + 'html',
    '<div class="dash">',
    '  <div class="kpis"><div class="kpi"><b>5 / 8</b><span>tâches terminées</span></div><div class="kpi"><b>1,14 M</b><span>tokens sur le lot</span></div><div class="kpi"><b>1 h 46</b><span>temps machine</span></div><div class="kpi"><b>≈ 4,5 h</b><span>reste à faire</span></div></div>',
    '  <div class="grid2">',
    '    <div class="card"><b>Tokens par persona</b>',
    '      <svg viewBox="0 0 300 120" role="img" aria-label="Tokens par persona sur le lot">' + bar(4, 150, 'Léa', '576 k', '#22c08f') + bar(26, 75, 'Malik', '286 k', '#e08a64') + bar(48, 48, 'Hugo', '182 k', '#e08a64') + bar(70, 25, 'Yann', '96 k', '#e08a64') + bar(92, 0, 'Nora', '0', '#5b8cff') + '</svg></div>',
    '    <div class="card"><b>État des tâches</b><table><tr><th>Tâche</th><th>Persona</th><th>État</th></tr><tr><td>Mises à jour signées</td><td>Malik</td><td><span class="tag warn">en cours</span></td></tr><tr><td>Codex en delta</td><td>Léa</td><td><span class="tag info">en revue</span></td></tr><tr><td>Runner aarch64</td><td>Nora</td><td><span class="tag">à faire</span></td></tr><tr><td>Tampon SQLite</td><td>Léa</td><td><span class="tag ok">terminée</span></td></tr></table></div>',
    '  </div>',
    '  <div class="board"><div class="col"><b>À faire</b><div class="item">Runner aarch64<span class="dep">Nora · dépend de t-102</span></div></div><div class="col"><b>En cours</b><div class="item">Mises à jour signées<span class="dep">Malik · dépend de t-103, t-105</span></div></div><div class="col"><b>En revue</b><div class="item">Codex en delta<span class="dep">Léa · relecture Rémi</span></div></div><div class="col"><b>Terminé</b><div class="item">ADR 0007</div><div class="item">Enrôlement ed25519</div><div class="item">Tampon SQLite</div></div></div>',
    '</div>', F, '',
    F + 'mermaid',
    'gantt', '  title Lot L1 · Runner v0', '  dateFormat YYYY-MM-DD', '  axisFormat %d/%m',
    '  section Conception', `  ADR 0007 :done, a1, ${d(-9)}, 1d`, `  Revue sécurité :done, a4, ${d(-6)}, 1d`,
    '  section Runner', `  Squelette tokio :done, a2, ${d(-8)}, 1d`, `  Enrôlement :done, a3, ${d(-7)}, 1d`, `  Tampon SQLite :done, a5, ${d(-5)}, 1d`, `  Mises à jour signées :active, a6, ${d(-2)}, 3d`, '  Runner aarch64 :a8, after a6, 2d',
    '  section Adaptateurs', `  Codex en delta :active, a7, ${d(-1)}, 2d`,
    F, '',
    F + 'mermaid',
    'flowchart LR', '  t101[ADR 0007] --> t102[Squelette runner] --> t105[Tampon SQLite]', '  t102 --> t103[Enrôlement] --> t104[Revue sécurité]', '  t103 --> t106[Mises à jour signées]', '  t105 --> t106', '  t102 --> t108[Runner aarch64]', '  t106 -.-> t108',
    F, '',
    'Vitesse du lot : $$v = \\frac{5\\ \\text{tâches}}{9\\ \\text{jours}} \\approx 0{,}56\\ \\text{tâche par jour}$$',
  ].join('\n');
  return [
    { id: 'w2', from: 'p:camille', at: now - 50 * 60e3, status: 'done', text: dash, doc: { proj: 'stt-cockpit', branch: 'main', path: DEMO_DOC } },
    { id: 'w3', from: 'system', at: now - 30 * 60e3, text: '', card: { kind: 'revue', level: 'warn', title: 'Revue prête : Adaptateur Codex, usage en delta', text: 'Léa a terminé t-107. Rémi a relu sur un autre fournisseur : 2 commits, tests verts.',
      fields: [['Branche', 'persona/lea/t-107-codex-delta'], ['Demande de fusion', '#12'], ['Machine', 'atelier']],
      actions: [{ label: 'Voir les changements', act: 'open-doc', arg: { proj: 'stt-cockpit', branch: 'persona/lea/t-107-codex-delta', path: 'cockpit/src/adapters/codex.ts' } }, { label: 'Fusionner', act: 'merge', arg: { proj: 'stt-cockpit', branch: 'persona/lea/t-107-codex-delta' }, primary: true }] } },
    { id: 'w4', from: 'p:camille', at: now - 12 * 60e3, status: 'done', text: 'Une décision bloque la suite du lot.\n\n' + F + 'card\n' + JSON.stringify({ kind: 'decision', title: 'Cible Windows arm64 dans le lot L1 ?', text: 'L’ajouter coûte environ 1 h 30 de travail d’agent et demande une machine de test arm64.',
      actions: [{ label: 'Oui, dans L1', act: 'choose', arg: 'Oui, on ajoute Windows arm64 au lot L1.' }, { label: 'Non, au lot L2', act: 'choose', arg: 'Non, Windows arm64 passe au lot L2.' }] }) + '\n' + F },
  ];
}
function seedNotifs() {
  const now = Date.now();
  return [
    { id: 'n1', at: now - 8 * 60e3, level: 'warn', title: 'Budget du jour de Camille à 82 %', text: 'Les exécutions seront coupées à 100 %. Ajuste le budget ou l’effort.', hash: 'consommation', project: 'stt-cockpit', audience: 'project:stt-cockpit', read: {} },
    { id: 'n2', at: now - 30 * 60e3, level: 'info', title: 'Revue prête : Codex en delta', text: 'Léa a terminé t-107 ; Rémi a relu. Demande de fusion #12.', hash: 'projet', tab: 'worktrees', project: 'stt-cockpit', audience: 'project:stt-cockpit', read: {} },
    { id: 'n3', at: now - 3 * 3600e3, level: 'bad', title: 'portable-fred est hors ligne', text: 'Dernier signal il y a 3 h. Ses mises à jour partiront à la reconnexion.', hash: 'machines', audience: 'admins', read: {} },
  ];
}
function seedProjects() {
  const d = n => Date.now() - n * 86400e3;
  const all = D.personas.map(p => p.id);
  return [
    { id: 'stt-cockpit', name: 'STT Cockpit', desc: 'Cockpit de pilotage des personas, runners Rust, comptes et machines.', owner: 'u-paul', members: ['u-fred', 'u-sarah', 'u-paul'], personas: all, status: 'actif', repo: 'https://git.exemple.fr/stt/cockpit.git', branch: 'main', created: d(13) },
    { id: 'stt-missions', name: 'STT · missions M2', desc: 'Deuxième arc de missions du jeu : briefings, dialogues radio, interface de mission.', owner: 'u-paul', members: ['u-paul', 'u-sarah'], personas: ['camille', 'hugo', 'lea', 'ines', 'oscar', 'remi'], status: 'actif', repo: 'https://git.exemple.fr/stt/space-travel.git', branch: 'main', created: d(5) },
    { id: 'telemetrie-labo', name: 'Télémétrie du labo', desc: 'Capteurs du labo IoT, collecte MQTT et export CSV vers le cockpit.', owner: 'u-fred', members: ['u-fred'], personas: ['camille', 'nora', 'yann', 'remi'], status: 'actif', repo: 'https://git.exemple.fr/labo/telemetrie.git', branch: 'main', created: d(4) },
    { id: 'solaros', name: 'Prototype SolarOS', desc: 'Exploration d’un système d’exploitation de bord, arrêtée au profit du cockpit.', owner: 'u-paul', members: ['u-paul'], personas: ['camille', 'hugo'], status: 'archive', repo: 'https://git.exemple.fr/stt/solaros.git', branch: 'main', created: d(60), archived: d(40) },
  ];
}
function seedGit() {
  const dump = o => (window.jsyaml ? jsyaml.dump(o, { lineWidth: 100 }) : JSON.stringify(o, null, 2));
  const g = window.STT_REPOS ? window.STT_REPOS(D, dump) : {};
  addDemoDocs(g); return g;
}
function addDemoDocs(g) {
  const r = g?.['stt-cockpit']; if (!r || r.main[DEMO_DOC]) return;
  r.main[DEMO_DOC] = demoPoint();
  const b = r.branches['persona/hugo/t-101-adr-0007']; if (b) b.commits.unshift({ sha: 'c41d2e9', msg: 'docs(suivi): point du lot L1', author: 'Camille', at: Date.now() - 50 * 60e3, files: [DEMO_DOC] });
}
const DEMO_DOC = 'docs/suivi/point-lot-l1.md';
function seedTasks() {
  const d = n => Date.now() - n * 86400e3;
  const t = (id, titre, persona, effort, est, status, ago, brief, tok, min) => ({ id, lot: 'L1 · Runner v0', titre, persona, effort, est, status, uid: 'u-fred', created: d(ago), brief,
    tokens: tok, ms: min * 60e3, history: [{ at: d(ago), s: 'a-faire', by: 'Camille' }].concat(status !== 'a-faire' ? [{ at: d(Math.max(0, ago - 1)), s: status, by: status === 'fait' ? 'Rémi' : persona }] : []) });
  return [
    t('t-101', 'ADR 0007 : protocole runner ↔ cockpit', 'hugo', 'xhigh', 90, 'fait', 9, 'Décrire les messages typés, la reprise sur coupure et l’authentification ed25519.', 182000, 14),
    t('t-102', 'Squelette du runner Rust (tokio, WSS sortant)', 'lea', 'medium', 120, 'fait', 8, 'Connexion WSS sortante, reconnexion exponentielle, journal structuré.', 241000, 22),
    t('t-103', 'Enrôlement ed25519 et attribution d’UUID', 'malik', 'medium', 90, 'fait', 7, 'Jeton à usage unique, génération de clé, UUID v7 renvoyé par le cockpit.', 198000, 17),
    t('t-104', 'Revue de sécurité de l’enrôlement', 'yann', 'high', 60, 'fait', 6, 'STRIDE sur l’enrôlement : rejeu du jeton, vol de clé, usurpation de machine.', 96000, 9),
    t('t-105', 'Tampon SQLite local et rejeu après coupure', 'lea', 'medium', 120, 'fait', 5, 'Événements tamponnés, rejeu ordonné et idempotent à la reconnexion.', 264000, 25),
    Object.assign(t('t-106', 'Mises à jour signées et rollback runner.prev', 'malik', 'high', 120, 'en-cours', 2, 'Téléchargement, vérification de signature, drain, bascule et période probatoire.', 88000, 8), { machine: 'atelier' }),
    t('t-107', 'Adaptateur Codex : usage en delta', 'lea', 'medium', 60, 'revue', 1, 'Convertir l’usage cumulé de Codex en delta par exécution, tests à l’appui.', 71000, 6),
    t('t-108', 'Runner aarch64 sur labo-iot', 'nora', 'high', 90, 'a-faire', 0, 'Construire et valider la cible aarch64-unknown-linux-musl sur la machine du labo.', 0, 0),
  ].map(x => Object.assign(x, { project: 'stt-cockpit' })).concat([
    Object.assign(t('d-7f1', 'Regarde l’authentification du canal /runner', 'yann', 'high', null, 'fait', 1, '@Yann regarde l’authentification du canal /runner : la signature du défi suffit-elle contre le rejeu ?', 41000, 4), { lot: 'Demandes directes', direct: true, thread: 'stt-cockpit/u-fred:yann', history: [{ at: d(1), s: 'en-cours', by: 'Frédéric D.' }, { at: d(1) + 240e3, s: 'fait', by: 'Yann' }] }),
    Object.assign(t('d-7f2', 'Le test d’intégration de la télémétrie échoue depuis ce matin', 'lea', 'medium', null, 'fait', 0, '@Léa le test d’intégration de la télémétrie échoue depuis ce matin, tu peux regarder ?', 38200, 1), { lot: 'Demandes directes', direct: true, uid: 'u-sarah', thread: 'stt-cockpit/u-sarah:lea', history: [{ at: d(0) - 3600e3, s: 'en-cours', by: 'Sarah Martin' }, { at: d(0) - 3540e3, s: 'fait', by: 'Léa' }] }),
    Object.assign(t('m-201', 'Parcours du briefing de mission', 'oscar', 'medium', 60, 'fait', 3, 'Étapes du briefing, points de friction et libellés.', 64000, 6), { lot: 'M2 · Briefings', project: 'stt-missions', uid: 'u-paul' }),
    Object.assign(t('m-202', 'Maquette du briefing M2', 'ines', 'medium', 90, 'revue', 1, 'Carte du système, objectifs et compte à rebours de la fenêtre de lancement.', 92000, 9), { lot: 'M2 · Briefings', project: 'stt-missions', uid: 'u-paul' }),
    Object.assign(t('m-203', 'Dialogues radio de la mission M2', 'lea', 'medium', 120, 'a-faire', 0, 'Trois personnalités radio, générées par Gemini Nano dans le jeu.', 0, 0), { lot: 'M2 · Briefings', project: 'stt-missions', uid: 'u-paul' }),
    Object.assign(t('l-301', 'Export CSV de la télémétrie', 'nora', 'high', 90, 'en-cours', 1, 'Un fichier par jour : horodatage, capteur, valeur, unité.', 51000, 5), { lot: 'T1 · Export', project: 'telemetrie-labo', machine: 'labo-iot' }),
  ]);
}
// Insère une notification avant la première plus ancienne, ou un message juste après le dernier plus ancien que lui
// (les messages d'un fil de la démo ne sont pas tous rangés par date).
function putAt(list, x, newestFirst) {
  if (newestFirst) { const i = list.findIndex(y => y.at < x.at); if (i < 0) list.push(x); else list.splice(i, 0, x); return; }
  let i = -1; list.forEach((y, k) => { if (y.at <= x.at) i = k; }); list.splice(i + 1, 0, x);
}
/** Démo (RG_25_16, RG_33_14) : Rémi a approuvé la revue de t-107 ; Camille demande la fusion, qui attend le DP. */
function seedFusion() {
  const name = 'persona/lea/t-107-codex-delta', t = store.tasks.find(x => x.id === 't-107'), b = store.git['stt-cockpit']?.branches[name];
  if (!t || t.status !== 'revue' || !b || b.merged) return;
  const at = Date.now() - 20 * 60e3;
  Object.assign(t, { reviewOk: 'Rémi', mergeAsk: { by: 'camille', at, why: 'Rémi a approuvé la revue (aucun constat bloquant) ; Nora attend cette fusion pour le runner aarch64.' } });
  const h = t.history || (t.history = []);
  h.forEach(x => { if (x.s === 'revue' && x.at > at - 30 * 60e3) x.at = at - 45 * 60e3; });
  h.push({ at: at - 5 * 60e3, s: 'revue approuvée', by: 'Rémi' }, { at, s: 'fusion à autoriser', by: 'Camille' });
  h.sort((a, b) => a.at - b.at);
  const r = store.threads['stt-cockpit/reunion'];
  if (r) putAt(r.msgs, { id: 'w5', from: 'system', at, text: '', card: { kind: 'decision', level: 'warn', title: 'Fusion à autoriser : Adaptateur Codex, usage en delta',
    text: 'Camille demande la fusion : Rémi a approuvé la revue de Léa. Elle attend l’autorisation du superviseur du projet ou d’un admin.',
    fields: [['Branche', name], ['Commits', String(b.commits.length)], ['Demandée par', 'Camille (cheffe de projet)']],
    actions: [{ label: 'Voir les changements', act: 'open-doc', arg: { proj: 'stt-cockpit', branch: name, path: 'cockpit/src/adapters/codex.ts' } }, { label: 'Autoriser la fusion', act: 'merge', arg: { proj: 'stt-cockpit', branch: name }, primary: true }] } });
  putAt(store.notifs, { id: 'n5', at, level: 'warn', title: 'Fusion à autoriser : Codex en delta', text: 'Camille demande la fusion de la branche de Léa, relue et approuvée par Rémi.', hash: 'taches', task: 't-107', project: 'stt-cockpit', audience: 'project:stt-cockpit', read: {} }, true);
}
/** Démo (RG_30_18 à RG_30_21) : une version des règles communes déjà validée, une refusée, et une proposition pour Rémi qui attend un admin. */
function seedPrompts() {
  const now = Date.now(), base = D.prompts._commun, fred = 'u-fred', key = 'stt-cockpit/u-fred:camille';
  const anchor = '- Tu n\'écris jamais de secret';
  if (!base.includes(anchor)) return;
  const v1 = base.replace(anchor, '- Tu cites le numéro de la tâche (par exemple L1/T3) dans tes messages, tes commits et ton rapport.\n' + anchor);
  store.promptVers = store.promptVers || {};
  store.promptProps = store.promptProps || [];
  if (!store.promptVers.commun) store.promptVers.commun = [
    { version: 0, text: base, note: 'règles du pack', by_user: null, created_at: null },
    { version: 1, text: v1, note: 'proposée par Camille à la demande de Frédéric D., validée par Frédéric D. : citer le numéro de la tâche partout', by_user: fred, created_at: now - 2 * 86400e3 }];
  const pp = (id, o) => { if (!store.promptProps.some(x => x.id === id)) store.promptProps.push(Object.assign({ id, project_id: 'stt-cockpit', thread_id: key, proposed_by: 'camille', requested_by: fred, decided_by: null, decided_at: null, note: '', version: null }, o)); };
  pp('pp-c1', { target: 'commun', part: 'regles', base, text: v1, summary: 'Citer le numéro de la tâche (L1/T3) dans les messages, les commits et les rapports.', status: 'validee', version: 1, decided_by: fred, decided_at: now - 2 * 86400e3, created_at: now - 2 * 86400e3 - 30 * 60e3 });
  pp('pp-c2', { target: 'commun', part: 'regles', base: v1, text: v1.replace(anchor, '- Tes messages de commit sont en anglais.\n' + anchor), summary: 'Écrire les messages de commit en anglais.', status: 'refusee', decided_by: fred, decided_at: now - 86400e3, note: 'Les commits restent en français, comme le reste du dépôt.', created_at: now - 86400e3 - 20 * 60e3 });
  const remi = store.personas.find(x => x.id === 'remi');
  if (!remi || remi.extra || store.promptProps.some(x => x.id === 'pp-r1')) return;
  const text = '- Commence ton rapport par les constats `blocking`, puis les autres par gravité.\n- Vérifie que chaque demande de fusion cite la tâche (par exemple L1/T3) et sa branche ; sinon, rends `changes_requested`.';
  const at = now - 15 * 60e3;
  pp('pp-r1', { target: 'remi', part: 'consignes', base: '', text, summary: 'Deux consignes de revue : les constats bloquants en tête, et le numéro de tâche vérifié sur chaque demande de fusion.', status: 'proposee', created_at: at });
  const th = thread(key);
  putAt(th.msgs, { id: 'pv1', from: 'u:' + fred, at: at - 60e3, text: '@Camille ajoute une consigne à Rémi : les constats bloquants d’abord, et vérifier que chaque demande de fusion cite la tâche.' });
  putAt(th.msgs, { id: 'pv2', from: 'p:camille', at: at - 20e3, status: 'done', text: 'C’est noté. Je propose une nouvelle version des consignes propres de Rémi, avec deux lignes. Un admin la valide dans l’écran Prompts ; Rémi ouvrira alors une nouvelle session.' });
  putAt(th.msgs, { id: 'pv3', from: 'system', at, text: '', card: { kind: 'decision', level: 'warn', title: 'Nouvelle version de prompt à valider : Rémi', text: 'Camille propose une nouvelle version des consignes propres de Rémi, à ta demande.',
    fields: [['Persona', 'Rémi · reviewer'], ['Partie', 'consignes propres'], ['Changement', '+2 lignes']],
    actions: [{ label: 'Voir la proposition', act: 'goto', arg: 'prompts' }, { label: 'Valider la version', act: 'prompt', arg: { id: 'pp-r1' }, primary: true }] } });
  putAt(store.notifs, { id: 'n6', at, level: 'warn', title: 'Prompt à valider : Rémi', text: 'Camille propose une nouvelle version des consignes de Rémi, à la demande de Frédéric D.', hash: 'prompts', prompt: 'pp-r1', audience: 'admins', read: {} }, true);
}
function seedReleases() {
  const tg = (v, n) => TARGETS.map((t, i) => ({ target: t, size: +(n + i * .35).toFixed(1), sha: hex(4), sig: true }));
  return {
    channels: { stable: '0.4.0', canary: '0.4.1-rc.2' },
    policy: { auto: true, window: 'creuses', drain: true, probation: 10 },
    list: [
      { version: '0.4.1-rc.2', channel: 'canary', date: '2026-12-16', status: 'active', notes: 'Reprise du flux plus rapide après coupure ; correctif du rejeu SQLite quand le disque est plein.', targets: tg('0.4.1-rc.2', 6.1) },
      { version: '0.4.0', channel: 'stable', date: '2026-12-09', status: 'active', notes: 'Usage normalisé en delta pour les trois CLI ; drain avant mise à jour ; slots configurables.', targets: tg('0.4.0', 6.0) },
      { version: '0.3.2', channel: 'stable', date: '2026-11-28', status: 'remplacee', notes: 'Premier runner signé ed25519 ; rollback automatique si le démarrage échoue.', targets: tg('0.3.2', 5.7) },
    ],
  };
}
function seed() {
  const m = (uuid, name, target, labels, version, channel, owner, reserved, slots, engines, online) => ({ uuid, name, target, os: TARGET_OS[target], labels, version, channel, owner, reserved, slots, engines, online });
  return {
    v: 1,
    personas: clone(D.personas),
    users: [
      { id: 'u-fred', username: 'fred', first: 'Frédéric', last: 'D.', name: 'Frédéric D.', email: 'fred@exemple.fr', role: 'admin', methods: ['google', 'mdp'], status: 'actif', seen: 'il y a 2 min', grad: GRAD[0] },
      { id: 'u-sarah', username: 'sarah.martin', first: 'Sarah', last: 'Martin', name: 'Sarah Martin', email: 'sarah.martin@exemple.fr', role: 'user', methods: ['github'], status: 'actif', seen: 'il y a 1 h', grad: GRAD[1] },
      { id: 'u-paul', username: 'paul.lemoine', first: 'Paul', last: 'Lemoine', name: 'Paul Lemoine', email: 'paul.lemoine@exemple.fr', role: 'superviseur', methods: ['mdp'], status: 'actif', seen: 'hier', grad: GRAD[2] },
      { id: 'u-nadia', username: 'nadia.benali', first: 'Nadia', last: 'Benali', name: 'Nadia Benali', email: 'nadia.benali@exemple.fr', role: 'user', methods: [], status: 'invite', seen: '—', grad: GRAD[3], expires: Date.now() + 60 * 3600e3 },
    ],
    machines: [
      m('0193f4c2-7a1e-7c4b-9d2e-5b1a8f0e3c71', 'atelier', TARGETS[0], ['linux', 'x86_64'], '0.4.0', 'stable', null, false, 2, ['claude', 'codex', 'vibe'], true),
      m('0193f4c3-0b77-7e19-a4f0-2c6d9e81b5a2', 'labo-iot', TARGETS[1], ['linux', 'iot'], '0.4.0', 'stable', null, false, 1, ['agy', 'claude'], true),
      m('0193f8a1-3d02-7a6c-8e15-9f4b2c7d0e64', 'poste-ui', TARGETS[3], ['macos', 'ui'], '0.4.0', 'canary', 'u-sarah', true, 2, ['agy', 'claude', 'vibe'], true),
      m('0194027e-91c5-7b30-b6d8-1e2f3a4c5d96', 'portable-fred', TARGETS[4], ['windows'], '0.3.2', 'stable', 'u-fred', false, 1, ['claude', 'codex'], false),
    ],
    auth: { signup: 'validation', password: true, google: { on: true, domains: ['exemple.fr'] }, github: { on: true, orgs: ['stt-lab'] }, autoCreate: false, userEnroll: false, sessionHours: 12 },
    projects: seedProjects(),
    git: seedGit(),
    notifs: seedNotifs(),
    threads: {
      'stt-cockpit/reunion': { msgs: [{ id: 'w1', from: 'system', at: Date.now(), text: 'Fil partagé de l’équipe. Mentionne une persona avec @ pour lui parler, par exemple « @Camille prépare un plan pour exporter la télémétrie en CSV ». Camille découpe la demande en tâches et attend ta validation.' }].concat(seedReunion()), read: {} },
    },
    plans: {},
    drafts: {},
    activity: {},
    tasks: seedTasks(),
    releases: seedReleases(),
    usage: { day: today(), tokens: 0, machineMs: 0, humanMs: 0, byUser: {} },
    ui: { thread: {}, composerH: null, ai: 'claude', editId: null },
    session: null,
  };
}
function seedSujets() {
  const d = n => Date.now() - n * 86400e3;
  const h = (at, what, by) => ({ at, what, by });
  return [
    { id: 's-01', project: 'stt-cockpit', titre: 'Export CSV de la consommation par mois', desc: 'Les responsables de budget veulent un export mensuel : tokens, temps machine et temps humain par personne et par persona, pour le rapprocher des factures des fournisseurs.', prio: 'haute', assignee: 'u-fred', by: 'u-paul', created: d(0.15), thread: null, lots: [], history: [h(d(0.15), 'créé et assigné à Frédéric D.', 'Paul Lemoine')] },
    { id: 's-02', project: 'telemetrie-labo', titre: 'Alertes de seuil sur les sondes de température', desc: 'Prévenir quand une sonde du labo dépasse son seuil plus de cinq minutes d’affilée, sans noyer l’équipe sous les alertes.', prio: 'normale', assignee: 'u-fred', by: 'u-fred', created: d(1.1), thread: 'telemetrie-labo/u-fred:camille#s-02', lots: [], history: [h(d(1.1), 'créé', 'Frédéric D.'), h(d(1.05), 'cadrage commencé', 'Frédéric D.')] },
    { id: 's-03', project: 'stt-cockpit', titre: 'Runner v0 sur les machines du labo', desc: 'Premier runner Rust : enrôlement, exécution des CLI et télémétrie sur les machines Linux et macOS du labo.', prio: 'haute', assignee: 'u-fred', by: 'u-paul', created: d(9), thread: null, lots: ['L1 · Runner v0'], history: [h(d(9), 'créé et assigné à Frédéric D.', 'Paul Lemoine'), h(d(8), 'plan validé : lot L1 · Runner v0', 'Frédéric D.')] },
    { id: 's-04', project: 'stt-missions', titre: 'Briefing radio de la mission 3', desc: 'Écrire le briefing de la mission 3 et ses trois voix radio, dans le ton des briefings M2.', prio: 'normale', assignee: 'u-sarah', by: 'u-paul', created: d(0.4), thread: null, lots: [], history: [h(d(0.4), 'créé et assigné à Sarah Martin', 'Paul Lemoine')] },
    { id: 's-05', project: 'stt-cockpit', titre: 'Composer lisible en thème clair', desc: 'Le composer du fil reste sombre en thème clair : le rendre lisible sans casser les thèmes de prompt des utilisateurs.', prio: 'basse', assignee: 'u-sarah', by: 'u-sarah', created: d(2), thread: 'stt-cockpit/u-sarah:camille#s-05', lots: [], history: [h(d(2), 'créé', 'Sarah Martin'), h(d(1.9), 'cadrage commencé', 'Sarah Martin')] },
    { id: 's-06', project: 'stt-missions', titre: 'Briefings de la mission M2', desc: 'Parcours, maquette et dialogues radio des briefings du deuxième arc.', prio: 'normale', assignee: 'u-paul', by: 'u-paul', created: d(4), thread: null, lots: ['M2 · Briefings'], history: [h(d(4), 'créé', 'Paul Lemoine'), h(d(3.5), 'plan validé : lot M2 · Briefings', 'Paul Lemoine')] },
    { id: 's-07', project: 'stt-cockpit', titre: 'Choisir le protocole runner ↔ cockpit', desc: 'WebSocket sortant ou gRPC : trancher, puis écrire l’ADR.', prio: 'haute', assignee: 'u-fred', by: 'u-paul', created: d(12), closed: d(6), thread: null, lots: [], history: [h(d(12), 'créé et assigné à Frédéric D.', 'Paul Lemoine'), h(d(6), 'clos : ADR 0007 fusionné', 'Frédéric D.')] },
  ];
}
function seedSujetThreads() {
  const d = n => Date.now() - n * 86400e3;
  const meta = (tok, s, m) => ({ tokens: tok, ms: s * 1000, machine: m, uuid: '7f3c9a10', effort: 'high', model: 'Claude · claude-opus', simulated: true });
  const q = (title, opts) => '\n\n```card\n' + JSON.stringify({ kind: 'decision', title, text: 'Choisis un point de départ, ou réponds librement.', actions: opts.map((o, i) => ({ label: o[0], act: 'choose', arg: o[1], primary: i === 0 })) }) + '\n```';
  const t2 = 'telemetrie-labo/u-fred:camille#s-02', t5 = 'stt-cockpit/u-sarah:camille#s-05';
  return {
    [t2]: { read: { 'u-fred': 1 }, msgs: [
      { id: 'sj2a', from: 'system', at: d(1.05), text: '', card: { kind: 'tache', title: 'Sujet à cadrer : Alertes de seuil sur les sondes de température', text: 'Prévenir quand une sonde du labo dépasse son seuil plus de cinq minutes d’affilée, sans noyer l’équipe sous les alertes.', fields: [['Projet', 'Télémétrie du labo'], ['Priorité', 'Normale'], ['Créé par', 'Frédéric D.']] } },
      { id: 'sj2b', from: 'p:camille', at: d(1.05) + 40e3, status: 'done', meta: meta(2900, 14, 'labo-iot'), text: 'Je prends le sujet. Avant de découper, trois points à cadrer :\n\n1. **Seuils** : un seuil par sonde, ou un seuil par salle ?\n2. **Canal** : notification du cockpit seulement, ou aussi un message dans le fil de l’équipe ?\n3. **Critère de fin** : je propose « une alerte arrive en moins d’une minute après les cinq minutes de dépassement, et une seule par épisode ».' + q('Seuils des alertes', [['Par sonde', 'Un seuil par sonde, réglable dans le cockpit.'], ['Par salle', 'Un seuil par salle, commun à toutes ses sondes.']]) },
    ] },
    [t5]: { read: { 'u-sarah': 3 }, msgs: [
      { id: 'sj5a', from: 'system', at: d(1.9), text: '', card: { kind: 'tache', title: 'Sujet à cadrer : Composer lisible en thème clair', text: 'Le composer du fil reste sombre en thème clair : le rendre lisible sans casser les thèmes de prompt des utilisateurs.', fields: [['Projet', 'STT Cockpit'], ['Priorité', 'Basse'], ['Créé par', 'Sarah Martin']] } },
      { id: 'sj5b', from: 'p:camille', at: d(1.9) + 30e3, status: 'done', meta: meta(2400, 11, 'atelier-01'), text: 'Je prends le sujet. Deux questions : faut-il que les thèmes de prompt existants restent prioritaires sur le thème clair ? Et le critère de fin, contraste AA sur le composer dans les deux thèmes, te va ?' },
      { id: 'sj5c', from: 'u:u-sarah', at: d(0.3), text: 'Oui, le thème de prompt choisi reste prioritaire. Contraste AA dans les deux thèmes, c’est bon.' },
      { id: 'sj5d', from: 'p:camille', at: d(0.3) + 50e3, status: 'done', plan: 'pl-sj05', meta: meta(3100, 16, 'atelier-01'), text: 'Merci, c’est cadré. Voici le découpage : Inès reprend les jetons de couleur du composer, Léa les applique et ajoute un test de contraste, Rémi relit. Valide-le pour lancer la réalisation.' },
    ] },
  };
}
function seedSujetPlans() {
  return { 'pl-sj05': { id: 'pl-sj05', uid: 'u-sarah', project: 'stt-cockpit', thread: 'stt-cockpit/u-sarah:camille#s-05', sujet: 's-05', objectif: 'Composer lisible en thème clair', status: 'propose', at: Date.now() - 0.3 * 86400e3 + 50e3, tasks: [
    { id: 'pl-sj05-1', titre: 'Jetons de couleur du composer en thème clair', persona: 'ines', brief: 'Définir fond, texte, bordure et placeholder du composer en thème clair, avec un contraste AA.', effort: 'medium', est: 45, status: 'a-faire' },
    { id: 'pl-sj05-2', titre: 'Appliquer les jetons et tester le contraste', persona: 'lea', brief: 'Brancher les jetons, garder la priorité du thème de prompt, et ajouter un test de contraste AA.', effort: 'medium', est: 60, status: 'a-faire' },
    { id: 'pl-sj05-3', titre: 'Relire les livrables', persona: 'remi', brief: 'Relecture croisée des livrables du plan.', effort: 'medium', est: 30, status: 'a-faire' } ] } };
}
function load() {
  try {
    const hot = window.claude?.hot?.data?.s;
    const raw = hot || localStorage.getItem(KEY);
    if (raw) { const s = JSON.parse(raw); if (s && s.v === 1) return Object.assign(seed(), s); }
  } catch (e) { /* stockage indisponible : on repart de la démo */ }
  return seed();
}
const store = reactive(load());
if (!store.auth.signup) store.auth.signup = 'validation';
if (!store.activity) store.activity = {};
const defPrefs = () => ({ lang: 'fr', theme: 'systeme', promptTheme: 'cockpit', promptThemes: [], applyMine: false, notifToast: true });
function migrate() {
 if (!store.activity) store.activity = {};
 if (!store.tasks) store.tasks = seedTasks();
 if (!store.projects) store.projects = seedProjects();
 if (!store.git || !Object.keys(store.git).length) store.git = seedGit();
 store.tasks.forEach(t => { if (!t.project) t.project = 'stt-cockpit'; });
 Object.values(store.plans || {}).forEach(pl => { if (!pl.project) pl.project = 'stt-cockpit'; });
 for (const k of Object.keys(store.threads)) if (!k.includes('/')) { store.threads['stt-cockpit/' + k] = store.threads[k]; delete store.threads[k]; }
 if (store.ui.thread) for (const u of Object.keys(store.ui.thread)) if (store.ui.thread[u] && !store.ui.thread[u].includes('/')) store.ui.thread[u] = 'stt-cockpit/' + store.ui.thread[u];
 if (!store.ui.project) store.ui.project = {};
 if (!store.ui.explore) store.ui.explore = {};
 if (!store.ui.viewer) store.ui.viewer = {};
 if (!store.notifs) store.notifs = seedNotifs();
 if (!store.ui.directSeed) {
   store.ui.directSeed = 1;
   for (const x of seedTasks().filter(x => x.direct)) if (!store.tasks.some(y => y.id === x.id)) store.tasks.push(Object.assign(x, { project: 'stt-cockpit' }));
 }
 if (!store.sujets) store.sujets = [];
 if (!store.ui.home) store.ui.home = {};
 // Tâches en cours de la démo : la machine qui les fait tourner (barre d’état de l’application de bureau).
 if (!store.ui.runnerSeed) {
   store.ui.runnerSeed = 1;
   for (const [id, m] of [['t-106', 'atelier'], ['l-301', 'labo-iot']]) { const t = store.tasks.find(x => x.id === id); if (t && t.status === 'en-cours' && !t.machine) t.machine = m; }
 }
 if (!store.ui.sujetSeed) {
   store.ui.sujetSeed = 1;
   for (const x of seedSujets()) if (!store.sujets.some(y => y.id === x.id)) store.sujets.push(x);
   for (const [k, v] of Object.entries(seedSujetThreads())) if (!store.threads[k]) store.threads[k] = v;
   for (const [k, v] of Object.entries(seedSujetPlans())) if (!store.plans[k]) store.plans[k] = v;
 }
 if (!store.ui.richSeed) {
   store.ui.richSeed = 1;
   const r = store.threads['stt-cockpit/reunion']; if (r && !r.msgs.some(m => m.id === 'w2')) r.msgs.push(...seedReunion());
   addDemoDocs(store.git);
 }
 if (!store.releases) store.releases = seedReleases();
 if (!store.ui.fusionSeed) { store.ui.fusionSeed = 1; seedFusion(); }
 if (!store.ui.promptSeed) { store.ui.promptSeed = 1; seedPrompts(); }
 for (const u of store.users) {
  if (!u.username) u.username = u.email.split('@')[0].toLowerCase();
  if (u.seen === undefined) { u.seen = u.last || '—'; const [a, ...b] = u.name.split(' '); u.first = a; u.last = b.join(' '); }
  if (!u.prefs) u.prefs = defPrefs();
  if (!u.avatar) u.avatar = { kind: 'initiales' };
 }
}
migrate();
if (store.usage.day !== today()) store.usage = { day: today(), tokens: 0, machineMs: 0, humanMs: 0, byUser: {} };
let saveT = 0;
function saveNow() { clearTimeout(saveT); saveT = 0; if (SRV.on) return srvSaveUi(); try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} }
watch(store, () => { clearTimeout(saveT); saveT = setTimeout(saveNow, 300); }, { deep: true });
// Une page fermée ou rechargée juste après un changement le garde quand même.
addEventListener('pagehide', () => { if (saveT) saveNow(); });
window.claude?.hot?.snapshot?.(() => ({ s: JSON.stringify(store) }));

const runs = reactive({});          // pid -> { start, thread, ctrl, queued }
const queues = {};
const toasts = reactive([]);
const uiTheme = ref('dark');
const screenUi = reactive({ login: 'login', compteSec: 17 });
/* ---------- application installable (PWA) ----------
   pwa.js, chargé avant ce fichier dans la version installable, enregistre le service worker et relaie ici
   l'invite d'installation et l'arrivée d'une nouvelle version. Dans l'artefact Claude, sans manifeste, rien ne s'affiche. */
const APP_VERSION = window.STT_PWA?.version || 'prototype';
const pwa = reactive({
  manifest: !!document.querySelector('link[rel="manifest"]'),
  standalone: matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true,
  canPrompt: !!window.STT_PWA?.deferred, update: !!window.STT_PWA?.waiting, online: navigator.onLine,
});
addEventListener('stt-pwa', () => { pwa.canPrompt = !!window.STT_PWA?.deferred; pwa.update = !!window.STT_PWA?.waiting; pwa.standalone = pwa.standalone || !!window.STT_PWA?.installed; });
addEventListener('online', () => { pwa.online = true; });
addEventListener('offline', () => { pwa.online = false; });
matchMedia('(display-mode: standalone)').addEventListener?.('change', e => { if (e.matches) pwa.standalone = true; });
const installHelp = ref(false), aboutOpen = ref(false), runnerCard = ref(null);
function browserKind() {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (/Firefox\//.test(ua) || /FxiOS/.test(ua)) return /Android/.test(ua) ? 'firefox-android' : /Windows/.test(ua) ? 'firefox-windows' : ios ? 'ios' : 'firefox-autre';
  if (ios) return 'ios';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Chrome\//.test(ua)) return /Android/.test(ua) ? 'chrome-android' : 'chrome';
  if (/Safari\//.test(ua) && /Macintosh/.test(ua)) return 'safari-mac';
  return 'autre';
}
async function installApp() {
  const d = window.STT_PWA?.deferred;
  if (!d) { installHelp.value = true; return; }
  window.STT_PWA.deferred = null; pwa.canPrompt = false;
  try { d.prompt(); const r = await d.userChoice; if (r?.outcome === 'accepted') toast('STT Cockpit s’installe : retrouve-le parmi tes applications.', 'good'); }
  catch (e) { installHelp.value = true; }
}
function applyUpdate() { window.STT_PWA?.applyUpdate?.(); }   // sous-écran courant, pour le code RG_XX
function toast(text, kind = '') { const t = { id: Math.random(), text, kind }; toasts.push(t); setTimeout(() => toasts.splice(toasts.indexOf(t), 1), 4200); }

/* ---------- mode serveur (lot W) ----------
   Servie par un serveur du cockpit (server.js le détecte), l'interface travaille sur ses données : comptes, projets,
   personas, sujets et notifications viennent de l'API et des événements en direct, et rien n'est gardé dans le
   navigateur sauf les préférences d'affichage. Les écrans pas encore branchés montrent un panneau d'attente plutôt que
   les données de la démo. Hors serveur, rien ne change : c'est la démo du prototype. */
const SRVX = window.STTServer || null;
const SRV = reactive({ on: false, info: null, live: 'off', loading: false, error: '', link: null, settings: { user_enroll: false, require_2fa_admins: false }, mfa: null, catalog: null,
  ssoCode: null, ssoError: '', ssoTested: null, mfaPending: null, usageTick: 0, releasesTick: 0, auditNew: null, prompts: null, tasks: {}, lots: {}, plans: {}, machines: [], ...srvThreadState() });
/** État des fils (W2) : fils connus par id, id par clé du prototype, exécutions en cours, projets chargés, consommation, fichiers lus. */
function srvThreadState() { return { threads: {}, keys: {}, runs: {}, loaded: {}, asked: {}, msgs: {}, usage: null, files: {}, repo: {}, dir: null }; }
const SRV_UI = 'stt-cockpit-serveur-v1';
/** Écrans branchés sur le serveur ; les autres attendent la suite du lot W. */
const SRV_WIRED = ['accueil', 'equipe', 'taches', 'projets', 'projet', 'acces', 'compte', 'machines', 'personas', 'persona', 'consommation', 'releases', 'audit', 'prompts'];
const SRV_TASK = { 'a-faire': 'a-faire', prete: 'a-faire', 'en-cours': 'en-cours', 'en-revue': 'revue', terminee: 'fait', bloquee: 'bloquee', echec: 'echec', annulee: 'annule' };
/** État de la demande de fusion d'une tâche (S3), pour le kanban et sa fiche. */
const SRV_MERGE = { ouverte: ['revue ouverte', 'warn'], 'revue-approuvee': ['relue, à valider', 'warn'], 'revue-validee': ['revue validée, fusion attendue', 'warn'],
  'a-autoriser': ['fusion à autoriser', 'warn'], refusee: ['fusion refusée', 'bad'], 'a-fusionner': ['fusion autorisée', 'warn'], 'en-cours': ['fusion en cours', 'warn'], fusionnee: ['fusionnée', 'off'], conflit: ['conflit', 'bad'], 'tests-ko': ['vérification en échec', 'bad'], erreur: ['erreur de fusion', 'bad'] };
const SRV_PLAN = { proposee: 'propose', validee: 'en-cours', refusee: 'refuse', remplacee: 'remplacee' };
const SRV_ACCESS = { 'read-only': 'lecture', 'docs-only': 'docs', write: 'ecriture' };
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

function srvSaved() { try { return JSON.parse(localStorage.getItem(SRV_UI) || '{}') || {}; } catch (e) { return {}; } }
/** Préférences d'affichage et état de l'interface : seules données gardées dans le navigateur en mode serveur. */
function srvSaveUi() {
  try {
    const saved = srvSaved(), me = me_();
    const prefs = Object.assign({}, saved.prefs || {}, me ? { [me.id]: me.prefs } : {});
    // Avatar et couleur des initiales : propres à ce navigateur, comme les préférences.
    const looks = Object.assign({}, saved.looks || {}, me ? { [me.id]: { avatar: me.avatar, grad: me.grad } } : {});
    localStorage.setItem(SRV_UI, JSON.stringify({ ui: store.ui, prefs, looks }));
  } catch (e) { /* stockage indisponible */ }
}
/** Données vides du mode serveur : rien de la démo, sauf les personas du pack pour l'écran de connexion. */
function srvSeed() {
  const s = seed();
  Object.assign(s, { users: [], projects: [], sujets: [], notifs: [], tasks: [], plans: {}, threads: {}, machines: [], activity: {}, drafts: {}, git: {}, session: null });
  const ui = srvSaved().ui;
  if (ui) Object.assign(s.ui, ui);
  Object.assign(s.ui, { directSeed: 1, sujetSeed: 1, runnerSeed: 1, richSeed: 1, project: s.ui.project || {}, explore: s.ui.explore || {}, viewer: s.ui.viewer || {}, home: s.ui.home || {}, thread: s.ui.thread || {}, recentCmds: s.ui.recentCmds || {} });
  return s;
}
function srvReset() {
  const s = srvSeed();
  Object.keys(store).forEach(k => delete store[k]);
  Object.assign(store, s);
  Object.assign(SRV, { tasks: {}, lots: {}, plans: {}, machines: [], ...srvThreadState() });
}

// ---- correspondances serveur -> prototype ----
function srvUser(x, i = 0) {
  const prev = store.users.find(u => u.id === x.id), look = srvSaved().looks?.[x.id];
  const [first, ...rest] = String(x.name || x.email || '?').split(' ');
  return Object.assign(prev || {}, {
    id: x.id, name: x.name, first, last: rest.join(' '), email: x.email || prev?.email || '', username: String(x.email || x.name).split('@')[0].toLowerCase(),
    role: x.role, status: !x.status || x.status === 'actif' ? 'actif' : 'suspendu',
    methods: [...(x.has_password === false ? [] : ['mdp']), ...(x.sso || (x.identities || []).map(i => i.provider))], mfa: 'mfa' in x ? !!x.mfa : prev?.mfa || false, seen: 'last_login_at' in x ? (x.last_login_at ? relTime(x.last_login_at) : 'jamais') : prev?.seen || '—',
    sessions: x.sessions ?? prev?.sessions ?? 0, created: x.created_at || prev?.created,
    grad: prev?.grad || look?.grad || GRAD[i % GRAD.length], prefs: prev?.prefs || srvSaved().prefs?.[x.id] || defPrefs(), avatar: prev?.avatar || look?.avatar || { kind: 'initiales' },
  });
}
function srvProject(x) {
  return { id: x.id, name: x.name, desc: x.description || '', owner: x.supervisor_id, members: x.members || [], personas: x.personas || [], status: x.status, repo: x.repo_url, branch: x.main_branch, launch: x.launch_mode || 'auto', created: x.created_at,
    repoState: x.repo_state || 'pret', repoNote: x.repo_note || '', repoStack: x.repo_stack || null };
}
/* Nouveau projet (RG_33_16 à RG_33_19) : piles des gabarits du premier commit, et états d'un dépôt qui l'attend. */
const STACKS = [['node', 'Node.js et TypeScript'], ['java-maven', 'Java avec Maven'], ['java-gradle', 'Java avec Gradle'], ['rust', 'Rust'], ['python', 'Python'], ['autre', 'Autre pile']];
const REPO_STATE = { 'a-initialiser': ['dépôt à initialiser', 'warn'], 'en-cours': ['initialisation du dépôt', 'info'], echec: ['initialisation en échec', 'bad'] };
/** Démo : fichiers du premier commit, à l'image des gabarits du pack (pack/templates/projet). */
function demoInitFiles(name, desc, branch, stack) {
  const label = (STACKS.find(x => x[0] === stack) || STACKS[5])[1];
  const ignore = { node: 'node_modules/\ndist/\ncoverage/\n', 'java-maven': 'target/\n*.class\n', 'java-gradle': '.gradle/\nbuild/\n*.class\n', rust: 'target/\n', python: '__pycache__/\n.venv/\n.pytest_cache/\n', autre: '' }[stack] || '';
  const check = { node: 'npm ci\nnpm test', 'java-maven': 'mvn -B -q verify', 'java-gradle': 'gradle check', rust: 'cargo test', python: 'python3 -m pytest -q', autre: 'echo "Vérification à compléter."' }[stack];
  return {
    'README.md': `# ${name}\n\n${desc || 'Description à compléter.'}\n\n## Travail avec STT Cockpit\n\nLes consignes des agents sont dans AGENTS.md ; .stt/check est la vérification lancée avant chaque fusion dans ${branch}.\n`,
    'AGENTS.md': `# Consignes des agents · ${name}\n\n## Travail\n\n- Chaque tâche se fait dans son worktree, sur sa branche persona/… : ne pousse jamais sur ${branch}.\n- Ne commite jamais de secret.\n\n## Livraison\n\n- Une autre persona relit ; la fusion attend l’autorisation du DP, et .stt/check doit passer.\n\n## Pile\n\n- ${label}.\n`,
    'CLAUDE.md': `# ${name}\n\nLes consignes de ce dépôt sont dans AGENTS.md :\n\n@AGENTS.md\n`,
    '.gitignore': `.env\n.env.*\n.DS_Store\n*.log\n${ignore}`,
    '.stt/check': `#!/bin/sh\n# Vérification lancée par STT Cockpit avant chaque fusion.\nset -e\n${check}\n`,
  };
}
/** Fiche du serveur (format du pack) à la forme du prototype ; `srv` garde la fiche telle quelle. `fresh` : sans l'objet déjà connu. */
function srvPersona(x, fresh = false) {
  const prev = fresh ? {} : store.personas.find(p => p.id === x.id) || D.personas.find(p => p.id === x.id) || {};
  const roleKey = String(x.prompt || '').replace(/^prompts\//, '').replace(/\.md$/, '') || slug(x.role || '');
  return Object.assign({}, prev, {
    srv: x, extra: x.consignes || '', isDefault: !!SRV.catalog?.templates?.some(t => t.id === x.id),
    id: x.id, prenom: x.name, role: cap(x.role || prev.role || ''), roleKey, aliases: x.aliases || [], engine: x.provider, model: x.model || 'défaut',
    effort: x.effort, min: x.effort_bounds?.[0] || prev.min, max: x.effort_bounds?.[1] || prev.max, access: SRV_ACCESS[x.access] || prev.access, paths: x.paths || [],
    reviewer: x.review_by || '', budget: { tok: x.budget?.tokens_per_day, usdDay: x.budget?.usd_equiv_per_day, usdTask: x.budget?.usd_equiv_per_task },
    icon: x.icone?.id || prev.icon || 'robot', color: x.icone?.couleur || prev.color || 'cyan', status: x.status === 'archived' ? 'archived' : 'active', version: x.version,
    placement: x.placement?.machine ? { mode: 'machine', machine: x.placement.machine, labels: [] } : x.placement?.labels?.length ? { mode: 'labels', labels: x.placement.labels, machine: '' } : { mode: 'toutes', labels: [], machine: '' },
  });
}
/** Modèles de rôle de l'éditeur (RG_30_04) : les fiches du pack du serveur, avec le libellé du prototype quand il existe. */
function srvTemplates() {
  return (SRV.catalog?.templates || []).map(t => { const p = srvPersona(t, true); const d = D.templates.find(x => x.roleKey === p.roleKey); return { ...p, label: d?.label || p.role }; });
}
/** Fiche du serveur depuis le formulaire de l'éditeur ; les champs que l'éditeur ne montre pas (commandes, revue croisée) restent. */
function srvPersonaBody(f, raw = {}) {
  const { status, version, ...keep } = raw || {};
  const role = f.role.trim();
  const body = Object.assign(keep, {
    id: f.id, name: f.prenom.trim(), aliases: f.aliases || [], role: role.charAt(0).toLowerCase() + role.slice(1), provider: f.engine,
    model: !f.model || f.model === 'défaut' ? null : f.model, effort: f.effort, effort_bounds: [f.min, f.max],
    access: { lecture: 'read-only', docs: 'docs-only', ecriture: 'write' }[f.access], paths: f.access === 'lecture' ? [] : [...f.paths],
    placement: f.placement.mode === 'labels' ? { labels: [...f.placement.labels] } : f.placement.mode === 'machine' && f.placement.machine ? { machine: f.placement.machine } : {},
    prompt: `prompts/${f.roleKey}.md`, review_by: f.reviewer || null,
    budget: { tokens_per_day: Math.round(Number(f.budget.tok)), usd_equiv_per_day: Number(f.budget.usdDay), usd_equiv_per_task: Number(f.budget.usdTask) },
    icone: { id: f.icon, couleur: f.color },
  });
  if (f.extra?.trim()) body.consignes = f.extra.trim(); else delete body.consignes;
  // Prompt de rôle propre (RG_30_19) : il suit le modèle de rôle ; changer de modèle revient au prompt du pack.
  if (raw?.prompt && body.prompt !== raw.prompt) delete body.prompt_text;
  return body;
}
/** Machines où une fiche peut tourner : moteur disponible d'après la sonde, placement respecté. */
function srvEligible(f) {
  return SRV.machines.filter(m => srvEngines(m).some(h => h.id === f.engine && h.ok)
    && (f.placement.mode === 'toutes' || (f.placement.mode === 'labels' && f.placement.labels.every(l => (m.labels || []).includes(l))) || (f.placement.mode === 'machine' && f.placement.machine === m.uuid)));
}
/** RG_30_16 : modèles annoncés par au moins une machine éligible au placement choisi. */
function srvModels(f) { return [...new Set(srvEligible(f).flatMap(m => srvEngines(m).find(h => h.id === f.engine)?.models || []))]; }
/** Personas du serveur, archivées comprises, après une opération qui en touche plusieurs. */
async function srvReloadPersonas() {
  const r = await SRVX.api('/personas?archived=1');
  store.personas.splice(0, store.personas.length, ...r.personas.map(x => srvPersona(x)));
}
function srvSujet(x) {
  const prev = store.sujets.find(s => s.id === x.id);
  return Object.assign(prev || { history: [] }, {
    id: x.id, project: x.project_id, titre: x.title, desc: x.description || '', prio: x.priority, assignee: x.assignee_id, by: x.created_by, created: x.created_at,
    closed: x.closed_at || undefined, abandoned: x.abandoned_at || undefined, thread: x.cadrage_thread_id, lots: [],
    srv: { state: x.state, waiting: !!x.waiting, last: x.last_activity || x.updated_at || x.created_at },
  });
}
function srvNotif(n) {
  const uid = n.user_id, l = n.link || {};
  return { id: n.id, at: n.created_at, level: n.level, title: n.title, text: n.text, hash: l.screen || 'accueil', tab: l.tab, project: n.project_id, sujet: l.sujet_id, task: l.task_id,
    srvThread: l.thread_id, prompt: l.prompt_id, read: n.read_at ? { [uid]: true } : {}, audience: uid, srv: true };
}
/** Prompts versionnés (admins) : relus après une proposition, une décision, un rétablissement ou une fiche modifiée. */
let srvPromptsT = 0;
function srvLoadPrompts() {
  if (!SRV.on || me_()?.role !== 'admin') return;
  clearTimeout(srvPromptsT);
  srvPromptsT = setTimeout(() => SRVX.api('/prompts').then(r => { SRV.prompts = r; }).catch(() => {}), 150);
}
function srvUpsert(list, item, key = 'id') { const i = list.findIndex(x => x[key] === item[key]); if (i < 0) list.push(item); else list[i] = item; return item; }

// ---- données dérivées des sujets (accueil) ----
function srvTasksOf(s) {
  const lots = new Set(Object.values(SRV.lots).filter(l => l.sujet_id === s.id).map(l => l.id));
  return Object.values(SRV.tasks).filter(t => lots.has(t.lot_id)).map(t => ({ id: t.id, titre: t.title, persona: t.assignee, status: SRV_TASK[t.status] || 'a-faire', code: t.code }));
}
function srvSujetInfo(s) {
  const ts = srvTasksOf(s).filter(t => t.status !== 'annule');
  const pending = Object.values(SRV.plans).find(p => p.sujet_id === s.id && p.status === 'proposee') || null;
  return { state: s.srv.state, total: ts.length, done: ts.filter(t => t.status === 'fait').length, open: ts.filter(t => ['a-faire', 'en-cours', 'revue'].includes(t.status)).length,
    pending, waiting: s.srv.state === 'cadrage' && s.srv.waiting && !pending, lastAt: s.srv.last };
}

// ---- connexion, chargement, événements ----
async function srvLoadProject(id) {
  const [d, plans, board] = await Promise.all([SRVX.api(`/projects/${id}`), SRVX.api(`/projects/${id}/plans`), SRVX.api(`/projects/${id}/tasks`)]);
  d.people.forEach((p, i) => { if (!store.users.some(u => u.id === p.id && u.email)) srvUpsert(store.users, srvUser(p, store.users.length + i)); });
  srvUpsert(store.projects, srvProject(d.project));
  for (const p of plans.plans) SRV.plans[p.id] = p;
  for (const l of board.lots) SRV.lots[l.id] = l;
  for (const t of board.tasks) SRV.tasks[t.id] = t;
}
/** Charge tout ce que les écrans branchés montrent. `quiet` : rechargement après une reconnexion. */
async function srvHydrate(quiet = false) {
  if (!quiet) SRV.loading = true;
  try {
    const me = (await SRVX.api('/auth/me')).user;
    srvUpsert(store.users, srvUser(me));
    SRV.mfa = me.mfa || null;
    const admin = me.role === 'admin';
    // RG_29_15 : un admin sans second facteur, quand le réglage l'exige, n'a pas les routes d'admin (403 mfa_required).
    const asAdmin = (path, empty) => (admin ? SRVX.api(path).catch(e => { if (e.code === 'mfa_required') return empty; throw e; }) : Promise.resolve(empty));
    const [projects, personas, sujets, notes, machines, users, settings, catalog, prompts] = await Promise.all([
      SRVX.api('/projects'), SRVX.api('/personas?archived=1'), SRVX.api('/sujets?assignee=all&state=tous'), SRVX.api('/notifications'), SRVX.api('/machines'),
      asAdmin('/users', { users: [] }), SRVX.api('/settings'),
      // Éditeur des personas (admins) : modèles de rôle, prompts et prénoms du pack du serveur.
      asAdmin('/personas/catalog', null),
      // RG_30_18 : prompts versionnés et propositions de la cheffe de projet (admins).
      asAdmin('/prompts', null),
    ]);
    SRV.settings = settings.settings;
    SRV.catalog = catalog;
    SRV.prompts = prompts;
    users.users.forEach((u, i) => srvUpsert(store.users, srvUser(u, i)));
    store.personas.splice(0, store.personas.length, ...personas.personas.map(srvPersona));
    store.projects.splice(0, store.projects.length, ...projects.projects.map(srvProject));
    const again = Object.keys(SRV.loaded);
    Object.assign(SRV, { tasks: {}, lots: {}, plans: {}, ...srvThreadState() });
    await Promise.all(projects.projects.map(p => srvLoadProject(p.id)));
    store.sujets.splice(0, store.sujets.length, ...sujets.sujets.map(srvSujet));
    store.notifs.splice(0, store.notifs.length, ...notes.notifications.map(srvNotif));
    SRV.machines = machines.machines;
    store.session = me.id;
    SRV.error = '';
    // Fils déjà ouverts avant une coupure : rechargés, des messages ont pu arriver entre-temps.
    again.forEach(pid => srvLoadThreads(pid));
  } catch (e) {
    if (e.status === 401) return srvSignedOut('Session expirée : reconnecte-toi.');
    SRV.error = e.message;
    if (!quiet) throw e;
  } finally {
    SRV.loading = false;
  }
}
async function srvLogin(email, password) {
  const r = await SRVX.api('/auth/login', { body: { email, password }, anonymous: true });
  // RG_29_15 : second facteur attendu ; l'écran de connexion demande le code.
  if (r.mfa_required) return r;
  return srvLoginDone(r);
}
/** Second temps de la connexion : le code de l'application ou un code de secours. */
async function srvLogin2fa(mfaToken, code) {
  const r = await SRVX.api('/auth/login/2fa', { body: { mfa_token: mfaToken, code }, anonymous: true });
  await srvLoginDone(r);
  if (r.mfa_used === 'recovery') toast(`Code de secours utilisé : il t’en reste ${r.recovery_left}. Régénère-les dans Mon compte s’il en reste peu.`, r.recovery_left <= 3 ? 'warn' : '');
  return r;
}
async function srvLoginDone(r) {
  SRVX.setToken(r.token);
  await srvHydrate();
  SRVX.connect();
  toast(`Bienvenue, ${r.user.name.split(' ')[0]}.`);
  if (!SRV_WIRED.includes(location.hash.slice(1))) location.hash = 'accueil';
}
/**
 * Lien d'invitation ou de réinitialisation (`#invitation/<jeton>`, `#reinitialisation/<jeton>`) : retiré de l'adresse
 * aussitôt, pour qu'il ne reste ni dans l'historique ni à l'écran, puis montré par l'écran de connexion.
 */
function srvTakeLink() {
  // Retour du SSO (RG_29_06) : le code s'échange contre le résultat ; il quitte l'adresse aussitôt.
  const r = /^#sso\/([\w-]{20,})$/.exec(location.hash);
  if (r && SRV.on) {
    SRV.ssoCode = r[1];
    history.replaceState(null, '', location.pathname + location.search);
    return true;
  }
  const m = /^#(invitation|reinitialisation)\/(stt[ir]_[\w-]{20,})$/.exec(location.hash);
  if (!m || !SRV.on) return false;
  SRV.link = { kind: m[1] === 'invitation' ? 'invitation' : 'reinit', token: m[2] };
  history.replaceState(null, '', location.pathname + location.search + (store.session ? '#accueil' : ''));
  return true;
}
const SSO_NAME = { google: 'Google', github: 'GitHub' };
/** Départ vers Google ou GitHub : `test` (admin) essaie les réglages sans se connecter (RG_16_16). */
async function srvSsoStart(provider, mode = 'login') {
  const r = await SRVX.api(`/auth/sso/${provider}/start`, { body: { mode }, anonymous: mode !== 'test' });
  location.href = r.url;
}
/**
 * Retour du SSO : session ouverte, second facteur attendu (l'écran de connexion demande le code), test des réglages
 * réussi, ou refus motivé. Rien n'est gardé dans l'adresse.
 */
async function srvSsoReturn() {
  const code = SRV.ssoCode;
  SRV.ssoCode = null;
  let r;
  try { r = await SRVX.api('/auth/sso/exchange', { body: { code }, anonymous: true }); }
  catch (e) { SRV.ssoError = e.message; return false; }
  const via = SSO_NAME[r.provider] || 'SSO';
  if (r.kind === 'session') {
    await srvAdopt(r.token);
    toast(r.how === 'invitation' ? `Bienvenue, ${r.user.name.split(' ')[0]}. Ton compte est créé, avec ${via}.` : r.how === 'creation' ? `Bienvenue, ${r.user.name.split(' ')[0]}. Compte créé avec ${via}.`
      : r.how === 'liaison' ? `${via} est désormais lié à ton compte.` : `Bienvenue, ${r.user.name.split(' ')[0]}.`, r.how === 'lie' ? '' : 'good');
    return true;
  }
  if (r.kind === 'mfa') { SRV.mfaPending = { token: r.mfa_token, via }; return false; }
  if (r.kind === 'test') { SRV.ssoTested = { provider: r.provider, email: r.email }; return 'test'; }
  if (r.mode === 'test') { SRV.ssoTested = { provider: r.provider, error: r.message }; return 'test'; }
  SRV.ssoError = `${via} : ${r.message}`;
  return false;
}
/** Session ouverte par le serveur pour un compte tout juste créé (invitation acceptée) : elle remplace la session en cours. */
async function srvAdopt(token) {
  SRVX.disconnect();
  srvReset();
  SRVX.setToken(token);
  await srvHydrate();
  SRVX.connect();
  location.hash = 'accueil';
}
async function srvSetup(f) {
  await SRVX.api('/setup', { body: { email: f.email, name: f.name, password: f.pwd }, anonymous: true });
  SRV.info.setup_required = false;
  await srvLogin(f.email, f.pwd);
}
/** Fin de session locale : jeton oublié, données vidées, retour à l'écran de connexion. */
function srvSignedOut(message) {
  const had = !!SRVX.token || !!store.session;
  SRVX.disconnect();
  SRVX.setToken(null);
  srvReset();
  srvWasLive = false;
  if (message && had) { SRV.error = message; toast(message, 'warn'); }
}
async function srvLogout() {
  try { await SRVX.api('/auth/logout', { body: {} }); } catch (e) { /* jeton déjà invalide */ }
  srvSignedOut('');
}
let srvWasLive = false;
function srvEvent(ev) {
  const me = me_();
  switch (ev.type) {
    case 'hello':
      // Après une coupure, des événements ont pu se perdre : on recharge.
      if (srvWasLive) srvHydrate(true);
      srvWasLive = true;
      break;
    case 'sujet.updated': srvUpsert(store.sujets, srvSujet(ev.sujet)); break;
    case 'project.updated':
      if (store.projects.some(p => p.id === ev.project.id) || ev.project.members?.includes(me?.id) || ev.project.supervisor_id === me?.id || me?.role === 'admin') srvLoadProject(ev.project.id).catch(() => {});
      break;
    case 'project.deleted': { const i = store.projects.findIndex(p => p.id === ev.project_id); if (i >= 0) store.projects.splice(i, 1); break; }
    case 'plan.updated': SRV.plans[ev.plan.id] = ev.plan; break;
    case 'message.created': srvOnMessage(ev.message); break;
    case 'run.updated':
      srvRun(ev.run);
      if (!['queued', 'running'].includes(ev.run.status) && ev.run.user_id === me?.id) srvUsageSoon();
      if (!['queued', 'running'].includes(ev.run.status)) SRV.usageTick++;
      break;
    case 'run.event': srvRunEvent(ev); break;
    case 'card.answered': srvAnswered(ev.message_id, ev.card, ev.answer); break;
    case 'task.updated':
      srvPutTask(ev.task, true);
      // Tâche d'un lot pas encore connu (plan qui vient d'être validé) : le kanban du projet est relu.
      if (!SRV.lots[ev.task.lot_id]) srvBoardSoon(ev.task.project_id);
      break;
    case 'machine.updated': if (ev.machine) srvUpsert(SRV.machines, ev.machine, 'uuid'); break;
    case 'machine.removed': { const i = SRV.machines.findIndex(m => m.uuid === ev.uuid); if (i >= 0) SRV.machines.splice(i, 1); break; }
    case 'release.updated': SRV.releasesTick++; break;
    case 'audit.created': SRV.auditNew = ev.entry; break;
    case 'prompts.updated': srvLoadPrompts(); break;
    case 'persona.updated': srvUpsert(store.personas, srvPersona(ev.persona)); if (SRV.prompts) srvLoadPrompts(); break;
    case 'notification.created': {
      if (store.notifs.some(n => n.id === ev.notification.id)) break;
      const n = srvNotif(ev.notification);
      store.notifs.unshift(n);
      if (store.notifs.length > 200) store.notifs.length = 200;
      // RG_35_04 : une alerte éphémère, sauf si le compte l'a coupée.
      if (me?.prefs?.notifToast !== false) toast(n.title, n.level === 'bad' ? 'bad' : n.level === 'warn' ? 'warn' : n.level === 'good' ? 'good' : '');
      break;
    }
    case 'notification.read':
      for (const n of store.notifs) if (ev.ids === 'all' || ev.ids.includes(n.id)) n.read = { [me?.id]: true };
      break;
  }
}
/** Réponse du serveur à une action : message d'erreur montré tel quel. */
async function srvTry(fn, ok) {
  try { const r = await fn(); if (ok) toast(ok, 'good'); return r; }
  catch (e) { toast(e.message, 'bad'); return null; }
}
async function srvPatchSujet(s, body, ok) {
  const r = await srvTry(() => SRVX.api(`/sujets/${s.id}`, { method: 'PATCH', body }), ok);
  if (r) srvUpsert(store.sujets, srvSujet(r.sujet));
  return r;
}
async function srvHistory(s) {
  try {
    const r = await SRVX.api(`/sujets/${s.id}`);
    srvUpsert(store.sujets, srvSujet(r.sujet));
    s.history = r.history.map(h => ({ at: h.at, what: h.what.charAt(0).toLowerCase() + h.what.slice(1), by: h.by_id ? uName(h.by_id) : 'Cockpit' }));
  } catch (e) { /* l'historique reste celui déjà affiché */ }
}

// ---- fils de l'équipe (W2) ----
// Un fil du serveur prend la clé du prototype : `<projet>/reunion`, `<projet>/<compte>:<persona>`, avec `#<sujet>` en plus
// pour un cadrage, ou `#t-<fil>` pour le fil d'exécution d'une tâche. Les fils des autres comptes (qu'un admin peut lire)
// n'y sont pas.
function srvThreadKey(t) {
  if (!t?.project_id) return null;
  if (t.kind === 'reunion') return `${t.project_id}/reunion`;
  if (t.user_id !== store.session || !t.persona_id) return null;
  return `${t.project_id}/${t.user_id}:${t.persona_id}` + (t.kind === 'cadrage' && t.sujet_id ? '#' + t.sujet_id : t.kind === 'tache' ? '#t-' + t.id : '');
}
const isTaskKey = k => String(k).includes('#t-');
/** Tâche dont c'est le fil d'exécution (la plus récente, si une relance a gardé le fil). */
function srvTaskOfKey(k) {
  if (!SRV.on || !isTaskKey(k)) return null;
  const id = SRV.keys[k];
  return id ? Object.values(SRV.tasks).filter(t => t.thread_id === id).sort((a, b) => b.updated_at - a.updated_at)[0] || null : null;
}
const srvKeyOf = id => srvThreadKey(SRV.threads[id]);
function srvAddThread(t) {
  SRV.threads[t.id] = t;
  // Exécutions en cours du fil (liste des fils) : elles remplacent ce qu'on en savait.
  if (t.active_runs) {
    for (const id of Object.keys(SRV.runs)) if (SRV.runs[id].thread_id === t.id) delete SRV.runs[id];
    for (const r of t.active_runs) srvRun({ ...r, thread_id: t.id });
  }
  const key = srvThreadKey(t);
  if (!key) return null;
  SRV.keys[key] = t.id;
  // Exécutions annoncées avant que le fil soit connu (premier message d'un fil) : leur message « en cours d'écriture ».
  const msgs = thread(key).msgs;
  for (const r of Object.values(SRV.runs)) if (r.thread_id === t.id && !msgs.some(m => m.id === 'run:' + r.id)) msgs.push(reactive(srvStream(r)));
  return key;
}
/** Exécutions finies : un état « en file » arrivé en retard (réponse d'une requête) ne les fait pas revivre. */
const srvEnded = new Set();
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
function srvMachineName(uuid) { return SRV.machines.find(m => m.uuid === uuid)?.name || String(uuid || '—').slice(0, 8); }
/** Chemin d'un projet sur une machine : <dossier du runner>/<projet>[/…], tel que le runner l'annonce (~ pour le dossier personnel). */
function srvProjectDir(m, projectId, ...rest) {
  if (!m?.workdir || !projectId) return null;
  const sep = m.workdir.includes('\\') && !m.workdir.includes('/') ? '\\' : '/';
  return [m.workdir.replace(/[\\/]+$/, ''), projectId, ...rest].join(sep);
}
/** Les machines où un projet peut être cloné, avec le chemin du projet sur chacune (RG_33_05). */
function srvProjectDirs(projectId) {
  return SRV.machines.map(m => ({ uuid: m.uuid, name: m.name, online: m.online, git: !m.online || !!m.git, path: srvProjectDir(m, projectId) }))
    .sort((a, b) => b.online - a.online || a.name.localeCompare(b.name));
}
/** Message du serveur dans la forme du prototype. */
function srvMsg(x) {
  const meta = x.meta || {};
  const m = { id: x.id, at: x.created_at, from: x.from_kind === 'user' ? 'u:' + x.from_id : x.from_kind === 'persona' ? 'p:' + x.from_id : 'system', text: x.text, run: x.run_id, answers: x.answers || {} };
  if (x.from_kind === 'persona') {
    m.meta = { tokens: meta.tokens || 0, ms: meta.ms || 0, machine: srvMachineName(meta.machine), uuid: String(meta.machine || '').slice(0, 8), model: meta.model || 'défaut', effort: meta.effort };
  }
  if (x.from_kind === 'system' && Array.isArray(meta.cards) && meta.cards[0]) {
    // Carte du cockpit : la carte dit tout, le texte (titre et phrase, pour les lecteurs sans cartes) n'est pas répété.
    const c = meta.cards[0];
    m.card = { ...c, actions: (c.actions || []).map(a => (a.act === 'open-doc' && a.arg ? { ...a, arg: { proj: a.arg.project_id, branch: a.arg.branch, path: a.arg.path } } : a)) };
    m.text = '';
  }
  if (x.from_kind === 'system' && meta.card === 'sujet') {
    // Fiche du sujet qui ouvre un cadrage : « **Clé** : valeur » par ligne, puis la description.
    const lines = String(x.text).split('\n'), fields = [], rest = [];
    for (const l of lines) { const f = /^\*\*(.+?)\*\* : (.*)$/.exec(l); if (f) fields.push([f[1], f[2]]); else if (l.trim()) rest.push(l); }
    const title = fields.find(f => f[0] === 'Sujet')?.[1] || '';
    m.card = { kind: 'tache', level: 'info', title: `Sujet à cadrer : ${title}`, text: rest.join('\n') || 'Pas de description.', fields: fields.filter(f => f[0] !== 'Sujet'), actions: [] };
    m.text = '';
  }
  // Le bloc du plan va sur le message qui le propose (celui de l'exécution), pas sur ceux qui disent la décision.
  if (meta.card === 'plan' && meta.plan_id && x.run_id) m.plan = meta.plan_id;
  if (meta.task_id) m.task = meta.task_id;
  m.cardDone = srvCardDone(m);
  return m;
}
function srvCardDone(m) {
  const out = {}, cards = m.from === 'system' ? (m.card ? [m.card] : []) : splitCards(m.text).cards;
  for (const [n, a] of Object.entries(m.answers || {})) {
    const act = cards[n]?.actions?.[a.action]?.act, first = String(a.by_name || uName(a.by_id)).split(' ')[0];
    out[n] = act === 'merge' ? a.note || `${a.label} : ${first} à ${hm(a.at)}` : `${first} a choisi : ${a.label}`;
  }
  return out;
}
const srvStream = r => ({ id: 'run:' + r.id, at: r.created_at, from: 'p:' + r.persona_id, text: r.live || '', status: 'stream', run: r.id });
function srvSeen() { if (!store.ui.srvSeen) store.ui.srvSeen = {}; return store.ui.srvSeen; }
/** Fils du projet visibles du compte, et leurs messages. `force` : rechargement (reconnexion, fil inconnu). */
async function srvLoadThreads(pid, force = false) {
  if (!pid || (!force && SRV.loaded[pid])) return;
  SRV.loaded[pid] = 'chargement';
  try {
    const r = await SRVX.api(`/projects/${pid}/threads`);
    // Les fils d'exécution des tâches, nombreux, ne sont lus qu'à leur ouverture.
    const shown = r.threads.filter(t => srvAddThread(t) && t.kind !== 'tache');
    await Promise.all(shown.map(t => srvLoadMessages(t.id)));
    SRV.loaded[pid] = 'ok';
  } catch (e) {
    delete SRV.loaded[pid];
    if (e.status !== 401) toast(e.message, 'bad');
  }
}
async function srvLoadMessages(id) {
  const key = srvKeyOf(id);
  if (!key) return;
  const r = await SRVX.api(`/threads/${id}/messages`);
  SRV.msgs[id] = true;
  const th = thread(key);
  const live = Object.values(SRV.runs).filter(x => x.thread_id === id).map(srvStream);
  th.msgs.splice(0, th.msgs.length, ...r.messages.map(x => reactive(srvMsg(x))), ...live.map(x => reactive(x)));
  // Lu jusqu'où : gardé avec l'état de l'interface ; un fil vu pour la première fois dans ce navigateur est tenu pour lu.
  const seen = srvSeen();
  if (seen[id] === undefined) seen[id] = r.messages.at(-1)?.created_at || 0;
  th.read[store.session] = th.msgs.filter(m => m.status !== 'stream' && m.at <= seen[id]).length;
}
function srvMarkRead(key) {
  const id = SRV.keys[key], last = store.threads[key]?.msgs.filter(m => m.status !== 'stream').at(-1);
  if (id && last) srvSeen()[id] = Math.max(srvSeen()[id] || 0, last.at);
}
function srvOnMessage(x) {
  const key = srvKeyOf(x.thread_id);
  if (!key) {
    // Fil inconnu (une réunion ouverte par quelqu'un d'autre) : les fils des projets chargés sont relus, une fois.
    if (!SRV.threads[x.thread_id] && !SRV.asked[x.thread_id]) { SRV.asked[x.thread_id] = true; Object.keys(SRV.loaded).forEach(pid => srvLoadThreads(pid, true)); }
    return;
  }
  const msgs = thread(key).msgs;
  if (msgs.some(m => m.id === x.id)) return;
  if (x.run_id) { const i = msgs.findIndex(m => m.id === 'run:' + x.run_id); if (i >= 0) msgs.splice(i, 1); }
  const j = msgs.findIndex(m => m.status === 'stream');
  if (j < 0) msgs.push(reactive(srvMsg(x))); else msgs.splice(j, 0, reactive(srvMsg(x)));
}
function srvRun(r) {
  const live = r.status === 'queued' || r.status === 'running';
  if (live && srvEnded.has(r.id)) return;
  if (!live) srvEnded.add(r.id);
  const prev = SRV.runs[r.id];
  if (live) SRV.runs[r.id] = Object.assign(prev || { live: '' }, { id: r.id, thread_id: r.thread_id || prev?.thread_id, persona_id: r.persona_id, user_id: r.user_id, status: r.status, created_at: r.created_at, started_at: r.started_at, task_id: r.task_id, machine_uuid: r.machine_uuid || prev?.machine_uuid || null });
  else delete SRV.runs[r.id];
  const key = srvKeyOf(r.thread_id || prev?.thread_id);
  if (!key) return;
  const msgs = thread(key).msgs, i = msgs.findIndex(m => m.id === 'run:' + r.id);
  if (live && i < 0) msgs.push(reactive(srvStream(SRV.runs[r.id])));
  else if (!live && i >= 0) msgs.splice(i, 1);
}
/** Texte de la persona au fil de l'exécution (blocs de texte envoyés par le runner). */
function srvRunEvent(ev) {
  const r = SRV.runs[ev.run_id];
  if (!r || ev.kind !== 'text' || typeof ev.data !== 'string' || !ev.data.trim()) return;
  r.live = (r.live ? r.live + '\n\n' : '') + ev.data;
  const key = srvKeyOf(r.thread_id), m = key && thread(key).msgs.find(x => x.id === 'run:' + r.id);
  if (m) m.text = r.live;
}
function srvAnswered(messageId, n, a) {
  for (const th of Object.values(store.threads)) {
    const m = th.msgs.find(x => x.id === messageId);
    if (m) { m.answers = { ...(m.answers || {}), [n]: a }; m.cardDone = srvCardDone(m); return; }
  }
}
/** Plan du serveur dans la forme du prototype (bloc du fil, « Attend ta réponse »). */
function srvPlanView(id) {
  const pl = SRV.plans[id];
  if (!pl) return null;
  const d = pl.data || {}, lotTasks = Object.values(SRV.tasks).filter(t => pl.lot_id && t.lot_id === pl.lot_id);
  const tasks = (d.tasks || []).map(x => {
    const t = lotTasks.find(y => y.code === x.id);
    return { persona: x.assignee, titre: x.title, effort: x.effort, est: Math.round((x.estimate_human_h || 0) * 60), status: t ? SRV_TASK[t.status] || 'a-faire' : 'a-faire' };
  });
  const done = tasks.length && tasks.every(t => ['fait', 'annule'].includes(t.status));
  const status = pl.status === 'validee' ? (done ? 'termine' : 'en-cours') : { proposee: 'propose', refusee: 'refuse', remplacee: 'remplace' }[pl.status];
  return { id: pl.id, srv: true, objectif: d.lot?.title || 'Plan', tasks, status, project: pl.project_id, thread: srvKeyOf(pl.thread_id), uid: pl.requested_by };
}
async function srvSend(key, text) {
  let id = SRV.keys[key];
  if (!id) {
    // Premier message d'un fil privé ou de la réunion : le serveur l'ouvre (ou le retrouve).
    const body = key.endsWith('/reunion') ? { kind: 'reunion' } : { persona_id: pidOfKey(key) };
    const r = await SRVX.api(`/projects/${projOfKey(key)}/threads`, { body });
    srvAddThread(r.thread);
    id = r.thread.id;
    srvSeen()[id] = 0;
  }
  const r = await SRVX.api(`/threads/${id}/messages`, { body: { text } });
  srvOnMessage(r.message);
  // Les événements en direct ont souvent déjà dit plus récent (en cours, voire fini) que cette réponse : rien n'est écrasé.
  r.runs.forEach(x => { if (!SRV.runs[x.id]) srvRun(x); });
  srvMarkRead(key);
}
// « Ma consommation du jour » : exécutions finies du compte depuis minuit, d'après le serveur.
async function srvLoadUsage() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  try { SRV.usage = await SRVX.api(`/usage/me?since=${d.getTime()}`); } catch (e) { /* la carte garde ses chiffres */ }
}
let srvUsageTimer = 0;
/**
 * Ce que le compte a au premier plan (lot indicateurs) : une tâche ou un plan, et s'il en fait la revue. Posé par l'écran
 * qui l'affiche (`owner`), retiré par lui seul.
 */
const HUMAN_FOCUS = { owner: null, task: null, plan: null, review: false };
function humanFocus(f, owner) {
  if (f) Object.assign(HUMAN_FOCUS, { owner, task: f.task || null, plan: f.plan || null, review: !!f.review });
  else if (HUMAN_FOCUS.owner === owner) Object.assign(HUMAN_FOCUS, { owner: null, task: null, plan: null, review: false });
}
/**
 * Temps humain actif (RG_26_05, lot W8) : toutes les 15 s, si l'onglet est visible et qu'il y a eu une saisie ou un clic
 * dans la minute, un battement au serveur, imputé au projet courant, et à la tâche ou au plan au premier plan (revue
 * d'un plan ou d'un livrable comprise). Le serveur borne chaque battement à 15 s.
 */
function srvHeartbeat() {
  let lastInput = 0;
  const seen = () => { lastInput = Date.now(); };
  for (const ev of ['keydown', 'pointerdown']) window.addEventListener(ev, seen, { capture: true, passive: true });
  setInterval(() => {
    if (!SRV.on || !SRVX.token || !me_() || document.visibilityState !== 'visible' || Date.now() - lastInput > 60_000) return;
    const f = HUMAN_FOCUS;
    SRVX.api('/usage/heartbeat', { body: { project_id: curProjId(), task_id: f.task, plan_id: f.plan, review: f.review } }).catch(() => {});
  }, 15_000);
}
function srvUsageSoon() { if (!srvUsageTimer) srvUsageTimer = setTimeout(() => { srvUsageTimer = 0; srvLoadUsage(); }, 800); }
/** Fichier d'une branche pour la visionneuse ; `undefined` tant qu'il se charge, `null` s'il n'existe pas. */
function srvFile(proj, branch, path) {
  const k = `${proj}|${branch}|${path}`;
  if (!(k in SRV.files)) {
    SRV.files[k] = undefined;
    SRVX.api(`/projects/${proj}/repo/file?ref=${encodeURIComponent(branch)}&path=${encodeURIComponent(path)}`)
      .then(r => { SRV.files[k] = r.binary ? '(fichier binaire : pas d’aperçu)' : r.content + (r.truncated ? '\n\n… (tronqué à 1 Mo)' : ''); })
      .catch(() => { SRV.files[k] = null; });
  }
  return SRV.files[k];
}

// ---- tâches (W3) ----
/** Garde la version la plus récente d'une tâche : la réponse d'une requête arrive parfois après l'événement qui la suit. */
function srvPutTask(t, event = false) {
  const cur = SRV.tasks[t.id];
  if (!cur || t.updated_at > cur.updated_at || (event && t.updated_at === cur.updated_at)) SRV.tasks[t.id] = t;
}
async function srvLoadBoard(pid) {
  try {
    const board = await SRVX.api(`/projects/${pid}/tasks`);
    for (const l of board.lots) SRV.lots[l.id] = l;
    for (const t of board.tasks) srvPutTask(t, true);
  } catch (e) { /* le kanban garde ce qu'il a */ }
}
const srvBoardTimers = {};
function srvBoardSoon(pid) { if (!srvBoardTimers[pid]) srvBoardTimers[pid] = setTimeout(() => { delete srvBoardTimers[pid]; srvLoadBoard(pid); }, 300); }
/** Tâche du serveur dans la forme du kanban du prototype : `{ id, t, lot, uid }`, plus `srv`, la tâche telle quelle. */
function srvTaskView(x) {
  const P_ = P(x.assignee), who = P_?.prenom || x.assignee, deps = x.deps.map(id => SRV.tasks[id]).filter(Boolean);
  const waiting = deps.filter(d => d.status !== 'terminee' && !(d.status === 'en-revue' && P(d.assignee)?.reviewer === x.assignee));
  const hist = [{ at: x.created_at, s: 'créée', by: x.created_by ? uName(x.created_by) : 'Cockpit' }];
  if (x.started_at) hist.push({ at: x.started_at, s: 'en-cours', by: who + (x.attempts > 1 ? ` · tentative ${x.attempts}` : '') });
  if (x.ended_at && x.status !== 'en-cours') hist.push({ at: x.ended_at, s: SRV_TASK[x.status] || x.status, by: who });
  if (x.merged_at) hist.push({ at: x.merged_at, s: 'fusionnée', by: x.merged_by ? uName(x.merged_by) : 'Cockpit' });
  const machine = x.run_machine || SRV.runs[x.run_id]?.machine_uuid || (x.status === 'en-cours' ? null : x.wt_machine);
  const pilote = store.projects.find(p => p.id === x.project_id)?.launch === 'pilote';
  return { id: x.id, lot: SRV.lots[x.lot_id]?.title || 'Lot', uid: x.created_by, srv: x, t: {
    id: x.id, code: x.code, ref: (SRV.lots[x.lot_id]?.code ? SRV.lots[x.lot_id].code + '/' : '') + x.code, held: !!x.held, titre: x.title, brief: x.brief, persona: x.assignee, status: SRV_TASK[x.status] || 'a-faire', effort: x.effort, project: x.project_id,
    est: x.estimate_human_h ? Math.round(x.estimate_human_h * 60) : 0, tokens: x.usage?.tokens || 0, ms: x.usage?.machine_ms || 0, machine: machine ? srvMachineName(machine) : null,
    direct: x.origin === 'direct', history: hist.sort((a, b) => a.at - b.at),
    wait: x.status === 'prete' ? 'prête' : x.status !== 'a-faire' ? '' : waiting.length ? 'attend ' + waiting.map(d => d.code).join(', ')
      : x.held ? 'au backlog' : pilote && x.origin === 'plan' ? 'à lancer' : '',
  } };
}
function srvBranch(x) {
  if (!x.branch) return null;
  return { proj: x.project_id, branch: x.branch, merged: x.merge_state === 'fusionnee', files: x.files || [], commits: x.commits || 0, ms: x.merge_state, note: x.merge_note,
    wt: { machine: x.wt_machine ? srvMachineName(x.wt_machine) : '', path: x.wt_key } };
}
/** Diff d'une branche, en lignes colorées comme celles de l'explorateur. */
function srvDiffLines(patch) {
  return String(patch || '').split('\n').map(s => ({ s, c: /^(diff |index |\+\+\+ |--- |new file|deleted file|similarity|rename )/.test(s) ? 'meta' : s.startsWith('@@') ? 'hunk' : s.startsWith('+') ? 'add' : s.startsWith('-') ? 'del' : '' }));
}

// ---- projets et dépôt (W4) ----
/** Annuaire des comptes actifs (superviseurs, admins) : pour choisir les membres et le superviseur d'un projet. */
async function srvLoadDirectory() {
  try {
    const r = await SRVX.api('/users/directory');
    r.users.forEach((u, i) => srvUpsert(store.users, srvUser(u, store.users.length + i)));
    SRV.dir = r.users.map(u => u.id);
  } catch (e) { SRV.dir = SRV.dir || []; }
}
/** Worktrees en service : ceux des tâches qui ne sont ni terminées ni annulées (le serveur les retire après la fusion). */
function srvWorktrees(pid) {
  return Object.values(SRV.tasks).filter(t => t.project_id === pid && t.wt_key && !['terminee', 'annulee'].includes(t.status));
}
/** État de l'explorateur d'un projet : branches, dossiers lus, diffs des branches, journaux de commits. */
function srvRepo(pid) {
  if (!SRV.repo[pid]) SRV.repo[pid] = { branches: null, err: '', trees: {}, diffs: {}, logs: {}, week: null, recent: null };
  return SRV.repo[pid];
}
async function srvRepoGet(pid, path, put) {
  const r = srvRepo(pid);
  try { const out = await SRVX.api(`/projects/${pid}/repo/${path}`); r.err = ''; put(out); return out; }
  catch (e) { if (e.status === 503) r.err = e.message; else if (e.status !== 404) toast(e.message, 'bad'); put(null); return null; }
}
const enc = encodeURIComponent;
function srvRepoTree(pid, ref, path) {
  const r = srvRepo(pid), k = `${ref}|${path}`;
  if (!(k in r.trees)) { r.trees[k] = undefined; srvRepoGet(pid, `tree?ref=${enc(ref)}&path=${enc(path)}`, out => { r.trees[k] = out ? out.entries : null; }); }
  return r.trees[k];
}
function srvRepoDiff(pid, ref, main) {
  const r = srvRepo(pid);
  if (ref === main) return null;
  if (!(ref in r.diffs)) { r.diffs[ref] = undefined; srvRepoGet(pid, `diff?ref=${enc(ref)}`, out => { r.diffs[ref] = out; }); }
  return r.diffs[ref];
}
function srvRepoLog(pid, key, query) {
  const r = srvRepo(pid);
  if (!(key in r.logs)) { r.logs[key] = undefined; srvRepoGet(pid, `commits?${query}`, out => { r.logs[key] = out ? out.commits : []; }); }
  return r.logs[key];
}
/** « Relire le dépôt » : tout ce qui vient du dépôt est oublié, puis relu à l'affichage. */
function srvRepoReset(pid) {
  delete SRV.repo[pid];
  for (const k of Object.keys(SRV.files)) if (k.startsWith(pid + '|')) delete SRV.files[k];
}
/** Partie du diff d'une branche qui concerne un fichier. */
function srvFilePatch(patch, path) {
  const out = []; let on = false;
  for (const l of String(patch || '').split('\n')) {
    if (l.startsWith('diff --git ')) on = l.endsWith(' b/' + path);
    if (on) out.push(l);
  }
  return out.length ? srvDiffLines(out.join('\n')) : null;
}

const clock = ref(Date.now());
setInterval(() => (clock.value = Date.now()), 1000);

/* ---------- accès à Claude ---------- */
const ai = reactive({ state: 'pending' });   // pending | ready | none
let samplePromise = null;
function getSample() {
  if (!samplePromise) {
    samplePromise = (window.claude?.use ? Promise.resolve(window.claude.use('sample')) : Promise.resolve(null)).catch(() => null)
      .then(s => { ai.state = s ? 'ready' : 'none'; return s; });
  }
  return Promise.race([samplePromise, new Promise(r => setTimeout(() => r(null), 12000))]);
}
setTimeout(getSample, 0);
const useClaude = () => store.ui.ai === 'claude' && ai.state !== 'none';
const tierOf = e => (effIdx(e) <= 0 ? 'quick' : effIdx(e) >= 3 ? 'complex' : 'default');

/* ---------- personas : aides ---------- */
const P = id => store.personas.find(p => p.id === id);
const active = () => store.personas.filter(p => p.status === 'active');
const findMention = name => { const n = norm(name); return store.personas.find(p => norm(p.prenom) === n || p.id === n || (p.aliases || []).some(a => norm(a) === n)); };
const isLead = p => p.roleKey === 'cheffe-de-projet';
function lead(proj = curProjId()) { return teamOf(proj).find(isLead); }
function packRole(p) {
  const base = D.prompts[p.roleKey] || `# ${p.prenom}, ${p.role}\n\nTu es ${p.role} dans l’équipe.`;
  return base.replace(/^# .*$/m, `# ${p.prenom}, ${p.role.toLowerCase()}`);
}
/** Prompt de rôle en service : le texte propre à la persona s'il existe (RG_30_18), sinon celui du pack. */
const roleText = p => p.promptText || packRole(p);
function rolePrompt(p) { return roleText(p) + (p.extra ? `\n\n## Consignes propres\n\n${p.extra}` : ''); }
function teamLines(proj = curProjId()) { return teamOf(proj).map(p => `- ${p.prenom} (@${p.id}) : ${p.role}, ${ENGINES[p.engine].label} ${p.model}, effort ${p.effort}`).join('\n'); }
function machinesFor(p, uid) {
  return store.machines.filter(m => m.online && m.engines.includes(p.engine)
    && (!m.reserved || !m.owner || m.owner === uid)
    && (p.placement.mode === 'toutes' || (p.placement.mode === 'labels' && p.placement.labels.every(l => m.labels.includes(l))) || (p.placement.mode === 'machine' && p.placement.machine === m.uuid)));
}
function updateMachine(m, quiet) {
  const target = latest(m.channel);
  if (m.version === target || m.updating) return;
  if (!m.online) { if (!quiet) toast(`${m.name} est hors ligne : la mise à jour partira à sa reconnexion.`, 'warn'); return; }
  if (busyOn(m.uuid) && store.releases.policy.drain) toast(`${m.name} termine ses exécutions avant la mise à jour (drain).`);
  m.updating = true; m.prev = m.version;
  setTimeout(() => { m.version = target; m.updating = false; m.probation = Date.now() + store.releases.policy.probation * 60e3; toast(`${m.name} est passée en ${m.version} : signature vérifiée, période probatoire de ${store.releases.policy.probation} min.`, 'good'); }, 2400);
}
function busyOn(uuid) { return Object.values(runs).filter(r => r.machine === uuid).length; }
// Machine qui fait tourner une tâche en cours : l’exécution en direct de sa persona, sinon celle notée sur la tâche.
function runnerOfTask(t) {
  if (t.status !== 'en-cours') return null;
  const live = runs[t.persona];
  if (live) return store.machines.find(m => m.uuid === live.machine) || null;
  return t.machine ? store.machines.find(m => m.name === t.machine) || null : null;
}
// Slots occupés : exécutions en direct, ou tâches en cours notées sur la machine si c’est plus.
function machineLoad(m) { return Math.max(busyOn(m.uuid), store.tasks.filter(t => runnerOfTask(t)?.uuid === m.uuid).length); }
function pickMachine(p, uid) { const ms = machinesFor(p, uid); return ms.sort((a, b) => busyOn(a.uuid) / a.slots - busyOn(b.uuid) / b.slots)[0]; }

/* ---------- fils ---------- */
const me_ = () => store.users.find(u => u.id === store.session);
function visibleProjects(u = me_()) { if (!u) return []; return u.role === 'admin' ? store.projects : store.projects.filter(p => p.owner === u.id || p.members.includes(u.id)); }
function canManage(p, u = me_()) { return !!u && (u.role === 'admin' || (u.role === 'superviseur' && p.owner === u.id)); }
function curProjId() { const u = me_(); const vis = visibleProjects(u).filter(p => p.status === 'actif'); const id = store.ui.project?.[u?.id]; return (vis.find(p => p.id === id) || vis[0])?.id || null; }
const curProject = () => store.projects.find(p => p.id === curProjId());
function setProject(id) { const u = me_(); if (u) store.ui.project[u.id] = id; }
function teamOf(proj = curProjId()) { const pr = store.projects.find(p => p.id === proj); return active().filter(p => !pr || pr.personas.includes(p.id)); }
const threadKey = (uid, pid, proj = curProjId()) => `${proj}/${uid}:${pid}`;
const reunionKey = (proj = curProjId()) => `${proj}/reunion`;
const projOfKey = k => String(k).split('/')[0];
const pidOfKey = k => String(k).split(':')[1]?.split('#')[0];
const sujetOfKey = k => { const id = String(k).split('#')[1]; return id ? (store.sujets || []).find(s => s.id === id) || null : null; };
function thread(key) { if (!store.threads[key]) store.threads[key] = { msgs: [], read: {} }; return store.threads[key]; }
/* ---------- sujets ---------- */
const SUJET_ST = { 'a-cadrer': ['À cadrer', 'info'], cadrage: ['En cadrage', 'warn'], realisation: ['En réalisation', 'good'], clos: ['Clos', 'off'], abandonne: ['Abandonné', 'off'] };
const PRIO = { haute: 'Haute', normale: 'Normale', basse: 'Basse' };
const uName = id => store.users.find(x => x.id === id)?.name || '—';
const uFirst = id => { const x = store.users.find(y => y.id === id); return x ? (x.first || x.name.split(' ')[0]) : '—'; };
const pName = id => store.projects.find(x => x.id === id)?.name || id;
function sujetKey(s) { return `${s.project}/${s.assignee}:${lead(s.project)?.id || 'camille'}#${s.id}`; }
function sujetPlans(s) { return Object.values(store.plans).filter(pl => pl.sujet === s.id); }
function sujetTasks(s) {
  if (s.srv) return srvTasksOf(s);
  const lots = s.lots || [];
  return store.tasks.filter(t => t.project === s.project && lots.includes(t.lot))
    .concat(sujetPlans(s).filter(pl => !['propose', 'refuse'].includes(pl.status)).flatMap(pl => pl.tasks));
}
function sujetState(s) {
  if (s.srv) return s.srv.state;
  if (s.closed) return 'clos';
  if (s.abandoned) return 'abandonne';
  if ((s.lots || []).length || sujetPlans(s).some(pl => ['en-cours', 'termine'].includes(pl.status))) return 'realisation';
  return s.thread && store.threads[s.thread]?.msgs.length ? 'cadrage' : 'a-cadrer';
}
function sujetInfo(s) {
  if (s.srv) return srvSujetInfo(s);
  const ts = sujetTasks(s).filter(t => !['annule', 'ignoree'].includes(t.status));
  const pending = sujetPlans(s).find(pl => pl.status === 'propose') || null;
  const th = s.thread && store.threads[s.thread], last = th?.msgs[th.msgs.length - 1];
  return { state: sujetState(s), total: ts.length, done: ts.filter(t => t.status === 'fait').length, open: ts.filter(t => ['a-faire', 'en-cours', 'revue'].includes(t.status)).length,
    pending, waiting: !!last && last.from.startsWith('p:') && last.status === 'done' && !pending, lastAt: Math.max(last?.at || 0, s.created) };
}
function visibleSujets(u = me_()) {
  if (!u) return [];
  const vis = visibleProjects(u).map(p => p.id);
  return (store.sujets || []).filter(s => vis.includes(s.project) && (u.role === 'admin' || s.assignee === u.id || s.by === u.id || canManage(store.projects.find(p => p.id === s.project), u)));
}
function canEditSujet(s, u = me_()) { return !!u && (s.by === u.id || s.assignee === u.id || canManage(store.projects.find(p => p.id === s.project), u)); }
function assignables(pr, u = me_()) {
  if (!pr || !u) return [];
  return canManage(pr, u) ? store.users.filter(x => x.status === 'actif' && (pr.members.includes(x.id) || pr.owner === x.id)) : [u];
}
function logS(s, what, by = me_()?.name || 'Cockpit') { (s.history || (s.history = [])).push({ at: Date.now(), what, by }); }
function createSujet(f, u = me_()) {
  if (SRV.on) {
    const body = { project_id: f.project, title: f.titre.trim().slice(0, 120), description: (f.desc || '').trim().slice(0, 1200), priority: f.prio, assignee_id: f.assignee || u.id };
    return SRVX.api('/sujets', { body }).then(r => srvUpsert(store.sujets, srvSujet(r.sujet)));
  }
  const pr = store.projects.find(p => p.id === f.project);
  const assignee = assignables(pr, u).some(x => x.id === f.assignee) ? f.assignee : u.id;
  const s = { id: 's-' + hex(3), project: f.project, titre: f.titre.trim().slice(0, 120), desc: (f.desc || '').trim().slice(0, 1200), prio: PRIO[f.prio] ? f.prio : 'normale', assignee, by: u.id, created: Date.now(), thread: null, lots: [], history: [] };
  logS(s, assignee === u.id ? 'créé' : `créé et assigné à ${uName(assignee)}`, u.name);
  store.sujets.unshift(s);
  if (assignee !== u.id) notify({ level: 'info', title: `Nouveau sujet : ${s.titre}`, text: `${uFirst(u.id)} te confie ce sujet dans ${pName(s.project)}. Cadre-le avec ${lead(s.project)?.prenom || 'la cheffe de projet'} depuis l’accueil.`, hash: 'accueil', project: s.project, audience: assignee });
  return store.sujets[0];
}
function reassignSujet(s, to, u = me_()) {
  if (SRV.on) return srvPatchSujet(s, { assignee_id: to }, `Sujet confié à ${uName(to)}.`);
  if (!canManage(store.projects.find(p => p.id === s.project), u) || to === s.assignee) return;
  const from = s.assignee; s.assignee = to; s.thread = null;
  logS(s, `réassigné de ${uName(from)} à ${uName(to)}`, u.name);
  if (to !== u.id) notify({ level: 'info', title: `Sujet réassigné : ${s.titre}`, text: `${uFirst(u.id)} te confie ce sujet dans ${pName(s.project)}.`, hash: 'accueil', project: s.project, audience: to });
}
function openSujet(s) {
  const u = me_(); if (!u || s.assignee !== u.id) return false;
  if (SRV.on) {
    // RG_36_06 : le serveur ouvre (ou retrouve) le fil de cadrage, et la cheffe de projet reçoit le sujet.
    setProject(s.project);
    srvTry(() => SRVX.api(`/sujets/${s.id}/cadrage`, { body: {} })).then(r => {
      if (!r) return;
      s.thread = r.thread.id;
      const key = srvAddThread(r.thread);
      if (key) { store.ui.thread[u.id] = key; srvLoadMessages(r.thread.id).catch(() => {}); }
      if (location.hash.slice(1) !== 'equipe') location.hash = 'equipe';
    });
    return true;
  }
  const lp = lead(s.project);
  if (!lp) { toast('Aucune cheffe de projet active dans ce projet : un admin doit en activer une.', 'bad'); return false; }
  const st = sujetState(s);
  if (!s.thread) s.thread = sujetKey(s);
  setProject(s.project); store.ui.thread[u.id] = s.thread;
  const th = thread(s.thread);
  if (!th.msgs.length) {
    const fields = [['Projet', pName(s.project)], ['Priorité', PRIO[s.prio]], [s.by === s.assignee ? 'Créé par' : 'Confié par', uName(s.by)]];
    if (st === 'realisation') {
      const i = sujetInfo(s);
      addMsg(s.thread, { from: 'system', text: '', card: { kind: 'tache', level: 'good', title: `Sujet en réalisation : ${s.titre}`, text: `${i.done} tâche${i.done > 1 ? 's' : ''} terminée${i.done > 1 ? 's' : ''} sur ${i.total}. Demande à ${lp.prenom} où en est le lot, ou ce qui bloque.`, fields, actions: [{ label: 'Voir le kanban', act: 'goto', arg: 'taches' }] } });
    } else if (st === 'a-cadrer') {
      addMsg(s.thread, { from: 'system', text: '', card: { kind: 'tache', title: `Sujet à cadrer : ${s.titre}`, text: s.desc || 'Pas de description.', fields } });
      logS(s, 'cadrage commencé', u.name);
      runPersona(lp, s.thread, `Ouvre le cadrage du sujet « ${s.titre} ».`, { kickoff: true });
    }
  }
  if (location.hash.slice(1) !== 'equipe') location.hash = 'equipe';
  return true;
}
function sujetPrompt(s, kickoff) {
  return `## Sujet à cadrer\nTitre : ${s.titre}\nDescription : ${s.desc || '(aucune)'}\nPriorité : ${PRIO[s.prio]}\nAssigné à : ${uName(s.assignee)}\n\nTon rôle ici : cadrer le besoin avec le DP avant de découper. Tant que le périmètre, le critère de fin ou une contrainte importante manquent, pose au plus trois questions courtes dans "reponse" et rends "taches": []. Tu peux proposer des choix avec un bloc \`\`\`card. Quand le besoin est clair, propose le plan, avec "objectif" égal au titre du sujet.${kickoff ? '\nC’est l’ouverture du cadrage : le DP n’a encore rien écrit.' : ''}\n\n`;
}
function simulateCadrage(s, key, text, kickoff) {
  const answers = thread(key).msgs.filter(m => m.from.startsWith('u:')).length;
  if (kickoff || !answers) {
    const card = { kind: 'decision', title: 'Périmètre du premier lot', text: 'Choisis un point de départ, ou réponds librement.', actions: [
      { label: 'Version minimale', act: 'choose', arg: 'Version minimale d’abord : le cas principal, sans les options.', primary: true },
      { label: 'Version complète', act: 'choose', arg: 'Version complète dès le premier lot.' }] };
    return { reponse: `(Cadrage simulé) Je prends le sujet « ${s.titre} ». Avant de découper, trois points à cadrer :\n\n1. **Périmètre** : on livre d’abord le cas principal, ou tout d’un coup ?\n2. **Critère de fin** : qu’est-ce qui prouvera que c’est fini ?\n3. **Contraintes** : une échéance, une machine, une persona à éviter ?\n\n\`\`\`card\n${JSON.stringify(card)}\n\`\`\``, objectif: s.titre, taches: [] };
  }
  return Object.assign(simulatePlan(`${s.titre}. ${s.desc} ${text}`, s.project), { reponse: '(Plan simulé) Merci, le besoin est cadré. Voici le découpage : valide-le pour lancer la réalisation.', objectif: s.titre.slice(0, 140) });
}
function openViewer(v) { const u = me_(); if (u) store.ui.viewer[u.id] = Object.assign({ mode: 'rendu', full: false }, v); }
const CARD_KIND = { decision: ['Décision', 'info'], alerte: ['Alerte', 'warn'], info: ['Information', 'info'], revue: ['Revue', 'warn'], tache: ['Tâche', 'info'], livrable: ['Livrable', 'good'], echec: ['Échec', 'bad'] };
const PERSONA_ACTS = ['choose', 'goto'], SYSTEM_ACTS = ['choose', 'goto', 'open-doc', 'merge', 'prompt'], GOTO = ['accueil', 'equipe', 'taches', 'consommation', 'projet', 'projets', 'compte', 'prompts'];
function cleanCard(c, trusted) {
  if (!c || typeof c !== 'object') return null;
  const str = (v, n) => String(v ?? '').slice(0, n), kind = CARD_KIND[c.kind] ? c.kind : 'info';
  const actions = (Array.isArray(c.actions) ? c.actions : []).slice(0, 4)
    .filter(a => a && (trusted ? SYSTEM_ACTS : PERSONA_ACTS).includes(a.act) && (a.act !== 'goto' || GOTO.includes(a.arg)))
    .map(a => ({ label: str(a.label, 40) || 'Choisir', act: a.act, arg: a.act === 'choose' ? str(a.arg || a.label, 400) : a.arg, primary: !!a.primary }));
  return { kind, level: ['info', 'warn', 'bad', 'good'].includes(c.level) ? c.level : CARD_KIND[kind][1], title: str(c.title, 120) || CARD_KIND[kind][0], text: str(c.text, 500),
    fields: (Array.isArray(c.fields) ? c.fields : []).slice(0, 6).map(f => [str(f?.[0], 40), str(f?.[1], 140)]), actions };
}
function splitCards(text) {
  const cards = [];
  const body = String(text || '').replace(/```card[^\n]*\n([\s\S]*?)```/g, (m, j) => {
    let c = null; try { c = cleanCard(JSON.parse(j), false); } catch (e) { c = null; }
    cards.push(c || { kind: 'info', level: 'bad', title: 'Carte illisible', text: 'Le bloc card de ce message n’est pas un JSON valide ; il n’est pas affiché.', fields: [], actions: [] }); return '';
  }).trim();
  return { body, cards };
}
function notify(n) {
  const x = Object.assign({ id: 'n' + hex(4), at: Date.now(), level: 'info', audience: 'all', read: {} }, n);
  store.notifs.unshift(x); if (store.notifs.length > 120) store.notifs.length = 120;
  if (forMe(x) && me_()?.prefs?.notifToast !== false) toast(x.title, x.level === 'bad' ? 'bad' : x.level === 'warn' ? 'warn' : x.level === 'good' ? 'good' : '');
  return x;
}
function forMe(n, u = me_()) {
  if (!u) return false;
  if (n.srv) return n.audience === u.id;
  const a = n.audience || 'all';
  return a === 'all' || a === u.id || (a === 'admins' && u.role === 'admin') || (a.startsWith('project:') && visibleProjects(u).some(p => p.id === a.slice(8)));
}
function addMsg(key, m) { const t = thread(key); const msg = reactive(Object.assign({ id: hex(6), at: Date.now() }, m)); t.msgs.push(msg); return t.msgs[t.msgs.length - 1]; }
function dayKey(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function track(uid, k, v) { if (!uid) return; const a = store.activity[uid] || (store.activity[uid] = {}); const d = a[dayKey()] || (a[dayKey()] = { p: 0, h: 0, t: 0, m: 0 }); d[k] += v; }
function addRunUsage(pid, uuid, tok, ms) {
  const u = store.usage; u.byPersona = u.byPersona || {}; u.byMachine = u.byMachine || {};
  const a = u.byPersona[pid] || (u.byPersona[pid] = { tokens: 0, machineMs: 0, runs: 0 }); a.tokens += tok; a.machineMs += ms; a.runs++;
  const b = u.byMachine[uuid] || (u.byMachine[uuid] = { tokens: 0, machineMs: 0, runs: 0 }); b.tokens += tok; b.machineMs += ms; b.runs++;
  const pp = P(pid), lim = pp?.budget?.tok;
  if (lim) {
    const before = (a.tokens - tok) / lim, after = a.tokens / lim;
    if (before < .8 && after >= .8 && after < 1) notify({ level: 'warn', title: `Budget du jour de ${pp.prenom} à ${Math.round(after * 100)} %`, text: 'Les exécutions seront coupées à 100 %. Ajuste le budget ou l’effort.', hash: 'consommation', audience: 'all' });
    if (before < 1 && after >= 1) notify({ level: 'bad', title: `Budget du jour de ${pp.prenom} atteint`, text: 'Ses nouvelles exécutions sont coupées jusqu’à demain ou jusqu’à une hausse du budget.', hash: 'consommation', audience: 'all' });
  }
}
function addUsage(uid, tok, ms, human = 0) {
  if (tok) track(uid, 't', tok); if (ms) track(uid, 'm', ms); if (human) track(uid, 'h', human);
  const u = store.usage; u.tokens += tok; u.machineMs += ms; u.humanMs += human;
  const b = u.byUser[uid] || (u.byUser[uid] = { tokens: 0, machineMs: 0, humanMs: 0 });
  b.tokens += tok; b.machineMs += ms; b.humanMs += human;
}
function transcript(key, n = 10) {
  return thread(key).msgs.slice(-n).map(m => {
    const who = m.from === 'system' ? 'Système' : m.from.startsWith('u:') ? (store.users.find(u => u.id === m.from.slice(2))?.name || 'Utilisateur') : (P(m.from.slice(2))?.prenom || 'Persona');
    return `${who} : ${m.text}`;
  }).join('\n');
}

/* ---------- simulation (sans accès à Claude) ---------- */
const SIM = {
  'cheffe-de-projet': 'Je reformule l’objectif, je découpe en tâches de 30 min à 2 h et je te propose un plan à valider.',
  architecte: 'Je regarde les contrats d’interface touchés et je rédige un ADR court avec deux options et ma recommandation.',
  developpeuse: 'Je commence par un test qui reproduit le comportement attendu, puis j’implémente dans mon worktree et je lance la suite de tests.',
  'experte-iot': 'Je vérifie le protocole et les contraintes du matériel (mémoire, énergie, pertes de messages) avant de toucher au firmware.',
  'expert-cybersecurite': 'Je passe la demande au crible STRIDE : authentification, autorisations, secrets et validation des entrées. Je te rends une liste de constats classés par gravité.',
  reviewer: 'Je relis contre les critères d’acceptation, je vérifie que les tests échoueraient si le code était faux, puis je rends mon verdict.',
  'experte-ui': 'Je propose les composants et leurs états (vide, chargement, erreur), en restant sur les jetons du design system et un contraste AA.',
  'expert-ux': 'Je décris le parcours, les points de friction et les libellés, avec des critères d’utilisabilité vérifiables.',
};
function simulateReply(p, text) {
  const mentions = (text.match(/@[\p{L}-]+/gu) || []).length;
  return `(Réponse simulée) Bien reçu. ${SIM[p.roleKey] || 'Je prends la demande en charge dans mon rôle.'}${mentions > 1 ? ' Je me coordonne avec les personas citées.' : ''} Je te tiens au courant dans ce fil.`;
}
function simulatePlan(text, proj) {
  const t = norm(text), team = teamOf(proj).filter(p => !isLead(p));
  const pick = rk => team.find(p => p.roleKey === rk);
  const rules = [[/(archi|adr|contrat|api|schema)/, 'architecte', 'Rédiger l’ADR et le contrat d’interface'], [/(ux|parcours|utilisab|libelle)/, 'expert-ux', 'Décrire le parcours et les libellés'],
    [/(ui|ecran|interface|composant|design)/, 'experte-ui', 'Concevoir les composants et leurs états'], [/(iot|mqtt|capteur|firmware|telemetr)/, 'experte-iot', 'Adapter la collecte côté matériel'],
    [/(secu|auth|secret|attaque|vuln)/, 'expert-cybersecurite', 'Revue de sécurité de la conception'], [/(code|bug|test|implement|export|csv|api|corrig)/, 'developpeuse', 'Implémenter et tester']];
  const tasks = [];
  for (const [re, rk, titre] of rules) { const p = pick(rk); if (re.test(t) && p && !tasks.some(x => x.persona === p.id)) tasks.push({ titre, persona: p.id, brief: `${titre} pour : ${text.slice(0, 120)}`, effort: p.effort, estimation_min: 60 }); }
  if (!tasks.length) { const p = pick('developpeuse') || team[0]; if (p) tasks.push({ titre: 'Analyser la demande et proposer une approche', persona: p.id, brief: text.slice(0, 160), effort: p.effort, estimation_min: 45 }); }
  const r = pick('reviewer'); if (r && tasks.length) tasks.push({ titre: 'Relire les livrables', persona: r.id, brief: 'Relecture croisée des livrables du plan.', effort: r.effort, estimation_min: 30 });
  return { reponse: '(Plan simulé) Voici un découpage en tâches. Valide-le pour que je les distribue.', objectif: text.replace(/^@\S+\s*/u, '').split('\n')[0].slice(0, 140), taches: tasks.slice(0, 5) };
}

/* ---------- exécution d'une persona ---------- */
const DIRECT_LOT = 'Demandes directes';
function directTask(p, key, text, uid, opts) {
  if (opts.retryOf) { const t = opts.retryOf; t.status = 'en-cours'; logT(t, 'en-cours', store.users.find(u => u.id === uid)?.name || 'utilisateur'); return t; }
  const titre = String(text).replace(/(^|\s)[@!][\p{L}\p{N}_-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Demande directe';
  const t = { id: 'd-' + hex(3), project: projOfKey(key), lot: DIRECT_LOT, titre, persona: p.id, effort: opts.effort || p.effort, est: null, status: 'en-cours', uid,
    created: Date.now(), brief: String(text).slice(0, 400), direct: true, thread: key, history: [] };
  logT(t, 'en-cours', store.users.find(u => u.id === uid)?.name || 'utilisateur');
  store.tasks.push(t); return store.tasks[store.tasks.length - 1];
}
function finishDirect(t, m) {
  if (t.status === 'annule') return;
  t.status = m && m.status === 'done' ? 'fait' : m && m.status === 'stopped' ? 'annule' : 'echec';
  if (m?.meta) { t.tokens = (t.tokens || 0) + (m.meta.tokens || 0); t.ms = (t.ms || 0) + (m.meta.ms || 0); t.machine = m.meta.machine; }
  logT(t, t.status, m ? P(t.persona)?.prenom : 'Cockpit · aucune machine');
  if (m) m.dtask = t.id;
  if (t.status === 'echec') notify({ level: 'bad', title: `Échec : ${t.titre}`, text: `${P(t.persona)?.prenom || 'La persona'} n’a pas abouti. Relance la demande depuis le kanban.`, hash: 'equipe', thread: t.thread, project: t.project, audience: t.uid });
}
function runPersona(p, key, text, opts = {}) {
  const uid = store.session;
  const direct = !opts.task && !isLead(p) ? directTask(p, key, text, uid, opts) : null;
  if (runs[p.id]) runs[p.id].queued = (runs[p.id].queued || 0) + 1;
  const prev = queues[p.id] || Promise.resolve();
  const job = prev.then(() => doRun(p, key, text, uid, opts)).then(m => { if (direct) finishDirect(direct, m); return m; }).catch(e => console.error(e));
  queues[p.id] = job;
  return job;
}
async function doRun(p, key, text, uid, opts) {
  const effort = opts.effort || p.effort;
  const machine = pickMachine(p, uid);
  if (!machine) {
    addMsg(key, { from: 'system', text: `Aucune machine en ligne ne peut faire tourner ${p.prenom} (${ENGINES[p.engine].label}, placement ${placementText(p)}). La demande attend une machine.` });
    return null;
  }
  const ctrl = new AbortController();
  const queued = runs[p.id]?.queued ? runs[p.id].queued - 1 : 0;
  runs[p.id] = { start: Date.now(), thread: key, ctrl, machine: machine.uuid, queued };
  const msg = addMsg(key, { from: 'p:' + p.id, text: '', status: 'stream', meta: null });
  const planMode = isLead(p) && !opts.task;
  const sj = planMode ? sujetOfKey(key) : null;
  let promptChars = 0, simulated = false, result = null;
  try {
    const sample = useClaude() ? await getSample() : null;
    if (planMode) {
      const prompt = `${commonText()}\n\n${rolePrompt(p)}\n\n## Équipe du projet ${store.projects.find(x => x.id === projOfKey(key))?.name || ''}\n${teamLines(projOfKey(key))}\n\n## Fil\n${transcript(key, 8)}\n\n${sj ? sujetPrompt(sj, opts.kickoff) : ''}${opts.kickoff ? 'Ouverture du cadrage' : 'Nouvelle demande du DP'} : """${text}"""\n\nRéponds uniquement par un objet JSON, sans texte autour :\n{"reponse": "2 à 4 phrases en ${LANG_PROMPT[langOf(uid)]} pour le DP", "objectif": "une phrase vérifiable", "taches": [{"titre": "court", "persona": "id d’une persona active, jamais ${p.id}", "brief": "1 à 2 phrases autonomes", "effort": "low|medium|high|xhigh|max", "estimation_min": 30}]}\nDe 0 à 5 tâches : 0 si la demande n’appelle pas de travail. Ajoute une tâche de relecture si une persona reviewer est active.`;
      promptChars = prompt.length;
      if (sample) {
        let val;
        if (typeof sample.json === 'function') val = await sample.json(prompt, { modelTier: tierOf(effort), signal: ctrl.signal, cache: false });
        else { const r = await sample(prompt, { modelTier: tierOf(effort), signal: ctrl.signal, cache: false }); val = JSON.parse((r.text.match(/\{[\s\S]*\}/) || ['{}'])[0]); }
        result = val || {};
      } else { simulated = true; await sleep(1200, ctrl.signal); result = sj ? simulateCadrage(sj, key, text, opts.kickoff) : simulatePlan(text, projOfKey(key)); }
      msg.text = String(result.reponse || 'Voici mon plan.');
      const planId = 'pl-' + hex(4), proj = projOfKey(key), team = teamOf(proj).map(x => x.id);
      const tasks = (Array.isArray(result.taches) ? result.taches : []).map(t => {
        const tp = P(String(t.persona || '').toLowerCase()) || findMention(String(t.persona || ''));
        if (!tp || tp.status !== 'active' || tp.id === p.id || !team.includes(tp.id)) return null;
        let e = EFF.includes(t.effort) ? t.effort : tp.effort;
        e = EFF[Math.min(Math.max(effIdx(e), effIdx(tp.min)), effIdx(tp.max))];
        return { titre: String(t.titre || 'Tâche').slice(0, 120), persona: tp.id, brief: String(t.brief || '').slice(0, 400), effort: e, est: Math.max(5, Math.min(240, Number(t.estimation_min) || 60)), status: 'a-faire' };
      }).filter(Boolean).slice(0, 5).map((t, n) => Object.assign(t, { id: `${planId}-${n + 1}` }));
      if (tasks.length) {
        const id = planId;
        store.plans[id] = { id, uid, project: proj, thread: key, objectif: String(sj ? sj.titre : result.objectif || text).slice(0, 200), tasks, status: 'propose', at: Date.now(), sujet: sj?.id || null };
        msg.plan = id;
        notify({ level: 'info', title: 'Plan à valider', text: `${p.prenom} propose ${tasks.length} tâche${tasks.length > 1 ? 's' : ''} : ${store.plans[id].objectif}`, hash: 'equipe', project: proj, thread: key, audience: uid });
      }
    } else {
      const prompt = `${commonText()}\n\n${rolePrompt(p)}\n\n## Équipe du projet ${store.projects.find(x => x.id === projOfKey(key))?.name || ''}\n${teamLines(projOfKey(key))}\n\n## Cadre de ce prototype\nTu tournes dans le prototype web du cockpit STT, sans accès aux fichiers ni aux outils. Réponds par écrit comme tu le ferais au début de ton travail : ton analyse, ce que tu vas faire, les questions qui bloquent. N’invente aucun résultat d’exécution (tests, commandes, fichiers modifiés). Réponds en ${LANG_PROMPT[langOf(uid)]}, en 160 mots de texte au plus, sans titre Markdown. Mise en forme possible : Markdown ; un bloc \`\`\`mermaid pour un schéma (flowchart, gantt, sequenceDiagram) ; une formule entre $$ et $$ ; un bloc \`\`\`html pour un tableau de bord, sans script ni attribut style, avec les classes dash, kpis, kpi, card, grid2, board, col, item, tag, ok, warn, ko et des éléments table, meter ou svg ; un bloc \`\`\`card contenant un JSON {kind: decision|alerte|info, title, text, actions: [{label, act: \"choose\", arg: texte de la réponse}]} pour poser une question à boutons. Les blocs ne comptent pas dans la limite de mots. Effort demandé : ${effort}.\n\n## Fil\n${transcript(key, 10)}\n\n${opts.task ? `Tâche confiée par la cheffe de projet : ${text}` : `Nouveau message : ${text}`}\n\nRéponds maintenant en tant que ${p.prenom}.`;
      promptChars = prompt.length;
      if (sample) {
        const r = await sample(prompt, { modelTier: tierOf(effort), signal: ctrl.signal, cache: false, onText: ({ text: t }) => { if (t && t !== 'Thinking...') msg.text = t; } });
        msg.text = r.text || msg.text;
      } else {
        simulated = true;
        const full = simulateReply(p, text);
        for (let i = 0; i <= full.length; i += 6) { msg.text = full.slice(0, i); await sleep(30, ctrl.signal); }
        msg.text = full;
      }
    }
    msg.status = 'done';
  } catch (e) {
    if (e?.name === 'AbortError' || ctrl.signal.aborted) { msg.status = 'stopped'; msg.text = (msg.text || '') + (msg.text ? '\n' : '') + '(Exécution arrêtée.)'; }
    else if (e?.code === 'not_granted') { ai.state = 'none'; msg.status = 'error'; msg.text = 'Accès à Claude refusé : le prototype passe en réponses simulées. Renvoie ton message.'; }
    else if (e?.code === 'rate_limited') { msg.status = 'error'; msg.text = 'Limite d’usage atteinte. Réessaie dans un moment.'; }
    else { msg.status = 'error'; msg.text = (e?.text || msg.text || '') + `\n(Échec de l’exécution : ${e?.message || 'erreur inconnue'})`; }
  }
  const ms = Date.now() - runs[p.id].start;
  const tok = Math.round((promptChars + (msg.text || '').length + (result ? 400 : 0)) / 3.6);
  msg.meta = { tokens: tok, ms, machine: machine.name, uuid: machine.uuid.slice(0, 8), effort, model: `${ENGINES[p.engine].label} · ${p.model}`, simulated };
  addUsage(uid, tok, ms); addRunUsage(p.id, machine.uuid, tok, ms);
  if (opts.taskRef) Object.assign(opts.taskRef, { tokens: (opts.taskRef.tokens || 0) + tok, ms: (opts.taskRef.ms || 0) + ms, machine: machine.name });
  delete runs[p.id];
  return msg;
}
function langOf(uid) { return store.users.find(u => u.id === uid)?.prefs?.lang || 'fr'; }
function sleep(ms, signal) { return new Promise((res, rej) => { const t = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('stop', 'AbortError')); }); }); }
function placementText(p) {
  if (p.placement.mode === 'labels') return 'labels : ' + (p.placement.labels.join(', ') || '—');
  if (p.placement.mode === 'machine') { const m = (SRV.on ? SRV.machines : store.machines).find(x => x.uuid === p.placement.machine); return m ? m.name : 'machine inconnue'; }
  return 'toutes';
}
async function executePlan(plan) {
  plan.status = 'en-cours';
  const sj = plan.sujet && (store.sujets || []).find(x => x.id === plan.sujet);
  if (sj) {
    const by = store.users.find(x => x.id === plan.uid);
    logS(sj, `plan validé : ${plan.tasks.length} tâche${plan.tasks.length > 1 ? 's' : ''}`, by?.name);
    if (sj.by !== plan.uid) notify({ level: 'good', title: `Sujet en réalisation : ${sj.titre}`, text: `${uFirst(plan.uid)} a validé le plan : ${plan.tasks.length} tâche${plan.tasks.length > 1 ? 's' : ''} dans le kanban de ${pName(sj.project)}.`, hash: 'accueil', project: sj.project, audience: sj.by });
  }
  const lp = P(pidOfKey(plan.thread) || 'camille') || lead(plan.project);
  for (const t of plan.tasks) {
    if (plan.status === 'annule') break;
    const tp = P(t.persona); if (!tp || tp.status !== 'active') { t.status = 'ignoree'; continue; }
    t.status = 'en-cours';
    const key = threadKey(plan.uid, tp.id, plan.project);
    addMsg(key, { from: 'p:' + (lp?.id || 'camille'), text: `@${tp.prenom} ${t.titre}. ${t.brief}`, task: true });
    const m = await runPersona(tp, key, `${t.titre}. ${t.brief}`, { task: true, effort: t.effort, taskRef: t });
    t.status = m && m.status === 'done' ? (P(tp.reviewer)?.status === 'active' ? 'revue' : 'fait') : 'echec';
    if (m && m.status === 'done') { m.doc = commitProduct(plan.project, tp.id, t.id || plan.id, t.titre, m.text, m.meta?.machine); taskDone(plan.project, tp, t, m); }
    else notify({ level: 'bad', title: `Échec : ${t.titre}`, text: `${tp.prenom} n’a pas terminé la tâche. Relance-la depuis Tâches.`, hash: 'taches', project: plan.project, audience: 'project:' + plan.project });
  }
  if (plan.status !== 'annule') plan.status = 'termine';
  const done = plan.tasks.filter(t => t.status === 'fait' || t.status === 'revue').length;
  addMsg(plan.thread, { from: 'p:' + (lp?.id || 'camille'), text: `Plan terminé : ${done} tâche${done > 1 ? 's' : ''} sur ${plan.tasks.length}. Les réponses sont dans les fils privés de chaque persona.`, status: 'done' });
}

/* ---------- composants ---------- */
const app = createApp({
  setup() {
    const route = ref((location.hash || '').slice(1) || 'accueil');
    addEventListener('hashchange', () => { if (srvTakeLink()) return; route.value = location.hash.slice(1) || 'accueil'; drawer.value = false; });
    const go = r => { if (location.hash.slice(1) !== r) location.hash = r; else route.value = r; };
    const drawer = ref(false), userMenu = ref(false), dialog = ref(null);
    // Menu de gauche replié en rail d'icônes (sur grand écran), gardé dans ce navigateur ; sur petit écran, c'est un tiroir.
    const sideMin = computed(() => !!store.ui.sideMin);
    const narrow = () => matchMedia('(max-width: 900px)').matches;
    function toggleSide() { store.ui.sideMin = !store.ui.sideMin; }
    const navTip = label => (sideMin.value ? label : null);
    const promptsPending = computed(() => ((SRV.on ? SRV.prompts?.proposals : store.promptProps) || []).filter(x => x.status === 'proposee').length);
    const me = computed(() => store.users.find(u => u.id === store.session));
    const isAdmin = computed(() => me.value?.role === 'admin');
    const ADMIN = ['personas', 'persona', 'machines', 'acces', 'releases', 'audit', 'prompts'];
    const view0 = computed(() => (ADMIN.includes(route.value) && !isAdmin.value ? 'interdit' : ['accueil', 'projets', 'projet', 'equipe', 'taches', 'consommation', 'personas', 'persona', 'machines', 'releases', 'acces', 'audit', 'prompts', 'compte'].includes(route.value) ? route.value : 'accueil'));
    // Mode serveur : un écran pas encore branché attend la suite du lot W.
    const view = computed(() => (SRV.on && view0.value !== 'interdit' && !SRV_WIRED.includes(view0.value) ? 'attente' : view0.value));
    const mq = matchMedia('(prefers-color-scheme: light)'); const sysLight = ref(mq.matches); mq.addEventListener?.('change', e => (sysLight.value = e.matches));
    const hostTheme = ref(document.documentElement.dataset.theme || '');
    new MutationObserver(() => (hostTheme.value = document.documentElement.dataset.theme || '')).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    watch([() => me.value?.prefs?.theme, sysLight, hostTheme], ([t]) => {
      const light = t === 'clair' || (t !== 'sombre' && (hostTheme.value ? hostTheme.value === 'light' : sysLight.value));
      document.documentElement.dataset.ui = light ? 'light' : 'dark'; uiTheme.value = light ? 'light' : 'dark';
    }, { immediate: true });
    watch(() => me.value?.prefs?.lang, l => { document.documentElement.lang = l || 'fr'; }, { immediate: true });
    const crumbs = { accueil: ['', 'Accueil'], projets: ['', 'Projets'], projet: ['Projets › ', 'Projet'], equipe: ['', 'Équipe'], personas: ['Configuration › ', 'Personas'], persona: ['Configuration › Personas › ', 'Éditeur'], machines: ['', 'Machines'], acces: ['Configuration › ', 'Utilisateurs et accès'], compte: ['', 'Mon compte'], taches: ['', 'Tâches'], consommation: ['', 'Consommation'], releases: ['Configuration › ', 'Releases des runners'], audit: ['Configuration › ', 'Journal d’audit'], prompts: ['Configuration › Personas › ', 'Prompts'], interdit: ['', 'Accès refusé'] };
    const meter = computed(() => store.usage);
    function logout() { userMenu.value = false; notifOpen.value = false; if (SRV.on) { srvLogout(); return; } store.session = null; }
    const notifOpen = ref(false), nTab = ref('toutes');
    // Thème d'affichage depuis la barre du haut : même préférence que dans Mon compte (RG_18).
    const UI_MODES = [{ id: 'clair', label: 'Clair', icon: 'sun' }, { id: 'sombre', label: 'Sombre', icon: 'moon' }, { id: 'systeme', label: 'Système', icon: 'monitor' }];
    const modeOpen = ref(false);
    const uiMode = computed(() => UI_MODES.find(m => m.id === (me.value?.prefs?.theme || 'systeme')) || UI_MODES[2]);
    const modeTitle = computed(() => `Thème : ${uiMode.value.label}` + (uiMode.value.id === 'systeme' ? ` (${uiTheme.value === 'light' ? 'clair' : 'sombre'} en ce moment)` : ''));
    function toggleModes() {
      modeOpen.value = !modeOpen.value; notifOpen.value = false; userMenu.value = false;
      if (modeOpen.value) nextTick(() => document.querySelector('.menu.modes [aria-checked="true"]')?.focus());
    }
    function setUiMode(id) { if (me.value) me.value.prefs.theme = id; modeOpen.value = false; nextTick(() => document.querySelector('.mode-pick')?.focus()); }
    function modeKey(e) {
      const items = [...document.querySelectorAll('.menu.modes [role="menuitemradio"]')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); modeOpen.value = false; document.querySelector('.mode-pick')?.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1]?.focus(); }
      else if (e.key === 'Tab') modeOpen.value = false;
    }
    const myNotifs = computed(() => (store.notifs || []).filter(n => forMe(n, me.value)));
    const unreadN = computed(() => myNotifs.value.filter(n => !n.read?.[me.value?.id]).length);
    const shownNotifs = computed(() => myNotifs.value.filter(n => nTab.value === 'toutes' || !n.read?.[me.value.id]).slice(0, 40));
    function readAll() {
      myNotifs.value.forEach(n => { n.read = n.read || {}; n.read[me.value.id] = true; });
      if (SRV.on) srvTry(() => SRVX.api('/notifications/read-all', { body: {} }));
    }
    function openNotif(n) {
      // RG_35_03 : lue, puis ouverture de son projet, de son écran et de ce qu'elle désigne.
      if (SRV.on && !n.read?.[me.value.id]) SRVX.api(`/notifications/${n.id}/read`, { body: {} }).catch(() => {});
      if (n.sujet) store.ui.openSujet = n.sujet;
      if (n.task) store.ui.openTask = n.task;
      if (n.srvThread) store.ui.srvOpenThread = n.srvThread;
      if (n.prompt) store.ui.openPrompt = n.prompt;
      n.read = n.read || {}; n.read[me.value.id] = true; notifOpen.value = false;
      if (n.project && visibleProjects(me.value).some(p => p.id === n.project)) setProject(n.project);
      if (n.thread) store.ui.thread[me.value.id] = n.thread;
      if (n.tab) store.ui.projTab = n.tab;
      if (n.hash && !(ADMIN.includes(n.hash) && !isAdmin.value)) go(n.hash);
    }
    const projLabel = id => store.projects.find(p => p.id === id)?.name || id;
    addEventListener('click', () => { notifOpen.value = false; modeOpen.value = false; });

    // ---- palette de commandes (Ctrl+K, ⌘K sur Mac) ----
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const paletteKey = isMac ? '⌘K' : 'Ctrl K';
    const palette = reactive({ open: false, q: '', i: 0 });
    if (!store.ui.recentCmds) store.ui.recentCmds = {};
    const intent = kind => { store.ui.intent = { kind, at: Date.now() }; };
    const projTab = (t, hash = 'projet') => () => { store.ui.projTab = t; go(hash); };
    const commands = computed(() => {
      const u = me.value; if (!u) return [];
      const c = [];
      const add = (group, id, label, icon, run, o = {}) => c.push({ group, id, label, icon, run, hint: o.hint || '', kw: o.kw || '', on: !!o.on });
      // Aller à
      add('Aller à', 'go-accueil', 'Accueil', 'home', () => go('accueil'), { kw: 'sujets début' });
      add('Aller à', 'go-projets', 'Projets', 'folder', () => go('projets'), { kw: 'liste dépôts' });
      if (curProj.value) {
        add('Aller à', 'go-apercu', `${projName.value} · Aperçu`, 'folder', projTab('apercu'), { kw: 'projet vue ensemble' });
        add('Aller à', 'go-ptaches', `${projName.value} · Tâches`, 'tasks', projTab('taches'), { kw: 'projet kanban lots' });
        add('Aller à', 'go-worktrees', `${projName.value} · Worktrees`, 'branch', projTab('worktrees'), { kw: 'projet branches personas git' });
        add('Aller à', 'go-explorer', `${projName.value} · Explorateur du dépôt`, 'git', projTab('explorer'), { kw: 'projet fichiers code arbre' });
      }
      add('Aller à', 'go-equipe', 'Équipe', 'team', () => go('equipe'), { kw: 'fils conversations personas messages' });
      add('Aller à', 'go-taches', 'Tâches', 'tasks', () => go('taches'), { kw: 'kanban lots' });
      add('Aller à', 'go-conso', 'Consommation', 'usage', () => go('consommation'), { kw: 'tokens coût usage budget' });
      add('Aller à', 'go-compte', 'Mon compte', 'personas', () => go('compte'), { kw: 'profil préférences mot de passe avatar' });
      if (isAdmin.value) {
        add('Aller à', 'go-machines', 'Machines', 'machines', () => go('machines'), { kw: 'runners parc enrôlement' });
        add('Aller à', 'go-personas', 'Personas', 'personas', () => go('personas'), { kw: 'configuration fiches équipe' });
        add('Aller à', 'go-releases', 'Releases des runners', 'release', () => go('releases'), { kw: 'versions mise à jour déploiement' });
        add('Aller à', 'go-acces', 'Utilisateurs et accès', 'lock', () => go('acces'), { kw: 'comptes rôles invitations demandes' });
        if (SRV.on) add('Aller à', 'go-audit', 'Journal d’audit', 'audit', () => go('audit'), { kw: 'audit traces historique qui a fait quoi sécurité' });
        add('Aller à', 'go-prompts', 'Prompts des personas', 'edit', () => go('prompts'), { kw: 'versions règles communes consignes propositions valider rétablir', hint: promptsPending.value ? `${promptsPending.value} à valider` : '' });
      }
      // Créer
      if (projs.value.length) add('Créer', 'new-sujet', 'Nouveau sujet', 'plus', () => { intent('nouveau-sujet'); go('accueil'); }, { kw: 'besoin cadrer demande' });
      const ld = curProj.value && lead(curProj.value);
      if (ld) add('Créer', 'new-demande', `Nouvelle demande à ${ld.prenom}`, 'thread', () => { store.ui.thread[u.id] = threadKey(u.id, ld.id, curProj.value); go('equipe'); }, { kw: 'plan cheffe de projet' });
      if (['admin', 'superviseur'].includes(u.role)) add('Créer', 'new-projet', 'Nouveau projet', 'folder', () => { intent('nouveau-projet'); go('projets'); }, { kw: 'dépôt git' });
      if (isAdmin.value) add('Créer', 'new-persona', 'Nouvelle persona', 'personas', () => { store.ui.editId = null; go('persona'); }, { kw: 'fiche agent' });
      // Parler à
      if (curProj.value) {
        for (const p of teamOf(curProj.value)) add('Parler à', 'fil-' + p.id, `${p.prenom} · ${p.role}`, 'thread', () => { store.ui.thread[u.id] = threadKey(u.id, p.id, curProj.value); go('equipe'); }, { kw: 'fil conversation persona ' + p.id });
        add('Parler à', 'fil-reunion', 'Fil de réunion du projet', 'team', () => { store.ui.thread[u.id] = reunionKey(curProj.value); go('equipe'); }, { kw: 'commun équipe' });
      }
      // Projet courant
      for (const p of projs.value.filter(x => x.id !== curProj.value)) add('Projet courant', 'proj-' + p.id, `Passer au projet ${p.name}`, 'folder', () => setProject(p.id), { kw: 'changer basculer ' + p.id });
      // Affichage
      for (const m of UI_MODES) add('Affichage', 'theme-' + m.id, `Thème ${m.label.toLowerCase()}`, m.icon, () => { u.prefs.theme = m.id; }, { kw: { clair: 'light jour', sombre: 'dark nuit', systeme: 'auto appareil os' }[m.id], on: uiMode.value.id === m.id });
      add('Affichage', 'menu', 'Replier ou déplier le menu', 'menu', () => { if (narrow()) drawer.value = !drawer.value; else toggleSide(); }, { kw: 'navigation latéral afficher masquer rail icônes' });
      const vw = store.ui.viewer?.[u.id];
      if (vw) add('Affichage', 'visionneuse', vw.min ? 'Déplier la visionneuse' : 'Replier la visionneuse', 'file', () => { vw.full = false; vw.min = !vw.min; go('equipe'); }, { kw: 'document panneau aperçu masquer afficher' });
      // Notifications
      add('Notifications', 'notifs', 'Ouvrir les notifications', 'bell', () => { notifOpen.value = true; }, { hint: unreadN.value ? `${unreadN.value} non lue${unreadN.value > 1 ? 's' : ''}` : '', kw: 'cloche alertes' });
      if (unreadN.value) add('Notifications', 'notifs-lues', 'Tout marquer comme lu', 'check', readAll, { kw: 'notifications' });
      // Compte
      if (pwa.manifest && !pwa.standalone) add('Compte', 'install', 'Installer l’application', 'install', installApp, { kw: 'pwa bureau' });
      add('Compte', 'about', 'À propos', 'info', () => { aboutOpen.value = true; }, { kw: 'version aide' });
      if (!SRV.on) for (const x of store.users.filter(y => y.status === 'actif' && y.id !== u.id)) add('Compte', 'as-' + x.id, `Se connecter en tant que ${x.name}`, 'personas', () => switchTo(x), { hint: 'démo', kw: 'changer de compte ' + ROLES[x.role] });
      add('Compte', 'logout', 'Se déconnecter', 'logout', logout, { kw: 'quitter sortir' });
      if (!SRV.on) add('Démo', 'reset', 'Réinitialiser la démo', 'reset', resetDemo, { kw: 'remise à zéro données' });
      return c;
    });
    // Recherche approximative : chaque mot doit apparaître (sans accents) ; un début de mot ou le libellé pèsent plus ;
    // à défaut, les lettres dans l'ordre (« cnsm » trouve Consommation).
    function score(cmd, words) {
      const label = norm(cmd.label), hay = `${label} ${norm(cmd.group)} ${norm(cmd.kw)}`;
      let sc = 0;
      for (const w of words) {
        const i = hay.indexOf(w);
        if (i < 0) return 0;
        sc += (i < label.length ? 3 : 1) + (i === 0 || hay[i - 1] === ' ' ? 2 : 0);
      }
      return sc;
    }
    function subseq(label, q) { let j = 0; for (const ch of norm(label)) if (ch === q[j]) j++; return j === q.length; }
    const shown = computed(() => {
      const q = norm(palette.q);
      const all = commands.value;
      if (!q) {
        const rec = (store.ui.recentCmds[me.value?.id] || []).map(id => all.find(x => x.id === id)).filter(Boolean).slice(0, 5);
        return [...rec.map(x => ({ ...x, group: 'Récentes' })), ...all];
      }
      const words = q.split(/\s+/).filter(Boolean);
      let hits = all.map(x => ({ x, s: score(x, words) })).filter(h => h.s > 0);
      if (!hits.length && words.length === 1) hits = all.filter(x => subseq(x.label, words[0])).map(x => ({ x, s: 1 }));
      return hits.sort((a, b) => b.s - a.s).map(h => h.x);
    });
    // Groupes dans l'ordre d'apparition, pour l'affichage ; l'index global sert à la sélection.
    const paletteGroups = computed(() => {
      const out = []; let n = 0;
      for (const cmd of shown.value) {
        let g = out.find(x => x.name === cmd.group);
        if (!g || out[out.length - 1] !== g) { g = { name: cmd.group, items: [] }; out.push(g); }
        g.items.push({ ...cmd, n: n++ });
      }
      return out;
    });
    let paletteReturn = null;
    function openPalette() {
      if (!me.value) return;
      paletteReturn = document.activeElement;
      Object.assign(palette, { open: true, q: '', i: 0 });
      notifOpen.value = false; modeOpen.value = false; userMenu.value = false;
      nextTick(() => document.getElementById('cmdk-input')?.focus());
    }
    function closePalette() { palette.open = false; nextTick(() => paletteReturn?.focus?.()); }
    function runCmd(cmd) {
      if (!cmd) return;
      const uid = me.value.id, rec = (store.ui.recentCmds[uid] || []).filter(id => id !== cmd.id);
      store.ui.recentCmds[uid] = [cmd.id, ...rec].slice(0, 8);
      palette.open = false; paletteReturn = null;
      cmd.run();
    }
    watch(() => palette.q, () => { palette.i = 0; });
    function paletteKeyDown(e) {
      const n = shown.value.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!n) return;
        palette.i = (palette.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        nextTick(() => document.getElementById('cmdk-opt-' + palette.i)?.scrollIntoView({ block: 'nearest' }));
      } else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); palette.i = 0; }
      else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); palette.i = Math.max(0, n - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); runCmd(shown.value[palette.i]); }
      else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
      else if (e.key === 'Tab') e.preventDefault(); // le focus reste dans la palette
    }
    addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        if (!me.value) return;
        e.preventDefault();
        palette.open ? closePalette() : openPalette();
      }
    });
    function switchTo(u) { store.session = u.id; userMenu.value = false; u.seen = 'à l’instant'; toast(`Connecté en tant que ${u.name}.`); if (u.role !== 'admin' && ADMIN.includes(route.value)) go('accueil'); }
    function resetDemo() {
      dialog.value = { title: 'Réinitialiser la démo', text: 'Toutes les données de ce prototype dans ce navigateur reviennent à la configuration par défaut : personas, fils, machines et comptes.', ok: 'Réinitialiser', danger: true,
        run: () => { Object.keys(runs).forEach(k => runs[k].ctrl?.abort()); const s = seed(); Object.keys(store).forEach(k => delete store[k]); Object.assign(store, s); migrate(); toast('Démo réinitialisée.', 'good'); } };
    }
    const openTasks = computed(() => (SRV.on
      ? Object.values(SRV.tasks).filter(t => t.project_id === curProjId() && ['a-faire', 'prete', 'en-cours', 'en-revue'].includes(t.status)).length
      : allTasks().filter(w => ['a-faire', 'en-cours', 'revue'].includes(w.t.status)).length));
    const lot = computed(() => {
      const ts = allTasks().map(w => w); const open = ts.find(w => ['en-cours', 'revue', 'a-faire'].includes(w.t.status)); const name = open?.lot || ts[0]?.lot;
      const of = ts.filter(w => w.lot === name && w.t.status !== 'annule');
      return name ? { name, done: of.filter(w => w.t.status === 'fait').length, total: of.length } : null; });
    const projs = computed(() => visibleProjects(me.value).filter(p => p.status === 'actif'));
    const mySujets = computed(() => visibleSujets(me.value).filter(x => x.assignee === me.value?.id && projs.value.some(p => p.id === x.project) && !['clos', 'abandonne'].includes(sujetState(x))).length);
    const curProj = computed(() => curProjId());
    const projName = computed(() => curProject()?.name || '');
    const needsProj = computed(() => ['equipe', 'taches', 'consommation', 'projet'].includes(view.value) && !curProj.value);
    const lateMachines = computed(() => store.machines.filter(m => m.version !== store.releases.channels[m.channel]).length);
    const SCREEN_RG = { accueil: 19, projets: 3, taches: 10, consommation: 11, personas: 12, persona: 13, machines: 14, releases: 15, acces: 16, audit: 38, prompts: 39 };
    const screenCode = computed(() => {
      const rg = n => 'RG_' + String(n).padStart(2, '0');
      if (!me.value) return rg(['login', 'mfa'].includes(screenUi.login) ? 1 : 2);
      if (notifOpen.value) return rg(9);
      const v = view.value;
      if (v === 'projet') return rg({ apercu: 4, taches: 10, worktrees: 5, explorer: 6 }[store.ui.projTab || 'apercu'] || 4);
      if (v === 'equipe') { const vw = store.ui.viewer?.[me.value.id]; return rg(vw && vw.proj === curProj.value ? 8 : 7); }
      if (v === 'compte') return rg(screenUi.compteSec);
      return SCREEN_RG[v] ? rg(SCREEN_RG[v]) : '';
    });
    return { sideMin, toggleSide, navTip, promptsPending, palette, paletteKey, paletteGroups, shown, openPalette, closePalette, runCmd, paletteKeyDown, UI_MODES, modeOpen, uiMode, modeTitle, toggleModes, setUiMode, modeKey, uiTheme, pwa, installApp, applyUpdate, installHelp, aboutOpen, runnerCard, screenCode, mySujets, notifOpen, nTab, unreadN, shownNotifs, readAll, openNotif, projLabel, relTime, projs, curProj, projName, needsProj, setProject, openTasks, lot, lateMachines, store, route, go, drawer, userMenu, dialog, me, isAdmin, view, view0, crumbs, meter, logout, switchTo, resetDemo, toasts, ai, SVG, LOGO, fmtTok, fmtDur, active, SRV };
  },
  template: `
<login-screen v-if="!me || (SRV.on && SRV.link)"/>
<div v-else class="app" :class="{'side-min': sideMin}">
  <aside class="side" :class="{open: drawer}" aria-label="Navigation">
    <div class="brand"><span v-html="LOGO"></span><div class="brand-t"><b>STT Cockpit</b><small>Projet STT</small></div>
      <button class="btn icon sm ghost side-fold" @click="toggleSide" :aria-expanded="String(!sideMin)" :aria-label="sideMin ? 'Déplier le menu' : 'Replier le menu'" :title="sideMin ? 'Déplier le menu' : 'Replier le menu'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="sideMin ? SVG.sideOpen : SVG.sideClose"></svg></button></div>
    <nav class="nav">
      <div class="nav-title">Pilotage</div>
      <a href="#accueil" :class="{on: view0==='accueil'}" :title="navTip('Accueil')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.home"></svg><span class="nl">Accueil</span><span class="count" v-if="mySujets">{{ mySujets }}</span></a>
      <a href="#projets" :class="{on: view0==='projets' || view0==='projet'}" :title="navTip('Projets')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.folder"></svg><span class="nl">Projets</span><span class="count">{{ projs.length }}</span></a>
      <a href="#equipe" :class="{on: view0==='equipe'}" :title="navTip('Équipe')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.team"></svg><span class="nl">Équipe</span></a>
      <a href="#taches" :class="{on: view0==='taches'}" :title="navTip('Tâches')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.tasks"></svg><span class="nl">Tâches</span><span class="count">{{ openTasks }}</span></a>
      <a href="#consommation" :class="{on: view0==='consommation'}" :title="navTip('Consommation')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.usage"></svg><span class="nl">Consommation</span></a>
      <a v-if="isAdmin" href="#machines" :class="{on: view0==='machines'}" :title="navTip('Machines')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.machines"></svg><span class="nl">Machines</span><span class="count wide" :title="SRV.on ? 'En ligne / enrôlées' : null">{{ SRV.on ? SRV.machines.filter(m => m.online).length + ' / ' + SRV.machines.length : store.machines.length }}</span></a>
      <template v-if="isAdmin">
        <div class="nav-title">Configuration</div>
        <a href="#personas" :class="{on: view0==='personas' || view0==='persona'}" :title="navTip('Personas')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.personas"></svg><span class="nl">Personas</span><span class="count">{{ active().length }}</span></a>
        <a href="#prompts" :class="{on: view0==='prompts'}" :title="navTip('Prompts')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.edit"></svg><span class="nl">Prompts</span><span class="count" v-if="promptsPending" style="color:var(--warn)" :title="promptsPending + ' à valider'">{{ promptsPending }}</span></a>
        <a href="#releases" :class="{on: view0==='releases'}" :title="navTip('Releases des runners')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.release"></svg><span class="nl">Releases des runners</span><span class="count" v-if="lateMachines" style="color:var(--warn)">{{ lateMachines }}</span></a>
        <a href="#acces" :class="{on: view0==='acces'}" style="order:0" :title="navTip('Utilisateurs et accès')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.lock"></svg><span class="nl">Utilisateurs et accès</span><span class="count" v-if="store.users.some(u=>u.status==='demande')" style="color:var(--warn)">{{ store.users.filter(u=>u.status==='demande').length }}</span></a>
        <a v-if="SRV.on" href="#audit" :class="{on: view0==='audit'}" :title="navTip('Journal d’audit')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.audit"></svg><span class="nl">Journal d’audit</span></a>
      </template>
      <div class="nav-title">Compte</div>
      <a href="#compte" :class="{on: view0==='compte'}" :title="navTip('Mon compte')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.personas"></svg><span class="nl">Mon compte</span></a>
    </nav>
    <a class="lotbox" href="#taches" v-if="lot"><b>Lot {{ lot.name }}</b><span>{{ lot.done }} tâche{{ lot.done>1?'s':'' }} sur {{ lot.total }} terminée{{ lot.done>1?'s':'' }}</span><span class="bar"><i :style="{width: (lot.done/lot.total*100) + '%'}"></i></span></a>
    <span v-if="SRV.on" class="rail-live" :class="'live-' + SRV.live" role="img" :aria-label="'Serveur ' + (SRV.live==='en-ligne' ? 'en direct' : SRV.live==='reconnexion' ? 'en reconnexion' : SRV.live==='connexion' ? 'en connexion' : 'hors connexion')" :title="'Serveur ' + (SRV.live==='en-ligne' ? 'en direct' : SRV.live==='reconnexion' ? 'en reconnexion' : SRV.live==='connexion' ? 'en connexion' : 'hors connexion')"><span class="dot"></span></span>
    <div v-if="SRV.on" class="foot">
      <b>Serveur</b>
      <span class="mono">{{ SRV.info.name }} {{ SRV.info.version }}</span>
      <span class="srv-live" :class="SRV.live"><span class="dot"></span>{{ SRV.live==='en-ligne' ? 'en direct' : SRV.live==='reconnexion' ? 'reconnexion…' : SRV.live==='connexion' ? 'connexion…' : 'hors connexion' }}</span>
    </div>
    <div v-else class="foot">
      <b>Prototype</b>
      <span>Données de démonstration gardées dans ce navigateur.</span>
      <span class="label" style="margin:2px 0 0">Réponses des personas</span>
      <div class="seg" role="group" aria-label="Réponses des personas">
        <button :class="{on: store.ui.ai==='claude'}" :disabled="ai.state==='none'" @click="store.ui.ai='claude'">Claude</button>
        <button :class="{on: store.ui.ai!=='claude' || ai.state==='none'}" @click="store.ui.ai='simulation'">Simulation</button>
      </div>
      <span v-if="ai.state==='none'" class="help" style="margin:0">Claude n’est pas joignable depuis cette vue : réponses simulées.</span>
      <span v-else-if="ai.state==='pending'" class="help" style="margin:0">Connexion à Claude…</span>
      <button class="btn sm ghost" @click="resetDemo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.reset"></svg>Réinitialiser la démo</button>
    </div>
  </aside>
  <div class="scrim" :class="{open: drawer}" @click="drawer=false"></div>
  <section class="main">
    <header class="top">
      <button class="btn icon ghost burger" aria-label="Menu" @click="drawer=!drawer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" v-html="SVG.menu"></svg></button>
      <label class="proj-pick" v-if="projs.length"><span class="sr">Projet courant</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.folder"></svg>
        <select :value="curProj" @change="setProject($event.target.value)" aria-label="Projet courant"><option v-for="p in projs" :key="p.id" :value="p.id">{{ p.name }}</option></select></label>
      <div class="crumb">{{ crumbs[view0][0] }}<b>{{ view0==='projet' ? projName : crumbs[view0][1] }}</b></div>
      <div v-if="!SRV.on" class="meter" title="Totaux de l’équipe aujourd’hui"><span>Aujourd’hui</span><span><b>{{ fmtTok(meter.tokens) }}</b> tokens</span><span><b>{{ fmtDur(meter.machineMs) }}</b> machine</span><span><b>{{ fmtDur(meter.humanMs) }}</b> humain</span></div>
      <div class="row nw claude-tools" style="margin-left:auto;gap:6px"><claude-people></claude-people><claude-comment></claude-comment><claude-share></claude-share></div>
      <button class="btn ghost cmdk-btn" @click.stop="openPalette" :title="'Toutes les commandes (' + paletteKey + ')'" :aria-label="'Toutes les commandes, raccourci ' + paletteKey" aria-haspopup="dialog"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.search"></svg><span class="cmdk-label">Commandes</span><kbd>{{ paletteKey }}</kbd></button>
      <div class="menu-wrap">
        <button class="btn ghost mode-pick" @click.stop="toggleModes" :aria-expanded="modeOpen" aria-haspopup="menu" :aria-label="modeTitle" :title="modeTitle"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG[uiMode.icon]"></svg><svg class="caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.caret"></svg></button>
        <div v-if="modeOpen" class="menu modes" role="menu" aria-label="Thème d’affichage" @click.stop @keydown="modeKey">
          <button v-for="m in UI_MODES" :key="m.id" role="menuitemradio" :aria-checked="String(uiMode.id===m.id)" :class="{on: uiMode.id===m.id}" @click="setUiMode(m.id)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG[m.icon]"></svg>{{ m.label }}<svg v-if="uiMode.id===m.id" class="tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.check"></svg></button>
          <div class="sep"></div>
          <div class="mh">Système suit le réglage de l’appareil ({{ uiTheme==='light' ? 'clair' : 'sombre' }} en ce moment).</div>
        </div>
      </div>
      <div class="menu-wrap">
        <button class="btn icon ghost bell" @click.stop="notifOpen=!notifOpen; userMenu=false; modeOpen=false" :aria-expanded="notifOpen" :aria-label="'Notifications' + (unreadN ? ', ' + unreadN + ' non lues' : '')" title="Notifications"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.bell"></svg><span v-if="unreadN" class="nb">{{ unreadN > 9 ? '9+' : unreadN }}</span></button>
        <div v-if="notifOpen" class="menu notifs" role="dialog" aria-label="Notifications" @click.stop>
          <div class="nf-h"><b>Notifications</b><button class="btn sm ghost" @click="readAll" :disabled="!unreadN">Tout marquer comme lu</button></div>
          <div class="seg sm" role="group" aria-label="Filtre"><button :class="{on: nTab==='toutes'}" @click="nTab='toutes'">Toutes</button><button :class="{on: nTab==='nonlues'}" @click="nTab='nonlues'">Non lues · {{ unreadN }}</button></div>
          <div class="nf-list">
            <button v-for="n in shownNotifs" :key="n.id" class="nf" :class="[n.level, {unread: !(n.read && n.read[me.id])}]" @click="openNotif(n)">
              <span class="nf-dot" aria-hidden="true"></span>
              <span class="nf-b"><b>{{ n.title }}</b><span class="t2">{{ n.text }}</span><span class="muted">{{ relTime(n.at) }}<template v-if="n.project"> · {{ projLabel(n.project) }}</template></span></span>
            </button>
            <div v-if="!shownNotifs.length" class="empty">{{ nTab==='nonlues' ? 'Tout est lu.' : 'Aucune notification.' }}</div>
          </div>
        </div>
      </div>
      <div class="menu-wrap">
        <button class="userchip" @click.stop="userMenu=!userMenu; notifOpen=false; modeOpen=false" :aria-expanded="userMenu" aria-haspopup="menu">
          <user-av :u="me" sm/><span class="uname" style="font-weight:600">{{ me.name }}</span>
          <span class="badge" :class="roleCls(me.role)">{{ ROLES[me.role] }}</span>
        </button>
        <div v-if="userMenu" class="menu" role="menu" @click.stop>
          <div class="mh">{{ me.email }}</div>
          <button role="menuitem" @click="userMenu=false; go('compte')"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.personas"></svg>Mon compte</button>
          <button v-if="pwa.manifest && !pwa.standalone" role="menuitem" @click="userMenu=false; installApp()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.install"></svg>Installer l’application</button>
          <button role="menuitem" @click="userMenu=false; aboutOpen=true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.info"></svg>À propos</button>
          <template v-if="!SRV.on"><div class="sep"></div>
          <div class="mh">Changer de compte (démo)</div></template>
          <button v-for="u in (SRV.on ? [] : store.users.filter(x => x.status==='actif' && x.id!==me.id))" :key="u.id" role="menuitem" @click="switchTo(u)"><user-av :u="u" sm/>{{ u.name }}<span class="badge" :class="roleCls(u.role)" style="margin-left:auto">{{ ROLES[u.role] }}</span></button>
          <div class="sep"></div>
          <button role="menuitem" @click="logout"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.logout"></svg>Se déconnecter</button>
        </div>
      </div>
    </header>
    <div class="content" :class="{fill: view==='equipe'}" @click="userMenu=false; notifOpen=false; modeOpen=false">
      <div v-if="SRV.on && isAdmin && SRV.settings.require_2fa_admins && !(SRV.mfa && SRV.mfa.enabled) && view!=='compte'" class="card pad srv-fb bad mfa-banner" role="alert"><b>Second facteur obligatoire pour les admins.</b> Les écrans de configuration restent fermés tant qu’il n’est pas actif. <a class="btn sm" href="#compte">L’activer dans Mon compte</a></div>
      <div v-if="needsProj" class="card pad forbidden"><h1 class="h1">Aucun projet pour toi</h1><p class="sub">Toute l’activité de l’équipe se passe dans un projet. Un superviseur ou un admin doit t’ajouter comme membre d’un projet actif.</p><p><a class="btn" href="#projets">Voir les projets</a></p></div>
      <srv-pending v-else-if="view==='attente'" :route="view0"/>
      <home-view v-else-if="view==='accueil'" :key="'home-' + me.id"/>
      <team-view v-else-if="view==='equipe'" :key="curProj"/>
      <projects-view v-else-if="view==='projets'"/>
      <srv-project-view v-else-if="view==='projet' && SRV.on" :key="'s-' + curProj"/>
      <project-view v-else-if="view==='projet'" :key="curProj"/>
      <personas-view v-else-if="view==='personas'"/>
      <persona-editor v-else-if="view==='persona'" :key="store.ui.editId || 'new'"/>
      <srv-machines-view v-else-if="view==='machines' && SRV.on"/>
      <machines-view v-else-if="view==='machines'"/>
      <access-view v-else-if="view==='acces'"/>
      <srv-audit-view v-else-if="view==='audit' && SRV.on"/>
      <srv-prompts-view v-else-if="view==='prompts'"/>
      <div v-else-if="view==='audit'" class="card pad forbidden"><h1 class="h1">Journal d’audit</h1><p class="sub">Le journal d’audit vit sur le serveur : il trace les actions réelles des comptes. Ouvre le cockpit depuis un serveur pour le consulter.</p><p><a class="btn" href="#accueil">Revenir à l’accueil</a></p></div>
      <account-view v-else-if="view==='compte'" :key="me.id"/>
      <tasks-view v-else-if="view==='taches'" :key="curProj"/>
      <srv-usage-view v-else-if="view==='consommation' && SRV.on" :key="curProj"/>
      <usage-view v-else-if="view==='consommation'" :key="curProj"/>
      <srv-releases-view v-else-if="view==='releases' && SRV.on"/>
      <releases-view v-else-if="view==='releases'"/>
      <div v-else class="card pad forbidden"><h1 class="h1">Accès réservé aux admins</h1><p class="sub">Ton rôle Utilisateur permet de parler à toutes les personas, pas de configurer le cockpit. Le serveur répond 403 sur ces routes, même par URL directe.</p><p><a class="btn" href="#accueil">Revenir à l’accueil</a></p></div>
    </div>
  </section>
</div>
<confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
<div v-if="palette.open" class="cmdk-bg" @mousedown.self="closePalette">
  <div class="cmdk" role="dialog" aria-modal="true" aria-label="Commandes">
    <div class="cmdk-in"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.search"></svg>
      <input id="cmdk-input" v-model="palette.q" @keydown="paletteKeyDown" placeholder="Commande, écran, persona…" autocomplete="off" spellcheck="false"
        role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" :aria-activedescendant="shown.length ? 'cmdk-opt-' + palette.i : null" aria-label="Rechercher une commande">
      <kbd>Échap</kbd></div>
    <div id="cmdk-list" class="cmdk-list" role="listbox" aria-label="Commandes">
      <template v-for="g in paletteGroups" :key="g.name + g.items[0].n">
        <div class="cmdk-g" role="presentation">{{ g.name }}</div>
        <div v-for="c in g.items" :key="g.name + c.id" :id="'cmdk-opt-' + c.n" class="cmdk-o" :class="{sel: c.n===palette.i}" role="option" :aria-selected="String(c.n===palette.i)" @mousemove="palette.i=c.n" @click="runCmd(c)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG[c.icon] || SVG.chev"></svg>
          <span class="cmdk-l">{{ c.label }}</span><span v-if="c.hint" class="cmdk-h">{{ c.hint }}</span><svg v-if="c.on" class="cmdk-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="actif" v-html="SVG.check"></svg>
        </div>
      </template>
      <div v-if="!shown.length" class="empty">Aucune commande ne correspond à « {{ palette.q }} ».</div>
    </div>
    <div class="cmdk-f"><span><kbd>↑</kbd><kbd>↓</kbd> choisir</span><span><kbd>Entrée</kbd> lancer</span><span><kbd>{{ paletteKey }}</kbd> ouvrir ou fermer</span></div>
  </div>
</div>
<div v-if="screenCode" class="rgcode" aria-hidden="true">{{ screenCode }}</div>
<div v-if="pwa.update" class="pwa-bar" role="status"><span>Une nouvelle version de STT Cockpit est prête.</span><button class="btn sm primary" @click="applyUpdate">Recharger</button></div>
<div v-else-if="pwa.manifest && !pwa.online" class="pwa-bar off" role="status"><span>Hors ligne : le cockpit continue avec les données de cet appareil.</span></div>
<install-help v-if="installHelp" @close="installHelp=false"/>
<about-box v-if="aboutOpen" @close="aboutOpen=false"/>
<runner-card v-if="runnerCard" :uuid="runnerCard" @close="runnerCard=null"/>
<div class="toasts" aria-live="polite"><div v-for="t in toasts" :key="t.id" class="toast" :class="t.kind">{{ t.text }}</div></div>`,
});

/* icône de persona */
app.component('ai-icon', {
  props: { icon: String, color: String, size: { type: Number, default: 36 }, label: String },
  computed: { html() { return iconSvg(this.icon, this.color, this.size, this.label); } },
  template: `<span class="ai" v-html="html"></span>`,
});
app.component('p-icon', {
  props: { p: Object, size: { type: Number, default: 36 } },
  template: `<ai-icon :icon="p.icon" :color="p.color" :size="size" :label="p.prenom + ', ' + p.role"/>`,
});
app.component('user-av', {
  props: { u: Object, sm: Boolean, size: Number },
  computed: { px() { return this.size || (this.sm ? 26 : 30); } },
  template: `<img v-if="u.avatar && u.avatar.kind==='photo' && u.avatar.photo" class="av" :src="u.avatar.photo" alt="" :style="{width: px + 'px', height: px + 'px', objectFit: 'cover'}">
    <ai-icon v-else-if="u.avatar && u.avatar.kind==='icone'" :icon="u.avatar.icon" :color="u.avatar.color" :size="Math.round(px * 1.15)" :label="u.name"/>
    <span v-else class="av" :style="{width: px + 'px', height: px + 'px', fontSize: Math.round(px * .4) + 'px', background: 'linear-gradient(135deg,' + u.grad + ')'}" aria-hidden="true">{{ (u.first || u.name)[0] }}{{ px > 40 && u.last ? u.last[0] : '' }}</span>`,
});
app.component('eff-bars', {
  props: { p: Object },
  setup() { return { EFF, effIdx }; },
  template: `<span class="effort" :title="'Défaut ' + p.effort + ' · bornes ' + p.min + ' – ' + p.max"><i v-for="(e,i) in EFF" :key="e" :class="{on: i===effIdx(p.effort), in: i!==effIdx(p.effort) && i>=effIdx(p.min) && i<=effIdx(p.max)}"></i><em>{{ p.effort }}</em></span>
    <div class="muted" style="font-size:12px;margin-top:2px">{{ p.min }} – {{ p.max }}</div>`,
});
app.component('pwd-meter', {
  props: { s: Object },
  setup() { return { GRADES }; },
  template: `<div class="pwm" aria-live="polite"><div class="pwm-bar" aria-hidden="true"><i v-for="(g,i) in GRADES" :key="i" :style="{background: i <= s.grade ? s.color : null}"></i></div>
    <div class="between nw" style="margin-top:5px;font-size:12.5px" v-if="s.grade >= 0"><span><b :style="{color: s.color}">{{ s.label }}</b><span class="muted"> · note {{ s.score }}/100</span></span><span class="muted" style="text-align:right">{{ s.tips[0] || 'Rien à redire.' }}</span></div></div>`,
});
app.component('confirm-dialog', {
  props: { d: Object }, emits: ['close'],
  mounted() { this.$el.querySelector?.('button.primary, button.danger')?.focus(); },
  methods: { ok() { this.d.run?.(); this.$emit('close'); } },
  template: `<div class="modal-bg" @click.self="$emit('close')" @keydown.esc="$emit('close')"><div class="modal" role="dialog" aria-modal="true" :aria-label="d.title">
    <header><h2>{{ d.title }}</h2></header><div class="body"><p style="margin:0" class="t2">{{ d.text }}</p></div>
    <footer><button class="btn ghost" @click="$emit('close')">Annuler</button><button class="btn" :class="d.danger ? 'danger' : 'primary'" @click="ok">{{ d.ok || 'Confirmer' }}</button></footer></div></div>`,
});
app.component('modal-box', {
  props: { title: String, wide: Boolean }, emits: ['close'],
  template: `<div class="modal-bg" @click.self="$emit('close')" @keydown.esc="$emit('close')"><div class="modal" :style="wide ? {width: 'min(720px,100%)'} : null" role="dialog" aria-modal="true" :aria-label="title">
    <header class="between"><h2>{{ title }}</h2><button class="btn sm icon ghost" aria-label="Fermer" @click="$emit('close')">✕</button></header>
    <div class="body"><slot/></div><footer><slot name="foot"/></footer></div></div>`,
});
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copié dans le presse-papiers.', 'good'); } catch (e) { toast('Copie refusée par le navigateur : sélectionne le texte à la main.', 'warn'); } }

/* ---------- connexion ---------- */
app.component('login-screen', {
  setup() {
    const email = ref(''), pwd = ref(''), err = ref(''), mode = ref('login');
    watch(mode, v => { screenUi.login = v; }, { immediate: true });
    const reg = reactive({ name: '', email: '', pwd: '', pwd2: '' }), regErr = reactive({}), done = ref('');
    const strength = computed(() => pwdStrength(reg.pwd, [reg.email.split('@')[0], ...reg.name.split(' ')]));
    const crew = computed(() => active());
    function enter(u) { store.session = u.id; u.seen = 'à l’instant'; toast(`Bienvenue, ${u.name.split(' ')[0]}.`); location.hash = 'accueil'; }
    // Mode serveur : vrai compte, et premier compte admin si le serveur n'en a aucun (lot W).
    const busy = ref(false), host = location.host;
    const setup = reactive({ name: '', email: '', pwd: '', pwd2: '' }), setupErr = ref('');
    const setupStrength = computed(() => pwdStrength(setup.pwd, [setup.email.split('@')[0], ...setup.name.split(' ')]));
    if (SRV.on && SRV.info?.setup_required) mode.value = 'setup';
    // Lien d'invitation ou de réinitialisation (RG_29_04, RG_29_05) : ce qu'il ouvre est lu sur le serveur.
    const lk = reactive({ info: null, err: '', name: '', pwd: '', pwd2: '', ferr: '' });
    const lkStrength = computed(() => pwdStrength(lk.pwd, [lk.info?.email?.split('@')[0] || '', ...lk.name.split(' ')]));
    watch(() => SRV.link, async l => {
      Object.assign(lk, { info: null, err: '', name: '', pwd: '', pwd2: '', ferr: '' });
      if (!l) return;
      mode.value = 'lien';
      try { lk.info = (await SRVX.api(`/links/${l.token}`, { anonymous: true })).link; }
      catch (x) { lk.err = x.message; }
    }, { immediate: true });
    function leaveLink() { SRV.link = null; mode.value = 'login'; }
    // RG_29_15 : second temps de la connexion.
    const mf = reactive({ token: '', code: '', err: '', recovery: false, via: '' });
    async function submitMfa() {
      mf.err = '';
      const c = mf.code.trim();
      if (!mf.recovery && !/^\d{6}$/.test(c.replace(/\s/g, ''))) return (mf.err = 'Six chiffres, ceux qu’affiche ton application.');
      if (mf.recovery && c.replace(/[^a-z0-9]/gi, '').length !== 10) return (mf.err = 'Un code de secours a dix caractères, par exemple abcde-23456.');
      busy.value = true;
      try { await srvLogin2fa(mf.token, c); Object.assign(mf, { token: '', code: '' }); mode.value = 'login'; }
      catch (x) {
        if (x.code === 'mfa_expired') { mode.value = 'login'; err.value = x.message; }
        else mf.err = x.message;
      } finally { busy.value = false; }
    }
    function leaveMfa() { Object.assign(mf, { token: '', code: '', err: '' }); mode.value = 'login'; }
    // Retour du SSO : refus motivé, ou second facteur attendu après Google ou GitHub.
    watch(() => SRV.ssoError, v => { if (v) { err.value = v; SRV.ssoError = ''; mode.value = 'login'; } }, { immediate: true });
    watch(() => SRV.mfaPending, v => {
      if (!v) return;
      Object.assign(mf, { token: v.token, code: '', err: '', recovery: false, via: v.via }); mode.value = 'mfa'; SRV.mfaPending = null;
      nextTick(() => document.getElementById('lg-code')?.focus());
    }, { immediate: true });
    // RG_01_03 : mot de passe coupé pour les utilisateurs quand un SSO est actif ; les admins le gardent, replié.
    const ssoOn = computed(() => SRV.on ? SRV.info?.sso || {} : { google: store.auth.google.on, github: store.auth.github.on, password_users: true });
    const pwOpen = ref(false);
    const showPw = computed(() => !SRV.on || ssoOn.value.password_users !== false || pwOpen.value);
    async function submitLink() {
      lk.ferr = '';
      const inv = lk.info.kind === 'invitation';
      if (inv && (lk.name.trim().length < 2 || lk.name.trim().length > 80)) return (lk.ferr = 'Nom : 2 à 80 caractères.');
      if (lk.pwd.length < 12 || lkStrength.value.grade < 2) return (lk.ferr = 'Mot de passe : 12 caractères au moins, niveau « Moyen » ou mieux.');
      if (lk.pwd2 !== lk.pwd) return (lk.ferr = 'Les deux mots de passe diffèrent.');
      busy.value = true;
      try {
        const r = await SRVX.api(`/links/${SRV.link.token}`, { body: inv ? { name: lk.name.trim(), password: lk.pwd } : { password: lk.pwd }, anonymous: true });
        SRV.link = null;
        if (inv) { await srvAdopt(r.token); toast(`Bienvenue, ${r.user.name.split(' ')[0]}. Ton compte est créé.`, 'good'); }
        else { email.value = lk.info.email; mode.value = 'login'; toast('Mot de passe changé : connecte-toi avec le nouveau.', 'good'); }
      } catch (x) { lk.ferr = x.message; } finally { busy.value = false; }
    }
    async function submitSetup() {
      setupErr.value = '';
      const e = setup.email.trim().toLowerCase(), n = setup.name.trim().replace(/\s+/g, ' ');
      if (n.length < 2 || n.length > 60) return (setupErr.value = 'Nom : 2 à 60 caractères.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254) return (setupErr.value = 'Adresse e-mail invalide.');
      if (setup.pwd.length < 12 || setupStrength.value.grade < 2) return (setupErr.value = 'Mot de passe : 12 caractères au moins, niveau « Moyen » ou mieux.');
      if (setup.pwd2 !== setup.pwd) return (setupErr.value = 'Les deux mots de passe diffèrent.');
      busy.value = true;
      try { await srvSetup({ name: n, email: e, pwd: setup.pwd }); } catch (x) { setupErr.value = x.message; } finally { busy.value = false; }
    }
    async function submit() {
      err.value = '';
      const e = email.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254) return (err.value = 'Adresse e-mail invalide.');
      if (SRV.on) {
        busy.value = true;
        try {
          const r = await srvLogin(e, pwd.value); pwd.value = '';
          if (r?.mfa_required) { Object.assign(mf, { token: r.mfa_token, code: '', err: '', recovery: false, via: '' }); mode.value = 'mfa'; nextTick(() => document.getElementById('lg-code')?.focus()); }
        }
        // RG_29_03 : après 5 échecs, le serveur impose un délai et le dit (429, ou 401 qui l'annonce).
        catch (x) { err.value = x.status === 401 && !x.retry ? 'Identifiant ou mot de passe incorrect.' : x.status === 401 ? 'Identifiant ou mot de passe incorrect. ' + x.message.replace(/^Identifiants incorrects\.\s*/, '') : x.message; }
        finally { busy.value = false; }
        return;
      }
      const u = store.users.find(x => x.email === e);
      const okPwd = u && (u.pwHash ? (await hashPwd(e, pwd.value)) === u.pwHash : pwd.value === 'demo');
      if (!u || !okPwd) return (err.value = 'Identifiant ou mot de passe incorrect.');
      if (u.status === 'invite') return (err.value = 'Invitation pas encore acceptée.');
      if (u.status === 'demande') return (err.value = 'Ton inscription attend la validation d’un admin.');
      if (u.status === 'suspendu') return (err.value = 'Compte suspendu : contacte un admin.');
      if (!store.auth.password && u.role !== 'admin') return (err.value = 'La connexion par mot de passe est réservée aux admins. Utilise le SSO.');
      enter(u);
    }
    function sso(kind) {
      err.value = '';
      if (SRV.on) { busy.value = true; srvSsoStart(kind).catch(x => { err.value = x.message; busy.value = false; }); return; }
      const u = store.users.find(x => x.status === 'actif' && x.methods.includes(kind));
      if (!u) return (err.value = `Aucun compte lié à ${kind === 'google' ? 'Google' : 'GitHub'} : demande une invitation.`);
      enter(u);
    }
    async function register() {
      Object.keys(regErr).forEach(k => delete regErr[k]); done.value = '';
      const e = reg.email.trim().toLowerCase(), n = reg.name.trim().replace(/\s+/g, ' ');
      if (n.length < 2 || n.length > 60) regErr.name = 'Nom : 2 à 60 caractères.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254) regErr.email = 'Adresse e-mail invalide.';
      else if (store.users.some(u => u.email === e)) regErr.email = 'Un compte existe déjà avec cette adresse : connecte-toi.';
      const st = strength.value;
      if (reg.pwd.length < 12) regErr.pwd = 'Au moins 12 caractères.';
      else if (st.grade < 2) regErr.pwd = `Mot de passe trop faible (${st.score}/100). Vise au moins « Moyen ».`;
      if (reg.pwd2 !== reg.pwd) regErr.pwd2 = 'Les deux mots de passe diffèrent.';
      if (Object.keys(regErr).length) return;
      const open = store.auth.signup === 'ouvert';
      const parts = n.split(' '); let un = slug(e.split('@')[0]).replace(/-/g, '.') || 'utilisateur', k = 2; const base = un; while (store.users.some(x => x.username === un)) un = base + k++;
      const u = { id: 'u-' + hex(4), username: un, first: parts[0], last: parts.slice(1).join(' '), prefs: defPrefs(), avatar: { kind: 'initiales' }, name: n, email: e, role: 'user', methods: ['mdp'], status: open ? 'actif' : 'demande', seen: open ? 'à l’instant' : '—', grad: GRAD[store.users.length % GRAD.length], pwHash: await hashPwd(e, reg.pwd), requested: Date.now() };
      store.users.push(u);
      notify({ level: 'info', title: open ? `Nouveau compte : ${n}` : `Demande d’inscription : ${n}`, text: open ? 'Compte créé avec le rôle Utilisateur.' : 'À valider dans Utilisateurs et accès.', hash: 'acces', audience: 'admins' });
      Object.assign(reg, { name: '', email: '', pwd: '', pwd2: '' });
      if (open) { enter(u); return; }
      done.value = e; mode.value = 'done';
    }
    function ssoRegister(kind) {
      regErr.sso = `Prototype : l’inscription par ${kind === 'google' ? 'Google' : 'GitHub'} crée une demande au nom du compte ${kind === 'google' ? 'Google' : 'GitHub'} choisi. Utilise le formulaire pour l’essayer ici.`;
    }
    const sky = ref(null); let planet = null, gone = false;
    onMounted(async () => {
      const hero = sky.value?.parentElement;
      try { const pl = await window.STTLoginPlanet?.mount(sky.value, { kind: 'continental', planetSeed: 41.7, avoid: { top: hero?.querySelector('.brand'), bottom: hero?.querySelector('h1') } }); if (gone) pl?.dispose(); else { planet = pl; window.__sttLoginPlanet = pl; } }
      catch (e) { /* sans WebGL : le fond dégradé reste */ }
    });
    onBeforeUnmount(() => { gone = true; planet?.dispose(); if (window.__sttLoginPlanet === planet) window.__sttLoginPlanet = null; });
    return { pwa, installApp, sky, store, email, pwd, err, submit, sso, enter, crew, LOGO, SVG, mode, reg, regErr, register, done, ssoRegister, strength, GRADES, SRV, busy, host, setup, setupErr, setupStrength, submitSetup,
      lk, lkStrength, leaveLink, submitLink, mf, submitMfa, leaveMfa, ssoOn, pwOpen, showPw, me: computed(() => me_()) };
  },
  template: `<div class="login">
  <section class="hero">
    <div class="hero-sky" ref="sky"></div>
    <div class="brand" style="position:relative"><span v-html="LOGO"></span><div><b>STT Cockpit</b><small>Projet STT</small></div></div>
    <h1>Ton équipe d’agents, pilotée depuis un seul cockpit.</h1>
    <p>Chaque persona a son rôle, son moteur, son effort et sa session. Camille découpe tes demandes ; les runners exécutent sur tes machines.</p>
    <div class="crew"><p-icon v-for="p in crew" :key="p.id" :p="p" :size="40"/></div>
    <span class="sky-credit">Planète procédurale de STT · McG games · fais-la tourner en la faisant glisser</span>
  </section>
  <section class="login-panel">
    <form v-if="mode==='login'" class="form" @submit.prevent="submit" novalidate>
      <h2>Connexion</h2>
      <template v-if="showPw">
      <div><label class="label" for="lg-email">Adresse e-mail</label><input id="lg-email" class="input" :class="{bad: err}" type="email" autocomplete="username" v-model="email" placeholder="prenom.nom@exemple.fr"></div>
      <div><label class="label" for="lg-pwd">Mot de passe</label><input id="lg-pwd" class="input" :class="{bad: err}" type="password" autocomplete="current-password" v-model="pwd"></div>
      </template>
      <div v-if="err" class="err" role="alert" style="margin:0">{{ err }}</div>
      <div v-else-if="SRV.on && SRV.error" class="help warn" role="status" style="margin:0">{{ SRV.error }}</div>
      <button v-if="showPw" class="btn primary" type="submit" :disabled="busy">{{ busy ? 'Connexion…' : 'Se connecter' }}</button>
      <template v-if="ssoOn.google || ssoOn.github">
        <div v-if="showPw" class="or">ou</div>
        <button v-if="ssoOn.google" type="button" class="btn sso" :disabled="busy" @click="sso('google')"><span class="lt">G</span>Continuer avec Google</button>
        <button v-if="ssoOn.github" type="button" class="btn sso" :disabled="busy" @click="sso('github')"><span class="lt" style="background:#2b3557;color:#e7ecff"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.branch"></svg></span>Continuer avec GitHub</button>
        <button v-if="SRV.on && !showPw" type="button" class="btn ghost sm" @click="pwOpen=true">Connexion par mot de passe (admins)</button>
      </template>
      <div v-if="SRV.on" class="demo"><span>Serveur <span class="mono">{{ host }}</span> · version {{ SRV.info.version }}. {{ ssoOn.google || ssoOn.github ? 'Pas de compte ? Demande une invitation à un admin, puis connecte-toi avec l’adresse invitée.' : 'Pas de compte ? Demande-le à un admin du cockpit.' }}</span></div>
      <div v-if="!SRV.on" class="demo">
        <span>Prototype : comptes fictifs, mot de passe <span class="kbd">demo</span>. Aucune donnée ne quitte ce navigateur.</span>
        <div class="row"><button type="button" class="btn sm" @click="enter(store.users.find(u => u.role==='admin' && u.status==='actif'))">Entrer en admin</button><button type="button" class="btn sm" @click="enter(store.users.find(u => u.role==='superviseur' && u.status==='actif'))">Entrer en superviseur</button><button type="button" class="btn sm" @click="enter(store.users.find(u => u.role==='user' && u.status==='actif'))">Entrer en utilisateur</button></div>
      </div>
      <div v-if="!SRV.on" class="between" style="border-top:1px solid var(--border);padding-top:14px"><span class="muted">Pas encore de compte ?</span><button type="button" class="btn" @click="mode='register'">S’enregistrer</button></div>
      <button v-if="pwa.manifest && !pwa.standalone" type="button" class="btn ghost sm install-link" @click="installApp"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.install"></svg>Installer l’application</button>
    </form>
    <form v-else-if="mode==='mfa'" class="form" @submit.prevent="submitMfa" novalidate>
      <h2>Second facteur</h2>
      <p class="help" style="margin:0"><template v-if="mf.via">{{ mf.via }} t’a reconnu ; ton compte demande aussi son second facteur. </template>{{ mf.recovery ? 'Saisis l’un de tes codes de secours. Chacun ne sert qu’une fois.' : 'Saisis le code à six chiffres qu’affiche ton application d’authentification.' }}</p>
      <div><label class="label" for="lg-code">{{ mf.recovery ? 'Code de secours' : 'Code' }}</label>
        <input id="lg-code" class="input mono mfa-code" :class="{bad: mf.err}" v-model="mf.code" :inputmode="mf.recovery ? 'text' : 'numeric'" :autocomplete="mf.recovery ? 'off' : 'one-time-code'" :maxlength="mf.recovery ? 14 : 7" :placeholder="mf.recovery ? 'abcde-23456' : '123456'"></div>
      <div v-if="mf.err" class="err" role="alert" style="margin:0">{{ mf.err }}</div>
      <button class="btn primary" type="submit" :disabled="busy">{{ busy ? 'Vérification…' : 'Valider' }}</button>
      <div class="between" style="border-top:1px solid var(--border);padding-top:14px">
        <button type="button" class="btn ghost sm" @click="mf.recovery = !mf.recovery; mf.code = ''; mf.err = ''">{{ mf.recovery ? 'Utiliser le code de l’application' : 'Utiliser un code de secours' }}</button>
        <button type="button" class="btn ghost sm" @click="leaveMfa">Revenir</button></div>
      <p class="help" style="margin:0">Appareil perdu et plus de code de secours : un admin peut retirer ton second facteur depuis Utilisateurs et accès.</p>
    </form>
    <form v-else-if="mode==='lien'" class="form" @submit.prevent="submitLink" novalidate>
      <template v-if="lk.err"><h2>Lien inutilisable</h2><p class="help warn" role="alert" style="margin:0">{{ lk.err }}</p></template>
      <p v-else-if="!lk.info" class="help" style="margin:0">Lecture du lien…</p>
      <template v-else-if="lk.info.kind==='invitation'">
        <h2>Créer ton compte</h2>
        <p class="help" style="margin:-6px 0 0">Invitation pour <b>{{ lk.info.email }}</b>, rôle {{ ROLES[lk.info.role] }}. Lien valable jusqu’au {{ new Date(lk.info.expires_at).toLocaleString('fr-FR', {day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'}) }}, à usage unique.</p>
        <div><label class="label" for="lk-name">Nom complet</label><input id="lk-name" class="input" v-model="lk.name" autocomplete="name"></div>
      </template>
      <template v-else>
        <h2>Nouveau mot de passe</h2>
        <p class="help" style="margin:-6px 0 0">Pour {{ lk.info.name }} (<b>{{ lk.info.email }}</b>). Tes sessions ouvertes seront fermées.</p>
      </template>
      <template v-if="lk.info">
        <div><label class="label" for="lk-pwd">Mot de passe</label><input id="lk-pwd" class="input" type="password" v-model="lk.pwd" autocomplete="new-password"><pwd-meter :s="lkStrength"/></div>
        <div><label class="label" for="lk-pwd2">Confirmation</label><input id="lk-pwd2" class="input" type="password" v-model="lk.pwd2" autocomplete="new-password"></div>
        <div v-if="lk.ferr" class="err" role="alert" style="margin:0">{{ lk.ferr }}</div>
        <button class="btn primary" type="submit" :disabled="busy">{{ lk.info.kind==='invitation' ? 'Créer mon compte' : 'Changer le mot de passe' }}</button>
      </template>
      <div class="between" style="border-top:1px solid var(--border);padding-top:14px"><span class="muted">{{ me ? 'Connecté en tant que ' + me.name + '.' : 'Déjà un compte ?' }}</span><button type="button" class="btn ghost" @click="leaveLink">{{ me ? 'Revenir au cockpit' : 'Se connecter' }}</button></div>
    </form>
    <form v-else-if="mode==='setup'" class="form" @submit.prevent="submitSetup" novalidate>
      <h2>Premier démarrage</h2>
      <p class="help" style="margin:-6px 0 0">Ce serveur n’a encore aucun compte. Crée le premier : il aura le rôle Admin, et pourra créer les autres.</p>
      <div><label class="label" for="su-name">Nom complet</label><input id="su-name" class="input" v-model="setup.name" autocomplete="name"></div>
      <div><label class="label" for="su-email">Adresse e-mail</label><input id="su-email" class="input" type="email" v-model="setup.email" autocomplete="username" placeholder="prenom.nom@exemple.fr"></div>
      <div><label class="label" for="su-pwd">Mot de passe</label><input id="su-pwd" class="input" type="password" v-model="setup.pwd" autocomplete="new-password"><pwd-meter :s="setupStrength"/></div>
      <div><label class="label" for="su-pwd2">Confirmation</label><input id="su-pwd2" class="input" type="password" v-model="setup.pwd2" autocomplete="new-password"></div>
      <div v-if="setupErr" class="err" role="alert" style="margin:0">{{ setupErr }}</div>
      <button class="btn primary" type="submit" :disabled="busy">{{ busy ? 'Création…' : 'Créer le compte admin' }}</button>
      <div class="demo"><span>Serveur <span class="mono">{{ host }}</span> · version {{ SRV.info.version }}.</span></div>
    </form>
    <form v-else-if="mode==='register'" class="form" @submit.prevent="register" novalidate>
      <h2>S’enregistrer</h2>
      <p class="help" style="margin:-6px 0 0" v-if="store.auth.signup==='validation'">Ton compte sera créé avec le rôle Utilisateur, après validation par un admin.</p>
      <p class="help" style="margin:-6px 0 0" v-else-if="store.auth.signup==='ouvert'">Ton compte est créé tout de suite, avec le rôle Utilisateur.</p>
      <template v-if="store.auth.signup==='ferme'">
        <div class="demo"><b class="t2">Inscriptions fermées</b><span>Les comptes sont créés sur invitation. Demande un lien d’invitation à un admin du cockpit.</span></div>
      </template>
      <template v-else>
        <div><label class="label" for="rg-name">Nom complet</label><input id="rg-name" class="input" :class="{bad: regErr.name}" v-model="reg.name" autocomplete="name"><div v-if="regErr.name" class="err">{{ regErr.name }}</div></div>
        <div><label class="label" for="rg-email">Adresse e-mail</label><input id="rg-email" class="input" :class="{bad: regErr.email}" type="email" v-model="reg.email" autocomplete="email" placeholder="prenom.nom@exemple.fr"><div v-if="regErr.email" class="err">{{ regErr.email }}</div></div>
        <div><label class="label" for="rg-pwd">Mot de passe</label><input id="rg-pwd" class="input" :class="{bad: regErr.pwd}" type="password" v-model="reg.pwd" autocomplete="new-password"><pwd-meter :s="strength"/><div v-if="regErr.pwd" class="err">{{ regErr.pwd }}</div><div v-else class="help">12 caractères au moins, niveau « Moyen » au minimum. Haché dans ce navigateur, jamais stocké en clair.</div></div>
        <div><label class="label" for="rg-pwd2">Confirmation</label><input id="rg-pwd2" class="input" :class="{bad: regErr.pwd2}" type="password" v-model="reg.pwd2" autocomplete="new-password"><div v-if="regErr.pwd2" class="err">{{ regErr.pwd2 }}</div><div v-else-if="reg.pwd2" class="help" :style="{color: reg.pwd2===reg.pwd ? 'var(--good)' : 'var(--warn)'}">{{ reg.pwd2===reg.pwd ? '✓ Les deux saisies correspondent.' : 'Les deux saisies ne correspondent pas encore.' }}</div></div>
        <button class="btn primary" type="submit">{{ store.auth.signup==='ouvert' ? 'Créer mon compte' : 'Envoyer ma demande' }}</button>
        <template v-if="store.auth.google.on || store.auth.github.on">
          <div class="or">ou</div>
          <button v-if="store.auth.google.on" type="button" class="btn sso" @click="ssoRegister('google')"><span class="lt">G</span>S’enregistrer avec Google</button>
          <button v-if="store.auth.github.on" type="button" class="btn sso" @click="ssoRegister('github')"><span class="lt" style="background:#2b3557;color:#e7ecff"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.branch"></svg></span>S’enregistrer avec GitHub</button>
          <div v-if="regErr.sso" class="help" role="status">{{ regErr.sso }}</div>
        </template>
      </template>
      <div class="between" style="border-top:1px solid var(--border);padding-top:14px"><span class="muted">Déjà un compte ?</span><button type="button" class="btn ghost" @click="mode='login'">Se connecter</button></div>
    </form>
    <div v-else class="form">
      <h2>Demande envoyée</h2>
      <p class="t2" style="margin:0">Un admin doit valider le compte {{ done }}. Tu pourras ensuite te connecter avec ton mot de passe.</p>
      <p class="help" style="margin:0">Prototype : connecte-toi en admin et ouvre Utilisateurs et accès pour valider la demande.</p>
      <button class="btn" @click="mode='login'">Revenir à la connexion</button>
    </div>
  </section>
</div>`,
});

/* ---------- équipe et fils ---------- */
app.component('rich-view', {
  props: { src: String, kind: { type: String, default: 'md' }, mentions: Boolean },
  emits: ['size'],
  setup(props, { emit }) {
    const el = ref(null);
    const size = () => { if (el.value) emit('size', el.value.scrollHeight); };
    const render = () => { if (el.value && window.STTRich) STTRich.mount(el.value, props.src || '', { kind: props.kind, isMention: props.mentions ? n => !!findMention(n) : null }).then(() => { size(); setTimeout(size, 600); }).catch(e => console.warn('rendu', e)); };
    onMounted(render); watch(() => [props.src, props.kind, uiTheme.value], render);
    return { el };
  },
  template: `<div ref="el" class="rich-host"></div>`,
});

app.component('msg-card', {
  props: { card: Object, done: String },
  emits: ['act'],
  setup(props) { return { K: CARD_KIND, SVG }; },
  template: `<div class="mcard" :class="card.level" role="group" :aria-label="K[card.kind][0] + ' : ' + card.title">
  <div class="mc-h"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="card.kind==='decision' ? SVG.shuffle : card.kind==='revue' ? SVG.merge : card.kind==='livrable' ? SVG.file : card.kind==='info' ? SVG.bell : SVG.alert"></svg><span class="mc-k">{{ K[card.kind][0] }}</span></div>
  <b class="mc-t">{{ card.title }}</b>
  <p v-if="card.text" class="mc-x">{{ card.text }}</p>
  <dl v-if="card.fields.length" class="mc-f"><template v-for="(f,i) in card.fields" :key="i"><dt>{{ f[0] }}</dt><dd class="mono">{{ f[1] }}</dd></template></dl>
  <div v-if="card.actions.length" class="mc-a"><button v-for="(a,i) in card.actions" :key="i" class="btn sm" :class="{primary: a.primary && !done}" :disabled="!!done && ['choose','merge','prompt'].includes(a.act)" @click="$emit('act', a, i)">{{ a.label }}</button></div>
  <div v-if="done" class="mc-done"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.check"></svg>{{ done }}</div>
</div>`,
});

app.component('doc-viewer', {
  props: { thread: String },
  setup(props) {
    const v = computed(() => store.ui.viewer[store.session]);
    const repo = computed(() => store.git[v.value?.proj] || null);
    const msg = computed(() => (v.value?.src === 'msg' ? thread(v.value.key).msgs.find(m => m.id === v.value.id) : null));
    const content = computed(() => (!v.value ? '' : v.value.src === 'msg' ? (msg.value ? splitCards(msg.value.text).body : null)
      : SRV.on ? srvFile(v.value.proj, v.value.branch, v.value.path)
      : repo.value ? branchFiles(repo.value, v.value.branch)[v.value.path] ?? null : null));
    const ext = computed(() => (v.value?.src === 'msg' ? 'md' : (v.value?.path || '').split('.').pop().toLowerCase()));
    const kind = computed(() => ({ md: 'md', markdown: 'md', html: 'html', htm: 'html', svg: 'html' }[ext.value] || 'code'));
    const lines = computed(() => String(content.value ?? '').split('\n'));
    const st = computed(() => (v.value?.src === 'doc' && repo.value ? fileState(repo.value, v.value.branch, v.value.path) : ''));
    const who = computed(() => { if (v.value?.src === 'msg') return P(msg.value?.from?.slice(2)); const b = repo.value?.branches[v.value?.branch]; return b ? P(b.persona) : null; });
    const docs = computed(() => { const seen = new Set(), out = [];
      for (const m of thread(props.thread).msgs) { const ds = [m.doc, ...(m.card?.actions || []).filter(a => a.act === 'open-doc').map(a => a.arg)].filter(Boolean);
        for (const d of ds) { const k = d.branch + ':' + d.path; if (!seen.has(k)) { seen.add(k); out.push(d); } } }
      return out; });
    const base = p => p.split('/').pop();
    // Onglets : tous les documents du fil, plus ce qui est affiché s'il n'en fait pas partie (un message, un document
    // ouvert d'ailleurs). Deux fichiers du même nom se distinguent par leur dossier, ou par leur branche.
    const keyOf = d => d.branch + ':' + d.path;
    const tabs = computed(() => {
      const x = v.value; if (!x) return [];
      const out = docs.value.map(d => ({ key: keyOf(d), d, label: base(d.path), title: d.branch + ' · ' + d.path }));
      if (x.src === 'doc' && !out.some(t => t.key === keyOf(x))) out.unshift({ key: keyOf(x), d: { proj: x.proj, branch: x.branch, path: x.path }, label: base(x.path), title: x.branch + ' · ' + x.path });
      if (x.src === 'msg') out.unshift({ key: 'msg', label: 'Message de ' + (who.value ? who.value.prenom : 'la persona'), title: 'Message du fil' });
      const n = {}; for (const t of out) n[t.label] = (n[t.label] || 0) + 1;
      for (const t of out) if (t.d && n[t.label] > 1) {
        const dir = t.d.path.split('/').slice(-2, -1)[0];
        t.hint = out.some(o => o !== t && o.d && o.label === t.label && o.d.path.split('/').slice(-2, -1)[0] === dir) ? t.d.branch.split('/').pop() : dir || '/';
      }
      return out;
    });
    const activeKey = computed(() => (v.value?.src === 'msg' ? 'msg' : v.value ? keyOf(v.value) : ''));
    const activeIdx = computed(() => Math.max(0, tabs.value.findIndex(t => t.key === activeKey.value)));
    function pick(d) { openViewer({ src: 'doc', proj: d.proj, branch: d.branch, path: d.path, full: v.value?.full }); }
    function pickTab(t) { if (t.d && t.key !== activeKey.value) pick(t.d); }
    // Clavier des onglets (motif ARIA) : flèches, Début et Fin déplacent le focus et affichent l'onglet.
    function tabKey(e) {
      const n = tabs.value.length, i = activeIdx.value;
      const j = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault(); pickTab(tabs.value[j]);
      nextTick(() => { const el = document.getElementById('dvt-' + j); el?.focus(); el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
    }
    watch(activeKey, () => nextTick(() => document.getElementById('dvt-' + activeIdx.value)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })));
    // Repliée, la visionneuse laisse une bande à droite du fil ; ouvrir un autre document la déplie.
    function fold() { v.value.full = false; v.value.min = true; }
    function unfold() { v.value.min = false; }
    function copy() { navigator.clipboard?.writeText(String(content.value ?? '')).then(() => toast('Contenu copié.', 'good'), () => toast('Copie refusée par le navigateur.', 'bad')); }
    function explore() { store.ui.explore[v.value.proj] = { branch: v.value.branch, path: v.value.path }; setProject(v.value.proj); store.ui.projTab = 'explorer'; v.value.full = false; location.hash = 'projet'; }
    function close() { store.ui.viewer[store.session] = null; }
    function onKey(e) { if (e.key === 'Escape' && v.value?.full) v.value.full = false; }
    onMounted(() => addEventListener('keydown', onKey)); onBeforeUnmount(() => removeEventListener('keydown', onKey));
    return { SRV, v, msg, content, kind, lines, st, who, docs, base, pick, tabs, activeKey, activeIdx, pickTab, tabKey, fold, unfold, copy, explore, close, SVG, timeStr: t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) };
  },
  template: `<section v-if="v.min" class="card dviewer min" aria-label="Visionneuse repliée">
  <button class="btn icon sm ghost dv-fold" @click="unfold" aria-expanded="false" aria-label="Déplier la visionneuse" title="Déplier la visionneuse"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.paneOpen"></svg></button>
  <button class="dv-strip" @click="unfold" :title="'Déplier la visionneuse : ' + (tabs[activeIdx]?.title || '')" tabindex="-1" aria-hidden="true">
    <p-icon v-if="who" :p="who" :size="24"/><span class="vt mono">{{ tabs[activeIdx]?.label }}</span><span v-if="tabs.length > 1" class="badge">{{ tabs.length }}</span>
  </button>
</section>
<section v-else class="card dviewer" :class="{full: v.full}" aria-label="Visionneuse">
  <div class="dv-h">
    <button class="btn icon sm ghost dv-fold" @click="fold" aria-expanded="true" aria-label="Replier la visionneuse" title="Replier la visionneuse"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.paneClose"></svg></button>
    <p-icon v-if="who" :p="who" :size="30"/>
    <div class="dv-t">
      <b class="mono ell" :title="v.src==='doc' ? v.path : ''">{{ v.src==='doc' ? v.path : 'Message de ' + (who ? who.prenom : 'la persona') }}</b>
      <div class="meta ell" v-if="v.src==='doc'"><span class="mono">{{ v.branch }}</span><span v-if="st"> · {{ st==='A' ? 'ajouté sur la branche' : 'modifié sur la branche' }}</span><span v-if="who"> · {{ who.prenom }}</span></div>
      <div class="meta ell" v-else>{{ msg ? timeStr(msg.at) : '' }} · fil {{ thread.endsWith('/reunion') ? 'Réunion' : 'privé' }}</div>
    </div>
    <div class="dv-acts">
      <div class="seg sm" role="group" aria-label="Affichage" v-if="kind!=='code'"><button :class="{on: v.mode==='rendu'}" :aria-pressed="v.mode==='rendu'" @click="v.mode='rendu'">Rendu</button><button :class="{on: v.mode==='source'}" :aria-pressed="v.mode==='source'" @click="v.mode='source'">Source</button></div>
      <button class="btn icon sm ghost" @click="copy" title="Copier le contenu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.copy"></svg><span class="sr">Copier le contenu</span></button>
      <button v-if="v.src==='doc'" class="btn icon sm ghost" @click="explore" title="Ouvrir dans l’explorateur du dépôt"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.git"></svg><span class="sr">Ouvrir dans l’explorateur</span></button>
      <button class="btn icon sm ghost dv-full" @click="v.full=!v.full" :title="v.full ? 'Quitter le plein écran' : 'Plein écran'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="v.full ? SVG.shrink : SVG.expand"></svg><span class="sr">Plein écran</span></button>
      <button class="btn icon sm ghost" @click="close" title="Fermer la visionneuse"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" v-html="SVG.x"></svg><span class="sr">Fermer</span></button>
    </div>
  </div>
  <div class="dv-tabs" role="tablist" aria-label="Documents du fil" @keydown="tabKey">
    <button v-for="(t,i) in tabs" :key="t.key" :id="'dvt-' + i" role="tab" class="dv-tab" :class="{on: t.key===activeKey}" :aria-selected="String(t.key===activeKey)" :tabindex="t.key===activeKey ? 0 : -1" aria-controls="dv-panel" :title="t.title" @click="pickTab(t)">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="t.d ? SVG.file : SVG.thread"></svg><span class="ell">{{ t.label }}</span><span v-if="t.hint" class="hint">{{ t.hint }}</span>
    </button>
  </div>
  <div class="dv-body" id="dv-panel" role="tabpanel" :aria-labelledby="'dvt-' + activeIdx" tabindex="0">
    <div v-if="content === undefined" class="empty">Chargement du document…</div>
    <div v-else-if="content === null" class="empty">Ce document n’existe pas sur la branche {{ v.branch }}.<br>Il a peut-être été renommé ou supprimé.</div>
    <rich-view v-else-if="kind!=='code' && v.mode==='rendu'" :src="content" :kind="kind" mentions/>
    <div v-else class="code"><div v-for="(l,i) in lines" :key="i" class="ln"><span class="n">{{ i+1 }}</span><span class="s">{{ l }}</span></div></div>
  </div>
</section>`,
});

app.component('install-help', {
  emits: ['close'],
  setup() {
    const kind = browserKind();
    const ALL = [
      ['chrome', 'Chrome, ordinateur', 'Clique sur l’icône d’installation à droite de la barre d’adresse, ou menu ⋮ › Caster, enregistrer et partager › Installer la page en tant qu’application.'],
      ['edge', 'Edge, ordinateur', 'Clique sur l’icône « Application disponible » dans la barre d’adresse, ou menu … › Applications › Installer ce site en tant qu’application.'],
      ['chrome-android', 'Chrome, Android', 'Menu ⋮ › Installer l’application, ou Ajouter à l’écran d’accueil.'],
      ['safari-mac', 'Safari, Mac (macOS 14 et plus)', 'Menu Fichier › Ajouter au Dock, ou bouton Partager › Ajouter au Dock.'],
      ['ios', 'Safari, iPhone et iPad', 'Bouton Partager, puis Sur l’écran d’accueil. Active « Ouvrir comme app web » si l’option s’affiche.'],
      ['firefox-windows', 'Firefox, Windows', 'Clique sur l’icône « Ajouter à la barre des tâches » à droite de la barre d’adresse (Firefox 143 et plus).'],
      ['firefox-android', 'Firefox, Android', 'Menu ⋮ › Ajouter à l’écran d’accueil, puis Installer.'],
      ['firefox-autre', 'Firefox, Mac et Linux', 'Firefox n’installe pas encore les applications web sur ces systèmes. Ouvre cette adresse dans Chrome, Edge ou Safari pour installer le cockpit.'],
    ];
    const mine = ALL.find(x => x[0] === kind) || null;
    const others = ALL.filter(x => x !== mine);
    return { mine, others, url: location.href.split('#')[0] };
  },
  template: `<modal-box title="Installer STT Cockpit" @close="$emit('close')">
    <p class="t2" style="margin:0">Installé, le cockpit s’ouvre dans sa propre fenêtre, avec son icône, et fonctionne hors ligne avec les données de cet appareil.</p>
    <div v-if="mine" class="card inst-mine"><span class="label">Avec ton navigateur · {{ mine[1] }}</span><p style="margin:0">{{ mine[2] }}</p></div>
    <details class="inst-others" :open="!mine"><summary>Autres navigateurs</summary>
      <div v-for="x in others" :key="x[0]" class="inst-row"><b>{{ x[1] }}</b><span class="t2">{{ x[2] }}</span></div>
    </details>
    <p class="help" style="margin:0">L’installation demande une adresse https ; celle-ci : <span class="mono">{{ url }}</span></p>
    <template #foot><button class="btn primary" @click="$emit('close')">Compris</button></template>
  </modal-box>`,
});
app.component('about-box', {
  emits: ['close'],
  setup() {
    const mode = SRV.on ? `serveur ${location.host} · ${SRV.info.name} ${SRV.info.version}` : pwa.standalone ? 'application installée' : pwa.manifest ? 'navigateur, installable' : 'artefact Claude';
    return { LOGO, APP_VERSION, mode, pwa, SRV };
  },
  template: `<modal-box title="À propos" @close="$emit('close')">
    <div class="row" style="gap:12px"><span class="about-logo" v-html="LOGO"></span><div><b style="font-size:16px">STT Cockpit</b><div class="muted" style="font-size:12.5px">Prototype du cockpit de pilotage des personas · version {{ APP_VERSION }}</div></div></div>
    <p class="t2" style="margin:0">Une équipe de personas IA par projet : fils de discussion, plans et tâches, worktrees, consommation, runners et machines. {{ SRV.on ? 'Les données viennent du serveur ; seules tes préférences d’affichage restent sur cet appareil.' : 'Les données de démonstration restent sur cet appareil.' }}</p>
    <div class="sj-kv"><div><span class="label">Mode</span>{{ mode }}</div><div><span class="label">Réseau</span>{{ pwa.online ? 'en ligne' : 'hors ligne' }}</div></div>
    <p class="help" style="margin:0">© 2026 Frédéric Delorme - McG Games Interactive</p>
    <template #foot><button class="btn primary" @click="$emit('close')">Fermer</button></template>
  </modal-box>`,
});
/* ---------- fiche d’un runner ---------- */
// Ouverte depuis la barre d’état de l’application de bureau : visible de tout utilisateur pour ses runners et ceux qui
// font tourner ses tâches ; la gestion du parc reste dans Machines, pour les admins (RG_37_57).
app.component('runner-card', {
  props: { uuid: String }, emits: ['close'],
  setup(props, { emit }) {
    // Mode serveur : la machine telle que le serveur la connaît (sonde du runner), et les tâches qui y tournent.
    const srv = SRV.on;
    const m = computed(() => (srv ? srvRunnerCard(SRV.machines.find(x => x.uuid === props.uuid)) : store.machines.find(x => x.uuid === props.uuid)));
    const isAdmin = computed(() => me_()?.role === 'admin');
    const owner = computed(() => m.value?.owner ? store.users.find(u => u.id === m.value.owner) : null);
    const busy = computed(() => (!m.value ? 0 : srv ? m.value.running || 0 : machineLoad(m.value)));
    const running = computed(() => (srv ? Object.values(SRV.tasks).filter(t => t.status === 'en-cours' && (t.run_machine || SRV.runs[t.run_id]?.machine_uuid) === props.uuid) : []));
    const others = computed(() => (srv ? running.value.filter(t => t.created_by !== me_()?.id).map(t => P(t.assignee)?.prenom || t.assignee)
      : Object.entries(runs).filter(([, r]) => r.machine === props.uuid).map(([pid]) => P(pid)?.prenom)).filter(Boolean));
    const mine = computed(() => (srv ? running.value.filter(t => t.created_by === me_()?.id).map(t => ({ id: t.id, t: { titre: t.title, persona: t.assignee } }))
      : myRunningTasks().filter(x => x.m.uuid === props.uuid)));
    function openTask(id) { emit('close'); openFromTray('tache', id); }
    function manage() { emit('close'); location.hash = 'machines'; }
    return { m, srv, isAdmin, owner, busy, others, mine, openTask, manage, ENGINES, copy, P, relTime };
  },
  template: `<modal-box :title="m ? 'Runner ' + m.name : 'Runner'" @close="$emit('close')">
    <template v-if="m">
      <div class="row" style="gap:6px"><span class="badge" :class="m.online ? 'good' : 'off'"><span class="dot"></span>{{ m.online ? 'en ligne' : 'hors ligne' }}</span><span class="badge">{{ busy }} / {{ m.slots }} slots occupés</span><span v-if="m.reserved" class="badge">réservé à {{ owner ? owner.first || owner.name : 'son utilisateur' }}</span></div>
      <p v-if="!m.online" class="help warn" style="margin:0">Le runner ne répond plus{{ m.last_seen ? ' (vu ' + relTime(m.last_seen) + ')' : '' }}. Relance stt-runner sur la machine : les exécutions qui l’attendent repartiront.</p>
      <div class="sj-kv">
        <div><span class="label">Système</span>{{ m.os }}<template v-if="m.target"> · <span class="mono">{{ m.target }}</span></template></div>
        <div><span class="label">Runner</span><span class="mono">{{ m.version || '—' }}</span><template v-if="m.channel"> · canal {{ m.channel }}</template></div>
        <div><span class="label">Rattachement</span>{{ owner ? owner.name : 'partagé' }}</div>
        <div><span class="label">UUID</span><button class="chip mono" style="min-height:26px;padding:0 8px;font-size:11.5px" :title="'Copier ' + m.uuid" @click="copy(m.uuid)">{{ m.uuid.slice(0,8) }}…{{ m.uuid.slice(-4) }}</button></div>
      </div>
      <div><span class="label">Moteurs et labels</span><div class="row" style="gap:4px"><span v-for="e in m.engines" :key="e" class="prov" :class="e" :title="ENGINES[e]?.label"><i></i><template v-if="srv">{{ ENGINES[e]?.label || e }}</template></span><span v-for="l in m.labels" :key="l" class="badge">{{ l }}</span></div></div>
      <div><span class="label">Mes tâches sur ce runner</span>
        <div v-if="mine.length" class="rc-tasks"><button v-for="x in mine" :key="x.id" class="btn sm" @click="openTask(x.id)">{{ x.t.titre }}<span class="muted"> · {{ P(x.t.persona)?.prenom }}</span></button></div>
        <p v-else class="help" style="margin:0">Aucune de tes tâches ne tourne ici{{ others.length ? ' ; en cours : ' + others.join(', ') : '' }}.</p></div>
    </template>
    <p v-else class="t2" style="margin:0">Ce runner n’est plus dans le cockpit.</p>
    <template #foot><button v-if="isAdmin && m" class="btn" @click="manage">Gérer dans Machines</button><button class="btn primary" @click="$emit('close')">Fermer</button></template>
  </modal-box>`,
});

/* ---------- mode serveur : écran pas encore branché ---------- */
app.component('srv-pending', {
  props: { route: String },
  setup(props) {
    const NAMES = { projets: 'Projets', projet: 'Projet', equipe: 'Équipe', taches: 'Tâches', consommation: 'Consommation', personas: 'Personas', persona: 'Éditeur de persona', machines: 'Machines', releases: 'Releases des runners', acces: 'Utilisateurs et accès', audit: 'Journal d’audit', compte: 'Mon compte' };
    const name = computed(() => NAMES[props.route] || 'Cet écran');
    return { name };
  },
  template: `<div class="srv-wait">
  <h1 class="h1">{{ name }}</h1>
  <div class="card pad">
    <p class="t2" style="margin:0">Cet écran n’est pas encore branché sur le serveur. Le lot W branche l’interface écran par écran : la connexion, l’accueil, les notifications, les fils de l’équipe, les tâches, les projets et les comptes sont faits ; viennent ensuite les machines, les personas et la consommation. D’ici là, la démo du prototype, ouverte hors serveur, le montre avec des données fictives.</p>
    <p style="margin:14px 0 0"><a class="btn" href="#accueil">Revenir à l’accueil</a></p>
  </div>
</div>`,
});

app.component('home-view', {
  setup() {
    const u = me_();
    if (!store.ui.home[u.id]) store.ui.home[u.id] = { proj: '', who: 'moi', st: [], clos: false, q: '' };
    const f = store.ui.home[u.id];
    const canPeople = u.role === 'admin' || u.role === 'superviseur';
    if (!canPeople) f.who = 'moi';
    const projs = computed(() => visibleProjects(u).filter(p => p.status === 'actif'));
    if (f.proj && !projs.value.some(p => p.id === f.proj)) f.proj = '';
    const people = computed(() => {
      const ids = new Set();
      for (const p of projs.value) if (u.role === 'admin' || p.owner === u.id) { ids.add(p.owner); p.members.forEach(x => ids.add(x)); }
      ids.delete(u.id);
      return store.users.filter(x => ids.has(x.id) && x.status === 'actif');
    });
    if (!['moi', 'tous'].includes(f.who) && !people.value.some(x => x.id === f.who)) f.who = 'moi';
    const rows = computed(() => visibleSujets(u).filter(x => projs.value.some(p => p.id === x.project)).map(x => ({ s: x, i: sujetInfo(x) })));
    const scoped = computed(() => rows.value.filter(r => (!f.proj || r.s.project === f.proj) && (f.who === 'tous' || (f.who === 'moi' ? r.s.assignee === u.id : r.s.assignee === f.who))));
    const counts = computed(() => { const c = { 'a-cadrer': 0, cadrage: 0, realisation: 0, clos: 0 }; scoped.value.forEach(r => { c[r.i.state === 'abandonne' ? 'clos' : r.i.state]++; }); return c; });
    const mine = r => r.s.assignee === u.id;
    const needsMe = r => mine(r) && (r.i.state === 'a-cadrer' || !!r.i.pending || r.i.waiting);
    const RANK = { 'a-cadrer': 1, cadrage: 2, realisation: 3, clos: 4, abandonne: 5 }, PR = { haute: 0, normale: 1, basse: 2 };
    const shown = computed(() => {
      const q = norm(f.q || '');
      return scoped.value.filter(r => {
        const open = !['clos', 'abandonne'].includes(r.i.state);
        if (!open && !f.clos) return false;
        if (f.st.length && !f.st.includes(r.i.state) && !(f.clos && !open)) return false;
        return !q || norm(`${r.s.titre} ${r.s.desc} ${uName(r.s.assignee)} ${pName(r.s.project)}`).includes(q);
      }).sort((a, b) => (needsMe(b) - needsMe(a)) || RANK[a.i.state] - RANK[b.i.state] || PR[a.s.prio] - PR[b.s.prio] || b.i.lastAt - a.i.lastAt);
    });
    const openCount = computed(() => scoped.value.filter(r => !['clos', 'abandonne'].includes(r.i.state)).length);
    const waitingMe = computed(() => rows.value.filter(needsMe).length);
    const filtered = computed(() => !!(f.proj || f.st.length || f.q || f.who !== 'moi'));
    const listTitle = computed(() => f.who === 'tous' ? 'Sujets de l’équipe' : f.who === 'moi' ? 'Mes sujets' : 'Sujets de ' + uFirst(f.who));
    function toggle(k) { const i = f.st.indexOf(k); if (i < 0) f.st.push(k); else f.st.splice(i, 1); }
    function clear() { f.proj = ''; f.st.splice(0); f.q = ''; f.who = 'moi'; f.clos = false; }
    const leadName = x => lead(x.project)?.prenom || 'Camille';
    function cta(r) {
      if (!mine(r)) return 'Détails';
      const L = leadName(r.s);
      if (r.i.state === 'a-cadrer') return `Cadrer avec ${L}`;
      if (r.i.pending) return 'Valider le plan';
      if (r.i.state === 'cadrage') return r.i.waiting ? `Répondre à ${L}` : 'Reprendre le cadrage';
      if (r.i.state === 'realisation') return `Suivre avec ${L}`;
      return 'Détails';
    }
    const detail = ref(null), creating = ref(null), reassignTo = ref('');
    function open(r) { if (mine(r) && !['clos', 'abandonne'].includes(r.i.state)) openSujet(r.s); else show(r.s); }
    function show(x) { detail.value = x; reassignTo.value = x.assignee; if (x.srv) srvHistory(x); }
    // Notification d'un sujet (RG_35_03) : son détail s'ouvre.
    watch(() => store.ui.openSujet, id => { const x = id && store.sujets.find(y => y.id === id); if (x) { store.ui.openSujet = null; show(x); } }, { immediate: true });
    const dInfo = computed(() => detail.value && sujetInfo(detail.value));
    const dTasks = computed(() => detail.value ? sujetTasks(detail.value).slice(0, 8) : []);
    const dPr = computed(() => detail.value && store.projects.find(p => p.id === detail.value.project));
    const dMine = computed(() => detail.value?.assignee === u.id);
    const dManage = computed(() => !!dPr.value && canManage(dPr.value, u));
    const dEdit = computed(() => !!detail.value && canEditSujet(detail.value, u));
    const dOpen = computed(() => dInfo.value && !['clos', 'abandonne'].includes(dInfo.value.state));
    const dialog = ref(null);
    function goThread() { const x = detail.value; detail.value = null; openSujet(x); }
    function goKanban() { setProject(detail.value.project); detail.value = null; location.hash = 'taches'; }
    function reassign() {
      if (SRV.on) return srvPatchSujet(detail.value, { assignee_id: reassignTo.value }, `Sujet confié à ${uName(reassignTo.value)}.`).then(r => r && srvHistory(detail.value));
      reassignSujet(detail.value, reassignTo.value, u); toast(`Sujet confié à ${uName(reassignTo.value)}.`, 'good');
    }
    function close_() {
      const x = detail.value, i = dInfo.value;
      if (SRV.on) {
        // RG_36_10 : le serveur compte les tâches ouvertes et demande confirmation.
        const go = confirm => SRVX.api(`/sujets/${x.id}`, { method: 'PATCH', body: { action: 'close', ...(confirm ? { confirm: true } : {}) } })
          .then(r => { srvUpsert(store.sujets, srvSujet(r.sujet)); toast('Sujet clos.', 'good'); detail.value = null; })
          .catch(e => { if (e.code === 'confirm') dialog.value = { title: 'Clore le sujet', text: `${e.message} Elles restent dans le kanban, mais le sujet quitte l’accueil.`, ok: 'Clore quand même', run: () => go(true) }; else toast(e.message, 'bad'); });
        return go(false);
      }
      const run = () => { x.closed = Date.now(); logS(x, 'clos', u.name); toast('Sujet clos.', 'good'); detail.value = null; };
      if (i.open) dialog.value = { title: 'Clore le sujet', text: `${i.open} tâche${i.open > 1 ? 's' : ''} du sujet ne sont pas terminées. Elles restent dans le kanban, mais le sujet quitte l’accueil.`, ok: 'Clore quand même', run };
      else run();
    }
    function abandon() {
      const x = detail.value;
      dialog.value = { title: 'Abandonner le sujet', text: 'Le sujet passe en « Abandonné » et quitte l’accueil. Son fil de cadrage et ses tâches éventuelles restent consultables.', ok: 'Abandonner', danger: true,
        run: () => {
          if (SRV.on) return srvPatchSujet(x, { action: 'abandon' }, 'Sujet abandonné.').then(r => { if (r) detail.value = null; });
          x.abandoned = Date.now(); logS(x, 'abandonné', u.name); detail.value = null; toast('Sujet abandonné.');
        } };
    }
    function reopen() {
      const x = detail.value;
      if (SRV.on) return srvPatchSujet(x, { action: 'reopen' }, 'Sujet rouvert.').then(r => r && srvHistory(x));
      delete x.closed; delete x.abandoned; logS(x, 'rouvert', u.name); toast('Sujet rouvert.', 'good');
    }
    // création
    const nf = reactive({ project: '', titre: '', desc: '', prio: 'normale', assignee: u.id }), nErr = reactive({});
    function openNew() {
      Object.assign(nf, { project: f.proj || curProjId() || projs.value[0]?.id || '', titre: '', desc: '', prio: 'normale', assignee: f.who !== 'moi' && f.who !== 'tous' ? f.who : u.id });
      Object.keys(nErr).forEach(k => delete nErr[k]); creating.value = true;
    }
    // Palette de commandes : « Nouveau sujet » ouvre la création en arrivant sur l'accueil.
    watch(() => store.ui.intent, i => { if (i?.kind === 'nouveau-sujet' && projs.value.length) { store.ui.intent = null; openNew(); } }, { immediate: true });
    const nPr = computed(() => store.projects.find(p => p.id === nf.project));
    const nPeople = computed(() => assignables(nPr.value, u));
    const nCanAssign = computed(() => !!nPr.value && canManage(nPr.value, u));
    watch(() => nf.project, () => { if (!nPeople.value.some(x => x.id === nf.assignee)) nf.assignee = u.id; });
    function submitNew(start) {
      Object.keys(nErr).forEach(k => delete nErr[k]);
      if (!nPr.value) nErr.project = 'Choisis un projet.';
      if (nf.titre.trim().length < 4) nErr.titre = 'Donne un titre d’au moins 4 caractères.';
      if (Object.keys(nErr).length) return;
      Promise.resolve(createSujet(nf, u)).then(x => {
        creating.value = false;
        if (x.assignee !== u.id) toast(`Sujet confié à ${uName(x.assignee)} : il ou elle est notifié.`, 'good');
        else if (start) openSujet(x);
        else toast('Sujet créé.', 'good');
      }).catch(e => { nErr.titre = e.message; });
    }
    const pct = r => r.i.total ? Math.round(r.i.done / r.i.total * 100) : 0;
    const user = id => store.users.find(x => x.id === id);
    return { u, f, canPeople, projs, people, counts, shown, openCount, waitingMe, filtered, listTitle, toggle, clear, cta, open, show, mine, leadName, pct, user,
      detail, dInfo, dTasks, dPr, dMine, dManage, dEdit, dOpen, reassignTo, goThread, goKanban, reassign, close_, abandon, reopen, dialog,
      creating, nf, nErr, nPr, nPeople, nCanAssign, openNew, submitNew, SUJET_ST, PRIO, ST_LABEL, assignables, pName, uName, uFirst, relTime, P, SVG, ROLES };
  },
  template: `<div class="home">
  <div class="between wrap" style="gap:12px;align-items:flex-end">
    <div><h1 class="h1">Bonjour {{ u.first || u.name }}</h1>
      <p class="sub">{{ openCount ? openCount + ' sujet' + (openCount>1?'s':'') + ' en cours' : 'Aucun sujet en cours' }}<template v-if="waitingMe"> · {{ waitingMe }} t’attend{{ waitingMe>1?'ent':'' }}</template>. Un sujet se cadre avec la cheffe de projet ; le plan validé devient un lot du kanban.</p></div>
    <button class="btn primary" @click="openNew" :disabled="!projs.length"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" v-html="SVG.plus"></svg>Nouveau sujet</button>
  </div>
  <div class="hstats" role="group" aria-label="Filtrer par état">
    <button v-for="k in ['a-cadrer','cadrage','realisation']" :key="k" class="card hst" :class="[k, {on: f.st.includes(k)}]" :aria-pressed="f.st.includes(k)" @click="toggle(k)"><small>{{ SUJET_ST[k][0] }}</small><b>{{ counts[k] }}</b></button>
    <button class="card hst clos" :class="{on: f.clos}" :aria-pressed="f.clos" @click="f.clos=!f.clos"><small>Clos ou abandonnés</small><b>{{ counts.clos }}</b></button>
  </div>
  <div class="toolbar">
    <select class="input" style="width:auto" v-model="f.proj" aria-label="Filtrer par projet"><option value="">Tous mes projets</option><option v-for="p in projs" :key="p.id" :value="p.id">{{ p.name }}</option></select>
    <select v-if="canPeople" class="input" style="width:auto" v-model="f.who" aria-label="Filtrer par personne assignée"><option value="moi">Assignés à moi</option><option value="tous">Toute l’équipe</option><option v-for="x in people" :key="x.id" :value="x.id">{{ x.name }}</option></select>
    <button v-if="filtered" class="btn sm ghost" @click="clear">Retirer les filtres</button>
    <input class="input search" v-model="f.q" placeholder="Rechercher un sujet" aria-label="Rechercher un sujet" style="margin-left:auto">
  </div>
  <section class="card sujets" :aria-label="listTitle">
    <div class="card-h"><h3>{{ listTitle }}</h3><span class="muted" style="font-size:12.5px">{{ shown.length }}</span></div>
    <article v-for="r in shown" :key="r.s.id" class="sj" :class="'st-' + r.i.state">
      <button class="sj-open" @click="open(r)">
        <span class="sj-st"><span class="badge" :class="SUJET_ST[r.i.state][1]"><span class="dot"></span>{{ SUJET_ST[r.i.state][0] }}</span></span>
        <span class="sj-main">
          <b class="sj-t">{{ r.s.titre }}</b>
          <span class="sj-d">{{ r.s.desc }}</span>
          <span class="sj-m">
            <span class="pj"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.folder"></svg>{{ pName(r.s.project) }}</span>
            <span v-if="r.s.prio==='haute'" class="badge bad">priorité haute</span>
            <span v-if="r.i.pending" class="badge warn">plan à valider</span>
            <span v-else-if="r.i.waiting && mine(r)" class="badge info">{{ leadName(r.s) }} attend ta réponse</span>
            <span class="muted">{{ r.s.by===r.s.assignee ? 'créé' : 'confié par ' + uFirst(r.s.by) }} {{ relTime(r.s.created) }}</span>
          </span>
        </span>
        <span class="sj-side">
          <span v-if="!mine(r)" class="sj-who"><user-av :u="user(r.s.assignee)" sm/>{{ uFirst(r.s.assignee) }}</span>
          <span v-if="r.i.total" class="sj-prog"><span class="bar"><i :style="{width: pct(r) + '%'}"></i></span><small>{{ r.i.done }} / {{ r.i.total }} tâches</small></span>
          <span class="sj-cta">{{ cta(r) }}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></span>
        </span>
      </button>
      <button class="btn sm icon ghost sj-more" @click="show(r.s)" :aria-label="'Détails du sujet ' + r.s.titre" title="Détails"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
    </article>
    <div v-if="!projs.length" class="empty">Tu n’es membre d’aucun projet actif. Un superviseur ou un admin doit t’ajouter à un projet.</div>
    <div v-else-if="!shown.length && filtered" class="empty">Aucun sujet ne correspond à ces filtres.<br><button class="btn sm" style="margin-top:8px" @click="clear">Retirer les filtres</button></div>
    <div v-else-if="!shown.length" class="empty">Aucun sujet en cours.<br>Crée un sujet, puis cadre-le avec la cheffe de projet.</div>
  </section>

  <modal-box v-if="detail" :title="detail.titre" wide @close="detail=null">
    <div class="row" style="gap:8px">
      <span class="badge" :class="SUJET_ST[dInfo.state][1]"><span class="dot"></span>{{ SUJET_ST[dInfo.state][0] }}</span>
      <span class="badge" :class="{bad: detail.prio==='haute'}">priorité {{ PRIO[detail.prio].toLowerCase() }}</span>
      <span class="badge">{{ pName(detail.project) }}</span>
      <span v-if="dInfo.pending" class="badge warn">plan à valider</span>
    </div>
    <p class="t2" style="margin:0;white-space:pre-wrap">{{ detail.desc || 'Pas de description.' }}</p>
    <div class="sj-kv">
      <div><span class="label">Assigné à</span><span class="row" style="gap:8px"><user-av :u="user(detail.assignee)" sm/>{{ uName(detail.assignee) }}</span></div>
      <div><span class="label">{{ detail.by===detail.assignee ? 'Créé par' : 'Confié par' }}</span><span>{{ uName(detail.by) }} · {{ relTime(detail.created) }}</span></div>
    </div>
    <div v-if="dManage && dOpen"><span class="label">Réassigner</span>
      <div class="row" style="gap:8px"><select class="input" style="width:auto;flex:1" v-model="reassignTo" aria-label="Personne assignée"><option v-for="x in (dPr ? assignables(dPr, u) : [])" :key="x.id" :value="x.id">{{ x.name }}</option></select><button class="btn" :disabled="reassignTo===detail.assignee" @click="reassign">Réassigner</button></div>
      <p class="help" style="margin:4px 0 0">Le lot et ses tâches restent rattachés au sujet. Le fil de cadrage reste privé à l’ancien assigné ; le nouveau en ouvre un avec la cheffe de projet.</p></div>
    <div><span class="label">Cadrage</span>
      <p class="help" style="margin:0" v-if="dInfo.state==='a-cadrer'">Pas encore commencé. {{ dMine ? 'Ouvre le fil pour cadrer le besoin avec ' + leadName(detail) + '.' : uFirst(detail.assignee) + ' le cadre avec ' + leadName(detail) + ' depuis son accueil.' }}</p>
      <p class="help" style="margin:0" v-else-if="!dMine">Fil privé de {{ uFirst(detail.assignee) }} avec {{ leadName(detail) }}. Le plan validé et ses tâches sont dans le kanban du projet.</p>
      <p class="help" style="margin:0" v-else>Fil privé avec {{ leadName(detail) }}<template v-if="dInfo.pending"> : un plan attend ta validation</template>.</p></div>
    <div v-if="dTasks.length"><span class="label">Réalisation · {{ dInfo.done }} / {{ dInfo.total }} tâches terminées</span>
      <span class="bar" style="display:block;margin:4px 0 8px"><i :style="{width: (dInfo.total ? dInfo.done/dInfo.total*100 : 0) + '%'}"></i></span>
      <div class="sj-tasks"><div v-for="t in dTasks" :key="t.id" class="row" style="gap:8px;justify-content:space-between"><span class="row nw" style="gap:8px;min-width:0"><p-icon v-if="P(t.persona)" :p="P(t.persona)" :size="22"/><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ t.titre }}</span></span><span class="badge" :class="{good: t.status==='fait', warn: t.status==='revue' || t.status==='en-cours', bad: t.status==='echec'}">{{ ST_LABEL[t.status] }}</span></div></div></div>
    <div><span class="label">Historique</span><div class="hist"><div v-for="(h,i) in detail.history" :key="i"><span class="mono muted">{{ relTime(h.at) }}</span> {{ h.what }} <span class="muted">· {{ h.by }}</span></div></div></div>
    <template #foot>
      <button v-if="dEdit && dOpen && dInfo.state!=='realisation'" class="btn ghost danger" @click="abandon">Abandonner</button>
      <button v-if="dEdit && dOpen" class="btn ghost" @click="close_">Clore le sujet</button>
      <button v-if="dEdit && !dOpen" class="btn ghost" @click="reopen">Rouvrir</button>
      <button v-if="dTasks.length" class="btn" @click="goKanban">Voir le kanban</button>
      <button v-if="dMine && dOpen" class="btn primary" @click="goThread">{{ dInfo.state==='a-cadrer' ? 'Cadrer avec ' + leadName(detail) : 'Ouvrir le fil de cadrage' }}</button>
    </template>
  </modal-box>

  <modal-box v-if="creating" title="Nouveau sujet" @close="creating=null">
    <div><label class="label" for="nsj-p">Projet</label><select id="nsj-p" class="input" v-model="nf.project"><option v-for="p in projs" :key="p.id" :value="p.id">{{ p.name }}</option></select><p v-if="nErr.project" class="err">{{ nErr.project }}</p></div>
    <div><label class="label" for="nsj-t">Titre</label><input id="nsj-t" class="input" v-model="nf.titre" maxlength="120" placeholder="Ce qu’il faut obtenir, en une phrase"><p v-if="nErr.titre" class="err">{{ nErr.titre }}</p></div>
    <div><label class="label" for="nsj-d">Description</label><textarea id="nsj-d" class="input" rows="4" v-model="nf.desc" maxlength="1200" placeholder="Le contexte et le besoin. La cheffe de projet posera les questions qui manquent."></textarea></div>
    <div><span class="label">Priorité</span><div class="seg" role="group" aria-label="Priorité"><button v-for="(l,k) in PRIO" :key="k" :class="{on: nf.prio===k}" @click="nf.prio=k">{{ l }}</button></div></div>
    <div><label class="label" for="nsj-a">Assigné à</label>
      <select id="nsj-a" class="input" v-model="nf.assignee" :disabled="!nCanAssign"><option v-for="x in nPeople" :key="x.id" :value="x.id">{{ x.id===u.id ? x.name + ' (moi)' : x.name }}</option></select>
      <p class="help" style="margin:4px 0 0">{{ nCanAssign ? 'Tu peux confier ce sujet à un membre du projet : il le retrouve sur son accueil, avec une notification.' : 'Seuls le superviseur du projet et les admins assignent un sujet à quelqu’un d’autre.' }}</p></div>
    <template #foot>
      <button class="btn ghost" @click="creating=null">Annuler</button>
      <button v-if="nf.assignee===u.id" class="btn" @click="submitNew(false)">Créer</button>
      <button class="btn primary" @click="submitNew(nf.assignee===u.id)">{{ nf.assignee===u.id ? 'Créer et cadrer' : 'Créer et confier' }}</button>
    </template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});
app.component('team-view', {
  setup() {
    const uid = computed(() => store.session);
    const proj = computed(() => curProjId());
    const RK = computed(() => reunionKey(proj.value));
    const cur = computed({
      get: () => { const k = store.ui.thread[uid.value]; return k && projOfKey(k) === proj.value ? k : threadKey(uid.value, lead(proj.value)?.id || teamOf(proj.value)[0]?.id || 'camille', proj.value); },
      set: v => { store.ui.thread[uid.value] = v; },
    });
    const isR = computed(() => cur.value === RK.value);
    const curPid = computed(() => (isR.value ? null : pidOfKey(cur.value)));
    const curP = computed(() => curPid.value && P(curPid.value));
    const curS = computed(() => (isR.value ? null : sujetOfKey(cur.value)));
    const curSInfo = computed(() => curS.value && sujetInfo(curS.value));
    // Fil d'exécution d'une tâche (mode serveur) : lu à l'ouverture, en lecture seule (la persona y travaille).
    const curT = computed(() => srvTaskOfKey(cur.value));
    watch(cur, k => { const id = SRV.on && SRV.keys[k]; if (id && !SRV.msgs[id]) srvLoadMessages(id).catch(() => {}); }, { immediate: true });
    function openTaskCard(t) { setProject(t.project_id); store.ui.openTask = t.id; location.hash = 'taches'; }
    const msgs = computed(() => thread(cur.value).msgs);
    const team = computed(() => teamOf(proj.value));
    const myThreads = computed(() => {
      // Fils d'exécution des tâches (mode serveur) : listés seulement quand on en ouvre un, depuis la fiche d'une tâche.
      const keys = Object.keys(store.threads).filter(k => k.startsWith(proj.value + '/' + uid.value + ':') && store.threads[k].msgs.length && (!isTaskKey(k) || k === cur.value));
      if (!isR.value && !keys.includes(cur.value)) keys.push(cur.value);
      return keys.map(k => ({ key: k, p: P(pidOfKey(k)), s: sujetOfKey(k), tk: srvTaskOfKey(k) })).filter(x => x.p);
    });
    const unread = k => (store.threads[k]?.msgs.length || 0) > (store.threads[k]?.read?.[uid.value] || 0);
    watch([cur, () => msgs.value.length], () => { const t = thread(cur.value); t.read[uid.value] = t.msgs.length; if (SRV.on) srvMarkRead(cur.value); }, { immediate: true });
    // Mode serveur : fils et messages du projet chargés à l'ouverture de l'écran, puis tenus à jour en direct.
    if (SRV.on) { srvLoadThreads(proj.value); srvLoadUsage(); }
    // Fil désigné par une notification (« Plan à valider ») : ouvert dès que les fils du projet sont là.
    watch(() => [store.ui.srvOpenThread, SRV.loaded[proj.value]], ([id]) => {
      if (!SRV.on || !id) return;
      const key = srvKeyOf(id);
      if (key) { cur.value = key; store.ui.srvOpenThread = null; }
      else if (SRV.loaded[proj.value] === 'ok') store.ui.srvOpenThread = null;
    }, { immediate: true });
    const mine = computed(() => (SRV.on
      ? { tokens: SRV.usage?.tokens || 0, machineMs: SRV.usage?.machine_ms || 0, runs: SRV.usage?.runs || 0, usd: SRV.usage?.cost_usd || 0 }
      : store.usage.byUser[uid.value] || { tokens: 0, machineMs: 0, humanMs: 0 }));
    const pending = computed(() => (SRV.on
      ? Object.values(SRV.plans).filter(pl => pl.status === 'proposee' && pl.project_id === proj.value
          && (pl.requested_by === uid.value || (SRV.threads[pl.thread_id]?.user_id === uid.value && SRV.threads[pl.thread_id]?.kind !== 'reunion')))
        .map(pl => srvPlanView(pl.id)).filter(pl => pl?.thread)
      : Object.values(store.plans).filter(pl => pl.uid === uid.value && pl.project === proj.value && pl.status === 'propose')));
    // Exécution en cours dans le fil affiché ; en mode serveur, celle du serveur (en file ou en cours).
    const srvRunView = r => r && { id: r.id, start: r.started_at || r.created_at, queued: r.status === 'queued', waiting: r.status === 'queued' ? r.waiting || null : null };
    const run = computed(() => (SRV.on
      ? srvRunView(Object.values(SRV.runs).filter(r => r.thread_id === SRV.keys[cur.value]).sort((a, b) => (b.status === 'running') - (a.status === 'running'))[0])
      : curP.value ? runs[curP.value.id] : Object.values(runs).find(r => r.thread === RK.value)));
    const runFor = pid => runs[pid];
    function stateOf(p) {
      if (SRV.on) { const rs = Object.values(SRV.runs).filter(r => r.persona_id === p.id); return rs.some(r => r.status === 'running') ? 'en cours' : rs.length ? 'attend' : 'libre'; }
      const r = runs[p.id]; return r ? (r.queued ? 'attend' : 'en cours') : 'libre';
    }
    function open(p) { cur.value = threadKey(uid.value, p.id); }
    function stop() {
      if (SRV.on) { const id = run.value?.id; if (id) srvTry(() => SRVX.api(`/runs/${id}/cancel`, { body: {} }), 'Exécution arrêtée.'); return; }
      run.value?.ctrl?.abort();
    }
    function author(m) {
      if (m.from === 'system') return { name: 'Cockpit' };
      if (m.from.startsWith('u:')) { const u = store.users.find(x => x.id === m.from.slice(2)); return { name: u?.name || 'Utilisateur', u }; }
      const p = P(m.from.slice(2)); return { name: p?.prenom || 'Persona', p };
    }
    function parts(text) {
      return String(text || '').split(/(@[\p{L}\p{N}_-]+)/u).map(s => ({ s, m: s.startsWith('@') && !!findMention(s.slice(1)) }));
    }
    const msgBox = ref(null);
    watch(() => [msgs.value.length, msgs.value[msgs.value.length - 1]?.text], () => nextTick(() => { const el = msgBox.value; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight; }));
    watch(cur, () => nextTick(() => { if (msgBox.value) msgBox.value.scrollTop = msgBox.value.scrollHeight; }), { immediate: true });
    const plan = id => (SRV.on ? srvPlanView(id) : store.plans[id]);
    function srvDecide(pl, action, ok) {
      return srvTry(() => SRVX.api(`/plans/${pl.id}/decision`, { body: { action } }), ok).then(r => { if (r) SRV.plans[r.plan.id] = r.plan; });
    }
    function validate(pl) {
      if (pl.status !== 'propose') return;
      if (SRV.on) return srvDecide(pl, 'validate', 'Plan validé : ses tâches partent au kanban du projet.');
      executePlan(pl); toast('Plan validé : Camille distribue les tâches.', 'good');
    }
    function refuse(pl) {
      if (SRV.on) return srvDecide(pl, 'refuse', '');
      pl.status = 'refuse'; addMsg(pl.thread, { from: 'system', text: 'Plan refusé. Précise ta demande à Camille pour un nouveau découpage.' });
    }
    function goPlan(pl) { cur.value = pl.thread; }
    // Temps humain (RG_26_05) : au premier plan, le plan qui attend une décision dans ce fil (sa revue), ou la tâche dont
    // c'est le fil d'exécution.
    if (SRV.on) {
      watch([cur, () => Object.keys(SRV.plans).length, () => Object.values(SRV.plans).filter(pl => pl.status === 'proposee').length], () => {
        const pl = Object.values(SRV.plans).find(x => x.status === 'proposee' && srvKeyOf(x.thread_id) === cur.value), tk = srvTaskOfKey(cur.value);
        humanFocus(pl ? { plan: pl.id, review: true } : tk ? { task: tk.id, review: tk.status === 'en-revue' } : null, 'equipe');
      }, { immediate: true });
      onBeforeUnmount(() => humanFocus(null, 'equipe'));
    }
    const P_ = P;
    const viewer = computed(() => { const v = store.ui.viewer[uid.value]; return v && v.proj === proj.value ? v : null; });
    function mp(m) {
      if (m.from === 'system') return { body: m.text, cards: m.card ? [cleanCard(m.card, true)].filter(Boolean) : [] };
      return m.from.startsWith('p:') && m.status !== 'stream' ? splitCards(m.text) : { body: m.text, cards: [] };
    }
    const richMsg = m => m.from.startsWith('p:') && m.status !== 'stream';
    const tall = reactive({}), open_ = reactive({});
    const CLAMP = 440;
    const hasBlocks = m => window.STTRich && STTRich.hasBlocks(m.text);
    function viewMsg(m) { openViewer({ src: 'msg', proj: proj.value, key: cur.value, id: m.id }); }
    function viewDoc(d) { openViewer({ src: 'doc', proj: d.proj, branch: d.branch, path: d.path }); }
    const dialog = ref(null);
    function cardAct(m, i, a, k) {
      const u = meUser.value, first = u.name.split(' ')[0];
      if (a.act === 'open-doc') return viewDoc(a.arg);
      if (a.act === 'goto') { location.hash = a.arg; return; }
      m.cardDone = m.cardDone || {};
      if (m.cardDone[i]) return;
      if (SRV.on) {
        // RG_34_08 : une réponse par carte, enregistrée par le serveur ; choose y écrit le message, et la persona répond.
        const send = () => srvTry(() => SRVX.api(`/messages/${m.id}/cards/${i}`, { body: { action: k } })).then(r => { if (r) srvAnswered(m.id, i, r.answer); });
        // RG_33_14 : venant du DP, une carte de revue ou de fusion fusionne la branche ; le geste est confirmé d'abord.
        // RG_30_19 : valider une nouvelle version de prompt se confirme aussi.
        if (a.act === 'prompt') {
          dialog.value = { title: 'Valider la nouvelle version', ok: 'Valider la version', run: send,
            text: 'Le prompt change pour les prochains messages : la persona concernée (toute l’équipe pour les règles communes) ouvre une nouvelle session. La version actuelle reste dans l’historique de l’écran Prompts, où elle se rétablit.' };
          return;
        }
        const t = a.act === 'merge' ? SRV.tasks[a.arg?.task_id] : null, pr = t && store.projects.find(x => x.id === t.project_id);
        if (t && t.branch && t.commits && pr && canManage(pr)) {
          dialog.value = { title: a.label, ok: a.label, run: send,
            text: `La branche ${t.branch} (${t.commits} commit${t.commits > 1 ? 's' : ''}) sera fusionnée dans ${pr.branch || 'la branche principale'} : une machine du parc la fusionne, après la vérification du dépôt, puis la pousse.` };
          return;
        }
        send();
        return;
      }
      // RG_30_19 : seul un admin valide une nouvelle version de prompt, après confirmation.
      if (a.act === 'prompt') {
        if (u.role !== 'admin') { toast('Seul un admin valide une nouvelle version de prompt.', 'bad'); return; }
        dialog.value = { title: 'Valider la nouvelle version', ok: 'Valider la version',
          text: 'Le prompt change pour les prochains messages : la persona concernée (toute l’équipe pour les règles communes) ouvre une nouvelle session. La version actuelle reste dans l’historique de l’écran Prompts, où elle se rétablit.',
          run: () => srvTry(() => demoPromptsApi(`/prompts/proposals/${a.arg.id}`, { body: { action: 'validate' } })).then(r => { if (r) toast(`${promptLabel(r.proposal)} : version ${r.proposal.version} en service.`, 'good'); }) };
        return;
      }
      // RG_33_14 : venant du DP, une carte de revue ou de fusion fusionne la branche, après une confirmation qui nomme la branche et sa cible.
      if (a.act === 'merge') {
        const pr = store.projects.find(x => x.id === a.arg.proj);
        if (!pr || !canManage(pr)) { toast('Seul un admin ou le superviseur du projet peut fusionner.', 'bad'); return; }
        const b = store.git[a.arg.proj]?.branches[a.arg.branch];
        if (!b || b.merged) { m.cardDone[i] = 'Branche déjà fusionnée.'; return; }
        const n = b.commits.length;
        dialog.value = { title: a.label, ok: a.label, run: () => { authorizeMerge(a.arg.proj, a.arg.branch, u); m.cardDone[i] = `Fusionnée par ${first} à ${timeStr(Date.now())}`; },
          text: `La branche ${a.arg.branch} (${n} commit${n > 1 ? 's' : ''}) sera fusionnée dans ${pr.branch || 'la branche principale'} : une machine du parc la fusionne, après la vérification du dépôt, puis la pousse.` };
        return;
      }
      if (a.act === 'choose') {
        const p = P(m.from.slice(2)); m.cardDone[i] = `${first} a choisi : ${a.label}`;
        const txt = (p && isR.value ? '@' + p.prenom + ' ' : '') + a.arg;
        addMsg(cur.value, { from: 'u:' + u.id, text: txt }); track(u.id, 'p', 1);
        if (p && p.status === 'active') runPersona(p, cur.value, a.arg, {});
      }
    }
    const meUser = computed(() => store.users.find(u => u.id === uid.value));
    const myVars = computed(() => ptVars(promptTheme(meUser.value)));
    const timeStr = t => new Date(t).toLocaleTimeString(LOCALE[meUser.value?.prefs?.lang] || 'fr-FR', { hour: '2-digit', minute: '2-digit' });
    return { SRV, curT, openTaskCard, ST_LABEL, SRV_TASK, curS, curSInfo, SUJET_ST, tall, open_, CLAMP, viewer, mp, richMsg, hasBlocks, viewMsg, viewDoc, cardAct, dialog, proj, RK, isR, meUser, myVars, store, cur, curP, msgs, team, myThreads, unread, mine, pending, run, runFor, stateOf, open, stop, author, parts, msgBox, plan, validate, refuse, goPlan, P: P_, ENGINES, clock, fmtTok, fmtDur, timeStr, SVG };
  },
  template: `<div class="team" :class="{viewing: !!viewer, vmin: !!(viewer && viewer.min)}">
  <div class="card team-list" aria-label="Équipe">
    <div class="between lh" style="padding:4px 6px 10px"><b>Équipe</b><span class="muted" style="font-size:12px">{{ team.length }} actives</span></div>
    <button v-for="p in team" :key="p.id" class="pr" :class="{on: curP && curP.id===p.id}" @click="open(p)" :title="ENGINES[p.engine].label + ' · ' + p.model + ' · effort ' + p.effort">
      <p-icon :p="p" :size="34"/>
      <div class="nm"><b>{{ p.prenom }}</b> <span class="prov" :class="p.engine"><i></i></span><div>{{ p.role }}</div></div>
      <span class="badge" :class="stateOf(p)==='libre' ? 'off' : stateOf(p)==='attend' ? 'warn' : 'good live'"><span class="dot"></span>{{ stateOf(p) }}</span>
    </button>
    <div v-if="!team.length" class="empty">Aucune persona active. Un admin peut restaurer la configuration par défaut.</div>
  </div>
  <div class="card chat">
    <div class="card-h">
      <p-icon v-if="curP" :p="curP" :size="38"/>
      <span v-else class="ai" style="width:38px;height:38px;display:grid;place-items:center;border:1px solid var(--border-2);border-radius:10px;color:var(--accent)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" v-html="SVG.hash"></svg></span>
      <div style="min-width:0;flex:1">
        <h3>{{ curP ? curP.prenom : 'Réunion' }}</h3>
        <div class="meta" v-if="curS">Cadrage du sujet · {{ curS.titre }}</div>
        <div class="meta" v-else-if="curT">Fil d’exécution · {{ curT.code }} · {{ curT.title }}</div>
        <div class="meta" v-else-if="curP">Fil privé · {{ store.users.find(u=>u.id===store.session).name.split(' ')[0] }} ↔ {{ curP.prenom }} · {{ ENGINES[curP.engine].label }} · {{ curP.effort }}</div>
        <div class="meta" v-else>Fil partagé du projet · visible par ses membres</div>
      </div>
      <select class="input thread-pick" style="width:auto;max-width:42%;min-height:36px;font-size:14px" v-model="cur" aria-label="Changer de fil">
        <option :value="RK"># Réunion</option>
        <option v-for="t in myThreads" :key="t.key" :value="t.key">{{ t.p.prenom }}{{ t.s ? ' · sujet : ' + t.s.titre.slice(0, 28) : t.tk ? ' · tâche ' + t.tk.code : '' }}</option>
        <option v-for="p in team.filter(p => !myThreads.some(t => t.p.id===p.id && !t.s))" :key="'n'+p.id" :value="proj + '/' + store.session + ':' + p.id">{{ p.prenom }} (nouveau)</option>
      </select>
      <template v-if="run">
        <span class="badge live" :class="run.queued ? 'warn' : 'good'" :title="run.waiting || null"><span class="dot"></span>{{ run.queued ? 'en file' : 'en cours' }} · {{ Math.max(0, Math.round((clock - run.start)/1000)) }} s</span>
        <button class="btn sm danger" @click="stop" title="Arrêter l’exécution"><svg viewBox="0 0 24 24" fill="currentColor" v-html="SVG.stop"></svg><span class="sr">Arrêter</span></button>
      </template>
    </div>
    <div v-if="run && run.waiting" class="sj-bar run-wait" role="status"><span class="badge warn"><span class="dot"></span>en file</span><span class="t2">{{ run.waiting }}</span></div>
    <div v-if="curT" class="sj-bar"><span class="badge" :class="{good: curT.status==='terminee', warn: ['en-cours','en-revue','bloquee'].includes(curT.status), bad: curT.status==='echec'}"><span class="dot"></span>{{ ST_LABEL[SRV_TASK[curT.status]] }}</span><span class="t2">{{ P(curT.assignee)?.prenom }} y travaille sur la tâche ; pour lui écrire, passe par son fil privé.</span><button class="btn sm ghost" @click="openTaskCard(curT)">Voir la tâche</button></div>
    <div v-if="curS" class="sj-bar"><span class="badge" :class="SUJET_ST[curSInfo.state][1]"><span class="dot"></span>{{ SUJET_ST[curSInfo.state][0] }}</span><span class="t2">Fil privé de cadrage : le plan que tu valides ici devient un lot rattaché au sujet.</span><a href="#accueil" class="btn sm ghost">Accueil</a></div>
    <div class="msgs" ref="msgBox" aria-live="polite">
      <div v-if="!msgs.length && SRV.on && SRV.loaded[proj] === 'chargement'" class="empty">Chargement des fils…</div>
      <div v-else-if="!msgs.length" class="empty">Écris ton premier message à {{ curP ? curP.prenom : 'l’équipe' }}.<br><span v-if="curP && curP.roleKey==='cheffe-de-projet'">Camille te propose un plan découpé en tâches, que tu valides avant distribution.</span></div>
      <div v-for="m in msgs" :key="m.id" class="msg" :class="{wide: richMsg(m) || m.card, me: m.from==='u:'+store.session, sys: m.from==='system' && !m.card, sysc: m.from==='system' && m.card, themed: m.from==='u:'+store.session && meUser.prefs.applyMine}" :style="m.from==='u:'+store.session && meUser.prefs.applyMine ? myVars : null">
        <template v-if="m.from!=='system'">
          <p-icon v-if="author(m).p" :p="author(m).p" :size="32"/>
          <user-av v-else-if="author(m).u" :u="author(m).u" sm/>
        </template>
        <div>
          <div class="who-line" v-if="m.from!=='u:'+store.session && (m.from!=='system' || m.card)"><b>{{ author(m).name }}</b> · {{ timeStr(m.at) }}<span v-if="m.task"> · tâche</span>
            <button v-if="richMsg(m) && hasBlocks(m)" class="mview" :class="{on: viewer && viewer.src==='msg' && viewer.id===m.id}" @click="viewMsg(m)" title="Ouvrir dans la visionneuse"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.panel"></svg><span>Visionneuse</span></button></div>
          <div class="bubble" :class="{rich: richMsg(m)}">
            <span v-if="m.status==='stream' && !m.text" class="typing" aria-label="Rédaction en cours"><i></i><i></i><i></i></span>
            <div v-if="richMsg(m) && mp(m).body" class="clampbox" :class="{clamped: tall[m.id] && !open_[m.id]}"><rich-view :src="mp(m).body" mentions @size="h => tall[m.id] = h > CLAMP + 60"/></div>
            <div v-if="richMsg(m) && tall[m.id]" class="clamp-acts"><button class="btn sm ghost" @click="open_[m.id] = !open_[m.id]" :aria-expanded="!!open_[m.id]">{{ open_[m.id] ? 'Réduire' : 'Tout afficher' }}</button><button class="btn sm ghost" @click="viewMsg(m)">Ouvrir dans la visionneuse</button></div>
            <template v-else-if="!richMsg(m)"><template v-for="(x,i) in parts(m.text)" :key="i"><span v-if="x.m" class="mention">{{ x.s }}</span><template v-else>{{ x.s }}</template></template></template>
            <msg-card v-for="(c,i) in mp(m).cards" :key="'c'+i" :card="c" :done="m.cardDone && m.cardDone[i]" @act="(a, k) => cardAct(m, i, a, k)"/>
            <button v-if="m.doc" class="doc-chip" :class="{on: viewer && viewer.src==='doc' && viewer.path===m.doc.path}" @click="viewDoc(m.doc)" :title="'Ouvrir ' + m.doc.path + ' dans la visionneuse'"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.file"></svg><span class="mono ell">{{ m.doc.path }}</span><span class="muted ell">{{ m.doc.branch }}</span></button>
            <div v-if="m.plan && plan(m.plan)" class="plan">
              <div class="ph">Plan · {{ plan(m.plan).objectif }}</div>
              <div v-for="(t,i) in plan(m.plan).tasks" :key="i" class="task">
                <p-icon v-if="P(t.persona)" :p="P(t.persona)" :size="28"/>
                <div style="flex:1;min-width:0"><b>{{ t.titre }}</b><div class="muted" style="font-size:12.5px">{{ P(t.persona)?.prenom }} · effort {{ t.effort }} · ≈ {{ t.est }} min</div></div>
                <span class="badge" :class="{good: t.status==='fait', warn: t.status==='en-cours' || t.status==='revue', bad: t.status==='echec'}">{{ {"a-faire":"à faire","en-cours":"en cours","revue":"en revue","fait":"fait","echec":"échec","bloquee":"bloquée","annule":"annulée","ignoree":"ignorée"}[t.status] }}</span>
              </div>
              <div class="acts" v-if="plan(m.plan).status==='propose'"><button class="btn sm primary" @click="validate(plan(m.plan))"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.check"></svg>Valider et distribuer</button><button class="btn sm ghost" @click="refuse(plan(m.plan))">Refuser</button></div>
              <div class="acts muted" v-else>{{ {"en-cours":"Distribution en cours…","termine":"Plan terminé.","refuse":"Plan refusé.","annule":"Plan annulé.","remplace":"Plan remplacé par une nouvelle proposition."}[plan(m.plan).status] }}</div>
            </div>
            <div class="mfoot" v-if="m.meta"><span>≈ {{ fmtTok(m.meta.tokens) }} tokens</span><span>{{ fmtDur(m.meta.ms) }} machine</span><span>{{ m.meta.machine }} · {{ m.meta.uuid }}</span><span>{{ m.meta.model }} · {{ m.meta.effort }}</span><span v-if="m.meta.simulated">simulation</span></div>
          </div>
        </div>
      </div>
    </div>
    <chat-composer v-if="!curT" :thread="cur" :persona="curP"/>
    <div v-else class="composer-off help">Fil d’exécution en lecture seule : la tâche se pilote depuis sa fiche (relancer, reprise, revue).</div>
  </div>
  <doc-viewer v-if="viewer" :thread="cur"/>
  <aside class="side-panel" v-else>
    <div class="card pad">
      <b>Fils</b>
      <div style="margin-top:8px;display:grid;gap:2px">
        <button class="thr" :class="{on: isR, unread: !isR && unread(RK)}" @click="cur=RK"><span># Réunion</span><span class="muted" style="font-size:12px">partagé</span></button>
        <button v-for="t in myThreads" :key="t.key" class="thr" :class="{on: cur===t.key, unread: cur!==t.key && unread(t.key)}" @click="cur=t.key"><span class="row nw" style="gap:8px;min-width:0"><p-icon :p="t.p" :size="22"/><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ t.p.prenom }}<template v-if="t.s"> · {{ t.s.titre }}</template><template v-else-if="t.tk"> · {{ t.tk.code }} {{ t.tk.title }}</template></span></span><span class="muted" style="font-size:12px;flex:none">{{ t.s ? 'sujet' : t.tk ? 'tâche' : 'privé' }}</span></button>
      </div>
    </div>
    <div class="card pad">
      <b>Ma consommation du jour</b>
      <div class="kpis" v-if="SRV.on"><div><small>Tokens</small><b>{{ fmtTok(mine.tokens) }}</b></div><div><small>Équiv. coût</small><b>{{ (mine.usd || mine.tokens/1e6*7.5).toFixed(2).replace('.',',') }} $</b></div><div><small>Machine</small><b>{{ fmtDur(mine.machineMs) }}</b></div><div><small>Exécutions</small><b>{{ mine.runs }}</b></div></div>
      <div class="kpis" v-else><div><small>Tokens</small><b>{{ fmtTok(mine.tokens) }}</b></div><div><small>Équiv. coût</small><b>{{ (mine.tokens/1e6*7.5).toFixed(2).replace('.',',') }} $</b></div><div><small>Machine</small><b>{{ fmtDur(mine.machineMs) }}</b></div><div><small>Humain</small><b>{{ fmtDur(mine.humanMs) }}</b></div></div>
      <div class="help" v-if="SRV.on">Tes exécutions finies depuis minuit, d’après le serveur ; coût au tarif moyen quand le moteur ne le donne pas.</div>
      <div class="help" v-else>Coût estimé au tarif moyen ; tokens estimés dans ce prototype.</div>
    </div>
    <div class="card pad">
      <b>Attend ta réponse</b>
      <div v-if="!pending.length" class="muted" style="margin-top:8px;font-size:13px">Rien en attente.</div>
      <div v-for="pl in pending" :key="pl.id" style="margin-top:10px">
        <div class="t2" style="font-size:13px">{{ SRV.on ? (P(SRV.plans[pl.id]?.proposed_by)?.prenom || 'Cheffe de projet') : 'Camille' }} : valider le plan « {{ pl.objectif }} » ({{ pl.tasks.length }} tâches, ≈ {{ Math.round(pl.tasks.reduce((a,t)=>a+t.est,0)/6)/10 }} h).</div>
        <button class="btn sm primary" style="margin-top:8px" @click="goPlan(pl)">Voir le plan</button>
      </div>
    </div>
  </aside>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

app.component('chat-composer', {
  props: { thread: String, persona: Object },
  setup(props) {
    const ta = ref(null), err = ref(''), big = ref(false), sel = ref(0), sug = ref([]), sugQ = ref(null);
    const text = computed({ get: () => store.drafts[props.thread] || '', set: v => { store.drafts[props.thread] = v; } });
    const minH = MIN_LINES * LINE + PAD;
    let lastInput = 0;
    function maxH() { const chat = ta.value?.closest('.chat'); return Math.max(minH, Math.round((chat?.clientHeight || 600) * 0.6)); }
    function fit() {
      const el = ta.value; if (!el) return;
      let h;
      if (big.value) h = maxH();
      else if (store.ui.composerH) h = Math.min(Math.max(store.ui.composerH, minH), maxH());
      else { el.style.height = minH + 'px'; h = Math.min(Math.max(el.scrollHeight + 2, minH), MAX_LINES * LINE + PAD, maxH()); }
      el.style.height = h + 'px';
    }
    watch(() => [props.thread, big.value, store.ui.composerH], () => nextTick(fit));
    nextTick(fit);
    addEventListener('resize', fit);
    function onInput() {
      err.value = '';
      const now = Date.now(); if (!SRV.on && lastInput && now - lastInput < 15000) addUsage(store.session, 0, 0, now - lastInput); lastInput = now;
      fit(); suggest();
    }
    function suggest() {
      const el = ta.value; const before = el.value.slice(0, el.selectionStart);
      const m = before.match(/(^|\s)@([\p{L}-]*)$/u);
      if (!m) { sug.value = []; sugQ.value = null; return; }
      sugQ.value = m[2]; const q = norm(m[2]);
      sug.value = teamOf(projOfKey(props.thread)).filter(p => norm(p.prenom).startsWith(q) || p.id.startsWith(q) || (p.aliases || []).some(a => norm(a).startsWith(q))).slice(0, 6);
      sel.value = 0;
    }
    function pick(p) {
      const el = ta.value, pos = el.selectionStart, before = el.value.slice(0, pos), after = el.value.slice(pos);
      const nb = before.replace(/@([\p{L}-]*)$/u, '@' + p.prenom + ' ');
      text.value = nb + after; sug.value = [];
      nextTick(() => { el.focus(); el.selectionStart = el.selectionEnd = nb.length; fit(); });
    }
    function onKey(e) {
      if (sug.value.length) {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel.value = (sel.value + 1) % sug.value.length; return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); sel.value = (sel.value - 1 + sug.value.length) % sug.value.length; return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(sug.value[sel.value]); return; }
        if (e.key === 'Escape') { sug.value = []; return; }
      }
      if (e.key === 'Escape' && big.value) { big.value = false; return; }
      if (e.key === 'ArrowUp' && e.ctrlKey && e.shiftKey) { e.preventDefault(); big.value = !big.value; return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    }
    function send() {
      const raw = text.value.trim();
      if (!raw) { err.value = 'Message vide : écris ta demande.'; return; }
      const names = [...raw.matchAll(/@([\p{L}\p{N}_-]+)/gu)].map(m => m[1]);
      const unknown = names.filter(n => !findMention(n));
      if (unknown.length) { err.value = `Mention inconnue : @${unknown[0]}. Choisis une persona dans la liste.`; return; }
      const targets = [...new Set(names.map(n => findMention(n)))];
      const archived = targets.find(p => p.status !== 'active');
      if (archived) { err.value = `${archived.prenom} est archivée : elle ne reçoit plus de messages.`; return; }
      const outside = targets.find(p => !teamOf(projOfKey(props.thread)).includes(p));
      if (outside) { err.value = `${outside.prenom} ne fait pas partie de l’équipe de ce projet.`; return; }
      const target = targets[0] || props.persona || lead(projOfKey(props.thread));
      if (!target) { err.value = 'Aucune persona active pour répondre.'; return; }
      const em = raw.match(/(^|\s)!(low|medium|high|xhigh|max)\b/);
      const effort = em ? em[2] : null;
      if (effort && (effIdx(effort) < effIdx(target.min) || effIdx(effort) > effIdx(target.max))) { err.value = `Effort « ${effort} » hors des bornes de ${target.prenom} (${target.min} – ${target.max}).`; return; }
      if (SRV.on) {
        // Le serveur enregistre le message et lance les exécutions (persona du fil, mentions, ou cheffe de projet en réunion).
        const key = props.thread;
        text.value = ''; sug.value = []; big.value = false; nextTick(fit);
        srvSend(key, raw).catch(e => { err.value = e.message; if (!store.drafts[key]) store.drafts[key] = raw; });
        return;
      }
      addMsg(props.thread, { from: 'u:' + store.session, text: raw });
      track(store.session, 'p', 1);
      text.value = ''; sug.value = []; big.value = false;
      nextTick(fit);
      runPersona(target, props.thread, raw.replace(/(^|\s)!(low|medium|high|xhigh|max)\b/, '$1').trim(), { effort });
    }
    // poignée de hauteur
    let drag = null;
    function down(e) { e.preventDefault(); big.value = false; drag = { y: e.clientY, h: ta.value.offsetHeight }; e.target.setPointerCapture(e.pointerId); }
    function move(e) { if (!drag) return; store.ui.composerH = Math.min(Math.max(drag.h + (drag.y - e.clientY), minH), maxH()); }
    function up() { drag = null; }
    function gripKey(e) {
      const h = ta.value.offsetHeight;
      if (e.key === 'ArrowUp') { e.preventDefault(); store.ui.composerH = Math.min(h + LINE, maxH()); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); store.ui.composerH = Math.max(h - LINE, minH); }
      else if (e.key === 'Home') { e.preventDefault(); store.ui.composerH = null; }
    }
    function reset() { store.ui.composerH = null; big.value = false; }
    const theme = computed(() => promptTheme(store.users.find(u => u.id === store.session)));
    const themeVars = computed(() => ptVars(theme.value));
    const placeholder = computed(() => `Écrire à ${props.persona ? '@' + props.persona.prenom : 'l’équipe (@ pour mentionner)'}…`);
    return { ta, text, err, big, sug, sel, pick, onInput, onKey, send, down, move, up, gripKey, reset, placeholder, SVG, runs, themeVars };
  },
  template: `<div class="composer" :style="themeVars">
  <div v-if="sug.length" class="suggest"><div class="menu" role="listbox" aria-label="Personas">
    <button v-for="(p,i) in sug" :key="p.id" role="option" :aria-selected="i===sel" :style="i===sel ? {background:'var(--surface-3)', color:'var(--text)'} : null" @mousedown.prevent="pick(p)"><p-icon :p="p" :size="26"/><span><b>{{ p.prenom }}</b> <span class="muted">· {{ p.role }}</span></span></button>
  </div></div>
  <div class="ta-wrap">
    <button class="grip" type="button" aria-label="Poignée : glisser ou flèches haut et bas pour changer la hauteur, double-clic pour la hauteur par défaut" title="Glisser pour agrandir · double-clic : hauteur par défaut" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @dblclick="reset" @keydown="gripKey"></button>
    <textarea ref="ta" id="composer" class="ta" :class="{bad: err}" v-model="text" :placeholder="placeholder" rows="3" @input="onInput" @keydown="onKey" @click="onInput" aria-label="Message"></textarea>
    <button class="ta-max" type="button" :aria-label="big ? 'Réduire la zone' : 'Agrandir la zone'" :title="(big ? 'Réduire' : 'Agrandir') + ' (Ctrl+Maj+Haut)'" @click="big=!big"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="big ? SVG.shrink : SVG.expand"></svg></button>
  </div>
  <div v-if="err" class="err" role="alert">{{ err }}</div>
  <div class="c-foot"><span class="hints"><span class="kbd">@</span> mention · <span class="kbd">!high</span> effort · <span class="kbd">Maj</span>+<span class="kbd">Entrée</span> nouvelle ligne</span>
    <button class="btn sm primary" type="button" @click="send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" v-html="SVG.send"></svg>Envoyer</button></div>
</div>`,
});

/* ---------- configuration des personas ---------- */
function promptTheme(u) {
  const id = u?.prefs?.promptTheme || 'cockpit';
  return (u?.prefs?.promptThemes || []).find(t => t.id === id) || PT_PRESETS.find(t => t.id === id) || PT_PRESETS[0];
}
function ptVars(t) { return { '--pt-font': (FONTS[t.font] || FONTS.inter)[1], '--pt-size': t.size + 'px', '--pt-lh': t.lh, '--pt-bg': t.bg, '--pt-fg': t.fg, '--pt-accent': t.accent }; }
function toYamlObj(p) {
  return { id: p.id, name: p.prenom, aliases: p.aliases || [], role: p.role.toLowerCase(), version: p.version, provider: p.engine, model: p.model === 'défaut' ? null : p.model,
    effort: p.effort, effort_bounds: [p.min, p.max], access: { lecture: 'read-only', docs: 'docs-only', ecriture: 'write' }[p.access], paths: p.paths,
    placement: p.placement.mode === 'labels' ? { labels: p.placement.labels } : p.placement.mode === 'machine' ? { machine: p.placement.machine } : {},
    prompt: `prompts/${p.roleKey}.md`, review_by: p.reviewer || null,
    budget: { tokens_per_day: p.budget.tok, usd_equiv_per_day: p.budget.usdDay, usd_equiv_per_task: p.budget.usdTask }, icone: { id: p.icon, couleur: p.color } };
}
function fromYamlObj(o) {
  const errs = [];
  if (!o || typeof o !== 'object') return { errs: ['fiche illisible'] };
  const id = slug(o.id || o.name || ''); const name = String(o.name || '').trim();
  if (!id) errs.push('id manquant');
  if (name.length < 2 || name.length > 32) errs.push('name : 2 à 32 caractères');
  if (!ENGINES[o.provider]) errs.push('provider inconnu : ' + o.provider);
  const b = Array.isArray(o.effort_bounds) ? o.effort_bounds : [];
  if (!EFF.includes(o.effort)) errs.push('effort invalide');
  if (b.length !== 2 || !b.every(x => EFF.includes(x)) || effIdx(b[0]) > effIdx(o.effort) || effIdx(o.effort) > effIdx(b[1])) errs.push('effort_bounds invalides');
  const acc = { 'read-only': 'lecture', 'docs-only': 'docs', write: 'ecriture' }[o.access]; if (!acc) errs.push('access invalide');
  if (errs.length) return { errs, id };
  const tpl = D.templates.find(t => String(o.prompt || '').includes(t.roleKey)) || D.templates[2];
  return { id, p: { id, prenom: name, role: String(o.role || tpl.role).replace(/^./, c => c.toUpperCase()), roleKey: tpl.roleKey, aliases: o.aliases || [], engine: o.provider, model: o.model || 'défaut',
    effort: o.effort, min: b[0], max: b[1], access: acc, paths: o.paths || [], placement: o.placement?.labels ? { mode: 'labels', labels: o.placement.labels, machine: '' } : o.placement?.machine ? { mode: 'machine', labels: [], machine: o.placement.machine } : { mode: 'toutes', labels: [], machine: '' },
    reviewer: o.review_by || '', budget: { tok: o.budget?.tokens_per_day || 1e6, usdDay: o.budget?.usd_equiv_per_day || 10, usdTask: o.budget?.usd_equiv_per_task || 2 },
    icon: D.icons[o.icone?.id] ? o.icone.id : tpl.icon, color: D.colors[o.icone?.couleur] ? o.icone.couleur : tpl.color, status: 'active', version: 1, extra: '', isDefault: false } };
}
app.component('personas-view', {
  setup() {
    const tab = ref('active'), provs = ref([]), q = ref(''), menu = ref(null), modal = ref(null), dialog = ref(null), importText = ref(''), importRes = ref(null);
    const counts = computed(() => ({ active: store.personas.filter(p => p.status === 'active').length, archived: store.personas.filter(p => p.status === 'archived').length }));
    const provCount = e => store.personas.filter(p => p.status === (tab.value === 'active' ? 'active' : 'archived') && p.engine === e).length;
    const list = computed(() => store.personas.filter(p => p.status === (tab.value === 'active' ? 'active' : 'archived'))
      .filter(p => !provs.value.length || provs.value.includes(p.engine))
      .filter(p => !q.value || [p.prenom, p.id, p.role, p.model, ...(p.aliases || [])].some(x => norm(x).includes(norm(q.value)))));
    function toggleProv(e) { const i = provs.value.indexOf(e); i < 0 ? provs.value.push(e) : provs.value.splice(i, 1); }
    function edit(p) { store.ui.editId = p ? p.id : null; location.hash = 'persona'; }
    async function duplicate(p) {
      const c = clone(p); const taken = new Set(store.personas.flatMap(x => [norm(x.prenom), norm(x.id), ...(x.aliases || []).map(norm)]));
      const name = prenomsPool().find(n => !taken.has(norm(n)) && !store.users.some(u => norm(u.name.split(' ')[0]) === norm(n))) || p.prenom + ' 2';
      c.prenom = name; c.id = uniqueId(slug(name)); c.aliases = []; c.version = 1; c.isDefault = false; c.status = 'active';
      menu.value = null;
      if (SRV.on) {
        const r = await srvTry(() => SRVX.api('/personas', { body: srvPersonaBody(c, p.srv) }), `${p.prenom} dupliquée en ${name}.`);
        if (r) srvUpsert(store.personas, srvPersona(r.persona));
        return;
      }
      store.personas.push(c); toast(`${p.prenom} dupliquée en ${name}.`, 'good');
    }
    function archive(p) {
      menu.value = null;
      if (personaBusy(p)) return toast(`${p.prenom} exécute une tâche : l’archivage attend la fin.`, 'warn');
      if (isLead(p) && active().filter(isLead).length < 2) return toast('Impossible d’archiver la cheffe de projet active sans successeur.', 'bad');
      dialog.value = { title: `Archiver ${p.prenom}`, text: `${p.prenom} disparaît de l’équipe et ne reçoit plus de messages. Ses fils restent consultables ; tu peux la réactiver à tout moment.`, ok: 'Archiver', danger: true,
        run: async () => {
          if (!SRV.on) { p.status = 'archived'; toast(`${p.prenom} archivée.`); return; }
          const r = await srvTry(() => SRVX.api(`/personas/${p.id}/archive`, { body: {} }), `${p.prenom} archivée.`);
          if (r) srvUpsert(store.personas, srvPersona(r.persona));
        } };
    }
    async function reactivate(p) {
      menu.value = null;
      if (!SRV.on) { p.status = 'active'; toast(`${p.prenom} réactivée.`, 'good'); return; }
      const r = await srvTry(() => SRVX.api(`/personas/${p.id}/restore`, { body: {} }), `${p.prenom} réactivée.`);
      if (r) srvUpsert(store.personas, srvPersona(r.persona));
    }
    // Configuration par défaut : les fiches du pack du serveur, ou celles de la démo.
    const defaults = () => (SRV.on ? srvTemplates() : D.personas);
    const restoreInfo = computed(() => {
      const missing = defaults().filter(d => !store.personas.some(p => p.id === d.id && p.status === 'active'));
      const others = store.personas.filter(p => p.status === 'active' && !defaults().some(d => d.id === p.id));
      return { missing, others, count: defaults().length };
    });
    async function restore(mode) {
      if (SRV.on) {
        const r = await srvTry(() => SRVX.api('/personas/restore', { body: { mode } }));
        if (!r) return;
        await srvReloadPersonas();
        modal.value = null;
        const name = id => P(id)?.prenom || id;
        const parts = [r.added.length && `${r.added.length} ajoutée${r.added.length > 1 ? 's' : ''}`, r.replaced.length && `${r.replaced.length} remise${r.replaced.length > 1 ? 's' : ''} par défaut`, r.archived.length && `${r.archived.length} archivée${r.archived.length > 1 ? 's' : ''}`].filter(Boolean);
        toast((parts.join(', ') || 'Rien à changer') + '.' + (r.busy.length ? ` ${r.busy.map(name).join(', ')} travaille${r.busy.length > 1 ? 'nt' : ''} encore : à archiver à la fin.` : ''), r.busy.length ? 'warn' : 'good');
        return;
      }
      for (const d of D.personas) {
        const ex = store.personas.find(p => p.id === d.id);
        if (!ex) store.personas.push(clone(d));
        else if (mode === 'replace') { const v = ex.version; Object.assign(ex, clone(d), { version: v + 1 }); }
        else if (ex.status !== 'active') ex.status = 'active';
      }
      if (mode === 'replace') store.personas.forEach(p => { if (!D.personas.some(d => d.id === p.id) && p.status === 'active' && !runs[p.id]) p.status = 'archived'; });
      modal.value = null; toast(mode === 'replace' ? 'Configuration par défaut restaurée ; les autres personas sont archivées.' : 'Personas manquantes ajoutées.', 'good');
    }
    // Export : en mode serveur, les fiches telles que le serveur les enregistre (format du pack, un document par fiche).
    const srvYaml = ref('');
    watch(modal, async m => { if (m === 'export' && SRV.on) { srvYaml.value = ''; srvYaml.value = (await srvTry(() => SRVX.api('/personas/export', { text: true }))) || ''; } });
    const yamlOut = computed(() => (SRV.on ? srvYaml.value : window.jsyaml ? jsyaml.dump(store.personas.filter(p => p.status === 'active').map(toYamlObj), { lineWidth: 100 }) : JSON.stringify(store.personas.map(toYamlObj), null, 2)));
    function download() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([yamlOut.value], { type: 'application/yaml' }));
      a.download = 'personas.yaml'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    async function analyse() {
      importRes.value = null;
      if (SRV.on) {
        try {
          const r = await SRVX.api('/personas/import', { body: { yaml: importText.value, apply: false } });
          importRes.value = { rows: r.rows.map(x => ({ id: x.id, kind: x.kind, errs: x.errors.length ? x.errors : null })) };
        } catch (e) { importRes.value = { fatal: e.message }; }
        return;
      }
      let docs;
      try { const raw = window.jsyaml ? jsyaml.loadAll(importText.value) : [JSON.parse(importText.value)]; docs = raw.flatMap(d => (Array.isArray(d) ? d : d?.personas ? d.personas : [d])).filter(Boolean); }
      catch (e) { importRes.value = { fatal: 'YAML illisible : ' + (e.reason || e.message) }; return; }
      const rows = docs.map(fromYamlObj).map(r => ({ ...r, kind: r.errs ? 'erreur' : store.personas.some(p => p.id === r.id) ? 'modification' : 'ajout' }));
      importRes.value = { rows };
    }
    async function applyImport() {
      const rows = importRes.value?.rows || [];
      if (!rows.length || rows.some(r => r.errs)) return;
      if (SRV.on) {
        try {
          const r = await SRVX.api('/personas/import', { body: { yaml: importText.value, apply: true } });
          if (!r.applied) { importRes.value = { rows: r.rows.map(x => ({ id: x.id, kind: x.kind, errs: x.errors.length ? x.errors : null })) }; return; }
          await srvReloadPersonas();
        } catch (e) { importRes.value = { fatal: e.message }; return; }
        modal.value = null; importText.value = ''; importRes.value = null; toast(`${rows.length} fiche${rows.length > 1 ? 's' : ''} importée${rows.length > 1 ? 's' : ''}.`, 'good');
        return;
      }
      for (const r of rows) { const ex = store.personas.find(p => p.id === r.id); if (ex) Object.assign(ex, r.p, { version: ex.version + 1, isDefault: ex.isDefault }); else store.personas.push(r.p); }
      modal.value = null; importText.value = ''; importRes.value = null; toast(`${rows.length} fiche${rows.length > 1 ? 's' : ''} importée${rows.length > 1 ? 's' : ''}.`, 'good');
    }
    const relName = id => P(id)?.prenom || '—';
    const crossed = p => { const r = P(p.reviewer); return r && r.engine === p.engine; };
    return { store, SRV, tab, provs, q, menu, modal, dialog, importText, importRes, counts, provCount, list, toggleProv, edit, duplicate, archive, reactivate, restoreInfo, restore, yamlOut, download, analyse, applyImport, relName, crossed, placementText, ENGINES, ACCESS, SVG, copy, personaBusy };
  },
  template: `<div @click="menu=null">
  <div class="between">
    <div><h1 class="h1">Personas</h1><p class="sub">{{ counts.active }} actives · {{ counts.archived }} archivées · autant de personas que nécessaire.</p></div>
    <div class="row">
      <button class="btn ghost" @click="modal='restore'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.reset"></svg>Restaurer la configuration par défaut</button>
      <button class="btn" @click="modal='import'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.up"></svg>Importer</button>
      <button class="btn" @click="modal='export'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.down"></svg>Exporter YAML</button>
      <button class="btn primary" @click="edit(null)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Ajouter une persona</button>
    </div>
  </div>
  <div class="toolbar">
    <button class="chip" :class="{on: tab==='active'}" @click="tab='active'">Actives · {{ counts.active }}</button>
    <button class="chip" :class="{on: tab==='archived'}" @click="tab='archived'">Archivées · {{ counts.archived }}</button>
    <span style="width:8px"></span>
    <button v-for="(e,k) in ENGINES" :key="k" class="chip" :class="{on: provs.includes(k)}" @click="toggleProv(k)" :aria-pressed="provs.includes(k)"><span class="prov" :class="k"><i></i></span>{{ e.label }} · {{ provCount(k) }}</button>
    <span class="grow"></span>
    <input class="input search" type="search" v-model="q" placeholder="Rechercher une persona" aria-label="Rechercher une persona">
  </div>
  <div class="card" style="overflow:visible">
    <table class="t stack">
      <thead><tr><th>Persona</th><th>Rôle</th><th>Moteur</th><th>Effort et bornes</th><th>Accès en écriture</th><th>Placement</th><th>Relecteur</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody>
        <tr v-for="p in list" :key="p.id" class="click" :class="{hl: !p.isDefault}" @click="edit(p)">
          <td class="lead"><div class="who"><p-icon :p="p" :size="36"/><div><b class="nowrap">{{ p.prenom }}<span v-if="!p.isDefault" class="badge good new">ajoutée</span></b><small class="mono">@{{ p.id }} · v{{ p.version }}</small></div></div></td>
          <td class="t2">{{ p.role }}</td>
          <td><span class="prov" :class="p.engine"><i></i>{{ ENGINES[p.engine].label }}</span><div class="muted mono" style="font-size:12px">{{ p.model }}</div></td>
          <td><eff-bars :p="p"/></td>
          <td class="t2" style="font-size:13px">{{ p.access==='lecture' ? 'Lecture seule' : p.paths.join(', ') }}</td>
          <td class="t2" style="font-size:13px">{{ placementText(p) }}</td>
          <td class="t2" style="font-size:13px">{{ relName(p.reviewer) }}<span v-if="crossed(p)" class="muted"> (croisée)</span></td>
          <td><span class="badge" :class="personaBusy(p) ? 'warn' : p.status==='active' ? 'good' : 'off'"><span class="dot"></span>{{ personaBusy(p) ? 'en cours' : p.status==='active' ? 'active' : 'archivée' }}</span></td>
          <td @click.stop><div class="menu-wrap"><button class="btn sm icon ghost" :aria-label="'Actions pour ' + p.prenom" @click="menu = menu===p.id ? null : p.id"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
            <div v-if="menu===p.id" class="menu" role="menu"><button @click="edit(p)">Modifier</button><button @click="duplicate(p)">Dupliquer</button><div class="sep"></div>
              <button v-if="p.status==='active'" style="color:var(--bad)" @click="archive(p)">Archiver</button><button v-else @click="reactivate(p)">Réactiver</button></div></div></td>
        </tr>
      </tbody>
    </table>
    <div v-if="!list.length" class="empty">{{ tab==='active' && !counts.active ? 'Aucune persona active.' : 'Aucune persona ne correspond.' }} <button v-if="!counts.active" class="btn sm primary" @click="modal='restore'">Restaurer la configuration par défaut</button></div>
  </div>
  <modal-box v-if="modal==='restore'" title="Restaurer la configuration par défaut" @close="modal=null">
    <p class="t2" style="margin:0">La configuration par défaut compte {{ restoreInfo.count }} personas. Rien n’est supprimé : les versions précédentes restent dans l’historique.</p>
    <div class="card pad"><b>Ajouter les personas manquantes</b><p class="help">{{ restoreInfo.missing.length ? restoreInfo.missing.map(p=>p.prenom).join(', ') : 'Aucune : les ' + restoreInfo.count + ' sont déjà actives.' }}</p></div>
    <div class="card pad"><b>Tout remplacer</b><p class="help">Les {{ restoreInfo.count }} fiches reviennent à leurs réglages par défaut{{ SRV.on ? ' (nouvelle version si le prompt, le moteur ou le modèle change)' : ' (nouvelle version)' }} ; {{ restoreInfo.others.length ? restoreInfo.others.map(p=>p.prenom).join(', ') + (restoreInfo.others.length > 1 ? ' sont archivées.' : ' est archivée.') : 'aucune autre persona à archiver.' }}</p></div>
    <template #foot><button class="btn ghost" @click="modal=null">Annuler</button><button class="btn" :disabled="!restoreInfo.missing.length" @click="restore('add')">Ajouter les manquantes</button><button class="btn danger" @click="restore('replace')">Tout remplacer</button></template>
  </modal-box>
  <modal-box v-if="modal==='export'" title="Exporter les fiches en YAML" wide @close="modal=null">
    <p class="help" style="margin:0">{{ SRV.on ? 'Fiches actives au format du pack, un document par fiche, réimportables telles quelles.' : 'Format du pack, réimportable tel quel. Le téléchargement direct n’est pas possible ici : copie le texte.' }}</p>
    <div class="codebox">{{ yamlOut || 'Chargement…' }}</div>
    <template #foot><button v-if="SRV.on" class="btn" :disabled="!yamlOut" @click="download"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.down"></svg>Télécharger</button><button class="btn primary" :disabled="!yamlOut" @click="copy(yamlOut)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.copy"></svg>Copier le YAML</button></template>
  </modal-box>
  <modal-box v-if="modal==='import'" title="Importer des fiches" wide @close="modal=null">
    <label class="label" for="imp">Colle une ou plusieurs fiches YAML (format du pack)</label>
    <textarea id="imp" class="input prompt-box" v-model="importText" placeholder="id: zoe&#10;name: Zoé&#10;role: experte data&#10;provider: claude&#10;model: sonnet&#10;effort: medium&#10;effort_bounds: [low, high]&#10;access: docs-only&#10;paths: [docs/data/]"></textarea>
    <div v-if="importRes?.fatal" class="err">{{ importRes.fatal }}</div>
    <div v-if="importRes?.rows" class="card"><div v-for="(r,i) in importRes.rows" :key="i" class="between" style="padding:8px 12px;border-bottom:1px solid var(--border)"><span class="mono">{{ r.id || '?' }}</span><span :class="r.errs ? 'bad' : 'good'" style="font-size:13px">{{ r.errs ? r.errs.join(' · ') : r.kind }}</span></div></div>
    <p class="help" style="margin:0">Rien n’est appliqué si une fiche est invalide.</p>
    <template #foot><button class="btn" @click="analyse">Analyser</button><button class="btn primary" :disabled="!importRes?.rows?.length || importRes.rows.some(r=>r.errs)" @click="applyImport">Appliquer</button></template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});
/** Réserve de prénoms (RG_30_07) : celle du pack du serveur, ou celle de la démo. */
const prenomsPool = () => (SRV.on ? SRV.catalog?.prenoms || [] : D.prenoms);
/** Exécutions en file ou en cours d'une persona : en mode serveur, celles que l'interface connaît. */
const personaBusy = p => (SRV.on ? Object.values(SRV.runs).some(r => r.persona_id === p.id && ['queued', 'running'].includes(r.status)) : !!runs[p.id]);
function uniqueId(base) { let id = base || 'persona', n = 2; while (store.personas.some(p => p.id === id)) id = `${base}-${n++}`; return id; }

/* ---------- éditeur de persona ---------- */
app.component('persona-editor', {
  setup() {
    const orig = store.ui.editId ? P(store.ui.editId) : null;
    // Modèles de rôle : les fiches du pack du serveur (RG_30_04), ou celles de la démo.
    const TPL = SRV.on ? srvTemplates() : D.templates;
    const tpl0 = TPL.find(t => t.roleKey === 'developpeuse') || TPL[0];
    const blank = () => ({ id: '', prenom: '', role: tpl0.role === 'Développeuse' ? 'Développeur' : tpl0.role, roleKey: tpl0.roleKey, aliases: [], engine: tpl0.engine, model: tpl0.model, effort: tpl0.effort, min: tpl0.min, max: tpl0.max, access: tpl0.access, paths: [...tpl0.paths], placement: clone(tpl0.placement), reviewer: tpl0.reviewer, budget: clone(tpl0.budget), icon: tpl0.icon, color: tpl0.color, status: 'active', version: 0, extra: '', isDefault: false });
    const f = reactive(orig ? clone(orig) : blank());
    const start = JSON.stringify(f);
    const dirty = computed(() => JSON.stringify(f) !== start);
    const tplKey = ref(orig ? f.roleKey : tpl0.roleKey), dialog = ref(null), showPrompt = ref(false), showFull = ref(false), newPath = ref(''), newLabel = ref('');
    const genre = ref('tous'), cat = ref('tous'), iq = ref('');
    // prénoms
    const userFirst = computed(() => store.users.map(u => norm(u.name.split(' ')[0])));
    const takenNames = computed(() => store.personas.filter(p => !orig || p.id !== orig.id).flatMap(p => [norm(p.prenom), norm(p.id), ...(p.aliases || []).map(norm)]));
    const initials = computed(() => new Set(store.personas.filter(p => p.status === 'active').map(p => norm(p.prenom)[0])));
    let pool = [];
    const sugg = ref([]);
    function reroll() {
      const free = prenomsPool().filter(n => !takenNames.value.includes(norm(n)) && !userFirst.value.includes(norm(n)) && norm(n) !== norm(f.prenom));
      const pref = free.filter(n => !initials.value.has(norm(n)[0])), rest = free.filter(n => initials.value.has(norm(n)[0]));
      pool = [...pref.sort(() => Math.random() - .5), ...rest.sort(() => Math.random() - .5)];
      sugg.value = pool.slice(0, 3);
    }
    reroll();
    if (!orig) { f.prenom = sugg.value[0] || ''; reroll(); freeColor(); }
    const newId = computed(() => (orig ? orig.id : uniqueId(slug(f.prenom))));
    // modèle de rôle
    function applyTpl(k) {
      const t = TPL.find(x => x.roleKey === k); if (!t) return;
      Object.assign(f, { roleKey: t.roleKey, role: t.role, engine: t.engine, model: t.model, effort: t.effort, min: t.min, max: t.max, access: t.access, paths: [...t.paths], placement: clone(t.placement), reviewer: t.reviewer, budget: clone(t.budget), icon: t.icon, color: t.color });
      if (f.reviewer === newId.value) f.reviewer = '';
      freeColor();
    }
    function freeColor() {
      const used = store.personas.filter(p => p.status === 'active' && p.id !== (orig && orig.id) && p.icon === f.icon).map(p => p.color);
      if (used.includes(f.color)) f.color = Object.keys(D.colors).find(c => !used.includes(c)) || f.color;
    }
    function onTpl(e) {
      const k = e.target.value;
      if (k === 'custom') { tplKey.value = k; return; }
      if (dirty.value) { dialog.value = { title: 'Changer de modèle de rôle', text: 'Le modèle remplace moteur, effort, accès, chemins, placement, relecteur, budget et icône. Tes modifications de ces champs seront perdues.', ok: 'Appliquer le modèle', run: () => { tplKey.value = k; applyTpl(k); } }; e.target.value = tplKey.value; return; }
      tplKey.value = k; applyTpl(k);
    }
    // moteur ; en mode serveur, modèles annoncés par les machines éligibles au placement (RG_30_16)
    const announced = computed(() => (SRV.on ? srvModels(f) : ENGINES[f.engine].models));
    const otherModel = ref(false);
    // Le modèle de la fiche reste proposé même si aucune machine éligible ne l'annonce : la vérification le signale.
    const modelOptions = computed(() => (SRV.on ? [...new Set(['défaut', ...announced.value, ...(f.model && !otherModel.value ? [f.model] : [])])] : ENGINES[f.engine].models));
    function setEngine(k) {
      if (ENGINES[k].off) return;
      f.engine = k;
      if (SRV.on) { otherModel.value = false; if (!announced.value.includes(f.model)) f.model = announced.value[0] || 'défaut'; }
      else if (!ENGINES[k].models.includes(f.model)) f.model = ENGINES[k].models[0];
      const cap = effIdx(ENGINES[k].cap); if (effIdx(f.max) > cap) f.max = EFF[cap]; if (effIdx(f.effort) > cap) f.effort = EFF[cap]; if (effIdx(f.min) > cap) f.min = EFF[cap];
    }
    function onModel(e) { if (e.target.value === '__autre') { otherModel.value = true; f.model = ''; nextTick(() => document.getElementById('ed-model-autre')?.focus()); } else f.model = e.target.value; }
    const machinesWithEngine = computed(() => (SRV.on ? srvEligible(f).filter(m => m.online).length : store.machines.filter(m => m.online && m.engines.includes(f.engine)).length));
    function setEffort(e) { f.effort = e; if (effIdx(e) < effIdx(f.min)) f.min = e; if (effIdx(e) > effIdx(f.max)) f.max = e; }
    // chemins et labels
    const pathErr = ref('');
    function addPath() {
      const v = newPath.value.trim(); pathErr.value = '';
      if (!v) return;
      if (v.startsWith('/') || /^[a-z]:/i.test(v) || v.split('/').includes('..')) { pathErr.value = 'Chemin relatif au dépôt, sans « .. » ni chemin absolu.'; return; }
      const p = v.endsWith('/') ? v : v + '/'; if (!f.paths.includes(p)) f.paths.push(p); newPath.value = '';
    }
    function addLabel() { const v = slug(newLabel.value); if (v && !f.placement.labels.includes(v)) f.placement.labels.push(v); newLabel.value = ''; }
    const MACHINES = computed(() => (SRV.on ? SRV.machines : store.machines));
    const allLabels = computed(() => [...new Set(MACHINES.value.flatMap(m => m.labels || []))]);
    // icônes
    const icons = computed(() => Object.entries(D.icons).filter(([k, v]) => (genre.value === 'tous' || v.genre === genre.value) && (cat.value === 'tous' || v.cat === cat.value) && (!iq.value || norm(v.label + ' ' + v.keys).includes(norm(iq.value)))));
    const usedCombo = computed(() => store.personas.find(p => p.status === 'active' && p.id !== newId.value && p.icon === f.icon && p.color === f.color));
    // vérifications
    const reviewers = computed(() => active().filter(p => p.id !== newId.value));
    const rev = computed(() => P(f.reviewer));
    const okMachines = computed(() => (SRV.on ? srvEligible(f).filter(m => m.online).length : machinesFor(f, store.session).length || store.machines.filter(m => m.online && m.engines.includes(f.engine) && (f.placement.mode === 'toutes' || (f.placement.mode === 'labels' && f.placement.labels.every(l => m.labels.includes(l))) || (f.placement.mode === 'machine' && f.placement.machine === m.uuid))).length));
    const reservedOther = computed(() => {
      if (f.placement.mode !== 'machine') return null;
      const m = MACHINES.value.find(x => x.uuid === f.placement.machine); const owner = m && (SRV.on ? m.owner_id : m.owner);
      return m && m.reserved && owner ? store.users.find(u => u.id === owner) : null;
    });
    const checks = computed(() => {
      const c = [];
      const n = f.prenom.trim();
      const schemaErr = n.length < 2 || n.length > 32 ? 'Prénom : 2 à 32 caractères.' : !f.role.trim() ? 'Intitulé du rôle manquant.' : (f.access !== 'lecture' && !f.paths.length) ? 'Au moins un chemin pour l’accès ' + ACCESS[f.access] + '.' : (f.access === 'lecture' && f.paths.length) ? 'Lecture seule : aucun chemin.' : ['tok', 'usdDay', 'usdTask'].some(k => !(Number(f.budget[k]) > 0)) ? 'Budget : valeurs positives.' : f.placement.mode === 'labels' && !f.placement.labels.length ? 'Placement par labels : au moins un label.' : f.placement.mode === 'machine' && !f.placement.machine ? 'Placement : choisis une machine.' : '';
      c.push({ ok: !schemaErr, block: true, t: schemaErr || 'Fiche conforme au schéma' });
      const dup = takenNames.value.includes(norm(n)) ? `Prénom déjà pris par une autre persona.` : userFirst.value.includes(norm(n)) ? 'Prénom identique à celui d’un utilisateur.' : '';
      c.push({ ok: !dup, block: true, t: dup || `Prénom, mention @${newId.value || '…'} et id uniques` });
      const effOk = effIdx(f.min) <= effIdx(f.effort) && effIdx(f.effort) <= effIdx(f.max);
      c.push({ ok: effOk, block: true, t: effOk ? 'Effort dans les bornes' : 'Effort hors des bornes.' });
      if (rev.value && rev.value.engine === f.engine) c.push({ ok: false, t: `Revue croisée : ${rev.value.prenom} bascule sur ${['codex', 'vibe'].includes(f.engine) ? 'Claude' : 'Codex'}` });
      if (!okMachines.value) c.push({ ok: false, t: 'Aucune machine en ligne ne correspond au moteur et au placement.' });
      if (reservedOther.value) c.push({ ok: false, t: `Machine réservée à ${reservedOther.value.name}.` });
      if (usedCombo.value) c.push({ ok: false, t: `Même icône et même couleur que ${usedCombo.value.prenom}.` });
      if (SRV.on && f.model !== 'défaut' && f.model && !announced.value.includes(f.model)) c.push({ ok: false, t: `Aucune machine éligible n’annonce le modèle ${f.model} : la commande échouera si le CLI ne le connaît pas.` });
      if (SRV.on && f.placement.mode === 'machine' && !f.placement.machine) c.push({ ok: false, block: true, t: 'Placement : choisis une machine.' });
      if (SRV.on && f.placement.mode === 'labels' && !f.placement.labels.length) c.push({ ok: false, block: true, t: 'Placement : au moins un label.' });
      if (SRV.on && otherModel.value && !f.model.trim()) c.push({ ok: false, block: true, t: 'Modèle : saisis son nom, ou reviens au défaut du CLI.' });
      if (serverProblems.value.length) c.push({ ok: false, block: true, t: 'Refusé par le serveur : ' + serverProblems.value.join(' ; ') });
      return c;
    });
    const blocked = computed(() => checks.value.some(c => c.block && !c.ok));
    // Prompt assemblé : en mode serveur, celui que le serveur enverra au CLI, fiche en cours d'édition comprise.
    const srvPrompt = ref(''), serverProblems = ref([]);
    let previewTimer = null;
    async function preview() {
      try { const r = await SRVX.api('/personas/preview', { body: srvPersonaBody({ ...f, id: newId.value }, orig?.srv) }); srvPrompt.value = r.prompt || '(prompt indisponible : ' + r.problems.join(' ; ') + ')'; }
      catch (e) { srvPrompt.value = e.message; }
    }
    if (SRV.on) watch(() => [showFull.value, JSON.stringify(f)], () => { serverProblems.value = []; if (!showFull.value) return; clearTimeout(previewTimer); previewTimer = setTimeout(preview, 350); });
    const fullPrompt = computed(() => (SRV.on ? srvPrompt.value || 'Chargement…' : `${commonText()}\n\n${rolePrompt(f.prenom ? f : { ...f, prenom: 'Persona' })}`));
    // RG_30_14 : en mode serveur, une version suivante seulement si ce que reçoit le CLI change.
    const nextVersion = computed(() => {
      if (!orig) return 1;
      if (!SRV.on) return orig.version + 1;
      const b = srvPersonaBody({ ...f, id: orig.id }, orig.srv), cur = orig.srv || {};
      return orig.version + (['name', 'role', 'prompt', 'consignes', 'provider', 'model'].some(k => (b[k] ?? null) !== (cur[k] ?? null)) ? 1 : 0);
    });
    const history = ref([]);
    if (SRV.on && orig) SRVX.api(`/personas/${orig.id}/history`).then(r => { history.value = r.history; }).catch(() => {});
    const busy = ref(false);
    async function srvSave() {
      busy.value = true; serverProblems.value = [];
      const body = srvPersonaBody({ ...clone(f), id: newId.value }, orig?.srv);
      try {
        const r = orig ? await SRVX.api(`/personas/${orig.id}`, { method: 'PUT', body }) : await SRVX.api('/personas', { body });
        const p = srvUpsert(store.personas, srvPersona(r.persona));
        toast(!orig ? `${p.prenom} rejoint l’équipe (version 1).` : p.version > orig.version ? `${p.prenom} enregistrée en version ${p.version} : nouvelle session au prochain message.` : `${p.prenom} enregistrée (version ${p.version}, même session).`, 'good');
        leave(true);
      } catch (e) { serverProblems.value = e.message.split(' ; '); } finally { busy.value = false; }
    }
    function save() {
      if (blocked.value) return;
      if (SRV.on) return srvSave();
      const out = clone(f); out.prenom = out.prenom.trim(); out.id = newId.value;
      // RG_30_20 : la fiche enregistrée devient une version du prompt ; un autre modèle de rôle reprend le prompt du pack.
      if (orig && out.roleKey !== orig.roleKey) out.promptText = '';
      if (orig) { keepPromptBase(orig); Object.assign(orig, out, { version: orig.version + 1 }); notePromptVersion(orig, 'fiche modifiée'); toast(`${out.prenom} enregistrée en version ${orig.version}.`, 'good'); }
      else { out.version = 1; store.personas.push(out); notePromptVersion(out, 'création de la persona'); toast(`${out.prenom} rejoint l’équipe (version 1).`, 'good'); }
      leave(true);
    }
    function leave(force) {
      if (!force && dirty.value) { dialog.value = { title: 'Quitter sans enregistrer', text: 'Tes modifications seront perdues.', ok: 'Quitter', danger: true, run: () => leave(true) }; return; }
      store.ui.editId = null; location.hash = 'personas';
    }
    return { f, orig, dirty, tplKey, dialog, showPrompt, showFull, newPath, newLabel, pathErr, genre, cat, iq, sugg, reroll, newId, onTpl, setEngine, machinesWithEngine, setEffort, addPath, addLabel, allLabels, icons, reviewers, rev, checks, blocked, fullPrompt, save, leave, D, EFF, ENGINES, ACCESS, GENRES, effIdx, store, SVG,
      SRV, TPL, MACHINES, announced, modelOptions, otherModel, onModel, nextVersion, history, busy, relTime };
  },
  template: `<div>
  <div class="between">
    <div><h1 class="h1">{{ orig ? 'Modifier ' + orig.prenom + ' · version ' + orig.version : 'Nouvelle persona' }}</h1><p class="sub">Partir d’un modèle de rôle, puis ajuster. La fiche suit le même schéma que le pack.</p></div>
    <div class="row"><button class="btn ghost" @click="leave(false)">Annuler</button><button class="btn primary" :disabled="blocked || busy" @click="save"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.check"></svg>Enregistrer · version {{ nextVersion }}</button></div>
  </div>
  <div class="ed">
    <div class="card form-grid">
      <div><label class="label" for="ed-tpl">Modèle de rôle</label>
        <select id="ed-tpl" class="input" :value="tplKey" @change="onTpl"><option v-for="t in TPL" :key="t.roleKey" :value="t.roleKey">{{ t.label }}</option><option value="custom">Personnalisé</option></select>
        <div class="help">Préremplit moteur, effort, accès, relecteur, budget, prompt et icône.</div></div>
      <div><label class="label" for="ed-role">Intitulé du rôle</label><input id="ed-role" class="input" v-model="f.role" maxlength="40"></div>
      <div class="span2"><label class="label" for="ed-name">Prénom</label>
        <div class="affix"><input id="ed-name" class="input" v-model="f.prenom" maxlength="32" autocomplete="off"><span>@{{ newId }}</span></div>
        <div class="row" style="gap:6px;margin-top:8px"><button v-for="n in sugg" :key="n" class="chip" @click="f.prenom=n; reroll()">{{ n }}</button><button class="chip" style="color:var(--accent)" @click="reroll"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" v-html="SVG.shuffle"></svg>Autres</button></div>
        <div class="help">Prénoms déjà pris et prénoms des utilisateurs exclus · initiales libres proposées d’abord.</div></div>
      <div class="span2"><span class="label">Moteur et modèle</span>
        <div class="row"><div class="seg" role="group" aria-label="Moteur"><button v-for="(e,k) in ENGINES" :key="k" :class="{on: f.engine===k}" :disabled="!!e.off" :title="e.off || ''" @click="setEngine(k)"><span class="prov" :class="k"><i></i></span>{{ e.label }}</button></div>
          <select v-if="!SRV.on" class="input" style="width:auto;min-width:150px" v-model="f.model" aria-label="Modèle"><option v-for="m in ENGINES[f.engine].models" :key="m">{{ m }}</option></select>
          <template v-else><select class="input" style="width:auto;min-width:170px" :value="otherModel ? '__autre' : f.model" @change="onModel" aria-label="Modèle"><option v-for="m in modelOptions" :key="m" :value="m">{{ m === 'défaut' ? 'Défaut du CLI' : announced.includes(m) ? m : m + ' (non annoncé)' }}</option><option value="__autre">Autre modèle…</option></select>
            <input v-if="otherModel" id="ed-model-autre" class="input mono" style="width:180px" v-model.trim="f.model" placeholder="nom du modèle" aria-label="Nom du modèle"></template></div>
        <div class="help"><template v-if="SRV.on">{{ announced.length ? 'Modèles annoncés par les machines éligibles au placement : ' + announced.join(', ') + '.' : 'Aucune machine éligible n’annonce de modèle pour ' + ENGINES[f.engine].label + ' : le CLI prend son modèle par défaut, ou celui que tu saisis. Une machine déclare les siens avec stt-runner --models ' + f.engine + '=modèle1,modèle2.' }} {{ machinesWithEngine }} machine{{ machinesWithEngine>1?'s':'' }} éligible{{ machinesWithEngine>1?'s':'' }} en ligne.</template><template v-else>Modèle proposé par {{ machinesWithEngine }} machine{{ machinesWithEngine>1?'s':'' }} en ligne.</template><span v-if="f.engine==='codex'"> Codex plafonne l’effort à xhigh.</span><span v-if="f.engine==='vibe'"> Mistral Vibe : un effort élevé impose la réflexion high (seul niveau accepté par tous les modèles) ; en dessous, le modèle garde son réglage. L’effort fixe aussi un plafond de tours. Les modèles accessibles dépendent du compte de chaque machine.</span></div></div>
      <div class="span2"><span class="label">Effort par défaut et bornes laissées à la cheffe de projet</span>
        <div class="effort-pick" role="group" aria-label="Effort par défaut"><button v-for="(e,i) in EFF" :key="e" :class="{on: f.effort===e, in: i>=effIdx(f.min) && i<=effIdx(f.max)}" :disabled="i>effIdx(ENGINES[f.engine].cap)" @click="setEffort(e)" :aria-pressed="f.effort===e"><i></i>{{ e }}</button></div>
        <div class="row" style="margin-top:8px"><label class="help" style="margin:0">Minimum <select class="input" style="width:auto;min-height:34px;font-size:14px" v-model="f.min"><option v-for="(e,i) in EFF" :key="e" :disabled="i>effIdx(f.effort)">{{ e }}</option></select></label>
          <label class="help" style="margin:0">Maximum <select class="input" style="width:auto;min-height:34px;font-size:14px" v-model="f.max"><option v-for="(e,i) in EFF" :key="e" :disabled="i<effIdx(f.effort) || i>effIdx(ENGINES[f.engine].cap)">{{ e }}</option></select></label></div>
        <div class="help">Un message peut forcer l’effort dans ces bornes : <span class="kbd">@{{ newId || 'id' }} !high</span></div></div>
      <div><span class="label">Accès</span>
        <div class="seg" role="group" aria-label="Accès"><button v-for="(l,k) in ACCESS" :key="k" :class="{on: f.access===k}" @click="f.access=k; if(k==='lecture') f.paths=[]">{{ l }}</button></div>
        <div v-if="f.access!=='lecture'" class="row" style="gap:6px;margin-top:10px"><span v-for="(p,i) in f.paths" :key="p" class="chip mono">{{ p }}<button class="x" :aria-label="'Retirer ' + p" @click="f.paths.splice(i,1)">×</button></span>
          <input class="input" style="width:130px;min-height:32px;font-size:14px" v-model="newPath" placeholder="chemin/" @keydown.enter.prevent="addPath" aria-label="Ajouter un chemin"><button class="chip" @click="addPath">+ chemin</button></div>
        <div v-if="pathErr" class="err">{{ pathErr }}</div></div>
      <div><span class="label">Placement</span>
        <div class="seg" role="group" aria-label="Placement"><button :class="{on: f.placement.mode==='toutes'}" @click="f.placement.mode='toutes'">Toutes</button><button :class="{on: f.placement.mode==='labels'}" @click="f.placement.mode='labels'">Labels</button><button :class="{on: f.placement.mode==='machine'}" @click="f.placement.mode='machine'">Machine</button></div>
        <div v-if="f.placement.mode==='toutes'" class="help">Toute machine en ligne qui propose le modèle.</div>
        <div v-if="f.placement.mode==='labels'" class="row" style="gap:6px;margin-top:10px"><span v-for="(l,i) in f.placement.labels" :key="l" class="chip mono">{{ l }}<button class="x" :aria-label="'Retirer ' + l" @click="f.placement.labels.splice(i,1)">×</button></span>
          <input class="input" style="width:110px;min-height:32px;font-size:14px" list="lbls" v-model="newLabel" placeholder="label" @keydown.enter.prevent="addLabel" aria-label="Ajouter un label"><datalist id="lbls"><option v-for="l in allLabels" :key="l" :value="l"/></datalist><button class="chip" @click="addLabel">+ label</button></div>
        <select v-if="f.placement.mode==='machine'" class="input" style="margin-top:10px" v-model="f.placement.machine" aria-label="Machine"><option value="">Choisir une machine…</option><option v-for="m in MACHINES" :key="m.uuid" :value="m.uuid">{{ m.name }} · {{ m.uuid.slice(0,8) }}{{ m.online ? '' : ' (hors ligne)' }}</option></select></div>
      <div><label class="label" for="ed-rev">Relecteur</label>
        <select id="ed-rev" class="input" v-model="f.reviewer"><option value="">Aucun</option><option v-for="p in reviewers" :key="p.id" :value="p.id">{{ p.prenom }} · {{ p.role }}</option></select>
        <div v-if="rev && rev.engine===f.engine" class="help" style="color:var(--warn)">Même fournisseur : la revue bascule sur {{ ['codex','vibe'].includes(f.engine) ? 'Claude' : 'Codex' }}.</div></div>
      <div><span class="label">Budget</span>
        <div class="row nw" style="gap:8px"><label style="flex:1"><span class="help" style="margin:0 0 3px;display:block">tokens / jour</span><input class="input" type="number" min="1" step="100000" v-model.number="f.budget.tok"></label>
          <label style="flex:1"><span class="help" style="margin:0 0 3px;display:block">$ / jour</span><input class="input" type="number" min="1" v-model.number="f.budget.usdDay"></label>
          <label style="flex:1"><span class="help" style="margin:0 0 3px;display:block">$ / tâche</span><input class="input" type="number" min="0.1" step="0.5" v-model.number="f.budget.usdTask"></label></div>
        <div class="help">Exécution coupée au dépassement, alerte à 80 %.</div></div>
      <div class="span2"><div class="between"><div><span class="label" style="margin:0">Prompt de rôle</span><div class="help" style="margin-top:3px">Règles communes + {{ orig && orig.srv && orig.srv.prompt_text ? 'prompt de rôle propre, validé dans Prompts' : f.roleKey + '.md' }}{{ f.extra ? ', avec des consignes propres' : ', sans modification' }}<template v-if="SRV.on && orig"> · <a href="#prompts" @click="store.ui.openPrompt = null">versions du prompt</a></template></div></div>
        <div class="row"><button class="btn sm ghost" @click="showFull=!showFull">{{ showFull ? 'Masquer' : 'Voir' }} le prompt assemblé</button><button class="btn sm" @click="showPrompt=!showPrompt"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" v-html="SVG.edit"></svg>Modifier le prompt</button></div></div>
        <textarea v-if="showPrompt" class="input prompt-box" style="margin-top:10px" v-model="f.extra" placeholder="Consignes propres à cette persona, ajoutées au prompt du rôle."></textarea>
        <div v-if="showFull" class="codebox" style="margin-top:10px">{{ fullPrompt }}</div></div>
    </div>
    <div style="display:grid;gap:14px">
      <div class="card preview" :style="{background: 'linear-gradient(180deg,' + D.colors[f.color][2] + '22, transparent 75%), var(--surface)'}">
        <div class="row nw" style="gap:12px"><ai-icon :icon="f.icon" :color="f.color" :size="72" :label="f.prenom"/><div style="min-width:0"><div style="font-size:18px;font-weight:700">{{ f.prenom || 'Prénom' }}</div><div class="muted">{{ f.role }}</div>
          <div class="row" style="gap:6px;margin-top:6px"><span class="badge"><span class="prov" :class="f.engine"><i></i></span>{{ ENGINES[f.engine].label }} · {{ f.model }}</span><span class="badge">{{ f.effort }}</span></div></div></div>
        <div style="margin-top:12px;padding:8px 10px;border-radius:8px;background:var(--bg-2);border:1px dashed var(--border-2);font-size:13px"><span class="mention">@{{ newId || 'id' }}</span> joignable dans tous les fils, par tous les utilisateurs.</div>
      </div>
      <div class="card picker">
        <div class="between"><b>Icône</b><span class="muted" style="font-size:12px">{{ Object.keys(D.icons).length }} icônes · {{ Object.keys(D.colors).length }} couleurs</span></div>
        <div class="seg" style="margin-top:10px" role="group" aria-label="Genre"><button v-for="(l,k) in GENRES" :key="k" :class="{on: genre===k}" @click="genre=k">{{ l }}</button></div>
        <div class="row" style="gap:6px;margin-top:8px"><button class="chip" :class="{on: cat==='tous'}" @click="cat='tous'">Tout</button><button class="chip" :class="{on: cat==='portrait'}" @click="cat='portrait'">Portraits</button><button class="chip" :class="{on: cat==='role'}" @click="cat='role'">Symboles</button>
          <input class="input grow" style="min-height:32px;font-size:14px;width:90px" v-model="iq" placeholder="mot-clé" aria-label="Filtrer les icônes"></div>
        <div class="icgrid" role="listbox" aria-label="Icônes">
          <button v-for="[k,v] in icons" :key="k" role="option" :aria-selected="f.icon===k" :class="{on: f.icon===k}" :title="v.label + ' · ' + GENRES[v.genre === 'feminin' ? 'feminin' : v.genre === 'masculin' ? 'masculin' : 'neutre']" @click="f.icon=k"><ai-icon :icon="k" :color="f.color" :size="32"/></button>
          <span v-if="!icons.length" class="muted" style="grid-column:1/-1;font-size:13px">Aucune icône ne correspond.</span>
        </div>
        <div class="swatches" role="group" aria-label="Couleur"><button v-for="(c,k) in D.colors" :key="k" :class="{on: f.color===k}" :style="{background: 'linear-gradient(135deg,' + c[1] + ',' + c[2] + ')', '--c': c[1]}" :title="c[0]" :aria-label="c[0]" :aria-pressed="f.color===k" @click="f.color=k"></button></div>
        <div class="help">{{ D.icons[f.icon].label }} · {{ D.colors[f.color][0].toLowerCase() }} · {{ ({feminin:'féminin', masculin:'masculin', neutre:'neutre'})[D.icons[f.icon].genre] }}</div>
      </div>
      <div class="card pad"><b>Vérifications</b>
        <div class="checks"><div v-for="(c,i) in checks" :key="i" :style="{color: c.ok ? 'var(--good)' : c.block ? 'var(--bad)' : 'var(--warn)'}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex:none;margin-top:2px" v-html="c.ok ? SVG.check : c.block ? SVG.x : SVG.alert"></svg><span class="t2">{{ c.t }}</span></div></div></div>
      <div v-if="SRV.on && orig" class="card pad"><b>Versions précédentes</b>
        <p class="help" style="margin:4px 0 8px">Chaque enregistrement garde la fiche qu’il remplace. Une version suivante ouvre une nouvelle session : prénom, rôle, prompt, consignes, moteur ou modèle changés.</p>
        <div v-if="history.length" class="ed-hist"><div v-for="(h,i) in history.slice(0, 8)" :key="i"><span class="mono">v{{ h.version }}</span><span class="t2">{{ h.name }}</span><span class="muted">remplacée {{ relTime(h.replaced_at) }}{{ store.users.find(u => u.id === h.replaced_by) ? ' par ' + store.users.find(u => u.id === h.replaced_by).name : '' }}</span></div></div>
        <p v-else class="help" style="margin:0">Aucune : la fiche n’a pas été modifiée depuis sa création.</p></div>
    </div>
  </div>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- machines ---------- */
app.component('machines-view', {
  setup() {
    const menu = ref(null), modal = ref(null), dialog = ref(null), enroll = reactive({ token: '', target: TARGETS[0], name: '', expires: 0, mode: 'reseau' });
    // Serveur embarqué de l’application de bureau : écoute HTTPS du réseau local et empreinte de son certificat (RG_37_03, RG_37_04).
    const LAN = { port: 7443, urls: ['https://192.168.1.20:7443'], fingerprint: 'sha256:1fc2709d4b14fba5e51028f047a379816ce7be457f434ab1112703d42420611e' };
    const fpB64 = btoa(String.fromCharCode(...LAN.fingerprint.slice(7).match(/../g).map(h => parseInt(h, 16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const users = computed(() => store.users.filter(u => u.status !== 'invite'));
    const online = computed(() => store.machines.filter(m => m.online));
    const slotsUsed = computed(() => store.machines.reduce((a, m) => a + busyOn(m.uuid), 0));
    const slotsAll = computed(() => online.value.reduce((a, m) => a + m.slots, 0));
    const upToDate = m => m.version === latest(m.channel);
    const owner = id => store.users.find(u => u.id === id);
    function update(m) { menu.value = null; updateMachine(m); }
    function setOwner(m, v) { m.owner = v || null; if (!m.owner) m.reserved = false; toast(v ? `${m.name} rattachée à ${owner(v).name}.` : `${m.name} est partagée.`); }
    function revoke(m) {
      menu.value = null;
      const users = store.personas.filter(p => p.placement.mode === 'machine' && p.placement.machine === m.uuid);
      dialog.value = { title: `Révoquer ${m.name}`, text: `La clé du runner est révoquée et la machine disparaît du cockpit. ${users.length ? 'Placement à revoir pour : ' + users.map(p => p.prenom).join(', ') + '.' : 'Aucune persona n’est placée sur cette machine.'}`, ok: 'Révoquer', danger: true,
        run: () => { store.machines.splice(store.machines.indexOf(m), 1); toast(`${m.name} révoquée.`); } };
    }
    function openEnroll() { Object.assign(enroll, { token: 'sttj_' + hex(12), target: TARGETS[0], name: 'machine-' + (store.machines.length + 1), expires: Date.now() + 15 * 60e3 }); modal.value = 'enroll'; }
    const code = computed(() => `stt1.${enroll.token}.${fpB64}`);
    const cmd = computed(() => enroll.mode === 'reseau'
      ? `stt-runner --discover --join-token ${code.value} --name ${enroll.name || 'machine'}`
      : `stt-runner --server https://cockpit.exemple.fr --join-token ${enroll.token} --name ${enroll.name || 'machine'}`);
    function simulateJoin() {
      const n = slug(enroll.name) || 'machine';
      if (store.machines.some(m => m.name === n)) return toast('Ce nom est déjà pris.', 'bad');
      store.machines.push({ uuid: uuid7(), name: n, target: enroll.target, os: TARGET_OS[enroll.target], labels: [TARGET_OS[enroll.target].split(' ')[0].toLowerCase()], version: latest('stable'), channel: 'stable', owner: null, reserved: false, slots: 1, engines: ['claude'], online: true });
      modal.value = null; toast(`${n} enrôlée : UUID attribué${enroll.mode === 'reseau' ? ', certificat du serveur épinglé' : ''}.`, 'good');
    }
    const LATEST = computed(() => store.releases.channels);
    return { store, menu, modal, dialog, enroll, users, online, slotsUsed, slotsAll, upToDate, owner, update, setOwner, revoke, openEnroll, cmd, code, LAN, simulateJoin, LATEST, TARGETS, TARGET_OS, ENGINES, busyOn, copy, SVG };
  },
  template: `<div @click="menu=null">
  <div class="between"><div><h1 class="h1">Machines</h1><p class="sub">Runners Rust enrôlés, identifiés par un UUID. Partagées par défaut, rattachables à un utilisateur.</p></div>
    <button class="btn primary" @click="openEnroll"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Enrôler une machine</button></div>
  <div class="stats">
    <div class="card stat"><small>En ligne</small><b>{{ online.length }} / {{ store.machines.length }}</b></div>
    <div class="card stat"><small>Slots occupés</small><b>{{ slotsUsed }} / {{ slotsAll }}</b><div class="bar" style="margin-top:8px"><i :style="{width: (slotsAll ? slotsUsed/slotsAll*100 : 0) + '%'}"></i></div></div>
    <div class="card stat"><small>Version stable</small><b>{{ LATEST.stable }}</b><div class="help" style="margin:2px 0 0">canary {{ LATEST.canary }}</div></div>
    <div class="card stat"><small>Rattachées</small><b>{{ store.machines.filter(m=>m.owner).length }}</b><div class="help" style="margin:2px 0 0">{{ store.machines.filter(m=>!m.owner).length }} partagées</div></div>
  </div>
  <div class="card scroll">
    <table class="t stack">
      <thead><tr><th>Machine</th><th>Système</th><th>Moteurs et labels</th><th>Runner</th><th>Rattachement</th><th>Réservée</th><th>Slots</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody><tr v-for="m in store.machines" :key="m.uuid">
        <td class="lead"><div><b>{{ m.name }}</b></div><button class="chip mono" style="min-height:26px;padding:0 8px;font-size:11.5px;margin-top:3px" :title="'Copier ' + m.uuid" @click="copy(m.uuid)">{{ m.uuid.slice(0,8) }}…{{ m.uuid.slice(-4) }}</button></td>
        <td class="t2" style="font-size:13px">{{ m.os }}<div class="muted mono" style="font-size:11px">{{ m.target }}</div></td>
        <td><div class="row" style="gap:4px"><span v-for="e in m.engines" :key="e" class="prov" :class="e"><i></i></span><span v-for="l in m.labels" :key="l" class="badge">{{ l }}</span></div></td>
        <td><div class="row nw" style="gap:6px"><span class="mono">{{ m.version }}</span><select class="input" style="width:auto;min-height:30px;padding:2px 8px;font-size:13px" v-model="m.channel" :aria-label="'Canal de ' + m.name"><option>stable</option><option>canary</option></select></div>
          <div v-if="m.updating" class="help warn" style="margin-top:4px">Mise à jour…</div>
          <div v-else-if="!upToDate(m)" style="margin-top:4px"><button class="btn sm" @click="update(m)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.up"></svg>Passer en {{ LATEST[m.channel] }}</button></div>
          <div v-else class="help good" style="margin-top:4px">à jour</div></td>
        <td><select class="input" style="min-height:34px;font-size:14px;max-width:170px" :value="m.owner || ''" @change="setOwner(m, $event.target.value)" :aria-label="'Rattachement de ' + m.name"><option value="">Partagée</option><option v-for="u in users" :key="u.id" :value="u.id">{{ u.name }}</option></select></td>
        <td><button class="toggle" :class="{on: m.reserved}" :disabled="!m.owner" :aria-pressed="m.reserved" :aria-label="'Réserver ' + m.name + ' à son utilisateur'" :title="m.owner ? 'Seul ' + owner(m.owner).name + ' peut y faire tourner ses demandes' : 'Rattache d’abord la machine'" @click="m.reserved=!m.reserved"></button></td>
        <td class="mono">{{ busyOn(m.uuid) }} / {{ m.slots }}</td>
        <td><span class="badge" :class="m.online ? 'good' : 'off'"><span class="dot"></span>{{ m.online ? 'en ligne' : 'hors ligne' }}</span></td>
        <td @click.stop><div class="menu-wrap"><button class="btn sm icon ghost" :aria-label="'Actions pour ' + m.name" @click="menu = menu===m.uuid ? null : m.uuid"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
          <div v-if="menu===m.uuid" class="menu" role="menu"><button @click="copy(m.uuid); menu=null">Copier l’UUID</button><button @click="m.online=!m.online; menu=null; notify(m.online ? { level: 'good', title: m.name + ' est de retour en ligne', text: 'Les exécutions en attente peuvent repartir.', hash: 'machines', audience: 'admins' } : { level: 'bad', title: m.name + ' est hors ligne', text: 'Ses exécutions en cours sont remises en file ; les mises à jour attendent sa reconnexion.', hash: 'machines', audience: 'admins' })">{{ m.online ? 'Simuler une déconnexion' : 'Simuler une reconnexion' }}</button><button @click="m.slots = m.slots % 4 + 1; menu=null">Slots : passer à {{ m.slots % 4 + 1 }}</button><div class="sep"></div><button style="color:var(--bad)" @click="revoke(m)">Révoquer</button></div></div></td>
      </tr></tbody>
    </table>
    <div v-if="!store.machines.length" class="empty">Aucune machine enrôlée.</div>
  </div>
  <modal-box v-if="modal==='enroll'" title="Enrôler une machine" @close="modal=null">
    <div><label class="label" for="en-name">Nom de la machine</label><input id="en-name" class="input" v-model="enroll.name"></div>
    <div><label class="label" for="en-target">Cible du runner</label><select id="en-target" class="input" v-model="enroll.target"><option v-for="t in TARGETS" :key="t" :value="t">{{ TARGET_OS[t] }} · {{ t }}</option></select></div>
    <div><span class="label">Le runner rejoint le serveur</span><div class="seg" role="group" aria-label="Façon de joindre le serveur"><button :class="{on: enroll.mode==='reseau'}" :aria-pressed="enroll.mode==='reseau'" @click="enroll.mode='reseau'">Réseau local</button><button :class="{on: enroll.mode==='adresse'}" :aria-pressed="enroll.mode==='adresse'" @click="enroll.mode='adresse'">Par adresse</button></div>
      <p class="help" v-if="enroll.mode==='reseau'">Serveur embarqué de l’application de bureau : le runner le trouve par mDNS et n’accepte que son certificat.</p><p class="help" v-else>Serveur hébergé, joint à son adresse publique en TLS.</p></div>
    <div v-if="enroll.mode==='reseau'"><span class="label">Code d’enrôlement</span><div class="codebox">{{ code }}</div><p class="help">Il porte le jeton et l’empreinte du certificat : <span class="mono">{{ LAN.fingerprint.slice(0, 23) }}…</span> Transmettez-le par un canal de confiance.</p></div>
    <div><span class="label">Commande à lancer sur la machine</span><div class="codebox">{{ cmd }}</div><p class="help">Jeton à usage unique, valable 15 minutes. Le runner reçoit son UUID et un jeton de machine.</p></div>
    <template #foot><button class="btn" @click="copy(cmd)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.copy"></svg>Copier la commande</button><button class="btn primary" @click="simulateJoin">Simuler la connexion du runner</button></template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- machines en mode serveur (lot W6) ---------- */
/** Moteurs d'une machine d'après la dernière sonde du runner : moteur, version, état, modèles. */
function srvEngines(m) {
  return (m?.harnesses || []).map(h => ({ id: h.provider, label: ENGINES[h.provider]?.label || h.provider, ok: !!h.ok, version: h.version || '', error: h.error || '', models: h.models || [] }));
}
/** RG_29_15 : exiger le second facteur des admins (celui qui l'exige l'a lui-même). */
async function srvRequire2fa(v) {
  const r = await srvTry(() => SRVX.api('/settings', { method: 'PATCH', body: { require_2fa_admins: v } }), v ? 'Le second facteur est désormais obligatoire pour les admins.' : 'Le second facteur redevient facultatif pour les admins.');
  if (r) SRV.settings = r.settings;
}
async function srvUserEnroll(v) {
  const r = await srvTry(() => SRVX.api('/settings', { method: 'PATCH', body: { user_enroll: v } }), v ? 'Chacun peut enrôler ses machines, rattachées à lui.' : 'Seuls les admins enrôlent les machines.');
  if (r) SRV.settings = r.settings;
}
const srvMachineOs = m => [m?.os, m?.arch].filter(Boolean).join(' · ') || '—';
/** Machine du serveur à la forme qu'attend la fiche de runner : moteurs disponibles, rattachement. */
const srvRunnerCard = m => m && ({ ...m, os: srvMachineOs(m), target: '', channel: '', owner: m.owner_id, engines: srvEngines(m).filter(x => x.ok).map(x => x.id) });

/** Enrôler une machine : code et commande à lancer, puis la machine qui arrive (RG_28_06 : chacun la sienne, si un admin l'autorise). */
app.component('srv-enroll', {
  emits: ['close'],
  setup(props, { emit }) {
    const me = me_(), admin = me.role === 'admin';
    const f = reactive({ name: '', owner: admin ? '' : me.id, mode: 'adresse' });
    const e = ref(null), err = ref(''), busy = ref(false), joined = ref(null);
    const before = new Set(SRV.machines.map(m => m.uuid));
    if (admin && !SRV.dir) srvLoadDirectory();
    const users = computed(() => store.users.filter(u => (SRV.dir || []).includes(u.id)));
    async function create() {
      busy.value = true; err.value = '';
      try {
        const body = { label: f.name.trim() || null };
        if (admin) body.owner_id = f.owner || null;
        e.value = await SRVX.api('/machines/enrollments', { body });
        if (e.value.fingerprint) f.mode = 'reseau';
      } catch (x) { err.value = x.message; } finally { busy.value = false; }
    }
    // La machine arrive : le runner s'est connecté avec le jeton, le serveur l'annonce (machine.updated).
    watch(() => SRV.machines.map(m => m.uuid).join(), () => {
      if (e.value && !joined.value) joined.value = SRV.machines.find(x => !before.has(x.uuid)) || null;
    });
    const name = computed(() => (f.name.trim() || 'machine').replace(/[^\p{L}\p{N}._-]+/gu, '-'));
    // Adresse donnée au runner : celle du réseau local si le serveur y écoute, sinon celle de cette page.
    const server = computed(() => e.value?.urls?.[0] || location.origin);
    const localOnly = computed(() => !e.value?.urls?.length && /^(localhost|127\.|\[::1\])/.test(location.hostname));
    const cmd = computed(() => (!e.value ? '' : f.mode === 'reseau'
      ? `stt-runner --discover --join-token ${e.value.code} --name ${name.value}`
      : `stt-runner --server ${server.value} --join-token ${e.value.code} --name ${name.value}`));
    const until = computed(() => e.value && new Date(e.value.expires_at).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }));
    function done() { emit('close'); if (joined.value) toast(`${joined.value.name} enrôlée.`, 'good'); }
    return { me, admin, f, e, err, busy, joined, users, create, cmd, until, localOnly, server, done, copy, SVG, srvMachineOs };
  },
  template: `<modal-box :title="admin ? 'Enrôler une machine' : 'Enrôler une de mes machines'" @close="done">
    <template v-if="!e">
      <div><label class="label" for="en-name">Nom de la machine</label><input id="en-name" class="input" v-model="f.name" placeholder="atelier, portable-ana…" maxlength="64"><div class="help">Le runner prend ce nom dans le cockpit ; un admin peut le changer ensuite.</div></div>
      <div v-if="admin"><label class="label" for="en-owner">Rattachement</label><select id="en-owner" class="input" v-model="f.owner"><option value="">Partagée (toute l’équipe)</option><option v-for="u in users" :key="u.id" :value="u.id">Rattachée à {{ u.name }}</option></select>
        <div class="help">Une machine rattachée sert d’abord à son utilisateur ; elle peut lui être réservée ensuite.</div></div>
      <p v-else class="help" style="margin:0">La machine sera rattachée à toi : elle servira d’abord tes demandes.</p>
      <div v-if="err" class="err" role="alert">{{ err }}</div>
    </template>
    <template v-else-if="!joined">
      <div v-if="e.fingerprint"><span class="label">Le runner rejoint le serveur</span><div class="seg" role="group" aria-label="Façon de joindre le serveur"><button :class="{on: f.mode==='reseau'}" :aria-pressed="f.mode==='reseau'" @click="f.mode='reseau'">Réseau local</button><button :class="{on: f.mode==='adresse'}" :aria-pressed="f.mode==='adresse'" @click="f.mode='adresse'">Par adresse</button></div>
        <p class="help">{{ f.mode==='reseau' ? 'Le runner trouve le serveur sur le réseau local (mDNS) et n’accepte que son certificat.' : 'Le runner joint le serveur à cette adresse et n’accepte que son certificat.' }}</p></div>
      <div><span class="label">Code d’enrôlement</span><div class="codebox">{{ e.code }}</div><p class="help">{{ e.fingerprint ? 'Il porte le jeton et l’empreinte du certificat du serveur (' + e.fingerprint.slice(0, 23) + '…). ' : '' }}À usage unique, valable jusqu’au {{ until }}. Transmets-le par un canal de confiance.</p></div>
      <div><span class="label">Commande à lancer sur la machine</span><div class="codebox">{{ cmd }}</div>
        <p v-if="localOnly && f.mode==='adresse'" class="help warn">Cette page est ouverte sur {{ server }}, que seule cette machine joint : sur une autre, remplace l’adresse par celle du serveur sur le réseau.</p>
        <p v-else class="help">Le runner reçoit son UUID et un jeton de machine, puis apparaît ici.</p></div>
      <p class="help" role="status" style="margin:0"><span class="dot-wait"></span>En attente de la connexion du runner…</p>
    </template>
    <div v-else class="card pad srv-fb" role="status"><b>{{ joined.name }} est enrôlée</b><p class="t2" style="margin:4px 0 0">{{ srvMachineOs(joined) }} · runner {{ joined.version }} · {{ joined.slots }} slot{{ joined.slots > 1 ? 's' : '' }}.</p></div>
    <template #foot>
      <button v-if="!e" class="btn primary" :disabled="busy" @click="create">Créer le code d’enrôlement</button>
      <template v-else-if="!joined"><button class="btn" @click="copy(cmd)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.copy"></svg>Copier la commande</button><button class="btn ghost" @click="done">Fermer</button></template>
      <button v-else class="btn primary" @click="done">Terminé</button>
    </template>
  </modal-box>`,
});

app.component('srv-machines-view', {
  setup() {
    const menu = ref(null), enroll = ref(false), dialog = ref(null), edit = ref(null), err = ref('');
    if (!SRV.dir) srvLoadDirectory();
    const list = computed(() => SRV.machines);
    const online = computed(() => list.value.filter(m => m.online));
    const slotsUsed = computed(() => online.value.reduce((a, m) => a + (m.running || 0), 0));
    const slotsAll = computed(() => online.value.reduce((a, m) => a + (m.slots || 0), 0));
    const engines = computed(() => [...new Set(online.value.flatMap(m => srvEngines(m).filter(x => x.ok).map(x => x.label)))]);
    const users = computed(() => store.users.filter(u => (SRV.dir || []).includes(u.id)));
    const owner = id => store.users.find(u => u.id === id);
    async function patch(m, body, ok) {
      const r = await srvTry(() => SRVX.api(`/machines/${m.uuid}`, { method: 'PATCH', body }), ok);
      if (r) srvUpsert(SRV.machines, r.machine, 'uuid');
      return r;
    }
    function setOwner(m, v) { patch(m, { owner_id: v || null }, v ? `${m.name} rattachée à ${owner(v)?.name}.` : `${m.name} est partagée.`); }
    function reserve(m) { patch(m, { reserved: !m.reserved }, !m.reserved ? `${m.name} réservée à ${owner(m.owner_id)?.name}.` : `${m.name} n’est plus réservée.`); }
    function openEdit(m) { menu.value = null; err.value = ''; edit.value = { m, name: m.name, slots: m.slots, labels: (m.labels || []).join(', ') }; }
    async function saveEdit() {
      const x = edit.value, labels = x.labels.split(',').map(s => s.trim()).filter(Boolean);
      try {
        const r = await SRVX.api(`/machines/${x.m.uuid}`, { method: 'PATCH', body: { name: x.name, slots: Number(x.slots), labels } });
        srvUpsert(SRV.machines, r.machine, 'uuid'); edit.value = null; toast(`${r.machine.name} enregistrée.`, 'good');
      } catch (e) { err.value = e.message; }
    }
    function revoke(m) {
      menu.value = null;
      const placed = store.personas.filter(p => p.placement?.mode === 'machine' && p.placement.machine === m.uuid);
      dialog.value = { title: `Révoquer ${m.name}`, text: `La clé du runner est révoquée et la machine quitte le cockpit ; ses exécutions en cours repartent ailleurs. ${placed.length ? 'Placement à revoir pour : ' + placed.map(p => p.prenom).join(', ') + '.' : 'Aucune persona n’est placée sur cette machine.'}`, ok: 'Révoquer', danger: true,
        run: async () => { if (await srvTry(() => SRVX.api(`/machines/${m.uuid}`, { method: 'DELETE' }), `${m.name} révoquée.`)) { const i = SRV.machines.findIndex(x => x.uuid === m.uuid); if (i >= 0) SRV.machines.splice(i, 1); } } };
    }
    function card(m) { menu.value = null; runnerCard.value = m.uuid; }
    return { SRV, list, online, slotsUsed, slotsAll, engines, users, owner, menu, enroll, dialog, edit, err, setOwner, reserve, openEdit, saveEdit, revoke, card, srvEngines, srvMachineOs, relTime, copy, SVG };
  },
  template: `<div @click="menu=null">
  <div class="between"><div><h1 class="h1">Machines</h1><p class="sub">Runners enrôlés, identifiés par un UUID. Partagés par défaut, rattachables à un utilisateur, et alors réservables à ses demandes.</p></div>
    <button class="btn primary" @click="enroll=true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Enrôler une machine</button></div>
  <div class="stats">
    <div class="card stat"><small>En ligne</small><b>{{ online.length }} / {{ list.length }}</b></div>
    <div class="card stat"><small>Slots occupés</small><b>{{ slotsUsed }} / {{ slotsAll }}</b><div class="bar" style="margin-top:8px"><i :style="{width: (slotsAll ? slotsUsed/slotsAll*100 : 0) + '%'}"></i></div></div>
    <div class="card stat"><small>Moteurs disponibles</small><b>{{ engines.length }}</b><div class="help" style="margin:2px 0 0">{{ engines.join(', ') || 'aucune machine en ligne' }}</div></div>
    <div class="card stat"><small>Rattachées</small><b>{{ list.filter(m=>m.owner_id).length }}</b><div class="help" style="margin:2px 0 0">{{ list.filter(m=>!m.owner_id).length }} partagées</div></div>
  </div>
  <div class="card scroll" :class="{'menu-open': menu}">
    <table class="t stack">
      <thead><tr><th>Machine</th><th>Système</th><th>Moteurs et labels</th><th>Runner</th><th>Rattachement</th><th>Réservée</th><th>Slots</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody><tr v-for="m in list" :key="m.uuid">
        <td class="lead"><div><b>{{ m.name }}</b></div><button class="chip mono" style="min-height:26px;padding:0 8px;font-size:11.5px;margin-top:3px" :title="'Copier ' + m.uuid" @click="copy(m.uuid)">{{ m.uuid.slice(0,8) }}…{{ m.uuid.slice(-4) }}</button></td>
        <td class="t2" style="font-size:13px;white-space:nowrap">{{ srvMachineOs(m) }}</td>
        <td><div class="row" style="gap:4px"><span v-for="h in srvEngines(m)" :key="h.id" class="prov" :class="h.id" :title="h.ok ? h.label + ' ' + h.version + (h.models.length ? ' · ' + h.models.join(', ') : '') : h.label + ' indisponible : ' + h.error"><i></i><span :style="h.ok ? null : {textDecoration: 'line-through', opacity: .6}">{{ h.label }}</span></span><span v-for="l in m.labels" :key="l" class="badge">{{ l }}</span></div></td>
        <td><span class="mono">{{ m.version || '—' }}</span><div class="help" style="margin:2px 0 0;white-space:nowrap">{{ m.online ? (m.git ? 'git ' + m.git : 'sans git : pas de tâche de projet') : '' }}</div></td>
        <td><select class="input" style="min-height:34px;font-size:14px;max-width:180px" :value="m.owner_id || ''" @change="setOwner(m, $event.target.value)" :aria-label="'Rattachement de ' + m.name"><option value="">Partagée</option><option v-for="u in users" :key="u.id" :value="u.id">{{ u.name }}</option></select></td>
        <td><button class="toggle" :class="{on: m.reserved}" :disabled="!m.owner_id" :aria-pressed="m.reserved" :aria-label="'Réserver ' + m.name + ' à son utilisateur'" :title="m.owner_id ? 'Seul ' + (owner(m.owner_id)?.name || 'son utilisateur') + ' peut y faire tourner ses demandes' : 'Rattache d’abord la machine'" @click="reserve(m)"></button></td>
        <td class="mono">{{ m.running || 0 }} / {{ m.slots }}</td>
        <td><span class="badge" :class="m.online ? 'good' : 'off'"><span class="dot"></span>{{ m.online ? 'en ligne' : 'hors ligne' }}</span><div v-if="!m.online && m.last_seen" class="help" style="margin:3px 0 0">vue {{ relTime(m.last_seen) }}</div></td>
        <td @click.stop><div class="menu-wrap"><button class="btn sm icon ghost" :aria-label="'Actions pour ' + m.name" @click="menu = menu===m.uuid ? null : m.uuid"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
          <div v-if="menu===m.uuid" class="menu" role="menu"><button role="menuitem" @click="card(m)">Fiche du runner</button><button role="menuitem" @click="openEdit(m)">Modifier le nom, les slots, les labels</button><button role="menuitem" @click="copy(m.uuid); menu=null">Copier l’UUID</button><div class="sep"></div><button role="menuitem" style="color:var(--bad)" @click="revoke(m)">Révoquer</button></div></div></td>
      </tr></tbody>
    </table>
    <div v-if="!list.length" class="empty">Aucune machine enrôlée : enrôles-en une pour que les personas puissent travailler.</div>
  </div>
  <srv-enroll v-if="enroll" @close="enroll=false"/>
  <modal-box v-if="edit" :title="'Modifier ' + edit.m.name" @close="edit=null">
    <div><label class="label" for="me-name">Nom</label><input id="me-name" class="input" v-model="edit.name" maxlength="64"></div>
    <div><label class="label" for="me-slots">Slots</label><input id="me-slots" class="input" type="number" min="1" max="64" v-model="edit.slots" style="width:120px"><div class="help">Exécutions en parallèle sur cette machine.</div></div>
    <div><label class="label" for="me-labels">Labels</label><input id="me-labels" class="input" v-model="edit.labels" placeholder="gpu, linux, atelier"><div class="help">Séparés par des virgules. Une persona peut être placée sur les machines qui portent certains labels.</div></div>
    <div v-if="err" class="err" role="alert">{{ err }}</div>
    <template #foot><button class="btn ghost" @click="edit=null">Annuler</button><button class="btn primary" @click="saveEdit">Enregistrer</button></template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- utilisateurs et accès ---------- */
app.component('access-view', {
  setup() {
    const inv = reactive({ email: '', role: 'user' }), invErr = ref(''), modal = ref(null), dialog = ref(null), newDomain = ref(''), newOrg = ref(''), menu = ref(null);
    // Mode serveur : comptes et invitations du serveur ; les gestes passent par l'API (RG_28_09, RG_28_16, RG_29_04, RG_29_05).
    const accounts = ref([]), invites = ref([]);
    async function srvLoad() {
      try {
        const [u, i] = await Promise.all([SRVX.api('/users'), SRVX.api('/invitations')]);
        u.users.forEach((x, k) => srvUpsert(store.users, srvUser(x, k)));
        accounts.value = u.users.map(x => x.id);
        invites.value = i.invitations;
      } catch (e) { toast(e.message, 'bad'); }
    }
    if (SRV.on) srvLoad();
    const nameOf = e => e.split('@')[0].split(/[._-]/).map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
    const rows = computed(() => (!SRV.on ? store.users : accounts.value.map(id => store.users.find(u => u.id === id)).filter(Boolean)
      .concat(invites.value.map((x, k) => ({ id: x.id, srvInv: true, name: nameOf(x.email), first: nameOf(x.email), email: x.email, role: x.role, status: 'invite', methods: [], seen: '—', expires: x.expires_at, grad: GRAD[k % GRAD.length], avatar: { kind: 'initiales' } })))));
    const admins = computed(() => rows.value.filter(u => u.role === 'admin' && u.status === 'actif'));
    const owned = id => (SRV.on ? SRV.machines.filter(m => m.owner_id === id).length : store.machines.filter(m => m.owner === id).length);
    const METH = { google: 'Google', github: 'GitHub', mdp: 'Mot de passe' };
    const linkUrl = (kind, token) => `${location.origin}${location.pathname}#${kind}/${token}`;
    async function srvPatch(u, body, ok) {
      const r = await srvTry(() => SRVX.api(`/users/${u.id}`, { method: 'PATCH', body }), ok);
      if (r) srvUpsert(store.users, srvUser(r.user));
      return r;
    }
    function setRole(u, r) {
      if (SRV.on) {
        const sup = store.projects.filter(p => p.owner === u.id && p.status === 'actif');
        return srvPatch(u, { role: r }, `${u.name} est maintenant ${ROLES[r].toLowerCase()}.`).then(x => {
          if (x && r === 'user' && sup.length) toast(`${u.name} supervise encore ${sup.length} projet(s) : un admin doit en réattribuer la supervision.`, 'warn');
        });
      }
      if (u.role === 'admin' && r !== 'admin' && admins.value.length < 2) { toast('Il faut garder au moins un admin actif.', 'bad'); return; }
      const owned = store.projects.filter(p => p.owner === u.id && p.status === 'actif');
      u.role = r; toast(`${u.name} est maintenant ${ROLES[r].toLowerCase()}.`);
      if (r === 'user' && owned.length) toast(`${u.name} supervise encore ${owned.length} projet(s) : un admin doit en réattribuer la supervision.`, 'warn');
    }
    function suspend(u) {
      if (u.id === store.session) return toast('Tu ne peux pas suspendre ton propre compte.', 'bad');
      if (u.role === 'admin' && admins.value.length < 2) return toast('Il faut garder au moins un admin actif.', 'bad');
      dialog.value = { title: `Suspendre ${u.name}`, text: 'Ses sessions sont fermées et ses connexions refusées. Ses fils et ses machines restent en place.', ok: 'Suspendre', danger: true,
        run: () => { if (SRV.on) return srvPatch(u, { status: 'suspendu' }, `${u.name} suspendu.`); u.status = 'suspendu'; toast(`${u.name} suspendu.`); } };
    }
    function reactivate(u) { if (SRV.on) return srvPatch(u, { status: 'actif' }, `${u.name} réactivé.`); u.status = 'actif'; }
    async function resetLink(u) {
      menu.value = null;
      const r = await srvTry(() => SRVX.api(`/users/${u.id}/reset-link`, { body: {} }));
      if (r) modal.value = { kind: 'reinit', email: u.email, name: u.name, link: linkUrl('reinitialisation', r.token) };
    }
    function resetMfa(u) {
      menu.value = null;
      dialog.value = { title: `Retirer le second facteur de ${u.name}`, text: `Pour un appareil perdu : ${u.name} se connectera avec son seul mot de passe, puis pourra remettre un second facteur en place depuis Mon compte. Action inscrite au journal d’audit.`, ok: 'Retirer le second facteur', danger: true,
        run: async () => { if (await srvTry(() => SRVX.api(`/users/${u.id}/2fa/reset`, { body: {} }), `Second facteur de ${u.name} retiré.`)) srvLoad(); } };
    }
    async function revokeSessions(u) {
      menu.value = null;
      const r = await srvTry(() => SRVX.api(`/users/${u.id}/sessions/revoke`, { body: {} }));
      if (r) { toast(r.closed ? `${r.closed} session${r.closed > 1 ? 's' : ''} de ${u.name} fermée${r.closed > 1 ? 's' : ''}.` : `${u.name} n’avait pas de session ouverte.`); srvLoad(); }
    }
    function revokeInvite(u) {
      dialog.value = { title: `Révoquer l’invitation de ${u.email}`, text: 'Le lien ne sert plus. Tu pourras inviter cette adresse à nouveau.', ok: 'Révoquer', danger: true,
        run: async () => { if (await srvTry(() => SRVX.api(`/invitations/${u.id}`, { method: 'DELETE' }), 'Invitation révoquée.')) srvLoad(); } };
    }
    async function invite() {
      invErr.value = '';
      const e = inv.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254) return (invErr.value = 'Adresse e-mail invalide.');
      if (store.users.some(u => u.email === e)) return (invErr.value = 'Un compte existe déjà avec cette adresse.');
      if (SRV.on) {
        try {
          const r = await SRVX.api('/invitations', { body: { email: e, role: inv.role } });
          inv.email = ''; modal.value = { kind: 'invitation', email: e, link: linkUrl('invitation', r.token) }; srvLoad();
        } catch (x) { invErr.value = x.message; }
        return;
      }
      const name = e.split('@')[0].split(/[._-]/).map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
      const nm = name.split(' ');
      const u = { id: 'u-' + hex(4), username: e.split('@')[0], first: nm[0], last: nm.slice(1).join(' '), prefs: defPrefs(), avatar: { kind: 'initiales' }, name, email: e, role: inv.role, methods: [], status: 'invite', seen: '—', grad: GRAD[store.users.length % GRAD.length], expires: Date.now() + 72 * 3600e3, link: `https://cockpit.exemple.fr/invitation/${hex(16)}` };
      store.users.push(u); inv.email = ''; modal.value = u;
    }
    async function resend(u) {
      if (SRV.on) {
        const r = await srvTry(() => SRVX.api(`/invitations/${u.id}/renew`, { body: {} }));
        if (r) { modal.value = { kind: 'invitation', email: u.email, link: linkUrl('invitation', r.token) }; srvLoad(); }
        return;
      }
      u.expires = Date.now() + 72 * 3600e3; u.link = `https://cockpit.exemple.fr/invitation/${hex(16)}`; modal.value = u; }
    function approve(u) { u.status = 'actif'; u.seen = '—'; toast(`Inscription de ${u.name} validée.`, 'good'); }
    function reject(u) { dialog.value = { title: `Refuser ${u.name}`, text: 'La demande est supprimée. La personne pourra s’enregistrer à nouveau.', ok: 'Refuser', danger: true, run: () => { store.users.splice(store.users.indexOf(u), 1); toast('Demande refusée.'); } }; }
    function accept(u) { u.status = 'actif'; u.methods = ['mdp']; u.seen = 'à l’instant'; delete u.link; toast(`${u.name} a accepté l’invitation.`, 'good'); }
    const left = u => Math.max(0, Math.round((u.expires - Date.now()) / 3600e3));
    function toggle(path) {
      const a = store.auth;
      if (path === 'password') { a.password = !a.password; if (!a.password) toast('Connexion par mot de passe réservée aux admins, en secours.'); }
      else if (path === 'google' || path === 'github') {
        const other = path === 'google' ? 'github' : 'google';
        if (a[path].on && !a[other].on && !a.password) return toast('Garde au moins une méthode de connexion pour les utilisateurs.', 'bad');
        a[path].on = !a[path].on;
      } else a[path] = !a[path];
    }
    function addDomain() { const v = newDomain.value.trim().toLowerCase(); if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v) && !store.auth.google.domains.includes(v)) store.auth.google.domains.push(v); else if (v) toast('Domaine invalide.', 'bad'); newDomain.value = ''; }
    function addOrg() { const v = newOrg.value.trim(); if (/^[A-Za-z0-9-]{1,39}$/.test(v) && !store.auth.github.orgs.includes(v)) store.auth.github.orgs.push(v); else if (v) toast('Organisation invalide.', 'bad'); newOrg.value = ''; }
    return { store, inv, invErr, modal, dialog, newDomain, newOrg, admins, owned, METH, setRole, suspend, invite, resend, accept, approve, reject, left, toggle, addDomain, addOrg, copy, SVG,
      SRV, rows, menu, reactivate, resetLink, revokeSessions, revokeInvite, srvUserEnroll, srvRequire2fa, resetMfa };
  },
  template: `<div @click="menu=null">
  <div><h1 class="h1">Utilisateurs et accès</h1><p class="sub">{{ rows.filter(u=>!u.srvInv).length }} comptes · {{ admins.length }} admin{{ admins.length>1?'s':'' }} · {{ rows.filter(u=>u.status==='invite').length }} invitation(s)<template v-if="!SRV.on"> · {{ store.users.filter(u=>u.status==='demande').length }} demande(s) d’inscription</template></p></div>
  <div class="cols" style="margin-top:16px">
    <div style="display:grid;gap:16px">
      <div class="card scroll" :class="{'menu-open': menu}">
        <table class="t stack">
          <thead><tr><th>Utilisateur</th><th>Rôle</th><th>Connexion</th><th>Machines</th><th>Dernière connexion</th><th>État</th></tr></thead>
          <tbody><tr v-for="u in rows" :key="u.id">
            <td class="lead"><div class="who"><user-av :u="u"/><div><b>{{ u.name }}<span v-if="u.id===store.session" class="muted" style="font-weight:500"> (toi)</span></b><small>{{ u.email }}</small></div></div></td>
            <td><select class="input" style="width:auto;min-height:34px;font-size:14px" :value="u.role" :disabled="u.srvInv || (SRV.on && u.id===store.session)" :title="u.srvInv ? 'Rôle donné par l’invitation' : SRV.on && u.id===store.session ? 'Tu ne peux pas changer ton propre rôle' : ''" @change="setRole(u, $event.target.value); $event.target.value=u.role" :aria-label="'Rôle de ' + u.name"><option value="admin">Admin</option><option value="superviseur">Superviseur</option><option value="user">Utilisateur</option></select></td>
            <td><div class="row" style="gap:4px"><span v-for="m in u.methods" :key="m" class="badge">{{ METH[m] }}</span><span v-if="SRV.on && u.mfa" class="badge good" title="Second facteur TOTP actif (RG_29_15)">2FA</span><span v-else-if="SRV.on && u.role==='admin' && SRV.settings.require_2fa_admins && u.status==='actif'" class="badge bad" title="Obligatoire pour les admins">sans 2FA</span><span v-if="!u.methods.length && !u.mfa" class="muted">—</span></div></td>
            <td class="mono">{{ owned(u.id) }}</td>
            <td class="t2 nowrap">{{ u.seen }}</td>
            <td><div class="row" style="gap:6px">
              <span class="badge" :class="u.status==='actif' ? 'good' : u.status==='invite' || u.status==='demande' ? 'warn' : 'bad'"><span class="dot"></span>{{ u.status==='actif' ? 'Actif' : u.status==='invite' ? 'Invité · ' + left(u) + ' h' : u.status==='demande' ? 'Demande d’inscription' : 'Suspendu' }}</span>
              <template v-if="u.status==='demande'"><button class="btn sm primary" @click="approve(u)">Valider</button><button class="btn sm ghost" @click="reject(u)">Refuser</button></template>
              <button v-if="u.status==='actif' && !(SRV.on && u.id===store.session)" class="btn sm ghost" @click="suspend(u)">Suspendre</button>
              <button v-if="u.status==='suspendu'" class="btn sm" @click="reactivate(u)">Réactiver</button>
              <template v-if="u.status==='invite'"><button class="btn sm" @click="resend(u)">Relancer</button><button v-if="SRV.on" class="btn sm ghost" @click="revokeInvite(u)">Révoquer</button><button v-else class="btn sm ghost" @click="accept(u)" title="Simule l’acceptation">Simuler l’acceptation</button></template>
              <div v-if="SRV.on && u.status==='actif' && u.id!==store.session" class="menu-wrap" @click.stop><button class="btn sm icon ghost" :aria-label="'Plus d’actions pour ' + u.name" @click="menu = menu===u.id ? null : u.id"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
                <div v-if="menu===u.id" class="menu" role="menu"><button role="menuitem" @click="resetLink(u)">Lien de réinitialisation du mot de passe</button><button role="menuitem" :disabled="!u.sessions" @click="revokeSessions(u)">Fermer ses sessions{{ u.sessions ? ' (' + u.sessions + ')' : '' }}</button><button v-if="u.mfa" role="menuitem" style="color:var(--bad)" @click="resetMfa(u)">Retirer son second facteur</button></div></div>
            </div></td>
          </tr></tbody>
        </table>
      </div>
      <form class="card pad" @submit.prevent="invite" novalidate>
        <b>Inviter quelqu’un</b>
        <div class="row" style="margin-top:10px;align-items:flex-start"><div class="grow" style="min-width:200px"><input class="input" :class="{bad: invErr}" type="email" v-model="inv.email" placeholder="prenom.nom@exemple.fr" aria-label="Adresse e-mail"><div v-if="invErr" class="err">{{ invErr }}</div></div>
          <select class="input" style="width:auto" v-model="inv.role" aria-label="Rôle"><option value="user">Utilisateur</option><option value="superviseur">Superviseur</option><option value="admin">Admin</option></select>
          <button class="btn primary" type="submit"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.mail"></svg>Inviter</button></div>
        <div class="help">Lien valable 72 heures. Utilisateur : travaille dans les projets où il est membre. Superviseur : crée, gère et archive ses projets. Admin : voit tout et configure le cockpit.</div>
      </form>
    </div>
    <div v-if="SRV.on" class="card pad">
      <b>Authentification</b>
      <div class="setting"><b style="font-weight:650">Création des comptes</b><div class="help" style="margin:2px 0 0">Sur invitation d’un admin uniquement : un lien à usage unique, valable 72 heures, que tu transmets toi-même.</div></div>
      <div class="setting"><b style="font-weight:650">Mot de passe oublié</b><div class="help" style="margin:2px 0 0">Un admin génère un lien de réinitialisation depuis le menu du compte ; il ferme toutes les sessions du compte.</div></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">Second facteur obligatoire pour les admins</b><div class="help" style="margin:2px 0 0">{{ SRV.settings.require_2fa_admins ? 'Un admin sans second facteur n’a plus les écrans de configuration tant qu’il ne l’a pas activé dans Mon compte.' : SRV.mfa && SRV.mfa.enabled ? 'Facultatif aujourd’hui ; chacun peut l’activer dans Mon compte.' : 'Active d’abord ton propre second facteur dans Mon compte pour pouvoir l’exiger.' }}</div></div><button class="toggle" :class="{on: SRV.settings.require_2fa_admins}" :aria-pressed="SRV.settings.require_2fa_admins" aria-label="Second facteur obligatoire pour les admins" :disabled="!SRV.settings.require_2fa_admins && !(SRV.mfa && SRV.mfa.enabled)" @click="srvRequire2fa(!SRV.settings.require_2fa_admins)"></button></div></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">Les utilisateurs enrôlent leurs machines</b><div class="help" style="margin:2px 0 0">{{ SRV.settings.user_enroll ? 'Depuis Mon compte ; elles leur sont rattachées. Renommer, rattacher et révoquer restent aux admins.' : 'Seuls les admins enrôlent les machines.' }}</div></div><button class="toggle" :class="{on: SRV.settings.user_enroll}" :aria-pressed="SRV.settings.user_enroll" aria-label="Les utilisateurs enrôlent leurs machines" @click="srvUserEnroll(!SRV.settings.user_enroll)"></button></div></div>
      <srv-sso-settings/>
    </div>
    <div v-else class="card pad">
      <b>Authentification</b>
      <div class="setting"><label class="between nw"><span><b style="font-weight:650">Inscriptions</b><span class="help" style="display:block;margin:2px 0 0">Bouton « S’enregistrer » de la page de connexion</span></span>
        <select class="input" style="width:auto" v-model="store.auth.signup"><option value="validation">Sur validation d’un admin</option><option value="ouvert">Ouvertes (rôle Utilisateur)</option><option value="ferme">Fermées (invitation seule)</option></select></label></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">Connexion par mot de passe</b><div class="help" style="margin:2px 0 0">{{ store.auth.password ? 'Ouverte à tous les comptes.' : 'Réservée aux admins, en secours.' }}</div></div><button class="toggle" :class="{on: store.auth.password}" :aria-pressed="store.auth.password" aria-label="Connexion par mot de passe" @click="toggle('password')"></button></div></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">SSO Google</b><div class="help" style="margin:2px 0 0">OpenID Connect · comptes vérifiés uniquement</div></div><button class="toggle" :class="{on: store.auth.google.on}" :aria-pressed="store.auth.google.on" aria-label="SSO Google" @click="toggle('google')"></button></div>
        <div v-if="store.auth.google.on" class="row" style="gap:6px;margin-top:10px"><span class="help" style="margin:0">Domaines</span><span v-for="(d,i) in store.auth.google.domains" :key="d" class="chip mono">{{ d }}<button class="x" :aria-label="'Retirer ' + d" @click="store.auth.google.domains.splice(i,1)">×</button></span><input class="input" style="width:130px;min-height:32px;font-size:14px" v-model="newDomain" placeholder="domaine.fr" @keydown.enter.prevent="addDomain" aria-label="Ajouter un domaine"></div></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">SSO GitHub</b><div class="help" style="margin:2px 0 0">OAuth · e-mail principal vérifié</div></div><button class="toggle" :class="{on: store.auth.github.on}" :aria-pressed="store.auth.github.on" aria-label="SSO GitHub" @click="toggle('github')"></button></div>
        <div v-if="store.auth.github.on" class="row" style="gap:6px;margin-top:10px"><span class="help" style="margin:0">Organisations</span><span v-for="(o,i) in store.auth.github.orgs" :key="o" class="chip mono">{{ o }}<button class="x" :aria-label="'Retirer ' + o" @click="store.auth.github.orgs.splice(i,1)">×</button></span><input class="input" style="width:120px;min-height:32px;font-size:14px" v-model="newOrg" placeholder="organisation" @keydown.enter.prevent="addOrg" aria-label="Ajouter une organisation"></div></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">Création automatique des comptes SSO</b><div class="help" style="margin:2px 0 0">{{ store.auth.autoCreate ? 'Un compte Utilisateur est créé à la première connexion.' : 'Désactivée : une invitation est requise.' }}</div></div><button class="toggle" :class="{on: store.auth.autoCreate}" :aria-pressed="store.auth.autoCreate" aria-label="Création automatique des comptes SSO" @click="toggle('autoCreate')"></button></div></div>
      <div class="setting"><div class="between nw"><div><b style="font-weight:650">Les utilisateurs enrôlent leurs machines</b><div class="help" style="margin:2px 0 0">Rattachées à eux uniquement</div></div><button class="toggle" :class="{on: store.auth.userEnroll}" :aria-pressed="store.auth.userEnroll" aria-label="Les utilisateurs enrôlent leurs machines" @click="toggle('userEnroll')"></button></div></div>
      <div class="setting"><label class="between nw"><span><b style="font-weight:650">Durée des sessions</b><span class="help" style="display:block;margin:2px 0 0">Reconnexion demandée au-delà</span></span><select class="input" style="width:auto" v-model.number="store.auth.sessionHours"><option :value="8">8 h</option><option :value="12">12 h</option><option :value="24">24 h</option><option :value="168">7 jours</option></select></label></div>
    </div>
  </div>
  <modal-box v-if="modal" :title="modal.kind==='reinit' ? 'Lien de réinitialisation' : 'Invitation créée'" @close="modal=null">
    <p v-if="modal.kind==='reinit'" class="t2" style="margin:0">Envoie ce lien à {{ modal.name }} ({{ modal.email }}). Il est valable 72 heures et ne sert qu’une fois ; à son usage, toutes ses sessions sont fermées. Tu ne le reverras pas : copie-le maintenant.</p>
    <p v-else class="t2" style="margin:0">Envoie ce lien à {{ modal.email }}. Il est valable 72 heures et ne sert qu’une fois.<template v-if="SRV.on"> Tu ne le reverras pas : copie-le maintenant (« Relancer » en crée un autre).</template></p>
    <div class="codebox">{{ modal.link }}</div>
    <template #foot><button class="btn primary" @click="copy(modal.link)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.copy"></svg>Copier le lien</button></template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});


/* ---------- projets et dépôts git ---------- */
const PRODUCT = { architecte: ['docs/adr', 'docs'], developpeuse: ['docs/notes', 'feat'], 'experte-iot': ['docs/iot', 'feat'], 'expert-cybersecurite': ['docs/securite', 'docs'],
  reviewer: ['docs/revues', 'docs'], 'experte-ui': ['docs/maquettes', 'feat'], 'expert-ux': ['docs/ux', 'docs'], 'cheffe-de-projet': ['docs/plans', 'docs'] };
const WT_STATE = { propre: ['propre', 'good'], modifie: ['modifié', 'warn'], revue: ['en revue', 'warn'], fusionne: ['fusionné', 'off'] };
function relTime(t) { const m = Math.round((Date.now() - t) / 60e3); if (m < 1) return 'à l’instant'; if (m < 60) return `il y a ${m} min`; const h = Math.round(m / 60); if (h < 24) return `il y a ${h} h`; return `il y a ${Math.round(h / 24)} j`; }
function emptyRepo(name, desc, by, files = null) {
  const main = files || { 'README.md': `# ${name}\n\n${desc || ''}\n` };
  return { main, branches: { main: { base: null, files: {}, deleted: [], commits: [{ sha: hex(4).slice(0, 7), msg: files ? `Initialisation de ${name} par STT Cockpit` : 'chore: amorce du dépôt', author: by, at: Date.now(), files: Object.keys(main) }] } }, worktrees: [] };
}
function branchFiles(repo, name) { const f = Object.assign({}, repo.main), b = repo.branches[name]; if (b && name !== 'main' && !b.merged) { Object.assign(f, b.files); (b.deleted || []).forEach(x => delete f[x]); } return f; }
function fileState(repo, name, path) { const b = repo.branches[name]; if (name === 'main' || !b || b.merged || !(path in b.files)) return ''; return !(path in repo.main) ? 'A' : repo.main[path] === b.files[path] ? '' : 'M'; }
function commitProduct(proj, pid, taskId, titre, text, machine) {
  const repo = store.git[proj], p = P(pid); if (!repo || !p) return;
  const st = slug(titre).slice(0, 28).replace(/-+$/, ''), tid = String(taskId).replace(/[^a-z0-9-]/gi, '-');
  let wt = repo.worktrees.find(w => w.persona === pid && w.task === taskId && w.state !== 'fusionne');
  const br = wt ? wt.branch : `persona/${pid}/${tid}-${st}`;
  if (!repo.branches[br]) repo.branches[br] = { base: 'main', persona: pid, task: taskId, files: {}, deleted: [], commits: [] };
  const [dir, type] = PRODUCT[p.roleKey] || ['docs/notes', 'docs'], path = `${dir}/${tid}-${st}.md`;
  repo.branches[br].files[path] = `# ${titre}\n\n- Persona : ${p.prenom} (${p.role})\n- Tâche : ${taskId}\n- Machine : ${machine || '—'}\n\n${text}\n`;
  repo.branches[br].commits.unshift({ sha: hex(4).slice(0, 7), msg: `${type}(${tid}): ${titre}`.slice(0, 96), author: p.prenom, at: Date.now(), files: [path] });
  if (!wt) repo.worktrees.push(wt = { persona: pid, branch: br, task: taskId, machine: machine || '—', path: `.worktrees/${pid}-${tid}`, state: 'propre', dirty: [], pr: null });
  const rev = P(p.reviewer); wt.state = rev?.status === 'active' ? 'revue' : 'propre'; wt.dirty = [];
  if (wt.state === 'revue' && !wt.pr) wt.pr = 1 + Math.max(0, ...repo.worktrees.map(w => w.pr || 0), 12);
  return { proj, branch: br, path };
}
function demoTaskOf(id) { return id ? store.tasks.find(x => x.id === id) || Object.values(store.plans).flatMap(pl => pl.tasks).find(x => x.id === id) : null; }
/** Fusion décidée par le DP (RG_33_14) : son geste vaut autorisation, et la demande qui attendait est close. */
function authorizeMerge(proj, name, u) {
  const b = store.git[proj]?.branches[name]; if (!b || b.merged) return;
  const t = demoTaskOf(b.task), ask = t?.mergeAsk;
  if (t) { logT(t, 'fusionnée', `${u.first || u.name} · fusion autorisée`); delete t.mergeAsk; delete t.mergeRefused; }
  for (const m of store.threads[reunionKey(proj)]?.msgs || []) if (!m.cardDone?.[0] && (m.card?.actions || []).some(a => a.act === 'merge' && a.arg?.branch === name)) m.cardDone = { ...(m.cardDone || {}), 0: `Fusionnée par ${u.first || u.name} à ${timeStr(Date.now())}` };
  mergeBranch(proj, name, u.name, ask ? `à la demande de ${ask.by ? (P(ask.by)?.prenom || ask.by) + ' (cheffe de projet)' : 'la tâche, sans relecteur'}, autorisée par ${u.name}` : '');
}
function mergeBranch(proj, name, by, how = '') {
  const repo = store.git[proj], b = repo?.branches[name]; if (!b || b.merged) return;
  Object.assign(repo.main, b.files); (b.deleted || []).forEach(x => delete repo.main[x]);
  repo.branches.main.commits.unshift({ sha: hex(4).slice(0, 7), msg: `Merge ${name}`, author: by, at: Date.now(), files: Object.keys(b.files) });
  b.merged = true;
  const wt = repo.worktrees.find(w => w.branch === name); if (wt) { wt.state = 'fusionne'; wt.dirty = []; }
  const t = demoTaskOf(b.task);
  if (t && t.status === 'revue') { t.status = 'fait'; logT(t, 'fait', by); }
  notify({ level: 'good', title: `Fusion : ${name}`, text: how ? `Branche fusionnée dans ${store.projects.find(x => x.id === proj)?.branch || 'main'}, ${how}.` : `${by} a fusionné la branche dans ${store.projects.find(x => x.id === proj)?.branch || 'main'}.`, hash: 'projet', tab: 'worktrees', project: proj, audience: 'project:' + proj });
}
function lineDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n'), n = A.length, m = B.length;
  if (n * m > 400000) return B.map(x => ({ t: '+', s: x }));
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) { if (A[i] === B[j]) { out.push({ t: ' ', s: A[i] }); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: '-', s: A[i++] }); else out.push({ t: '+', s: B[j++] }); }
  while (i < n) out.push({ t: '-', s: A[i++] }); while (j < m) out.push({ t: '+', s: B[j++] });
  return out;
}
function projStats(pr) {
  if (SRV.on) {
    const ts = Object.values(SRV.tasks).filter(t => t.project_id === pr.id);
    return { open: ts.filter(t => ['a-faire', 'prete', 'en-cours', 'en-revue'].includes(t.status)).length, done: ts.filter(t => t.status === 'terminee').length,
      total: ts.filter(t => t.status !== 'annulee').length, wts: srvWorktrees(pr.id).length, brs: ts.filter(t => t.branch && t.commits && t.merge_state !== 'fusionnee').length };
  }
  const ts = allTasks(pr.id), repo = store.git[pr.id];
  const wts = (repo?.worktrees || []).filter(w => w.state !== 'fusionne');
  const brs = Object.entries(repo?.branches || {}).filter(([k, b]) => k !== 'main' && !b.merged);
  return { open: ts.filter(w => ['a-faire', 'en-cours', 'revue'].includes(w.t.status)).length, done: ts.filter(w => w.t.status === 'fait').length, total: ts.filter(w => w.t.status !== 'annule').length, wts: wts.length, brs: brs.length };
}

/** Chemin local d'un projet sur chaque machine (dossier du runner, puis le projet). */
app.component('project-dirs', {
  props: { dirs: Array, pid: String },
  setup() { return { copy }; },
  template: `<div class="pdirs">
    <div v-for="d in dirs" :key="d.uuid" class="pdir">
      <span class="row nw" style="gap:6px;min-width:0"><span class="dot" :class="{good: d.online}" aria-hidden="true"></span><b>{{ d.name }}</b><span v-if="!d.online" class="muted" style="font-size:12px">hors ligne</span></span>
      <span v-if="d.path" class="mono path">{{ d.path }}</span>
      <span v-else class="help" style="margin:0">dossier inconnu : runner antérieur à cette version, à mettre à jour</span>
      <span v-if="!d.git" class="badge warn">sans git</span>
      <button v-if="d.path" class="btn sm ghost icon" :aria-label="'Copier le chemin sur ' + d.name" title="Copier le chemin" @click="copy(d.path)">⧉</button>
    </div>
    <p v-if="!dirs.length" class="help" style="margin:0">Aucune machine enrôlée. Chaque runner clonera le projet dans <span class="mono">~/.stt-cockpit/runners/&lt;nom du runner&gt;/{{ pid }}</span>.</p>
  </div>`,
});

app.component('project-form', {
  props: { pr: Object }, emits: ['close'],
  setup(props, { emit }) {
    const me = me_(), isNew = !props.pr;
    const f = reactive(props.pr ? clone(props.pr) : { id: '', name: '', desc: '', repo: '', branch: 'main', owner: me.role === 'superviseur' ? me.id : (store.users.find(u => u.role === 'superviseur' && u.status === 'actif')?.id || me.id), members: [me.id], personas: active().map(p => p.id), status: 'actif', launch: 'auto', fresh: false, stack: 'node' });
    const err = reactive({}), idTouched = ref(!isNew), busy = ref(false);
    watch(() => f.name, n => { if (!idTouched.value) f.id = slug(n).slice(0, 40); });
    // Mode serveur : les comptes viennent de l'annuaire du serveur (actifs seulement).
    if (SRV.on && !SRV.dir) srvLoadDirectory();
    const pool = computed(() => (SRV.on ? store.users.filter(u => (SRV.dir || []).includes(u.id)) : store.users.filter(u => u.status === 'actif')));
    if (SRV.on && isNew && me.role === 'admin') f.owner = me.id;
    const owners = computed(() => pool.value.filter(u => u.role === 'superviseur' || u.role === 'admin'));
    const users = computed(() => pool.value);
    function toggle(list, v) { const i = f[list].indexOf(v); i < 0 ? f[list].push(v) : f[list].splice(i, 1); }
    function save() {
      Object.keys(err).forEach(k => delete err[k]);
      const name = f.name.trim(); if (name.length < 3 || name.length > 60) err.name = '3 à 60 caractères.';
      if (isNew) { if (!/^[a-z0-9-]{3,40}$/.test(f.id)) err.id = '3 à 40 caractères : minuscules, chiffres, tirets.'; else if (store.projects.some(p => p.id === f.id)) err.id = 'Identifiant déjà pris, même par un projet archivé.'; }
      if (f.desc.length > 200) err.desc = '200 caractères au plus.';
      if (!/^(https:\/\/[\w.-]+(:\d+)?\/[\w./-]+\.git|git@[\w.-]+:[\w./-]+\.git)$/.test(f.repo.trim())) err.repo = 'URL https://…/projet.git ou git@hôte:chemin/projet.git.';
      if (!/^[\w./-]{1,60}$/.test(f.branch)) err.branch = 'Nom de branche invalide.';
      if (!f.personas.some(id => P(id) && isLead(P(id)))) err.personas = 'L’équipe doit compter une cheffe ou un chef de projet.';
      if (!f.members.includes(f.owner)) f.members.push(f.owner);
      if (SRV.on) { delete err.repo; delete err.id; if (isNew && !/^[a-z0-9][a-z0-9-]{1,47}$/.test(f.id)) err.id = '2 à 48 caractères : minuscules, chiffres, tirets.'; if (!f.repo.trim()) err.repo = 'Adresse du dépôt requise (https ou ssh).'; }
      if (Object.keys(err).length) return;
      if (SRV.on) return srvSave(name);
      const out = { ...clone(f), name, repo: f.repo.trim() };
      if (isNew) {
        const fresh = out.fresh, stack = out.stack; delete out.fresh; delete out.stack;
        store.projects.push({ ...out, created: Date.now() }); store.git[out.id] = emptyRepo(name, out.desc, me.name, fresh ? demoInitFiles(name, out.desc, out.branch, stack) : null); setProject(out.id);
        // RG_33_19 : un projet parti d'un dépôt vide commence par son cadrage.
        if (fresh) createSujet({ project: out.id, titre: 'Cadrer le projet', desc: `Projet neuf : définir avec ${lead(out.id)?.prenom || 'la cheffe de projet'} le but, l’architecture, la pile et le squelette du code, puis le plan de démarrage.`, prio: 'haute', assignee: out.owner }, me);
        toast(fresh ? `Projet ${name} créé : premier commit fait, le sujet « Cadrer le projet » t’attend sur l’accueil.` : `Projet ${name} créé, dépôt initialisé.`, 'good');
      }
      else { Object.assign(props.pr, out); toast('Projet mis à jour.', 'good'); }
      emit('close');
    }
    /** Mode serveur : création ou modification par l'API ; une erreur du serveur va sous le champ qu'elle concerne. */
    async function srvSave(name) {
      const body = { name, description: f.desc.trim(), repo_url: f.repo.trim(), main_branch: f.branch, members: f.members, personas: f.personas, launch_mode: f.launch === 'pilote' ? 'pilote' : 'auto' };
      if (me.role === 'admin') body.supervisor_id = f.owner;
      if (isNew && f.fresh) body.repo_init = { stack: f.stack };
      busy.value = true;
      try {
        const r = isNew ? await SRVX.api('/projects', { body: { id: f.id, ...body } }) : await SRVX.api(`/projects/${props.pr.id}`, { method: 'PATCH', body });
        srvUpsert(store.projects, srvProject(r.project));
        await srvLoadProject(r.project.id).catch(() => {});
        if (isNew) {
          setProject(r.project.id);
          if (r.project.repo_state === 'pret') {
            toast(`Projet ${name} créé.`, 'good');
            // Le serveur lit le dépôt pour l'explorateur et les revues : on vérifie tout de suite qu'il le joint.
            SRVX.api(`/projects/${r.project.id}/repo/branches`).catch(e => toast(`Dépôt injoignable depuis le serveur : ${e.message}`, 'warn'));
          } else toast(r.project.repo_state === 'en-cours' ? `Projet ${name} créé : ${r.project.repo_note.replace(/\.$/, '')}.` : `Projet ${name} créé : le premier commit attend une machine du parc.`, 'good');
        } else {
          if (props.pr.repo !== body.repo_url) srvRepoReset(props.pr.id);
          toast('Projet mis à jour.', 'good');
        }
        emit('close');
      } catch (e) {
        const m = e.message || '';
        const field = e.code === 'exists' || /Identifiant/.test(m) ? 'id' : /Dépôt/.test(m) ? 'repo' : /Branche/.test(m) ? 'branch' : /Pile/.test(m) ? 'stack' : /Nom/.test(m) ? 'name' : /Description/.test(m) ? 'desc' : /superviseur/i.test(m) ? 'owner' : 'form';
        err[field] = m;
      } finally {
        busy.value = false;
      }
    }
    const dirs = computed(() => (SRV.on ? srvProjectDirs(f.id || '<identifiant>') : []));
    return { f, err, isNew, idTouched, owners, users, toggle, save, me, active, P, busy, SRV, dirs, STACKS };
  },
  template: `<modal-box :title="isNew ? 'Nouveau projet' : 'Gérer ' + pr.name" wide @close="$emit('close')">
    <div class="form-grid" style="padding:0">
      <div><label class="label" for="pf-name">Nom</label><input id="pf-name" class="input" :class="{bad: err.name}" v-model="f.name" maxlength="60"><div v-if="err.name" class="err">{{ err.name }}</div></div>
      <div><label class="label" for="pf-id">Identifiant</label><input id="pf-id" class="input mono" :class="{bad: err.id}" v-model="f.id" :disabled="!isNew" @input="idTouched=true"><div v-if="err.id" class="err">{{ err.id }}</div><div v-else class="help">Sert de préfixe aux fils et aux worktrees ; ne change plus après la création.</div></div>
      <div class="span2"><label class="label" for="pf-desc">Description</label><input id="pf-desc" class="input" :class="{bad: err.desc}" v-model="f.desc" maxlength="200"><div v-if="err.desc" class="err">{{ err.desc }}</div></div>
      <div v-if="isNew" class="span2"><span class="label" id="pf-src-l">Dépôt</span>
        <div class="seg" role="radiogroup" aria-labelledby="pf-src-l">
          <button type="button" role="radio" :aria-checked="!f.fresh" :class="{on: !f.fresh}" @click="f.fresh = false">Dépôt existant</button>
          <button type="button" role="radio" :aria-checked="f.fresh" :class="{on: f.fresh}" @click="f.fresh = true">Nouveau dépôt vide</button></div>
        <div class="help">{{ f.fresh ? 'Crée sur ta forge (GitHub, GitLab, Gitea…) un dépôt vide, sans README ni licence, et colle son adresse. Une machine du parc y fait le premier commit : README, .gitignore de la pile, consignes des agents (AGENTS.md, CLAUDE.md) et vérification .stt/check. Le sujet « Cadrer le projet » t’attend ensuite sur l’accueil.' : 'Le dépôt a déjà sa branche principale : les tâches partent de là.' }}</div></div>
      <div><label class="label" for="pf-repo">{{ isNew && f.fresh ? 'Adresse du dépôt vide' : 'Dépôt git' }}</label><input id="pf-repo" class="input mono" :class="{bad: err.repo}" v-model="f.repo" placeholder="https://git.exemple.fr/equipe/projet.git"><div v-if="err.repo" class="err">{{ err.repo }}</div><div v-else class="help">{{ SRV.on ? 'Tous les livrables y sont stockés. Le serveur du cockpit et les runners doivent pouvoir le cloner, et les runners y pousser.' : 'Tous les livrables y sont stockés : code, docs, maquettes.' }}</div></div>
      <div v-if="isNew && f.fresh"><label class="label" for="pf-stack">Pile</label><select id="pf-stack" class="input" :class="{bad: err.stack}" v-model="f.stack"><option v-for="[k, l] in STACKS" :key="k" :value="k">{{ l }}</option></select>
        <div v-if="err.stack" class="err">{{ err.stack }}</div><div v-else class="help">Choisit le .gitignore et la vérification lancée avant chaque fusion.</div></div>
      <div><label class="label" for="pf-br">Branche principale</label><input id="pf-br" class="input mono" :class="{bad: err.branch}" v-model="f.branch"><div v-if="err.branch" class="err">{{ err.branch }}</div></div>
      <div v-if="SRV.on" class="span2"><span class="label" id="pf-launch-l">Lancement des tâches</span>
        <div class="seg" role="radiogroup" aria-labelledby="pf-launch-l">
          <button type="button" role="radio" :aria-checked="f.launch !== 'pilote'" :class="{on: f.launch !== 'pilote'}" @click="f.launch = 'auto'">Automatique</button>
          <button type="button" role="radio" :aria-checked="f.launch === 'pilote'" :class="{on: f.launch === 'pilote'}" @click="f.launch = 'pilote'">Piloté</button></div>
        <div class="help">{{ f.launch === 'pilote' ? 'Aucune tâche ne part d’elle-même : la cheffe de projet lance celles qui peuvent partir, et tu en lances en les glissant vers « En cours ».' : 'Une tâche part dès que ses dépendances sont terminées et que sa persona est libre ; glissée vers « À faire », elle reste au backlog.' }}</div></div>
      <div v-if="SRV.on" class="span2"><span class="label">Dossier du projet sur les machines</span>
        <project-dirs :dirs="dirs" :pid="f.id || '<identifiant>'"/>
        <div class="help">Chaque runner y garde un clone du dépôt et un worktree par tâche : c’est là que les agents travaillent.</div></div>
      <div><label class="label" for="pf-own">Superviseur</label><select id="pf-own" class="input" v-model="f.owner" :disabled="me.role !== 'admin'"><option v-for="u in owners" :key="u.id" :value="u.id">{{ u.name }} · {{ ROLES[u.role] }}</option></select>
        <div v-if="err.owner" class="err">{{ err.owner }}</div><div v-else class="help">{{ me.role === 'admin' ? 'Seul un admin change le superviseur d’un projet.' : 'Tu supervises les projets que tu crées.' }}</div></div>
      <div><span class="label">Membres</span><div class="row" style="gap:6px"><button v-for="u in users" :key="u.id" type="button" class="chip" :class="{on: f.members.includes(u.id)}" :aria-pressed="f.members.includes(u.id)" :disabled="u.id===f.owner" @click="toggle('members', u.id)"><user-av :u="u" sm/>{{ u.first || u.name }}</button></div>
        <div class="help">Un utilisateur ne voit que les projets dont il est membre.</div></div>
      <div class="span2"><span class="label">Équipe de personas</span><div class="row" style="gap:6px"><button v-for="p in active()" :key="p.id" type="button" class="chip" :class="{on: f.personas.includes(p.id)}" :aria-pressed="f.personas.includes(p.id)" @click="toggle('personas', p.id)"><p-icon :p="p" :size="22"/>{{ p.prenom }}</button></div>
        <div v-if="err.personas" class="err">{{ err.personas }}</div><div v-else class="help">Seules ces personas peuvent être mentionnées et recevoir des tâches dans le projet.</div></div>
      <div v-if="err.form" class="span2 err" role="alert">{{ err.form }}</div>
    </div>
    <template #foot><button class="btn ghost" @click="$emit('close')">Annuler</button><button class="btn primary" :disabled="busy" @click="save">{{ isNew ? 'Créer le projet' : 'Enregistrer' }}</button></template>
  </modal-box>`,
});

app.component('projects-view', {
  setup() {
    const tab = ref('actif'), q = ref(''), form = ref(null), dialog = ref(null), del = ref(null), delTxt = ref(''), menu = ref(null);
    const me = computed(() => me_());
    const vis = computed(() => visibleProjects(me.value));
    const list = computed(() => vis.value.filter(p => p.status === tab.value && (!q.value || norm(p.name + ' ' + p.id + ' ' + p.desc).includes(norm(q.value)))));
    const canCreate = computed(() => ['admin', 'superviseur'].includes(me.value.role));
    watch(() => store.ui.intent, i => { if (i?.kind === 'nouveau-projet' && canCreate.value) { store.ui.intent = null; form.value = 'new'; } }, { immediate: true });
    const scope = computed(() => ({ admin: 'Tu vois tous les projets du cockpit.', superviseur: 'Tu vois les projets que tu supervises et ceux dont tu es membre ; tu gères les tiens.', user: 'Tu vois les projets dont tu es membre.' })[me.value.role]);
    const user = id => store.users.find(u => u.id === id);
    function open(p) { setProject(p.id); location.hash = 'projet'; }
    function archive(p) {
      menu.value = null;
      if (allTasks(p.id).some(w => w.t.status === 'en-cours')) return toast('Des exécutions sont en cours dans ce projet : archive-le quand elles sont finies.', 'warn');
      dialog.value = { title: `Archiver ${p.name}`, text: 'Le projet passe en lecture seule : plus de messages, de plans ni de tâches. Le dépôt, les fils et l’historique sont conservés. Tu peux le restaurer.', ok: 'Archiver',
        run: () => { if (SRV.on) return srvStatus(p, 'archive', `${p.name} archivé.`); p.status = 'archive'; p.archived = Date.now(); toast(`${p.name} archivé.`); } };
    }
    function restore(p) { menu.value = null; if (SRV.on) return srvStatus(p, 'actif', `${p.name} restauré.`); p.status = 'actif'; delete p.archived; toast(`${p.name} restauré.`, 'good'); }
    async function srvStatus(p, status, ok) {
      const r = await srvTry(() => SRVX.api(`/projects/${p.id}`, { method: 'PATCH', body: { status } }), ok);
      if (r) srvUpsert(store.projects, srvProject(r.project));
    }
    async function remove() {
      const p = del.value; if (!p || delTxt.value !== p.id) return;
      if (SRV.on) {
        const r = await srvTry(() => SRVX.api(`/projects/${p.id}`, { method: 'DELETE' }), `${p.name} supprimé définitivement.`);
        if (!r) return;
        const i = store.projects.findIndex(x => x.id === p.id); if (i >= 0) store.projects.splice(i, 1);
        for (const [k, t] of Object.entries(SRV.tasks)) if (t.project_id === p.id) delete SRV.tasks[k];
        for (const [k, l] of Object.entries(SRV.lots)) if (l.project_id === p.id) delete SRV.lots[k];
        for (const [k, pl] of Object.entries(SRV.plans)) if (pl.project_id === p.id) delete SRV.plans[k];
        store.sujets = store.sujets.filter(x => x.project !== p.id);
        del.value = null; delTxt.value = '';
        return;
      }
      store.projects.splice(store.projects.indexOf(p), 1); delete store.git[p.id];
      store.tasks = store.tasks.filter(t => t.project !== p.id);
      Object.keys(store.plans).forEach(k => { if (store.plans[k].project === p.id) delete store.plans[k]; });
      Object.keys(store.threads).forEach(k => { if (projOfKey(k) === p.id) delete store.threads[k]; });
      store.sujets = (store.sujets || []).filter(x => x.project !== p.id);
      toast(`${p.name} supprimé définitivement.`, 'warn'); del.value = null; delTxt.value = '';
    }
    return { tab, q, form, dialog, del, delTxt, menu, me, vis, list, canCreate, scope, user, open, archive, restore, remove, projStats, canManage, P, SVG, copy, REPO_STATE };
  },
  template: `<div @click="menu=null">
  <div class="between"><div><h1 class="h1">Projets</h1><p class="sub">{{ scope }} Chaque activité de l’équipe se passe dans un projet, et ses livrables vont dans son dépôt git.</p></div>
    <button v-if="canCreate" class="btn primary" @click.stop="form='new'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Nouveau projet</button></div>
  <div class="toolbar">
    <button class="chip" :class="{on: tab==='actif'}" @click="tab='actif'">Actifs · {{ vis.filter(p=>p.status==='actif').length }}</button>
    <button class="chip" :class="{on: tab==='archive'}" @click="tab='archive'">Archivés · {{ vis.filter(p=>p.status==='archive').length }}</button>
    <span class="grow"></span><input class="input search" type="search" v-model="q" placeholder="Rechercher un projet" aria-label="Rechercher un projet">
  </div>
  <div class="pgrid">
    <article v-for="p in list" :key="p.id" class="card pcard" :class="{cur: p.id===curProjId()}">
      <div class="between nw"><div style="min-width:0"><h2 class="h2">{{ p.name }}</h2><span class="mono muted" style="font-size:12px">{{ p.id }}</span></div>
        <span class="badge" :class="p.status==='actif' ? 'good' : 'off'"><span class="dot"></span>{{ p.status==='actif' ? (p.id===curProjId() ? 'projet courant' : 'actif') : 'archivé' }}</span></div>
      <p class="t2" style="margin:0">{{ p.desc }}</p>
      <div class="row nw" style="gap:8px"><user-av :u="user(p.owner)" sm/><span><span class="muted">Superviseur</span> <b>{{ user(p.owner)?.name }}</b></span></div>
      <div class="row" style="gap:4px"><span class="muted" style="font-size:12px;margin-right:4px">Membres</span><user-av v-for="id in p.members.filter(x => user(x))" :key="id" :u="user(id)" sm :title="user(id).name"/></div>
      <div class="row" style="gap:2px"><span class="muted" style="font-size:12px;margin-right:6px">Personas</span><p-icon v-for="id in p.personas.filter(x => P(x))" :key="id" :p="P(id)" :size="24"/></div>
      <button class="repo mono" type="button" :title="'Copier ' + p.repo" @click="copy(p.repo)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>{{ p.repo }} <span class="muted">· {{ p.branch }}</span></button>
      <span v-if="REPO_STATE[p.repoState]" class="badge" :class="REPO_STATE[p.repoState][1]" style="align-self:flex-start" :title="p.repoNote">{{ REPO_STATE[p.repoState][0] }}</span>
      <div class="pstats"><span><b>{{ projStats(p).open }}</b> tâches ouvertes</span><span><b>{{ projStats(p).wts }}</b> worktrees</span><span><b>{{ projStats(p).brs }}</b> branches de travail</span></div>
      <div class="bar"><i :style="{width: (projStats(p).total ? projStats(p).done/projStats(p).total*100 : 0) + '%'}"></i></div>
      <div class="row" style="gap:6px;margin-top:auto">
        <button v-if="p.status==='actif'" class="btn sm primary" @click="open(p)">Ouvrir</button>
        <button v-if="canManage(p)" class="btn sm" @click.stop="form=p">Gérer</button>
        <span class="grow"></span>
        <div class="menu-wrap" v-if="canManage(p) || me.role==='admin'" @click.stop><button class="btn sm icon ghost" :aria-label="'Actions pour ' + p.name" @click="menu = menu===p.id ? null : p.id"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
          <div v-if="menu===p.id" class="menu" role="menu">
            <button v-if="canManage(p) && p.status==='actif'" @click="archive(p)">Archiver le projet</button>
            <button v-if="canManage(p) && p.status==='archive'" @click="restore(p)">Restaurer le projet</button>
            <template v-if="me.role==='admin'"><div class="sep"></div><button style="color:var(--bad)" :disabled="p.status!=='archive'" :title="p.status!=='archive' ? 'Archive d’abord le projet' : ''" @click="del=p; delTxt=''; menu=null">Supprimer définitivement</button></template>
          </div></div>
      </div>
    </article>
  </div>
  <div v-if="!list.length" class="card empty">{{ tab==='actif' ? 'Aucun projet actif visible.' : 'Aucun projet archivé.' }}<span v-if="!canCreate"> Un superviseur ou un admin peut t’ajouter à un projet.</span></div>
  <project-form v-if="form" :pr="form==='new' ? null : form" @close="form=null"/>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
  <modal-box v-if="del" :title="'Supprimer ' + del.name" @close="del=null">
    <p class="t2" style="margin:0">Suppression définitive du projet, de son dépôt dans le cockpit, de ses fils, plans et tâches. Le dépôt distant n’est pas touché. Cette action ne s’annule pas.</p>
    <label class="label" for="del-id">Pour confirmer, saisis l’identifiant <span class="mono">{{ del.id }}</span></label>
    <input id="del-id" class="input mono" v-model="delTxt" autocomplete="off">
    <template #foot><button class="btn ghost" @click="del=null">Annuler</button><button class="btn danger" :disabled="delTxt!==del.id" @click="remove">Supprimer définitivement</button></template>
  </modal-box>
</div>`,
});

app.component('project-view', {
  setup() {
    const pr = computed(() => curProject());
    const repo = computed(() => store.git[pr.value?.id] || emptyRepo('', '', ''));
    const tab = computed({ get: () => store.ui.projTab || 'apercu', set: v => { store.ui.projTab = v; } });
    const form = ref(false), dialog = ref(null), showDiff = ref(true), closed = reactive({});
    if (pr.value && !store.ui.explore[pr.value.id]) store.ui.explore[pr.value.id] = { branch: 'main', path: 'README.md' };
    const ex = computed(() => store.ui.explore[pr.value?.id] || { branch: 'main', path: 'README.md' });
    const user = id => store.users.find(u => u.id === id);
    const stats = computed(() => projStats(pr.value));
    const commits7 = computed(() => Object.values(repo.value.branches).flatMap(b => b.commits).filter(c => Date.now() - c.at < 7 * 86400e3).length);
    const recent = computed(() => Object.entries(repo.value.branches).flatMap(([k, b]) => b.commits.map(c => ({ ...c, branch: k }))).sort((a, b) => b.at - a.at).slice(0, 8));
    const wts = computed(() => repo.value.worktrees);
    const taskTitle = id => store.tasks.find(t => t.id === id)?.titre || Object.values(store.plans).flatMap(pl => pl.tasks).find(t => t.id === id)?.titre || (id ? id : '—');
    const ahead = name => repo.value.branches[name]?.commits.length || 0;
    const lastC = name => repo.value.branches[name]?.commits[0];
    function explore(w) { ex.value.branch = w.branch; const ch = Object.keys(repo.value.branches[w.branch]?.files || {}); ex.value.path = ch[0] || 'README.md'; tab.value = 'explorer'; }
    function merge(w) {
      dialog.value = { title: `Fusionner ${w.branch}`, text: `Les ${ahead(w.branch)} commit(s) de ${P(w.persona)?.prenom} rejoignent ${pr.value.branch}. La tâche liée passe en Terminé et le worktree peut être supprimé.`, ok: 'Fusionner',
        run: () => { authorizeMerge(pr.value.id, w.branch, me_()); toast(`${w.branch} fusionnée dans ${pr.value.branch}.`, 'good'); } };
    }
    function removeWt(w) {
      if (w.dirty.length) return toast('Le worktree a des modifications non commitées.', 'bad');
      dialog.value = { title: 'Supprimer le worktree', text: `${w.path} est supprimé sur ${w.machine}. La branche reste dans le dépôt.`, ok: 'Supprimer', danger: true,
        run: () => { repo.value.worktrees.splice(repo.value.worktrees.indexOf(w), 1); toast('Worktree supprimé.'); } };
    }
    // explorateur
    const branches = computed(() => Object.entries(repo.value.branches).map(([k, b]) => ({ k, b })).sort((a, b) => (a.k === 'main' ? -1 : b.k === 'main' ? 1 : (a.b.merged ? 1 : 0) - (b.b.merged ? 1 : 0) || a.k.localeCompare(b.k))));
    const files = computed(() => branchFiles(repo.value, ex.value.branch));
    const tree = computed(() => {
      const root = { name: '', path: '', dirs: {}, files: [] };
      for (const path of Object.keys(files.value).sort()) {
        const parts = path.split('/'); let n = root;
        parts.slice(0, -1).forEach((d, i) => { const pp = parts.slice(0, i + 1).join('/'); n = n.dirs[d] || (n.dirs[d] = { name: d, path: pp, dirs: {}, files: [] }); });
        n.files.push({ name: parts[parts.length - 1], path, st: fileState(repo.value, ex.value.branch, path) });
      }
      const rows = [];
      const walk = (n, depth) => {
        for (const d of Object.values(n.dirs).sort((a, b) => a.name.localeCompare(b.name))) {
          const changed = Object.keys(files.value).some(p => p.startsWith(d.path + '/') && fileState(repo.value, ex.value.branch, p));
          rows.push({ dir: true, name: d.name, path: d.path, depth, changed });
          if (!(closed[d.path] ?? (depth > 0 && !changed && !ex.value.path.startsWith(d.path + '/')))) walk(d, depth + 1);
        }
        for (const f of n.files) rows.push({ dir: false, ...f, depth });
      };
      walk(root, 0);
      return rows;
    });
    function toggleDir(r) { const open = !(closed[r.path] ?? (r.depth > 0 && !r.changed && !ex.value.path.startsWith(r.path + '/'))); closed[r.path] = open; }
    const content = computed(() => files.value[ex.value.path] ?? '');
    const state = computed(() => fileState(repo.value, ex.value.branch, ex.value.path));
    const diff = computed(() => (state.value && showDiff.value ? lineDiff(repo.value.main[ex.value.path] || '', content.value) : null));
    const brCommits = computed(() => repo.value.branches[ex.value.branch]?.commits || []);
    function setBranch(b) { ex.value.branch = b; if (!(ex.value.path in branchFiles(repo.value, b))) ex.value.path = 'README.md'; }
    const DELIV = [['Code', 'cockpit/, runner/, src/, firmware/', 'Léa, Malik, Nora'], ['Décisions d’architecture', 'docs/adr/', 'Hugo'], ['Parcours et libellés', 'docs/ux/', 'Oscar'], ['Maquettes', 'docs/maquettes/', 'Inès'],
      ['Revues de sécurité', 'docs/securite/', 'Yann'], ['Revues de code', 'docs/revues/', 'Rémi'], ['Plans et comptes rendus', 'docs/plans/', 'Camille'], ['Fiches et prompts des personas', 'personas/, prompts/', 'admin']];
    return { pr, repo, tab, form, dialog, showDiff, ex, user, stats, commits7, recent, wts, taskTitle, ahead, lastC, explore, merge, removeWt, branches, files, tree, toggleDir, content, state, diff, brCommits, setBranch, DELIV, WT_STATE, relTime, P, SVG, copy, canManage, closed };
  },
  template: `<div v-if="pr">
  <div class="between"><div style="min-width:0"><h1 class="h1">{{ pr.name }}</h1><p class="sub">{{ pr.desc }}</p></div>
    <div class="row"><button class="btn" @click="copy('git clone ' + pr.repo)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>Copier git clone</button><button v-if="canManage(pr)" class="btn" @click="form=true">Gérer</button></div></div>
  <div class="seg" role="tablist" style="margin-top:14px"><button v-for="[k,l] in [['apercu','Vue d’ensemble'],['taches','Tâches · ' + stats.open],['worktrees','Worktrees · ' + stats.wts],['explorer','Explorer le dépôt']]" :key="k" role="tab" :aria-selected="tab===k" :class="{on: tab===k}" @click="tab=k">{{ l }}</button></div>

  <tasks-view v-if="tab==='taches'" :proj="pr.id" embedded :key="'tv-' + pr.id"/>
  <template v-else-if="tab==='apercu'">
    <div class="stats">
      <div class="card stat clickable" role="button" tabindex="0" @click="tab='taches'" @keydown.enter="tab='taches'" title="Voir le kanban du projet"><small>Tâches ouvertes</small><b>{{ stats.open }}</b><div class="help" style="margin:2px 0 0">{{ stats.done }} terminées sur {{ stats.total }}</div></div>
      <div class="card stat"><small>Worktrees actifs</small><b>{{ stats.wts }}</b></div>
      <div class="card stat"><small>Branches de travail</small><b>{{ stats.brs }}</b></div>
      <div class="card stat"><small>Commits sur 7 jours</small><b>{{ commits7 }}</b></div>
    </div>
    <div class="cols2" style="margin-top:0">
      <section class="card pad">
        <h2 class="h2">Où vont les livrables</h2>
        <p class="help" style="margin:4px 0 10px">Tout ce que l’équipe produit est commité dans <span class="mono">{{ pr.repo }}</span>, sur la branche de la persona, puis fusionné après revue.</p>
        <table class="t"><thead><tr><th>Livrable</th><th>Dossier</th><th>Produit par</th></tr></thead><tbody><tr v-for="d in DELIV" :key="d[0]"><td>{{ d[0] }}</td><td class="mono t2">{{ d[1] }}</td><td class="t2">{{ d[2] }}</td></tr></tbody></table>
      </section>
      <div style="display:grid;gap:16px;align-content:start">
        <section class="card pad"><h2 class="h2">Équipe</h2>
          <div class="row nw" style="gap:8px;margin-top:10px"><user-av :u="user(pr.owner)" sm/><b>{{ user(pr.owner)?.name }}</b><span class="badge sup">Superviseur</span></div>
          <div class="row" style="gap:6px;margin-top:8px"><span v-for="id in pr.members.filter(x => x!==pr.owner && user(x))" :key="id" class="chip"><user-av :u="user(id)" sm/>{{ user(id)?.name }}</span></div>
          <div class="row" style="gap:4px;margin-top:10px"><span v-for="id in pr.personas.filter(x => P(x))" :key="id" class="chip"><p-icon :p="P(id)" :size="20"/>{{ P(id).prenom }}</span></div></section>
        <section class="card pad"><h2 class="h2">Derniers commits</h2>
          <div v-for="c in recent" :key="c.sha + c.branch" class="commit"><span class="mono sha">{{ c.sha }}</span><span class="grow" style="min-width:0"><span class="cm">{{ c.msg }}</span><span class="help" style="margin:0;display:block">{{ c.author }} · {{ relTime(c.at) }} · <span class="mono">{{ c.branch }}</span></span></span></div></section>
      </div>
    </div>
  </template>

  <section v-else-if="tab==='worktrees'" class="card" style="margin-top:16px">
    <div class="card-h"><h3>Worktrees des personas</h3><span class="help" style="margin:0">Un worktree par persona et par tâche, sur la machine où elle s’exécute.</span></div>
    <div class="scroll"><table class="t stack">
      <thead><tr><th>Persona</th><th>Branche et dernier commit</th><th>Tâche</th><th>Machine et chemin</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody><tr v-for="w in wts" :key="w.branch">
        <td class="lead"><div class="row nw" style="gap:8px"><p-icon v-if="P(w.persona)" :p="P(w.persona)" :size="28"/><b>{{ P(w.persona)?.prenom || w.persona }}</b></div></td>
        <td style="max-width:300px"><span class="mono" style="font-size:12.5px;overflow-wrap:anywhere">{{ w.branch }}</span><div class="help" style="margin:2px 0 0"><template v-if="lastC(w.branch)">{{ lastC(w.branch).msg }} · {{ relTime(lastC(w.branch).at) }}</template><template v-else>aucun commit</template></div></td>
        <td class="t2" style="font-size:13px">{{ taskTitle(w.task) }}</td>
        <td><span class="t2">{{ w.machine }}</span><div class="mono muted" style="font-size:11.5px">{{ w.path }}</div></td>
        <td><span class="badge" :class="WT_STATE[w.state][1]"><span class="dot"></span>{{ WT_STATE[w.state][0] }}{{ w.state==='modifie' ? ' · ' + w.dirty.length + ' fichier' + (w.dirty.length>1?'s':'') : '' }}{{ w.state==='revue' && w.pr ? ' · PR #' + w.pr : '' }}</span><div class="help mono" style="margin:3px 0 0">{{ ahead(w.branch) }} commit{{ ahead(w.branch)>1?'s':'' }} d’avance</div></td>
        <td><div class="row nw" style="gap:6px"><button class="btn sm" @click="explore(w)">Explorer</button>
          <button v-if="w.state==='revue' && canManage(pr)" class="btn sm primary" @click="merge(w)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" v-html="SVG.merge"></svg>Fusionner</button>
          <button v-if="canManage(pr) && (w.state==='fusionne' || (w.state==='propre' && !ahead(w.branch)))" class="btn sm ghost" @click="removeWt(w)">Supprimer</button></div></td>
      </tr></tbody>
    </table></div>
    <div v-if="!wts.length" class="empty">Aucun worktree : ils apparaissent quand une persona prend une tâche.</div>
  </section>

  <section v-else class="explorer">
    <div class="toolbar" style="margin:16px 0 10px">
      <label class="row nw" style="gap:8px"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>
        <select class="input mono" style="width:auto;max-width:100%;font-size:14px" :value="ex.branch" @change="setBranch($event.target.value)" aria-label="Branche"><option v-for="b in branches" :key="b.k" :value="b.k">{{ b.k }}{{ b.b.merged ? ' (fusionnée)' : b.k!=='main' ? ' · ' + b.b.commits.length + ' ↑' : '' }}</option></select></label>
      <span class="help" style="margin:0" v-if="ex.branch!=='main'">{{ repo.branches[ex.branch]?.merged ? 'Fusionnée dans ' + pr.branch : ahead(ex.branch) + ' commit(s) d’avance sur ' + pr.branch }}</span>
      <span class="grow"></span>
      <label v-if="state" class="row nw" style="gap:8px"><button class="toggle" :class="{on: showDiff}" :aria-pressed="showDiff" aria-label="Différences avec main" @click="showDiff=!showDiff"></button><span class="t2">Différences avec {{ pr.branch }}</span></label>
    </div>
    <div class="exgrid">
      <div class="card tree" role="tree" aria-label="Fichiers de la branche">
        <button v-for="r in tree" :key="r.path" class="trow" :class="{on: !r.dir && r.path===ex.path, dir: r.dir}" :style="{paddingLeft: (10 + r.depth*14) + 'px'}" :role="r.dir ? 'group' : 'treeitem'" @click="r.dir ? toggleDir(r) : (ex.path = r.path)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="r.dir ? SVG.folder : SVG.file"></svg>
          <span class="grow" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ r.name }}</span>
          <span v-if="r.st" class="fst" :class="r.st">{{ r.st }}</span><span v-else-if="r.dir && r.changed" class="fst M">•</span>
        </button>
      </div>
      <div class="card viewer">
        <div class="vh between nw"><span class="mono" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ ex.path }}</span><span class="row nw" style="gap:6px"><span v-if="state" class="fst" :class="state">{{ state==='A' ? 'ajouté' : 'modifié' }}</span><span class="help" style="margin:0">{{ content.split('\\n').length }} lignes</span><button class="btn sm ghost" @click="copy(content)">Copier</button></span></div>
        <div class="code" v-if="diff"><div v-for="(l,i) in diff" :key="i" class="ln" :class="{add: l.t==='+', del: l.t==='-'}"><span class="g">{{ l.t }}</span><span class="s">{{ l.s }}</span></div></div>
        <div class="code" v-else><div v-for="(l,i) in content.split('\\n')" :key="i" class="ln"><span class="n">{{ i+1 }}</span><span class="s">{{ l }}</span></div></div>
      </div>
    </div>
    <section class="card pad" style="margin-top:16px"><h2 class="h2">Commits de {{ ex.branch }}</h2>
      <div v-for="c in brCommits" :key="c.sha" class="commit"><span class="mono sha">{{ c.sha }}</span><span class="grow" style="min-width:0"><span class="cm">{{ c.msg }}</span><span class="help" style="margin:0;display:block">{{ c.author }} · {{ relTime(c.at) }} · {{ c.files.length }} fichier{{ c.files.length>1?'s':'' }}</span></span></div>
      <p v-if="!brCommits.length" class="help">Aucun commit sur cette branche pour l’instant.</p></section>
  </section>
  <project-form v-if="form" :pr="pr" @close="form=false"/>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- projet en mode serveur (lot W4) : dépôt lu par le serveur, explorateur par dossier ---------- */
app.component('srv-project-view', {
  setup() {
    const pr = computed(() => curProject());
    const pid = pr.value?.id;
    const tab = computed({ get: () => store.ui.projTab || 'apercu', set: v => { store.ui.projTab = v; } });
    const form = ref(false), showDiff = ref(true), opened = reactive({});
    if (pid) srvRepo(pid);
    if (pid && !store.ui.explore[pid]) store.ui.explore[pid] = { branch: pr.value.branch, path: 'README.md' };
    const R = computed(() => SRV.repo[pid] || null);
    const ex = computed(() => store.ui.explore[pid] || { branch: pr.value?.branch || 'main', path: 'README.md' });
    const main = computed(() => pr.value?.branch || 'main');
    const user = id => store.users.find(u => u.id === id);
    const stats = computed(() => projStats(pr.value));
    const wts = computed(() => srvWorktrees(pid).map(t => ({ t, last: (R.value?.branches || []).find(b => b.name === t.branch) || null })));
    const merged = computed(() => new Set(Object.values(SRV.tasks).filter(t => t.project_id === pid && t.merge_state === 'fusionnee').map(t => t.branch)));
    const team = computed(() => (pr.value?.personas || []).map(P).filter(Boolean));
    // RG_33_17 : tant que le dépôt attend son premier commit, rien à lire ; dès qu'il est prêt, on le lit.
    const ready = computed(() => (pr.value?.repoState || 'pret') === 'pret');
    watch(ready, r => { if (r) { srvRepoReset(pid); srvRepo(pid); load(); } });
    const initBusy = ref(false);
    async function repoInit(action) {
      initBusy.value = true;
      try {
        const r = await SRVX.api(`/projects/${pid}/repo/init`, { body: { action } });
        srvUpsert(store.projects, srvProject(r.project));
        toast(action === 'keep' ? 'Dépôt gardé tel quel : les tâches peuvent partir.' : r.project.repo_state === 'en-cours' ? 'Premier commit relancé.' : 'Premier commit relancé : il attend une machine du parc.', 'good');
      } catch (e) { toast(e.message, 'bad'); } finally { initBusy.value = false; }
    }
    // Ce que chaque onglet lit du dépôt, à son ouverture.
    function load() {
      if (!pid || !ready.value) return;
      const r = srvRepo(pid);
      if (tab.value === 'apercu') {
        if (r.recent === null) { r.recent = undefined; srvRepoGet(pid, 'commits?limit=8', o => { r.recent = o ? o.commits : null; }); }
        if (r.week === null) { r.week = undefined; srvRepoGet(pid, `commits?since=${Date.now() - 7 * 86400e3}&limit=500`, o => { r.week = o ? o.commits.length : null; }); }
      }
      if (tab.value !== 'taches' && r.branches === null) { r.branches = undefined; srvRepoGet(pid, 'branches', o => { r.branches = o ? o.branches : null; }); }
    }
    watch(tab, load, { immediate: true });
    function refresh() { srvRepoReset(pid); srvRepo(pid); load(); toast('Dépôt relu.'); }
    // explorateur
    const diffObj = computed(() => srvRepoDiff(pid, ex.value.branch, main.value));
    const diffFiles = computed(() => (diffObj.value ? Object.fromEntries(diffObj.value.files.map(f => [f.path, f.status])) : null));
    const tree = computed(() => {
      const rows = [], ref = ex.value.branch, d = diffFiles.value;
      const walk = (path, depth) => {
        const entries = srvRepoTree(pid, ref, path);
        if (entries === undefined) { rows.push({ loading: true, depth, path: path + '/…' }); return; }
        if (entries === null) { if (!path) rows.push({ missing: true, depth, path: '/!' }); return; }
        for (const e of entries) {
          if (e.type === 'dir') {
            const open = opened[e.path] ?? ex.value.path.startsWith(e.path + '/');
            rows.push({ dir: true, name: e.name, path: e.path, depth, open, changed: !!d && Object.keys(d).some(p => p.startsWith(e.path + '/')) });
            if (open) walk(e.path, depth + 1);
          } else rows.push({ dir: false, name: e.name, path: e.path, depth, st: d?.[e.path] || '', other: e.type !== 'file' });
        }
      };
      walk('', 0);
      return rows;
    });
    function toggleDir(r) { opened[r.path] = !r.open; }
    const content = computed(() => srvFile(pid, ex.value.branch, ex.value.path));
    const state = computed(() => diffFiles.value?.[ex.value.path] || '');
    const fileDiff = computed(() => (showDiff.value && state.value && diffObj.value ? srvFilePatch(diffObj.value.patch, ex.value.path) : null));
    const commits = computed(() => srvRepoLog(pid, 'b:' + ex.value.branch, ex.value.branch === main.value ? `ref=${enc(main.value)}&limit=30` : `ref=${enc(ex.value.branch)}&ahead=1&limit=50`));
    function setBranch(b) { ex.value.branch = b; }
    function explore(t) { ex.value.branch = t.branch; ex.value.path = t.files?.[0] || 'README.md'; tab.value = 'explorer'; }
    function openTask(t) { store.ui.openTask = t.id; tab.value = 'taches'; }
    const short = b => b.split('/').slice(2).join('/') || b;
    return { SRV, srvProjectDirs, srvProjectDir, pr, tab, form, showDiff, R, ex, main, user, stats, wts, merged, team, refresh, tree, toggleDir, content, state, fileDiff, diffObj, commits, setBranch, explore, openTask, short,
      relTime, P, SVG, copy, canManage, SRV_MERGE, SRV_TASK, ST_LABEL, srvMachineName, ready, repoInit, initBusy, REPO_STATE, STACKS };
  },
  template: `<div v-if="pr">
  <div class="between"><div style="min-width:0"><h1 class="h1">{{ pr.name }} <span v-if="pr.status==='archive'" class="badge off" style="vertical-align:middle">archivé · lecture seule</span></h1><p class="sub">{{ pr.desc || 'Pas de description.' }}</p></div>
    <div class="row"><button class="btn" @click="copy('git clone ' + pr.repo)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>Copier git clone</button><button v-if="canManage(pr) && pr.status==='actif'" class="btn" @click="form=true">Gérer</button></div></div>
  <div class="seg" role="tablist" style="margin-top:14px"><button v-for="[k,l] in [['apercu','Vue d’ensemble'],['taches','Tâches · ' + stats.open],['worktrees','Worktrees · ' + stats.wts],['explorer','Explorer le dépôt']]" :key="k" role="tab" :aria-selected="tab===k" :class="{on: tab===k}" @click="tab=k">{{ l }}</button></div>
  <div v-if="!ready" class="card pad srv-fb repo-init" :class="pr.repoState === 'echec' ? 'bad' : 'warn'" role="status" style="margin-top:14px">
    <div class="row nw" style="gap:8px"><span class="badge" :class="REPO_STATE[pr.repoState][1]">{{ REPO_STATE[pr.repoState][0] }}</span><b>{{ pr.repoState === 'echec' ? 'Le premier commit n’a pas pu se faire' : pr.repoState === 'en-cours' ? 'Premier commit en cours' : 'Le premier commit attend une machine' }}</b></div>
    <p class="t2" style="margin:6px 0 4px">{{ pr.repoNote }}</p>
    <p class="help" style="margin:0 0 8px">{{ pr.repoState === 'echec' ? 'Vérifie que le dépôt est vide et que les machines du parc peuvent y pousser, puis relance. Si le dépôt a déjà sa branche principale, garde-le tel quel.' : 'Une machine du parc avec git (runner à jour) pousse README, .gitignore (' + ((STACKS.find(x => x[0] === pr.repoStack) || STACKS[5])[1]) + '), consignes des agents et .stt/check, puis crée ' + pr.branch + '. Les tâches attendent ce premier commit ; les personas répondent déjà, sans copie du dépôt.' }}</p>
    <div v-if="pr.repoState === 'echec' && canManage(pr)" class="row" style="gap:6px"><button class="btn sm primary" :disabled="initBusy" @click="repoInit('retry')">Relancer le premier commit</button><button class="btn sm" :disabled="initBusy" @click="repoInit('keep')">Garder le dépôt tel quel</button></div></div>
  <div v-else-if="R && R.err && tab!=='taches'" class="card pad srv-fb warn" role="alert" style="margin-top:14px"><b>Dépôt injoignable depuis le serveur</b><p class="t2" style="margin:4px 0 8px">{{ R.err }}</p><button class="btn sm" @click="refresh">Réessayer</button></div>

  <tasks-view v-if="tab==='taches'" :proj="pr.id" embedded :key="'tv-' + pr.id"/>
  <template v-else-if="tab==='apercu'">
    <div class="stats">
      <div class="card stat clickable" role="button" tabindex="0" @click="tab='taches'" @keydown.enter="tab='taches'" title="Voir le kanban du projet"><small>Tâches ouvertes</small><b>{{ stats.open }}</b><div class="help" style="margin:2px 0 0">{{ stats.done }} terminées sur {{ stats.total }}</div></div>
      <div class="card stat clickable" role="button" tabindex="0" @click="tab='worktrees'" @keydown.enter="tab='worktrees'"><small>Worktrees actifs</small><b>{{ stats.wts }}</b></div>
      <div class="card stat"><small>Branches de travail</small><b>{{ stats.brs }}</b><div class="help" style="margin:2px 0 0">avec des commits, pas encore fusionnées</div></div>
      <div class="card stat"><small>Commits sur 7 jours</small><b>{{ R && R.week !== undefined && R.week !== null ? (R.week >= 500 ? '500+' : R.week) : '—' }}</b></div>
    </div>
    <div class="cols2" style="margin-top:0">
      <section class="card pad">
        <h2 class="h2">Où vont les livrables</h2>
        <p class="help" style="margin:4px 0 10px">Tout ce que l’équipe produit est commité dans <span class="mono">{{ pr.repo }}</span>, sur la branche de la persona, puis fusionné dans <span class="mono">{{ pr.branch }}</span> après revue. Chaque persona n’écrit que dans son périmètre.</p>
        <table class="t"><thead><tr><th>Persona</th><th>Périmètre</th><th>Accès</th></tr></thead><tbody>
          <tr v-for="p in team" :key="p.id"><td><span class="row nw" style="gap:8px"><p-icon :p="p" :size="22"/>{{ p.prenom }} <span class="muted">· {{ p.role }}</span></span></td><td class="mono t2">{{ (p.paths || []).join(', ') || (p.access==='lecture' ? '—' : 'tout le dépôt') }}</td><td class="t2">{{ {lecture: 'lecture seule', docs: 'documentation', ecriture: 'écriture'}[p.access] || p.access }}</td></tr>
        </tbody></table>
        <h3 class="h3" style="margin:16px 0 6px">Sur les machines</h3>
        <p class="help" style="margin:0 0 8px">Les agents travaillent dans un clone du dépôt, sur la machine qui exécute la tâche : un worktree par tâche sous <span class="mono">wt/</span>.</p>
        <project-dirs :dirs="srvProjectDirs(pr.id)" :pid="pr.id"/>
      </section>
      <div style="display:grid;gap:16px;align-content:start">
        <section class="card pad"><h2 class="h2">Équipe</h2>
          <div class="row nw" style="gap:8px;margin-top:10px"><user-av v-if="user(pr.owner)" :u="user(pr.owner)" sm/><b>{{ user(pr.owner)?.name || '—' }}</b><span class="badge sup">Superviseur</span></div>
          <div class="row" style="gap:6px;margin-top:8px"><span v-for="id in pr.members.filter(x => x!==pr.owner && user(x))" :key="id" class="chip"><user-av :u="user(id)" sm/>{{ user(id)?.name }}</span></div>
          <div class="row" style="gap:4px;margin-top:10px"><span v-for="p in team" :key="p.id" class="chip"><p-icon :p="p" :size="20"/>{{ p.prenom }}</span></div></section>
        <section class="card pad"><h2 class="h2">Derniers commits</h2>
          <p v-if="!ready" class="help">Aucun pour l’instant : le dépôt attend son premier commit.</p>
          <p v-if="R && R.recent === undefined" class="help">Lecture du dépôt…</p>
          <div v-for="c in (R && R.recent) || []" :key="c.sha" class="commit"><span class="mono sha">{{ c.sha.slice(0, 7) }}</span><span class="grow" style="min-width:0"><span class="cm">{{ c.subject }}</span><span class="help" style="margin:0;display:block">{{ c.author }} · {{ relTime(c.at) }}<template v-if="c.branch"> · <span class="mono">{{ c.branch }}</span></template></span></span></div>
          <p v-if="R && R.recent && !R.recent.length" class="help">Aucun commit.</p></section>
      </div>
    </div>
  </template>

  <p v-else-if="!ready" class="help" style="margin-top:16px">Le dépôt attend son premier commit : ni worktree ni fichier à explorer pour l’instant.</p>
  <section v-else-if="tab==='worktrees'" class="card" style="margin-top:16px">
    <div class="card-h"><h3>Worktrees des personas</h3><span class="help" style="margin:0">Un worktree par tâche, sur la machine où elle s’exécute ; le cockpit le retire après la fusion.</span></div>
    <div class="scroll"><table class="t stack">
      <thead><tr><th>Persona</th><th>Branche et dernier commit</th><th>Tâche</th><th>Machine et dossier</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody><tr v-for="w in wts" :key="w.t.id">
        <td class="lead"><div class="row nw" style="gap:8px"><p-icon v-if="P(w.t.assignee)" :p="P(w.t.assignee)" :size="28"/><b>{{ P(w.t.assignee)?.prenom || w.t.assignee }}</b></div></td>
        <td style="max-width:300px"><span v-if="w.t.branch" class="mono" style="font-size:12.5px;overflow-wrap:anywhere">{{ w.t.branch }}</span><span v-else class="t2">lecture seule, pas de branche</span>
          <div class="help" style="margin:2px 0 0"><template v-if="w.last">{{ w.last.subject }} · {{ relTime(Date.parse(w.last.date)) }}</template><template v-else-if="w.t.branch">{{ w.t.commits ? w.t.commits + ' commit' + (w.t.commits > 1 ? 's' : '') : 'aucun commit' }}</template></div></td>
        <td class="t2" style="font-size:13px"><span class="mono">{{ w.t.code }}</span> · {{ w.t.title }}</td>
        <td style="max-width:340px"><span class="t2">{{ w.t.run_machine || w.t.wt_machine ? srvMachineName(w.t.run_machine || w.t.wt_machine) : '—' }}</span><div class="mono muted" style="font-size:11.5px;overflow-wrap:anywhere">{{ srvProjectDir(SRV.machines.find(m => m.uuid === (w.t.run_machine || w.t.wt_machine)), pr.id, 'wt', w.t.wt_key) || w.t.wt_key }}</div></td>
        <td><span class="badge" :class="{warn: ['en-cours','en-revue','bloquee'].includes(w.t.status), bad: w.t.status==='echec'}"><span class="dot"></span>{{ ST_LABEL[SRV_TASK[w.t.status]] }}</span>
          <div v-if="w.t.merge_state" class="help" style="margin:3px 0 0"><span class="badge" :class="SRV_MERGE[w.t.merge_state][1]">{{ SRV_MERGE[w.t.merge_state][0] }}</span></div></td>
        <td><div class="row nw" style="gap:6px"><button v-if="w.t.branch" class="btn sm" @click="explore(w.t)">Explorer</button><button class="btn sm ghost" @click="openTask(w.t)">Voir la tâche</button></div></td>
      </tr></tbody>
    </table></div>
    <div v-if="!wts.length" class="empty">Aucun worktree en service : ils apparaissent quand une persona prend une tâche.</div>
  </section>

  <section v-else class="explorer">
    <div class="toolbar" style="margin:16px 0 10px">
      <label class="row nw" style="gap:8px"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>
        <select class="input mono" style="width:auto;max-width:100%;font-size:14px" :value="ex.branch" @change="setBranch($event.target.value)" aria-label="Branche">
          <option v-if="!R || !R.branches" :value="ex.branch">{{ ex.branch }}</option>
          <option v-for="b in (R && R.branches) || []" :key="b.name" :value="b.name">{{ b.name }}{{ merged.has(b.name) ? ' (fusionnée)' : '' }}{{ b.date ? ' · ' + relTime(Date.parse(b.date)) : '' }}</option></select></label>
      <span class="help" style="margin:0" v-if="ex.branch!==main && commits">{{ commits.length >= 50 ? '50+' : commits.length }} commit{{ commits.length > 1 ? 's' : '' }} d’avance sur {{ main }}</span>
      <span class="grow"></span>
      <label v-if="state" class="row nw" style="gap:8px"><button class="toggle" :class="{on: showDiff}" :aria-pressed="showDiff" aria-label="Différences avec la branche principale" @click="showDiff=!showDiff"></button><span class="t2">Différences avec {{ main }}</span></label>
      <button class="btn sm ghost" @click="refresh" title="Relire le dépôt depuis le serveur">Relire</button>
    </div>
    <div class="exgrid">
      <div class="card tree" role="tree" aria-label="Fichiers de la branche">
        <template v-for="r in tree" :key="r.path">
          <div v-if="r.loading" class="trow muted" :style="{paddingLeft: (10 + r.depth*14) + 'px'}">Lecture…</div>
          <div v-else-if="r.missing" class="trow muted">Branche introuvable.</div>
          <button v-else class="trow" :class="{on: !r.dir && r.path===ex.path, dir: r.dir}" :style="{paddingLeft: (10 + r.depth*14) + 'px'}" :role="r.dir ? 'group' : 'treeitem'" :aria-expanded="r.dir ? r.open : undefined" @click="r.dir ? toggleDir(r) : (ex.path = r.path)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="r.dir ? SVG.folder : SVG.file"></svg>
            <span class="grow" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ r.name }}</span>
            <span v-if="r.st" class="fst" :class="r.st">{{ r.st }}</span><span v-else-if="r.dir && r.changed" class="fst M">•</span>
          </button>
        </template>
      </div>
      <div class="card viewer">
        <div class="vh between nw"><span class="mono" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ ex.path }}</span><span class="row nw" style="gap:6px"><span v-if="state" class="fst" :class="state">{{ {A: 'ajouté', M: 'modifié', D: 'supprimé', R: 'renommé'}[state] || state }}</span><span v-if="typeof content === 'string'" class="help" style="margin:0">{{ content.split('\\n').length }} lignes</span><button v-if="typeof content === 'string'" class="btn sm ghost" @click="copy(content)">Copier</button></span></div>
        <div v-if="content === undefined" class="empty">Lecture du fichier…</div>
        <div v-else-if="content === null" class="empty">Ce fichier n’existe pas sur la branche {{ ex.branch }}. Choisis-en un dans l’arborescence.</div>
        <div class="code" v-else-if="fileDiff"><div v-for="(l,i) in fileDiff" :key="i" class="ln" :class="l.c"><span class="s">{{ l.s }}</span></div></div>
        <div class="code" v-else><div v-for="(l,i) in content.split('\\n')" :key="i" class="ln"><span class="n">{{ i+1 }}</span><span class="s">{{ l }}</span></div></div>
      </div>
    </div>
    <section class="card pad" style="margin-top:16px"><h2 class="h2">{{ ex.branch===main ? 'Derniers commits de ' + main : 'Commits de ' + ex.branch + ' absents de ' + main }}</h2>
      <p v-if="commits === undefined" class="help">Lecture…</p>
      <div v-for="c in commits || []" :key="c.sha" class="commit"><span class="mono sha">{{ c.sha.slice(0, 7) }}</span><span class="grow" style="min-width:0"><span class="cm">{{ c.subject }}</span><span class="help" style="margin:0;display:block">{{ c.author }} · {{ relTime(c.at) }} · {{ c.files.length }} fichier{{ c.files.length>1?'s':'' }}</span></span></div>
      <p v-if="commits && !commits.length" class="help">Aucun commit à montrer.</p></section>
  </section>
  <project-form v-if="form" :pr="pr" @close="form=false"/>
</div>`,
});

/* ---------- tâches ---------- */
const COLS = [['a-faire', 'À faire'], ['en-cours', 'En cours'], ['revue', 'En revue'], ['fait', 'Terminé'], ['bloque', 'Bloqué ou annulé']];
const colOf = st => (['echec', 'bloquee', 'annule', 'ignoree'].includes(st) ? 'bloque' : st);
const ST_LABEL = { 'a-faire': 'à faire', 'en-cours': 'en cours', revue: 'en revue', fait: 'terminée', echec: 'échec', bloquee: 'bloquée', annule: 'annulée', ignoree: 'ignorée' };
function allTasks(proj = curProjId()) {
  if (SRV.on) return Object.values(SRV.tasks).filter(t => t.project_id === proj).map(srvTaskView);
  const own = store.tasks.filter(t => t.project === proj).map(t => ({ t, id: t.id, lot: t.lot, uid: t.uid, ref: t.id.toUpperCase() }));
  const fromPlans = Object.values(store.plans).filter(pl => pl.project === proj && !['propose', 'refuse'].includes(pl.status))
    .flatMap((pl, n) => pl.tasks.map((t, i) => ({ t, id: pl.id + ':' + i, lot: (pl.sujet ? 'Sujet · ' : 'Plan · ') + pl.objectif.slice(0, 48), uid: pl.uid, plan: pl, ref: `P${n + 1}/T${i + 1}` })));
  return own.concat(fromPlans);
}
function taskBranch(proj, taskId) {
  const repo = store.git[proj]; if (!repo || !taskId) return null;
  const wt = repo.worktrees.find(w => w.task === taskId && w.state !== 'fusionne') || repo.worktrees.find(w => w.task === taskId);
  const name = wt?.branch || Object.keys(repo.branches).find(k => repo.branches[k].task === taskId);
  if (!name) return null;
  const b = repo.branches[name] || {};
  return { proj, branch: name, wt, merged: !!b.merged, files: Object.keys(b.files || {}), commits: (b.commits || []).length };
}
function logT(t, st, by) { (t.history || (t.history = [])).push({ at: Date.now(), s: st, by }); }
async function startTask(w, by) {
  const t = w.t, p = P(t.persona), proj = t.project || w.plan?.project || curProjId();
  if (!p || p.status !== 'active') { toast('Persona archivée : réaffecte la tâche.', 'bad'); return; }
  t.status = 'en-cours'; logT(t, 'en-cours', by);
  const key = threadKey(w.uid || store.session, p.id, proj);
  addMsg(key, { from: 'p:' + (lead(proj)?.id || 'camille'), text: `@${p.prenom} ${t.titre}. ${t.brief || ''}`, task: true });
  const m = await runPersona(p, key, `${t.titre}. ${t.brief || ''}`, { task: true, effort: t.effort, taskRef: t });
  if (t.status !== 'en-cours') return;
  t.status = m && m.status === 'done' ? (P(p.reviewer)?.status === 'active' ? 'revue' : 'fait') : m?.status === 'stopped' ? 'a-faire' : 'echec';
  logT(t, t.status, p.prenom);
  if (m && m.status === 'done') { m.doc = commitProduct(proj, p.id, t.id || w.id, t.titre, m.text, m.meta?.machine); taskDone(proj, p, t, m, w.id); }
  else if (t.status === 'echec') notify({ level: 'bad', title: `Échec : ${t.titre}`, text: `${p.prenom} n’a pas terminé la tâche. Relance-la depuis Tâches.`, hash: 'taches', project: proj, audience: 'project:' + proj });
}
function taskDone(proj, p, t, m, wid) {
  const rev = P(p.reviewer), doc = m.doc;
  if (t.status === 'fait' && doc?.branch && p.access !== 'lecture') {
    t.status = 'revue'; t.mergeAsk = { by: null, at: Date.now(), why: `${p.prenom} n’a pas de relecteur : sa branche attend l’autorisation du DP pour être fusionnée.` };
    logT(t, 'fusion à autoriser', 'Cockpit');
    const wt = store.git[proj]?.worktrees.find(x => x.branch === doc.branch); if (wt) wt.state = 'revue';
    notify({ level: 'warn', title: `Fusion à autoriser : ${t.titre}`, text: `${p.prenom} a commité son livrable ; la tâche n’a pas de relecteur. La fusion attend le superviseur du projet ou un admin.`, hash: 'taches', task: wid || t.id, project: proj, audience: 'project:' + proj });
    addMsg(reunionKey(proj), { from: 'system', text: '', card: { kind: 'decision', level: 'warn', title: `Fusion à autoriser : ${t.titre}`, text: `${p.prenom} a commité son livrable ; la tâche n’a pas de relecteur. La fusion attend l’autorisation du superviseur du projet ou d’un admin.`,
      fields: [['Branche', doc.branch], ['Fichier', doc.path], ['Machine', m.meta?.machine || '—']],
      actions: [{ label: 'Ouvrir le livrable', act: 'open-doc', arg: { proj, branch: doc.branch, path: doc.path } }, { label: 'Autoriser la fusion', act: 'merge', arg: { proj, branch: doc.branch }, primary: true }] } });
    return;
  }
  if (t.status === 'revue') {
    notify({ level: 'info', title: `Revue demandée : ${t.titre}`, text: `${p.prenom} a terminé ; ${rev?.prenom || 'le relecteur'} relit avant fusion.`, hash: 'projet', tab: 'worktrees', project: proj, audience: 'project:' + proj });
    addMsg(reunionKey(proj), { from: 'system', text: '', card: { kind: 'revue', level: 'warn', title: `Revue prête : ${t.titre}`, text: `${p.prenom} a commité son livrable sur sa branche. ${rev?.prenom || 'Le relecteur'} relit avant fusion.`,
      fields: [['Branche', doc?.branch || '—'], ['Fichier', doc?.path || '—'], ['Machine', m.meta?.machine || '—']],
      actions: [doc && { label: 'Ouvrir le livrable', act: 'open-doc', arg: { proj, branch: doc.branch, path: doc.path } }, doc && { label: 'Fusionner', act: 'merge', arg: { proj, branch: doc.branch }, primary: true }].filter(Boolean) } });
  } else notify({ level: 'good', title: `Terminé : ${t.titre}`, text: `${p.prenom} a livré dans ${doc?.path || 'le dépôt'}.`, hash: 'taches', project: proj, audience: 'project:' + proj });
}
app.component('tasks-view', {
  props: { proj: String, embedded: Boolean },
  setup(props) {
    const lotF = ref(''), pF = ref(''), mine = ref(false), q = ref(''), open = ref(null), dialog = ref(null);
    // Tâche choisie dans la barre d’état de l’application de bureau (RG_37_57).
    watch(() => store.ui.openTask, id => { if (id) { open.value = id; store.ui.openTask = null; } }, { immediate: true });
    const me = computed(() => store.users.find(u => u.id === store.session));
    const projId = computed(() => props.proj || curProjId());
    const projName = computed(() => store.projects.find(x => x.id === projId.value)?.name || '');
    const tasks = computed(() => allTasks(projId.value));
    // Démo : l'état de la demande de fusion vient de la tâche (à autoriser, refusée), comme merge_state côté serveur.
    const demoBranch = w => { const b = taskBranch(w.t.project || w.plan?.project || projId.value, w.t.id); if (!b) return null;
      const t = w.t; return Object.assign(b, { ms: b.merged ? null : t.mergeAsk ? 'a-autoriser' : t.mergeRefused ? 'refusee' : null, note: b.merged ? '' : t.mergeRefused?.note || t.mergeAsk?.why || '' }); };
    const br = w => (w.srv ? srvBranch(w.srv) : demoBranch(w));
    // Mode serveur : les fils du projet sont lus pour « Ouvrir le fil » ; diff, reprise et relance propres à la fiche.
    if (SRV.on) srvLoadThreads(projId.value);
    const diff = ref(null), rw = reactive({ id: null, note: '' }), rf = reactive({ id: null, note: '' }), retryTo = ref('');
    watch(open, () => { diff.value = null; rw.id = null; rw.note = ''; rf.id = null; rf.note = ''; retryTo.value = ''; });
    async function loadDiff(w) {
      if (diff.value?.id === w.id) { diff.value = null; return; }
      const r = await srvTry(() => SRVX.api(`/tasks/${w.id}/diff`));
      if (r) diff.value = { id: w.id, files: r.files, lines: srvDiffLines(r.patch), truncated: r.truncated, base: r.main_branch };
    }
    const prOf = w => store.projects.find(x => x.id === (w.srv?.project_id || projId.value));
    const threadKeyOf = w => (w.srv?.thread_id ? srvKeyOf(w.srv.thread_id) : null);
    const canAct = w => !!w.srv && (canManage(prOf(w) || {}) || w.srv.created_by === store.session);
    const canRetry = w => canAct(w) && w.srv.origin === 'plan' && ['echec', 'bloquee', 'annulee'].includes(w.srv.status);
    const canClose = w => !!w.srv && canManage(prOf(w) || {}) && !['en-cours', 'terminee', 'annulee'].includes(w.srv.status);
    const reviewable = w => w.srv?.status === 'en-revue' && [null, 'ouverte', 'revue-approuvee'].includes(w.srv.merge_state);
    const depsOf = w => (w.srv?.deps || []).map(id => SRV.tasks[id]).filter(Boolean);
    const canMerge = w => { const b = br(w), pr = store.projects.find(x => x.id === (b?.proj || projId.value)); return !!(pr && canManage(pr)); };
    async function srvAct(w, a) {
      const id = w.id, t = w.t, call = (path, body, ok) => srvTry(() => SRVX.api(`/tasks/${id}/${path}`, { body: body || {} }), ok).then(r => { if (r?.task) srvPutTask({ ...SRV.tasks[r.task.id], ...r.task }); return r; });
      if (a === 'thread') { const k = threadKeyOf(w); if (k) { setProject(w.srv.project_id); store.ui.thread[store.session] = k; location.hash = 'equipe'; } return; }
      if (a === 'retry') {
        const to = retryTo.value && retryTo.value !== t.persona ? retryTo.value : undefined;
        return call('retry', to ? { assignee: to } : {}, `${P(to || t.persona)?.prenom || 'La persona'} reprend « ${t.titre} ».`);
      }
      // RG_33_14 : une fusion n'est jamais lancée sans l'accord explicite du DP ; son geste direct est confirmé d'abord.
      const s = w.srv, into = prOf(w)?.branch || 'la branche principale', commits = `${s.commits} commit${s.commits > 1 ? 's' : ''}`;
      const confirmMerge = (title, ok, run) => { dialog.value = { title, ok, run,
        text: `La branche ${s.branch} (${commits}) sera fusionnée dans ${into} : une machine du parc la fusionne, après la vérification du dépôt, puis la pousse.` }; };
      if (a === 'approve') {
        const go = async () => {
          const r = await call('review', { action: 'validate' });
          if (r) toast(r.task.merge_state === 'revue-validee' ? 'Revue validée : le superviseur du projet fusionnera la branche.' : r.task.status === 'terminee' ? 'Revue validée : tâche terminée.' : 'Revue validée, fusion autorisée.', 'good');
        };
        if (s.commits && canMerge(w)) confirmMerge('Valider la revue et fusionner', 'Valider et fusionner', go);
        else return go();
        return;
      }
      if (a === 'authorize') return call('merge', {}, 'Fusion autorisée : une machine du parc la fait et vérifie le dépôt.');
      if (a === 'merge') { confirmMerge(['conflit', 'tests-ko', 'erreur'].includes(s.merge_state) ? 'Relancer la fusion' : 'Fusionner la branche', 'Fusionner', () => call('merge', {}, 'Fusion autorisée : une machine du parc la fait et vérifie le dépôt.')); return; }
      if (a === 'refuse') {
        const r = await call('merge', { action: 'refuse', note: rf.note }, 'Fusion refusée : la branche reste en revue.');
        if (r) { rf.id = null; rf.note = ''; }
        return;
      }
      if (a === 'launch' || a === 'backlog') {
        const go = () => srvTry(() => SRVX.api(`/tasks/${id}/move`, { body: { to: a === 'launch' ? 'en-cours' : 'a-faire' } })).then(r => {
          if (!r) return; srvPutTask({ ...SRV.tasks[r.task.id], ...r.task }); toast(r.note, 'good');
        });
        if (a === 'backlog' && w.srv.status === 'en-cours') dialog.value = { title: 'Remettre au backlog', text: `L’exécution de « ${t.titre} » est arrêtée proprement ; son travail reste sur sa branche, et la tâche attend d’être relancée.`, ok: 'Arrêter et remettre au backlog', run: go };
        else return go();
        return;
      }
      if (a === 'rework') {
        if (!rw.note.trim()) { toast('Dis ce qu’il faut corriger.', 'warn'); return; }
        const r = await call('review', { action: 'rework', note: rw.note }, `Tâche renvoyée à ${P(t.persona)?.prenom || 'son autrice'} avec tes corrections.`);
        if (r) { rw.id = null; rw.note = ''; }
        return;
      }
      if (a === 'cancel') dialog.value = { title: 'Annuler la tâche', text: `« ${t.titre} » passe en Annulée. Une exécution en cours est arrêtée proprement.`, ok: 'Annuler la tâche', danger: true, run: () => call('cancel', {}, 'Tâche annulée.') };
      if (a === 'close') {
        const open = s.branch && s.commits && s.merge_state !== 'fusionnee';
        dialog.value = { title: 'Clore la tâche à la main', danger: !!open,
          text: `« ${t.titre} » passe en Terminée sans nouvelle exécution, par exemple après une vérification hors du cockpit.`
            + (open ? ` Sa branche ${s.branch} (${s.commits} commit${s.commits > 1 ? 's' : ''}) ne sera pas fusionnée dans ${prOf(w)?.branch || 'la branche principale'} : tu pourras la fusionner plus tard depuis la fiche.` : ''),
          ok: open ? 'Clore sans fusionner' : 'Clore la tâche', run: () => call('close', {}, open ? 'Tâche close, branche non fusionnée.' : 'Tâche close.') };
      }
    }
    function exploreBranch(w) {
      const b = br(w); if (!b) return;
      store.ui.explore[b.proj] = { branch: b.merged ? store.projects.find(x => x.id === b.proj)?.branch || 'main' : b.branch, path: b.files[0] || 'README.md' };
      setProject(b.proj); store.ui.projTab = 'explorer'; open.value = null; location.hash = 'projet';
    }
    const lots = computed(() => [...new Set(tasks.value.map(w => w.lot))]);
    const list = computed(() => tasks.value.filter(w => (!lotF.value || w.lot === lotF.value) && (!pF.value || w.t.persona === pF.value) && (!mine.value || w.uid === store.session)
      && (!q.value || norm(w.t.titre + ' ' + (w.t.brief || '') + ' ' + (P(w.t.persona)?.prenom || '')).includes(norm(q.value)))));
    const col = k => list.value.filter(w => colOf(w.t.status) === k);
    const lotStats = computed(() => lots.value.map(l => { const ts = tasks.value.filter(w => w.lot === l && w.t.status !== 'annule'); const done = ts.filter(w => w.t.status === 'fait').length;
      const left = ts.filter(w => w.t.status !== 'fait').reduce((a, w) => a + (w.t.est || 0), 0); return { l, done, total: ts.length, left }; }));
    const cur = computed(() => tasks.value.find(w => w.id === open.value));
    // Temps humain (RG_26_05) : la fiche ouverte est au premier plan ; en revue, c'est du temps de revue.
    if (SRV.on) {
      watch(() => [cur.value?.id, cur.value?.srv?.status, cur.value?.srv?.merge_state], () => {
        const w = cur.value;
        humanFocus(w?.srv ? { task: w.id, review: reviewable(w) || w.srv.merge_state === 'revue-validee' } : null, 'taches');
      }, { immediate: true });
      onBeforeUnmount(() => humanFocus(null, 'taches'));
    }
    const canCancel = w => (w.srv ? canAct(w) : me.value.role === 'admin' || w.uid === store.session);
    const pilote = computed(() => store.projects.find(x => x.id === projId.value)?.launch === 'pilote');
    // Fiche : lancer une tâche du backlog, ou l'y remettre (mêmes gestes que le glisser-déposer).
    const canLaunch = w => !!w.srv && canAct(w) && w.srv.origin === 'plan' && w.srv.status === 'a-faire';
    // Tâche close à la main sans fusion : sa branche attend encore (badge « non fusionnée », « Fusionner » dans la fiche).
    const unmerged = w => (w.srv ? w.srv.status === 'terminee' && !!w.srv.branch && w.srv.commits > 0 && !['fusionnee', 'a-fusionner', 'en-cours'].includes(w.srv.merge_state)
      : w.t.status === 'fait' && P(w.t.persona)?.access !== 'lecture' && !!br(w) && !br(w).merged && br(w).commits > 0);
    const canBacklog = w => !!w.srv && canAct(w) && w.srv.origin === 'plan' && (w.srv.status === 'prete' || w.srv.status === 'en-cours' || (w.srv.status === 'a-faire' && !w.srv.held && !pilote.value));
    /** Colonnes où la tâche peut être déposée, selon son statut et les droits du compte ; « En revue » n'en fait jamais partie. */
    function targets(w) {
      const out = new Set();
      if (w.srv) {
        const s = w.srv.status;
        if (!canAct(w)) return out;
        if (w.srv.origin === 'direct') { if (s === 'en-cours') out.add('bloque'); return out; }
        if (s === 'a-faire' || s === 'prete') { out.add('en-cours'); out.add('bloque'); }
        if (s === 'en-cours') { out.add('a-faire'); out.add('bloque'); }
        if (s === 'en-revue') out.add('bloque');
        if (['echec', 'bloquee', 'annulee'].includes(s)) { out.add('a-faire'); out.add('en-cours'); }
        if (canClose(w)) out.add('fait');
      } else {
        const s = w.t.status, pr = store.projects.find(x => x.id === (w.t.project || w.plan?.project || projId.value));
        if (!canCancel(w)) return out;
        if (w.t.direct) { if (s === 'en-cours') out.add('bloque'); if (s === 'echec') out.add('en-cours'); return out; }
        if (s === 'a-faire') { out.add('en-cours'); out.add('bloque'); }
        if (s === 'en-cours') { out.add('a-faire'); out.add('bloque'); }
        if (s === 'revue') out.add('bloque');
        if (['echec', 'annule', 'ignoree', 'bloquee'].includes(s)) { out.add('a-faire'); out.add('en-cours'); }
        if (s !== 'fait' && s !== 'en-cours' && pr && canManage(pr)) out.add('fait');
      }
      out.delete(colOf(w.srv ? SRV_TASK[w.srv.status] : w.t.status));
      return out;
    }
    const drag = reactive({ w: null, over: '' });
    function dragStart(e, w) {
      drag.w = w; drag.over = '';
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', w.t.ref || w.ref || w.id);
    }
    function dragOver(e, k) {
      if (!drag.w) return;
      drag.over = k;
      if (targets(drag.w).has(k)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
    }
    // Quitter une carte ou l'en-tête de la colonne n'est pas quitter la colonne.
    function dragLeave(e, k) { if (drag.over === k && !e.currentTarget.contains(e.relatedTarget)) drag.over = ''; }
    function dragEnd() { drag.w = null; drag.over = ''; }
    const COL_TO = { 'en-cours': 'en-cours', 'a-faire': 'a-faire', bloque: 'annulee', fait: 'terminee' };
    function dropOn(k) {
      const w = drag.w; dragEnd();
      if (!w || colOf(w.srv ? SRV_TASK[w.srv.status] : w.t.status) === k) return;
      if (!targets(w).has(k)) {
        toast(k === 'revue' ? 'Une tâche passe en revue à la fin de son exécution : elle ne s’y dépose pas.'
          : !(w.srv ? canAct(w) : canCancel(w)) ? 'Seuls le superviseur du projet, un admin ou la personne qui a lancé la tâche la déplacent.'
          : k === 'fait' ? 'Seuls le superviseur du projet ou un admin clôturent une tâche à la main, et jamais pendant son exécution.'
          : 'Cette tâche ne peut pas aller dans cette colonne.', 'warn');
        return;
      }
      const to = COL_TO[k];
      if (w.srv) {
        if (to === 'annulee') return act(w, 'cancel');
        if (to === 'terminee') return act(w, 'close');
        return act(w, to === 'en-cours' ? 'launch' : 'backlog');
      }
      if (to === 'annulee') return act(w, 'cancel');
      if (to === 'terminee') return act(w, 'close');
      if (to === 'en-cours') return act(w, ['echec', 'annule', 'ignoree', 'bloquee'].includes(w.t.status) ? 'retry' : 'start');
      return act(w, 'backlog');
    }
    function act(w, a) {
      if (w.srv) return srvAct(w, a);
      const t = w.t, by = me.value.first || me.value.name, b = br(w);
      // RG_33_14 : le geste direct du DP vaut autorisation, après une confirmation qui nomme la branche et sa cible.
      const confirmMerge = (title, ok, done) => { const into = store.projects.find(x => x.id === b.proj)?.branch || 'la branche principale';
        dialog.value = { title, ok, run: () => { authorizeMerge(b.proj, b.branch, me.value); toast(done, 'good'); },
          text: `La branche ${b.branch} (${b.commits} commit${b.commits > 1 ? 's' : ''}) sera fusionnée dans ${into} : une machine du parc la fusionne, après la vérification du dépôt, puis la pousse.` }; };
      if (a === 'authorize' && b) { authorizeMerge(b.proj, b.branch, me.value); toast('Fusion autorisée : la branche est fusionnée.', 'good'); return; }
      if (a === 'merge' && b) { confirmMerge('Fusionner la branche', 'Fusionner', `${b.branch} fusionnée.`); return; }
      if (a === 'refuse') {
        const note = rf.note.trim();
        t.mergeRefused = { by: me.value.id, note, at: Date.now() }; delete t.mergeAsk;
        logT(t, 'fusion refusée', by);
        addMsg(threadKey(w.uid || store.session, t.persona, t.project || w.plan?.project), { from: 'system', text: `Fusion de ${b?.branch || 'la branche'} refusée par ${me.value.name}${note ? ' : ' + note : '.'} La branche reste en revue.` });
        rf.id = null; rf.note = ''; toast('Fusion refusée : la branche reste en revue.', 'good'); return;
      }
      if (a === 'retry' && t.direct) { const p = P(t.persona); if (!p || p.status !== 'active') { toast('Persona archivée : la demande ne peut pas être relancée.', 'bad'); return; } runPersona(p, t.thread, t.brief, { effort: t.effort, retryOf: t }); toast(`${p.prenom} reprend la demande.`); }
      else if (a === 'start' || a === 'retry') { startTask(w, by); toast(`${P(t.persona)?.prenom} prend « ${t.titre} ».`); }
      else if (a === 'approve') {
        const pr = store.projects.find(x => x.id === (b?.proj || projId.value));
        if (b && !b.merged && pr && canManage(pr)) confirmMerge('Valider la revue et fusionner', 'Valider et fusionner', `Revue validée, ${b.branch} fusionnée.`);
        else if (b && !b.merged) { t.reviewOk = by; logT(t, 'revue', by + ' · revue validée'); toast('Revue validée : le superviseur du projet fusionnera la branche.', 'good'); }
        else { t.status = 'fait'; logT(t, 'fait', by); toast('Revue validée : tâche terminée.', 'good'); }
      }
      else if (a === 'rework') { t.status = 'a-faire'; delete t.mergeAsk; delete t.mergeRefused; delete t.reviewOk; logT(t, 'a-faire', by); toast('Tâche renvoyée en reprise.'); }
      else if (a === 'stop') { runs[t.persona]?.ctrl?.abort(); }
      else if (a === 'backlog') {
        if (t.status === 'en-cours') dialog.value = { title: 'Remettre au backlog', text: `L’exécution de « ${t.titre} » est arrêtée ; la tâche attend d’être relancée.`, ok: 'Arrêter et remettre au backlog',
          run: () => { runs[t.persona]?.ctrl?.abort(); t.status = 'a-faire'; logT(t, 'a-faire', by + ' · backlog'); } };
        else { t.status = 'a-faire'; logT(t, 'a-faire', by + ' · backlog'); toast('Tâche remise au backlog.'); }
      }
      else if (a === 'close') { const open = b && !b.merged && b.commits > 0;
        dialog.value = { title: 'Clore la tâche à la main', ok: open ? 'Clore sans fusionner' : 'Clore la tâche',
          text: `« ${t.titre} » passe en Terminée sans nouvelle exécution, par exemple après une vérification hors du cockpit.` + (open ? ` Sa branche ${b.branch} (${b.commits} commit${b.commits > 1 ? 's' : ''}) ne sera pas fusionnée : tu pourras la fusionner plus tard depuis la fiche.` : ''),
          run: () => { t.status = 'fait'; delete t.mergeAsk; logT(t, 'fait', by + ' · close à la main'); toast(open ? 'Tâche close, branche non fusionnée.' : 'Tâche close.', 'good'); } }; }
      else if (a === 'cancel') dialog.value = { title: 'Annuler la tâche', text: `« ${t.titre} » passe en Annulée. Une exécution en cours est arrêtée proprement.`, ok: 'Annuler la tâche', danger: true,
        run: () => { if (t.status === 'en-cours') runs[t.persona]?.ctrl?.abort(); t.status = 'annule'; logT(t, 'annule', by); } };
      else if (a === 'thread') { store.ui.thread[store.session] = threadKey(w.uid || store.session, t.persona, t.project || w.plan?.project); location.hash = 'equipe'; }
    }
    const running = w => (w.srv ? (w.srv.status === 'en-cours' && w.srv.started_at ? { start: w.srv.started_at } : null) : w.t.status === 'en-cours' && runs[w.t.persona]);
    const fmtDate = t => new Date(t).toLocaleString(LOCALE[me.value.prefs.lang] || 'fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const toLead = () => { store.ui.thread[store.session] = threadKey(store.session, lead()?.id || 'camille'); };
    return { SRV, SRV_MERGE, SRV_TASK, diff, rw, rf, retryTo, loadDiff, threadKeyOf, canRetry, canClose, reviewable, depsOf, pilote, canLaunch, canBacklog, unmerged, targets, drag, dragStart, dragOver, dragLeave, dragEnd, dropOn, colOf,
      canMerge, projId, projName, br, exploreBranch, WT_STATE, toLead, store, lotF, pF, mine, q, open, dialog, tasks, lots, list, col, lotStats, cur, canCancel, act, running, fmtDate, COLS, ST_LABEL, P, active, teamOf, fmtTok, fmtDur, clock, SVG };
  },
  template: `<div :class="{embedded}">
  <div class="between" v-if="embedded" style="margin-top:16px"><p class="sub" style="margin:0">Kanban du projet : {{ tasks.length }} tâches, {{ tasks.filter(w=>w.t.status==='en-cours').length }} en cours, {{ tasks.filter(w=>w.t.status==='revue').length }} en revue. Chaque tâche lancée dans le projet y est rattachée : plans validés et demandes directes aux personas.</p>
    <a class="btn primary" href="#equipe" @click="toLead"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Nouvelle demande à Camille</a></div>
  <div class="between" v-else><div><h1 class="h1">Tâches · {{ projName }}</h1><p class="sub">{{ tasks.length }} tâches · {{ tasks.filter(w=>w.t.status==='en-cours').length }} en cours · {{ tasks.filter(w=>w.t.status==='revue').length }} en revue. Camille les crée à partir des plans que tu valides ; chaque demande directe à une persona en crée une aussi, dans le lot Demandes directes.</p></div>
    <a class="btn primary" href="#equipe" @click="toLead"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Nouvelle demande à Camille</a></div>
  <div class="lots">
    <button v-for="l in lotStats" :key="l.l" class="card lot" :class="{on: lotF===l.l}" @click="lotF = lotF===l.l ? '' : l.l" :aria-pressed="lotF===l.l">
      <span class="between nw"><b>{{ l.l }}</b><span class="muted nowrap">{{ l.done }} / {{ l.total }}</span></span>
      <span class="bar"><i :style="{width: (l.total ? l.done/l.total*100 : 0) + '%'}"></i></span>
      <span class="help" style="margin:0">{{ l.left ? '≈ ' + (Math.round(l.left/6)/10).toString().replace('.', ',') + (SRV.on ? ' h de charge humaine estimée restante' : ' h de travail d’agent restant') : 'Lot terminé' }}</span>
    </button>
  </div>
  <div class="toolbar">
    <select class="input" style="width:auto" v-model="lotF" aria-label="Lot"><option value="">Tous les lots</option><option v-for="l in lots" :key="l" :value="l">{{ l }}</option></select>
    <select class="input" style="width:auto" v-model="pF" aria-label="Persona"><option value="">Toutes les personas</option><option v-for="p in teamOf()" :key="p.id" :value="p.id">{{ p.prenom }} · {{ p.role }}</option></select>
    <button class="chip" :class="{on: mine}" :aria-pressed="mine" @click="mine=!mine">Mes demandes</button>
    <span class="grow"></span>
    <input class="input search" type="search" v-model="q" placeholder="Rechercher une tâche" aria-label="Rechercher une tâche">
  </div>
  <div class="board">
    <section v-for="[k, label] in COLS" :key="k" class="col" :aria-label="label" :data-col="k"
      :class="drag.w && colOf(drag.w.t.status) !== k ? (targets(drag.w).has(k) ? ['drop-ok', {over: drag.over===k}] : 'drop-no') : ''"
      @dragover="dragOver($event, k)" @dragleave="dragLeave($event, k)" @drop.prevent="dropOn(k)">
      <header class="between nw"><b>{{ label }}</b><span class="badge">{{ col(k).length }}</span></header>
      <button v-for="w in col(k)" :key="w.id" class="tcard" :class="{dragging: drag.w && drag.w.id===w.id}" @click="open = w.id"
        :draggable="targets(w).size > 0" @dragstart="dragStart($event, w)" @dragend="dragEnd" :aria-label="(w.t.ref || w.ref) + ' · ' + w.t.titre">
        <span class="row nw" style="gap:8px"><span class="tref mono">{{ w.t.ref || w.ref }}</span><span class="grow"></span><span v-if="w.t.held" class="badge off">backlog</span></span>
        <span class="tt">{{ w.t.titre }}</span>
        <span class="row nw" style="gap:8px"><p-icon v-if="P(w.t.persona)" :p="P(w.t.persona)" :size="24"/><span class="t2" style="font-size:13px">{{ P(w.t.persona)?.prenom || w.t.persona }}</span><span class="grow"></span><span class="badge">{{ w.t.effort }}</span></span>
        <span class="row nw muted" style="gap:10px;font-size:12px"><span v-if="w.t.est">≈ {{ w.t.est }} min</span><span v-if="w.t.tokens">{{ fmtTok(w.t.tokens) }} tokens</span><span class="grow"></span>
          <span v-if="running(w)" class="badge good live"><span class="dot"></span>{{ Math.max(0, Math.round((clock - running(w).start)/1000)) }} s</span>
          <span v-else-if="k==='bloque'" class="badge" :class="w.t.status==='echec' ? 'bad' : w.t.status==='bloquee' ? 'warn' : 'off'">{{ ST_LABEL[w.t.status] }}</span>
          <span v-else-if="w.t.wait" class="badge" :class="w.t.wait==='prête' ? 'info' : 'off'">{{ w.t.wait }}</span></span>
        <span v-if="br(w)" class="tbr" :title="br(w).branch"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg><span class="mono ell">{{ br(w).branch.split('/').slice(2).join('/') || br(w).branch }}</span><span v-if="br(w).merged" class="badge off">fusionnée</span><span v-else-if="!w.srv && br(w).ms" class="badge" :class="SRV_MERGE[br(w).ms][1]">{{ SRV_MERGE[br(w).ms][0] }}</span><span v-else-if="br(w).wt && br(w).wt.pr && br(w).wt.state==='revue'" class="badge warn">PR #{{ br(w).wt.pr }}</span><span v-else-if="unmerged(w)" class="badge warn">non fusionnée</span><span v-else-if="br(w).ms" class="badge" :class="SRV_MERGE[br(w).ms][1]">{{ SRV_MERGE[br(w).ms][0] }}</span></span>
        <span class="lot-tag">{{ w.lot }}</span>
      </button>
      <p v-if="!col(k).length" class="empty" style="padding:14px 6px">Aucune tâche.</p>
    </section>
  </div>
  <modal-box v-if="cur" :title="(cur.t.ref || cur.ref) + ' · ' + cur.t.titre" wide @close="open=null">
    <div class="row" style="gap:8px"><span class="badge" :class="{good: cur.t.status==='fait', warn: cur.t.status==='revue' || cur.t.status==='en-cours', bad: cur.t.status==='echec'}"><span class="dot"></span>{{ ST_LABEL[cur.t.status] }}</span><span class="badge">{{ cur.lot }}</span><span class="badge">effort {{ cur.t.effort }}</span><span class="badge" v-if="cur.t.est">≈ {{ cur.t.est }} min</span><span class="badge" v-if="cur.t.direct">demande directe, hors plan</span><span class="badge info" v-if="cur.t.wait">{{ cur.t.wait }}</span></div>
    <div class="row nw" style="gap:10px"><p-icon v-if="P(cur.t.persona)" :p="P(cur.t.persona)" :size="40"/><div><b>{{ P(cur.t.persona)?.prenom }}</b> <span class="muted">· {{ P(cur.t.persona)?.role }}</span><div class="help" style="margin:0" v-if="P(cur.t.persona)?.reviewer">Relecture par {{ P(P(cur.t.persona).reviewer)?.prenom }}</div></div></div>
    <div><span class="label">Brief</span><p class="t2" style="margin:0;white-space:pre-wrap">{{ cur.t.brief || '—' }}</p></div>
    <template v-if="cur.srv">
      <div v-if="cur.srv.acceptance && cur.srv.acceptance.length"><span class="label">Critères d’acceptation</span><ul class="t2 srv-list"><li v-for="(a,i) in cur.srv.acceptance" :key="i">{{ a }}</li></ul></div>
      <div v-if="depsOf(cur).length"><span class="label">Dépend de</span><div class="row" style="gap:6px;flex-wrap:wrap"><span v-for="d in depsOf(cur)" :key="d.id" class="badge" :class="{good: d.status==='terminee'}">{{ d.code }} · {{ ST_LABEL[SRV_TASK[d.status]] }}</span></div></div>
      <div v-if="cur.srv.feedback" class="srv-fb" :class="cur.srv.status==='bloquee' || cur.srv.status==='echec' ? 'warn' : 'info'"><span class="label">{{ cur.srv.status==='bloquee' ? 'Pourquoi elle est bloquée' : cur.srv.status==='echec' ? 'Dernière erreur' : 'Corrections demandées' }}</span><p class="t2" style="margin:0;white-space:pre-wrap">{{ cur.srv.feedback }}</p></div>
      <div v-if="cur.srv.report"><span class="label">Rapport de fin de tâche</span><p class="t2" style="margin:0;white-space:pre-wrap">{{ cur.srv.report.summary }}</p>
        <ul v-if="(cur.srv.report.tests || []).length" class="t2 srv-list"><li v-for="(x,i) in cur.srv.report.tests" :key="i"><span class="mono">{{ x.command }}</span> : {{ {passed:'réussi', failed:'en échec', not_run:'non lancé'}[x.result] || x.result }}</li></ul>
        <template v-if="(cur.srv.report.open_questions || []).length"><span class="label" style="margin-top:8px">Questions ouvertes</span><ul class="t2 srv-list"><li v-for="(x,i) in cur.srv.report.open_questions" :key="i">{{ x }}</li></ul></template></div>
    </template>
    <div class="kpis"><div><small>Tokens</small><b>{{ fmtTok(cur.t.tokens || 0) }}</b></div><div><small>Temps machine</small><b>{{ fmtDur(cur.t.ms || 0) }}</b></div><div><small>Machine</small><b style="font-size:15px">{{ cur.t.machine || '—' }}</b></div></div>
    <div v-if="cur.srv && br(cur)"><span class="label">Branche et worktree</span>
      <div class="mono ell">{{ br(cur).branch }}</div>
      <div class="help" style="margin:0">{{ br(cur).commits }} commit{{ br(cur).commits > 1 ? 's' : '' }} · {{ br(cur).files.length }} fichier{{ br(cur).files.length > 1 ? 's' : '' }}<template v-if="br(cur).wt.path"> · worktree {{ br(cur).wt.path }}</template><template v-if="br(cur).wt.machine"> sur {{ br(cur).wt.machine }}</template>
        <template v-if="unmerged(cur)"> · <span class="badge warn">non fusionnée</span></template><template v-else-if="br(cur).ms"> · <span class="badge" :class="SRV_MERGE[br(cur).ms][1]">{{ SRV_MERGE[br(cur).ms][0] }}</span></template></div>
      <pre v-if="br(cur).note" class="srv-note">{{ br(cur).ms === 'refusee' ? 'Raison du refus : ' + br(cur).note : br(cur).note }}</pre>
      <p v-if="br(cur).ms === 'a-autoriser'" class="help" style="margin:6px 0 0">{{ cur.srv.merged_by_persona ? (P(cur.srv.merged_by_persona)?.prenom || cur.srv.merged_by_persona) + ' demande la fusion' : 'La fusion est demandée' }} : elle attend l’autorisation du superviseur du projet ou d’un admin{{ canMerge(cur) ? ', donc la tienne' : '' }}.</p>
      <div class="row" style="gap:8px;margin-top:8px"><button v-if="br(cur).commits" class="btn sm" @click="loadDiff(cur)" :aria-expanded="!!(diff && diff.id===cur.id)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>{{ diff && diff.id===cur.id ? 'Masquer les changements' : 'Voir les changements' }}</button>
        <button v-if="br(cur).commits" class="btn sm ghost" @click="exploreBranch(cur)">Explorer la branche</button></div>
      <div v-if="diff && diff.id===cur.id" class="srv-diff">
        <div class="help" style="margin:8px 0 6px">Depuis le départ de la branche, par rapport à {{ diff.base }} :</div>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px"><span v-for="f in diff.files" :key="f.path" class="badge mono" :class="{good: f.status==='A', bad: f.status==='D'}">{{ f.status }} {{ f.path }}</span></div>
        <div class="code"><div v-for="(l,i) in diff.lines" :key="i" class="ln" :class="l.c"><span class="s">{{ l.s }}</span></div></div>
        <p v-if="diff.truncated" class="help">Diff tronqué à 200 Ko.</p>
      </div>
    </div>
    <div v-else-if="cur.srv && !['a-faire','annule'].includes(cur.t.status)"><span class="label">Branche et worktree</span><p class="help" style="margin:0">{{ cur.t.direct ? 'Demande directe : la réponse reste dans le fil, sans livrable commité.' : 'Persona en lecture seule : pas de branche, son travail est dans son rapport et son fil.' }}</p></div>
    <div v-if="cur.srv && canRetry(cur)"><label class="label" for="tk-retry">Relancer avec</label>
      <select id="tk-retry" class="input" style="width:auto" v-model="retryTo"><option value="">{{ P(cur.t.persona)?.prenom || cur.t.persona }} (même persona, même fil)</option><option v-for="p in teamOf(cur.srv.project_id).filter(p => p.id !== cur.t.persona)" :key="p.id" :value="p.id">{{ p.prenom }} · {{ p.role }}</option></select></div>
    <div v-if="rf.id===cur.id"><label class="label" for="tk-refuse">Pourquoi tu refuses la fusion (facultatif)</label>
      <textarea id="tk-refuse" class="input" rows="3" v-model="rf.note" placeholder="Ce qui manque, ou quand la fusionner"></textarea>
      <div class="help">La branche reste en revue, sans être fusionnée ; la raison va dans le fil de la tâche. Tu pourras la fusionner plus tard, la renvoyer en reprise ou la clore.</div></div>
    <div v-if="cur.srv && rw.id===cur.id"><label class="label" for="tk-rework">Ce qu’il faut corriger</label>
      <textarea id="tk-rework" class="input" rows="4" v-model="rw.note" placeholder="Ce qui ne va pas, ce que tu attends à la place"></textarea>
      <div class="help">{{ P(cur.t.persona)?.prenom }} reprend la tâche sur la même branche, avec tes corrections ; la revue repassera ensuite.</div></div>
    <div v-if="br(cur) && !cur.srv"><span class="label">Branche et worktree</span>
      <div class="between nw" style="gap:10px;flex-wrap:wrap"><div style="min-width:0"><div class="mono ell">{{ br(cur).branch }}</div><div class="help" style="margin:0">{{ br(cur).merged ? 'Fusionnée dans la branche principale' : (br(cur).wt ? (WT_STATE[br(cur).wt.state]?.[0] || br(cur).wt.state) + (br(cur).wt.pr ? ' · PR #' + br(cur).wt.pr : '') + ' · ' + br(cur).wt.machine + ' · ' + br(cur).wt.path : '') }} · {{ br(cur).commits }} commit(s)<template v-if="unmerged(cur)"> · <span class="badge warn">non fusionnée</span></template><template v-else-if="br(cur).ms"> · <span class="badge" :class="SRV_MERGE[br(cur).ms][1]">{{ SRV_MERGE[br(cur).ms][0] }}</span></template></div></div>
        <button class="btn sm" @click="exploreBranch(cur)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" v-html="SVG.git"></svg>Explorer la branche</button></div>
      <pre v-if="br(cur).note" class="srv-note">{{ br(cur).ms === 'refusee' ? 'Raison du refus : ' + br(cur).note : br(cur).note }}</pre>
      <p v-if="br(cur).ms === 'a-autoriser'" class="help" style="margin:6px 0 0">{{ cur.t.mergeAsk.by ? (P(cur.t.mergeAsk.by)?.prenom || cur.t.mergeAsk.by) + ' demande la fusion' : 'La fusion est demandée' }} : elle attend l’autorisation du superviseur du projet ou d’un admin{{ canMerge(cur) ? ', donc la tienne' : '' }}.</p></div>
    <div v-else-if="!cur.srv && !['a-faire','annule','ignoree'].includes(cur.t.status)"><span class="label">Branche et worktree</span><p class="help" style="margin:0">{{ cur.t.direct ? 'Demande directe : la réponse reste dans le fil, sans livrable commité.' : 'Pas encore de commit pour cette tâche.' }}</p></div>
    <div v-if="cur.t.history && cur.t.history.length"><span class="label">Historique</span>
      <div class="hist"><div v-for="(h,i) in cur.t.history" :key="i" class="row nw" style="gap:10px"><span class="mono muted nowrap">{{ fmtDate(h.at) }}</span><span class="badge">{{ ST_LABEL[h.s] || h.s }}</span><span class="t2">{{ h.by }}</span></div></div></div>
    <template #foot v-if="cur.srv">
      <button v-if="threadKeyOf(cur)" class="btn ghost" @click="act(cur, 'thread'); open=null"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" v-html="SVG.thread"></svg>Ouvrir le fil</button>
      <button v-if="canBacklog(cur)" class="btn" @click="act(cur, 'backlog')">Remettre au backlog</button>
      <button v-if="canLaunch(cur)" class="btn primary" @click="act(cur, 'launch')"><svg viewBox="0 0 24 24" fill="currentColor" v-html="SVG.play"></svg>Lancer</button>
      <button v-if="canRetry(cur)" class="btn primary" @click="act(cur, 'retry')">Relancer</button>
      <template v-if="reviewable(cur)">
        <button v-if="rw.id!==cur.id" class="btn" @click="rw.id = cur.id">Demander une reprise</button>
        <button v-else class="btn" @click="act(cur, 'rework')">Envoyer en reprise</button>
        <button class="btn primary" @click="act(cur, 'approve')">{{ cur.srv.commits && canMerge(cur) ? 'Valider et fusionner' : 'Valider la revue' }}</button>
      </template>
      <template v-else-if="cur.srv.status==='en-revue' && cur.srv.merge_state==='a-autoriser' && canMerge(cur)">
        <button v-if="rf.id!==cur.id" class="btn" @click="rf.id = cur.id">Refuser la fusion</button>
        <button v-else class="btn danger" @click="act(cur, 'refuse')">Confirmer le refus</button>
        <button class="btn primary" @click="act(cur, 'authorize')">Autoriser la fusion</button>
      </template>
      <button v-else-if="cur.srv.status==='en-revue' && ['revue-validee','refusee'].includes(cur.srv.merge_state) && canMerge(cur)" class="btn primary" @click="act(cur, 'merge')">Fusionner</button>
      <button v-else-if="cur.srv.status==='en-revue' && ['conflit','tests-ko','erreur'].includes(cur.srv.merge_state) && canMerge(cur)" class="btn primary" @click="act(cur, 'merge')">Relancer la fusion</button>
      <button v-else-if="unmerged(cur) && canMerge(cur)" class="btn primary" @click="act(cur, 'merge')">Fusionner</button>
      <button v-if="canClose(cur)" class="btn" @click="act(cur, 'close')">Clore à la main</button>
      <button v-if="!['terminee','annulee'].includes(cur.srv.status) && canCancel(cur)" class="btn danger" @click="act(cur, 'cancel')">Annuler la tâche</button>
    </template>
    <template #foot v-else>
      <button class="btn ghost" @click="act(cur, 'thread'); open=null"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" v-html="SVG.thread"></svg>Ouvrir le fil</button>
      <button v-if="cur.t.status==='a-faire'" class="btn primary" @click="act(cur, 'start')"><svg viewBox="0 0 24 24" fill="currentColor" v-html="SVG.play"></svg>Démarrer</button>
      <button v-if="cur.t.status==='echec'" class="btn primary" @click="act(cur, 'retry')">Relancer</button>
      <template v-if="cur.t.status==='revue' && br(cur) && br(cur).ms==='a-autoriser'"><button class="btn" @click="act(cur, 'rework')">Demander une reprise</button>
        <template v-if="canMerge(cur)"><button v-if="rf.id!==cur.id" class="btn" @click="rf.id = cur.id">Refuser la fusion</button><button v-else class="btn danger" @click="act(cur, 'refuse')">Confirmer le refus</button>
          <button class="btn primary" @click="act(cur, 'authorize')">Autoriser la fusion</button></template></template>
      <template v-else-if="cur.t.status==='revue' && br(cur) && br(cur).ms==='refusee'"><button class="btn" @click="act(cur, 'rework')">Demander une reprise</button><button v-if="canMerge(cur)" class="btn primary" @click="act(cur, 'merge')">Fusionner</button></template>
      <template v-else-if="cur.t.status==='revue'"><button class="btn" @click="act(cur, 'rework')">Demander une reprise</button><button class="btn primary" @click="act(cur, 'approve')" :disabled="!!cur.t.reviewOk && !(br(cur) && canMerge(cur))">{{ br(cur) && !br(cur).merged ? (canMerge(cur) ? 'Valider et fusionner' : (cur.t.reviewOk ? 'Revue validée' : 'Valider la revue')) : 'Valider la revue' }}</button></template>
      <button v-if="unmerged(cur) && canMerge(cur)" class="btn primary" @click="act(cur, 'merge')">Fusionner</button>
      <button v-if="running(cur)" class="btn danger" @click="act(cur, 'stop')">Arrêter</button>
      <button v-if="!['fait','annule','en-cours'].includes(cur.t.status) && !cur.t.direct && br(cur) && canMerge(cur)" class="btn" @click="act(cur, 'close')">Clore à la main</button>
      <button v-if="!['fait','annule'].includes(cur.t.status) && canCancel(cur)" class="btn danger" @click="act(cur, 'cancel')">Annuler la tâche</button>
    </template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- consommation ---------- */
const PRICE = { claude: 9, codex: 6, agy: 5, vibe: 2, ollama: 0 };   // $ par million de tokens, tarifs de démonstration
/* ---------- consommation en mode serveur (lot W8) ---------- */
app.component('srv-usage-view', {
  setup() {
    const PERIODS = { j: ['Aujourd’hui', 1], s: ['7 jours', 7], m: ['30 jours', 30] };
    const PROVS = ['claude', 'codex', 'agy', 'vibe', 'ollama'];
    const period = ref('s'), scope = ref(store.ui.usageScope === 'all' ? 'all' : 'projet');
    const me = computed(() => me_()), isAdmin = computed(() => me.value?.role === 'admin');
    const proj = computed(() => curProject());
    const data = ref(null), err = ref('');
    // Trente jours locaux d'un coup : la période se choisit ensuite sans requête.
    async function load() {
      try {
        const s = scope.value === 'all' ? 'all' : encodeURIComponent(curProjId() || '');
        data.value = await SRVX.api(`/usage/board?scope=${s}&days=30&tz=${new Date().getTimezoneOffset()}`); err.value = '';
      } catch (e) { err.value = e.message; }
    }
    load();
    watch(scope, v => { store.ui.usageScope = v; data.value = null; load(); });
    let soon = null;
    watch(() => SRV.usageTick, () => { clearTimeout(soon); soon = setTimeout(load, 1200); });
    const every = setInterval(load, 60_000);
    onBeforeUnmount(() => { clearInterval(every); clearTimeout(soon); });

    const days = computed(() => { const out = [], now = new Date(); for (let i = 29; i >= 0; i--) { const d = new Date(now); d.setDate(now.getDate() - i); d.setHours(0, 0, 0, 0); out.push({ k: dayKey(d), d }); } return out; });
    const keys = computed(() => new Set(days.value.slice(-PERIODS[period.value][1]).map(d => d.k)));
    const rows = computed(() => (data.value?.rows || []).filter(r => keys.value.has(r.k)));
    const human = computed(() => (data.value?.human || []).filter(h => keys.value.has(h.k)));
    // Lot indicateurs : saisie hors outil (manual) et attentes de décision sur la période.
    const manual = computed(() => (data.value?.manual || []).filter(h => keys.value.has(h.k)));
    const decisions = computed(() => (data.value?.decisions || []).filter(d => keys.value.has(d.k)));
    const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
    const totals = computed(() => {
      const r = rows.value, runs = sum(r, x => x.runs), input = sum(r, x => x.input), mine = r.filter(x => x.user === me.value?.id), myId = me.value?.id;
      const h = sum(human.value, x => x.ms), m = sum(manual.value, x => x.ms);
      return { t: sum(r, x => x.t), c: sum(r, x => x.c), ms: sum(r, x => x.ms), runs, unpriced: runs - sum(r, x => x.priced), flat: sum(r, x => x.flat || 0), cache: input ? sum(r, x => x.cached) / input : 0,
        h, review: sum(human.value.filter(x => x.kind === 'review'), x => x.ms), manual: m, human: h + m, mine: sum(mine, x => x.t),
        myH: sum(human.value.filter(x => x.user === myId), x => x.ms) + sum(manual.value.filter(x => x.user === myId), x => x.ms) };
    });
    // RG_26_09 : attente de décision moyenne, en tout et par type de demande.
    const WAIT_KINDS = { plan: 'plans', question: 'questions', revue: 'revues', fusion: 'fusions' };
    const waits = computed(() => {
      const d = decisions.value, n = sum(d, x => x.n), avg = list => { const k = sum(list, x => x.n); return k ? sum(list, x => x.wait_ms) / k : null; };
      return { n, avg: avg(d), by: Object.keys(WAIT_KINDS).map(k => ({ k, label: WAIT_KINDS[k], n: sum(d.filter(x => x.kind === k), x => x.n), avg: avg(d.filter(x => x.kind === k)) })).filter(x => x.n) };
    });
    // RG_26_08, RG_26_10, RG_26_11 : les lots de plan du périmètre, sur toute leur durée.
    const hours = h => (h == null ? '—' : (Math.round(h * 10) / 10).toString().replace('.', ',') + ' h');
    const pct = x => (x == null ? '—' : Math.round(x * 100) + ' %');
    const lots = computed(() => (data.value?.lots || []).map(l => ({ ...l,
      pname: store.projects.find(p => p.id === l.project)?.name || l.project,
      rate: l.started ? l.reworked / l.started : null })));
    const lever = l => (l.lever == null ? '—' : '×' + (l.lever >= 10 ? Math.round(l.lever) : l.lever.toFixed(1).replace('.', ',')));
    const leverTitle = l => (l.estimate_h == null ? 'Aucune tâche estimée : pas de levier.' : l.human_ms < 60000 ? 'Moins d’une minute de temps humain mesurée sur ce lot : levier non mesuré.'
      : `${hours(l.estimate_h)} estimées pour un humain ÷ ${fmtDur(l.human_ms)} de temps humain (estimation)`);
    // Saisie hors outil (RG_26_05, manual) : la sienne, sur les 90 derniers jours.
    const mine_ = ref([]), mOpen = ref(false), mErr = ref(''), mBusy = ref(false);
    const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const mf = reactive({ project: '', lot: '', day: localDay(), h: 0, min: 30, label: '' });
    const mProjects = computed(() => store.projects.filter(p => (data.value?.projects || []).includes(p.id)));
    const mLots = computed(() => (data.value?.lots || []).filter(l => l.project === mf.project));
    async function loadMine() { try { mine_.value = (await SRVX.api('/usage/manual')).entries; } catch (e) { /* la liste garde ce qu'elle a */ } }
    loadMine();
    function openManual() {
      const cp = curProjId();
      Object.assign(mf, { project: cp && mProjects.value.some(p => p.id === cp) ? cp : mProjects.value[0]?.id || '', lot: '', day: localDay(), h: 0, min: 30, label: '' });
      mErr.value = ''; mOpen.value = true;
    }
    watch(() => mf.project, () => { if (!mLots.value.some(l => l.id === mf.lot)) mf.lot = ''; });
    async function addManual() {
      mErr.value = ''; mBusy.value = true;
      try {
        await SRVX.api('/usage/manual', { body: { project_id: mf.project || null, lot_id: mf.lot || null, day: mf.day, minutes: (+mf.h || 0) * 60 + (+mf.min || 0), label: mf.label } });
        mOpen.value = false; toast('Temps hors outil ajouté.', 'good'); await Promise.all([loadMine(), load()]);
      } catch (e) { mErr.value = e.message; } finally { mBusy.value = false; }
    }
    async function removeManual(e) { if (await srvTry(() => SRVX.api(`/usage/manual/${e.id}`, { method: 'DELETE' }), 'Saisie retirée.')) await Promise.all([loadMine(), load()]); }
    const manualWhere = e => [store.projects.find(p => p.id === e.project_id)?.name || (e.project_id ? e.project_id : 'hors projet'), (data.value?.lots || []).find(l => l.id === e.lot_id)?.code].filter(Boolean).join(' · ');
    const dayLabel = d => new Date(d + 'T12:00:00').toLocaleDateString(loc.value, { weekday: 'short', day: 'numeric', month: 'short' });
    const perDay = computed(() => { const m = {}; for (const r of data.value?.rows || []) { const d = m[r.k] || (m[r.k] = {}); d[r.provider] = (d[r.provider] || 0) + r.t; } return m; });
    const dayTotal = k => Object.values(perDay.value[k] || {}).reduce((a, b) => a + b, 0);
    const dmax = computed(() => Math.max(1, ...days.value.map(d => dayTotal(d.k))));
    const provsUsed = computed(() => PROVS.filter(p => p !== 'ollama' || (data.value?.rows || []).some(r => r.provider === p)));
    const personas = computed(() => {
      // Les équipes des projets du périmètre, même sans exécution, et toute persona qui a travaillé.
      const ids = new Set((data.value?.projects || [curProjId()]).flatMap(id => teamOf(id).map(p => p.id)));
      for (const r of rows.value) ids.add(r.persona);
      const B = data.value?.budgets || {};
      return [...ids].map(id => {
        const p = P(id) || { id, prenom: id, role: '', engine: '', icon: 'robot', color: 'cyan' }, r = rows.value.filter(x => x.persona === id), b = B[id];
        return { p, t: sum(r, x => x.t), c: sum(r, x => x.c), ms: sum(r, x => x.ms), runs: sum(r, x => x.runs), priced: sum(r, x => x.priced), flat: sum(r, x => x.flat || 0), b, pct: b && (b.tokens_per_day || b.usd_equiv_per_day) ? Math.round(b.ratio * 100) : null };
      }).sort((a, b) => b.t - a.t || a.p.prenom.localeCompare(b.p.prenom));
    });
    const pmax = computed(() => Math.max(1, ...personas.value.map(x => x.t)));
    const group = (key, name) => {
      const m = new Map();
      for (const r of rows.value) { const k = r[key] ?? ''; const x = m.get(k) || { k, name: name(r[key]), t: 0, c: 0, ms: 0, runs: 0 }; x.t += r.t; x.c += r.c; x.ms += r.ms; x.runs += r.runs; m.set(k, x); }
      return [...m.values()].sort((a, b) => b.t - a.t);
    };
    const byMachine = computed(() => group('machine', id => SRV.machines.find(m => m.uuid === id)?.name || (id ? 'machine révoquée' : 'sans machine')));
    const byProject = computed(() => group('project', id => store.projects.find(p => p.id === id)?.name || 'hors projet'));
    // RG_28_04 : le détail par utilisateur est réservé aux admins ; les autres voient leur part et le total de l'équipe.
    const byUser = computed(() => {
      const ids = new Set([...rows.value.map(r => r.user), ...human.value.map(h => h.user), ...manual.value.map(h => h.user)].filter(Boolean));
      return [...ids].map(id => ({ u: store.users.find(u => u.id === id) || { id, name: id }, t: sum(rows.value.filter(r => r.user === id), x => x.t),
        h: sum(human.value.filter(x => x.user === id), x => x.ms) + sum(manual.value.filter(x => x.user === id), x => x.ms) })).sort((a, b) => b.t - a.t || b.h - a.h);
    });
    const loc = computed(() => LOCALE[me.value?.prefs?.lang] || 'fr-FR');
    const money = c => c.toFixed(c < 100 ? 2 : 0).replace('.', ',') + ' $';
    // Coût d'une ligne : connu, partiel, couvert par un abonnement (RG_26_04) ou sans prix.
    const costOf = x => (x.runs && !x.priced ? (x.flat === x.runs ? 'abonnement' : 'sans prix') : money(x.c) + (x.priced < x.runs ? ' (partiel)' : '') + (x.flat && x.priced ? ' équiv. API' : ''));
    // Court dans la carte ; le détail en infobulle.
    const costHelp = computed(() => {
      const t = totals.value, parts = [];
      if (t.flat) parts.push(`${t.flat} au forfait (abonnement)`);
      if (t.unpriced) parts.push(`${t.unpriced} sans prix`);
      return parts.length ? parts.join(' · ') + (t.unpriced ? ' : tarifs dans config/pricing.yaml' : '') : 'rapporté par le CLI, ou calculé d’après config/pricing.yaml';
    });
    const costTitle = 'Coût rapporté par le CLI, sinon calculé d’après config/pricing.yaml. Au forfait : le CLI déclare 0 $ parce qu’un abonnement couvre le modèle ; le vrai coût reste le forfait, et l’écran compte l’équivalent API si le modèle a un tarif. Sans prix : ni coût rapporté, ni tarif.';
    function csv() {
      const head = ['persona', 'role', 'moteur', 'tokens', 'cout_usd', 'temps_machine_s', 'executions', 'budget_jour_pct'];
      copy([head].concat(personas.value.map(x => [x.p.id, x.p.role, x.p.engine, x.t, x.c.toFixed(4), Math.round(x.ms / 1000), x.runs, x.pct ?? ''])).map(r => r.join(';')).join('\n'));
      // RG_11_03 : l'export est inscrit au journal d'audit.
      SRVX.api('/usage/export', { body: { scope: scope.value === 'all' ? 'all' : curProjId(), days: PERIODS[period.value][1], rows: personas.value.length } }).catch(() => {});
    }
    return { PERIODS, period, scope, proj, data, err, days, totals, perDay, dayTotal, dmax, provsUsed, personas, pmax, byMachine, byProject, byUser, isAdmin, me, loc, money, costOf, costHelp, costTitle, csv, fmtTok, fmtDur, ENGINES, store,
      waits, lots, lever, leverTitle, hours, pct, mine: mine_, mOpen, mErr, mBusy, mf, mProjects, mLots, openManual, addManual, removeManual, manualWhere, dayLabel, SVG };
  },
  template: `<div>
  <div class="between"><div><h1 class="h1">Consommation</h1><p class="sub">Tokens, équivalent coût et temps machine des exécutions ; temps humain actif mesuré par le cockpit.{{ scope==='all' ? ' Tous les projets que tu vois' + (data ? ' (' + data.projects.length + ')' : '') + '.' : proj ? ' Projet ' + proj.name + '.' : '' }}</p></div>
    <div class="row">
      <div class="seg" role="group" aria-label="Périmètre"><button :class="{on: scope==='projet'}" :aria-pressed="scope==='projet'" @click="scope='projet'">{{ proj ? proj.name : 'Ce projet' }}</button><button :class="{on: scope==='all'}" :aria-pressed="scope==='all'" @click="scope='all'">Tous les projets</button></div>
      <div class="seg" role="group" aria-label="Période"><button v-for="(v,k) in PERIODS" :key="k" :class="{on: period===k}" :aria-pressed="period===k" @click="period=k">{{ v[0] }}</button></div>
      <button class="btn" :disabled="!data" @click="csv">Copier en CSV</button></div></div>
  <div v-if="err" class="card pad srv-fb bad" role="alert" style="margin-bottom:16px">{{ err }}</div>
  <div class="stats s5">
    <div class="card stat"><small>Tokens · {{ PERIODS[period][0].toLowerCase() }}</small><b>{{ fmtTok(totals.t) }}</b><div class="help" style="margin:2px 0 0">dont les miens {{ fmtTok(totals.mine) }} · cache {{ Math.round(totals.cache * 100) }} %</div></div>
    <div class="card stat"><small>Équivalent coût</small><b>{{ money(totals.c) }}</b><div class="help" style="margin:2px 0 0" :title="costTitle">{{ costHelp }}</div></div>
    <div class="card stat"><small>Temps machine</small><b>{{ fmtDur(totals.ms) }}</b><div class="help" style="margin:2px 0 0">{{ totals.runs }} exécution{{ totals.runs > 1 ? 's' : '' }}</div></div>
    <div class="card stat"><small>Temps humain</small><b>{{ fmtDur(totals.human) }}</b>
      <div class="help" style="margin:2px 0 0" title="Actif : battements du cockpit, revue comprise. Hors outil : saisi à la main (réunion, essai sur banc).">actif {{ fmtDur(totals.h) }}, dont revue {{ fmtDur(totals.review) }} · hors outil {{ fmtDur(totals.manual) }}</div>
      <div class="help" style="margin:0">estimation · le mien {{ fmtDur(totals.myH) }}</div></div>
    <div class="card stat"><small>Attente de décision</small><b>{{ waits.avg == null ? '—' : fmtDur(waits.avg) }}</b>
      <div class="help" style="margin:2px 0 0">{{ waits.n ? 'moyenne sur ' + waits.n + ' décision' + (waits.n > 1 ? 's' : '') : 'aucune décision sur la période' }}</div>
      <div v-if="waits.by.length" class="help" style="margin:0">{{ waits.by.map(x => x.label + ' ' + fmtDur(x.avg)).join(' · ') }}</div></div>
  </div>
  <section class="card pad">
    <div class="between"><h2 class="h2">Tokens par jour et par moteur</h2><div class="row" style="gap:12px;font-size:12.5px"><span v-for="e in provsUsed" :key="e" class="prov" :class="e"><i></i>{{ ENGINES[e].label }}</span></div></div>
    <div class="dbars" role="img" :aria-label="'Tokens par jour sur 30 jours, la période ' + PERIODS[period][0] + ' en surbrillance'">
      <div v-for="(d,i) in days" :key="d.k" class="dcol" :class="{dim: i < days.length - PERIODS[period][1]}" :title="d.d.toLocaleDateString(loc, {weekday:'short', day:'numeric', month:'short'}) + ' : ' + fmtTok(dayTotal(d.k)) + ' tokens'">
        <i v-for="e in provsUsed" :key="e" :class="'pv-' + e" :style="{height: ((perDay[d.k]?.[e] || 0)/dmax*100) + '%'}"></i>
      </div>
    </div>
    <div class="dlab"><span>{{ days[0].d.toLocaleDateString(loc, {day:'numeric', month:'short'}) }}</span><span>{{ days[15].d.toLocaleDateString(loc, {day:'numeric', month:'short'}) }}</span><span>aujourd’hui</span></div>
    <p v-if="data && !data.rows.length" class="help" style="margin:8px 0 0">Aucune exécution terminée sur ces 30 jours.</p>
  </section>
  <section class="card lots-card" style="margin-top:16px">
    <div class="card-h"><h3>Par lot</h3><span class="help" style="margin:0">sur toute la durée du lot, toute l’équipe : la période ne s’applique pas</span></div>
    <div class="scroll"><table class="t stack lots-t" aria-label="Indicateurs par lot">
      <thead><tr><th>Lot</th><th>Tâches</th><th>Charge estimée</th><th>Temps humain</th><th title="Charge estimée pour un humain ÷ temps humain passé (RG_26_10)">Levier</th><th>Temps machine</th><th>Temps écoulé</th><th title="Tâches renvoyées par la revue ou relancées après un échec, sur les tâches lancées (RG_26_11)">Reprises</th><th>Attente de décision</th></tr></thead>
      <tbody>
        <tr v-for="l in lots" :key="l.id">
          <td class="lead"><b class="mono">{{ l.code }}</b> {{ l.title }}<div v-if="scope==='all'" class="help" style="margin:0">{{ l.pname }}</div></td>
          <td data-l="Tâches" class="mono">{{ l.done }} / {{ l.tasks }}</td>
          <td data-l="Charge estimée" class="mono" :title="l.estimated < l.tasks ? (l.tasks - l.estimated) + ' tâche(s) sans estimation' : null">{{ hours(l.estimate_h) }}</td>
          <td data-l="Temps humain" class="mono">{{ fmtDur(l.human_ms) }}<div v-if="l.review_ms || l.manual_ms" class="help" style="margin:0">{{ [l.review_ms ? 'revue ' + fmtDur(l.review_ms) : '', l.manual_ms ? 'hors outil ' + fmtDur(l.manual_ms) : ''].filter(Boolean).join(' · ') }}</div></td>
          <td data-l="Levier" class="mono" :title="leverTitle(l)"><b v-if="l.lever != null">{{ lever(l) }}</b><span v-else class="muted">—</span></td>
          <td data-l="Temps machine" class="mono">{{ fmtDur(l.machine_ms) }}</td>
          <td data-l="Temps écoulé" class="mono">{{ l.elapsed_ms == null ? '—' : fmtDur(l.elapsed_ms) }}<div v-if="l.open && l.elapsed_ms != null" class="help" style="margin:0">en cours</div></td>
          <td data-l="Reprises" class="mono" :title="l.reworks + ' renvoi(s) par la revue, ' + l.retries + ' relance(s)'"><span :style="{color: l.rate >= .5 ? 'var(--warn)' : null}">{{ pct(l.rate) }}</span><div class="help" style="margin:0">{{ l.reworked }} / {{ l.started }} tâche{{ l.started > 1 ? 's' : '' }}</div></td>
          <td data-l="Attente de décision" class="mono">{{ l.decisions ? fmtDur(l.wait_ms / l.decisions) : '—' }}<div v-if="l.decisions" class="help" style="margin:0">{{ l.decisions }} décision{{ l.decisions > 1 ? 's' : '' }}</div></td>
        </tr>
        <tr v-if="data && !lots.length"><td colspan="9" class="help">Aucun lot de plan récent ou en cours sur ce périmètre.</td></tr>
      </tbody>
    </table></div>
    <p class="help" style="margin:0;padding:10px 16px 14px">Levier : charge estimée par la cheffe de projet pour un humain, divisée par le temps humain passé sur le lot (actif quand une de ses tâches ou son plan est au premier plan, et hors outil). Une estimation, non mesurée sous une minute.</p>
  </section>
  <div class="cols2">
    <section class="card pad">
      <h2 class="h2">Par persona et budgets du jour</h2>
      <p class="help" style="margin:2px 0 0">Le budget du jour compte toutes les exécutions de la persona, tous projets confondus ; alerte à 80 %, exécutions coupées à 100 %.</p>
      <div class="plist">
        <div v-for="x in personas" :key="x.p.id" class="prow">
          <p-icon :p="x.p" :size="30"/>
          <div class="grow" style="min-width:0">
            <div class="between nw"><span><b>{{ x.p.prenom }}</b> <span v-if="x.p.engine" class="prov" :class="x.p.engine"><i></i></span></span><span class="mono t2" :title="x.flat ? 'Le modèle est couvert par un abonnement : le vrai coût reste le forfait.' : null">{{ fmtTok(x.t) }} · {{ costOf(x) }}</span></div>
            <div class="bar" style="margin:5px 0"><i :style="{width: (x.t/pmax*100) + '%'}"></i></div>
            <div class="between nw help" style="margin:0"><span>{{ fmtDur(x.ms) }} machine · {{ x.runs }} exécution{{ x.runs > 1 ? 's' : '' }}</span>
              <span v-if="x.pct === null">{{ x.b ? 'sans plafond' : '—' }}</span>
              <span v-else :style="{color: x.pct >= 100 ? 'var(--bad)' : x.pct >= 80 ? 'var(--warn)' : null}" :title="fmtTok(x.b.tokens) + ' tokens et ' + money(x.b.usd) + ' aujourd’hui'">budget du jour {{ x.pct }} %{{ x.pct >= 100 ? ' · coupé' : x.pct >= 80 ? ' · alerte' : '' }}</span></div>
          </div>
        </div>
      </div>
    </section>
    <div style="display:grid;gap:16px;align-content:start">
      <section class="card pad">
        <h2 class="h2">Par utilisateur</h2>
        <table v-if="isAdmin" class="t" style="margin-top:8px"><thead><tr><th>Utilisateur</th><th>Tokens</th><th>Humain actif</th></tr></thead>
          <tbody><tr v-for="x in byUser" :key="x.u.id"><td><div class="row nw" style="gap:8px"><user-av :u="x.u" sm/>{{ x.u.name }}</div></td><td class="mono">{{ fmtTok(x.t) }}</td><td class="mono">{{ fmtDur(x.h) }}</td></tr>
            <tr v-if="!byUser.length"><td colspan="3" class="help">Rien sur la période.</td></tr></tbody></table>
        <div v-else>
          <div class="row nw" style="gap:8px;margin-top:10px"><user-av :u="me" sm/><b>{{ me.name }}</b><span class="grow"></span><span class="mono">{{ fmtTok(totals.mine) }} · {{ fmtDur(totals.myH) }}</span></div>
          <p class="help">Le détail des autres utilisateurs est réservé aux admins ; les totaux de l’équipe sont en haut.</p>
        </div>
      </section>
      <section class="card pad">
        <div class="between nw"><h2 class="h2">Mon temps hors outil</h2><button class="btn sm" @click="openManual"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.plus"></svg>Ajouter</button></div>
        <p class="help" style="margin:2px 0 0">Réunion, essai sur banc, travail fait hors du cockpit : il compte dans le temps humain et dans le levier du lot.</p>
        <div v-for="e in mine.slice(0, 6)" :key="e.id" class="manual-row">
          <span class="mono t2">{{ dayLabel(e.day) }}</span><span class="grow"><b>{{ e.label }}</b><span class="help" style="margin:0;display:block">{{ manualWhere(e) }}</span></span>
          <span class="mono">{{ fmtDur(e.ms) }}</span><button class="btn sm ghost icon" :aria-label="'Retirer ' + e.label" title="Retirer" @click="removeManual(e)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.trash"></svg></button>
        </div>
        <p v-if="!mine.length" class="help" style="margin:10px 0 0">Rien de saisi sur les 90 derniers jours.</p>
        <p v-else-if="mine.length > 6" class="help" style="margin:8px 0 0">et {{ mine.length - 6 }} autre{{ mine.length > 7 ? 's' : '' }} sur les 90 derniers jours.</p>
      </section>
      <section v-if="scope==='all'" class="card pad">
        <h2 class="h2">Par projet</h2>
        <div v-for="x in byProject" :key="x.k" class="between nw" style="padding:8px 0;border-bottom:1px solid var(--border)"><b>{{ x.name }}</b><span class="mono t2">{{ fmtTok(x.t) }} · {{ money(x.c) }}</span></div>
        <p v-if="!byProject.length" class="help" style="margin:8px 0 0">Rien sur la période.</p>
      </section>
      <section class="card pad">
        <h2 class="h2">Par machine</h2>
        <div v-for="x in byMachine" :key="x.k" class="between nw" style="padding:8px 0;border-bottom:1px solid var(--border)"><span><b>{{ x.name }}</b> <span v-if="x.k" class="muted mono" style="font-size:11.5px">{{ x.k.slice(0,8) }}</span></span><span class="mono t2">{{ fmtTok(x.t) }} · {{ fmtDur(x.ms) }}</span></div>
        <p v-if="!byMachine.length" class="help" style="margin:8px 0 0">Rien sur la période.</p>
      </section>
    </div>
  </div>
  <modal-box v-if="mOpen" title="Ajouter du temps hors outil" @close="mOpen=false">
    <div class="form-grid" style="padding:0">
      <div class="span2"><label class="label" for="hm-l">Ce que c’était</label><input id="hm-l" class="input" v-model="mf.label" maxlength="120" list="hm-sugg" placeholder="Réunion, essai sur banc…">
        <datalist id="hm-sugg"><option value="Réunion"></option><option value="Essai sur banc"></option><option value="Relecture hors outil"></option></datalist></div>
      <div><label class="label" for="hm-d">Jour</label><input id="hm-d" class="input" type="date" v-model="mf.day"></div>
      <div><span class="label">Durée</span><div class="row nw" style="gap:6px"><input class="input" type="number" min="0" max="12" v-model="mf.h" aria-label="Heures" style="width:76px"><span class="t2">h</span><input class="input" type="number" min="0" max="59" step="5" v-model="mf.min" aria-label="Minutes" style="width:76px"><span class="t2">min</span></div></div>
      <div><label class="label" for="hm-p">Projet</label><select id="hm-p" class="input" v-model="mf.project"><option v-for="p in mProjects" :key="p.id" :value="p.id">{{ p.name }}</option><option value="">hors projet</option></select></div>
      <div><label class="label" for="hm-lot">Lot</label><select id="hm-lot" class="input" v-model="mf.lot" :disabled="!mf.project"><option value="">aucun lot</option><option v-for="l in mLots" :key="l.id" :value="l.id">{{ l.code }} · {{ l.title }}</option></select></div>
    </div>
    <p v-if="mErr" class="help" role="alert" style="margin:0;color:var(--bad)">{{ mErr }}</p>
    <p class="help" style="margin:0">De 1 minute à 12 heures, sur les 90 derniers jours. Toi seul vois et retires tes saisies ; les autres n’en voient que le total.</p>
    <template #foot><button class="btn ghost" @click="mOpen=false">Annuler</button><button class="btn primary" :disabled="mBusy || !mf.label.trim()" @click="addManual">Ajouter</button></template>
  </modal-box>
</div>`,
});

app.component('usage-view', {
  setup() {
    const period = ref('s');
    const me = computed(() => store.users.find(u => u.id === store.session));
    const isAdmin = computed(() => me.value.role === 'admin');
    const PERIODS = { j: ['Aujourd’hui', 1], s: ['7 jours', 7], m: ['30 jours', 30] };
    const users = computed(() => store.users.filter(u => u.status === 'actif'));
    const days = computed(() => {
      const now = new Date(), out = [], frac = Math.max(.4, (now.getHours() * 60 + now.getMinutes()) / 1440);
      const humans = Object.fromEntries(users.value.map(u => [u.id, Object.fromEntries(activityDays(u, 5).map(d => [d.k, d.h]))]));
      for (let i = 29; i >= 0; i--) {
        const d = new Date(now); d.setDate(now.getDate() - i); d.setHours(0, 0, 0, 0);
        const k = dayKey(d), we = (d.getDay() + 6) % 7 >= 5, day = { k, d, p: {}, u: {}, m: {}, h: {} };
        for (const p of teamOf()) {
          const r = rng('use' + curProjId() + k + p.id), w = (effIdx(p.effort) + 1) * (p.roleKey === 'developpeuse' ? 1.6 : 1);
          let t = r() < (we ? .2 : .85) ? Math.round(w * (40000 + r() * 160000)) : 0;
          if (i === 0) t = Math.round(t * frac);
          const real = i === 0 ? (store.usage.byPersona?.[p.id]?.tokens || 0) : 0;
          const tok = t + real, ms = Math.round(t / (900 + r() * 900) * 1000) + (i === 0 ? (store.usage.byPersona?.[p.id]?.machineMs || 0) : 0);
          day.p[p.id] = { t: tok, ms };
          const ms_ = machinesFor(p, null); const mach = ms_.length ? ms_[Math.floor(r() * ms_.length)] : store.machines[0];
          if (mach) { const x = day.m[mach.uuid] || (day.m[mach.uuid] = { t: 0, ms: 0 }); x.t += tok; x.ms += ms; }
          const us = users.value; const uw = us.map((u, j) => (u.role === 'admin' ? 2 : 1) / (j + 1)); let pick = r() * uw.reduce((a, b) => a + b, 0), who = us[0];
          for (let j = 0; j < us.length; j++) { pick -= uw[j]; if (pick <= 0) { who = us[j]; break; } }
          if (who) day.u[who.id] = (day.u[who.id] || 0) + tok;
        }
        for (const u of users.value) day.h[u.id] = humans[u.id]?.[k] || 0;
        if (i === 0) for (const u of users.value) { const b = store.usage.byUser[u.id]; if (b) day.h[u.id] += b.humanMs || 0; }
        out.push(day);
      }
      return out;
    });
    const range = computed(() => days.value.slice(-PERIODS[period.value][1]));
    const sumBy = (f) => range.value.reduce((a, d) => a + f(d), 0);
    const cost = (pid, t) => t / 1e6 * (PRICE[P(pid)?.engine] ?? 6);
    const totals = computed(() => {
      const t = sumBy(d => Object.values(d.p).reduce((a, x) => a + x.t, 0));
      const c = sumBy(d => Object.entries(d.p).reduce((a, [pid, x]) => a + cost(pid, x.t), 0));
      const ms = sumBy(d => Object.values(d.p).reduce((a, x) => a + x.ms, 0));
      const h = sumBy(d => Object.values(d.h).reduce((a, x) => a + x, 0));
      const mine = sumBy(d => d.u[store.session] || 0);
      return { t, c, ms, h, mine };
    });
    const byProvider = d => { const o = { claude: 0, codex: 0, agy: 0, vibe: 0 }; for (const [pid, x] of Object.entries(d.p)) { const e = P(pid)?.engine; if (e in o) o[e] += x.t; } return o; };
    const dmax = computed(() => Math.max(1, ...days.value.map(d => Object.values(d.p).reduce((a, x) => a + x.t, 0))));
    const personas = computed(() => teamOf().map(p => { const t = sumBy(d => d.p[p.id]?.t || 0), ms = sumBy(d => d.p[p.id]?.ms || 0), today = days.value[days.value.length - 1].p[p.id]?.t || 0;
      return { p, t, ms, c: cost(p.id, t), today, pct: Math.round(today / p.budget.tok * 100) }; }).sort((a, b) => b.t - a.t));
    const pmax = computed(() => Math.max(1, ...personas.value.map(x => x.t)));
    const byUser = computed(() => users.value.map(u => ({ u, t: sumBy(d => d.u[u.id] || 0), h: sumBy(d => d.h[u.id] || 0) })).sort((a, b) => b.t - a.t));
    const byMachine = computed(() => store.machines.map(m => ({ m, t: sumBy(d => d.m[m.uuid]?.t || 0), ms: sumBy(d => d.m[m.uuid]?.ms || 0) })).sort((a, b) => b.t - a.t));
    const loc = computed(() => LOCALE[me.value.prefs.lang] || 'fr-FR');
    function csv() {
      const rows = [['persona', 'role', 'moteur', 'tokens', 'cout_usd', 'temps_machine_s', 'budget_jour_pct']].concat(personas.value.map(x => [x.p.id, x.p.role, x.p.engine, x.t, x.c.toFixed(2), Math.round(x.ms / 1000), x.pct]));
      copy(rows.map(r => r.join(';')).join('\n'));
    }
    return { period, PERIODS, isAdmin, days, range, totals, byProvider, dmax, personas, pmax, byUser, byMachine, loc, csv, fmtTok, fmtDur, ENGINES, store, me };
  },
  template: `<div>
  <div class="between"><div><h1 class="h1">Consommation</h1><p class="sub">Tokens, temps machine et temps humain de l’équipe. Historique simulé pour la démo, aujourd’hui réel en plus.</p></div>
    <div class="row"><div class="seg" role="group" aria-label="Période"><button v-for="(v,k) in PERIODS" :key="k" :class="{on: period===k}" @click="period=k">{{ v[0] }}</button></div><button class="btn" @click="csv">Copier en CSV</button></div></div>
  <div class="stats">
    <div class="card stat"><small>Tokens · {{ PERIODS[period][0].toLowerCase() }}</small><b>{{ fmtTok(totals.t) }}</b><div class="help" style="margin:2px 0 0">dont les miens {{ fmtTok(totals.mine) }}</div></div>
    <div class="card stat"><small>Équivalent coût</small><b>{{ totals.c.toFixed(totals.c < 100 ? 2 : 0).replace('.', ',') }} $</b><div class="help" style="margin:2px 0 0">tarifs de démonstration</div></div>
    <div class="card stat"><small>Temps machine</small><b>{{ fmtDur(totals.ms) }}</b></div>
    <div class="card stat"><small>Temps humain</small><b>{{ fmtDur(totals.h) }}</b><div class="help" style="margin:2px 0 0">saisie, revue et décisions</div></div>
  </div>
  <section class="card pad">
    <div class="between"><h2 class="h2">Tokens par jour et par fournisseur</h2><div class="row" style="gap:12px;font-size:12.5px"><span class="prov claude"><i></i>Claude</span><span class="prov codex"><i></i>Codex</span><span class="prov agy"><i></i>Antigravity</span><span class="prov vibe"><i></i>Mistral Vibe</span></div></div>
    <div class="dbars" role="img" :aria-label="'Tokens par jour sur 30 jours, la période ' + PERIODS[period][0] + ' en surbrillance'">
      <div v-for="(d,i) in days" :key="d.k" class="dcol" :class="{dim: i < days.length - PERIODS[period][1]}" :title="d.d.toLocaleDateString(loc, {weekday:'short', day:'numeric', month:'short'}) + ' : ' + fmtTok(Object.values(d.p).reduce((a,x)=>a+x.t,0)) + ' tokens'">
        <i v-for="(v,e) in byProvider(d)" :key="e" :class="'pv-' + e" :style="{height: (v/dmax*100) + '%'}"></i>
      </div>
    </div>
    <div class="dlab"><span>{{ days[0].d.toLocaleDateString(loc, {day:'numeric', month:'short'}) }}</span><span>{{ days[15].d.toLocaleDateString(loc, {day:'numeric', month:'short'}) }}</span><span>aujourd’hui</span></div>
  </section>
  <div class="cols2">
    <section class="card pad">
      <h2 class="h2">Par persona et budgets du jour</h2>
      <div class="plist">
        <div v-for="x in personas" :key="x.p.id" class="prow">
          <p-icon :p="x.p" :size="30"/>
          <div class="grow" style="min-width:0">
            <div class="between nw"><span><b>{{ x.p.prenom }}</b> <span class="prov" :class="x.p.engine"><i></i></span></span><span class="mono t2">{{ fmtTok(x.t) }} · {{ x.c.toFixed(2).replace('.', ',') }} $</span></div>
            <div class="bar" style="margin:5px 0"><i :style="{width: (x.t/pmax*100) + '%'}"></i></div>
            <div class="between nw help" style="margin:0"><span>{{ fmtDur(x.ms) }} machine</span><span :style="{color: x.pct >= 100 ? 'var(--bad)' : x.pct >= 80 ? 'var(--warn)' : null}">budget du jour {{ x.pct }} %{{ x.pct >= 100 ? ' · coupé' : x.pct >= 80 ? ' · alerte' : '' }}</span></div>
          </div>
        </div>
      </div>
    </section>
    <div style="display:grid;gap:16px;align-content:start">
      <section class="card pad">
        <h2 class="h2">Par utilisateur</h2>
        <table v-if="isAdmin" class="t" style="margin-top:8px"><thead><tr><th>Utilisateur</th><th>Tokens</th><th>Humain</th></tr></thead>
          <tbody><tr v-for="x in byUser" :key="x.u.id"><td><div class="row nw" style="gap:8px"><user-av :u="x.u" sm/>{{ x.u.name }}</div></td><td class="mono">{{ fmtTok(x.t) }}</td><td class="mono">{{ fmtDur(x.h) }}</td></tr></tbody></table>
        <div v-else>
          <div class="row nw" style="gap:8px;margin-top:10px"><user-av :u="me" sm/><b>{{ me.name }}</b><span class="grow"></span><span class="mono">{{ fmtTok(totals.mine) }}</span></div>
          <p class="help">Le détail des autres utilisateurs est réservé aux admins.</p>
        </div>
      </section>
      <section class="card pad">
        <h2 class="h2">Par machine</h2>
        <div v-for="x in byMachine" :key="x.m.uuid" class="between nw" style="padding:8px 0;border-bottom:1px solid var(--border)"><span><b>{{ x.m.name }}</b> <span class="muted mono" style="font-size:11.5px">{{ x.m.uuid.slice(0,8) }}</span></span><span class="mono t2">{{ fmtTok(x.t) }} · {{ fmtDur(x.ms) }}</span></div>
      </section>
    </div>
  </div>
</div>`,
});

/* ---------- releases des runners ---------- */
function semver(v) { const m = String(v).match(/^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/); return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]] : null; }
function semverGt(a, b) { const x = semver(a), y = semver(b); if (!x || !y) return false; for (let i = 0; i < 4; i++) { if (x[i] !== y[i]) return x[i] > y[i]; } return false; }
/* ---------- releases des runners en mode serveur (lots S5 et W9) ---------- */
/** Comparaison de versions 1.2.3 et 1.2.3-rc.4 : une finale passe après ses rc. */
function verCmp(a, b) {
  const p = v => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(v || ''); return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]] : null; };
  const x = p(a), y = p(b);
  if (!x || !y) return String(a || '').localeCompare(String(b || ''));
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
const UPDATE_PHASE = { offered: 'proposée', draining: 'drain', downloading: 'téléchargement', installing: 'bascule', rollback: 'retour arrière' };

app.component('srv-releases-view', {
  setup() {
    const R = ref(null), err = ref(''), open = ref(null), menu = ref(null), modal = ref(false), dialog = ref(null);
    const nf = reactive({ version: '', channel: 'canary', notes: '' }), nerr = ref(''), busy = ref(false);
    async function load() { try { R.value = await SRVX.api('/releases'); err.value = ''; } catch (e) { err.value = e.message; } }
    load();
    watch(() => SRV.releasesTick, load);
    const now = ref(Date.now());
    const clockT = setInterval(() => (now.value = Date.now()), 15_000);
    onBeforeUnmount(() => clearInterval(clockT));
    // Version visée par une machine : son épinglage, sinon son canal (une canary prend la stable si elle est plus récente).
    function desired(m) {
      const ch = R.value?.channels || {};
      if (m.pinned_version && R.value?.releases.some(r => r.version === m.pinned_version && r.status !== 'retiree')) return m.pinned_version;
      if (m.channel === 'canary' && ch.canary) return ch.stable && verCmp(ch.stable, ch.canary) > 0 ? ch.stable : ch.canary;
      return ch.stable || null;
    }
    const updating = m => !!m.update && ['offered', 'draining', 'downloading', 'installing', 'rollback'].includes(m.update.phase);
    // RG_15_23, RG_15_24 : état écrit à côté de sa couleur.
    function state(m) {
      if (updating(m)) return [m.update.phase === 'rollback' ? 'retour arrière…' : `mise à jour · ${UPDATE_PHASE[m.update.phase]}`, 'warn'];
      if (!m.online) return ['hors ligne', 'off'];
      if (m.update?.phase === 'failed' && m.update.version === desired(m)) return ['échec', 'bad'];
      if (m.update?.phase === 'probation' && m.update.until > now.value) return ['probatoire', 'good'];
      const d = desired(m);
      if (d && m.version !== d) return [m.blocked_version === d ? `revenue, ${d} écartée` : 'en retard', 'warn'];
      return ['à jour', 'good'];
    }
    const chan = ch => {
      const ms = SRV.machines.filter(m => m.channel === ch && !m.pinned_version);
      return { total: ms.length, ok: ms.filter(m => m.version === desired(m)).length };
    };
    function chanInfo(ch) {
      const v = R.value?.channels[ch], r = R.value?.releases.find(x => x.version === v);
      if (!r) return ch === 'canary' ? 'Les machines en canary reçoivent les nouvelles versions en premier, avant leur promotion en stable.' : 'Aucune version : publie la première depuis une étiquette runner-v<version>.';
      return `Publiée le ${fmtDate(r.promoted_at || r.created_at)}${r.notes ? ' · ' + r.notes : ''}`;
    }
    const canPromote = computed(() => { const c = R.value?.channels; return !!c?.canary && !/-rc\.\d+$/.test(c.canary) && (!c.stable || verCmp(c.canary, c.stable) > 0); });
    const promoteTitle = computed(() => { const c = R.value?.channels; return c?.canary && /-rc\.\d+$/.test(c.canary) ? 'Une rc ne part pas en stable : publie la version finale, signée par la CI sous son numéro.' : null; });
    async function setPolicy(patch) { const r = await srvTry(() => SRVX.api('/releases/policy', { method: 'PATCH', body: patch })); if (r) R.value.policy = r.policy; }
    async function deploy(ch) {
      const r = await srvTry(() => SRVX.api(`/releases/channels/${ch}/deploy`, { body: {} }));
      if (r) toast(r.offered ? `Mise à jour proposée à ${r.offered} machine${r.offered > 1 ? 's' : ''} du canal ${ch}, avec drain${R.value.policy.drain ? '' : ' sans attente'}.` : 'Aucune machine du canal ne peut être mise à jour maintenant (hors ligne, déjà en cours ou runner trop ancien).', r.offered ? 'good' : 'warn');
    }
    function promote() {
      const v = R.value.channels.canary;
      dialog.value = { title: `Promouvoir ${v} en stable`, text: `${v} devient la version stable, avec les mêmes binaires signés. Les machines du canal stable la reçoivent selon la politique de mise à jour (${({ immediat: 'tout de suite', creuses: 'en heures creuses', manuel: 'à la main' })[R.value.policy.auto ? R.value.policy.window : 'manuel']}), avec drain et période probatoire.`, ok: 'Promouvoir',
        run: async () => { if (await srvTry(() => SRVX.api('/releases/promote', { body: {} }), `${v} est la nouvelle version stable.`)) load(); } };
    }
    function yank(r) {
      menu.value = null;
      const ch = R.value.channels, current = ch.stable === r.version || ch.canary === r.version, on = SRV.machines.filter(m => m.version === r.version).length;
      dialog.value = { title: `Retirer ${r.version}`, text: `${r.version} n’est plus proposée.${current ? ` Son canal revient à la version précédente ; ${on ? `les ${on} machine${on > 1 ? 's' : ''} qui l’ont reviennent à leur version gardée (runner.prev), ou reçoivent la version du canal.` : 'aucune machine ne l’a.'}` : ''}`, ok: 'Retirer', danger: true,
        run: async () => { if (await srvTry(() => SRVX.api(`/releases/${encodeURIComponent(r.version)}/yank`, { body: {} }), `${r.version} retirée.`)) load(); } };
    }
    async function publish() {
      nerr.value = ''; busy.value = true;
      try {
        const r = await SRVX.api('/releases', { body: { version: nf.version.trim(), channel: nf.channel, notes: nf.notes } });
        modal.value = false; Object.assign(nf, { version: '', notes: '' }); await load();
        toast(`Runner ${r.release.version} publié en ${r.release.channel} : signature vérifiée, ${r.release.targets.length} cibles.`, 'good');
      } catch (e) { nerr.value = e.message; } finally { busy.value = false; }
    }
    async function setMachine(m, patch) { const r = await srvTry(() => SRVX.api(`/machines/${m.uuid}/release`, { method: 'PATCH', body: patch })); if (r) srvUpsert(SRV.machines, r.machine, 'uuid'); }
    async function updateNow(m) { const r = await srvTry(() => SRVX.api(`/machines/${m.uuid}/update`, { body: {} }), `${m.name} : mise à jour vers ${desired(m)} proposée.`); if (r) srvUpsert(SRV.machines, r.machine, 'uuid'); }
    function rollback(m) {
      dialog.value = { title: `Revenir en ${m.prev_version}`, text: `${m.name} termine ses exécutions, reprend la version gardée (runner.prev) et redémarre. Elle ne repartira pas d’office en ${m.version}.`, ok: `Revenir en ${m.prev_version}`, danger: true,
        run: async () => { const r = await srvTry(() => SRVX.api(`/machines/${m.uuid}/rollback`, { body: {} }), `${m.name} revient en ${m.prev_version}.`); if (r) srvUpsert(SRV.machines, r.machine, 'uuid'); } };
    }
    const fmtDate = t => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    const mo = n => (n / 1048576).toFixed(1).replace('.', ',') + ' Mo';
    return { SRV, R, err, open, menu, modal, dialog, nf, nerr, busy, desired, updating, state, chan, chanInfo, canPromote, promoteTitle, setPolicy, deploy, promote, yank, publish, setMachine, updateNow, rollback, fmtDate, mo, TARGET_OS, SVG, copy, relTime };
  },
  template: `<div @click="menu=null">
  <div class="between"><div><h1 class="h1">Releases des runners</h1><p class="sub">Binaires Rust signés ed25519, un par système et par architecture, publiés par la CI sur GitHub. Le cockpit vérifie leur signature, les déploie selon la politique de mise à jour et peut revenir en arrière.</p></div>
    <button class="btn primary" @click.stop="modal=true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.up"></svg>Publier une version</button></div>
  <div v-if="err" class="card pad srv-fb bad" role="alert">{{ err }}</div>
  <div v-if="R && !R.keys" class="card pad srv-fb warn" role="status" style="margin-top:8px"><b>Aucune clé publique de release.</b> Ajoute-la dans pack/config/runner-release-keys.txt (docs/runner-releases.md) : sans elle, le cockpit refuse toute publication et les runners toute mise à jour.</div>
  <template v-if="R">
  <div class="chans">
    <div v-for="ch in ['stable','canary']" :key="ch" class="card pad chan">
      <div class="between nw"><span class="label" style="margin:0">Canal {{ ch }}</span><span v-if="chan(ch).total" class="badge" :class="chan(ch).ok===chan(ch).total ? 'good' : 'warn'">{{ chan(ch).ok }} / {{ chan(ch).total }} à jour</span><span v-else class="badge off">aucune machine</span></div>
      <b class="mono" style="font-size:26px">{{ R.channels[ch] || '—' }}</b>
      <p class="help" style="margin:0">{{ chanInfo(ch) }}</p>
      <div class="bar"><i :style="{width: (chan(ch).total ? chan(ch).ok/chan(ch).total*100 : 100) + '%'}"></i></div>
      <div class="row" style="gap:8px">
        <button v-if="ch==='canary'" class="btn sm" :disabled="!canPromote" :title="promoteTitle" @click="promote">Promouvoir en stable</button>
        <button class="btn sm ghost" :disabled="!R.channels[ch] || chan(ch).ok===chan(ch).total" @click="deploy(ch)">Déployer maintenant</button>
      </div>
    </div>
    <div class="card pad chan">
      <span class="label" style="margin:0">Politique de mise à jour</span>
      <label class="between nw"><span class="t2">Mises à jour automatiques</span><button class="toggle" :class="{on: R.policy.auto}" :aria-pressed="R.policy.auto" aria-label="Mises à jour automatiques" @click="setPolicy({auto: !R.policy.auto})"></button></label>
      <div class="seg" role="group" aria-label="Fenêtre de mise à jour" style="display:flex"><button v-for="[k,l] in [['immediat','Immédiate'],['creuses','Heures creuses'],['manuel','Manuelle']]" :key="k" style="flex:1;justify-content:center" :class="{on: R.policy.window===k}" :aria-pressed="R.policy.window===k" :disabled="!R.policy.auto && k!=='manuel'" @click="setPolicy({window: k})">{{ l }}</button></div>
      <label class="between nw"><span class="t2">Drain avant bascule</span><button class="toggle" :class="{on: R.policy.drain}" :aria-pressed="R.policy.drain" aria-label="Drain avant bascule" @click="setPolicy({drain: !R.policy.drain})"></button></label>
      <label class="between nw"><span class="t2">Période probatoire</span><select class="input" style="width:auto;min-height:34px;font-size:14px" :value="R.policy.probation_min" aria-label="Période probatoire" @change="setPolicy({probation_min: +$event.target.value})"><option :value="5">5 min</option><option :value="10">10 min</option><option :value="30">30 min</option></select></label>
      <p class="help" style="margin:0">Heures creuses : 22 h – 6 h, heure du serveur. Drain : 30 min au plus, puis les exécutions restantes s’arrêtent proprement.</p>
    </div>
  </div>
  <section class="card" style="margin-top:16px">
    <div class="card-h"><h3>Versions publiées</h3></div>
    <div class="scroll"><table class="t stack">
      <thead><tr><th>Version</th><th>Canal</th><th>Date</th><th>État</th><th>Notes</th><th>Cibles</th><th>Machines</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody>
        <template v-for="r in R.releases" :key="r.version">
          <tr>
            <td class="lead"><b class="mono">{{ r.version }}</b></td>
            <td><span class="badge" :class="r.channel==='stable' ? 'good' : 'warn'">{{ r.channel }}</span></td>
            <td class="mono t2">{{ fmtDate(r.created_at) }}</td>
            <td><span class="badge" :class="{good: r.status==='active', bad: r.status==='retiree', off: r.status==='remplacee'}">{{ {active:'active', remplacee:'remplacée', retiree:'retirée'}[r.status] }}</span></td>
            <td class="t2" style="font-size:13px;max-width:340px">{{ r.notes || '—' }}</td>
            <td><button class="chip" @click="open = open===r.version ? null : r.version" :aria-expanded="open===r.version"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.shield"></svg>{{ r.targets.length }} cibles signées</button></td>
            <td class="mono">{{ SRV.machines.filter(m => m.version === r.version).length }}</td>
            <td @click.stop><div class="menu-wrap"><button class="btn sm icon ghost" :aria-label="'Actions pour ' + r.version" @click="menu = menu===r.version ? null : r.version"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
              <div v-if="menu===r.version" class="menu" role="menu"><button role="menuitem" @click="open=r.version; menu=null">Voir les cibles</button><button v-if="r.status!=='retiree'" role="menuitem" style="color:var(--bad)" @click="yank(r)">Retirer la version</button><div v-else class="mi muted">Version retirée</div></div></div></td>
          </tr>
          <tr v-if="open===r.version" class="sub-row"><td colspan="8">
            <div class="targets"><div v-for="t in r.targets" :key="t.target" class="target"><b>{{ TARGET_OS[t.target] || t.target }}</b><span class="mono muted">{{ t.target }}</span><span class="mono t2">{{ mo(t.size) }} · sha256 {{ t.sha256.slice(0, 12) }}…</span><span class="good" style="font-size:12.5px">✓ manifeste signé ed25519, vérifié</span></div></div>
            <p class="help" style="margin:8px 0 0">Protocole {{ r.protocol }}. Chaque runner revérifie la signature avec ses propres clés et l’empreinte du binaire avant de l’installer.</p>
          </td></tr>
        </template>
        <tr v-if="!R.releases.length"><td colspan="8" class="help">Aucune version publiée : pousse une étiquette runner-v&lt;version&gt;, puis publie-la ici.</td></tr>
      </tbody>
    </table></div>
  </section>
  <section class="card" style="margin-top:16px">
    <div class="card-h"><h3>Déploiement par machine</h3></div>
    <div class="scroll"><table class="t stack">
      <thead><tr><th>Machine</th><th>Canal</th><th>Version</th><th>Cible</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody><tr v-for="m in SRV.machines" :key="m.uuid">
        <td class="lead"><b>{{ m.name }}</b> <span class="muted mono" style="font-size:11.5px">{{ m.uuid.slice(0,8) }}</span></td>
        <td><div class="row nw" style="gap:6px">
          <select class="input" style="width:auto;min-height:32px;font-size:14px" :value="m.channel" :aria-label="'Canal de ' + m.name" @change="setMachine(m, {channel: $event.target.value})"><option value="stable">stable</option><option value="canary">canary</option></select>
          <select class="input" style="width:auto;min-height:32px;font-size:14px" :value="m.pinned_version || ''" :aria-label="'Version épinglée de ' + m.name" @change="setMachine(m, {pinned_version: $event.target.value || null})"><option value="">suit le canal</option><option v-for="r in R.releases.filter(x => x.status !== 'retiree')" :key="r.version" :value="r.version">épinglée en {{ r.version }}</option></select></div></td>
        <td class="mono">{{ m.version || '—' }}<span v-if="desired(m) && m.version!==desired(m)" class="muted"> → {{ desired(m) }}</span>
          <div v-if="m.protocol && m.protocol < 3" class="help" style="margin:2px 0 0">runner trop ancien pour se mettre à jour seul : à réinstaller à la main une fois</div>
          <div v-else-if="m.online && !m.updates" class="help" style="margin:2px 0 0">runner sans clé de release : mise à jour à la main</div></td>
        <td class="mono muted" style="font-size:12px">{{ m.target || '—' }}</td>
        <td><span class="badge" :class="state(m)[1]"><span class="dot"></span>{{ state(m)[0] }}</span>
          <div v-if="m.update && m.update.error && ['failed','rolled_back'].includes(m.update.phase)" class="help" style="margin:3px 0 0;max-width:280px">{{ m.update.error }}</div>
          <div v-else-if="m.update && m.update.phase==='probation' && m.update.until > Date.now()" class="help" style="margin:3px 0 0">jusqu’à {{ new Date(m.update.until).toLocaleTimeString('fr-FR', {hour:'2-digit', minute:'2-digit'}) }}</div></td>
        <td><div class="row nw" style="gap:6px">
          <button v-if="desired(m) && m.version!==desired(m)" class="btn sm" :disabled="!m.online || updating(m)" @click="updateNow(m)">Mettre à jour</button>
          <button v-if="m.prev_version" class="btn sm ghost" :disabled="!m.online || updating(m)" @click="rollback(m)">Revenir en {{ m.prev_version }}</button></div></td>
      </tr>
      <tr v-if="!SRV.machines.length"><td colspan="6" class="help">Aucune machine enrôlée.</td></tr></tbody>
    </table></div>
  </section>
  </template>
  <modal-box v-if="modal" title="Publier une version du runner" @close="modal=false">
    <div class="form-grid" style="padding:0">
      <div><label class="label" for="rl-v">Version</label><input id="rl-v" class="input mono" v-model="nf.version" placeholder="0.5.0-rc.1"></div>
      <div><label class="label" for="rl-c">Canal</label><select id="rl-c" class="input" v-model="nf.channel"><option value="canary">canary</option><option value="stable">stable</option></select></div>
      <div class="span2"><label class="label" for="rl-n">Notes de version</label><textarea id="rl-n" class="input" rows="3" v-model="nf.notes" placeholder="Ce qui change pour les machines"></textarea></div>
    </div>
    <p class="help" style="margin:0">Le cockpit télécharge le manifeste signé de la release runner-v{{ nf.version || '<version>' }} ({{ R ? R.releases_url : '' }}) et vérifie sa signature avec les clés du pack ; les six cibles doivent y être. Les machines la reçoivent selon la politique de mise à jour.</p>
    <div v-if="nerr" class="err" role="alert" style="margin:0">{{ nerr }}</div>
    <template #foot><button class="btn ghost" @click="modal=false">Annuler</button><button class="btn primary" :disabled="busy || !nf.version.trim()" @click="publish">{{ busy ? 'Vérification…' : 'Publier' }}</button></template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- mode serveur : journal d'audit (RG_28_10, admins) ---------- */
/** Libellé et ton de chaque action inscrite ; le ton n'est jamais seul, le libellé l'accompagne toujours. */
const AUDIT_ACTIONS = {
  'compte.premier_admin': ['Premier admin', 'good'], 'compte.cree': ['Compte créé', 'good'], 'compte.modifie': ['Compte modifié', 'warn'],
  'compte.sessions_fermees': ['Sessions fermées', 'warn'], 'compte.lien_reinit': ['Lien de réinitialisation', 'warn'],
  'compte.2fa_active': ['Second facteur activé', 'good'], 'compte.2fa_desactive': ['Second facteur désactivé', 'bad'],
  'compte.2fa_codes': ['Codes de secours régénérés', 'warn'], 'compte.2fa_reinit': ['Second facteur retiré', 'bad'],
  'compte.2fa_secours': ['Connexion par code de secours', 'warn'], 'compte.sso_lie': ['Google ou GitHub lié', 'warn'],
  'compte.mdp_reinitialise': ['Mot de passe réinitialisé', 'warn'], 'compte.mdp_change': ['Mot de passe changé', ''], 'profil.modifie': ['Profil modifié', ''],
  'invitation.creee': ['Invitation créée', 'good'], 'invitation.renouvelee': ['Invitation relancée', ''], 'invitation.revoquee': ['Invitation révoquée', 'bad'],
  'invitation.acceptee': ['Invitation acceptée', 'good'],
  'persona.creee': ['Persona créée', 'good'], 'persona.modifiee': ['Persona modifiée', 'warn'], 'persona.archivee': ['Persona archivée', 'bad'],
  'persona.restauree': ['Persona restaurée', 'good'], 'personas.exportees': ['Personas exportées', ''], 'personas.importees': ['Personas importées', 'warn'],
  'personas.par_defaut': ['Configuration par défaut', 'warn'], 'reglages.modifies': ['Réglages modifiés', 'warn'], 'reglages.sso': ['Connexion et SSO réglés', 'warn'],
  'reglages.sso_teste': ['Connexion SSO testée', ''],
  'machine.code_enrolement': ['Code d’enrôlement', ''], 'machine.modifiee': ['Machine modifiée', 'warn'], 'machine.revoquee': ['Machine révoquée', 'bad'],
  'machine.canal': ['Canal de la machine', 'warn'], 'machine.mise_a_jour': ['Mise à jour lancée', ''], 'machine.retour_arriere': ['Retour arrière', 'bad'],
  'projet.cree': ['Projet créé', 'good'], 'projet.depot-initialise': ['Dépôt initialisé', 'good'], 'projet.depot-relance': ['Premier commit relancé', 'warn'], 'projet.depot-garde': ['Dépôt gardé tel quel', 'warn'], 'projet.modifie': ['Projet modifié', 'warn'], 'projet.archive': ['Projet archivé', 'bad'],
  'projet.restaure': ['Projet restauré', 'good'], 'projet.supprime': ['Projet supprimé', 'bad'],
  'release.publiee': ['Version publiée', 'good'], 'release.promue': ['Version promue', 'good'], 'release.retiree': ['Version retirée', 'bad'],
  'release.politique': ['Politique de mise à jour', 'warn'], 'release.deploiement': ['Déploiement lancé', ''],
  'fil.consulte': ['Fil privé consulté', 'warn'], 'consommation.exportee': ['Consommation exportée', ''], 'tache.fusionnee': ['Branche fusionnée', 'good'], 'tache.fusion-refusee': ['Fusion refusée', 'warn'],
  'prompt.valide': ['Prompt validé', 'good'], 'prompt.refuse': ['Prompt refusé', 'warn'], 'prompt.retabli': ['Prompt rétabli', 'warn'],
};
const AUDIT_FAMILIES = [['', 'Toutes les actions'], ['compte.', 'Comptes'], ['invitation.', 'Invitations'], ['profil.', 'Profils'], ['persona.', 'Personas'], ['personas.', 'Personas : import, export'], ['prompt.', 'Prompts'],
  ['projet.', 'Projets'], ['tache.', 'Fusions'], ['machine.', 'Machines'], ['release.', 'Releases'], ['reglages.', 'Réglages'], ['fil.', 'Fils privés lus'], ['consommation.', 'Consommation']];
const AUDIT_FIELDS = { name: 'nom', role: 'rôle', status: 'état', email: 'e-mail', members: 'membres', supervisor: 'superviseur', repo_url: 'dépôt', main_branch: 'branche principale', launch_mode: 'lancement des tâches',
  slots: 'emplacements', reserved: 'réservée', labels: 'étiquettes', channel: 'canal', pinned_version: 'version épinglée', owner: 'compte', user_enroll: 'enrôlement par les utilisateurs',
  window: 'fenêtre', auto: 'automatique', probation_min: 'probation (min)', effort_bounds: 'bornes d’effort', access: 'accès', placement: 'placement', review_by: 'relue par',
  require_2fa_admins: 'second facteur exigé des admins', password_users: 'mot de passe des utilisateurs', auto_create: 'création automatique', default_role: 'rôle par défaut',
  google_enabled: 'Google actif', google_client_id: 'Google : client ID', google_cle: 'Google : secret', google_domains: 'Google : domaines',
  github_enabled: 'GitHub actif', github_client_id: 'GitHub : client ID', github_cle: 'GitHub : secret', github_orgs: 'GitHub : organisations' };
const AUDIT_KINDS = { compte: 'Compte', invitation: 'Invitation', persona: 'Persona', prompt: 'Prompt', projet: 'Projet', machine: 'Machine', release: 'Version', canal: 'Canal', reglages: 'Réglages', fil: 'Fil', tache: 'Tâche', consommation: 'Consommation' };
function auditValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (v === true) return 'oui';
  if (v === false) return 'non';
  if (Array.isArray(v)) return v.length ? v.map(auditValue).join(', ') : 'aucun';
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${AUDIT_FIELDS[k] || k} ${auditValue(x)}`).join(', ');
  return String(v);
}
/** Champs d'une entrée : avant → après, ou l'état créé, ou l'état supprimé. */
function auditChanges(e) {
  const b = e.before || {}, a = e.after || {};
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].map(k => ({
    k, label: AUDIT_FIELDS[k] || k, from: e.before ? auditValue(b[k]) : null, to: e.after ? auditValue(a[k]) : null,
  }));
}

/* ---------- prompts versionnés (RG_30_18 à RG_30_21, admins) ---------- */
/** Diff ligne à ligne (plus longue sous-suite commune) ; les plages inchangées se replient autour des changements. */
function promptDiff(a, b, ctx = 3) {
  // Un texte vide n'a aucune ligne : des consignes ajoutées à une persona qui n'en avait pas ne retirent rien.
  const A = a ? String(a).split('\n') : [], B = b ? String(b).split('\n') : [], n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const all = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { all.push({ c: '', g: '', s: A[i] }); i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) all.push({ c: 'add', g: '+', s: B[j++] });
    else all.push({ c: 'del', g: '−', s: A[i++] });
  }
  const show = all.map(() => false);
  all.forEach((x, k) => { if (x.c) for (let d = -ctx; d <= ctx; d++) if (k + d >= 0 && k + d < all.length) show[k + d] = true; });
  const lines = []; let hidden = 0;
  const fold = () => { if (hidden) lines.push({ c: 'hunk', g: '', s: `… ${hidden} ligne${hidden > 1 ? 's' : ''} inchangée${hidden > 1 ? 's' : ''}` }); hidden = 0; };
  all.forEach((x, k) => { if (show[k]) { fold(); lines.push(x); } else hidden++; });
  fold();
  return { lines, add: all.filter(x => x.c === 'add').length, del: all.filter(x => x.c === 'del').length };
}
const PROMPT_PART = { regles: 'règles communes', role: 'prompt de rôle', consignes: 'consignes propres' };
const PROMPT_STATUS = { proposee: ['à valider', 'warn'], validee: ['validée', 'good'], refusee: ['refusée', 'bad'], remplacee: ['remplacée', 'off'] };
/* Démo hors serveur : les mêmes réponses que le serveur (GET /prompts, versions, décision, rétablissement), tenues dans le navigateur. */
function commonText() { const v = store.promptVers?.commun; return v && v.length ? v[v.length - 1].text : D.prompts._commun; }
/** Versions d'une cible, la plus ancienne d'abord ; la version en service d'avant le suivi est ajoutée si elle manque. */
function demoPromptVersions(target) {
  const V = store.promptVers || {};
  if (target === 'commun') return V.commun && V.commun.length ? V.commun : [{ version: 0, text: D.prompts._commun, note: 'règles du pack', by_user: null, created_at: null }];
  const p = P(target); if (!p) return [];
  const list = V[target] || [];
  return list.length && list[list.length - 1].version === p.version ? list
    : list.concat([{ version: p.version, text: roleText(p), consignes: p.extra || '', own: !!p.promptText, note: 'version en service avant le suivi des versions', by_user: null, created_at: null }]);
}
function keepPromptBase(p) { const V = store.promptVers || (store.promptVers = {}); V[p.id] = demoPromptVersions(p.id); }
function notePromptVersion(p, note, by = store.session) {
  const V = store.promptVers || (store.promptVers = {});
  (V[p.id] || (V[p.id] = [])).push({ version: p.version, text: roleText(p), consignes: p.extra || '', own: !!p.promptText, note, by_user: by, created_at: Date.now() });
}
function demoPromptsData() {
  const cv = demoPromptVersions('commun');
  return { common: { version: cv[cv.length - 1].version, text: commonText() },
    personas: store.personas.filter(p => p.status === 'active').map(p => ({ id: p.id, name: p.prenom, role: p.role, version: p.version, role_text: roleText(p), consignes: p.extra || '', own_role: !!p.promptText })),
    proposals: [...(store.promptProps || [])].sort((a, b) => b.created_at - a.created_at) };
}
const promptNow = (target, part) => (target === 'commun' ? commonText() : part === 'role' ? roleText(P(target)) : P(target)?.extra || '');
const promptLabel = pp => (pp.target === 'commun' ? 'Règles communes' : `${P(pp.target)?.prenom || pp.target} · ${PROMPT_PART[pp.part]}`);
/** Nouvelle version d'une cible ; la persona (toute l'équipe pour les règles communes) change de prompt au prochain message. */
function applyPrompt(target, part, text, why, u) {
  const V = store.promptVers || (store.promptVers = {});
  if (target === 'commun') {
    V.commun = demoPromptVersions('commun');
    const v = V.commun[V.commun.length - 1].version + 1;
    V.commun.push({ version: v, text, note: why, by_user: u.id, created_at: Date.now() });
    return v;
  }
  const p = P(target); keepPromptBase(p);
  if (part === 'role') p.promptText = text; else p.extra = text;
  p.version++; notePromptVersion(p, why, u.id);
  return p.version;
}
// La décision va dans le fil de la demande, et la carte de la proposition y est close.
function promptThreadNote(pp, text, done) {
  if (!pp.thread_id || !store.threads[pp.thread_id]) return;
  for (const m of store.threads[pp.thread_id].msgs) if ((m.card?.actions || []).some(a => a.act === 'prompt' && a.arg?.id === pp.id)) m.cardDone = { ...(m.cardDone || {}), 0: done };
  addMsg(pp.thread_id, { from: 'system', text });
}
function demoDecidePrompt(id, action, note, u) {
  const pp = (store.promptProps || []).find(x => x.id === id);
  if (!pp) throw new Error('Proposition introuvable.');
  if (pp.status !== 'proposee') throw new Error('Cette proposition est déjà tranchée.');
  const lbl = promptLabel(pp), by = u.first || u.name, cp = P(pp.proposed_by)?.prenom || 'la cheffe de projet';
  if (action === 'refuse') {
    Object.assign(pp, { status: 'refusee', decided_by: u.id, decided_at: Date.now(), note: String(note || '').trim() });
    promptThreadNote(pp, `${lbl} : proposition de ${cp} refusée par ${u.name}${pp.note ? ' : ' + pp.note : '.'}`, `Refusée par ${by}`);
    return { proposal: pp };
  }
  if (promptNow(pp.target, pp.part) !== pp.base) throw new Error('Le texte en service a changé depuis cette proposition : la cheffe de projet doit la refaire sur le nouveau texte.');
  const why = `proposée par ${cp}${pp.requested_by ? ' à la demande de ' + uName(pp.requested_by) : ''}, validée par ${u.name} : ${pp.summary}`;
  pp.version = applyPrompt(pp.target, pp.part, pp.text, why, u);
  Object.assign(pp, { status: 'validee', decided_by: u.id, decided_at: Date.now() });
  promptThreadNote(pp, `${lbl} : version ${pp.version} validée par ${u.name}. ${pp.target === 'commun' ? 'Toute l’équipe ouvre' : (P(pp.target)?.prenom || pp.target) + ' ouvre'} une nouvelle session au prochain message.`, `Version ${pp.version} validée par ${by}`);
  return { proposal: pp };
}
function demoRestorePrompt(target, version, u) {
  const list = demoPromptVersions(target), v = list.find(x => x.version === version);
  if (!v) throw new Error('Version introuvable.');
  const why = `rétablie depuis la version ${version}`;
  if (target === 'commun') return { version: applyPrompt('commun', 'regles', v.text, why, u) };
  const p = P(target); keepPromptBase(p);
  // Le prompt du pack revient si la version rétablie l'utilisait et qu'il n'a pas changé depuis ; sinon son texte devient le prompt propre.
  p.promptText = !v.own && v.text === packRole(p) ? '' : v.text; p.extra = v.consignes || '';
  p.version++; notePromptVersion(p, why, u.id);
  return { version: p.version };
}
async function demoPromptsApi(path, opts = {}) {
  const u = me_(); if (u?.role !== 'admin') throw new Error('Seuls les admins valident et rétablissent les prompts.');
  const b = opts.body || {};
  let m;
  if ((m = path.match(/^\/prompts\/([^/]+)\/versions$/))) {
    const list = demoPromptVersions(decodeURIComponent(m[1]));
    return { current: list.length ? list[list.length - 1].version : 0, versions: [...list].reverse() };
  }
  if ((m = path.match(/^\/prompts\/([^/]+)\/versions\/(\d+)\/restore$/))) return demoRestorePrompt(decodeURIComponent(m[1]), +m[2], u);
  if ((m = path.match(/^\/prompts\/proposals\/([^/]+)$/))) return demoDecidePrompt(m[1], b.action, b.note, u);
  throw new Error('Requête inconnue : ' + path);
}
const promptsApi = (path, opts) => (SRV.on ? SRVX.api(path, opts) : demoPromptsApi(path, opts));
// Écran Prompts : servi par le serveur, ou par la démo hors serveur avec des données fictives.
app.component('srv-prompts-view', {
  setup() {
    const data = computed(() => (SRV.on ? SRV.prompts : demoPromptsData()));
    const sel = ref(null), vers = ref(null), diffOf = ref(null), busy = ref(false), dialog = ref(null);
    const refuse = reactive({ id: null, note: '' });
    const pending = computed(() => (data.value?.proposals || []).filter(x => x.status === 'proposee'));
    // Prompt d'une persona tel que le moteur le reçoit : prompt de rôle, puis ses consignes propres.
    const compose = (role, consignes) => (consignes ? `${String(role).trimEnd()}\n\n## Consignes propres\n\n${consignes}` : String(role));
    const targets = computed(() => {
      const d = data.value; if (!d) return [];
      const n = id => pending.value.filter(x => x.target === id).length;
      return [{ id: 'commun', label: 'Règles communes', sub: 'toute l’équipe', version: d.common.version, pending: n('commun') },
        ...d.personas.map(p => ({ id: p.id, label: p.name, sub: p.role + (p.own_role ? ' · prompt propre' : ''), version: p.version, pending: n(p.id), persona: P(p.id) }))];
    });
    // À l'ouverture : la première cible qui a une proposition à valider, sinon les règles communes.
    const cur = computed(() => targets.value.find(t => t.id === sel.value) || targets.value.find(t => t.pending) || targets.value[0] || null);
    const curText = computed(() => {
      const d = data.value, t = cur.value; if (!d || !t) return '';
      if (t.id === 'commun') return d.common.text;
      const p = d.personas.find(x => x.id === t.id);
      return p ? compose(p.role_text, p.consignes) : '';
    });
    const curPending = computed(() => pending.value.filter(x => x.target === cur.value?.id));
    const decided = computed(() => (data.value?.proposals || []).filter(x => x.status !== 'proposee' && x.target === cur.value?.id).slice(0, 8));
    const label = pp => (pp.target === 'commun' ? 'Règles communes' : `${P(pp.target)?.prenom || pp.target} · ${PROMPT_PART[pp.part]}`);
    const userName = id => store.users.find(u => u.id === id)?.name || 'un compte supprimé';
    const diffs = computed(() => Object.fromEntries(curPending.value.map(pp => [pp.id, promptDiff(pp.base, pp.text)])));
    async function loadVersions() {
      const t = cur.value; vers.value = null; diffOf.value = null;
      if (!t) return;
      const r = await srvTry(() => promptsApi(`/prompts/${encodeURIComponent(t.id)}/versions`));
      if (r && cur.value?.id === t.id) vers.value = r;
    }
    watch(() => [cur.value?.id, cur.value?.version, SRV.on ? 0 : (store.promptVers?.[cur.value?.id] || []).length], loadVersions, { immediate: true });
    // Ouverte depuis une notification : la cible de la proposition, et la proposition en vue.
    watch(() => [store.ui.openPrompt, data.value], () => {
      const id = store.ui.openPrompt; if (!id || !data.value) return;
      const pp = data.value.proposals.find(x => x.id === id);
      if (pp) sel.value = pp.target;
      store.ui.openPrompt = null;
      nextTick(() => document.getElementById('pp-' + id)?.scrollIntoView({ block: 'start' }));
    }, { immediate: true });
    const vText = v => (cur.value?.id === 'commun' ? v.text : compose(v.text, v.consignes));
    const vDiff = computed(() => { const v = vers.value?.versions.find(x => x.version === diffOf.value); return v ? promptDiff(vText(v), curText.value) : null; });
    const who = t => (t.id === 'commun' ? 'toute l’équipe ouvre' : `${t.label} ouvre`);
    async function decide(pp, action) {
      busy.value = true;
      const r = await srvTry(() => promptsApi(`/prompts/proposals/${pp.id}`, { body: { action, note: action === 'refuse' ? refuse.note : '' } }));
      busy.value = false;
      if (!r) return;
      toast(action === 'refuse' ? `${label(pp)} : proposition refusée.` : `${label(pp)} : version ${r.proposal.version} en service.`, 'good');
      refuse.id = null; refuse.note = '';
      srvLoadPrompts();
    }
    function validate(pp) {
      dialog.value = { title: 'Valider la nouvelle version', ok: 'Valider la version', run: () => decide(pp, 'validate'),
        text: `${label(pp)} : ${who(cur.value)} une nouvelle session au prochain message. La version actuelle reste dans l’historique, où elle se rétablit.` };
    }
    function restore(v) {
      const t = cur.value;
      dialog.value = { title: `Rétablir la version ${v.version}`, ok: 'Rétablir',
        text: `Le texte de la version ${v.version} devient une nouvelle version${t.id === 'commun' ? ' des règles communes' : ` du prompt de ${t.label}`}, et ${who(t)} une nouvelle session au prochain message. Rien n’est effacé : la version actuelle reste dans l’historique.`,
        run: async () => {
          const r = await srvTry(() => promptsApi(`/prompts/${encodeURIComponent(t.id)}/versions/${v.version}/restore`, { body: {} }));
          if (r) { toast(`Version ${v.version} rétablie : c’est maintenant la version ${r.version}.`, 'good'); srvLoadPrompts(); }
        } };
    }
    function openThread(pp) { if (pp.project_id) setProject(pp.project_id); if (SRV.on) store.ui.srvOpenThread = pp.thread_id; else store.ui.thread[store.session] = pp.thread_id; location.hash = 'equipe'; }
    const fmt = t => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return { data, sel, vers, diffOf, busy, dialog, refuse, pending, targets, cur, curText, curPending, decided, label, userName, diffs, vDiff, decide, validate, restore, openThread, fmt, relTime, P, PROMPT_STATUS, store };
  },
  template: `<div>
  <h1 class="h1">Prompts</h1>
  <p class="sub">À ta demande, la cheffe de projet propose une nouvelle version des règles communes ou du prompt d’une persona ; un admin la valide ou la refuse. Chaque version garde le texte reçu par le moteur, et toute version précédente se rétablit.</p>
  <div v-if="!data" class="card pad empty">Chargement des prompts…</div>
  <div v-else class="pv">
    <nav class="card pv-list" aria-label="Prompts de l’équipe">
      <button v-for="t in targets" :key="t.id" class="pv-t" :class="{on: cur && t.id===cur.id}" :aria-current="cur && t.id===cur.id ? 'true' : null" @click="sel=t.id">
        <p-icon v-if="t.persona" :p="t.persona" :size="28"/><span v-else class="pv-hash" aria-hidden="true">#</span>
        <span class="pv-tt"><b>{{ t.label }}</b><small>{{ t.sub }}</small></span>
        <span class="pv-tv"><span v-if="t.pending" class="badge warn">{{ t.pending }} à valider</span><span class="mono muted">v{{ t.version }}</span></span>
      </button>
    </nav>
    <section v-if="cur" class="pv-main">
      <article v-for="pp in curPending" :key="pp.id" :id="'pp-' + pp.id" class="card pad pv-prop" :aria-label="'Proposition à valider : ' + label(pp)">
        <div class="between"><div class="row nw" style="gap:8px"><span class="badge warn">à valider</span><b>{{ label(pp) }}</b></div><span class="muted" style="font-size:12.5px">{{ relTime(pp.created_at) }}</span></div>
        <p class="t2" style="margin:0">{{ pp.summary || 'Sans résumé.' }}</p>
        <div class="help" style="margin:0">Proposée par {{ P(pp.proposed_by)?.prenom || 'la cheffe de projet' }}{{ pp.requested_by ? ' à la demande de ' + userName(pp.requested_by) : '' }} · <span class="pv-add">+{{ diffs[pp.id].add }}</span> <span class="pv-del">−{{ diffs[pp.id].del }}</span> lignes</div>
        <div class="code pv-diff" role="region" aria-label="Différences avec la version en service" tabindex="0"><div v-for="(l,i) in diffs[pp.id].lines" :key="i" class="ln" :class="l.c"><span class="g">{{ l.g }}</span><span class="s">{{ l.s }}</span></div></div>
        <div v-if="refuse.id===pp.id"><label class="label" :for="'pr-' + pp.id">Pourquoi tu refuses (facultatif)</label>
          <textarea :id="'pr-' + pp.id" class="input" rows="3" v-model="refuse.note" placeholder="La raison va dans le fil de la demande"></textarea></div>
        <div class="row" style="justify-content:flex-end;gap:8px">
          <span v-if="pp.thread_id && pp.requested_by !== store.session" class="help" style="margin:0 auto 0 0">Demandée dans le fil privé de {{ userName(pp.requested_by) }}, qui y verra ta décision.</span>
          <button v-if="pp.thread_id && pp.requested_by === store.session" class="btn ghost" @click="openThread(pp)">Ouvrir le fil</button>
          <button v-if="refuse.id!==pp.id" class="btn" @click="refuse.id=pp.id; refuse.note=''">Refuser</button>
          <button v-else class="btn danger" :disabled="busy" @click="decide(pp, 'refuse')">Confirmer le refus</button>
          <button class="btn primary" :disabled="busy" @click="validate(pp)">Valider la version</button>
        </div>
      </article>
      <div class="card pad">
        <div class="between"><b>{{ cur.label }} · version {{ cur.version }} en service</b><span class="help" style="margin:0">{{ cur.id==='commun' ? (cur.version ? 'Règles validées dans le cockpit, ajoutées avant le prompt de chaque persona' : 'Règles du pack, ajoutées avant le prompt de chaque persona') : 'Prompt de rôle, puis consignes propres ; les règles communes passent avant' }}</span></div>
        <div class="code pv-text" role="region" :aria-label="'Texte en service : ' + cur.label" tabindex="0"><div v-for="(l,i) in curText.split('\\n')" :key="i" class="ln"><span class="n">{{ i + 1 }}</span><span class="s">{{ l }}</span></div></div>
      </div>
      <div class="card pad">
        <b>Versions</b>
        <p class="help" style="margin:4px 0 0">Rétablir une version en crée une nouvelle, qui reprend son texte ; rien n’est effacé.</p>
        <div v-if="!vers" class="help">Chargement…</div>
        <div v-else class="pv-vers">
          <div v-for="v in vers.versions" :key="v.version" class="pv-v" :class="{cur: v.version===vers.current}">
            <span class="mono">v{{ v.version }}</span>
            <span class="pv-vn"><span class="t2">{{ v.note || '—' }}</span><span class="muted">{{ v.created_at ? fmt(v.created_at) + (v.by_user ? ' · ' + userName(v.by_user) : '') : 'pack' }}</span></span>
            <span v-if="v.version===vers.current" class="badge good">en service</span>
            <span v-else class="row nw" style="gap:6px"><button class="btn sm ghost" :aria-expanded="String(diffOf===v.version)" @click="diffOf = diffOf===v.version ? null : v.version">{{ diffOf===v.version ? 'Masquer' : 'Différences' }}</button><button class="btn sm" @click="restore(v)">Rétablir</button></span>
            <div v-if="diffOf===v.version && vDiff" class="pv-vd">
              <div class="help" style="margin:0 0 6px">De la version {{ v.version }} à la version en service : <span class="pv-add">+{{ vDiff.add }}</span> <span class="pv-del">−{{ vDiff.del }}</span> lignes</div>
              <div class="code pv-diff"><div v-for="(l,i) in vDiff.lines" :key="i" class="ln" :class="l.c"><span class="g">{{ l.g }}</span><span class="s">{{ l.s }}</span></div><div v-if="!vDiff.add && !vDiff.del" class="ln"><span class="g"></span><span class="s">Même texte que la version en service.</span></div></div>
            </div>
          </div>
        </div>
      </div>
      <div v-if="decided.length" class="card pad">
        <b>Propositions tranchées</b>
        <div class="pv-vers"><div v-for="pp in decided" :key="pp.id" class="pv-d">
          <span class="badge" :class="PROMPT_STATUS[pp.status][1]">{{ PROMPT_STATUS[pp.status][0] }}</span>
          <span class="pv-vn"><span class="t2">{{ pp.summary || label(pp) }}</span><span class="muted">{{ label(pp) }} · {{ fmt(pp.decided_at || pp.created_at) }}{{ pp.decided_by ? ' · ' + userName(pp.decided_by) : '' }}{{ pp.version ? ' · version ' + pp.version : '' }}{{ pp.note ? ' · « ' + pp.note + ' »' : '' }}</span></span>
        </div></div>
      </div>
    </section>
  </div>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});
app.component('srv-audit-view', {
  setup() {
    const rows = ref([]), next = ref(null), actors = ref([]), err = ref(''), busy = ref(false), loaded = ref(false), open = ref(null);
    const f = reactive({ action: '', actor: '', q: '' });
    const query = before => {
      const p = new URLSearchParams();
      if (f.action) p.set('action', f.action);
      if (f.actor) p.set('actor', f.actor);
      if (f.q.trim()) p.set('q', f.q.trim());
      if (before) p.set('before', before);
      return p.toString();
    };
    let seq = 0;
    async function load(more = false) {
      const n = ++seq; busy.value = true;
      try {
        const r = await SRVX.api(`/audit?${query(more ? next.value : null)}`);
        if (n !== seq) return;
        rows.value = more ? rows.value.concat(r.entries) : r.entries;
        next.value = r.next; actors.value = r.actors; err.value = ''; loaded.value = true;
      } catch (e) { if (n === seq) err.value = e.message; } finally { if (n === seq) busy.value = false; }
    }
    load();
    let soon = null;
    watch(() => [f.action, f.actor], () => load());
    watch(() => f.q, () => { clearTimeout(soon); soon = setTimeout(() => load(), 300); });
    onBeforeUnmount(() => clearTimeout(soon));
    // En direct : une entrée qui répond aux filtres arrive en tête.
    const fresh = ref(new Set());
    watch(() => SRV.auditNew, e => {
      if (!e || rows.value.some(x => x.id === e.id)) return;
      if (f.action && !(f.action.endsWith('.') ? e.action.startsWith(f.action) : e.action === f.action)) return;
      if (f.actor && e.actor_id !== f.actor) return;
      if (f.q.trim()) return;
      rows.value.unshift(e);
      fresh.value = new Set([...fresh.value, e.id]);
      if (e.actor_id && !actors.value.some(a => a.id === e.actor_id)) actors.value.push({ id: e.actor_id, name: e.actor_name });
    });
    const filtered = computed(() => !!(f.action || f.actor || f.q.trim()));
    function reset() { Object.assign(f, { action: '', actor: '', q: '' }); }
    const label = a => (AUDIT_ACTIONS[a] || [a, ''])[0];
    const tone = a => (AUDIT_ACTIONS[a] || ['', ''])[1];
    const when = t => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const whenFull = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' });
    // Réglages : leur libellé suffit (« Réglages du cockpit », « Politique de mise à jour »).
    const target = e => (!e.target_kind ? '—' : e.target_kind === 'reglages' && e.target_label ? e.target_label
      : `${AUDIT_KINDS[e.target_kind] || e.target_kind}${e.target_label ? ' · ' + e.target_label : e.target_id ? ' · ' + e.target_id : ''}`);
    const changes = e => auditChanges(e);
    // Deux champs au plus : le détail se lit dans la ligne ; au-delà, il s'ouvre à la demande.
    const inline = e => changes(e).length <= 2;
    // Copie des entrées affichées, au format CSV (point-virgule), pour un tableur.
    function csv() {
      const cell = v => { const t = String(v ?? '').replace(/\r?\n/g, ' '); return /[;"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const head = ['date', 'auteur', 'adresse', 'action', 'cible', 'note', 'avant', 'apres'];
      copy([head].concat(rows.value.map(e => [new Date(e.at).toISOString(), e.actor_name || '', e.ip || '', e.action, target(e), e.note || '',
        e.before ? JSON.stringify(e.before) : '', e.after ? JSON.stringify(e.after) : ''])).map(r => r.map(cell).join(';')).join('\n'));
    }
    return { rows, next, actors, err, busy, loaded, open, f, fresh, filtered, reset, load, label, tone, when, whenFull, target, changes, inline, csv, FAMILIES: AUDIT_FAMILIES, SVG };
  },
  template: `<div>
  <h1 class="h1">Journal d’audit</h1><p class="sub">Les actions sensibles du cockpit : qui, quand, depuis quelle adresse, sur quoi, et ce qui a changé. Mots de passe, jetons et liens d’accès n’y entrent jamais ; un long texte n’y laisse que sa longueur.</p>
  <div class="row audit-filters" role="search" aria-label="Filtrer le journal">
    <select class="input" v-model="f.action" aria-label="Famille d’actions"><option v-for="[k,l] in FAMILIES" :key="k" :value="k">{{ l }}</option></select>
    <select class="input" v-model="f.actor" aria-label="Auteur"><option value="">Tous les auteurs</option><option v-for="a in actors" :key="a.id" :value="a.id">{{ a.name }}</option></select>
    <label class="audit-q"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="SVG.search"></svg><input class="input" v-model="f.q" type="search" placeholder="Nom, cible, note, valeur…" aria-label="Rechercher dans le journal"></label>
    <button v-if="filtered" class="btn ghost sm" @click="reset">Effacer les filtres</button>
    <button class="btn audit-csv" :disabled="!rows.length" title="Copie les entrées affichées, séparateur point-virgule" @click="csv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.copy"></svg>Copier en CSV</button>
  </div>
  <div v-if="err" class="card pad srv-fb bad" role="alert">{{ err }}</div>
  <section class="card" style="margin-top:12px">
    <div class="scroll"><table class="t stack audit-t" aria-label="Entrées du journal d’audit">
      <thead><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Cible</th><th>Détail</th></tr></thead>
      <tbody>
        <tr v-for="e in rows" :key="e.id" :class="{fresh: fresh.has(e.id)}">
          <td class="mono t2 nw" data-l="Quand" :title="whenFull(e.at)">{{ when(e.at) }}</td>
          <td class="lead"><b>{{ e.actor_name || 'lien d’accès' }}</b><div v-if="e.ip" class="mono muted" style="font-size:11.5px">{{ e.ip }}</div></td>
          <td data-l="Action"><span class="badge" :class="tone(e.action)"><span class="dot"></span>{{ label(e.action) }}</span><div class="mono muted" style="font-size:11px;margin-top:3px">{{ e.action }}</div></td>
          <td class="t2" data-l="Cible">{{ target(e) }}</td>
          <td class="audit-d" data-l="Détail"><div class="audit-dc">
            <div v-if="e.note" class="t2">{{ e.note }}</div>
            <template v-if="changes(e).length">
              <button v-if="!inline(e)" class="chip" :aria-expanded="open===e.id" @click="open = open===e.id ? null : e.id">{{ changes(e).length }} champ{{ changes(e).length>1?'s':'' }} {{ e.before && e.after ? 'modifié' + (changes(e).length>1?'s':'') : e.after ? 'à la création' : 'à la suppression' }}</button>
              <dl v-if="inline(e) || open===e.id" class="audit-diff">
                <template v-for="c in changes(e)" :key="c.k"><dt>{{ c.label }}</dt>
                  <dd v-if="c.from!==null && c.to!==null"><del>{{ c.from }}</del><span aria-hidden="true"> → </span><span class="sr">devient</span><ins>{{ c.to }}</ins></dd>
                  <dd v-else-if="c.to!==null">{{ c.to }}</dd><dd v-else><del>{{ c.from }}</del></dd></template>
              </dl>
            </template>
            <span v-if="!e.note && !changes(e).length" class="muted">—</span>
          </div></td>
        </tr>
        <tr v-if="loaded && !rows.length"><td colspan="5" class="help">{{ filtered ? 'Aucune entrée ne répond à ces filtres.' : 'Aucune entrée pour l’instant : les actions sensibles s’inscriront ici.' }}</td></tr>
      </tbody>
    </table></div>
    <div v-if="next" class="audit-more"><button class="btn sm" :disabled="busy" @click="load(true)">{{ busy ? 'Chargement…' : 'Entrées plus anciennes' }}</button></div>
  </section>
</div>`,
});

app.component('releases-view', {
  setup() {
    const open = ref(null), modal = ref(false), dialog = ref(null), menu = ref(null);
    const R = store.releases;
    const nf = reactive({ version: '', channel: 'canary', notes: '', signed: false }), nerr = ref('');
    const onVersion = v => store.machines.filter(m => m.version === v).length;
    const chan = ch => ({ v: R.channels[ch], total: store.machines.filter(m => m.channel === ch).length, ok: store.machines.filter(m => m.channel === ch && m.version === R.channels[ch]).length });
    const canary = computed(() => R.list.find(r => r.version === R.channels.canary));
    const canPromote = computed(() => canary.value && semverGt(R.channels.canary, R.channels.stable));
    function rollout(ch) {
      const ms = store.machines.filter(m => m.channel === ch && m.version !== R.channels[ch]);
      if (!R.policy.auto || R.policy.window === 'manuel') { toast(`${ms.length} machine(s) à mettre à jour à la main.`); return; }
      if (R.policy.window === 'creuses') { toast(`Mise à jour planifiée en heures creuses (22 h – 6 h) pour ${ms.length} machine(s).`); return; }
      ms.forEach(m => updateMachine(m, true));
    }
    function promote() {
      const v = R.channels.canary;
      dialog.value = { title: `Promouvoir ${v} en stable`, text: `Les binaires de ${v} sont republiés en ${v.replace(/-rc\.\d+$/, '')} sur les canaux stable et canary. Les ${chan('stable').total} machines du canal stable la reçoivent selon la politique de mise à jour (${R.policy.window === 'immediat' ? 'tout de suite' : R.policy.window === 'creuses' ? 'en heures creuses' : 'à la main'}), avec drain et période probatoire.`, ok: 'Promouvoir',
        run: () => {
          const fin = v.replace(/-rc\.\d+$/, ''), rc = R.list.find(r => r.version === v);
          R.list.filter(r => r.status === 'active').forEach(r => (r.status = 'remplacee'));
          if (!R.list.some(r => r.version === fin)) R.list.unshift({ version: fin, channel: 'stable', date: dayKey(), status: 'active', notes: (rc?.notes || '') + ' Promue depuis ' + v + ', mêmes binaires.', targets: clone(rc?.targets || []) });
          R.channels.stable = fin; R.channels.canary = fin;
          toast(`${v} promue : ${fin} est la nouvelle version stable.`, 'good'); rollout('stable'); rollout('canary'); } };
    }
    function publish() {
      nerr.value = '';
      const v = nf.version.trim();
      if (!semver(v)) return (nerr.value = 'Version au format 1.2.3 ou 1.2.3-rc.4.');
      if (R.list.some(r => r.version === v)) return (nerr.value = 'Cette version existe déjà.');
      if (!semverGt(v, R.channels[nf.channel])) return (nerr.value = `Doit être plus récente que ${R.channels[nf.channel]} (canal ${nf.channel}).`);
      if (nf.channel === 'stable' && semver(v)[3] !== Infinity) return (nerr.value = 'Une version rc ne part pas directement en stable.');
      if (!nf.signed) return (nerr.value = 'Les six binaires doivent être signés par la clé de release.');
      R.list.filter(r => r.channel === nf.channel && r.status === 'active').forEach(r => (r.status = 'remplacee'));
      R.list.unshift({ version: v, channel: nf.channel, date: dayKey(), status: 'active', notes: nf.notes.trim() || '—', targets: TARGETS.map((t, i) => ({ target: t, size: +(6.2 + i * .35).toFixed(1), sha: hex(4), sig: true })) });
      R.channels[nf.channel] = v; modal.value = false; notify({ level: 'good', title: `Runner ${v} publié`, text: `Canal ${nf.channel} ; déploiement selon la politique de mise à jour.`, hash: 'releases', audience: 'admins' }); rollout(nf.channel);
      Object.assign(nf, { version: '', notes: '', signed: false });
    }
    function yank(r) {
      menu.value = null;
      const current = R.channels[r.channel] === r.version;
      const prev = R.list.find(x => x !== r && x.channel === r.channel && x.status !== 'retiree' && semverGt(r.version, x.version)) || (r.channel === 'canary' ? R.list.find(x => x.version === R.channels.stable) : null);
      if (current && !prev) return toast('Aucune version précédente vers laquelle revenir.', 'bad');
      dialog.value = { title: `Retirer ${r.version}`, text: `${r.version} n’est plus proposée.${current ? ` Le canal ${r.channel} revient à ${prev.version} ; les ${onVersion(r.version)} machine(s) concernée(s) basculent sur runner.prev.` : ''}`, ok: 'Retirer', danger: true,
        run: () => { r.status = 'retiree'; if (current) { R.channels[r.channel] = prev.version; if (prev.status === 'remplacee') prev.status = 'active';
          store.machines.filter(m => m.version === r.version).forEach(m => { m.version = m.prev && m.prev !== r.version ? m.prev : prev.version; m.probation = 0; }); }
          toast(`${r.version} retirée${current ? ', rollback effectué' : ''}.`, 'warn'); } };
    }
    function rollback(m) { if (!m.prev) return; const v = m.version; m.version = m.prev; m.prev = v; m.probation = 0; toast(`${m.name} revient en ${m.version} (runner.prev).`, 'warn'); }
    const state = m => (m.updating ? ['mise à jour…', 'warn'] : !m.online ? ['hors ligne', 'off'] : m.version !== R.channels[m.channel] ? ['en retard', 'warn'] : m.probation > Date.now() ? ['probatoire', 'good'] : ['à jour', 'good']);
    return { R, open, modal, dialog, menu, nf, nerr, onVersion, chan, canary, canPromote, promote, publish, yank, rollback, rollout, state, updateMachine, store, TARGET_OS, SVG, copy, clock };
  },
  template: `<div @click="menu=null">
  <div class="between"><div><h1 class="h1">Releases des runners</h1><p class="sub">Binaires Rust signés ed25519, un par système et par architecture. Le cockpit les déploie et peut revenir en arrière.</p></div>
    <button class="btn primary" @click.stop="modal=true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.up"></svg>Publier une version</button></div>
  <div class="chans">
    <div v-for="ch in ['stable','canary']" :key="ch" class="card pad chan">
      <div class="between nw"><span class="label" style="margin:0">Canal {{ ch }}</span><span class="badge" :class="chan(ch).ok===chan(ch).total ? 'good' : 'warn'">{{ chan(ch).ok }} / {{ chan(ch).total }} à jour</span></div>
      <b class="mono" style="font-size:26px">{{ R.channels[ch] }}</b>
      <div class="bar"><i :style="{width: (chan(ch).total ? chan(ch).ok/chan(ch).total*100 : 100) + '%'}"></i></div>
      <div class="row" style="gap:8px">
        <button v-if="ch==='canary'" class="btn sm" :disabled="!canPromote" @click="promote">Promouvoir en stable</button>
        <button class="btn sm ghost" :disabled="chan(ch).ok===chan(ch).total" @click="store.machines.filter(m=>m.channel===ch).forEach(m=>updateMachine(m, true))">Déployer maintenant</button>
      </div>
    </div>
    <div class="card pad chan">
      <span class="label" style="margin:0">Politique de mise à jour</span>
      <label class="between nw"><span class="t2">Mises à jour automatiques</span><button class="toggle" :class="{on: R.policy.auto}" :aria-pressed="R.policy.auto" aria-label="Mises à jour automatiques" @click="R.policy.auto=!R.policy.auto"></button></label>
      <div class="seg" role="group" aria-label="Fenêtre de mise à jour" style="display:flex"><button v-for="[k,l] in [['immediat','Immédiate'],['creuses','Heures creuses'],['manuel','Manuelle']]" :key="k" style="flex:1;justify-content:center" :class="{on: R.policy.window===k}" :disabled="!R.policy.auto && k!=='manuel'" @click="R.policy.window=k">{{ l }}</button></div>
      <label class="between nw"><span class="t2">Drain avant bascule</span><button class="toggle" :class="{on: R.policy.drain}" :aria-pressed="R.policy.drain" aria-label="Drain avant bascule" @click="R.policy.drain=!R.policy.drain"></button></label>
      <label class="between nw"><span class="t2">Période probatoire</span><select class="input" style="width:auto;min-height:34px;font-size:14px" v-model.number="R.policy.probation"><option :value="5">5 min</option><option :value="10">10 min</option><option :value="30">30 min</option></select></label>
    </div>
  </div>
  <section class="card" style="margin-top:16px">
    <div class="card-h"><h3>Versions publiées</h3></div>
    <div class="scroll"><table class="t stack">
      <thead><tr><th>Version</th><th>Canal</th><th>Date</th><th>État</th><th>Notes</th><th>Cibles</th><th>Machines</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody>
        <template v-for="r in R.list" :key="r.version">
          <tr>
            <td class="lead"><b class="mono">{{ r.version }}</b></td>
            <td><span class="badge" :class="r.channel==='stable' ? 'good' : 'warn'">{{ r.channel }}</span></td>
            <td class="mono t2">{{ r.date }}</td>
            <td><span class="badge" :class="{good: r.status==='active', bad: r.status==='retiree', off: r.status==='remplacee'}">{{ {active:'active', remplacee:'remplacée', retiree:'retirée'}[r.status] }}</span></td>
            <td class="t2" style="font-size:13px;max-width:340px">{{ r.notes }}</td>
            <td><button class="chip" @click="open = open===r.version ? null : r.version" :aria-expanded="open===r.version"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.shield"></svg>{{ r.targets.filter(t=>t.sig).length }} / {{ r.targets.length }} signées</button></td>
            <td class="mono">{{ onVersion(r.version) }}</td>
            <td @click.stop><div class="menu-wrap"><button class="btn sm icon ghost" :aria-label="'Actions pour ' + r.version" @click="menu = menu===r.version ? null : r.version"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" v-html="SVG.dots"></svg></button>
              <div v-if="menu===r.version" class="menu" role="menu"><button @click="open=r.version; menu=null">Voir les cibles</button><button v-if="r.status!=='retiree'" style="color:var(--bad)" @click="yank(r)">Retirer la version</button><div v-else class="mi muted">Version retirée</div></div></div></td>
          </tr>
          <tr v-if="open===r.version" class="sub-row"><td colspan="8">
            <div class="targets"><div v-for="t in r.targets" :key="t.target" class="target"><b>{{ TARGET_OS[t.target] }}</b><span class="mono muted">{{ t.target }}</span><span class="mono t2">{{ t.size.toString().replace('.', ',') }} Mo · sha256 {{ t.sha }}…</span><span class="good" style="font-size:12.5px">✓ signature ed25519 vérifiée</span></div></div>
          </td></tr>
        </template>
      </tbody>
    </table></div>
  </section>
  <section class="card" style="margin-top:16px">
    <div class="card-h"><h3>Déploiement par machine</h3></div>
    <div class="scroll"><table class="t stack">
      <thead><tr><th>Machine</th><th>Canal</th><th>Version</th><th>Cible</th><th>État</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody><tr v-for="m in store.machines" :key="m.uuid">
        <td class="lead"><b>{{ m.name }}</b> <span class="muted mono" style="font-size:11.5px">{{ m.uuid.slice(0,8) }}</span></td>
        <td><select class="input" style="width:auto;min-height:32px;font-size:14px" v-model="m.channel" :aria-label="'Canal de ' + m.name"><option>stable</option><option>canary</option></select></td>
        <td class="mono">{{ m.version }}<span v-if="m.version!==R.channels[m.channel]" class="muted"> → {{ R.channels[m.channel] }}</span></td>
        <td class="mono muted" style="font-size:12px">{{ m.target }}</td>
        <td><span class="badge" :class="state(m)[1]"><span class="dot"></span>{{ state(m)[0] }}</span></td>
        <td><div class="row nw" style="gap:6px"><button v-if="m.version!==R.channels[m.channel]" class="btn sm" :disabled="!m.online || m.updating" @click="updateMachine(m)">Mettre à jour</button><button v-if="m.prev" class="btn sm ghost" @click="rollback(m)">Revenir en {{ m.prev }}</button></div></td>
      </tr></tbody>
    </table></div>
  </section>
  <modal-box v-if="modal" title="Publier une version du runner" @close="modal=false">
    <div class="form-grid" style="padding:0">
      <div><label class="label" for="rl-v">Version</label><input id="rl-v" class="input mono" v-model="nf.version" placeholder="0.4.1-rc.3"></div>
      <div><label class="label" for="rl-c">Canal</label><select id="rl-c" class="input" v-model="nf.channel"><option value="canary">canary</option><option value="stable">stable</option></select></div>
      <div class="span2"><label class="label" for="rl-n">Notes de version</label><textarea id="rl-n" class="input" rows="3" v-model="nf.notes" placeholder="Ce qui change pour les machines"></textarea></div>
      <label class="span2 row nw" style="gap:10px"><input type="checkbox" v-model="nf.signed" style="width:20px;height:20px"><span class="t2">Les six binaires sont construits par la CI et signés par la clé de release ed25519.</span></label>
    </div>
    <div class="help" style="margin:0">Cibles : {{ Object.values(TARGET_OS).join(', ') }}.</div>
    <div v-if="nerr" class="err" style="margin:0">{{ nerr }}</div>
    <template #foot><button class="btn ghost" @click="modal=false">Annuler</button><button class="btn primary" @click="publish">Publier</button></template>
  </modal-box>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- mon compte ---------- */
function rng(seed) { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function activityDays(u, weeks) {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const start = new Date(now); start.setDate(now.getDate() - ((now.getDay() + 6) % 7) - 7 * (weeks - 1));
  const lvl = u.role === 'admin' ? 1.25 : .85, todayK = dayKey(now), out = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = dayKey(d), future = d > now;
    let v = { p: 0, h: 0, t: 0, m: 0 };
    if (!SRV.on && !future && k !== todayK) {
      const r = rng(u.id + k), we = (d.getDay() + 6) % 7 >= 5, ramp = .5 + .5 * i / (weeks * 7);
      if (r() < (we ? .16 : .8)) { const x = (.3 + r() * r() * 1.8) * lvl * ramp; v = { p: Math.round(3 + x * 20), h: Math.round((15 + x * 160) * 60e3), t: 0, m: 0 }; v.t = Math.round(v.p * (6000 + r() * 9000)); v.m = Math.round(v.p * (25 + r() * 70) * 1000); }
    }
    const real = store.activity[u.id]?.[k];
    if (real) v = { p: v.p + real.p, h: v.h + real.h, t: v.t + real.t, m: v.m + real.m };
    out.push({ d, k, future, ...v });
  }
  return out;
}
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  const n = 160, c = document.createElement('canvas'); c.width = c.height = n;
  const s = Math.min(bmp.width, bmp.height), g = c.getContext('2d');
  g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, n, n);
  let url = c.toDataURL('image/webp', .85); if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', .85);
  return url;
}
function contrast(a, b) {
  const L = h => { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const x = L(a), y = L(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
const WEEKS = 26;
/* ---------- mode serveur : SSO Google et GitHub (écran 16, RG_16_13 à RG_16_26) ---------- */
app.component('srv-sso-settings', {
  setup() {
    const S = ref(null), err = ref(''), busy = ref('');
    const f = reactive({ google: { client_id: '', secret: '', add: '' }, github: { client_id: '', secret: '', add: '' } });
    const dialog = ref(null);
    async function load() {
      try { S.value = (await SRVX.api('/settings/sso')).sso; err.value = ''; for (const p of ['google', 'github']) Object.assign(f[p], { client_id: S.value[p].client_id, secret: '' }); }
      catch (e) { err.value = e.message; }
    }
    load();
    // Retour d'un test de connexion (RG_16_16).
    watch(() => SRV.ssoTested, t => {
      if (!t) return;
      SRV.ssoTested = null;
      if (t.error) toast(`Test ${SSO_NAME[t.provider]} : ${t.error}`, 'bad');
      else toast(`Connexion ${SSO_NAME[t.provider]} testée avec ${t.email} : tu peux l’activer.`, 'good');
      load();
    }, { immediate: true });
    async function patch(body, ok) {
      const r = await srvTry(() => SRVX.api('/settings/sso', { method: 'PATCH', body }), ok);
      if (r) { S.value = r.sso; SRVX.info.sso = { google: r.sso.google.enabled, github: r.sso.github.enabled, password_users: r.sso.password_users }; SRV.info = { ...SRVX.info }; }
      return r;
    }
    const dirty = p => !!S.value && (f[p].client_id.trim() !== S.value[p].client_id || !!f[p].secret);
    async function save(p) {
      busy.value = p;
      const body = { [p]: { client_id: f[p].client_id.trim(), ...(f[p].secret ? { secret: f[p].secret } : {}) } };
      const r = await patch(body, `${SSO_NAME[p]} : réglages enregistrés ; teste la connexion avant de l’activer.`);
      if (r) f[p].secret = '';
      busy.value = '';
      return r;
    }
    async function test(p) {
      if (dirty(p) && !(await save(p))) return;
      busy.value = p;
      try { await srvSsoStart(p, 'test'); } catch (e) { toast(e.message, 'bad'); busy.value = ''; }
    }
    const toggle = p => patch({ [p]: { enabled: !S.value[p].enabled } }, S.value[p].enabled ? `${SSO_NAME[p]} coupé.` : `Connexion ${SSO_NAME[p]} ouverte.`);
    const listKey = p => (p === 'google' ? 'domains' : 'orgs');
    function addItem(p) {
      const v = f[p].add.trim().toLowerCase();
      if (!v) return;
      patch({ [p]: { [listKey(p)]: [...S.value[p][listKey(p)], v] } }).then(r => { if (r) f[p].add = ''; });
    }
    const removeItem = (p, v) => patch({ [p]: { [listKey(p)]: S.value[p][listKey(p)].filter(x => x !== v) } });
    function setRole(v) {
      if (v === 'admin') {
        dialog.value = { title: 'Rôle Admin par défaut', text: 'Chaque compte créé automatiquement par Google ou GitHub serait admin : il configurerait le cockpit, les comptes et les machines. À réserver à une organisation de confiance.', ok: 'Choisir Admin', danger: true,
          run: () => patch({ default_role: 'admin' }, 'Rôle par défaut : Admin.') };
        return;
      }
      patch({ default_role: v }, 'Rôle par défaut enregistré.');
    }
    const anySso = computed(() => !!S.value && (S.value.google.enabled || S.value.github.enabled));
    return { S, err, f, busy, dirty, save, test, toggle, addItem, removeItem, setRole, patch, anySso, dialog, copy, SSO_NAME, SVG };
  },
  template: `<div class="sso-settings">
  <div v-if="err" class="srv-fb bad" role="alert">{{ err }}</div>
  <template v-if="S">
  <div class="setting"><div class="between nw"><div><b style="font-weight:650">Connexion par mot de passe</b><div class="help" style="margin:2px 0 0">{{ !anySso ? 'Seule méthode tant qu’aucun SSO n’est actif : 12 caractères au minimum, délai croissant après 5 échecs.' : S.password_users ? 'Ouverte à tous, en plus du SSO.' : 'Réservée aux admins (accès de secours) ; les autres se connectent avec Google ou GitHub.' }}</div></div>
    <button class="toggle" :class="{on: S.password_users}" :aria-pressed="S.password_users" aria-label="Connexion par mot de passe pour les utilisateurs" :disabled="!anySso" :title="!anySso ? 'Active d’abord Google ou GitHub (RG_16_14)' : null" @click="patch({password_users: !S.password_users}, S.password_users ? 'Mot de passe réservé aux admins.' : 'Mot de passe rouvert à tous.')"></button></div></div>
  <div v-for="p in ['google','github']" :key="p" class="setting sso-p">
    <div class="between nw"><div><b style="font-weight:650">SSO {{ SSO_NAME[p] }}</b><div class="help" style="margin:2px 0 0">{{ p==='google' ? 'OpenID Connect, flux code avec PKCE ; e-mail vérifié exigé.' : 'OAuth 2.0 ; e-mail principal vérifié, organisations contrôlées à chaque connexion.' }}</div></div>
      <div class="row nw" style="gap:8px"><span class="badge" :class="S[p].enabled ? 'good' : S[p].tested ? 'warn' : 'off'"><span class="dot"></span>{{ S[p].enabled ? 'actif' : S[p].tested ? 'testé, coupé' : S[p].client_id && S[p].secret_set ? 'à tester' : 'non configuré' }}</span>
        <button class="toggle" :class="{on: S[p].enabled}" :aria-pressed="S[p].enabled" :aria-label="'SSO ' + SSO_NAME[p]" :disabled="!S[p].enabled && !S[p].tested" :title="!S[p].enabled && !S[p].tested ? 'Teste d’abord la connexion (RG_16_16)' : null" @click="toggle(p)"></button></div></div>
    <div class="form-grid sso-form">
      <div><label class="label" :for="'sso-id-' + p">Client ID</label><input :id="'sso-id-' + p" class="input mono" v-model="f[p].client_id" autocomplete="off" spellcheck="false"></div>
      <div><label class="label" :for="'sso-sec-' + p">Secret client</label><input :id="'sso-sec-' + p" class="input mono" type="password" v-model="f[p].secret" autocomplete="new-password" :placeholder="S[p].secret_set ? 'défini · laisser vide pour le garder' : 'à saisir'"></div>
      <div class="span2"><span class="label">Adresse de retour à déclarer chez {{ SSO_NAME[p] }}</span><div class="row nw" style="gap:6px"><code class="codebox mono" style="flex:1;margin:0">{{ S[p].redirect_uri }}</code><button type="button" class="btn sm icon ghost" :aria-label="'Copier l’adresse de retour ' + SSO_NAME[p]" @click="copy(S[p].redirect_uri)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.copy"></svg></button></div></div>
      <div class="span2"><span class="label">{{ p==='google' ? 'Domaines autorisés (claim hd)' : 'Organisations autorisées' }}</span>
        <div class="row" style="gap:6px"><span v-for="v in S[p][p==='google' ? 'domains' : 'orgs']" :key="v" class="chip mono">{{ v }}<button type="button" class="x" :aria-label="'Retirer ' + v" @click="removeItem(p, v)">×</button></span>
          <input class="input" style="width:200px;min-height:32px;font-size:13.5px" v-model="f[p].add" :placeholder="p==='google' ? 'exemple.fr' : 'organisation'" :aria-label="p==='google' ? 'Ajouter un domaine' : 'Ajouter une organisation'" @keydown.enter.prevent="addItem(p)"><button type="button" class="btn sm ghost" @click="addItem(p)">Ajouter</button></div>
        <div class="help" style="margin:4px 0 0">{{ (p==='google' ? S[p].domains : S[p].orgs).length ? '' : p==='google' ? 'Liste vide : aucun filtre de domaine ; l’invitation reste exigée (RG_16_18).' : 'Liste vide : aucune organisation exigée.' }}</div></div>
      <div class="span2 row" style="gap:8px;justify-content:flex-end"><button type="button" class="btn sm" :disabled="!dirty(p) || busy===p" @click="save(p)">Enregistrer</button><button type="button" class="btn sm primary" :disabled="!(f[p].client_id && (S[p].secret_set || f[p].secret)) || busy===p" @click="test(p)">Tester la connexion</button></div>
    </div>
  </div>
  <div class="setting"><div class="between nw"><div><b style="font-weight:650">Création automatique des comptes SSO</b><div class="help" style="margin:2px 0 0">{{ S.auto_create ? 'Un compte inconnu est créé à sa première connexion, au rôle par défaut, et inscrit au journal d’audit.' : 'Coupée : une invitation à cette adresse est requise.' }}</div></div><button class="toggle" :class="{on: S.auto_create}" :aria-pressed="S.auto_create" aria-label="Création automatique des comptes SSO" @click="patch({auto_create: !S.auto_create}, S.auto_create ? 'Création automatique coupée.' : 'Création automatique activée.')"></button></div>
    <label v-if="S.auto_create" class="between nw" style="margin-top:10px"><span class="t2">Rôle par défaut</span><select class="input" style="width:auto;min-height:34px;font-size:14px" :value="S.default_role" aria-label="Rôle par défaut des comptes SSO" @change="setRole($event.target.value); $event.target.value = S.default_role"><option value="user">Utilisateur</option><option value="superviseur">Superviseur</option><option value="admin">Admin</option></select></label></div>
  <p class="help" style="margin:4px 0 0">Le SSO passe par le navigateur ; dans l’application de bureau, connecte-toi par mot de passe (et second facteur).</p>
  </template>
  <confirm-dialog v-if="dialog" :d="dialog" @close="dialog=null"/>
</div>`,
});

/* ---------- mode serveur : second facteur TOTP (RG_29_15), dans Mon compte ---------- */
app.component('srv-mfa-card', {
  setup() {
    const me = computed(() => me_());
    const st = computed(() => SRV.mfa || { enabled: false, enabled_at: null, recovery_left: 0 });
    const required = computed(() => me.value?.role === 'admin' && SRV.settings.require_2fa_admins);
    // step : setup (QR code et code de contrôle), codes (codes de secours à garder), off (désactiver), regen (nouveaux codes).
    const m = reactive({ step: null, secret: '', uri: '', qr: '', code: '', password: '', err: '', busy: false, codes: [] });
    const group = s => s.replace(/(.{4})/g, '$1 ').trim();
    async function start() {
      Object.assign(m, { step: 'setup', secret: '', uri: '', qr: '', code: '', err: '', codes: [] });
      try {
        const r = await SRVX.api('/auth/2fa/setup', { body: {} });
        Object.assign(m, { secret: r.secret, uri: r.uri });
        const qrcode = await window.STTRich.load('qrcode');
        const q = qrcode(0, 'M'); q.addData(r.uri); q.make();
        m.qr = q.createSvgTag({ cellSize: 4, margin: 3, scalable: true, alt: 'QR code du second facteur' });
      } catch (e) { m.err = e.message; }
    }
    async function call(path, body, after) {
      m.err = ''; m.busy = true;
      try { const r = await SRVX.api(path, { body }); if (r.mfa) SRV.mfa = r.mfa; after(r); }
      catch (e) { m.err = e.message; } finally { m.busy = false; }
    }
    const enable = () => call('/auth/2fa/enable', { code: m.code }, r => {
      Object.assign(m, { step: 'codes', codes: r.recovery_codes, code: '', secret: '', uri: '', qr: '' }); toast('Second facteur activé.', 'good');
      // Les écrans d'admin, fermés tant qu'il manquait, se rechargent.
      if (required.value) srvHydrate(true);
    });
    const disable = () => call('/auth/2fa/disable', { password: m.password, code: m.code }, () => { Object.assign(m, { step: null, code: '', password: '' }); toast('Second facteur désactivé.', 'warn'); });
    const regen = () => call('/auth/2fa/recovery', { code: m.code }, r => { Object.assign(m, { step: 'codes', codes: r.recovery_codes, code: '' }); toast('Nouveaux codes de secours : les anciens ne servent plus.', 'good'); });
    const open = step => Object.assign(m, { step, code: '', password: '', err: '', codes: [] });
    const close = () => Object.assign(m, { step: null, secret: '', uri: '', qr: '', code: '', password: '', err: '', codes: [] });
    const codesText = () => `STT Cockpit · codes de secours de ${me.value?.email || ''}\nChacun ne sert qu'une fois.\n\n${m.codes.join('\n')}\n`;
    function download() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([codesText()], { type: 'text/plain' }));
      a.download = 'stt-cockpit-codes-de-secours.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    const since = t => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    return { me, st, required, m, group, start, enable, disable, regen, open, close, download, copy, codesText, since, SVG };
  },
  template: `<section class="card pad mfa-card" aria-labelledby="ac-mfa">
  <div class="between"><div><h2 id="ac-mfa" class="h2">Second facteur</h2>
      <p class="help" style="margin:2px 0 0">Un code à six chiffres de ton application d’authentification (Aegis, Google Authenticator, 1Password, Bitwarden…), en plus du mot de passe.</p></div>
    <span class="badge" :class="st.enabled ? 'good' : required ? 'bad' : 'off'"><span class="dot"></span>{{ st.enabled ? 'actif' : required ? 'obligatoire, inactif' : 'inactif' }}</span></div>
  <div v-if="required && !st.enabled" class="srv-fb bad" role="alert" style="margin-top:12px">Le second facteur est obligatoire pour les admins : les écrans de configuration restent fermés tant qu’il n’est pas actif.</div>
  <div class="row" style="gap:8px;margin-top:12px">
    <template v-if="st.enabled">
      <span class="help" style="margin:0">Actif depuis le {{ since(st.enabled_at) }} · {{ st.recovery_left }} code{{ st.recovery_left > 1 ? 's' : '' }} de secours restant{{ st.recovery_left > 1 ? 's' : '' }}</span>
      <span class="grow"></span>
      <button class="btn sm" @click="open('regen')">Nouveaux codes de secours</button>
      <button class="btn sm ghost" :disabled="required" :title="required ? 'Obligatoire pour les admins : il ne se désactive pas.' : null" @click="open('off')">Désactiver</button>
    </template>
    <button v-else class="btn primary" @click="start"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.shield"></svg>Activer le second facteur</button>
  </div>
  <p v-if="st.enabled && st.recovery_left <= 3" class="help warn" style="margin:8px 0 0">Il te reste peu de codes de secours : génère-en de nouveaux.</p>

  <modal-box v-if="m.step==='setup'" title="Activer le second facteur" @close="close">
    <ol class="mfa-steps">
      <li>Ouvre ton application d’authentification et scanne ce QR code.</li>
      <li>Ou saisis la clé à la main : compte TOTP, 6 chiffres, 30 secondes.</li>
      <li>Saisis le code qu’elle affiche.</li>
    </ol>
    <div class="mfa-qr" role="img" aria-label="QR code à scanner"><div v-if="m.qr" v-html="m.qr"></div><span v-else class="help">QR code…</span></div>
    <div v-if="m.secret"><span class="label">Clé</span><div class="row nw" style="gap:6px"><code class="codebox mono mfa-secret">{{ group(m.secret) }}</code><button type="button" class="btn sm icon ghost" aria-label="Copier la clé" @click="copy(m.secret)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="SVG.copy"></svg></button></div></div>
    <form @submit.prevent="enable"><label class="label" for="mfa-code">Code de l’application</label>
      <div class="row nw" style="gap:8px"><input id="mfa-code" class="input mono mfa-code" v-model="m.code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456">
        <button class="btn primary" type="submit" :disabled="m.busy || !m.secret">Activer</button></div></form>
    <p v-if="m.err" class="err" role="alert" style="margin:0">{{ m.err }}</p>
    <p class="help" style="margin:0">Ensuite, dix codes de secours te seront montrés une seule fois : ils remplacent le téléphone s’il est perdu.</p>
  </modal-box>

  <modal-box v-if="m.step==='codes'" title="Tes codes de secours" @close="close">
    <p class="help" style="margin:0">Garde-les hors du cockpit (gestionnaire de mots de passe, papier). Chacun ne sert qu’une fois ; ils ne seront plus montrés.</p>
    <ul class="mfa-codes mono" aria-label="Codes de secours"><li v-for="c in m.codes" :key="c">{{ c }}</li></ul>
    <div class="row" style="gap:8px"><button class="btn sm" @click="copy(codesText())">Copier</button><button class="btn sm" @click="download">Télécharger (.txt)</button></div>
    <template #foot><button class="btn primary" @click="close">J’ai mis mes codes de côté</button></template>
  </modal-box>

  <modal-box v-if="m.step==='off'" title="Désactiver le second facteur" @close="close">
    <form class="form-grid" style="padding:0" @submit.prevent="disable">
      <div class="span2"><label class="label" for="mfa-pw">Mot de passe</label><input id="mfa-pw" class="input" type="password" v-model="m.password" autocomplete="current-password"></div>
      <div class="span2"><label class="label" for="mfa-off">Code de l’application, ou code de secours</label><input id="mfa-off" class="input mono" v-model="m.code" autocomplete="one-time-code" maxlength="14"></div>
      <p v-if="m.err" class="err span2" role="alert" style="margin:0">{{ m.err }}</p>
      <div class="span2 row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn ghost" @click="close">Annuler</button><button class="btn" type="submit" style="color:var(--bad)" :disabled="m.busy">Désactiver</button></div>
    </form>
  </modal-box>

  <modal-box v-if="m.step==='regen'" title="Nouveaux codes de secours" @close="close">
    <form @submit.prevent="regen"><p class="help" style="margin:0 0 10px">Les codes actuels ne serviront plus. Confirme avec un code de l’application.</p>
      <label class="label" for="mfa-regen">Code de l’application, ou code de secours</label>
      <div class="row nw" style="gap:8px"><input id="mfa-regen" class="input mono" v-model="m.code" autocomplete="one-time-code" maxlength="14"><button class="btn primary" type="submit" :disabled="m.busy">Générer</button></div></form>
    <p v-if="m.err" class="err" role="alert" style="margin:0">{{ m.err }}</p>
  </modal-box>
</section>`,
});

app.component('account-view', {
  setup() {
    let scroller = null;
    const onScroll = () => {
      const sec = document.querySelectorAll('.acct section')[3];
      if (!scroller || !sec) return;
      const top = sec.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      screenUi.compteSec = top < scroller.clientHeight * 0.5 ? 18 : 17;
    };
    onMounted(() => { scroller = document.querySelector('.content'); scroller?.addEventListener('scroll', onScroll, { passive: true }); screenUi.compteSec = location.hash.includes('preferences') ? 18 : 17; onScroll(); });
    onBeforeUnmount(() => { scroller?.removeEventListener('scroll', onScroll); screenUi.compteSec = 17; });
    const me = computed(() => store.users.find(u => u.id === store.session));
    const f = reactive({ username: me.value.username, first: me.value.first, last: me.value.last, email: me.value.email });
    const ferr = reactive({}), avTab = ref(me.value.avatar.kind), metric = ref('t'), heat = ref('p'), editing = ref(null), importBox = ref(false), importTxt = ref(''), importErr = ref('');
    const pw = reactive({ open: false, cur: '', n1: '', n2: '' }), pwErr = ref('');
    const loc = computed(() => LOCALE[me.value.prefs.lang] || 'fr-FR');
    const dirty = computed(() => (SRV.on ? ['first', 'last'] : ['username', 'first', 'last', 'email']).some(k => f[k] !== me.value[k]));
    // Mode serveur : le nom est enregistré sur le serveur ; l'e-mail, identifiant de connexion, ne change pas ici.
    async function srvSaveProfile() {
      if (!f.first.trim()) return (ferr.first = 'Prénom requis.');
      const name = [f.first.trim(), f.last.trim()].filter(Boolean).join(' ');
      const r = await srvTry(() => SRVX.api('/auth/me', { method: 'PATCH', body: { name } }), 'Profil enregistré.');
      if (r) { srvUpsert(store.users, srvUser({ ...r.user })); Object.assign(f, { first: me.value.first, last: me.value.last }); }
    }
    async function closeOthers() {
      const r = await srvTry(() => SRVX.api('/auth/sessions/close-others', { body: {} }));
      if (r) toast(r.closed ? `${r.closed} autre${r.closed > 1 ? 's' : ''} session${r.closed > 1 ? 's' : ''} fermée${r.closed > 1 ? 's' : ''}.` : 'Aucune autre session ouverte.', 'good');
    }
    // Activité du compte : six mois d'après le serveur (prompts, tokens, temps machine), par jour local.
    if (SRV.on) SRVX.api(`/usage/me/days?since=${Date.now() - 190 * 86400e3}&tz=${new Date().getTimezoneOffset()}`).then(r => { store.activity[me.value.id] = r.days; }).catch(() => {});
    function saveProfile() {
      Object.keys(ferr).forEach(k => delete ferr[k]);
      if (SRV.on) return srvSaveProfile();
      const un = f.username.trim().toLowerCase(), e = f.email.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(un)) ferr.username = '3 à 32 caractères : lettres minuscules, chiffres, point, tiret.';
      else if (store.users.some(u => u.id !== me.value.id && u.username === un)) ferr.username = 'Identifiant déjà pris.';
      if (!f.first.trim()) ferr.first = 'Prénom requis.';
      if (!f.last.trim()) ferr.last = 'Nom requis.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254) ferr.email = 'Adresse e-mail invalide.';
      else if (store.users.some(u => u.id !== me.value.id && u.email === e)) ferr.email = 'Adresse déjà utilisée par un autre compte.';
      if (Object.keys(ferr).length) return;
      const mailChanged = e !== me.value.email;
      Object.assign(me.value, { username: un, first: f.first.trim(), last: f.last.trim(), email: e, name: f.first.trim() + ' ' + f.last.trim() });
      Object.assign(f, { username: un, email: e });
      toast(mailChanged ? 'Profil enregistré. Un lien de vérification part vers la nouvelle adresse (simulation).' : 'Profil enregistré.', 'good');
    }
    async function changePwd() {
      pwErr.value = '';
      if (SRV.on) {
        if (pw.n1.length < 12 || newStrength.value.grade < 2) return (pwErr.value = 'Nouveau mot de passe trop faible : 12 caractères et niveau « Moyen » au minimum.');
        if (pw.n1 !== pw.n2) return (pwErr.value = 'Les deux saisies diffèrent.');
        try {
          const r = await SRVX.api('/auth/password', { body: { current: pw.cur, password: pw.n1 } });
          Object.assign(pw, { open: false, cur: '', n1: '', n2: '' });
          toast(`Mot de passe changé.${r.closed ? ` ${r.closed} autre${r.closed > 1 ? 's' : ''} session${r.closed > 1 ? 's' : ''} fermée${r.closed > 1 ? 's' : ''}.` : ''}`, 'good');
        } catch (x) { pwErr.value = x.message; }
        return;
      }
      const u = me.value, ok = u.pwHash ? (await hashPwd(u.email, pw.cur)) === u.pwHash : pw.cur === 'demo';
      if (!ok) return (pwErr.value = 'Mot de passe actuel incorrect.');
      if (pw.n1.length < 12 || newStrength.value.grade < 2) return (pwErr.value = 'Nouveau mot de passe trop faible : 12 caractères et niveau « Moyen » au minimum.');
      if (pw.n1 !== pw.n2) return (pwErr.value = 'Les deux saisies diffèrent.');
      u.pwHash = await hashPwd(u.email, pw.n1); Object.assign(pw, { open: false, cur: '', n1: '', n2: '' }); toast('Mot de passe changé. Les autres sessions sont fermées.', 'good');
    }
    const newStrength = computed(() => pwdStrength(pw.n1, [me.value.username, me.value.first, me.value.last]));
    function setAv(kind, extra = {}) { me.value.avatar = { ...me.value.avatar, kind, ...extra }; }
    async function onPhoto(ev) {
      const file = ev.target.files?.[0]; ev.target.value = '';
      if (!file) return;
      if (!/^image\//.test(file.type)) return toast('Choisis une image.', 'bad');
      if (file.size > 8e6) return toast('Image trop lourde (8 Mo au plus).', 'bad');
      try { setAv('photo', { photo: await shrinkImage(file) }); toast('Photo mise à jour.', 'good'); } catch (e) { toast('Image illisible.', 'bad'); }
    }
    const portraits = Object.entries(D.icons).filter(([, v]) => v.cat === 'portrait');
    // activité
    const days = computed(() => activityDays(me.value, WEEKS));
    const weeks = computed(() => Array.from({ length: WEEKS }, (_, i) => { const w = days.value.slice(i * 7, i * 7 + 7); return { start: w[0].d, p: w.reduce((a, x) => a + x.p, 0), h: w.reduce((a, x) => a + x.h, 0), t: w.reduce((a, x) => a + x.t, 0), m: w.reduce((a, x) => a + x.m, 0) }; }));
    const METRICS = { t: ['Tokens', v => fmtTok(v)], m: ['Temps machine', v => fmtDur(v)], h: ['Temps humain', v => fmtDur(v)], p: ['Prompts', v => String(v)] };
    // Le serveur ne mesure pas le temps humain : pas de courbe vide.
    if (SRV.on) delete METRICS.h;
    const wmax = computed(() => Math.max(1, ...weeks.value.map(w => w[metric.value])));
    const kpi = computed(() => {
      const k = metric.value, w = weeks.value, cur = w[w.length - 1][k], avg = w.slice(0, -1).reduce((a, x) => a + x[k], 0) / (w.length - 1);
      const last4 = w.slice(-5, -1).reduce((a, x) => a + x[k], 0), prev4 = w.slice(-9, -5).reduce((a, x) => a + x[k], 0);
      return { cur, avg, total: w.reduce((a, x) => a + x[k], 0), trend: prev4 ? Math.round((last4 / prev4 - 1) * 100) : 0, cost: w.reduce((a, x) => a + x.t, 0) / 1e6 * 7.5 };
    });
    const monthLabel = (d, i, arr) => (i === 0 || d.getMonth() !== arr[i - 1].getMonth() ? d.toLocaleDateString(loc.value, { month: 'short' }) : '');
    const weekMonths = computed(() => weeks.value.map((w, i, a) => monthLabel(w.start, i, a.map(x => x.start))));
    const levels = computed(() => {
      const vals = days.value.map(d => d[heat.value]).filter(v => v > 0).sort((a, b) => a - b);
      const q = f => vals[Math.floor(f * (vals.length - 1))] || 0;
      return [q(.25), q(.5), q(.75)];
    });
    const lvl = v => (v <= 0 ? 0 : v <= levels.value[0] ? 1 : v <= levels.value[1] ? 2 : v <= levels.value[2] ? 3 : 4);
    const heatStats = computed(() => {
      const past = days.value.filter(d => !d.future), act = past.filter(d => d[heat.value] > 0);
      let best = 0, run = 0; for (const d of past) { run = d[heat.value] > 0 ? run + 1 : 0; best = Math.max(best, run); }
      const peak = act.reduce((a, d) => (d[heat.value] > (a?.[heat.value] || 0) ? d : a), null);
      return { active: act.length, best, peak };
    });
    const dayTitle = d => `${d.d.toLocaleDateString(loc.value, { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.p} prompt${d.p > 1 ? 's' : ''} · ${fmtDur(d.h)} de travail`;
    const dows = computed(() => Array.from({ length: 7 }, (_, i) => { const d = new Date(2024, 0, 1 + i); return i % 2 === 0 ? d.toLocaleDateString(loc.value, { weekday: 'short' }) : ''; }));
    // thèmes de saisie
    const themes = computed(() => [...PT_PRESETS, ...me.value.prefs.promptThemes]);
    const curTheme = computed(() => promptTheme(me.value));
    function pickTheme(t) { me.value.prefs.promptTheme = t.id; }
    function copyTheme(t) { const c = { ...clone(t), id: 'pt-' + hex(3), name: t.name + ' (copie)', preset: false }; me.value.prefs.promptThemes.push(c); me.value.prefs.promptTheme = c.id; editing.value = c.id; }
    function delTheme(t) { const a = me.value.prefs.promptThemes; a.splice(a.indexOf(t), 1); if (me.value.prefs.promptTheme === t.id) me.value.prefs.promptTheme = 'cockpit'; if (editing.value === t.id) editing.value = null; }
    const edited = computed(() => me.value.prefs.promptThemes.find(t => t.id === editing.value));
    const ratio = computed(() => (edited.value ? contrast(edited.value.bg, edited.value.fg) : 0));
    function exportTheme(t) { const { id, preset, ...rest } = t; copy(JSON.stringify(rest, null, 2)); }
    function importTheme() {
      importErr.value = '';
      try {
        const o = JSON.parse(importTxt.value), hexOk = x => /^#[0-9a-f]{6}$/i.test(x);
        if (!FONTS[o.font] || !(o.size >= 12 && o.size <= 22) || !(o.lh >= 1.2 && o.lh <= 2) || ![o.bg, o.fg, o.accent].every(hexOk)) throw new Error('champs invalides');
        const t = { id: 'pt-' + hex(3), name: String(o.name || 'Thème importé').slice(0, 40), font: o.font, size: +o.size, lh: +o.lh, bg: o.bg, fg: o.fg, accent: o.accent, preset: false };
        me.value.prefs.promptThemes.push(t); me.value.prefs.promptTheme = t.id; importBox.value = false; importTxt.value = ''; toast('Thème importé.', 'good');
      } catch (e) { importErr.value = 'Thème illisible : ' + e.message + '. Attendu : name, font (' + Object.keys(FONTS).join(', ') + '), size 12–22, lh 1.2–2, bg, fg, accent en #rrggbb.'; }
    }
    const sample = '@Camille prépare un plan pour l’export CSV de la télémétrie.\n– colonnes : horodatage, capteur, valeur, unité ;\n– revue de sécurité par @Yann avant la mise en production.';
    const enrollOpen = ref(false);
    const myMachines = computed(() => SRV.machines.filter(m => m.owner_id === me.value?.id));
    return { enrollOpen, myMachines, srvMachineOs, runnerCard, SRV, closeOthers, me, f, ferr, dirty, saveProfile, pw, pwErr, changePwd, newStrength, avTab, setAv, onPhoto, portraits, GRAD, D, weeks, metric, METRICS, wmax, kpi, weekMonths, heat, days, lvl, heatStats, dayTitle, dows, themes, curTheme, pickTheme, copyTheme, delTheme, editing, edited, ratio, exportTheme, importBox, importTxt, importErr, importTheme, sample, ptVars, FONTS, LANGS, fmtTok, fmtDur, SVG, WEEKS, loc };
  },
  template: `<div class="acct">
  <div class="between"><div><h1 class="h1">Mon compte</h1><p class="sub">Ton profil, ton activité et tes préférences d’affichage.</p></div><span class="badge" :class="roleCls(me.role)">{{ ROLES[me.role] }}</span></div>

  <section class="card acct-profile">
    <div class="av-box">
      <user-av :u="me" :size="96"/>
      <div class="seg" role="group" aria-label="Type d’avatar"><button :class="{on: avTab==='initiales'}" @click="avTab='initiales'; setAv('initiales')">Initiales</button><button :class="{on: avTab==='icone'}" @click="avTab='icone'; setAv('icone', {icon: me.avatar.icon || 'robot', color: me.avatar.color || 'cyan'})">Icône</button><button :class="{on: avTab==='photo'}" @click="avTab='photo'">Photo</button></div>
      <div v-if="avTab==='initiales'" class="swatches" role="group" aria-label="Couleur des initiales" style="justify-content:center"><button v-for="g in GRAD" :key="g" :class="{on: me.grad===g}" :style="{background: 'linear-gradient(135deg,' + g + ')', '--c': g.split(',')[0]}" :aria-pressed="me.grad===g" @click="me.grad=g" aria-label="Dégradé"></button></div>
      <template v-if="avTab==='icone'">
        <div class="icgrid" style="max-height:132px;width:100%"><button v-for="[k,v] in portraits" :key="k" :class="{on: me.avatar.icon===k}" :title="v.label" :aria-label="v.label" @click="setAv('icone', {icon: k})"><ai-icon :icon="k" :color="me.avatar.color || 'cyan'" :size="30"/></button></div>
        <div class="swatches" style="justify-content:center"><button v-for="(c,k) in D.colors" :key="k" :class="{on: me.avatar.color===k}" :style="{background: 'linear-gradient(135deg,' + c[1] + ',' + c[2] + ')', '--c': c[1]}" :aria-label="c[0]" @click="setAv('icone', {color: k})"></button></div>
      </template>
      <div v-if="avTab==='photo'" style="display:grid;gap:8px;justify-items:center">
        <label class="btn sm" style="cursor:pointer">Choisir une image<input type="file" accept="image/*" class="sr" @change="onPhoto"></label>
        <span class="help" style="margin:0;text-align:center">Recadrée en carré, 160 px. Reste dans ce navigateur.</span>
        <button v-if="me.avatar.photo" class="btn sm ghost" @click="me.avatar.photo=null; setAv('initiales'); avTab='initiales'">Retirer la photo</button>
      </div>
    </div>
    <form class="form-grid" style="padding:0" @submit.prevent="saveProfile" novalidate>
      <div v-if="!SRV.on"><label class="label" for="ac-user">Nom d’utilisateur</label><div class="affix"><input id="ac-user" class="input" :class="{bad: ferr.username}" v-model="f.username" autocomplete="username" style="padding-left:28px"><span style="left:12px;right:auto">@</span></div><div v-if="ferr.username" class="err">{{ ferr.username }}</div><div v-else class="help">Sert à te mentionner dans les fils partagés.</div></div>
      <div><label class="label" for="ac-mail">Adresse e-mail</label><input id="ac-mail" class="input" :class="{bad: ferr.email}" type="email" v-model="f.email" autocomplete="email" :readonly="SRV.on"><div v-if="ferr.email" class="err">{{ ferr.email }}</div><div v-else-if="SRV.on" class="help">Sert à te connecter ; elle ne change pas ici.</div></div>
      <div><label class="label" for="ac-first">Prénom</label><input id="ac-first" class="input" :class="{bad: ferr.first}" v-model="f.first" autocomplete="given-name"><div v-if="ferr.first" class="err">{{ ferr.first }}</div></div>
      <div><label class="label" for="ac-last">Nom</label><input id="ac-last" class="input" :class="{bad: ferr.last}" v-model="f.last" autocomplete="family-name"><div v-if="ferr.last" class="err">{{ ferr.last }}</div></div>
      <div class="span2 between"><div class="row" style="gap:6px"><span class="help" style="margin:0">Connexion</span><span v-for="m in me.methods" :key="m" class="badge">{{ {google:'Google', github:'GitHub', mdp:'Mot de passe'}[m] }}</span><button v-if="!SRV.on || me.methods.includes('mdp')" type="button" class="btn sm ghost" @click="pw.open=!pw.open">{{ pw.open ? 'Fermer' : 'Changer de mot de passe' }}</button><button v-if="SRV.on" type="button" class="btn sm ghost" @click="closeOthers" title="Ferme les sessions de tes autres navigateurs et appareils (RG_29_14)">Fermer mes autres sessions</button></div>
        <button class="btn primary" type="submit" :disabled="!dirty">Enregistrer le profil</button></div>
      <div v-if="pw.open" class="span2 card pad" style="display:grid;gap:10px;background:var(--bg-2)">
        <div class="form-grid" style="padding:0">
          <div class="span2"><label class="label" for="pw-cur">Mot de passe actuel</label><input id="pw-cur" class="input" type="password" v-model="pw.cur" autocomplete="current-password"><div class="help" v-if="!SRV.on && !me.pwHash">Comptes de démo : demo</div></div>
          <div><label class="label" for="pw-n1">Nouveau mot de passe</label><input id="pw-n1" class="input" type="password" v-model="pw.n1" autocomplete="new-password"><pwd-meter :s="newStrength"/></div>
          <div><label class="label" for="pw-n2">Confirmation</label><input id="pw-n2" class="input" type="password" v-model="pw.n2" autocomplete="new-password"><div v-if="pw.n2" class="help" :style="{color: pw.n2===pw.n1 ? 'var(--good)' : 'var(--warn)'}">{{ pw.n2===pw.n1 ? '✓ Les deux saisies correspondent.' : 'Les deux saisies ne correspondent pas encore.' }}</div></div>
        </div>
        <div v-if="pwErr" class="err" style="margin:0">{{ pwErr }}</div>
        <div><button type="button" class="btn" @click="changePwd">Changer le mot de passe</button></div>
      </div>
    </form>
  </section>

  <srv-mfa-card v-if="SRV.on"/>

  <section v-if="SRV.on" class="card pad" aria-labelledby="ac-machines">
    <div class="between"><div><h2 id="ac-machines" class="h2">Mes machines</h2><p class="help" style="margin:2px 0 0">Rattachées à ton compte : elles servent d’abord tes demandes.</p></div>
      <button v-if="SRV.settings.user_enroll || me.role==='admin'" class="btn" @click="enrollOpen=true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" v-html="SVG.plus"></svg>Enrôler une de mes machines</button></div>
    <div v-if="myMachines.length" class="acct-machines">
      <button v-for="m in myMachines" :key="m.uuid" class="acct-machine" :aria-label="'Fiche du runner ' + m.name" @click="runnerCard=m.uuid">
        <span class="badge" :class="m.online ? 'good' : 'off'"><span class="dot"></span>{{ m.online ? 'en ligne' : 'hors ligne' }}</span>
        <b>{{ m.name }}</b><span class="muted">{{ srvMachineOs(m) }} · {{ m.running || 0 }} / {{ m.slots }} slots{{ m.reserved ? ' · réservée à toi' : '' }}</span>
      </button>
    </div>
    <p v-else class="help" style="margin:10px 0 0">{{ SRV.settings.user_enroll || me.role==='admin' ? 'Aucune machine rattachée : enrôles-en une pour faire tourner tes demandes chez toi.' : 'Aucune machine rattachée. Les admins enrôlent les machines et peuvent t’en rattacher une.' }}</p>
    <srv-enroll v-if="enrollOpen" @close="enrollOpen=false"/>
  </section>

  <section class="card pad">
    <div class="between"><div><h2 class="h2">Ma consommation, semaine par semaine</h2><p class="help" style="margin:2px 0 0">{{ SRV.on ? 'Six derniers mois, d’après le serveur.' : 'Six derniers mois · historique antérieur simulé pour la démo, aujourd’hui réel.' }}</p></div>
      <div class="seg" role="group" aria-label="Mesure"><button v-for="(m,k) in METRICS" :key="k" :class="{on: metric===k}" @click="metric=k">{{ m[0] }}</button></div></div>
    <div class="kpis4">
      <div><small>Cette semaine</small><b>{{ METRICS[metric][1](kpi.cur) }}</b></div>
      <div><small>Moyenne par semaine</small><b>{{ METRICS[metric][1](kpi.avg) }}</b></div>
      <div><small>4 dernières semaines</small><b :class="kpi.trend >= 0 ? 'good' : 'warn'">{{ kpi.trend >= 0 ? '+' : '' }}{{ kpi.trend }} %</b></div>
      <div><small>Équiv. coût sur 6 mois</small><b>{{ kpi.cost.toFixed(0) }} $</b></div>
    </div>
    <div class="wk" role="img" :aria-label="METRICS[metric][0] + ' par semaine sur ' + WEEKS + ' semaines'">
      <div class="wk-bars"><div v-for="(w,i) in weeks" :key="i" class="wk-col" :title="'Semaine du ' + w.start.toLocaleDateString(loc, {day:'numeric', month:'short'}) + ' : ' + METRICS[metric][1](w[metric])"><i :class="{cur: i===weeks.length-1}" :style="{height: Math.max(1.5, w[metric]/wmax*100) + '%'}"></i></div></div>
      <div class="wk-lab"><span v-for="(m,i) in weekMonths" :key="i">{{ m }}</span></div>
    </div>
  </section>

  <section class="card pad">
    <div class="between"><div><h2 class="h2">Intensité de mes séances</h2><p class="help" style="margin:2px 0 0">{{ heatStats.active }} jours actifs · plus longue série {{ heatStats.best }} jours<span v-if="heatStats.peak"> · pic le {{ heatStats.peak.d.toLocaleDateString(loc, {day:'numeric', month:'long'}) }}</span></p></div>
      <div class="seg" role="group" aria-label="Séances"><button :class="{on: heat==='p'}" @click="heat='p'">Séances de prompt</button><button v-if="!SRV.on" :class="{on: heat==='h'}" @click="heat='h'">Travail</button></div></div>
    <div class="heat-wrap">
      <div class="heat" :style="{gridTemplateColumns: '30px repeat(' + WEEKS + ', minmax(0,1fr))'}">
        <span></span><span v-for="(m,i) in weekMonths" :key="'m'+i" class="hm">{{ m }}</span>
        <template v-for="r in 7" :key="'r'+r">
          <span class="hd">{{ dows[r-1] }}</span>
          <i v-for="w in WEEKS" :key="w" :class="'l' + (days[(w-1)*7 + r-1].future ? 'x' : lvl(days[(w-1)*7 + r-1][heat]))" :title="days[(w-1)*7 + r-1].future ? '' : dayTitle(days[(w-1)*7 + r-1])"></i>
        </template>
      </div>
      <div class="row" style="justify-content:flex-end;gap:4px;margin-top:8px;font-size:12px" aria-hidden="true"><span class="muted">moins</span><i class="hl l0"></i><i class="hl l1"></i><i class="hl l2"></i><i class="hl l3"></i><i class="hl l4"></i><span class="muted">plus</span></div>
    </div>
  </section>

  <section class="card pad">
    <h2 class="h2">Préférences</h2>
    <div class="form-grid" style="padding:0;margin-top:12px">
      <div><label class="label" for="ac-lang">Langue</label><select id="ac-lang" class="input" v-model="me.prefs.lang"><option v-for="(l,k) in LANGS" :key="k" :value="k">{{ l }}</option></select>
        <div class="help">Les personas te répondent dans cette langue ; dates et heures suivent ce format. L’interface du prototype reste en français.</div></div>
      <div><span class="label">Thème d’affichage</span><div class="seg" role="group" aria-label="Thème d’affichage"><button :class="{on: me.prefs.theme==='clair'}" @click="me.prefs.theme='clair'">Clair</button><button :class="{on: me.prefs.theme==='sombre'}" @click="me.prefs.theme='sombre'">Sombre</button><button :class="{on: me.prefs.theme==='systeme'}" @click="me.prefs.theme='systeme'">Système</button></div>
        <div class="help">Système suit le réglage de ton appareil.</div></div>
      <div class="span2"><span class="label">Notifications</span>
        <label class="row" style="gap:10px"><button type="button" class="toggle" :class="{on: me.prefs.notifToast !== false}" :aria-pressed="me.prefs.notifToast !== false" aria-label="Alerte éphémère à l’arrivée d’une notification" @click="me.prefs.notifToast = me.prefs.notifToast === false"></button><span class="t2">Afficher une alerte éphémère à l’arrivée d’une notification</span></label>
        <div class="help">Les notifications restent dans la cloche de la barre du haut : tu ne vois que celles de tes projets, et celles d’administration si tu es admin.</div></div>
    </div>
  </section>

  <section class="card pad">
    <div class="between"><div><h2 class="h2">Thème de la zone de saisie</h2><p class="help" style="margin:2px 0 0">Police et couleurs de la zone où tu écris tes prompts. Copie un thème pour le modifier.</p></div>
      <button class="btn sm" @click="importBox=!importBox">Importer un thème</button></div>
    <div v-if="importBox" style="margin-top:12px;display:grid;gap:8px"><textarea class="input prompt-box" style="min-height:110px" v-model="importTxt" placeholder='{"name":"Mon thème","font":"jetbrains","size":15,"lh":1.6,"bg":"#101418","fg":"#e6e6e6","accent":"#ffb454"}' aria-label="Thème au format JSON"></textarea>
      <div v-if="importErr" class="err" style="margin:0">{{ importErr }}</div><div><button class="btn sm primary" @click="importTheme">Ajouter le thème</button></div></div>
    <div class="pt-list">
      <div v-for="t in themes" :key="t.id" class="pt" :class="{on: curTheme.id===t.id}">
        <button class="pt-sw" :style="{background: t.bg, color: t.fg, fontFamily: FONTS[t.font][1], borderColor: curTheme.id===t.id ? t.accent : null}" @click="pickTheme(t)" :aria-pressed="curTheme.id===t.id" :aria-label="'Choisir ' + t.name"><span style="font-size:20px">Aa</span><span :style="{color: t.accent}">@persona</span></button>
        <div class="pt-meta"><b>{{ t.name }}</b><span class="muted">{{ FONTS[t.font][0] }} · {{ t.size }} px</span></div>
        <div class="row" style="gap:4px"><button class="btn sm ghost" @click="copyTheme(t)">Copier</button><button v-if="!t.preset" class="btn sm ghost" @click="editing = editing===t.id ? null : t.id">{{ editing===t.id ? 'Fermer' : 'Modifier' }}</button><button class="btn sm ghost" @click="exportTheme(t)" title="Copier en JSON">JSON</button><button v-if="!t.preset" class="btn sm ghost" style="color:var(--bad)" @click="delTheme(t)">Supprimer</button></div>
      </div>
    </div>
    <div v-if="edited" class="pt-edit">
      <div class="form-grid" style="padding:0">
        <div><label class="label" for="pt-name">Nom</label><input id="pt-name" class="input" v-model="edited.name" maxlength="40"></div>
        <div><label class="label" for="pt-font">Police</label><select id="pt-font" class="input" v-model="edited.font"><option v-for="(v,k) in FONTS" :key="k" :value="k">{{ v[0] }}</option></select></div>
        <div><label class="label" for="pt-size">Taille · {{ edited.size }} px</label><input id="pt-size" type="range" min="12" max="22" step="1" v-model.number="edited.size" class="range"></div>
        <div><label class="label" for="pt-lh">Interligne · {{ edited.lh }}</label><input id="pt-lh" type="range" min="1.2" max="2" step="0.05" v-model.number="edited.lh" class="range"></div>
        <div class="span2 colors">
          <label v-for="c in [['bg','Fond'],['fg','Texte'],['accent','Accent et curseur']]" :key="c[0]" class="color"><input type="color" v-model="edited[c[0]]" :aria-label="c[1]"><span><b>{{ c[1] }}</b><input class="input mono" style="min-height:32px;font-size:13px;width:100px;padding:4px 8px" v-model.lazy="edited[c[0]]" :aria-label="c[1] + ' en hexadécimal'"></span></label>
        </div>
        <div class="span2 help" :style="{color: ratio >= 4.5 ? 'var(--good)' : 'var(--warn)', margin: 0}">Contraste texte et fond : {{ ratio.toFixed(1).replace('.', ',') }}:1 {{ ratio >= 7 ? '· excellent (AAA)' : ratio >= 4.5 ? '· conforme AA' : '· insuffisant, vise 4,5:1' }}</div>
      </div>
    </div>
    <div class="pt-preview" :style="ptVars(edited || curTheme)">
      <span class="label">Aperçu</span>
      <textarea class="ta" rows="3" :value="sample" readonly aria-label="Aperçu du thème" style="height:auto;padding-right:12px"></textarea>
      <label class="row" style="margin-top:10px;gap:10px"><button type="button" class="toggle" :class="{on: me.prefs.applyMine}" :aria-pressed="me.prefs.applyMine" aria-label="Appliquer aussi à mes messages" @click="me.prefs.applyMine=!me.prefs.applyMine"></button><span class="t2">Appliquer aussi à mes messages dans les fils</span></label>
    </div>
  </section>
</div>`,
});

/* ---------- application de bureau : barre d’état (lot D3, RG_37_55 à RG_37_59) ---------- */
// Tâches de l’utilisateur connecté qui tournent sur un runner. Au lot W, ces données viendront de l’API : seules
// myRunningTasks et traySnapshot changent, le reste du pont ne bouge pas.
function myRunningTasks() {
  const u = me_(); if (!u) return [];
  const out = [];
  for (const p of visibleProjects(u)) for (const w of allTasks(p.id)) {
    if ((w.uid || w.t.uid) !== u.id) continue;
    const m = runnerOfTask(w.t);
    if (m) out.push({ id: w.id, t: w.t, m, project: p.id });
  }
  return out;
}
function traySnapshot() {
  const u = me_();
  if (!u) return { user: null, runners: [], tasks: [] };
  // Mode serveur : les machines rattachées au compte, et les tâches lancées par le compte qui tournent sur une machine.
  if (SRV.on) {
    const tasks = Object.values(SRV.tasks).filter(t => t.status === 'en-cours' && t.created_by === u.id)
      .map(t => ({ t, m: t.run_machine || SRV.runs[t.run_id]?.machine_uuid })).filter(x => x.m);
    return { user: u.name, runners: SRV.machines.filter(m => m.owner_id === u.id).map(m => ({ id: m.uuid, name: m.name, online: !!m.online, busy: m.running || 0, slots: m.slots || 1 })),
      tasks: tasks.map(x => ({ id: x.t.id, title: x.t.title, runner: srvMachineName(x.m) })) };
  }
  return {
    user: u.name,
    runners: store.machines.filter(m => m.owner === u.id).map(m => ({ id: m.uuid, name: m.name, online: !!m.online, busy: machineLoad(m), slots: m.slots })),
    tasks: myRunningTasks().map(x => ({ id: x.id, title: x.t.titre, runner: x.m.name })),
  };
}
// Entrée choisie dans le menu de l’icône : la fiche du runner, ou la tâche dans le kanban de son projet.
function openFromTray(kind, id) {
  const u = me_();
  if (!u || typeof id !== 'string') return;
  if (kind === 'runner') {
    if ((SRV.on ? SRV.machines : store.machines).some(m => m.uuid === id)) runnerCard.value = id; else toast('Ce runner n’est plus dans le cockpit.', 'warn');
  } else if (kind === 'tache') {
    const proj = visibleProjects(u).find(p => allTasks(p.id).some(w => w.id === id));
    if (!proj) { toast('Cette tâche n’est plus visible.', 'warn'); return; }
    runnerCard.value = null;
    setProject(proj.id); store.ui.openTask = id;
    if (location.hash.slice(1) !== 'taches') location.hash = 'taches';
  }
}
{
  const tauri = window.__TAURI__;
  if (tauri?.core?.invoke) {
    let sent = '';
    watch(traySnapshot, snap => {
      const j = JSON.stringify(snap);
      if (j === sent) return;
      sent = j;
      tauri.core.invoke('tray_update', { snapshot: snap }).catch(e => console.warn('barre d’état :', e));
    }, { immediate: true });
    tauri.event?.listen?.('stt://ouvrir', e => openFromTray(e.payload?.kind, e.payload?.id));
  }
}

addEventListener('claude:export', e => e.detail?.setRows?.('table', store.personas.map(p => ({ Persona: p.prenom, Rôle: p.role, Moteur: ENGINES[p.engine].label + ' ' + p.model, Effort: `${p.effort} (${p.min} – ${p.max})`, Icône: D.icons[p.icon]?.label + ' · ' + D.colors[p.color]?.[0], État: p.status }))));
app.config.compilerOptions.isCustomElement = tag => tag.startsWith('claude-');
Object.assign(app.config.globalProperties, { ROLES, roleCls, teamOf, curProjId, canManage });
// Mode serveur (lot W) : détecté avant le montage ; une session gardée est reprise.
(SRVX ? SRVX.ready : Promise.resolve(false)).then(async on => {
  if (on) {
    Object.assign(SRV, { on: true, info: SRVX.info });
    srvReset();
    srvTakeLink();
    SRVX.onEvent = srvEvent;
    SRVX.onLive = v => { SRV.live = v; };
    SRVX.onExpired = () => srvSignedOut('Session expirée : reconnecte-toi.');
    srvHeartbeat();
    // Retour du SSO : une session neuve, ou le second temps de la connexion ; un test d'admin reprend sa session.
    const sso = SRV.ssoCode ? await srvSsoReturn() : false;
    if (sso === true) { /* session ouverte par srvAdopt */ }
    else if (SRVX.token) {
      try { await srvHydrate(); SRVX.connect(); if (sso === 'test') location.hash = 'acces'; }
      catch (e) { srvSignedOut(e.status === 401 ? 'Session expirée : reconnecte-toi.' : ''); SRV.error = e.message; }
    }
  }
  document.getElementById('boot')?.remove();
  app.mount('#app');
});
}
