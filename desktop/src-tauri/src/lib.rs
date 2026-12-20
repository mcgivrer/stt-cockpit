//! Client de bureau : la partie serveur du cockpit reste un service HTTP/WebSocket (`/api/v1`, `/ws/client`).
//! L'application Tauri s'y connecte de deux façons :
//!   1. serveur distant : l'adresse est vérifiée (`/api/v1/info`), puis la fenêtre affiche l'interface servie par ce serveur ;
//!   2. serveur embarqué (lot D) : l'application lance le serveur regroupé avec son Node (sidecar) sur 127.0.0.1, peut
//!      l'ouvrir au réseau local en HTTPS (certificat auto-signé, empreinte épinglée par les runners), l'annonce en mDNS,
//!      et demande au système d'ouvrir le pare-feu. En développement, il peut lancer le serveur d'un dépôt cloné.
//!
//! Seule l'interface locale (`ui/`) peut appeler ces commandes. Les pages servies par un serveur n'ont que `core:default`
//! et `tray_update`, qui alimente l'icône de la barre d'état (voir `build.rs`, `capabilities/` et `tray.rs`).
//!
//! L'icône de la barre d'état (lot D3) dit que l'application tourne : fermer la fenêtre la cache, le serveur embarqué
//! continue de servir les runners, et on quitte par le menu de l'icône (ou le menu de l'application).

mod embedded;
mod tray;
mod updates;

use embedded::{EmbeddedInfo, FirewallStatus, LanInfo, Layout, Running, LAN_PORT, LOCAL_PORT};
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};

#[derive(Default)]
struct Embedded(tokio::sync::Mutex<Option<Running>>);

#[derive(Serialize)]
struct ServerInfo {
    url: String,
    name: Option<String>,
    version: Option<String>,
    setup_required: bool,
}

/// Normalise une adresse saisie : schéma obligatoire (http/https), pas de chemin final.
fn normalize(raw: &str) -> Result<String, String> {
    let with_scheme = if raw.contains("://") { raw.trim().to_string() } else { format!("https://{}", raw.trim()) };
    let u = url::Url::parse(&with_scheme).map_err(|e| format!("adresse invalide : {e}"))?;
    if !matches!(u.scheme(), "http" | "https") {
        return Err("seuls http et https sont acceptés".into());
    }
    Ok(u.origin().ascii_serialization())
}

async fn info_json(base: &str) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(6)).build().map_err(|e| e.to_string())?;
    let v: serde_json::Value = client
        .get(format!("{base}/api/v1/info"))
        .send()
        .await
        .map_err(|e| format!("serveur injoignable : {e}"))?
        .error_for_status()
        .map_err(|e| format!("réponse inattendue : {e}"))?
        .json()
        .await
        .map_err(|_| "ce serveur ne répond pas comme un cockpit STT".to_string())?;
    if v.get("protocol").is_none() {
        return Err("ce serveur ne répond pas comme un cockpit STT".into());
    }
    Ok(v)
}

async fn probe(base: &str) -> Result<ServerInfo, String> {
    let v = info_json(base).await?;
    Ok(ServerInfo {
        url: base.to_string(),
        name: v.get("name").and_then(|x| x.as_str()).map(String::from),
        version: v.get("version").and_then(|x| x.as_str()).map(String::from),
        setup_required: v.get("setup_required").and_then(|x| x.as_bool()).unwrap_or(false),
    })
}

#[tauri::command]
async fn check_server(url: String) -> Result<ServerInfo, String> {
    probe(&normalize(&url)?).await
}

/// Vérifie le serveur puis y emmène la fenêtre principale (aussi depuis la fenêtre « serveur », qui se ferme alors).
#[tauri::command]
async fn open_server(app: AppHandle, window: tauri::WebviewWindow, url: String) -> Result<ServerInfo, String> {
    let info = probe(&normalize(&url)?).await?;
    let target: url::Url = info.url.parse().map_err(|e: url::ParseError| e.to_string())?;
    let main = app.get_webview_window("main").ok_or("fenêtre principale introuvable")?;
    // Seule la page de ce serveur pourra alimenter la barre d'état (RG_37_59).
    if let Some(barre) = app.try_state::<tray::Barre>() {
        *barre.server.lock().unwrap() = Some(info.url.clone());
    }
    main.navigate(target).map_err(|e| e.to_string())?;
    if window.label() != "main" {
        let _ = window.close();
        let _ = main.set_focus();
    }
    Ok(info)
}

#[derive(Serialize)]
struct EmbeddedState {
    /// Le serveur regroupé et son Node sont livrés avec l'application.
    bundled: bool,
    /// Pourquoi ils ne le sont pas (construction sans `npm run desktop:prepare`).
    detail: Option<String>,
    running: Option<EmbeddedInfo>,
}

