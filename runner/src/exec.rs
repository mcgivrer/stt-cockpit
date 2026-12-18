//! Exécution d'un run : lance le CLI, lit son flux ligne à ligne, relaie les événements, gère l'annulation.

use crate::adapters::{Acc, Adapter, BuildCtx, Invocation};
use crate::protocol::{RunStart, ToServer, Usage};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

/// Termine un run : `Ok` avec le message `run.ended` à envoyer.
pub async fn execute(
    adapter: &dyn Adapter,
    binary: String,
    workdir: std::path::PathBuf,
    req: RunStart,
    prev_usage: Usage,
    out: mpsc::UnboundedSender<ToServer>,
    mut cancel: oneshot::Receiver<()>,
) -> ToServer {
    let started = Instant::now();
    let ctx = BuildCtx { binary, workdir, tmp: std::env::temp_dir() };
    let inv: Invocation = adapter.build(&req, &ctx);
    let mut acc = Acc { session_id: inv.session_id.clone(), ..Default::default() };

    let ended = |status: &str, acc: &Acc, error: Option<String>, started: Instant| ToServer::RunEnded {
        run_id: req.run_id.clone(),
        status: status.into(),
        session_id: acc.session_id.clone(),
        text: acc.final_text.clone().unwrap_or_else(|| acc.text.clone()),
        usage: if acc.usage_cumulative { acc.usage.delta_from(&prev_usage) } else { acc.usage.clone() },
        wall_ms: started.elapsed().as_millis() as u64,
        cost_usd: acc.cost_usd,
        error,
    };

    let mut cmd = Command::new(&inv.program);
    cmd.args(&inv.args).current_dir(&inv.cwd).envs(inv.env.iter().cloned());
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            cleanup(&inv);
            return ended("error", &acc, Some(format!("lancement de {} impossible : {e}", inv.program)), started);
        }
    };
    let pid = child.id();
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

    let mut lines = BufReader::new(stdout).lines();
    let mut seq: u64 = 0;
    let mut cancelled = false;
    loop {
        tokio::select! {
            l = lines.next_line() => match l {
                Ok(Some(line)) => {
                    if line.trim().is_empty() { continue; }
                    for (kind, data) in adapter.parse_line(&line, &mut acc) {
                        seq += 1;
                        let _ = out.send(ToServer::RunEvent { run_id: req.run_id.clone(), seq, kind: kind.into(), data });
                    }
                }
                _ => break,
            },
            _ = &mut cancel, if !cancelled => {
                cancelled = true;
                interrupt(pid); // SIGINT : le CLI sort proprement et garde sa session
                let _ = tokio::time::timeout(Duration::from_secs(10), child.wait()).await;
                let _ = child.start_kill();
                break;
            }
        }
    }
    let status = child.wait().await.ok();
    let stderr_tail = err_task.await.unwrap_or_default();
    cleanup(&inv);

    if cancelled {
        return ended("cancelled", &acc, None, started);
    }
    let code_ok = status.map(|s| s.success()).unwrap_or(false);
    if let Some(e) = acc.error.clone() {
        return ended("error", &acc, Some(e), started);
    }
    if !code_ok {
        let why = if stderr_tail.is_empty() { format!("{} s'est arrêté avec le code {:?}", inv.program, status.and_then(|s| s.code())) } else { stderr_tail };
        return ended("error", &acc, Some(why), started);
    }
    ended("done", &acc, None, started)
}

fn cleanup(inv: &Invocation) {
    for f in &inv.temp_files {
        let _ = std::fs::remove_file(f);
    }
}

#[cfg(unix)]
fn interrupt(pid: Option<u32>) {
    if let Some(p) = pid {
        // SAFETY : kill(2) sur un pid d'un enfant que nous possédons ; le signal n'a pas d'effet mémoire.
        unsafe {
            libc::kill(p as i32, libc::SIGINT);
        }
    }
}

#[cfg(not(unix))]
fn interrupt(_pid: Option<u32>) {}
