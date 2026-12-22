//! stt-runner : agent d'une machine du parc. Il se connecte au serveur du cockpit, annonce les harnesses installés
//! (Claude Code, Codex, Antigravity, Mistral Vibe) et exécute les runs qu'on lui confie.

mod adapters;
mod config;
mod journal;
mod contract;
mod exec;
mod git;
mod protocol;
mod state;
mod update;

use anyhow::{bail, Context, Result};
use clap::Parser;
use config::Config;
use futures_util::{SinkExt, StreamExt};
use protocol::{FromServer, ToServer, UpdateOffer, Usage, PROTOCOL_VERSION};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

#[derive(Parser)]
#[command(name = "stt-runner", version = update::VERSION, about = "Runner du cockpit STT")]
struct Cli {
    #[command(subcommand)]
    cmd: Option<Cmd>,
    /// Fichier de configuration (défaut : ~/.config/stt-runner/config.toml).
    #[arg(long, env = "STT_RUNNER_CONFIG")]
    config: Option<PathBuf>,
    /// Adresse du serveur ; écrase la configuration et crée le fichier si besoin.
    #[arg(long, env = "STT_SERVER")]
    server: Option<String>,
    /// Code d'enrôlement (stt1.…, avec l'empreinte du certificat à épingler) ou jeton seul (sttj_…).
    #[arg(long, env = "STT_JOIN_TOKEN")]
    join_token: Option<String>,
    /// Trouve le serveur sur le réseau local (mDNS), au démarrage et après chaque coupure.
    #[arg(long)]
    discover: bool,
    /// Nom de la machine dans le cockpit.
    #[arg(long)]
    name: Option<String>,
    /// Modèles accessibles sur cette machine pour un fournisseur, gardés dans la configuration :
    /// `--models vibe=mistral-5-0-nano,devstral-small` (répétable ; `vibe=` rend la main à l'adaptateur).
    #[arg(long = "models", value_name = "FOURNISSEUR=MODÈLES")]
    models: Vec<String>,
    /// Dossier du runner (projets et exécutions hors projet) ; défaut : ~/.stt-cockpit/runners/<nom du runner>.
    #[arg(long)]
    workdir: Option<PathBuf>,
    /// Active l'adaptateur factice (tests de bout en bout).
    #[arg(long)]
    mock: bool,
    /// Affiche les harnesses détectés et quitte.
    #[arg(long)]
    probe: bool,
}

