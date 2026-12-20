//! Mises à jour signées du runner (lot S5, RG_23_02 à RG_23_08).
//!
//! Le cockpit propose une version (`update.offer`) avec le manifeste de la release et sa signature. Le runner vérifie la
//! signature avec les clés publiques embarquées à la compilation : un cockpit compromis ne peut donc pas pousser un
//! binaire non signé (RG_23_05). Il passe en drain, télécharge le binaire de sa cible, vérifie sa taille et son SHA-256,
//! remplace son exécutable en gardant l'ancien (`<exécutable>.prev`, RG_23_06), puis se relance lui-même. La nouvelle
//! version démarre en probation : sans `welcome` au bout de 2 minutes, ou après des redémarrages répétés pendant la
//! période probatoire, elle restaure l'ancienne (RG_23_07). L'état de la mise à jour est gardé dans `update.json`, à
//! côté de la configuration, et rapporté au cockpit à chaque connexion.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{bail, Context, Result};
use base64::Engine;
use serde::{Deserialize, Serialize};

/// Cible des releases de ce binaire (RG_23_01), posée par `build.rs` : son triplet Rust, en musl pour Linux et en MSVC pour Windows.
pub const TARGET: &str = env!("STT_TARGET");

/// Version annoncée : celle de la release qui a construit le binaire (`STT_RUNNER_VERSION`), sinon celle du paquet.
pub const VERSION: &str = match option_env!("STT_RUNNER_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

/// Délai pour que la nouvelle version se connecte au cockpit (RG_23_07) : 2 minutes, ou `STT_RUNNER_HELLO_DEADLINE_S`.
pub fn hello_deadline() -> Duration {
    Duration::from_secs(std::env::var("STT_RUNNER_HELLO_DEADLINE_S").ok().and_then(|s| s.parse().ok()).filter(|&s| s > 0).unwrap_or(120))
}
/// Démarrages tolérés pendant la période probatoire avant de revenir en arrière.
const MAX_PROBATION_STARTS: u32 = 3;

const KEYS_FILE: &str = include_str!("../../pack/config/runner-release-keys.txt");

/// Clés publiques ed25519 embarquées (RG_23_08) : la courante et la suivante, une par ligne en base64 ; plus celles de
/// `STT_RELEASE_PUBKEYS` à la compilation (séparées par des virgules), pour un dépôt dérivé ou les tests de bout en bout.
pub fn release_keys() -> Vec<[u8; 32]> {
    let mut k = parse_keys(KEYS_FILE);
    k.extend(parse_keys(&option_env!("STT_RELEASE_PUBKEYS").unwrap_or("").replace(',', "\n")));
    k
}

pub fn parse_keys(text: &str) -> Vec<[u8; 32]> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(|l| base64::engine::general_purpose::STANDARD.decode(l).ok())
        .filter_map(|b| <[u8; 32]>::try_from(b.as_slice()).ok())
        .collect()
}

/// Manifeste d'une release (RG_23_02) : version, et pour chaque cible l'adresse, la taille et l'empreinte. Le protocole
/// de la version (`protocol`) ne sert qu'au cockpit, qui ne propose pas une version qu'il ne sait pas servir.
#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub format: u32,
    pub version: String,
    pub targets: HashMap<String, TargetFile>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TargetFile {
    pub url: String,
    pub sha256: String,
    pub size: u64,
}

/// Vérifie la signature ed25519 du manifeste tel qu'il a été signé, octet pour octet, puis le lit.
pub fn verify_manifest(manifest: &str, signature_b64: &str, keys: &[[u8; 32]]) -> Result<Manifest> {
    if keys.is_empty() {
        bail!("ce binaire n'embarque aucune clé de release : il ne se met pas à jour seul (pack/config/runner-release-keys.txt)");
    }
    let sig = base64::engine::general_purpose::STANDARD.decode(signature_b64.trim()).context("signature illisible (base64)")?;
    let ok = keys.iter().any(|k| ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, k).verify(manifest.as_bytes(), &sig).is_ok());
    if !ok {
        bail!("signature du manifeste invalide : binaire refusé");
    }
    let m: Manifest = serde_json::from_str(manifest).context("manifeste illisible")?;
    if m.format != 1 {
        bail!("format de manifeste {} inconnu", m.format);
    }
    Ok(m)
}

