//! Icône de la barre d'état (lot D3, RG_37_55 à RG_37_59).
//!
//! L'icône dit que l'application tourne, et son état d'un coup d'œil : au repos (grise), tâches en cours (couleurs du
//! logo et pastille du nombre de tâches), un runner de l'utilisateur hors ligne (point rouge). Son menu liste les
//! runners rattachés à l'utilisateur et ceux qui font tourner ses tâches ; une entrée ouvre le runner ou la tâche dans
//! la fenêtre principale. Puis « Afficher STT Cockpit » et « Quitter ».
//!
//! Le contenu vient de la page du cockpit (servie par le serveur, embarqué ou distant), la seule à connaître
//! l'utilisateur connecté : elle appelle `tray_update` à chaque changement. La commande n'est acceptée que de la
//! fenêtre principale, quand elle montre le serveur choisi dans l'application (RG_37_59). L'application ne garde ni
//! jeton ni session.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

/// Événement reçu par la page du cockpit : `{ "kind": "runner" | "tache", "id": "…" }`.
pub const EVENT_OPEN: &str = "stt://ouvrir";
/// Entrées affichées par section ; au-delà, une ligne « … et N autres ».
const MAX_SHOWN: usize = 8;
/// Entrées acceptées par section (une page ne remplit pas la mémoire de l'application).
const MAX_ACCEPTED: usize = 200;

macro_rules! icones {
    ($($n:literal),* $(,)?) => { &[$(($n, include_bytes!(concat!("../icons/barre/", $n, ".png")) as &[u8])),*] };
}
/// Faites par `scripts/icones-barre.py`.
const ICONES: &[(&str, &[u8])] = icones!(
    "repos", "alerte", "actif-1", "actif-2", "actif-3", "actif-4", "actif-5", "actif-6", "actif-7", "actif-8", "actif-9",
    "actif-9plus", "alerte-1", "alerte-2", "alerte-3", "alerte-4", "alerte-5", "alerte-6", "alerte-7", "alerte-8",
    "alerte-9", "alerte-9plus",
);

#[derive(Deserialize, Clone, Debug, Default)]
pub struct RunnerEntry {
    pub id: String,
    pub name: String,
    pub online: bool,
    /// Exécutions en cours sur la machine (toutes, pas seulement celles de l'utilisateur).
    #[serde(default)]
    pub busy: u32,
    #[serde(default)]
    pub slots: u32,
}

#[derive(Deserialize, Clone, Debug, Default)]
pub struct TaskEntry {
    pub id: String,
    pub title: String,
    /// Nom du runner qui la fait tourner.
    pub runner: String,
}

/// Ce que la page envoie. `user` absent : personne n'est connecté (page de connexion).
#[derive(Deserialize, Clone, Debug, Default)]
pub struct Snapshot {
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub runners: Vec<RunnerEntry>,
    #[serde(default)]
    pub tasks: Vec<TaskEntry>,
}

#[derive(Serialize, Clone)]
struct OpenRequest<'a> {
    kind: &'a str,
    id: &'a str,
}

/// Une ligne du menu, avant d'en faire un menu natif (et pour les tests).
#[derive(Debug, PartialEq, Eq, Clone)]
pub enum Line {
    /// Titre de section ou information : grisé.
    Label(String),
    Item { id: String, text: String },
    Separator,
}

/// Identifiants acceptés dans les entrées : ceux du cockpit (UUID, `t-106`, `pl-ab12-3`…).
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

/// Texte affichable : sans caractères de contrôle, raccourci, et `&` doublé (sinon le menu en fait un raccourci clavier).
fn clean(s: &str, max: usize) -> String {
    let flat: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    let short = if flat.chars().count() > max { format!("{}…", flat.chars().take(max - 1).collect::<String>().trim_end()) } else { flat };
    short.replace('&', "&&")
}

impl Snapshot {
    /// Entrées sûres seulement : identifiant valide, nombre borné.
    pub fn sanitized(mut self) -> Self {
        self.runners.retain(|r| valid_id(&r.id));
        self.runners.truncate(MAX_ACCEPTED);
        self.tasks.retain(|t| valid_id(&t.id));
        self.tasks.truncate(MAX_ACCEPTED);
        self.user = self.user.map(|u| clean(&u, 40)).filter(|u| !u.is_empty());
        self
    }

    fn offline(&self) -> usize {
        self.runners.iter().filter(|r| !r.online).count()
    }

