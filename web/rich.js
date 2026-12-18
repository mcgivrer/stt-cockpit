/* Rendu enrichi des messages et documents du cockpit : Markdown (marked), diagrammes Mermaid, formules en MathML (Temml),
   SVG et HTML de tableau de bord. Tout passe par DOMPurify ; le résultat vit dans une racine fantôme (shadow root)
   avec la feuille de style du kit, sans script ni style en ligne. Mermaid et Temml ne se chargent qu'au premier besoin. */
window.STTRich = (function () {
'use strict';
const LIB = { mermaid: 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js', temml: 'https://cdn.jsdelivr.net/npm/temml@0.13.5/dist/temml.min.js' };
const loading = {};
function load(name) {
  if (window[name]) return Promise.resolve(window[name]);
  return loading[name] || (loading[name] = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = LIB[name]; s.async = true;
    s.onload = () => res(window[name]); s.onerror = () => { loading[name] = null; rej(new Error('chargement impossible : ' + name)); };
    document.head.appendChild(s);
  }));
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* feuille de style du rendu et kit de tableau de bord (classes autorisées dans le HTML des personas) */
const KIT = `
:host { display: block; color: inherit; font: inherit; white-space: normal; }
.rich { line-height: 1.6; overflow-wrap: anywhere; }
.rich > :first-child { margin-top: 0; } .rich > :last-child { margin-bottom: 0; }
p, ul, ol, table, pre, blockquote, .embed, .mmd, .math-d { margin: 0 0 .7em; }
h1, h2, h3, h4 { margin: .9em 0 .4em; line-height: 1.25; } h1 { font-size: 1.3em; } h2 { font-size: 1.15em; } h3, h4 { font-size: 1em; }
ul, ol { padding-left: 1.3em; } li { margin: .15em 0; }
a { color: var(--accent); }
code { font-family: var(--mono, ui-monospace, monospace); font-size: .9em; background: var(--surface-3); border-radius: 4px; padding: .05em .35em; }
pre { background: var(--bg-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; overflow: auto; }
pre code { background: none; padding: 0; white-space: pre; }
blockquote { border-left: 3px solid var(--accent); padding: .1em .9em; color: var(--text-2); }
hr { border: 0; border-top: 1px solid var(--border); }
.tw { overflow-x: auto; margin: 0 0 .7em; } .tw:last-child { margin-bottom: 0; }
table { border-collapse: collapse; width: 100%; font-size: .92em; }
th, td { border-bottom: 1px solid var(--border); padding: 6px 10px; text-align: left; vertical-align: top; overflow-wrap: normal; }
th { color: var(--muted); font-weight: 600; background: var(--bg-2); white-space: nowrap; }
img, svg { max-width: 100%; height: auto; }
math { font-size: 1.08em; } .math-d { display: block; text-align: center; overflow-x: auto; }
.mention { color: var(--accent); font-weight: 650; }
.mmd p { margin: 0; }
.mmd { line-height: normal; overflow-x: auto; background: var(--bg-2); border: 1px solid var(--border); border-radius: 10px; padding: 10px; text-align: center; min-height: 40px; }
.mmd.wait::before { content: "Diagramme en cours de rendu…"; color: var(--muted); font-size: .9em; }
.mmd-err { color: var(--bad); font-size: .9em; text-align: left; }
.embed { overflow-x: auto; }
.embed svg { max-width: min(100%, 560px); }
/* kit de tableau de bord */
.dash { display: grid; gap: 12px; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 10px; }
.kpi, .card { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
.kpi b { display: block; font-size: 1.5em; line-height: 1.15; } .kpi span, .kpi small { color: var(--muted); font-size: .85em; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.grid3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(150px, 1fr); gap: 10px; overflow-x: auto; }
.col { background: var(--bg-2); border: 1px solid var(--border); border-radius: 10px; padding: 8px; display: grid; gap: 6px; align-content: start; }
.col > h4, .col > b { margin: 0 0 2px; font-size: .85em; color: var(--muted); }
.item { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; font-size: .9em; }
.item small, .dep { display: block; color: var(--muted); font-size: .8em; }
.tag { display: inline-block; white-space: nowrap; border-radius: 999px; padding: 0 8px; font-size: .78em; font-weight: 600; border: 1px solid var(--border-2); color: var(--text-2); }
.ok { color: var(--good); border-color: currentColor; } .warn { color: var(--warn); border-color: currentColor; } .ko { color: var(--bad); border-color: currentColor; } .info { color: var(--accent); border-color: currentColor; }
meter, progress { width: 100%; height: 10px; }
.muted { color: var(--muted); } .right { text-align: right; } .center { text-align: center; } .mono { font-family: var(--mono, monospace); }
`;

let purifyReady = false;
function purify(html) {
  if (!window.DOMPurify) return esc(html);
  if (!purifyReady) {
    DOMPurify.addHook('afterSanitizeAttributes', n => {
      if (n.tagName === 'IMG' && !/^(https:\/\/|data:image\/(png|jpe?g|gif|webp);)/i.test(n.getAttribute('src') || '')) n.removeAttribute('src');
      if (n.tagName === 'A') { const h = n.getAttribute('href') || ''; if (!/^https:\/\//i.test(h) && !h.startsWith('#')) n.removeAttribute('href'); else { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); } }
    });
    purifyReady = true;
  }
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style', 'color', 'bgcolor'], ADD_ATTR: ['data-i', 'data-d'] });
}

/* Markdown → HTML nettoyé, avec la liste des diagrammes Mermaid à rendre */
async function toHtml(src, o = {}) {
  const kind = o.kind || 'md', maths = [], mermaids = [];
  if (kind === 'text') return { html: `<pre><code>${esc(src)}</code></pre>`, mermaids };
  if (kind === 'html') return { html: purify(wrapTables(String(src).replace(/<head[\s\S]*?<\/head>/i, ''))), mermaids };
  // formules hors des blocs de code : $$…$$, \[…\], \(…\), et $…$ quand le contenu ressemble à du TeX (« 3 $ » reste du texte)
  const parts = String(src).split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (m, a, b) => { maths.push([a || b, true]); return `@@MATH${maths.length - 1}@@`; })
      .replace(/\\\((.+?)\\\)/g, (m, a) => { maths.push([a, false]); return `@@MATH${maths.length - 1}@@`; })
      .replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (m, a) => (/[\\^_{}=]/.test(a) ? (maths.push([a, false]), `@@MATH${maths.length - 1}@@`) : m));
    if (o.isMention) parts[i] = parts[i].replace(/(^|[\s(])@([\p{L}\p{N}_-]+)/gu, (m, sp, n) => (o.isMention(n) ? `${sp}<span class="mention">@${n}</span>` : m));
  }
  const md = parts.join('');
  const renderer = new marked.Renderer();
  renderer.code = ({ text, lang }) => {
    const l = String(lang || '').trim().toLowerCase();
    if (l === 'mermaid') { mermaids.push(text); return `<div class="mmd wait" data-i="${mermaids.length - 1}"></div>`; }
    if (l === 'html' || l === 'dashboard' || l === 'svg') return `<div class="embed">${text.replace(/<head[\s\S]*?<\/head>/i, '')}</div>`;
    if (l === 'math' || l === 'latex' || l === 'tex') { maths.push([text, true]); return `<p>@@MATH${maths.length - 1}@@</p>`; }
    return `<pre><code>${esc(text)}</code></pre>`;
  };
  let html = window.marked ? marked.parse(md, { gfm: true, breaks: true, renderer }) : `<p>${esc(md)}</p>`;
  if (maths.length) {
    let T = null; try { T = await load('temml'); } catch (e) { T = null; }
    html = html.replace(/@@MATH(\d+)@@/g, (m, i) => {
      const [tex, disp] = maths[+i];
      if (!T) return `<code>${esc(tex)}</code>`;
      try { const out = T.renderToString(tex, { displayMode: disp, annotate: false, throwOnError: false }); return disp ? `<div class="math-d">${out}</div>` : out; }
      catch (e) { return `<code>${esc(tex)}</code>`; }
    });
  }
  return { html: purify(wrapTables(html)), mermaids };
}
const wrapTables = h => h.replace(/<table\b/g, '<div class="tw"><table').replace(/<\/table>/g, '</table></div>');

let seq = 0, mmInit = '';
async function mount(host, src, o = {}) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const token = (host.__richToken = (host.__richToken || 0) + 1);
  const { html, mermaids } = await toHtml(src, o);
  if (token !== host.__richToken) return;
  root.innerHTML = `<style>${KIT}</style><div class="rich">${html}</div>`;
  if (!mermaids.length) return;
  let M; try { M = await load('mermaid'); } catch (e) { M = null; }
  const theme = document.documentElement.dataset.ui === 'light' ? 'default' : 'dark';
  if (M && mmInit !== theme) {
    const dark = { primaryColor: '#1d2950', primaryTextColor: '#e7ecff', primaryBorderColor: '#4c5f94', lineColor: '#8b97c2', secondaryColor: '#172142', tertiaryColor: '#121a31',
      mainBkg: '#1d2950', nodeBorder: '#4c5f94', clusterBkg: '#121a31', titleColor: '#e7ecff', edgeLabelBackground: '#121a31',
      sectionBkgColor: '#172142', altSectionBkgColor: '#121a31', sectionBkgColor2: '#172142', gridColor: '#2f3e6e', todayLineColor: '#f87171',
      taskBkgColor: '#2b3a63', taskBorderColor: '#5b6c94', taskTextColor: '#e7ecff', taskTextLightColor: '#e7ecff', taskTextDarkColor: '#e7ecff', taskTextOutsideColor: '#b7c1e6',
      activeTaskBkgColor: '#1f5f7a', activeTaskBorderColor: '#4cc9f0', doneTaskBkgColor: '#1f5a4a', doneTaskBorderColor: '#34d399', critBkgColor: '#7a2d3a', critBorderColor: '#f87171' };
    M.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'dark' ? 'dark' : 'default', themeVariables: theme === 'dark' ? dark : {},
      fontFamily: 'Inter, system-ui, sans-serif', htmlLabels: false, flowchart: { htmlLabels: false }, gantt: { useWidth: 900, fontSize: 12, sectionFontSize: 12 } });
    mmInit = theme;
  }
  for (const el of root.querySelectorAll('.mmd')) {
    const text = mermaids[+el.dataset.i];
    el.classList.remove('wait');
    if (!M) { el.innerHTML = `<pre class="mmd-err">${esc(text)}</pre>`; continue; }
    try { const { svg } = await M.render('mmd' + (++seq), text); if (token === host.__richToken) el.innerHTML = svg; }
    catch (e) { el.innerHTML = `<div class="mmd-err">Diagramme illisible : ${esc(String(e.message || e).split('\n')[0])}</div><pre>${esc(text)}</pre>`; document.getElementById('dmmd' + seq)?.remove(); }
  }
}
const hasBlocks = s => /```(mermaid|html|dashboard|svg)/i.test(String(s || '')) || /<(svg|table|div)\b/i.test(String(s || ''));
return { mount, toHtml, hasBlocks, KIT };
})();