/// Entrée du manifeste pour une version et une cible données, après vérification de la signature.
pub fn target_of(manifest: &str, signature_b64: &str, keys: &[[u8; 32]], version: &str, target: &str) -> Result<TargetFile> {
    let m = verify_manifest(manifest, signature_b64, keys)?;
    if m.version != version {
        bail!("le manifeste signé est celui de {}, pas de {version}", m.version);
    }
    let t = m.targets.get(target).with_context(|| format!("la release {version} n'a pas de binaire pour {target}"))?.clone();
    if !t.url.starts_with("https://") && !t.url.starts_with("http://") {
        bail!("adresse de téléchargement invalide : {}", t.url);
    }
    Ok(t)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Télécharge le binaire dans `dest`, sans dépasser la taille annoncée, et vérifie son SHA-256.
pub fn download(t: &TargetFile, dest: &Path) -> Result<()> {
    // Le proxy de la machine (HTTPS_PROXY…) sert pour GitHub, jamais pour une adresse locale.
    let host = t.url.split("://").nth(1).unwrap_or("").split(['/', ':']).next().unwrap_or("");
    let local = matches!(host, "127.0.0.1" | "localhost" | "[") || t.url.contains("://[::1]");
    let agent = ureq::AgentBuilder::new().try_proxy_from_env(!local).timeout_connect(Duration::from_secs(20)).timeout_read(Duration::from_secs(60)).build();
    let resp = agent.get(&t.url).call().with_context(|| format!("téléchargement de {}", t.url))?;
    let mut body = resp.into_reader().take(t.size + 1);
    let mut f = std::fs::File::create(dest).with_context(|| format!("écriture de {}", dest.display()))?;
    let mut ctx = ring::digest::Context::new(&ring::digest::SHA256);
    let (mut buf, mut n) = (vec![0u8; 64 * 1024], 0u64);
    loop {
        let k = body.read(&mut buf)?;
        if k == 0 {
            break;
        }
        n += k as u64;
        ctx.update(&buf[..k]);
        f.write_all(&buf[..k])?;
    }
    f.sync_all()?;
    drop(f);
    let sum = hex(ctx.finish().as_ref());
    if n != t.size || !sum.eq_ignore_ascii_case(&t.sha256) {
        let _ = std::fs::remove_file(dest);
        bail!("binaire altéré : {n} octets, sha256 {sum} (attendu {} octets, {})", t.size, t.sha256);
    }
    Ok(())
}

/// Le binaire téléchargé démarre et annonce la version attendue : un binaire d'une autre cible ou abîmé n'est pas installé.
pub fn smoke_test(bin: &Path, version: &str) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(bin, std::fs::Permissions::from_mode(0o755))?;
    }
    let out = std::process::Command::new(bin).arg("--version").output().with_context(|| format!("le nouveau binaire ne démarre pas ({})", bin.display()))?;
    let text = String::from_utf8_lossy(&out.stdout);
    if !out.status.success() || !text.split_whitespace().any(|w| w == version) {
        bail!("le nouveau binaire annonce « {} » au lieu de {version}", text.trim());
    }
    Ok(())
}

/// Emplacements de l'exécutable et de ses voisins : l'ancien (`.prev`) et le téléchargement en cours.
#[derive(Debug, Clone)]
pub struct Paths {
    pub exe: PathBuf,
    pub prev: PathBuf,
    pub download: PathBuf,
}

impl Paths {
    pub fn of(exe: PathBuf) -> Paths {
        let name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "stt-runner".into());
        Paths { prev: exe.with_file_name(format!("{name}.prev")), download: exe.with_file_name(format!(".{name}.new")), exe }
    }

    /// L'exécutable en cours ; à lire avant toute bascule (sous Linux, un exécutable renommé change de chemin).
    pub fn current() -> Result<Paths> {
        let exe = std::env::current_exe().context("chemin de l'exécutable")?;
        Ok(Paths::of(std::fs::canonicalize(&exe).unwrap_or(exe)))
    }
}

