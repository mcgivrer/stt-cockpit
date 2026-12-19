//! Exécution d'un run : lance le CLI, lit son flux ligne à ligne, relaie les événements, gère l'annulation.

use crate::adapters::{Acc, Adapter, BuildCtx, Invocation, StopSignal};
use crate::protocol::{GitResult, RunStart, ToServer, Usage};
use std::io::Write;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

/// Réglages d'une exécution au-delà de la demande elle-même.
pub struct ExecOpts {
    pub binary: String,
    pub workdir: PathBuf,
    /// Environnement remplacé (contrôle hors ligne) : `None` garde celui du runner.
    pub env_override: Option<Vec<(String, String)>>,
    /// Préfixe d'enregistrement (`…/scenario`) : écrit `scenario.jsonl` et les fichiers annexes du CLI.
    pub record: Option<PathBuf>,
    /// Délai maximal ; au-delà, arrêt propre puis forcé.
    pub timeout: Option<Duration>,
}

/// Résultat brut d'une exécution, avant mise en forme pour le serveur.
pub struct Outcome {
    pub status: &'static str,
    pub acc: Acc,
    pub exit_code: Option<i32>,
    pub stderr_tail: String,
    pub wall_ms: u64,
    pub invocation: Invocation,
}

impl Outcome {
    pub fn into_message(self, run_id: String, prev: &Usage, git: Option<GitResult>) -> ToServer {
        let acc = self.acc;
        ToServer::RunEnded {
            run_id,
            status: self.status.into(),
            session_id: acc.session_id.clone(),
            text: acc.final_text.clone().unwrap_or_else(|| acc.text.clone()),
            usage: if acc.usage_cumulative { acc.usage.delta_from(prev) } else { acc.usage.clone() },
            wall_ms: self.wall_ms,
            cost_usd: acc.cost_usd,
            error: if self.status == "error" { acc.error.clone() } else { None },
            structured: if self.status == "done" { acc.structured.clone() } else { None },
            git,
        }
    }
}