    /// Nom du fichier d'icône : `repos`, `actif-N`, `alerte` ou `alerte-N` (N de 1 à 9, puis `9plus`).
    pub fn icon_key(&self) -> String {
        let n = if self.user.is_some() { self.tasks.len() } else { 0 };
        let base = if self.user.is_some() && self.offline() > 0 { "alerte" } else if n > 0 { "actif" } else { "repos" };
        match n {
            0 => base.to_string(),
            1..=9 => format!("{base}-{n}"),
            _ => format!("{base}-9plus"),
        }
    }

    pub fn tooltip(&self) -> String {
        if self.user.is_none() {
            return "STT Cockpit — non connecté".into();
        }
        let mut parts = Vec::new();
        match self.tasks.len() {
            0 => {}
            1 => parts.push("1 tâche en cours".to_string()),
            n => parts.push(format!("{n} tâches en cours")),
        }
        match self.offline() {
            0 => {}
            1 => parts.push("1 runner hors ligne".to_string()),
            n => parts.push(format!("{n} runners hors ligne")),
        }
        if parts.is_empty() {
            "STT Cockpit — au repos".into()
        } else {
            format!("STT Cockpit — {}", parts.join(" · "))
        }
    }

    /// Lignes du menu. `update` : version prête à s'installer en quittant.
    pub fn lines(&self, update: Option<&str>) -> Vec<Line> {
        let mut out = Vec::new();
        match &self.user {
            None => out.push(Line::Label("Non connecté : ouvrez STT Cockpit pour vous connecter".into())),
            Some(user) => {
                out.push(Line::Label(user.clone()));
                out.push(Line::Separator);
                out.push(Line::Label("Mes runners".into()));
                if self.runners.is_empty() {
                    out.push(Line::Label("    Aucun runner rattaché".into()));
                }
                for r in self.runners.iter().take(MAX_SHOWN) {
                    let state = if !r.online {
                        "hors ligne".to_string()
                    } else if r.busy > 0 {
                        format!("occupé {}/{}", r.busy, r.slots.max(r.busy))
                    } else {
                        "en ligne".to_string()
                    };
                    let dot = if r.online { '●' } else { '○' };
                    out.push(Line::Item { id: format!("ouvrir:runner:{}", r.id), text: format!("{dot} {} — {state}", clean(&r.name, 32)) });
                }
                more(&mut out, self.runners.len());
                out.push(Line::Separator);
                out.push(Line::Label("Runners sur mes tâches".into()));
                if self.tasks.is_empty() {
                    out.push(Line::Label("    Aucune tâche en cours".into()));
                }
                for t in self.tasks.iter().take(MAX_SHOWN) {
                    out.push(Line::Item { id: format!("ouvrir:tache:{}", t.id), text: format!("▸ {} — {}", clean(&t.runner, 24), clean(&t.title, 48)) });
                }
                more(&mut out, self.tasks.len());
            }
        }
        out.push(Line::Separator);
        out.push(Line::Item { id: "barre:afficher".into(), text: "Afficher STT Cockpit".into() });
        let quit = match update {
            Some(v) => format!("Quitter et installer la version {}", clean(v, 24)),
            None => "Quitter STT Cockpit".into(),
        };
        out.push(Line::Item { id: "barre:quitter".into(), text: quit });
        out
    }
}

fn more(out: &mut Vec<Line>, total: usize) {
    if total > MAX_SHOWN {
        out.push(Line::Label(format!("    … et {} autres", total - MAX_SHOWN)));
    }
}

/// Ce qu'une entrée du menu demande (`None` : pas une entrée de la barre).
#[derive(Debug, PartialEq, Eq)]
pub enum Action<'a> {
    Show,
    Quit,
    Open { kind: &'a str, id: &'a str },
}

pub fn action(menu_id: &str) -> Option<Action<'_>> {
    match menu_id {
        "barre:afficher" => Some(Action::Show),
        "barre:quitter" => Some(Action::Quit),
        _ => {
            let rest = menu_id.strip_prefix("ouvrir:")?;
            let (kind, id) = rest.split_once(':')?;
            (matches!(kind, "runner" | "tache") && valid_id(id)).then_some(Action::Open { kind, id })
        }
    }
}

