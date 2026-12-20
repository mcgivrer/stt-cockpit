/* STT Cockpit — accès au serveur (lot W).
   Servie par un serveur du cockpit, l'interface passe en mode serveur : elle se connecte avec un vrai compte, lit l'API
   (/api/v1) et reçoit les événements en direct (/ws/client). Ouverte ailleurs (fichier, artefact), elle reste la démo
   du prototype, avec ses données gardées dans le navigateur. Ce fichier ne fait que le transport : jeton, requêtes,
   WebSocket et reconnexion ; app.js décide quoi en faire. */
(function () {
  const TOKEN = 'stt.server.token';
  const store = (() => {
    try {
      return window.localStorage;
    } catch (e) {
      return null;
    }
  })();
  const S = {
    on: false,
    info: null,
    token: null,
    /** État de la connexion en direct : off, connexion, en-ligne, reconnexion. */
    live: 'off',
    onEvent: null,
    onLive: null,
    onExpired: null,
  };

  async function detect() {
    if (!/^https?:$/.test(location.protocol)) return false;
    // `?demo` : la démo du prototype, même servie par un serveur (présentations, tests de l'interface).
    if (new URLSearchParams(location.search).has('demo')) return false;
    try {
      const r = await fetch('/api/v1/info', { headers: { accept: 'application/json' }, cache: 'no-store' });
      if (!r.ok) return false;
      const j = await r.json();
      if (!j || j.name !== 'stt-cockpit' || j.protocol == null) return false;
      S.info = j;
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Vrai une fois sûr que la page est servie par un serveur du cockpit. */
  S.ready = detect().then((on) => {
    S.on = on;
    if (on) S.token = store?.getItem(TOKEN) || null;
    return on;
  });

  S.setToken = (t) => {
    S.token = t || null;
    try {
      if (t) store?.setItem(TOKEN, t);
      else store?.removeItem(TOKEN);
    } catch (e) {
      /* stockage indisponible : la session vit le temps de la page */
    }
  };

  /** Requête à l'API : le corps est du JSON, l'erreur porte `status`, `code` et le message du serveur. */
  S.api = async (path, opts = {}) => {
    const method = opts.method || (opts.body !== undefined ? 'POST' : 'GET');
    let res;
    try {
      res = await fetch('/api/v1' + path, {
        method,
        // Sans corps (GET, DELETE), pas de content-type : le serveur refuserait un JSON vide.
        headers: { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        cache: 'no-store',
      });
    } catch (e) {
      throw Object.assign(new Error('Serveur injoignable : vérifie ta connexion.'), { status: 0, code: 'offline' });
    }
    const text = await res.text();
    let j = null;
    try {
      j = text ? JSON.parse(text) : null;
    } catch (e) {
      j = null;
    }
    if (!res.ok) {
      const err = Object.assign(new Error(j?.message || `Erreur ${res.status} du serveur.`), { status: res.status, code: j?.error || null, retry: j?.retry_after ?? null });
      if (res.status === 401 && S.token && !opts.anonymous) S.onExpired?.();
      throw err;
    }
    // `text` : réponse gardée telle quelle (export YAML, par exemple).
    return opts.text ? text : j;
  };

  // ---- événements en direct ----------------------------------------------------------------------------------------
  let ws = null;
  let retry = 0;
  let timer = null;
  let wanted = false;

  function setLive(v) {
    S.live = v;
    S.onLive?.(v);
  }

  function open() {
    clearTimeout(timer);
    if (!wanted || !S.token) return;
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/client?token=' + encodeURIComponent(S.token);
    setLive(retry ? 'reconnexion' : 'connexion');
    const sock = new WebSocket(url);
    ws = sock;
    sock.onmessage = (e) => {
      let ev = null;
      try {
        ev = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      if (ev.type === 'hello') {
        retry = 0;
        setLive('en-ligne');
      }
      S.onEvent?.(ev);
    };
    sock.onclose = (e) => {
      if (ws !== sock) return;
      ws = null;
      if (!wanted) return setLive('off');
      // 4401 : jeton refusé (session expirée ou révoquée).
      if (e.code === 4401) {
        wanted = false;
        setLive('off');
        S.onExpired?.();
        return;
      }
      setLive('reconnexion');
      const delay = Math.min(30000, 500 * 2 ** Math.min(retry++, 6));
      timer = setTimeout(open, delay);
    };
  }

  S.connect = () => {
    wanted = true;
    retry = 0;
    if (!ws) open();
  };

  S.disconnect = () => {
    wanted = false;
    clearTimeout(timer);
    if (ws) {
      const sock = ws;
      ws = null;
      sock.close();
    }
    setLive('off');
  };

  window.STTServer = S;
})();
