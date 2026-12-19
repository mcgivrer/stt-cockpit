//! Serveur embarqué (lot D) : l'application lance le serveur regroupé avec le Node livré à côté d'elle (sidecar),
//! l'ouvre au réseau local en HTTPS avec son propre certificat, l'annonce en mDNS, et sait demander au système
//! l'ouverture du pare-feu.
//!
//! Disposition une fois installée : `stt-node[.exe]` à côté de l'exécutable de l'application ; dans les ressources,
//! `server/server.mjs`, `web/` et `pack/` (produits par `npm run desktop:prepare`). Les données (base, dépôts, certificat,
//! journal) vont dans le dossier de données de l'application.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use stt_net::firewall::{self, Cmd, LinuxFirewall};
use stt_net::mdns::{Announcement, Announcer};
use stt_net::Fingerprint;
use tokio::process::{Child, Command};

pub const LOCAL_PORT: u16 = 7420;
pub const LAN_PORT: u16 = 7443;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LanInfo {
    pub port: u16,
    pub urls: Vec<String>,
    /// `sha256:…`, à comparer avec celle du code d'enrôlement donné aux runners.
    pub fingerprint: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct EmbeddedInfo {
    /// Adresse locale (boucle) où la fenêtre ouvre le cockpit.
    pub url: String,
    pub lan: Option<LanInfo>,
    /// L'annonce mDNS tourne : les runners lancés avec `--discover` trouvent le serveur seuls.
    pub announced: bool,
    /// Journal du serveur, pour le diagnostic.
    pub log: String,
}

pub struct Running {
    pub child: Child,
    pub announcer: Option<Announcer>,
    pub info: EmbeddedInfo,
    /// Point d'entrée lancé (serveur regroupé ou dépôt), pour savoir s'il faut relancer.
    pub entry: PathBuf,
    /// Programme Node, que la règle du pare-feu Windows désigne.
    pub node: PathBuf,
}

/// Ce qu'il faut pour lancer le serveur : le Node, le point d'entrée, l'interface et le pack, le dossier de données.
pub struct Layout {
    pub node: PathBuf,
    pub entry: PathBuf,
    pub web: PathBuf,
    pub pack: PathBuf,
    /// Base, dépôts, certificat et journal.
    pub data: PathBuf,
}

impl Layout {
    /// Application installée : le sidecar est copié à côté de l'exécutable, sous son nom sans cible
    /// (`tauri build` comme `tauri dev`) ; le serveur regroupé et ses ressources sont dans `resources`.
    pub fn bundled(resources: &Path, data: PathBuf) -> Result<Self, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = exe.parent().ok_or("dossier de l'application introuvable")?;
        Ok(Self {
            node: dir.join(format!("stt-node{}", std::env::consts::EXE_SUFFIX)),
            entry: resources.join("server").join("server.mjs"),
            web: resources.join("web"),
            pack: resources.join("pack"),
            data,
        })
    }

    /// Développement : le dépôt cloné, son TypeScript exécuté par le Node du système (22.18 ou plus).
    pub fn repo(dir: &Path) -> Self {
        Self { node: "node".into(), entry: dir.join("server").join("src").join("main.ts"), web: dir.join("web"), pack: dir.join("pack"), data: dir.join("data") }
    }

    pub fn check(&self) -> Result<(), String> {
        if self.node.is_absolute() && !self.node.exists() {
            return Err(format!("Node embarqué absent ({}) : l'application a été construite sans `npm run desktop:prepare`", self.node.display()));
        }
        if !self.entry.exists() {
            return Err(format!("serveur introuvable : {}", self.entry.display()));
        }
        Ok(())
    }
}

/// Certificat du serveur embarqué : créé une fois, puis réutilisé (son empreinte est épinglée par les runners enrôlés).
pub fn ensure_certificate(dir: &Path) -> Result<(PathBuf, PathBuf, Fingerprint), String> {
    let (cert, key) = (dir.join("cert.pem"), dir.join("key.pem"));
    if cert.exists() && key.exists() {
        let pem = std::fs::read_to_string(&cert).map_err(|e| e.to_string())?;
        return Ok((cert, key, Fingerprint::of_pem(&pem).map_err(|e| e.to_string())?));
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let host = stt_net::mdns::local_hostname();
    let s = stt_net::tls::generate_self_signed(&[host.clone(), format!("{host}.local")]).map_err(|e| format!("{e:#}"))?;
    std::fs::write(&cert, &s.cert_pem).map_err(|e| e.to_string())?;
    std::fs::write(&key, &s.key_pem).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600));
    }
    Ok((cert, key, s.fingerprint))
}