fn bundled_layout(app: &AppHandle) -> Result<Layout, String> {
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Layout::bundled(&resources, data)
}

#[tauri::command]
async fn embedded_state(app: AppHandle, state: State<'_, Embedded>) -> Result<EmbeddedState, String> {
    let check = bundled_layout(&app).and_then(|l| l.check());
    Ok(EmbeddedState { bundled: check.is_ok(), detail: check.err(), running: state.0.lock().await.as_ref().map(|r| r.info.clone()) })
}

/// Port local : 7420 s'il est libre (la session de la fenêtre y reste attachée d'un lancement à l'autre), sinon un port libre.
fn local_port() -> Result<u16, String> {
    if std::net::TcpListener::bind(("127.0.0.1", LOCAL_PORT)).is_ok() {
        return Ok(LOCAL_PORT);
    }
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

/// Démarre le serveur embarqué (ou celui d'un dépôt, `project_dir`), ouvert au réseau local si `lan`.
/// Déjà en marche dans le même mode : renvoie son état ; sinon il est arrêté puis relancé.
#[tauri::command]
async fn start_embedded(app: AppHandle, state: State<'_, Embedded>, lan: bool, project_dir: Option<String>) -> Result<EmbeddedInfo, String> {
    let mut slot = state.0.lock().await;
    let layout = match project_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(dir) => Layout::repo(&PathBuf::from(dir)),
        None => bundled_layout(&app)?,
    };
    layout.check()?;
    if let Some(r) = slot.as_ref() {
        if r.info.lan.is_some() == lan && r.entry == layout.entry {
            return Ok(r.info.clone());
        }
    }
    if let Some(r) = slot.take() {
        embedded::stop(r).await;
    }

    let port = local_port()?;
    let tls = if lan { Some(embedded::ensure_certificate(&layout.data.join("tls"))?) } else { None };
    let (mut child, log) = embedded::spawn(&layout, port, tls.as_ref().map(|(c, k, _)| (LAN_PORT, c.as_path(), k.as_path())))?;
    let base = format!("http://127.0.0.1:{port}");
    let mut info = None;
    for _ in 0..80 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("le serveur s'est arrêté au démarrage ({status}) :\n{}", embedded::log_tail(&log, 12)));
        }
        if let Ok(v) = info_json(&base).await {
            info = Some(v);
            break;
        }
    }
    let Some(v) = info else {
        let _ = child.start_kill();
        return Err(format!("le serveur n'a pas répondu en 20 s :\n{}", embedded::log_tail(&log, 12)));
    };

    let lan_info: Option<LanInfo> = v.get("lan").filter(|x| !x.is_null()).and_then(|x| serde_json::from_value(x.clone()).ok());
    if lan && lan_info.is_none() {
        let _ = child.start_kill();
        return Err(format!("le serveur n'a pas ouvert l'écoute réseau local :\n{}", embedded::log_tail(&log, 12)));
    }
    let announcer = lan_info.as_ref().and_then(|l| {
        let protocol = v.get("protocol").and_then(|p| p.as_u64()).unwrap_or(0) as u32;
        embedded::announce(l, protocol, v.get("version").and_then(|x| x.as_str()).unwrap_or(""))
    });
    let info = EmbeddedInfo { url: base, lan: lan_info, announced: announcer.is_some(), log: log.display().to_string() };
    *slot = Some(Running { child, announcer, info: info.clone(), entry: layout.entry, node: layout.node });
    Ok(info)
}

#[tauri::command]
async fn stop_embedded(state: State<'_, Embedded>) -> Result<(), String> {
    if let Some(r) = state.0.lock().await.take() {
        embedded::stop(r).await;
    }
    Ok(())
}

#[tauri::command]
async fn firewall_status(state: State<'_, Embedded>) -> Result<FirewallStatus, String> {
    let port = state.0.lock().await.as_ref().and_then(|r| r.info.lan.as_ref().map(|l| l.port)).unwrap_or(LAN_PORT);
    Ok(embedded::firewall_status(port).await)
}

/// Demande au système d'ouvrir le port du réseau local (et l'annonce mDNS) : UAC sous Windows, polkit sous Linux.
#[tauri::command]
async fn open_firewall(app: AppHandle, state: State<'_, Embedded>) -> Result<FirewallStatus, String> {
    let (port, node) = match state.0.lock().await.as_ref() {
        Some(r) => (r.info.lan.as_ref().map(|l| l.port).unwrap_or(LAN_PORT), r.node.clone()),
        None => (LAN_PORT, bundled_layout(&app)?.node),
    };
    Ok(embedded::open_firewall(port, &embedded::resolve_program(&node)).await)
}

