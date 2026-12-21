/* =====================================================================
   PLANÈTE DE STT POUR L'ÉCRAN DE CONNEXION DU COCKPIT
   - surface, nuages en trois couches, atmosphère diffusante et aurores : module partagé de STT
     (csblog/demos/space-travel/shared/planets.js, recopié tel quel dans stt/planets.js) ;
   - ciel étoilé : couches « skybox » du module cosmos de STT (mêmes tirages d'étoiles, corps noir,
     magnitude apparente), avec bien moins d'étoiles ;
   - rien d'autre du jeu n'est chargé : ni système, ni vaisseau, ni galaxie.
   - la planète se fait tourner à la souris ou au doigt : glisser sur elle la fait tourner sur son axe
     (horizontal) et l'incline (vertical, à la souris), avec de l'inertie ; la rotation lente reprend ensuite.
   STTLoginPlanet.mount(élément, options) → Promise<{ dispose, snapshot }> ou null sans WebGL.
   options.input : élément qui reçoit la souris (défaut : le parent de l'élément, pour passer sous le texte).
   options.avoid : { top, bottom } : la planète tient entre le bas de `top` et le haut de `bottom` (logo et titre).
   ===================================================================== */
(function(){
'use strict';
const SRC = { three: 'vendor/three.min.js', planets: 'stt/planets.js' }; // three.js r128, livré avec l'interface (web/vendor)

function load(src){
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = res; s.onerror = () => rej(new Error('chargement impossible : ' + src));
    document.head.appendChild(s);
  });
}
let ready = null;
function ensure(){
  if(!ready) ready = (window.THREE ? Promise.resolve() : load(SRC.three)).then(() => {
    if(typeof window.ATMO_FRAG === 'undefined') window.ATMO_FRAG = '/* cockpit : aucune atmosphère du jeu à remplacer */';
    return window.__PLANETS ? null : load(SRC.planets);
  });
  return ready;
}

/* ---------- tirages d'étoiles de STT (cosmos.js, modules 02 et 04) ---------- */
function xmur3(str){
  let h = 1779033703 ^ str.length;
  for(let i = 0; i < str.length; i++){ h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return function(){ h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return h >>> 0; };
}
function mulberry32(a){
  return function(){ a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0)/4294967296; };
}
const rngFor = tag => mulberry32(xmur3(tag)());
const SPECTRAL = [
  {frac:0.7645, mMin:0.08, mMax:0.45, tMin:2400, tMax:3700}, {frac:0.1210, mMin:0.45, mMax:0.80, tMin:3700, tMax:5200},
  {frac:0.0760, mMin:0.80, mMax:1.04, tMin:5200, tMax:6000}, {frac:0.0300, mMin:1.04, mMax:1.40, tMin:6000, tMax:7500},
  {frac:0.0060, mMin:1.40, mMax:2.10, tMin:7500, tMax:10000}, {frac:0.0013, mMin:2.10, mMax:16.0, tMin:10000, tMax:30000}
];
function pick(rng, table){ let total = 0; for(const e of table) total += e.frac; let r = rng()*total; for(const e of table){ r -= e.frac; if(r <= 0) return e; } return table[table.length - 1]; }
function blackbodyRGB(T){
  const t = Math.max(1700, Math.min(40000, T));
  const x = t <= 4000 ? -0.2661239e9/(t*t*t) - 0.2343589e6/(t*t) + 0.8776956e3/t + 0.179910
                      : -3.0258469e9/(t*t*t) + 2.1070379e6/(t*t) + 0.2226347e3/t + 0.240390;
  const y = t <= 2222 ? -1.1063814*x*x*x - 1.34811020*x*x + 2.18555832*x - 0.20219683
          : t <= 4000 ? -0.9549476*x*x*x - 1.37418593*x*x + 2.09137015*x - 0.16748867
                      :  3.0817580*x*x*x - 5.87338670*x*x + 3.75112997*x - 0.37001483;
  const X = x/y, Z = (1 - x - y)/y;
  const r = 3.2406*X - 1.5372 - 0.4986*Z, g = -0.9689*X + 1.8758 + 0.0415*Z, b = 0.0557*X - 0.2040 + 1.0570*Z;
  const m = Math.max(r, g, b, 1e-6);
  return [Math.max(0, r/m), Math.max(0, g/m), Math.max(0, b/m)];
}
function lumFromMass(M){ if(M < 0.43) return 0.23*Math.pow(M, 2.3); if(M < 2.0) return Math.pow(M, 4.0); return 1.4*Math.pow(M, 3.5); }
function star(rng){
  const sc = pick(rng, SPECTRAL), a = Math.pow(sc.mMin, -1.35), b = Math.pow(sc.mMax, -1.35);
  const mass = Math.pow(a + rng()*(b - a), 1/-1.35), temp = sc.tMax - rng()*(sc.tMax - sc.tMin);
  let lum = lumFromMass(mass); if(rng() < .045) lum *= 25 + rng()*60;            // quelques géantes, comme le tirage du jeu
  return { col: blackbodyRGB(temp), lum };
}
const apparentMag = (L, pc) => 4.74 - 2.5*Math.log10(Math.max(L, 1e-8)) + 5*Math.log10(Math.max(pc, 1e-4)/10);