/// RG_23_06 : remplace l'exécutable par le binaire téléchargé, en gardant l'ancien en `.prev`. Les deux renommages
/// restent dans le même dossier, donc atomiques ; un exécutable en cours se renomme sous Linux, macOS et Windows.
pub fn install(p: &Paths) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&p.download, std::fs::Permissions::from_mode(0o755))?;
    }
    let _ = std::fs::remove_file(&p.prev);
    std::fs::rename(&p.exe, &p.prev).with_context(|| format!("impossible de mettre de côté {} (droits d'écriture sur son dossier ?)", p.exe.display()))?;
    if let Err(e) = std::fs::rename(&p.download, &p.exe) {
        let _ = std::fs::rename(&p.prev, &p.exe);
        return Err(e).context("bascule sur le nouveau binaire");
    }
    Ok(())
}

/// Retour arrière (RG_23_07, RG_15_18) : l'ancien binaire reprend sa place ; celui qu'il remplaçait est supprimé.
pub fn restore(p: &Paths) -> Result<()> {
    if !p.prev.exists() {
        bail!("aucune version précédente gardée ({})", p.prev.display());
    }
    let failed = p.exe.with_file_name(format!(".{}.failed", p.exe.file_name().unwrap_or_default().to_string_lossy()));
    let _ = std::fs::remove_file(&failed);
    std::fs::rename(&p.exe, &failed).context("mise de côté du binaire en échec")?;
    if let Err(e) = std::fs::rename(&p.prev, &p.exe) {
        let _ = std::fs::rename(&failed, &p.exe);
        return Err(e).context("restauration de la version précédente");
    }
    let _ = std::fs::remove_file(&failed);
    Ok(())
}

/// Arguments de relance : ceux du lancement, sans le jeton d'enrôlement, déjà consommé.
pub fn relaunch_args(args: impl IntoIterator<Item = OsString>) -> Vec<OsString> {
    let mut out = vec![];
    let mut skip = false;
    for a in args {
        if skip {
            skip = false;
            continue;
        }
        let s = a.to_string_lossy();
        if s == "--join-token" {
            skip = true;
            continue;
        }
        if s.starts_with("--join-token=") {
            continue;
        }
        out.push(a);
    }
    out
}

/// Relance le runner depuis `exe` avec les mêmes arguments. Sous Unix, le processus est remplacé (même PID : un service
/// systemd ou launchd n'y voit rien) ; sous Windows, le nouveau binaire est lancé et celui-ci s'arrête.
pub fn relaunch(exe: &Path) -> ! {
    let args = relaunch_args(std::env::args_os().skip(1));
    tracing::info!("relance de {}", crate::journal::Redactor::new().redact(&exe.display().to_string()));
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let err = std::process::Command::new(exe).args(&args).exec();
        eprintln!("relance impossible : {err}");
        std::process::exit(1);
    }
    #[cfg(not(unix))]
    {
        match std::process::Command::new(exe).args(&args).spawn() {
            Ok(_) => std::process::exit(0),
            Err(e) => {
                eprintln!("relance impossible : {e}");
                std::process::exit(1);
            }
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// État d'une mise à jour, gardé sur disque entre deux binaires et rapporté au cockpit (`update.status`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UpdateState {
    /// probation | done | failed | rolled_back
    pub phase: String,
    pub from: String,
    pub to: String,
    /// Fin de la période probatoire (ms depuis l'époque).
    #[serde(default)]
    pub until: u64,
    #[serde(default)]
    pub starts: u32,
    #[serde(default)]
    pub error: Option<String>,
    /// Version gardée en `.prev`, pour un retour arrière demandé depuis le cockpit.
    #[serde(default)]
    pub prev_version: Option<String>,
    /// Le cockpit a reçu cet état.
    #[serde(default)]
    pub reported: bool,
}

impl UpdateState {
    pub fn load(path: &Path) -> Option<UpdateState> {
        std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok())
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(&tmp, path)?;
        Ok(())
    }
}

