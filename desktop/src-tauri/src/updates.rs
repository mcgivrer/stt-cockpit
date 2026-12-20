//! Mise à jour de l'application (lot D2, RG_37_10 à 14).
//!
//! Les versions sont publiées dans les releases GitHub du dépôt. Chaque canal a une release fixe qui porte son manifeste
//! (`app-stable`, `app-canary`) : son adresse ne change pas d'une version à l'autre, et les releases des runners ne
//! peuvent pas la masquer. Les paquets sont signés ; la clé publique est injectée à la construction par la CI
//! (`plugins.updater.pubkey`), vide en développement, ce qui désactive la mise à jour.
//!
//! Le paquet est téléchargé en arrière-plan et gardé sur disque, puis installé quand on quitte l'application (fermer la fenêtre la laisse dans la barre d'état), après
//! l'arrêt du serveur embarqué : jamais pendant des exécutions, et sans relancer l'application.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::MenuItem;
use tauri::{AppHandle, Emitter, Manager, State, Wry};
use tauri_plugin_updater::{Update, UpdaterExt};

pub const REPO: &str = "mcgivrer/stt-cockpit";
/// Événement envoyé aux fenêtres à chaque changement d'état.
pub const EVENT: &str = "stt://mise-a-jour";
const FIRST_CHECK: Duration = Duration::from_secs(20);
const PERIOD: Duration = Duration::from_secs(6 * 3600);
const DISABLED: &str = "Cette version n’a pas été construite pour les mises à jour automatiques (pas de clé publique), comme les versions de développement.";

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    #[default]
    Stable,
    Canary,
}