/// Fenêtre « Serveur et réseau local » : la même page que l'accueil, ouverte quand la fenêtre principale montre déjà le cockpit.
fn show_server_window(app: &AppHandle, section: &str) {
    if let Some(w) = app.get_webview_window("serveur") {
        let _ = w.eval(format!("location.hash = '{section}'"));
        let _ = w.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, "serveur", WebviewUrl::App(format!("index.html?fenetre=serveur#{section}").into()))
        .title("STT Cockpit — serveur et réseau local")
        .inner_size(560.0, 720.0)
        .min_inner_size(420.0, 520.0)
        .build();
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    // Le menu par défaut garde les raccourcis d'édition (copier, coller…) indispensables sous macOS.
    let m = Menu::default(app)?;
    let server = MenuItem::with_id(app, "serveur", "Serveur et réseau local…", true, Some("CmdOrCtrl+Shift+S"))?;
    let update = MenuItem::with_id(app, "maj", "Mise à jour…", true, None::<&str>)?;
    app.manage(updates::UpdateMenu(update.clone()));
    m.append(&Submenu::with_items(app, "Serveur", true, &[&server, &update])?)?;
    Ok(m)
}

/// Sous WSL (WSLg) : GTK en X11 plutôt qu'en Wayland, pour que la fenêtre transmette son icône à la barre des tâches de
/// Windows (en Wayland, WSLg la cherche dans un fichier .desktop, absent en développement) ; et le rendu de WebKitGTK sans
/// DMA-BUF, qui laisse sinon la fenêtre blanche avec certains pilotes. Un réglage déjà posé par l'utilisateur est gardé.
#[cfg(target_os = "linux")]
fn wsl_defaults() {
    let wsl = std::env::var_os("WSL_DISTRO_NAME").is_some()
        || std::fs::read_to_string("/proc/version").map(|v| v.to_lowercase().contains("microsoft")).unwrap_or(false);
    if !wsl {
        return;
    }
    for (k, v) in [("GDK_BACKEND", "x11"), ("WEBKIT_DISABLE_DMABUF_RENDERER", "1")] {
        if std::env::var_os(k).is_none() {
            std::env::set_var(k, v);
        }
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    wsl_defaults();
    let app = tauri::Builder::default()
        // Une seule instance : une seconde ouverture remet la fenêtre au premier plan, au lieu de lancer un second
        // serveur embarqué qui se disputerait les ports (et une seconde installation de mise à jour).
        // Elle remontre aussi la fenêtre cachée dans la barre d'état.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| tray::show_main(app)))
        .manage(Embedded::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .menu(menu)
        .setup(|app| {
            tray::setup(app.handle());
            app.manage(updates::Updates::new(app.handle()));
            updates::start(app.handle().clone());
            Ok(())
        })
        // Les menus de l'application et de la barre d'état arrivent ici.
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "serveur" => show_server_window(app, "serveur"),
            "maj" => show_server_window(app, "maj"),
            id => {
                tray::on_menu(app, id);
            }
        })
        // Fermer la fenêtre principale la cache quand l'icône est visible (RG_37_58) ; sinon l'application se ferme.
        .on_window_event(|window, ev| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                let present = window.app_handle().try_state::<tray::Barre>().is_some_and(|b| b.present());
                if window.label() == "main" && present {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        // Nouvelle page dans la fenêtre principale : ce que l'ancienne avait envoyé à la barre ne vaut plus.
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                tray::page_changed(webview.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            check_server,
            open_server,
            embedded_state,
            start_embedded,
            stop_embedded,
            firewall_status,
            open_firewall,
            updates::update_state,
            updates::set_update_settings,
            updates::check_update_now,
            tray::tray_update
        ])
        .build(tauri::generate_context!())
        .expect("erreur au lancement de STT Cockpit");
    app.run(|app, ev| {
        // macOS : un clic sur l'icône du Dock remontre la fenêtre cachée.
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { has_visible_windows: false, .. } = ev {
            tray::show_main(app);
        }
        if let RunEvent::Exit = ev {
            // Arrêt propre du serveur embarqué : entrée standard fermée, attente, puis arrêt forcé.
            if let Some(r) = app.try_state::<Embedded>().and_then(|s| s.0.try_lock().ok().and_then(|mut g| g.take())) {
                tauri::async_runtime::block_on(embedded::stop(r));
            }
            // Puis la mise à jour prête, s'il y en a une (RG_37_11) : jamais pendant des exécutions.
            updates::install_pending(app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn adds_scheme_and_drops_path() {
        assert_eq!(normalize("cockpit.exemple.fr/app?x=1").unwrap(), "https://cockpit.exemple.fr");
        assert_eq!(normalize("http://127.0.0.1:7420/").unwrap(), "http://127.0.0.1:7420");
    }

    #[test]
    fn refuses_other_schemes() {
        assert!(normalize("file:///etc/passwd").is_err());
        assert!(normalize("javascript:alert(1)").is_err());
    }
}