/// Ce que décide le binaire au démarrage, d'après l'état laissé par la mise à jour.
#[derive(Debug, PartialEq)]
pub enum Startup {
    /// Rien en cours.
    Normal,
    /// Nouvelle version en probation : elle doit se connecter avant `HELLO_DEADLINE`.
    Probation,
    /// Trop de démarrages pendant la probation : revenir à la version précédente.
    RollBack(String),
}

/// RG_23_07 : au démarrage d'une nouvelle version, compte les démarrages de la période probatoire.
pub fn on_startup(state: &mut Option<UpdateState>, version: &str, now: u64) -> Startup {
    let Some(s) = state.as_mut() else { return Startup::Normal };
    if s.phase != "probation" {
        return Startup::Normal;
    }
    if version != s.to {
        // Le binaire n'est pas la nouvelle version : l'ancien a repris sa place hors du runner.
        s.phase = "rolled_back".into();
        s.error = Some(format!("au démarrage, le binaire est en {version}, pas en {}", s.to));
        s.reported = false;
        return Startup::Normal;
    }
    s.starts += 1;
    if now < s.until && s.starts > MAX_PROBATION_STARTS {
        return Startup::RollBack(format!("{} démarrages pendant la période probatoire", s.starts));
    }
    Startup::Probation
}