/// Lance le serveur ; l'appelant attend ensuite qu'il réponde. Son entrée standard reste ouverte : la fermer (arrêt
/// ou plantage de l'application) l'arrête proprement (`STT_STOP_ON_STDIN_CLOSE`).
pub fn spawn(layout: &Layout, port: u16, lan: Option<(u16, &Path, &Path)>) -> Result<(Child, PathBuf), String> {
    std::fs::create_dir_all(&layout.data).map_err(|e| e.to_string())?;
    let log = layout.data.join("server.log");
    let out = std::fs::File::create(&log).map_err(|e| e.to_string())?;
    let err = out.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = Command::new(&layout.node);
    cmd.arg(&layout.entry)
        .current_dir(&layout.data)
        .env("STT_HOST", "127.0.0.1")
        .env("STT_PORT", port.to_string())
        .env("STT_DATA_DIR", &layout.data)
        .env("STT_WEB_DIR", &layout.web)
        .env("STT_PACK_DIR", &layout.pack)
        .env("STT_STOP_ON_STDIN_CLOSE", "1")
        .stdin(Stdio::piped())
        .stdout(out)
        .stderr(err)
        .kill_on_drop(true);
    if let Some((lan_port, cert, key)) = lan {
        cmd.env("STT_LAN_PORT", lan_port.to_string()).env("STT_LAN_HOST", "0.0.0.0").env("STT_TLS_CERT", cert).env("STT_TLS_KEY", key);
    }
    no_window(&mut cmd);
    let child = cmd.spawn().map_err(|e| format!("lancement du serveur impossible ({}) : {e}", layout.node.display()))?;
    Ok((child, log))
}

/// Dernières lignes du journal, pour expliquer un échec de démarrage.
pub fn log_tail(log: &Path, lines: usize) -> String {
    let text = std::fs::read_to_string(log).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

/// Arrêt propre : fermer l'entrée standard, attendre, puis tuer si le serveur ne s'est pas arrêté.
pub async fn stop(mut running: Running) {
    drop(running.announcer.take());
    drop(running.child.stdin.take());
    if tokio::time::timeout(Duration::from_secs(5), running.child.wait()).await.is_err() {
        let _ = running.child.start_kill();
    }
}

/// Annonce le serveur sur le réseau local ; un échec n'empêche pas le serveur de tourner (adresse saisie à la main).
pub fn announce(lan: &LanInfo, protocol: u32, version: &str) -> Option<Announcer> {
    let fingerprint = Fingerprint::parse(&lan.fingerprint).ok();
    let a = Announcement { instance: format!("STT Cockpit sur {}", stt_net::mdns::local_hostname()), port: lan.port, fingerprint, protocol, version: version.into() };
    match Announcer::start(&a, false) {
        Ok(x) => Some(x),
        Err(e) => {
            eprintln!("annonce mDNS impossible : {e:#}");
            None
        }
    }
}

/// Chemin complet d'un programme cherché dans le PATH (`node` en développement) ; inchangé s'il est déjà absolu.
pub fn resolve_program(p: &Path) -> PathBuf {
    if p.is_absolute() {
        return p.to_path_buf();
    }
    let exe = format!("{}{}", p.display(), std::env::consts::EXE_SUFFIX);
    std::env::var_os("PATH")
        .and_then(|paths| std::env::split_paths(&paths).map(|d| d.join(&exe)).find(|c| c.is_file()))
        .unwrap_or_else(|| p.to_path_buf())
}

// ---- pare-feu -----------------------------------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug)]
pub struct FirewallStatus {
    /// `ouvert`, `ferme`, `aucun` (pas de pare-feu actif), `systeme` (l'OS demandera lui-même), `a-confirmer`.
    pub state: &'static str,
    pub detail: String,
    /// Le bouton « Autoriser » a un sens.
    pub can_open: bool,
}

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

async fn run(c: &Cmd) -> Result<(bool, String), String> {
    let mut cmd = Command::new(&c.program);
    cmd.args(&c.args).stdin(Stdio::null());
    no_window(&mut cmd);
    let out = tokio::time::timeout(Duration::from_secs(300), cmd.output())
        .await
        .map_err(|_| format!("{} : délai dépassé", c.program))?
        .map_err(|e| format!("{} : {e}", c.program))?;
    Ok((out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)).trim().to_string()))
}