const POINTS_VERT = `attribute float aSize; uniform float uPxScale; varying vec3 vColor;
  void main(){ vColor = color; vec4 mv = modelViewMatrix*vec4(position, 1.0); gl_PointSize = max(aSize*(uPxScale/max(-mv.z, 1.0)), 1.0); gl_Position = projectionMatrix*mv; }`;
const POINTS_FRAG = `precision highp float; uniform sampler2D map; uniform float uOpacity; varying vec3 vColor;
  void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vColor*t.a, t.a*uOpacity); }`;

function glowTexture(THREE){
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.35, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
// grand cercle de la Voie lactée : il passe par l'axe de visée (-z) et traverse le cadre en diagonale
function bandBasis(THREE){
  const u = new THREE.Vector3(0, 0, -1), w = new THREE.Vector3(Math.cos(.62), Math.sin(.62), 0), n = new THREE.Vector3().crossVectors(u, w).normalize();
  return { u, w, n };
}
function starLayer(THREE, glow, seed, count, rMin, rMax, sizeScale, opacity, pxScale, band){
  const rng = rngFor(seed), pos = new Float32Array(count*3), col = new Float32Array(count*3), size = new Float32Array(count);
  const B = bandBasis(THREE), v = new THREE.Vector3();
  for(let i = 0; i < count; i++){
    const r = rMin + rng()*(rMax - rMin), th = rng()*Math.PI*2;
    if(band){                                                             // latitude resserrée autour du grand cercle
      const lat = (rng() + rng() + rng() - 1.5)*.16;
      v.copy(B.u).multiplyScalar(Math.cos(th)*Math.cos(lat)).addScaledVector(B.w, Math.sin(th)*Math.cos(lat)).addScaledVector(B.n, Math.sin(lat)).multiplyScalar(r);
    } else {
      const ph = Math.acos(2*rng() - 1);
      v.set(Math.sin(ph)*Math.cos(th), Math.sin(ph)*Math.sin(th), Math.cos(ph)).multiplyScalar(r);
    }
    pos[i*3] = v.x; pos[i*3 + 1] = v.y; pos[i*3 + 2] = v.z;
    const s = star(rng); col[i*3] = s.col[0]; col[i*3 + 1] = s.col[1]; col[i*3 + 2] = s.col[2];
    const br = Math.pow(10, -0.4*(apparentMag(s.lum, r/38) - 6.0));
    size[i] = sizeScale*Math.min(4.5, Math.max(.35, Math.pow(br, .22)));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({ uniforms: { map: { value: glow }, uOpacity: { value: opacity }, uPxScale: { value: pxScale } },
    vertexShader: POINTS_VERT, fragmentShader: POINTS_FRAG, transparent: true, depthWrite: false, vertexColors: true, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false;
  return pts;
}
// lueur diffuse de la bande galactique : quelques nuées additives très légères le long du grand cercle
function bandGlow(THREE, glow, seed){
  const rng = rngFor(seed + ':nuees'), B = bandBasis(THREE), g = new THREE.Group(), v = new THREE.Vector3();
  const tints = [[.55, .62, 1], [.75, .55, 1], [1, .78, .6], [.5, .8, 1]];
  for(let i = 0; i < 46; i++){
    const th = (rng() - .5)*1.3, lat = (rng() - .5)*.12, r = 2600;
    v.copy(B.u).multiplyScalar(Math.cos(th)*Math.cos(lat)).addScaledVector(B.w, Math.sin(th)*Math.cos(lat)).addScaledVector(B.n, Math.sin(lat)).multiplyScalar(r);
    const t = tints[(rng()*tints.length) | 0];
    const m = new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(t[0], t[1], t[2]), transparent: true, opacity: .028 + rng()*.04, depthWrite: false, blending: THREE.AdditiveBlending });
    const sp = new THREE.Sprite(m); sp.position.copy(v); const k = 260 + rng()*520; sp.scale.set(k*1.6, k, 1); sp.material.rotation = .62 + (rng() - .5)*.4;
    g.add(sp);
  }
  return g;
}

/* ---------- types de planètes de STT (cosmos.js, PLANET_KINDS) ---------- */
const KINDS = {
  ocean: { key: 'ocean', ocean: .62, life: true, atmo: true }, continental: { key: 'continental', ocean: .32, life: true, atmo: true },
  desert: { key: 'desert', ocean: .04, life: false, atmo: true }, ice: { key: 'ice', ocean: .5, life: false, atmo: true, icy: true },
  gas: { key: 'gas', ocean: 0, life: false, atmo: true, gas: true }
};

async function mount(host, o = {}){
  await ensure();
  const THREE = window.THREE, PL = window.__PLANETS;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: !!o.snapshot, powerPreference: 'high-performance' }); }
  catch(e){ canvas.remove(); return null; }
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = o.exposure || 1.1;
  renderer.autoClear = false; renderer.setClearColor(0x02040a, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, o.maxDpr || 1.5));

  // ciel : trois couches de fond et la bande galactique
  const sky = new THREE.Scene(), skyCam = new THREE.PerspectiveCamera(34, 1, .1, 6000), glow = glowTexture(THREE);
  const seed = 'cockpit-stt:' + (o.seed || 'login');
  // le cadre ne couvre qu'environ 3 % de la sphère céleste : il faut beaucoup d'étoiles pour qu'il en reste assez à l'écran
  sky.add(bandGlow(THREE, glow, seed));
  const px = renderer.getPixelRatio();                                    // taille des étoiles en pixels CSS, quel que soit l'écran
  sky.add(starLayer(THREE, glow, seed + ':skybox', 42000, 2400, 4200, 2.9, 1, 6500*px));
  sky.add(starLayer(THREE, glow, seed + ':skybox2', 30000, 1900, 3600, 2.3, .95, 6500*px));
  sky.add(starLayer(THREE, glow, seed + ':voie', 52000, 1500, 3100, 1.6, .85, 6200*px, true));

  // planète à l'échelle réelle (rayon terrestre, en mètres), caméra à l'origine comme le rendu en origine flottante du jeu
  const scene = new THREE.Scene(), R = 6.371e6, kind = KINDS[o.kind] || KINDS.continental;
  const cam = new THREE.PerspectiveCamera(34, 1, R*.02, R*80);
  const grp = new THREE.Group(); scene.add(grp);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 24), new THREE.MeshBasicMaterial()); grp.add(mesh);
  const p = { mesh, kind, radius: R, seedNoise: o.planetSeed || 41.7, oceanFrac: kind.ocean, hueShift: o.hue || 0, isHabitable: kind.life, hasAtmosphere: kind.atmo, position: new THREE.Vector3() };
  PL.enhance(p);
  const TILT = .18;                                                       // inclinaison de l'axe vers l'observateur, au repos
  grp.rotation.set(TILT, 0, .41);
  const sun = new THREE.Color(1, .95, .88), starPos = new THREE.Vector3();

  let w = 0, h = 0, raf = 0, alive = true;
  const disc = { x: 0, y: 0, r: 0 };                                      // la planète à l'écran, en pixels CSS : cadrage et prise à la souris
  // Bande libre entre le logo et le titre, en pixels de l'élément (mesurée à chaque image : le texte bouge au chargement des polices).
  function band(){
    const b = host.getBoundingClientRect(), A = o.avoid || {};
    const top = A.top ? A.top.getBoundingClientRect().bottom - b.top + 14 : h*.08;
    const bottom = A.bottom ? A.bottom.getBoundingClientRect().top - b.top - 14 : h*.62;
    return { top, bottom: Math.max(bottom, top + 120) };
  }
  function frame(){
    // Cadrage en pixels, la planète entière dans la place que le texte laisse libre :
    // écran étroit (téléphone), en haut à droite, à côté du logo et au-dessus du titre ; sinon au-dessus du titre, à droite.
    const f = band();
    if(w < 640){
      disc.r = Math.min(w*.21, 96); disc.x = w - disc.r - 18; disc.y = Math.min(disc.r + 28, f.bottom - disc.r);
    } else {
      disc.r = Math.max(90, Math.min((f.bottom - f.top)/2, w*.27, 300));
      disc.x = Math.min(w*.64, w - disc.r - 24); disc.y = Math.max(f.top + disc.r, (f.top + f.bottom)/2);
    }
    const a = w/Math.max(1, h), t = Math.tan(cam.fov*Math.PI/360);
    const D = R/Math.sin(Math.atan(disc.r/(h/2)*t));                      // distance qui donne ce rayon apparent
    grp.position.set((disc.x/w*2 - 1)*D*t*a, (1 - disc.y/h*2)*D*t, -D);
    p.position.copy(grp.position);
    starPos.set(-.8, .45, .9).normalize().multiplyScalar(1.5e11).add(grp.position);  // soleil en haut à gauche et devant : planète en gibbeuse, côté texte
  }
  function resize(){
    w = host.clientWidth; h = host.clientHeight; if(!w || !h) return;
    renderer.setSize(w, h, false); canvas.style.width = '100%'; canvas.style.height = '100%';
    cam.aspect = skyCam.aspect = w/h; cam.updateProjectionMatrix(); skyCam.updateProjectionMatrix();
    PL.setPixelAngle(cam.fov, h*renderer.getPixelRatio());
    frame(); draw(performance.now());
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || o.still;
  // Rotation : `spin` autour de l'axe de la planète, `tilt` vers l'observateur ; vitesses en radians par milliseconde.
  const rot = { spin: 2.2, tilt: TILT, vSpin: 0, vTilt: 0, drag: null, idleSince: 0 };
  const AUTO = .012/1000;                                                 // la rotation lente d'origine, 0,012 rad/s
  let prev = 0;
  function step(now){
    const dt = Math.min(64, prev ? now - prev : 16); prev = now;
    if(rot.drag) return;
    if(!still){
      rot.spin += (rot.vSpin + AUTO)*dt; rot.tilt += rot.vTilt*dt;
      const f = Math.exp(-dt/420); rot.vSpin *= f; rot.vTilt *= f;        // inertie : la planète ralentit d'elle-même
    }
    // l'inclinaison revient doucement au repos quelques secondes après le dernier geste
    if(now - rot.idleSince > 3500) rot.tilt += (TILT - rot.tilt)*(1 - Math.exp(-dt/1800));
    rot.tilt = Math.max(-1.1, Math.min(1.3, rot.tilt));
  }
  function draw(now){
    const T = now/1000;
    frame(); step(now);
    mesh.rotation.y = rot.spin; grp.rotation.x = rot.tilt;
    skyCam.rotation.set(0, still ? 0 : T*.0012, 0);
    PL.update(p, starPos, sun, T, cam.position, still ? 40 : 40 + T*6);
    renderer.clear(); renderer.render(sky, skyCam); renderer.clearDepth(); renderer.render(scene, cam);
  }
  function loop(now){ if(!alive) return; if(!document.hidden) draw(now); raf = requestAnimationFrame(loop); }

  // ---------- la planète à la souris et au doigt ----------
  const input = o.input || host.parentElement || host;
  const local = e => { const b = host.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const onPlanet = q => Math.hypot(q.x - disc.x, q.y - disc.y) <= disc.r*1.04;
  function down(e){
    if(e.button !== 0 || !onPlanet(local(e))) return;
    e.preventDefault();                                                   // pas de sélection du texte voisin
    const q = local(e);
    rot.drag = { id: e.pointerId, x: q.x, y: q.y, t: performance.now(), touch: e.pointerType === 'touch' };
    rot.vSpin = rot.vTilt = 0;
    try { input.setPointerCapture(e.pointerId); } catch(_){ /* déjà relâché */ }
    input.style.cursor = 'grabbing';
  }
  function move(e){
    const q = local(e), d = rot.drag;
    if(!d || d.id !== e.pointerId){ input.style.cursor = onPlanet(q) ? 'grab' : ''; return; }
    const now = performance.now(), dt = Math.max(1, now - d.t), k = Math.PI/(2*disc.r);  // un diamètre parcouru : un demi-tour
    const ds = (q.x - d.x)*k, dtl = d.touch ? 0 : (q.y - d.y)*k;          // au doigt, le glissement vertical reste au défilement
    rot.spin += ds; rot.tilt = Math.max(-1.1, Math.min(1.3, rot.tilt + dtl));
    rot.vSpin = .7*rot.vSpin + .3*ds/dt; rot.vTilt = .7*rot.vTilt + .3*dtl/dt;
    d.x = q.x; d.y = q.y; d.t = now;
    if(still) draw(now);                                                  // sans animation : on redessine au fil du geste
  }
  function up(e){
    const d = rot.drag; if(!d || d.id !== e.pointerId) return;
    if(performance.now() - d.t > 90) rot.vSpin = rot.vTilt = 0;            // relâchée sans élan
    if(still) rot.vSpin = rot.vTilt = 0;
    rot.drag = null; rot.idleSince = performance.now(); prev = 0;
    input.style.cursor = onPlanet(local(e)) ? 'grab' : '';
  }
  function leave(){ if(!rot.drag) input.style.cursor = ''; }
  input.addEventListener('pointerdown', down);
  input.addEventListener('pointermove', move);
  input.addEventListener('pointerup', up);
  input.addEventListener('pointercancel', up);
  input.addEventListener('pointerleave', leave);
  const touchAction = input.style.touchAction;
  input.style.touchAction = 'pan-y';                                       // au doigt : glisser à l'horizontale tourne la planète, la page défile toujours

  const ro = new ResizeObserver(resize); ro.observe(host);
  for(const el of [o.avoid?.top, o.avoid?.bottom]) if(el) ro.observe(el);
  document.fonts?.ready.then(() => { if(alive) resize(); });
  resize();
  if(!still) raf = requestAnimationFrame(loop);
  return {
    dispose(){
      alive = false; cancelAnimationFrame(raf); ro.disconnect();
      input.removeEventListener('pointerdown', down); input.removeEventListener('pointermove', move); input.removeEventListener('pointerup', up);
      input.removeEventListener('pointercancel', up); input.removeEventListener('pointerleave', leave);
      input.style.cursor = ''; input.style.touchAction = touchAction;
      scene.traverse(x => { x.geometry?.dispose(); x.material?.dispose?.(); }); sky.traverse(x => { x.geometry?.dispose(); x.material?.dispose?.(); }); renderer.dispose(); canvas.remove();
    },
    /** Pour les tests : la planète à l'écran, en pixels CSS, et sa rotation. */
    state(){ return { disc: { ...disc }, spin: rot.spin, tilt: rot.tilt, dragging: !!rot.drag }; },
    snapshot(type = 'image/jpeg', q = .9){ draw(performance.now()); return canvas.toDataURL(type, q); }
  };
}
window.STTLoginPlanet = { mount, ensure };
})();