pub async fn execute(
    adapter: &dyn Adapter,
    req: &RunStart,
    opts: ExecOpts,
    out: Option<mpsc::UnboundedSender<ToServer>>,
    mut cancel: oneshot::Receiver<()>,
) -> Outcome {
    let started = Instant::now();
    let ctx = BuildCtx { binary: opts.binary.clone(), workdir: opts.workdir.clone(), tmp: std::env::temp_dir() };
    let inv: Invocation = adapter.build(req, &ctx);
    let mut acc = Acc { session_id: inv.session_id.clone(), ..Default::default() };
    let done = |status: &'static str, acc: Acc, exit_code, stderr_tail: String, inv: Invocation| Outcome {
        status,
        acc,
        exit_code,
        stderr_tail,
        wall_ms: started.elapsed().as_millis() as u64,
        invocation: inv,
    };

    let mut cmd = Command::new(&inv.program);
    cmd.args(&inv.args).current_dir(&inv.cwd);
    if let Some(env) = &opts.env_override {
        cmd.env_clear().envs(env.iter().cloned());
    }
    cmd.envs(inv.env.iter().cloned());
    cmd.stdin(if inv.stdin.is_some() { Stdio::piped() } else { Stdio::null() });
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            acc.error = Some(format!("lancement de {} impossible : {e}", inv.program));
            cleanup(&inv);
            return done("error", acc, None, String::new(), inv);
        }
    };
    let pid = child.id();
    if let (Some(text), Some(mut input)) = (inv.stdin.clone(), child.stdin.take()) {
        // Écrit puis ferme : les CLI attendent la fin de l'entrée pour démarrer le tour.
        tokio::spawn(async move {
            use tokio::io::AsyncWriteExt;
            let _ = input.write_all(text.as_bytes()).await;
            let _ = input.shutdown().await;
        });
    }
    let stdout = child.stdout.take().expect("stdout");
    let stderr = child.stderr.take().expect("stderr");

    // stderr est gardé (fin seulement) pour expliquer un échec.
    let err_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        let mut tail: Vec<String> = vec![];
        while let Ok(Some(l)) = lines.next_line().await {
            tail.push(l);
            if tail.len() > 20 {
                tail.remove(0);
            }
        }
        tail.join("\n")
    });

    let mut rec = opts.record.as_ref().and_then(|p| {
        let _ = std::fs::create_dir_all(p.parent()?);
        std::fs::File::create(p.with_extension("jsonl")).ok()
    });
    let deadline = tokio::time::sleep(opts.timeout.unwrap_or(Duration::from_secs(86_400 * 7)));
    tokio::pin!(deadline);
    let mut lines = BufReader::new(stdout).lines();
    let mut seq: u64 = 0;
    let mut stopped = false;
    loop {
        tokio::select! {
            l = lines.next_line() => match l {
                Ok(Some(line)) => {
                    if line.trim().is_empty() { continue; }
                    if let Some(f) = rec.as_mut() { let _ = writeln!(f, "{line}"); }
                    for (kind, data) in adapter.parse_line(&line, &mut acc) {
                        seq += 1;
                        if let Some(out) = &out {
                            let _ = out.send(ToServer::RunEvent { run_id: req.run_id.clone(), seq, kind: kind.into(), data });
                        }
                    }
                }
                _ => break,
            },
            _ = &mut cancel, if !stopped => { stopped = true; break; }
            _ = &mut deadline, if !stopped => { stopped = true; break; }
        }
    }
    if stopped {
        // Arrêt propre : le CLI garde sa session et écrit ses annexes ; le flux restant est encore lu.
        // Sous Windows, pas de signal vers un processus enfant : arrêt immédiat.
        if !signal(pid, adapter.stop_signal()) {
            let _ = child.start_kill();
        }
        let drain = async {
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(f) = rec.as_mut() {
                    let _ = writeln!(f, "{line}");
                }
                adapter.parse_line(&line, &mut acc);
            }
        };
        let _ = tokio::time::timeout(Duration::from_secs(15), drain).await;
        if tokio::time::timeout(Duration::from_secs(5), child.wait()).await.is_err() {
            let _ = child.start_kill();
        }
    }
    let status = child.wait().await.ok();
    let exit_code = status.and_then(|s| s.code());
    let stderr_tail = err_task.await.unwrap_or_default();
    adapter.finish(&inv, exit_code, &mut acc);
    if let Some(prefix) = &opts.record {
        for a in &inv.artifacts {
            if let Some(name) = a.file_name() {
                let _ = std::fs::copy(a, prefix.with_extension(name));
            }
        }
    }
    cleanup(&inv);

    if stopped {
        return done("cancelled", acc, exit_code, stderr_tail, inv);
    }
    if acc.error.is_some() {
        return done("error", acc, exit_code, stderr_tail, inv);
    }
    if exit_code != Some(0) {
        acc.error = Some(if stderr_tail.trim().is_empty() {
            format!("{} s'est arrêté avec le code {:?}", inv.program, exit_code)
        } else {
            stderr_tail.clone()
        });
        return done("error", acc, exit_code, stderr_tail, inv);
    }
    done("done", acc, exit_code, stderr_tail, inv)
}

fn cleanup(inv: &Invocation) {
    for f in &inv.temp_files {
        if f.is_dir() {
            let _ = std::fs::remove_dir_all(f);
        } else {
            let _ = std::fs::remove_file(f);
        }
    }
}

#[cfg(unix)]
fn signal(pid: Option<u32>, s: StopSignal) -> bool {
    let Some(p) = pid else { return false };
    {
        let sig = match s {
            StopSignal::Int => libc::SIGINT,
            StopSignal::Term => libc::SIGTERM,
        };
        // SAFETY : kill(2) sur le pid d'un enfant que nous possédons ; le signal n'a pas d'effet mémoire.
        unsafe { libc::kill(p as i32, sig) == 0 }
    }
}

#[cfg(not(unix))]
fn signal(_pid: Option<u32>, _s: StopSignal) -> bool {
    false
}