async fn linux_active() -> Option<LinuxFirewall> {
    for (fw, probe) in firewall::linux_detect() {
        if matches!(run(&probe).await, Ok((true, _))) {
            return Some(fw);
        }
    }
    None
}

/// Ce que le pare-feu laisse passer, sans rien demander à la personne.
pub async fn firewall_status(lan_port: u16) -> FirewallStatus {
    if cfg!(windows) {
        return match run(&firewall::windows_check(lan_port)).await {
            Ok((true, _)) => FirewallStatus { state: "ouvert", detail: format!("Le pare-feu Windows laisse passer le port {lan_port} (réseaux privés)."), can_open: false },
            Ok((false, _)) => FirewallStatus { state: "ferme", detail: format!("Aucune règle pour le port {lan_port} : Windows bloquera les runners des autres machines."), can_open: true },
            Err(e) => FirewallStatus { state: "a-confirmer", detail: e, can_open: true },
        };
    }
    if cfg!(target_os = "macos") {
        let enabled = run(&firewall::macos_state()).await.map(|(_, o)| firewall::macos_enabled(&o)).unwrap_or(false);
        return FirewallStatus {
            state: "systeme",
            detail: if enabled {
                "Le pare-feu de macOS est actif : il demandera d’autoriser les connexions entrantes au premier runner.".into()
            } else {
                "macOS demandera l’accès au réseau local au premier démarrage ; le pare-feu est inactif.".into()
            },
            can_open: false,
        };
    }
    match linux_active().await {
        None => FirewallStatus { state: "aucun", detail: "Aucun pare-feu actif (ufw, firewalld) : rien à ouvrir.".into(), can_open: false },
        Some(fw) => FirewallStatus {
            state: "a-confirmer",
            detail: format!("{} est actif : ses règles ne se lisent qu’avec les droits d’administration. Autorisez le port {lan_port} et l’annonce mDNS.", fw_name(fw)),
            can_open: true,
        },
    }
}

fn fw_name(fw: LinuxFirewall) -> &'static str {
    match fw {
        LinuxFirewall::Ufw => "ufw",
        LinuxFirewall::Firewalld => "firewalld",
    }
}

