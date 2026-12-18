//! Client de bureau : la partie serveur du cockpit reste un service HTTP/WebSocket (`/api/v1`, `/ws/client`).
//! L'application Tauri s'y connecte de deux façons :
//!   1. serveur distant : l'adresse est vérifiée (`/api/v1/info`), puis la fenêtre affiche l'interface servie par ce serveur ;
//!   2. serveur local : l'application lance `node server/src/main.ts` en processus fils sur 127.0.0.1 et s'y connecte.
//! La fenêtre ne reçoit aucun droit de bureau : `capabilities/default.json` ne donne que `core:default`.

use serde::Serialize;
use std::sync::Mutex;
use tauri::{Manager, State};
use tokio::process::{Child, Command};

#[derive(Default)]
struct LocalServer(Mutex<Option<Child>>);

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

async fn probe(base: &str) -> Result<ServerInfo, String> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(6)).build().map_err(|e| e.to_string())?;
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

/// Vérifie le serveur puis y emmène la fenêtre.
#[tauri::command]
async fn open_server(window: tauri::WebviewWindow, url: String) -> Result<ServerInfo, String> {
    let info = probe(&normalize(&url)?).await?;
    let target: url::Url = info.url.parse().map_err(|e: url::ParseError| e.to_string())?;
    window.navigate(target).map_err(|e| e.to_string())?;
    Ok(info)
}

/// Lance le serveur en local. `project_dir` contient le dossier `server/` du dépôt ; Node 22.18 ou plus est requis.
#[tauri::command]
async fn start_local_server(state: State<'_, LocalServer>, project_dir: String, port: Option<u16>) -> Result<String, String> {
    let port = port.unwrap_or(7420);
    let base = format!("http://127.0.0.1:{port}");
    if probe(&base).await.is_ok() {
        return Ok(base); // déjà en marche
    }
    let child = Command::new("node")
        .arg("server/src/main.ts")
        .current_dir(&project_dir)
        .env("STT_HOST", "127.0.0.1")
        .env("STT_PORT", port.to_string())
        .env("STT_WEB_DIR", "web")
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("lancement de node impossible : {e}"))?;
    *state.0.lock().unwrap() = Some(child);
    for _ in 0..40 {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        if probe(&base).await.is_ok() {
            return Ok(base);
        }
    }
    Err("le serveur local n'a pas répondu en 10 s".into())
}

#[tauri::command]
fn stop_local_server(state: State<'_, LocalServer>) {
    if let Some(mut c) = state.0.lock().unwrap().take() {
        let _ = c.start_kill();
    }
}

pub fn run() {
    tauri::Builder::default()
        .manage(LocalServer::default())
        .invoke_handler(tauri::generate_handler![check_server, open_server, start_local_server, stop_local_server])
        .on_window_event(|w, ev| {
            if let tauri::WindowEvent::Destroyed = ev {
                if let Some(s) = w.app_handle().try_state::<LocalServer>() {
                    if let Some(mut c) = s.0.lock().unwrap().take() {
                        let _ = c.start_kill();
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("erreur au lancement de STT Cockpit");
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