/// État géré par l'application : l'icône (absente si le système n'en a pas), ce qu'elle montre, et l'origine du serveur
/// que la fenêtre principale a le droit de montrer.
pub struct Barre {
    icon: Option<TrayIcon<Wry>>,
    snapshot: Mutex<Snapshot>,
    update: Mutex<Option<String>>,
    shown: Mutex<(String, Vec<Line>, String)>,
    pub server: Mutex<Option<String>>,
    /// Un hôte de la barre d'état est là pour l'afficher (toujours vrai hors Linux).
    host: AtomicBool,
}

impl Barre {
    pub fn present(&self) -> bool {
        self.icon.is_some() && self.host.load(Ordering::Relaxed)
    }
}

pub fn show_main(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Crée l'icône. Sans barre d'état (session sans D-Bus sous Linux…), l'application tourne sans, et fermer la fenêtre
/// la quitte comme avant.
pub fn setup(app: &AppHandle) {
    let snapshot = Snapshot::default();
    let built = (|| -> tauri::Result<TrayIcon<Wry>> {
        let menu = build_menu(app, &snapshot.lines(None))?;
        TrayIconBuilder::with_id("stt-barre")
            .icon(icon_image(&snapshot.icon_key())?)
            .tooltip(snapshot.tooltip())
            .title("STT Cockpit")
            .menu(&menu)
            // macOS : le menu au clic, comme les autres icônes de la barre des menus. Ailleurs : clic gauche = fenêtre.
            .show_menu_on_left_click(cfg!(target_os = "macos"))
            .on_tray_icon_event(|tray, ev| {
                if cfg!(not(target_os = "macos")) {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        show_main(tray.app_handle());
                    }
                }
            })
            .build(app)
    })();
    let icon = match built {
        Ok(i) => Some(i),
        Err(e) => {
            eprintln!("barre d'état indisponible : {e}");
            None
        }
    };
    let host = icon.is_some() && host_available();
    app.manage(Barre {
        icon,
        snapshot: Mutex::new(snapshot),
        update: Mutex::new(None),
        shown: Mutex::new(Default::default()),
        server: Mutex::new(None),
        host: AtomicBool::new(host),
    });
    #[cfg(target_os = "linux")]
    watch_host(app.clone());
}

fn icon_image(key: &str) -> tauri::Result<Image<'static>> {
    let bytes = ICONES.iter().find(|(k, _)| *k == key).map(|(_, b)| *b).unwrap_or(ICONES[0].1);
    Image::from_bytes(bytes)
}

fn build_menu(app: &AppHandle, lines: &[Line]) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    for (n, line) in lines.iter().enumerate() {
        match line {
            Line::Label(text) => menu.append(&MenuItem::with_id(app, format!("barre:info:{n}"), text, false, None::<&str>)?)?,
            Line::Item { id, text } => menu.append(&MenuItem::with_id(app, id, text, true, None::<&str>)?)?,
            Line::Separator => menu.append(&PredefinedMenuItem::separator(app)?)?,
        }
    }
    Ok(menu)
}

/// Redessine l'icône et le menu s'ils ont changé.
fn refresh(app: &AppHandle) {
    let Some(barre) = app.try_state::<Barre>() else { return };
    let Some(icon) = barre.icon.as_ref() else { return };
    let snapshot = barre.snapshot.lock().unwrap().clone();
    let update = barre.update.lock().unwrap().clone();
    let next = (snapshot.icon_key(), snapshot.lines(update.as_deref()), snapshot.tooltip());
    let mut shown = barre.shown.lock().unwrap();
    if *shown == next {
        return;
    }
    if shown.0 != next.0 {
        if let Ok(img) = icon_image(&next.0) {
            let _ = icon.set_icon(Some(img));
        }
    }
    if shown.1 != next.1 {
        if let Ok(menu) = build_menu(app, &next.1) {
            let _ = icon.set_menu(Some(menu));
        }
    }
    if shown.2 != next.2 {
        let _ = icon.set_tooltip(Some(&next.2));
    }
    *shown = next;
}

/// La fenêtre principale change de page : ce qu'elle avait envoyé ne vaut plus (déconnexion, retour à l'accueil).
pub fn page_changed(app: &AppHandle) {
    if let Some(barre) = app.try_state::<Barre>() {
        *barre.snapshot.lock().unwrap() = Snapshot::default();
    }
    refresh(app);
}

/// Mise à jour prête (ou plus) : le libellé de « Quitter » le dit.
pub fn set_update(app: &AppHandle, version: Option<String>) {
    if let Some(barre) = app.try_state::<Barre>() {
        *barre.update.lock().unwrap() = version;
    }
    refresh(app);
}