#[derive(clap::Subcommand)]
enum Cmd {
    /// Confronte les adaptateurs aux CLI installés (hors ligne par défaut ; --live pour les scénarios réels).
    Contract {
        /// Fournisseurs à tester (claude, codex, agy, vibe) ; tous par défaut.
        #[arg(long = "provider")]
        providers: Vec<String>,
        /// Scénarios réels avec les comptes de cette machine (consomme un peu de crédit).
        #[arg(long)]
        live: bool,
        /// Dossier où enregistrer les flux bruts, les attentes et le rapport.
        #[arg(long)]
        record: Option<PathBuf>,
        /// Modèle imposé pour les scénarios réels.
        #[arg(long)]
        model: Option<String>,
        /// Plafond de dépense par scénario réel, en dollars.
        #[arg(long, default_value_t = 0.5)]
        max_usd: f64,
    },
    /// Liste les cockpits annoncés sur le réseau local (mDNS) et quitte.
    Discover {
        /// Durée de l'écoute, en secondes.
        #[arg(long, default_value_t = 4)]
        timeout: u64,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    // Heure locale avec son décalage ; couleurs seulement dans un terminal (pas dans un fichier ou journald).
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .with_timer(tracing_subscriber::fmt::time::ChronoLocal::new("%Y-%m-%d %H:%M:%S%.3f %:z".into()))
        .with_ansi(std::io::IsTerminal::is_terminal(&std::io::stdout()))
        .init();
    let cli = Cli::parse();
    let path = cli.config.clone().unwrap_or_else(Config::default_path);

    if let Some(Cmd::Contract { providers, live, record, model, max_usd }) = cli.cmd {
        // Le banc n'a besoin que des chemins de binaires : pas de serveur ni d'enrôlement.
        let clis = Config::load(&path).map(|c| c.clis).unwrap_or_default();
        if live {
            eprintln!("Scénarios réels : chaque CLI testé reçoit 6 ou 7 petites demandes (plafond {max_usd} $ chacune quand le CLI le permet).");
        }
        let ok = contract::run(&clis, contract::ContractArgs { providers, live, record, model, max_usd }).await?;
        std::process::exit(if ok { 0 } else { 1 });
    }

    // Le code d'enrôlement peut porter l'empreinte du certificat du serveur : elle sert aussi à choisir le bon cockpit.
    let code = cli.join_token.as_deref().map(stt_net::enroll::EnrollCode::parse).transpose()?;
    let expected = code.as_ref().and_then(|c| c.fingerprint);

    if let Some(Cmd::Discover { timeout }) = cli.cmd {
        let found = tokio::task::spawn_blocking(move || stt_net::mdns::discover(Duration::from_secs(timeout), false)).await??;
        if found.is_empty() {
            println!("Aucun cockpit annoncé sur le réseau local.");
        }
        for f in &found {
            let mark = if expected.is_some() && f.fingerprint == expected { "  ← celui du code d'enrôlement" } else { "" };
            let fp = f.fingerprint.map(|x| x.to_string()).unwrap_or_else(|| "sans certificat".into());
            println!("{}  {}  {}  protocole {}{mark}", f.instance, f.urls().join(" "), fp, f.protocol.map(|p| p.to_string()).unwrap_or_else(|| "?".into()));
        }
        return Ok(());
    }

    let mut cfg = match Config::load(&path) {
        Ok(c) => c,
        Err(_) if cli.server.is_some() || cli.discover => toml::from_str(&format!("server_url = {:?}", cli.server.clone().unwrap_or_default()))?,
        Err(e) => bail!("{e:#}\nPremier lancement : stt-runner --server <url> --join-token <code>, ou stt-runner --discover --join-token <code>"),
    };
    if let Some(s) = cli.server {
        cfg.server_url = s;
    }
    if let Some(c) = code {
        // Un code d'enrôlement donné, c'est un nouvel enrôlement : le jeton de machine d'un enrôlement précédent
        // (autre cockpit, base remise à zéro, machine révoquée) passerait devant lui et serait refusé.
        cfg.machine_token = None;
        cfg.join_token = Some(c.token);
        if let Some(fp) = c.fingerprint {
            cfg.server_fingerprint = Some(fp.to_string());
        }
    }
    cfg.discover |= cli.discover;
    if cfg.discover {
        rediscover(&mut cfg).await;
    }
    if cfg.server_url.is_empty() {
        bail!("adresse du serveur inconnue : --server <url>, ou --discover sur le réseau local");
    }
    if cli.name.is_some() {
        cfg.name = cli.name;
    }
    for m in &cli.models {
        let (provider, list) = m.split_once('=').with_context(|| format!("--models {m} : attendu fournisseur=modèle1,modèle2"))?;
        let list: Vec<String> = list.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect();
        if list.is_empty() {
            cfg.models.remove(provider.trim());
        } else {
            cfg.models.insert(provider.trim().to_string(), list);
        }
    }
    cfg.mock |= cli.mock;
    // Dossier du runner, choisi une fois puis gardé : renommer le runner ne déplace pas ses projets.
    if let Some(w) = cli.workdir {
        cfg.workdir = Some(std::path::absolute(&w).unwrap_or(w));
    }
    if cfg.workdir.is_none() {
        cfg.workdir = Some(config::default_runner_dir(&cfg.name.clone().unwrap_or_else(hostname)));
    }
    if cfg.uuid.is_none() {
        cfg.uuid = Some(uuid::Uuid::new_v4().to_string());
    }
    cfg.save(&path)?;

    if cli.probe {
        for (a, bin) in adapters::registry(&cfg.clis, cfg.mock) {
            let p = adapters::with_models(adapters::probe(a.as_ref(), &bin).await, &cfg.models);
            let models = if p.models.is_empty() { String::new() } else { format!("  modèles : {}", p.models.join(", ")) };
            println!("{:<8} {}  {}{models}", p.provider, if p.ok { "ok " } else { "ABS" }, p.version.or(p.error).unwrap_or_default());
        }
        return Ok(());
    }

    // Lot S5 : état d'une mise à jour laissé par le binaire précédent (RG_23_07).
    let ctl = Arc::new(UpdateCtl::start(&path)?);

    // Reconnexion avec attente croissante (1 s -> 30 s) ; un rejet définitif arrête le runner.
    let mut wait = 1u64;
    loop {
        match session(&mut cfg, &path, &ctl).await {
            // En probation, un refus du cockpit est un échec de la nouvelle version : retour à la précédente (RG_23_07).
            Ok(Outcome::Rejected(reason)) if ctl.in_probation() => ctl.roll_back(&format!("refusée par le cockpit : {reason}")),
            Ok(Outcome::Rejected(reason)) => bail!("rejeté par le serveur : {reason}"),
            Ok(Outcome::Closed(was_up)) => {
                if was_up {
                    wait = 1;
                }
                tracing::warn!("connexion fermée, nouvelle tentative dans {wait} s");
            }
            Err(e) => {
                tracing::warn!("connexion impossible : {e:#} — nouvelle tentative dans {wait} s");
                // L'adresse du poste qui héberge le cockpit a pu changer (DHCP) : on la cherche de nouveau.
                if cfg.discover && rediscover(&mut cfg).await {
                    let _ = cfg.save(&path);
                }
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(wait)) => {}
            _ = tokio::signal::ctrl_c() => return Ok(()),
        }
        wait = (wait * 2).min(30);
    }
}

enum Outcome {
    Rejected(String),
    /// `true` si la connexion avait été acceptée avant de se fermer.
    Closed(bool),
}

struct Running {
    cancel: oneshot::Sender<()>,
}

type RunningMap = Arc<Mutex<HashMap<String, Running>>>;

/// Mise à jour du runner (lot S5) : état sur disque, drain en cours, connexion acceptée.
struct UpdateCtl {
    paths: update::Paths,
    state_path: PathBuf,
    state: Mutex<Option<update::UpdateState>>,
    /// Une mise à jour ou un retour arrière est en cours : une seule à la fois.
    busy: AtomicBool,
    /// Drain (RG_23_04) : plus aucune exécution acceptée.
    draining: AtomicBool,
    /// Le cockpit a accepté ce binaire (`welcome`).
    welcomed: Arc<AtomicBool>,
}

impl UpdateCtl {
    /// Au démarrage : compte les démarrages de la probation, revient en arrière si besoin, arme le délai de 2 minutes.
    fn start(cfg_path: &Path) -> Result<UpdateCtl> {
        let state_path = cfg_path.with_file_name("update.json");
        let mut state = update::UpdateState::load(&state_path);
        let decision = update::on_startup(&mut state, update::VERSION, update::now_ms());
        if let Some(s) = &state {
            s.save(&state_path)?;
        }
        let ctl = UpdateCtl {
            paths: update::Paths::current()?,
            state_path,
            state: Mutex::new(state),
            busy: AtomicBool::new(false),
            draining: AtomicBool::new(false),
            welcomed: Arc::new(AtomicBool::new(false)),
        };
        match decision {
            update::Startup::RollBack(why) => ctl.roll_back(&why),
            update::Startup::Probation => {
                tracing::info!("version {} en probation : connexion attendue sous {} s", update::VERSION, update::hello_deadline().as_secs());
                let (welcomed, paths, state_path) = (ctl.welcomed.clone(), ctl.paths.clone(), ctl.state_path.clone());
                tokio::spawn(async move {
                    tokio::time::sleep(update::hello_deadline()).await;
                    if !welcomed.load(Ordering::SeqCst) {
                        let state = Mutex::new(update::UpdateState::load(&state_path));
                        let c = UpdateCtl { paths, state_path, state, busy: AtomicBool::new(true), draining: AtomicBool::new(true), welcomed };
                        c.roll_back(&format!("pas de connexion au cockpit au bout de {} s", update::hello_deadline().as_secs()));
                    }
                });
            }
            update::Startup::Normal => {}
        }
        Ok(ctl)
    }