impl Channel {
    pub fn as_str(self) -> &'static str {
        match self {
            Channel::Stable => "stable",
            Channel::Canary => "canary",
        }
    }

    /// Manifeste du canal. `STT_UPDATE_ENDPOINT` le remplace (miroir interne, tests) : les paquets restent vérifiés
    /// avec la clé publique de l'application.
    pub fn endpoint(self) -> String {
        match std::env::var("STT_UPDATE_ENDPOINT") {
            Ok(url) if !url.trim().is_empty() => url.replace("{canal}", self.as_str()),
            _ => format!("https://github.com/{REPO}/releases/download/app-{}/latest.json", self.as_str()),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Settings {
    #[serde(default)]
    pub channel: Channel,
    #[serde(default = "yes")]
    pub auto: bool,
}

fn yes() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self { channel: Channel::Stable, auto: true }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(path, serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct UpdateState {
    /// Version de l'application en cours.
    pub current: String,
    pub channel: Channel,
    pub auto: bool,
    /// `desactivee`, `a-verifier`, `verification`, `a-jour`, `telechargement`, `prete` ou `erreur`.
    pub status: &'static str,
    pub detail: String,
    /// Version trouvée (en téléchargement ou prête).
    pub version: Option<String>,
    pub notes: Option<String>,
}

/// Article « Mise à jour… » du menu, dont le libellé annonce une version prête.
pub struct UpdateMenu(pub MenuItem<Wry>);

pub struct Updates {
    state: Mutex<UpdateState>,
    pending: Mutex<Option<(Update, PathBuf)>>,
    check_lock: tokio::sync::Mutex<()>,
    settings_path: PathBuf,
    dir: PathBuf,
    enabled: bool,
}

impl Updates {
    pub fn new(app: &AppHandle) -> Self {
        let data = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("stt-cockpit"));
        let settings_path = data.join("reglages.json");
        let dir = data.join("mises-a-jour");
        // Un paquet resté d'une session précédente (fermeture brutale) : on repart de zéro.
        let _ = std::fs::remove_dir_all(&dir);
        let s = Settings::load(&settings_path);
        let enabled = configured(app);
        let state = UpdateState {
            current: app.package_info().version.to_string(),
            channel: s.channel,
            auto: s.auto,
            status: if enabled { "a-verifier" } else { "desactivee" },
            detail: if enabled { "Pas encore vérifié depuis le lancement.".into() } else { DISABLED.into() },
            version: None,
            notes: None,
        };
        Self { state: Mutex::new(state), pending: Mutex::new(None), check_lock: Default::default(), settings_path, dir, enabled }
    }

    pub fn snapshot(&self) -> UpdateState {
        self.state.lock().unwrap().clone()
    }
}

/// La CI injecte la clé publique (`plugins.updater.pubkey`) ; vide, la mise à jour est désactivée.
fn configured(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

pub fn menu_text(s: &UpdateState) -> String {
    match (s.status, &s.version) {
        ("prete", Some(v)) => format!("Mise à jour {v} prête (installée en quittant)…"),
        _ => "Mise à jour…".into(),
    }
}

fn set(app: &AppHandle, f: impl FnOnce(&mut UpdateState)) -> UpdateState {
    let u = app.state::<Updates>();
    let snap = {
        let mut s = u.state.lock().unwrap();
        f(&mut s);
        s.clone()
    };
    let _ = app.emit(EVENT, &snap);
    if let Some(m) = app.try_state::<UpdateMenu>() {
        let _ = m.0.set_text(menu_text(&snap));
    }
    // « Quitter » dans la barre d'état dit qu'une version attend (RG_37_58).
    crate::tray::set_update(app, if snap.status == "prete" { snap.version.clone() } else { None });
    snap
}

async fn find(app: &AppHandle, channel: Channel) -> Result<Option<Update>, String> {
    let url = channel.endpoint().parse().map_err(|e| format!("adresse du canal invalide : {e}"))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(120))
        .restart_after_install(false)
        .build()
        .map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

/// Télécharge et vérifie le paquet, puis le garde sur disque jusqu'à ce qu'on quitte l'application.
async fn download(dir: &Path, update: &Update) -> Result<PathBuf, String> {
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.paquet", update.version));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Cherche une version plus récente sur le canal choisi et la télécharge.
pub async fn check(app: &AppHandle) -> UpdateState {
    let u = app.state::<Updates>();
    if !u.enabled {
        return u.snapshot();
    }
    let _one_at_a_time = u.check_lock.lock().await;
    let channel = u.snapshot().channel;
    let ready = |s: &UpdateState| s.status == "prete";
    set(app, |s| {
        if !ready(s) {
            s.status = "verification";
            s.detail = format!("Recherche d’une version sur le canal {}…", channel.as_str());
        }
    });
    match find(app, channel).await {
        Err(e) => set(app, |s| {
            if !ready(s) {
                s.status = "erreur";
                s.detail = format!("Vérification impossible : {e}");
            }
        }),
        Ok(None) => set(app, |s| {
            if !ready(s) {
                s.status = "a-jour";
                s.detail = format!("Aucune version plus récente sur le canal {}.", channel.as_str());
                s.version = None;
                s.notes = None;
            }
        }),
        Ok(Some(update)) => {
            let same = u.pending.lock().unwrap().as_ref().is_some_and(|(p, _)| p.version == update.version);
            if same {
                return u.snapshot();
            }
            set(app, |s| {
                s.status = "telechargement";
                s.detail = format!("Téléchargement de la version {}…", update.version);
                s.version = Some(update.version.clone());
                s.notes = update.body.clone();
            });
            match download(&u.dir, &update).await {
                Ok(path) => {
                    let version = update.version.clone();
                    if let Some((_, old)) = u.pending.lock().unwrap().replace((update, path)) {
                        let _ = std::fs::remove_file(old);
                    }
                    set(app, |s| {
                        s.status = "prete";
                        s.detail = format!("La version {version} s’installera quand vous quitterez l’application.");
                    })
                }
                Err(e) => set(app, |s| {
                    s.status = "erreur";
                    s.detail = format!("Téléchargement de la version {} impossible : {e}", update.version);
                }),
            }
        }
    }
}

/// Vérification au lancement, puis toutes les six heures, si l'option est active.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            let s = app.state::<Updates>().snapshot();
            if s.auto && s.status != "prete" {
                check(&app).await;
            }
            tokio::time::sleep(PERIOD).await;
        }
    });
}