/// Fin de période probatoire réussie : la nouvelle version est confirmée.
pub fn confirm_if_due(state: &mut Option<UpdateState>, now: u64) -> bool {
    match state.as_mut() {
        Some(s) if s.phase == "probation" && now >= s.until => {
            s.phase = "done".into();
            s.reported = false;
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::KeyPair;

    fn keypair() -> (ring::signature::Ed25519KeyPair, [u8; 32]) {
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = ring::signature::Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = ring::signature::Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let pk: [u8; 32] = kp.public_key().as_ref().try_into().unwrap();
        (kp, pk)
    }

    fn manifest(version: &str) -> String {
        format!(r#"{{"format":1,"version":"{version}","protocol":3,"targets":{{"{TARGET}":{{"url":"https://exemple.fr/r","sha256":"00","size":3}}}}}}"#)
    }

    #[test]
    fn signed_manifest_is_accepted_only_with_an_embedded_key() {
        let (kp, pk) = keypair();
        let (_, other) = keypair();
        let m = manifest("0.5.0");
        let sig = base64::engine::general_purpose::STANDARD.encode(kp.sign(m.as_bytes()));
        assert_eq!(target_of(&m, &sig, &[other, pk], "0.5.0", TARGET).unwrap().size, 3, "clé suivante : la rotation passe");
        assert!(target_of(&m, &sig, &[other], "0.5.0", TARGET).unwrap_err().to_string().contains("signature du manifeste invalide"));
        assert!(target_of(&m, &sig, &[], "0.5.0", TARGET).unwrap_err().to_string().contains("aucune clé"));
        let altered = m.replace("0.5.0", "0.5.1");
        assert!(target_of(&altered, &sig, &[pk], "0.5.1", TARGET).is_err(), "manifeste modifié après signature");
        assert!(target_of(&m, &sig, &[pk], "0.6.0", TARGET).unwrap_err().to_string().contains("pas de 0.6.0"));
        assert!(target_of(&m, &sig, &[pk], "0.5.0", "riscv64-autre").unwrap_err().to_string().contains("pas de binaire"));
    }

    #[test]
    fn keys_file_lines() {
        let k = base64::engine::general_purpose::STANDARD.encode([7u8; 32]);
        assert_eq!(parse_keys(&format!("# commentaire\n\n{k}\n  {k}  \ncourt\n")), vec![[7u8; 32], [7u8; 32]]);
        assert!(parse_keys(KEYS_FILE).len() <= 2);
    }

    #[test]
    fn install_keeps_prev_and_restore_puts_it_back() {
        let dir = tempfile::tempdir().unwrap();
        let p = Paths::of(dir.path().join("stt-runner"));
        std::fs::write(&p.exe, "ancien").unwrap();
        std::fs::write(&p.download, "nouveau").unwrap();
        install(&p).unwrap();
        assert_eq!(std::fs::read_to_string(&p.exe).unwrap(), "nouveau");
        assert_eq!(std::fs::read_to_string(&p.prev).unwrap(), "ancien");
        assert!(!p.download.exists());
        restore(&p).unwrap();
        assert_eq!(std::fs::read_to_string(&p.exe).unwrap(), "ancien");
        assert!(!p.prev.exists());
        assert!(restore(&p).unwrap_err().to_string().contains("aucune version précédente"));
        // Téléchargement absent : l'exécutable reste en place.
        assert!(install(&p).is_err());
        assert_eq!(std::fs::read_to_string(&p.exe).unwrap(), "ancien");
    }

    #[cfg(unix)]
    #[test]
    fn smoke_test_runs_the_new_binary() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("b");
        std::fs::write(&bin, "#!/bin/sh\necho stt-runner 0.5.0\n").unwrap();
        smoke_test(&bin, "0.5.0").unwrap();
        assert!(smoke_test(&bin, "0.5.1").unwrap_err().to_string().contains("au lieu de 0.5.1"));
        std::fs::write(&bin, "pas un exécutable").unwrap();
        assert!(smoke_test(&bin, "0.5.0").is_err());
    }

    #[test]
    fn relaunch_drops_the_join_token() {
        let a = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(relaunch_args(a(&["--server", "https://x", "--join-token", "sttj_1", "--name", "atelier"])), a(&["--server", "https://x", "--name", "atelier"]));
        assert_eq!(relaunch_args(a(&["--join-token=sttj_1", "--discover"])), a(&["--discover"]));
    }

    #[test]
    fn probation_counts_starts_then_rolls_back() {
        let st = |starts| Some(UpdateState { phase: "probation".into(), from: "0.4.0".into(), to: "0.5.0".into(), until: 1_000, starts, error: None, prev_version: Some("0.4.0".into()), reported: false });
        let mut s = st(0);
        assert_eq!(on_startup(&mut s, "0.5.0", 10), Startup::Probation);
        assert_eq!(s.as_ref().unwrap().starts, 1);
        let mut s = st(3);
        assert!(matches!(on_startup(&mut s, "0.5.0", 10), Startup::RollBack(_)));
        let mut s = st(3);
        assert_eq!(on_startup(&mut s, "0.5.0", 2_000), Startup::Probation, "après la période, un redémarrage n'est plus un échec de la mise à jour");
        let mut s = st(0);
        assert_eq!(on_startup(&mut s, "0.4.0", 10), Startup::Normal);
        assert_eq!(s.as_ref().unwrap().phase, "rolled_back");
        let mut s = st(1);
        assert!(!confirm_if_due(&mut s, 999));
        assert!(confirm_if_due(&mut s, 1_000));
        assert_eq!(s.unwrap().phase, "done");
        assert_eq!(on_startup(&mut None, "0.5.0", 0), Startup::Normal);
    }

    #[test]
    fn download_checks_size_and_sha256() {
        // Serveur HTTP minimal en local : une réponse, puis fermeture.
        let body = b"binaire-v2".to_vec();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let served = body.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(2) {
                let mut s = stream.unwrap();
                let mut req = [0u8; 1024];
                let _ = s.read(&mut req);
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", served.len()).as_bytes());
                let _ = s.write_all(&served);
            }
        });
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("b");
        let sha = hex(ring::digest::digest(&ring::digest::SHA256, &body).as_ref());
        let ok = TargetFile { url: format!("http://127.0.0.1:{port}/b"), sha256: sha, size: body.len() as u64 };
        download(&ok, &dest).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), body);
        let bad = TargetFile { sha256: "ab".repeat(32), ..ok };
        assert!(download(&bad, &dest).unwrap_err().to_string().contains("binaire altéré"));
        assert!(!dest.exists());
    }
}