/// Seule la page du serveur choisi, dans la fenêtre principale, alimente la barre (RG_37_59).
#[tauri::command]
pub fn tray_update(app: AppHandle, window: tauri::WebviewWindow, barre: tauri::State<'_, Barre>, snapshot: Snapshot) -> Result<(), String> {
    let origin = window.url().map_err(|e| e.to_string())?.origin().ascii_serialization();
    if window.label() != "main" || barre.server.lock().unwrap().as_deref() != Some(origin.as_str()) {
        return Err("cette page n'alimente pas la barre d'état".into());
    }
    *barre.snapshot.lock().unwrap() = snapshot.sanitized();
    refresh(&app);
    Ok(())
}

/// Entrée de la barre choisie. Renvoie `false` si l'identifiant n'en vient pas.
pub fn on_menu(app: &AppHandle, menu_id: &str) -> bool {
    match action(menu_id) {
        Some(Action::Show) => show_main(app),
        Some(Action::Quit) => app.exit(0),
        Some(Action::Open { kind, id }) => {
            show_main(app);
            let _ = app.emit_to("main", EVENT_OPEN, OpenRequest { kind, id });
        }
        None => return false,
    }
    true
}

/// Sous Linux, l'icône passe par le protocole StatusNotifierItem : GNOME sans l'extension AppIndicator n'a pas d'hôte
/// pour l'afficher. Sans hôte, fermer la fenêtre quitte l'application, sinon elle tournerait sans rien de visible.
#[cfg(target_os = "linux")]
fn host_available() -> bool {
    let check = || -> zbus::Result<bool> {
        let conn = zbus::blocking::Connection::session()?;
        let watcher = zbus::blocking::Proxy::new(&conn, "org.kde.StatusNotifierWatcher", "/StatusNotifierWatcher", "org.kde.StatusNotifierWatcher")?;
        watcher.get_property::<bool>("IsStatusNotifierHostRegistered")
    };
    check().unwrap_or(false)
}

#[cfg(not(target_os = "linux"))]
fn host_available() -> bool {
    true
}