    fn save(&self) {
        if let Some(s) = self.state.lock().unwrap().as_ref() {
            if let Err(e) = s.save(&self.state_path) {
                tracing::warn!("état de mise à jour non enregistré : {e:#}");
            }
        }
    }

    fn in_probation(&self) -> bool {
        self.state.lock().unwrap().as_ref().is_some_and(|s| s.phase == "probation" && s.to == update::VERSION)
    }

    /// Version gardée en `.prev`, si le fichier est toujours là.
    fn prev_version(&self) -> Option<String> {
        if !self.paths.prev.exists() {
            return None;
        }
        self.state.lock().unwrap().as_ref().and_then(|s| s.prev_version.clone())
    }

    /// État à rapporter au cockpit, une fois.
    fn pending_report(&self) -> Option<ToServer> {
        let mut g = self.state.lock().unwrap();
        let s = g.as_mut()?;
        if s.reported {
            return None;
        }
        s.reported = true;
        let until = (s.phase == "probation").then_some(s.until);
        let msg = ToServer::UpdateStatus { version: s.to.clone(), from: s.from.clone(), phase: s.phase.clone(), error: s.error.clone(), until };
        drop(g);
        self.save();
        Some(msg)
    }

    /// Retour à la version précédente (RG_23_07, RG_15_18), puis relance ; sans version précédente, l'échec est gardé.
    fn roll_back(&self, why: &str) -> ! {
        tracing::warn!("retour à la version précédente : {why}");
        let prev = self.state.lock().unwrap().as_ref().and_then(|s| s.prev_version.clone()).unwrap_or_else(|| "précédente".into());
        match update::restore(&self.paths) {
            Ok(()) => {
                *self.state.lock().unwrap() = Some(update::UpdateState {
                    phase: "rolled_back".into(),
                    from: update::VERSION.into(),
                    to: prev,
                    until: 0,
                    starts: 0,
                    error: Some(why.into()),
                    prev_version: None,
                    reported: false,
                });
                self.save();
                update::relaunch(&self.paths.exe)
            }
            Err(e) => {
                tracing::error!("retour arrière impossible : {e:#}");
                *self.state.lock().unwrap() = Some(update::UpdateState {
                    phase: "failed".into(),
                    from: update::VERSION.into(),
                    to: prev,
                    until: 0,
                    starts: 0,
                    error: Some(format!("{why} ; retour arrière impossible : {e:#}")),
                    prev_version: None,
                    reported: false,
                });
                self.save();
                std::process::exit(1)
            }
        }
    }
}

/// RG_23_04 : attend la fin des exécutions en cours, au plus `timeout` ; ensuite, ou sans drain, les arrête proprement.
async fn drain(running: &RunningMap, wait: bool, timeout: Duration) {
    let start = std::time::Instant::now();
    while wait && !running.lock().unwrap().is_empty() && start.elapsed() < timeout {
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let left: Vec<Running> = running.lock().unwrap().drain().map(|(_, r)| r).collect();
    if !left.is_empty() {
        tracing::warn!("{} exécution(s) arrêtée(s) avant la mise à jour", left.len());
        for r in left {
            let _ = r.cancel.send(());
        }
        // Le temps que leurs fins (run.ended) partent au cockpit.
        tokio::time::sleep(Duration::from_secs(10)).await;
    }
}

/// Mise à jour proposée par le cockpit : signature, drain, téléchargement, bascule, puis relance en probation.
async fn apply_offer(o: UpdateOffer, ctl: Arc<UpdateCtl>, out: mpsc::UnboundedSender<ToServer>, running: RunningMap) {
    let status = |phase: &str, error: Option<String>| {
        let _ = out.send(ToServer::UpdateStatus { version: o.version.clone(), from: update::VERSION.into(), phase: phase.into(), error, until: None });
    };
    let fail = |e: anyhow::Error| {
        tracing::warn!("mise à jour vers {} abandonnée : {e:#}", o.version);
        status("failed", Some(format!("{e:#}")));
        ctl.draining.store(false, Ordering::SeqCst);
        ctl.busy.store(false, Ordering::SeqCst);
    };
    // RG_23_05 : la signature d'abord ; un manifeste non signé ne déclenche même pas de drain.
    let target = match update::target_of(&o.manifest, &o.signature, &update::release_keys(), &o.version, update::TARGET) {
        Ok(t) => t,
        Err(e) => return fail(e),
    };
    tracing::info!("mise à jour vers {} : drain{}", o.version, if o.drain { "" } else { " sans attente" });
    ctl.draining.store(true, Ordering::SeqCst);
    status("draining", None);
    drain(&running, o.drain, Duration::from_secs(o.drain_timeout_s)).await;
    status("downloading", None);
    let paths = ctl.paths.clone();
    let version = o.version.clone();
    match tokio::task::spawn_blocking(move || update::download(&target, &paths.download).and_then(|_| update::smoke_test(&paths.download, &version))).await {
        Ok(Ok(())) => {}
        Ok(Err(e)) => {
            let _ = std::fs::remove_file(&ctl.paths.download);
            return fail(e);
        }
        Err(e) => return fail(e.into()),
    }
    status("installing", None);
    if let Err(e) = update::install(&ctl.paths) {
        let _ = std::fs::remove_file(&ctl.paths.download);
        return fail(e);
    }
    *ctl.state.lock().unwrap() = Some(update::UpdateState {
        phase: "probation".into(),
        from: update::VERSION.into(),
        to: o.version.clone(),
        until: update::now_ms() + o.probation_s * 1000,
        starts: 0,
        error: None,
        prev_version: Some(update::VERSION.into()),
        reported: false,
    });
    ctl.save();
    // Le temps que les derniers messages partent.
    tokio::time::sleep(Duration::from_millis(400)).await;
    update::relaunch(&ctl.paths.exe)
}

/// Cherche le cockpit sur le réseau local ; avec une empreinte épinglée, seul le serveur qui l'annonce est retenu.
/// Rend vrai si l'adresse a changé.
async fn rediscover(cfg: &mut Config) -> bool {
    let expected = cfg.fingerprint().ok().flatten();
    let found = match tokio::task::spawn_blocking(|| stt_net::mdns::discover(Duration::from_secs(4), false)).await {
        Ok(Ok(f)) => f,
        Ok(Err(e)) => {
            tracing::warn!("découverte mDNS impossible : {e:#}");
            return false;
        }
        Err(_) => return false,
    };
    match stt_net::mdns::pick(&found, expected).and_then(|f| f.urls().into_iter().next()) {
        Some(url) if url != cfg.server_url => {
            tracing::info!("cockpit trouvé sur le réseau local : {url}");
            cfg.server_url = url;
            true
        }
        Some(_) => false,
        None => {
            match (found.len(), expected) {
                (0, _) => tracing::warn!("aucun cockpit annoncé sur le réseau local"),
                (_, Some(fp)) => tracing::warn!("aucun cockpit du réseau local n'annonce l'empreinte {fp}"),
                (n, None) => tracing::warn!("{n} cockpits sur le réseau local : précisez lequel avec --server ou un code d'enrôlement"),
            }
            false
        }
    }
}

async fn session(cfg: &mut Config, cfg_path: &Path, ctl: &Arc<UpdateCtl>) -> Result<Outcome> {
    let token = cfg.machine_token.clone().or_else(|| cfg.join_token.clone()).context("ni jeton de machine ni jeton d'enrôlement : relancez avec --join-token")?;
    let mut req = cfg.ws_url().into_client_request()?;
    req.headers_mut().insert("Authorization", format!("Bearer {token}").parse()?);
    // Lot D : en wss avec une empreinte épinglée, seul le certificat du code d'enrôlement est accepté (auto-signé compris).
    let connector = match cfg.fingerprint()? {
        Some(fp) if cfg.ws_url().starts_with("wss://") => Some(tokio_tungstenite::Connector::Rustls(Arc::new(stt_net::tls::pinned_client_config(fp)))),
        _ => None,
    };
    let (ws, _) = tokio_tungstenite::connect_async_tls_with_config(req, None, false, connector).await.context("connexion WebSocket")?;
    let (mut tx, mut rx) = ws.split();

    let registry = Arc::new(adapters::registry(&cfg.clis, cfg.mock));
    let mut harnesses = vec![];
    for (a, bin) in registry.iter() {
        harnesses.push(adapters::with_models(adapters::probe(a.as_ref(), bin).await, &cfg.models));
    }
    let git_version = git::version().await;
    let name = cfg.name.clone().unwrap_or_else(hostname);
    let hello = ToServer::Hello {
        protocol: PROTOCOL_VERSION,
        uuid: cfg.uuid.clone().unwrap(),
        name: name.clone(),
        version: update::VERSION.into(),
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        labels: cfg.labels.clone(),
        slots: cfg.slots,
        harnesses,
        git: git_version,
        target: update::TARGET.into(),
        prev_version: ctl.prev_version(),
        updates: !update::release_keys().is_empty(),
        workdir: Some(journal::tilde(&cfg.runner_dir(&name))),
    };
    tx.send(Message::text(serde_json::to_string(&hello)?)).await?;

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<ToServer>();
    let running: RunningMap = Arc::new(Mutex::new(HashMap::new()));
    // Cumul d'usage par session, gardé sur disque : sert au delta des CLI qui rapportent un total.
    let usages = Arc::new(Mutex::new(state::SessionUsage::load(&cfg_path.with_file_name("sessions.json"))));
    // Projets dans <dossier du runner>/<projet> ; les exécutions hors projet dans _hors-projet (un identifiant de projet
    // ne commence jamais par « _ »), plus dans le répertoire d'où le runner a été lancé.
    let repos = cfg.runner_dir(&name);
    let workdir = repos.join("_hors-projet");
    std::fs::create_dir_all(&workdir).with_context(|| format!("création de {}", workdir.display()))?;
    let locks = git::Locks::default();
    let journal_max = cfg.journal_max;
    let mut heartbeat = Duration::from_secs(15);
    let mut ticker = tokio::time::interval(heartbeat);
    let mut accepted = false;

    loop {
        tokio::select! {
            msg = rx.next() => {
                let Some(msg) = msg else { return Ok(Outcome::Closed(accepted)) };
                let Message::Text(text) = msg? else { continue };
                match serde_json::from_str::<FromServer>(&text) {
                    Ok(FromServer::Welcome { machine_uuid, machine_token, heartbeat_s }) => {
                        accepted = true;
                        cfg.uuid = Some(machine_uuid);
                        if let Some(t) = machine_token {
                            cfg.machine_token = Some(t);
                            cfg.join_token = None;
                            cfg.save(cfg_path)?;
                            tracing::info!("enrôlement terminé, jeton de machine enregistré");
                        }
                        heartbeat = Duration::from_secs(heartbeat_s.max(1));
                        ticker = tokio::time::interval(heartbeat);
                        tracing::info!("connecté à {}", cfg.server_url);
                        // RG_23_07 : ce binaire est accepté ; le cockpit apprend où en est la mise à jour.
                        ctl.welcomed.store(true, Ordering::SeqCst);
                        if let Some(m) = ctl.pending_report() {
                            let _ = out_tx.send(m);
                        }
                    }
                    Ok(FromServer::Reject { reason }) => return Ok(Outcome::Rejected(reason)),
                    Ok(FromServer::RunStart(r)) if ctl.draining.load(Ordering::SeqCst) => {
                        let _ = out_tx.send(ended_error(r.run_id, "runner en cours de mise à jour : exécution refusée, à relancer".into()));
                    }
                    Ok(FromServer::RunStart(r)) => {
                        let Some((idx, _)) = registry.iter().enumerate().find(|(_, (a, _))| a.provider() == r.provider) else {
                            let _ = out_tx.send(ended_error(r.run_id, format!("fournisseur {} inconnu de ce runner", r.provider)));
                            continue;
                        };
                        // Journal : la personne derrière la tâche (co-auteur des commits) est masquée, comme les secrets.
                        let red = journal::Redactor::new().person(r.workspace.as_ref().and_then(|w| w.co_author.as_ref()));
                        journal::request(&r, &red, journal_max);
                        let (ctx_tx, ctx_rx) = oneshot::channel();
                        running.lock().unwrap().insert(r.run_id.clone(), Running { cancel: ctx_tx });
                        let (reg, out, run, use_map) = (registry.clone(), out_tx.clone(), running.clone(), usages.clone());
                        let (wd, root, locks) = (workdir.clone(), repos.clone(), locks.clone());
                        tokio::spawn(async move {
                            let (adapter, bin) = &reg[idx];
                            let mut r = r;
                            let run_id = r.run_id.clone();
                            // RG_33_05 : une exécution de projet travaille dans son worktree.
                            let mut cwd = wd;
                            if let Some(ws) = r.workspace.clone() {
                                let lock = locks.of(&ws.project_id);
                                let prepared = { let _g = lock.lock().await; git::prepare(&root, &ws).await };
                                match prepared {
                                    Ok((path, conflicts)) => {
                                        if !conflicts.is_empty() {
                                            r.prompt.push_str(&format!(
                                                "\n\nLa branche principale vient d'être fusionnée dans ta branche ; fichiers en conflit : {}. Résous les marqueurs de conflit, sans rien perdre des deux côtés.",
                                                conflicts.join(", ")
                                            ));
                                        }
                                        cwd = path;
                                    }
                                    Err(e) => {
                                        run.lock().unwrap().remove(&run_id);
                                        let _ = out.send(ended_error(run_id, format!("préparation du worktree impossible : {e:#}")));
                                        return;
                                    }
                                }
                            }
                            let prev = r.session_id.as_deref().map(|s| use_map.lock().unwrap().get(s)).unwrap_or_default();
                            let opts = exec::ExecOpts { binary: bin.clone(), workdir: cwd.clone(), env_override: None, record: None, timeout: None };
                            let outcome = exec::execute(adapter.as_ref(), &r, opts, Some(out.clone()), ctx_rx).await;
                            // RG_33_06 : le livrable est commité sur la branche de la tâche et poussé.
                            let git_result = match &r.workspace {
                                Some(ws) if ws.mode == "branch" => {
                                    let lock = locks.of(&ws.project_id);
                                    let _g = lock.lock().await;
                                    Some(git::finish(&root, ws, &cwd, &r.paths, outcome.status).await)
                                }
                                _ => None,
                            };
                            let ended = outcome.into_message(run_id.clone(), &prev, git_result);
                            journal::response(&ended, &red, journal_max);
                            if let ToServer::RunEnded { session_id: Some(sid), usage, .. } = &ended {
                                use_map.lock().unwrap().add(sid, usage);
                            }
                            run.lock().unwrap().remove(&run_id);
                            let _ = out.send(ended);
                        });
                    }
                    Ok(FromServer::MergeRequest(m)) => {
                        journal::merge_request(&m);
                        let (out, root, locks) = (out_tx.clone(), repos.clone(), locks.clone());
                        tokio::spawn(async move {
                            let lock = locks.of(&m.project_id);
                            let o = { let _g = lock.lock().await; git::merge(&root, &m).await };
                            journal::merge_result(&m.req_id, o.status, &o.conflicts, &o.output, &journal::Redactor::new().person(Some(&m.author)));
                            let _ = out.send(ToServer::MergeResult { req_id: m.req_id, status: o.status.into(), head: o.head, conflicts: o.conflicts, output: o.output });
                        });
                    }
                    Ok(FromServer::RepoInit(r)) => {
                        journal::repo_init_request(&r);
                        let (out, root, locks) = (out_tx.clone(), repos.clone(), locks.clone());
                        tokio::spawn(async move {
                            let lock = locks.of(&r.project_id);
                            let o = { let _g = lock.lock().await; git::init(&root, &r).await };
                            journal::repo_init_result(&r.req_id, o.status, &o.output, &journal::Redactor::new().person(Some(&r.author)));
                            let _ = out.send(ToServer::RepoInitResult { req_id: r.req_id, status: o.status.into(), head: o.head, output: o.output });
                        });
                    }
                    Ok(FromServer::WorktreeRemove { project_id, key }) => {
                        let (root, locks) = (repos.clone(), locks.clone());
                        tokio::spawn(async move {
                            let lock = locks.of(&project_id);
                            let _g = lock.lock().await;
                            if let Err(e) = git::remove(&root, &project_id, &key).await {
                                tracing::warn!("suppression du worktree {key} : {e:#}");
                            }
                        });
                    }
                    Ok(FromServer::RunCancel { run_id }) => {
                        tracing::info!(target: "journal", "→ arrêt demandé {}", &run_id[..run_id.len().min(8)]);
                        if let Some(r) = running.lock().unwrap().remove(&run_id) { let _ = r.cancel.send(()); }
                    }
                    Ok(FromServer::UpdateOffer(o)) => {
                        if ctl.busy.swap(true, Ordering::SeqCst) {
                            tracing::info!("mise à jour vers {} ignorée : une autre est en cours", o.version);
                        } else {
                            tokio::spawn(apply_offer(o, ctl.clone(), out_tx.clone(), running.clone()));
                        }
                    }
                    Ok(FromServer::UpdateRollback { drain: wait, drain_timeout_s }) => {
                        if ctl.prev_version().is_none() {
                            let _ = out_tx.send(ToServer::UpdateStatus { version: update::VERSION.into(), from: update::VERSION.into(), phase: "failed".into(), error: Some("aucune version précédente gardée sur cette machine".into()), until: None });
                        } else if !ctl.busy.swap(true, Ordering::SeqCst) {
                            let (c, run) = (ctl.clone(), running.clone());
                            ctl.draining.store(true, Ordering::SeqCst);
                            tokio::spawn(async move {
                                drain(&run, wait, Duration::from_secs(drain_timeout_s)).await;
                                c.roll_back("retour arrière demandé depuis le cockpit");
                            });
                        }
                    }
                    Err(e) => tracing::warn!("message serveur ignoré : {e}"),
                }
            }
            Some(m) = out_rx.recv() => tx.send(Message::text(serde_json::to_string(&m)?)).await?,
            _ = ticker.tick() => {
                // Fin de la période probatoire : la nouvelle version est confirmée (RG_23_07).
                let confirmed = update::confirm_if_due(&mut ctl.state.lock().unwrap(), update::now_ms());
                if confirmed {
                    ctl.save();
                    if let Some(m) = ctl.pending_report() { tx.send(Message::text(serde_json::to_string(&m)?)).await?; }
                }
                let ids: Vec<String> = running.lock().unwrap().keys().cloned().collect();
                tx.send(Message::text(serde_json::to_string(&ToServer::Heartbeat { running: ids })?)).await?;
            }
            _ = tokio::signal::ctrl_c() => {
                let ids: Vec<String> = running.lock().unwrap().drain().map(|(_, r)| { let _ = r.cancel.send(()); String::new() }).collect();
                tracing::info!("arrêt demandé ({} run(s) interrompu(s))", ids.len());
                tokio::time::sleep(Duration::from_millis(500)).await;
                std::process::exit(0);
            }
        }
    }
}

fn ended_error(run_id: String, error: String) -> ToServer {
    ToServer::RunEnded { run_id, status: "error".into(), session_id: None, text: String::new(), usage: Usage::default(), wall_ms: 0, cost_usd: None, error: Some(error), structured: None, git: None }
}

fn hostname() -> String {
    ["HOSTNAME", "COMPUTERNAME"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|h| !h.is_empty()))
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()))
        .unwrap_or_else(|| "machine".into())
}