/// Demande l'ouverture au système : UAC sous Windows, polkit (pkexec) sous Linux.
pub async fn open_firewall(lan_port: u16, node: &Path) -> FirewallStatus {
    if cfg!(windows) {
        let app = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
        return match run(&firewall::windows_open(lan_port, &node.display().to_string(), &app)).await {
            Ok((true, _)) => firewall_status(lan_port).await,
            Ok((false, out)) => FirewallStatus { state: "ferme", detail: format!("Autorisation refusée ou impossible. {out}"), can_open: true },
            Err(e) => FirewallStatus { state: "ferme", detail: e, can_open: true },
        };
    }
    if cfg!(target_os = "macos") {
        return firewall_status(lan_port).await;
    }
    let Some(fw) = linux_active().await else { return firewall_status(lan_port).await };
    match run(&firewall::linux_open(fw, lan_port)).await {
        Ok((true, _)) => FirewallStatus { state: "ouvert", detail: format!("{} autorise le port {lan_port} et l’annonce mDNS.", fw_name(fw)), can_open: false },
        Ok((false, out)) => FirewallStatus { state: "a-confirmer", detail: format!("Autorisation refusée ou impossible. {out}"), can_open: true },
        Err(e) => FirewallStatus { state: "a-confirmer", detail: e, can_open: true },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn certificate_is_created_once_then_reused() {
        let dir = tempfile_dir("certificat");
        let (_, _, a) = ensure_certificate(&dir).unwrap();
        let (_, _, b) = ensure_certificate(&dir).unwrap();
        assert_eq!(a, b, "l'empreinte épinglée par les runners ne doit pas changer d'un démarrage à l'autre");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn layouts_point_at_the_bundled_server_or_the_repository() {
        let b = Layout::bundled(Path::new("/opt/stt/ressources"), PathBuf::from("/donnees")).unwrap();
        assert_eq!(b.entry, Path::new("/opt/stt/ressources/server/server.mjs"));
        assert_eq!(b.pack, Path::new("/opt/stt/ressources/pack"));
        assert!(b.node.file_name().unwrap().to_string_lossy().starts_with("stt-node"));
        let r = Layout::repo(Path::new("/depot"));
        assert_eq!(r.entry, Path::new("/depot/server/src/main.ts"));
        assert_eq!(r.data, Path::new("/depot/data"));
        assert!(Layout::repo(Path::new("/nulle-part")).check().is_err());
    }

    #[test]
    fn programs_are_found_in_path() {
        let sh = resolve_program(Path::new("sh"));
        if cfg!(unix) {
            assert!(sh.is_absolute(), "{}", sh.display());
        }
        assert_eq!(resolve_program(Path::new("/bin/absolu")), Path::new("/bin/absolu"));
    }

    /// Bout à bout : le serveur regroupé (`npm run desktop:prepare`) démarre avec l'environnement de l'application,
    /// ouvert au réseau local avec le certificat créé ici, puis s'arrête quand on ferme son entrée standard.
    /// Ignoré si le serveur n'a pas été regroupé ou si `node` manque.
    #[test]
    fn bundled_server_starts_on_the_lan_and_stops_with_stdin() {
        let res = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let node = resolve_program(Path::new("node"));
        if !res.join("server").join("server.mjs").exists() || !node.is_absolute() {
            eprintln!("ignoré : serveur non regroupé ou node absent");
            return;
        }
        let data = tempfile_dir("bout-a-bout");
        let layout = Layout { node, entry: res.join("server").join("server.mjs"), web: res.join("web"), pack: res.join("pack"), data: data.clone() };
        layout.check().unwrap();
        let (cert, key, fp) = ensure_certificate(&data.join("tls")).unwrap();
        let port = free_port();
        let lan_port = free_port();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let (child, log) = spawn(&layout, port, Some((lan_port, &cert, &key))).unwrap();
            let client = reqwest::Client::new();
            let mut info = None;
            for _ in 0..80 {
                tokio::time::sleep(Duration::from_millis(250)).await;
                if let Ok(r) = client.get(format!("http://127.0.0.1:{port}/api/v1/info")).send().await {
                    info = r.json::<serde_json::Value>().await.ok();
                    break;
                }
            }
            let info = info.unwrap_or_else(|| panic!("pas de réponse :\n{}", log_tail(&log, 20)));
            let lan: LanInfo = serde_json::from_value(info["lan"].clone()).unwrap();
            assert_eq!(lan.port, lan_port);
            assert_eq!(Fingerprint::parse(&lan.fingerprint).unwrap(), fp, "le serveur sert le certificat créé par l'application");

            // Un client épinglé sur cette empreinte joint l'écoute réseau local.
            let tls = stt_net::tls::pinned_client_config(fp);
            let pinned = reqwest::Client::builder().use_preconfigured_tls(tls).build().unwrap();
            let r = pinned.get(format!("https://127.0.0.1:{lan_port}/api/v1/info")).send().await.unwrap();
            assert!(r.status().is_success());

            let running = Running { child, announcer: None, info: EmbeddedInfo { url: String::new(), lan: Some(lan), announced: false, log: String::new() }, entry: layout.entry.clone(), node: layout.node.clone() };
            let started = std::time::Instant::now();
            stop(running).await;
            assert!(started.elapsed() < Duration::from_secs(5), "arrêt par l'entrée standard, pas par le délai");
            assert!(std::net::TcpListener::bind(("127.0.0.1", port)).is_ok(), "port local libéré");
        });
        let _ = std::fs::remove_dir_all(data);
    }

    fn free_port() -> u16 {
        std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port()
    }

    /// Un dossier par test : ils tournent en parallèle.
    fn tempfile_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("stt-desktop-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }
}