/// En quittant, après l'arrêt du serveur embarqué (RG_37_11). Windows : l'installeur prend le relais et
/// l'application se termine ; macOS et Linux : le paquet remplace l'application, la prochaine ouverture lance la
/// nouvelle version.
pub fn install_pending(app: &AppHandle) {
    let Some(u) = app.try_state::<Updates>() else { return };
    let Some((update, path)) = u.pending.lock().unwrap().take() else { return };
    note(app, &format!("installation de la version {} (depuis {})", update.version, update.current_version));
    let result = std::fs::read(&path).map_err(|e| e.to_string()).and_then(|bytes| update.install(bytes).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&path);
    // Rien à montrer : la fenêtre est fermée. En cas d'échec, la version reste disponible et sera retéléchargée.
    match result {
        Ok(()) => note(app, &format!("version {} installée", update.version)),
        Err(e) => note(app, &format!("installation de la version {} impossible : {e}", update.version)),
    }
}

/// Journal des installations, dans le dossier de données (`mise-a-jour.log`), pour le diagnostic.
fn note(app: &AppHandle, line: &str) {
    use std::io::Write;
    let Ok(dir) = app.path().app_data_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("mise-a-jour.log")) {
        let when = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "{when} {line}");
    }
}

// ---- commandes (page d'accueil locale seulement) -------------------------------------------------------------------------

#[tauri::command]
pub fn update_state(u: State<'_, Updates>) -> UpdateState {
    u.snapshot()
}

/// Change le canal ou la vérification automatique. Un changement de canal oublie la version prête.
#[tauri::command]
pub fn set_update_settings(app: AppHandle, channel: Channel, auto: bool) -> Result<UpdateState, String> {
    let u = app.state::<Updates>();
    Settings { channel, auto }.save(&u.settings_path)?;
    let changed = u.snapshot().channel != channel;
    if changed {
        if let Some((_, path)) = u.pending.lock().unwrap().take() {
            let _ = std::fs::remove_file(path);
        }
    }
    let enabled = u.enabled;
    Ok(set(&app, |s| {
        s.channel = channel;
        s.auto = auto;
        if changed && enabled {
            s.status = "a-verifier";
            s.detail = format!("Canal {} choisi : pas encore vérifié.", channel.as_str());
            s.version = None;
            s.notes = None;
        }
    }))
}

#[tauri::command]
pub async fn check_update_now(app: AppHandle) -> Result<UpdateState, String> {
    Ok(check(&app).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channels_have_fixed_manifest_addresses() {
        std::env::remove_var("STT_UPDATE_ENDPOINT");
        assert_eq!(Channel::Stable.endpoint(), "https://github.com/mcgivrer/stt-cockpit/releases/download/app-stable/latest.json");
        assert_eq!(Channel::Canary.endpoint(), "https://github.com/mcgivrer/stt-cockpit/releases/download/app-canary/latest.json");
    }

    #[test]
    fn settings_default_to_stable_with_automatic_checks() {
        let dir = std::env::temp_dir().join(format!("stt-reglages-{}", std::process::id()));
        let path = dir.join("reglages.json");
        assert_eq!(Settings::load(&path), Settings { channel: Channel::Stable, auto: true });
        Settings { channel: Channel::Canary, auto: false }.save(&path).unwrap();
        assert_eq!(Settings::load(&path), Settings { channel: Channel::Canary, auto: false });
        std::fs::write(&path, br#"{"channel":"canary"}"#).unwrap();
        assert_eq!(Settings::load(&path), Settings { channel: Channel::Canary, auto: true }, "champ absent : valeur par défaut");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn menu_announces_a_ready_version() {
        let mut s = UpdateState { current: "0.1.0".into(), channel: Channel::Stable, auto: true, status: "a-jour", detail: String::new(), version: None, notes: None };
        assert_eq!(menu_text(&s), "Mise à jour…");
        s.status = "prete";
        s.version = Some("0.2.0".into());
        assert_eq!(menu_text(&s), "Mise à jour 0.2.0 prête (installée en quittant)…");
    }
}