/// L'hôte peut arriver après l'application (session qui démarre) ou partir (extension désactivée).
#[cfg(target_os = "linux")]
fn watch_host(app: AppHandle) {
    let _ = std::thread::Builder::new().name("barre-hote".into()).spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(15));
        let Some(barre) = app.try_state::<Barre>() else { return };
        if barre.icon.is_some() {
            barre.host.store(host_available(), Ordering::Relaxed);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runner(id: &str, name: &str, online: bool, busy: u32) -> RunnerEntry {
        RunnerEntry { id: id.into(), name: name.into(), online, busy, slots: 2 }
    }
    fn task(id: &str, title: &str, runner: &str) -> TaskEntry {
        TaskEntry { id: id.into(), title: title.into(), runner: runner.into() }
    }
    fn items(lines: &[Line]) -> Vec<&str> {
        lines.iter().filter_map(|l| if let Line::Item { id, .. } = l { Some(id.as_str()) } else { None }).collect()
    }

    #[test]
    fn every_icon_key_has_a_file() {
        for n in 0..12 {
            for offline in [false, true] {
                let s = Snapshot {
                    user: Some("Frédéric".into()),
                    runners: vec![runner("m1", "atelier", !offline, 0)],
                    tasks: (0..n).map(|i| task(&format!("t-{i}"), "x", "atelier")).collect(),
                };
                let key = s.icon_key();
                assert!(ICONES.iter().any(|(k, _)| *k == key), "pas d'icône {key}");
                assert!(icon_image(&key).is_ok());
            }
        }
        assert_eq!(Snapshot::default().icon_key(), "repos");
    }

    #[test]
    fn states_and_tooltip() {
        let mut s = Snapshot { user: Some("Frédéric".into()), runners: vec![runner("m1", "atelier", true, 1)], tasks: vec![task("t-1", "A", "atelier")] };
        assert_eq!(s.icon_key(), "actif-1");
        assert_eq!(s.tooltip(), "STT Cockpit — 1 tâche en cours");
        s.runners.push(runner("m2", "portable", false, 0));
        assert_eq!(s.icon_key(), "alerte-1");
        assert_eq!(s.tooltip(), "STT Cockpit — 1 tâche en cours · 1 runner hors ligne");
        s.tasks.clear();
        assert_eq!(s.icon_key(), "alerte");
        // Déconnecté : rien de ce qui a été envoyé ne compte.
        s.user = None;
        assert_eq!((s.icon_key().as_str(), s.tooltip().as_str()), ("repos", "STT Cockpit — non connecté"));
    }

    #[test]
    fn menu_lists_runners_then_tasks_then_show_and_quit() {
        let s = Snapshot {
            user: Some("Frédéric D.".into()),
            runners: vec![runner("0194027e", "portable-fred", false, 0), runner("0193f4c2", "atelier", true, 1)],
            tasks: vec![task("t-106", "Mises à jour signées & rollback", "atelier")],
        };
        let lines = s.lines(None);
        assert_eq!(items(&lines), ["ouvrir:runner:0194027e", "ouvrir:runner:0193f4c2", "ouvrir:tache:t-106", "barre:afficher", "barre:quitter"]);
        assert!(lines.contains(&Line::Item { id: "ouvrir:runner:0194027e".into(), text: "○ portable-fred — hors ligne".into() }));
        assert!(lines.contains(&Line::Item { id: "ouvrir:runner:0193f4c2".into(), text: "● atelier — occupé 1/2".into() }));
        assert!(lines.contains(&Line::Item { id: "ouvrir:tache:t-106".into(), text: "▸ atelier — Mises à jour signées && rollback".into() }));
        assert_eq!(lines.last(), Some(&Line::Item { id: "barre:quitter".into(), text: "Quitter STT Cockpit".into() }));
        let with_update = s.lines(Some("0.2.1"));
        assert_eq!(with_update.last(), Some(&Line::Item { id: "barre:quitter".into(), text: "Quitter et installer la version 0.2.1".into() }));
    }

    #[test]
    fn empty_sections_and_overflow() {
        let s = Snapshot { user: Some("Sarah".into()), ..Default::default() };
        let lines = s.lines(None);
        assert!(lines.contains(&Line::Label("    Aucun runner rattaché".into())));
        assert!(lines.contains(&Line::Label("    Aucune tâche en cours".into())));
        let many = Snapshot { user: Some("Sarah".into()), tasks: (0..11).map(|i| task(&format!("t-{i}"), "x", "atelier")).collect(), ..Default::default() };
        let lines = many.lines(None);
        assert_eq!(items(&lines).iter().filter(|i| i.starts_with("ouvrir:tache:")).count(), MAX_SHOWN);
        assert!(lines.contains(&Line::Label("    … et 3 autres".into())));
        let anon = Snapshot::default().lines(None);
        assert_eq!(items(&anon), ["barre:afficher", "barre:quitter"]);
    }

    #[test]
    fn sanitized_drops_bad_ids_and_cleans_text() {
        let s = Snapshot {
            user: Some("  Fred\n\u{7}  ".into()),
            runners: vec![runner("ok-1", "a", true, 0), runner("x y", "b", true, 0), runner("", "c", true, 0), runner(&"z".repeat(81), "d", true, 0)],
            tasks: (0..300).map(|i| task(&format!("t-{i}"), &"long ".repeat(30), "atelier")).collect(),
        }
        .sanitized();
        assert_eq!(s.user.as_deref(), Some("Fred"));
        assert_eq!(s.runners.len(), 1);
        assert_eq!(s.tasks.len(), MAX_ACCEPTED);
        let Line::Item { text, .. } = s.lines(None).into_iter().find(|l| matches!(l, Line::Item { id, .. } if id == "ouvrir:tache:t-0")).unwrap() else { unreachable!() };
        assert!(text.ends_with('…') && text.chars().count() <= 2 + 7 + 3 + 48, "{text}");
    }

    #[test]
    fn actions_from_menu_ids() {
        assert_eq!(action("barre:afficher"), Some(Action::Show));
        assert_eq!(action("barre:quitter"), Some(Action::Quit));
        assert_eq!(action("ouvrir:tache:pl-ab12-3"), Some(Action::Open { kind: "tache", id: "pl-ab12-3" }));
        assert_eq!(action("ouvrir:runner:0193f4c2-7a1e-7c4b-9d2e-5b1a8f0e3c71"), Some(Action::Open { kind: "runner", id: "0193f4c2-7a1e-7c4b-9d2e-5b1a8f0e3c71" }));
        assert_eq!(action("ouvrir:fichier:/etc/passwd"), None);
        assert_eq!(action("barre:info:3"), None);
        assert_eq!(action("serveur"), None);
    }
}
