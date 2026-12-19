//! stt-runner : agent d'une machine du parc. Il se connecte au serveur du cockpit, annonce les harnesses installés
//! (Claude Code, Codex, Antigravity, Mistral Vibe) et exécute les runs qu'on lui confie.

mod adapters;
mod config;
mod contract;
mod exec;
mod git;
mod protocol;
mod state;

use anyhow::{bail, Context, Result};
use clap::Parser;
use config::Config;
use futures_util::{SinkExt, StreamExt};
use protocol::{FromServer, ToServer, Usage, PROTOCOL_VERSION};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

#[derive(Parser)]
#[command(name = "stt-runner", version, about = "Runner du cockpit STT")]
struct Cli {
    #[command(subcommand)]
    cmd: Option<Cmd>,
    /// Fichier de configuration (défaut : ~/.config/stt-runner/config.toml).
    #[arg(long, env = "STT_RUNNER_CONFIG")]
    config: Option<PathBuf>,
    /// Adresse du serveur ; écrase la configuration et crée le fichier si besoin.
    #[arg(long, env = "STT_SERVER")]
    server: Option<String>,
    /// Jeton d'enrôlement à usage unique (sttj_…).
    #[arg(long, env = "STT_JOIN_TOKEN")]
    join_token: Option<String>,
    /// Nom de la machine dans le cockpit.
    #[arg(long)]
    name: Option<String>,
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
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into())).init();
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

    let mut cfg = match Config::load(&path) {
        Ok(c) => c,
        Err(_) if cli.server.is_some() => toml::from_str(&format!("server_url = {:?}", cli.server.clone().unwrap()))?,
        Err(e) => bail!("{e:#}\nPremier lancement : stt-runner --server <url> --join-token <sttj_…>"),
    };
    if let Some(s) = cli.server {
        cfg.server_url = s;
    }
    if cli.join_token.is_some() {
        cfg.join_token = cli.join_token;
    }
    if cli.name.is_some() {
        cfg.name = cli.name;
    }
    cfg.mock |= cli.mock;
    if cfg.uuid.is_none() {
        cfg.uuid = Some(uuid::Uuid::new_v4().to_string());
    }
    cfg.save(&path)?;

    if cli.probe {
        for (a, bin) in adapters::registry(&cfg.clis, cfg.mock) {
            let p = adapters::probe(a.as_ref(), &bin).await;
            println!("{:<8} {}  {}", p.provider, if p.ok { "ok " } else { "ABS" }, p.version.or(p.error).unwrap_or_default());
        }
        return Ok(());
    }

    // Reconnexion avec attente croissante (1 s -> 30 s) ; un rejet définitif arrête le runner.
    let mut wait = 1u64;
    loop {
        match session(&mut cfg, &path).await {
            Ok(Outcome::Rejected(reason)) => bail!("rejeté par le serveur : {reason}"),
            Ok(Outcome::Closed(was_up)) => {
                if was_up {
                    wait = 1;
                }
                tracing::warn!("connexion fermée, nouvelle tentative dans {wait} s");
            }
            Err(e) => tracing::warn!("connexion impossible : {e:#} — nouvelle tentative dans {wait} s"),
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

async fn session(cfg: &mut Config, cfg_path: &PathBuf) -> Result<Outcome> {
    let token = cfg.machine_token.clone().or_else(|| cfg.join_token.clone()).context("ni jeton de machine ni jeton d'enrôlement : relancez avec --join-token")?;
    let mut req = cfg.ws_url().into_client_request()?;
    req.headers_mut().insert("Authorization", format!("Bearer {token}").parse()?);
    let (ws, _) = tokio_tungstenite::connect_async(req).await.context("connexion WebSocket")?;
    let (mut tx, mut rx) = ws.split();

    let registry = Arc::new(adapters::registry(&cfg.clis, cfg.mock));
    let mut harnesses = vec![];
    for (a, bin) in registry.iter() {
        harnesses.push(adapters::probe(a.as_ref(), bin).await);
    }
    let git_version = git::version().await;
    let name = cfg.name.clone().unwrap_or_else(|| hostname());
    let hello = ToServer::Hello {
        protocol: PROTOCOL_VERSION,
        uuid: cfg.uuid.clone().unwrap(),
        name,
        version: env!("CARGO_PKG_VERSION").into(),
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        labels: cfg.labels.clone(),
        slots: cfg.slots,
        harnesses,
        git: git_version,
    };
    tx.send(Message::text(serde_json::to_string(&hello)?)).await?;

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<ToServer>();
    let running: Arc<Mutex<HashMap<String, Running>>> = Arc::new(Mutex::new(HashMap::new()));
    // Cumul d'usage par session, gardé sur disque : sert au delta des CLI qui rapportent un total.
    let usages = Arc::new(Mutex::new(state::SessionUsage::load(&cfg_path.with_file_name("sessions.json"))));
    let workdir = cfg.workdir.clone().unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let repos = git::root_of(&workdir);
    let locks = git::Locks::default();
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
                    }
                    Ok(FromServer::Reject { reason }) => return Ok(Outcome::Rejected(reason)),
                    Ok(FromServer::RunStart(r)) => {
                        let Some((idx, _)) = registry.iter().enumerate().find(|(_, (a, _))| a.provider() == r.provider) else {
                            let _ = out_tx.send(ended_error(r.run_id, format!("fournisseur {} inconnu de ce runner", r.provider)));
                            continue;
                        };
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
                            if let ToServer::RunEnded { session_id: Some(sid), usage, .. } = &ended {
                                use_map.lock().unwrap().add(sid, usage);
                            }
                            run.lock().unwrap().remove(&run_id);
                            let _ = out.send(ended);
                        });
                    }
                    Ok(FromServer::MergeRequest(m)) => {
                        let (out, root, locks) = (out_tx.clone(), repos.clone(), locks.clone());
                        tokio::spawn(async move {
                            let lock = locks.of(&m.project_id);
                            let o = { let _g = lock.lock().await; git::merge(&root, &m).await };
                            let _ = out.send(ToServer::MergeResult { req_id: m.req_id, status: o.status.into(), head: o.head, conflicts: o.conflicts, output: o.output });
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
                        if let Some(r) = running.lock().unwrap().remove(&run_id) { let _ = r.cancel.send(()); }
                    }
                    Err(e) => tracing::warn!("message serveur ignoré : {e}"),
                }
            }
            Some(m) = out_rx.recv() => tx.send(Message::text(serde_json::to_string(&m)?)).await?,
            _ = ticker.tick() => {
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
