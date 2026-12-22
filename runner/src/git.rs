//! Dépôts des projets sur la machine (RG_33_05 à 08) : un clone nu par projet, un worktree par tâche ou par fil,
//! commit et poussée après l'exécution, fusion dans la branche principale.
//!
//! Le runner n'exécute ici que des commandes git typées, jamais un shell venu du cockpit (RG_22_07). La seule commande
//! libre est la vérification avant fusion, `.stt/check`, qui vient du dépôt lui-même, comme une CI.
//! Les identifiants du dépôt sont ceux de la machine (clé SSH, gestionnaire d'identifiants git).
//!
//! Disposition : `<dossier du runner>/<projet>/repo.git` (clone nu), `…/wt/<clé>` (worktrees), `…/fusion` (worktree
//! détaché des fusions). Le dossier du runner est `~/.stt-cockpit/runners/<nom du runner>` par défaut (`config.rs`).

use crate::protocol::{GitResult, InitFile, MergeRequest, Person, RepoInit, Workspace};
use anyhow::{anyhow, bail, Context, Result};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tokio::process::Command;
use tokio::sync::Mutex;

/// Version de git installée (« 2.43.0 »), ou `None` sans git.
pub async fn version() -> Option<String> {
    let out = Command::new("git").arg("--version").output().await.ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().trim_start_matches("git version ").to_string())
}

/// Un verrou par projet : fetch, worktrees et fusions d'un même dépôt ne se croisent pas.
#[derive(Clone, Default)]
pub struct Locks(Arc<StdMutex<HashMap<String, Arc<Mutex<()>>>>>);

impl Locks {
    pub fn of(&self, project: &str) -> Arc<Mutex<()>> {
        self.0.lock().unwrap().entry(project.to_string()).or_default().clone()
    }
}

// ---- commandes ----------------------------------------------------------------------------------------------------------------

const TIMEOUT: Duration = Duration::from_secs(600);

fn cmd(dir: &Path, args: &[&str]) -> Command {
    let mut c = Command::new("git");
    c.arg("-C").arg(dir).args(args);
    // Jamais d'invite interactive : sans identifiants, git échoue au lieu d'attendre une saisie.
    c.env("GIT_TERMINAL_PROMPT", "0").env("GIT_ASKPASS", "").env("GCM_INTERACTIVE", "never");
    c.stdin(Stdio::null()).kill_on_drop(true);
    c
}

/// Lance git et rend sa sortie standard ; en échec, l'erreur porte la sortie d'erreur.
async fn git(dir: &Path, args: &[&str]) -> Result<String> {
    let out = tokio::time::timeout(TIMEOUT, cmd(dir, args).output())
        .await
        .map_err(|_| anyhow!("git {} : délai dépassé", args.first().unwrap_or(&"")))?
        .with_context(|| "git introuvable sur cette machine".to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        let err = err.trim();
        bail!("git {} : {}", args.iter().take(2).copied().collect::<Vec<_>>().join(" "), if err.is_empty() { "échec" } else { err })
    }
}

async fn ok(dir: &Path, args: &[&str]) -> bool {
    git(dir, args).await.is_ok()
}

/// `-c user.name=… -c user.email=…` : l'identité d'un commit sans toucher à la configuration de la machine.
fn identity(p: &Person) -> Vec<String> {
    vec!["-c".into(), format!("user.name={}", p.name), "-c".into(), format!("user.email={}", p.email)]
}

async fn git_as(dir: &Path, who: &Person, args: &[&str]) -> Result<String> {
    let mut all: Vec<String> = identity(who);
    all.extend(args.iter().map(|s| s.to_string()));
    let refs: Vec<&str> = all.iter().map(String::as_str).collect();
    git(dir, &refs).await
}

// ---- noms ---------------------------------------------------------------------------------------------------------------------

fn plain_name(kind: &str, s: &str) -> Result<()> {
    if s.is_empty() || s.starts_with(['-', '.']) || !s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
        bail!("{kind} invalide : {s:?}");
    }
    Ok(())
}

async fn branch_name(s: &str) -> Result<()> {
    if s.starts_with('-') || !ok(Path::new("."), &["check-ref-format", "--branch", s]).await {
        bail!("nom de branche invalide : {s:?}");
    }
    Ok(())
}

fn project_dir(root: &Path, project: &str) -> Result<PathBuf> {
    plain_name("projet", project)?;
    Ok(root.join(project))
}

// ---- dépôt du projet ----------------------------------------------------------------------------------------------------------

/// Clone nu du projet, à jour de `origin`. Les branches distantes sont dans `refs/remotes/origin/*`.
async fn ensure_repo(pdir: &Path, url: &str) -> Result<PathBuf> {
    if url.starts_with('-') {
        bail!("adresse de dépôt invalide");
    }
    let repo = pdir.join("repo.git");
    if !repo.join("HEAD").exists() {
        std::fs::create_dir_all(pdir)?;
        git(pdir, &["clone", "--bare", "--quiet", "--", url, "repo.git"]).await.context("clone du dépôt")?;
        git(&repo, &["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]).await?;
    } else if git(&repo, &["remote", "get-url", "origin"]).await.ok().as_deref() != Some(url) {
        git(&repo, &["remote", "set-url", "origin", url]).await?;
    }
    git(&repo, &["fetch", "--quiet", "--prune", "origin"]).await.context("mise à jour du dépôt")?;
    Ok(repo)
}

async fn has_ref(repo: &Path, r: &str) -> bool {
    ok(repo, &["rev-parse", "--verify", "--quiet", r]).await
}

/// Worktree utilisable ? Sinon le dossier est retiré et les entrées orphelines nettoyées.
async fn usable_worktree(repo: &Path, wt: &Path) -> bool {
    if wt.join(".git").exists() && ok(wt, &["rev-parse", "--git-dir"]).await {
        return true;
    }
    if wt.exists() {
        let _ = std::fs::remove_dir_all(wt);
    }
    let _ = git(repo, &["worktree", "prune"]).await;
    false
}

/// Chemins modifiés du worktree (suivis ou non), relatifs à sa racine.
async fn changed_paths(wt: &Path) -> Result<Vec<String>> {
    let out = git(wt, &["status", "--porcelain=v1", "-z", "--untracked-files=all"]).await?;
    let mut paths = vec![];
    let mut it = out.split('\0').filter(|s| !s.is_empty());
    while let Some(entry) = it.next() {
        if entry.len() < 4 {
            continue;
        }
        let (code, path) = entry.split_at(3);
        paths.push(path.to_string());
        // Renommage ou copie : le chemin d'origine suit.
        if code.starts_with('R') || code.starts_with('C') {
            if let Some(orig) = it.next() {
                paths.push(orig.to_string());
            }
        }
    }
    Ok(paths)
}

fn within(path: &str, scope: &[String]) -> bool {
    scope.is_empty()
        || scope.iter().any(|s| {
            let s = s.trim_start_matches("./");
            if s.ends_with('/') {
                path.starts_with(s)
            } else {
                path == s || path.starts_with(&format!("{s}/"))
            }
        })
}

async fn unmerged(wt: &Path) -> Vec<String> {
    git(wt, &["diff", "--name-only", "--diff-filter=U"]).await.map(|o| o.lines().map(String::from).collect()).unwrap_or_default()
}

fn has_markers(wt: &Path, file: &str) -> bool {
    std::fs::read_to_string(wt.join(file)).map(|t| t.lines().any(|l| l.starts_with("<<<<<<< ") || l.starts_with(">>>>>>> "))).unwrap_or(false)
}

// ---- préparation et fin d'exécution ---------------------------------------------------------------------------------------------

/// Prépare le worktree d'une exécution. Rend son chemin et, après `sync_main`, les fichiers en conflit laissés à l'agent.
pub async fn prepare(root: &Path, ws: &Workspace) -> Result<(PathBuf, Vec<String>)> {
    plain_name("clé de worktree", &ws.key)?;
    branch_name(&ws.main_branch).await?;
    let pdir = project_dir(root, &ws.project_id)?;
    let repo = ensure_repo(&pdir, &ws.repo_url).await?;
    let main = format!("origin/{}", ws.main_branch);
    if !has_ref(&repo, &main).await {
        bail!("branche principale {} absente du dépôt", ws.main_branch);
    }
    let wt = pdir.join("wt").join(&ws.key);
    let wt_s = wt.to_string_lossy().into_owned();
    let valid = usable_worktree(&repo, &wt).await;
    let mut conflicts = vec![];
    match ws.mode.as_str() {
        "branch" => {
            let branch = ws.branch.as_deref().context("mode branch sans branche")?;
            branch_name(branch).await?;
            let remote = format!("origin/{branch}");
            let has_remote = has_ref(&repo, &format!("refs/remotes/{remote}")).await;
            if !valid {
                if has_ref(&repo, &format!("refs/heads/{branch}")).await {
                    git(&repo, &["worktree", "add", "--quiet", &wt_s, branch]).await?;
                } else {
                    git(&repo, &["worktree", "add", "--quiet", "-b", branch, &wt_s, if has_remote { &remote } else { &main }]).await?;
                }
            }
            let merging = ok(&wt, &["rev-parse", "--quiet", "--verify", "MERGE_HEAD"]).await;
            // La branche a pu avancer ailleurs (autre machine, tâche de résolution) : avance rapide seulement.
            if has_remote && !merging && git(&wt, &["merge", "--ff-only", "--quiet", &remote]).await.is_err() {
                bail!("la branche {branch} a divergé de {remote} : intervention manuelle nécessaire");
            }
            if ws.sync_main && merging {
                // Une résolution précédente n'a pas abouti : la fusion attend toujours dans le worktree.
                conflicts = unmerged(&wt).await;
            } else if ws.sync_main {
                let who = ws.author.clone().unwrap_or(Person { name: "STT Cockpit".into(), email: "cockpit@stt.local".into() });
                if git_as(&wt, &who, &["merge", "--no-edit", "--quiet", &main]).await.is_err() {
                    conflicts = unmerged(&wt).await;
                    if conflicts.is_empty() {
                        let _ = git(&wt, &["merge", "--abort"]).await;
                        bail!("fusion de {main} dans {branch} impossible");
                    }
                }
            }
        }
        "read" => {
            let r = ws.git_ref.clone().unwrap_or_else(|| ws.main_branch.clone());
            branch_name(&r).await?;
            let target = format!("origin/{r}");
            if !has_ref(&repo, &target).await {
                bail!("branche {r} absente du dépôt");
            }
            if !valid {
                git(&repo, &["worktree", "add", "--quiet", "--detach", &wt_s, &target]).await?;
            } else if changed_paths(&wt).await?.is_empty() {
                // Copie de lecture : remise à jour seulement si l'agent n'y a rien laissé.
                git(&wt, &["checkout", "--quiet", "--detach", &target]).await?;
            }
        }
        m => bail!("mode de worktree inconnu : {m}"),
    }
    Ok((wt, conflicts))
}

/// Après l'exécution d'une tâche en mode `branch` : périmètre, commit, poussée, bilan de la branche.
pub async fn finish(root: &Path, ws: &Workspace, wt: &Path, scope: &[String], run_status: &str) -> GitResult {
    let mut g = GitResult { branch: ws.branch.clone(), ..Default::default() };
    if let Err(e) = finish_into(root, ws, wt, scope, run_status, &mut g).await {
        g.error = Some(format!("{e:#}"));
    }
    g
}

async fn finish_into(root: &Path, ws: &Workspace, wt: &Path, scope: &[String], run_status: &str, g: &mut GitResult) -> Result<()> {
    let branch = ws.branch.as_deref().context("mode branch sans branche")?;
    let repo = project_dir(root, &ws.project_id)?.join("repo.git");
    let main = format!("origin/{}", ws.main_branch);

    // Fusion en cours (tâche de résolution) : les fichiers apportés par la branche principale ne sont pas ceux de l'agent.
    let merging = ok(wt, &["rev-parse", "--quiet", "--verify", "MERGE_HEAD"]).await;
    let from_main: Vec<String> = if merging {
        git(wt, &["diff", "--name-only", "HEAD...MERGE_HEAD"]).await.map(|o| o.lines().map(String::from).collect()).unwrap_or_default()
    } else {
        vec![]
    };
    // Périmètre : ce qui sort de `paths` est remis en l'état et signalé.
    for f in changed_paths(wt).await? {
        if within(&f, scope) || from_main.contains(&f) {
            continue;
        }
        if ok(wt, &["cat-file", "-e", &format!("HEAD:{f}")]).await {
            git(wt, &["checkout", "--quiet", "HEAD", "--", &f]).await?;
        } else {
            let _ = git(wt, &["rm", "--cached", "--quiet", "--ignore-unmatch", "--", &f]).await;
            let _ = std::fs::remove_file(wt.join(&f));
        }
        g.rejected.push(f);
    }

    // Tous les conflits doivent être levés avant de commiter.
    if merging {
        let mut left: Vec<String> = unmerged(wt).await.into_iter().filter(|f| has_markers(wt, f)).collect();
        for f in changed_paths(wt).await? {
            if !left.contains(&f) && has_markers(wt, &f) {
                left.push(f);
            }
        }
        if !left.is_empty() {
            g.conflicts = left;
            bail!("conflits non résolus : la branche n'est pas commitée");
        }
    }

    let dirty = !changed_paths(wt).await?.is_empty();
    if dirty || merging {
        git(wt, &["add", "-A"]).await?;
        let author = ws.author.clone().unwrap_or(Person { name: "STT Cockpit".into(), email: "cockpit@stt.local".into() });
        let mut msg = ws.commit_message.clone().unwrap_or_else(|| format!("Travail sur {branch}"));
        if run_status != "done" {
            msg.push_str(&format!(" (exécution {run_status})"));
        }
        // RG_33_06 : la persona signe, le compte qui a demandé la tâche figure en co-auteur.
        if let Some(co) = &ws.co_author {
            msg.push_str(&format!("\n\nCo-authored-by: {} <{}>", co.name, co.email));
        }
        git_as(wt, &author, &["commit", "--quiet", "--no-verify", "-m", &msg]).await?;
        g.committed = true;
    }

    let remote = format!("refs/remotes/origin/{branch}");
    let ahead = if has_ref(&repo, &remote).await {
        git(wt, &["rev-list", "--count", &format!("{remote}..HEAD")]).await?.trim().parse::<u32>().unwrap_or(0) > 0
    } else {
        git(wt, &["rev-list", "--count", &format!("{main}..HEAD")]).await?.trim().parse::<u32>().unwrap_or(0) > 0
    };
    if ahead {
        git(wt, &["push", "--quiet", "-u", "origin", &format!("HEAD:refs/heads/{branch}")]).await.context("poussée de la branche")?;
        g.pushed = true;
    }

    g.head = git(wt, &["rev-parse", "HEAD"]).await.ok();
    let base = git(wt, &["merge-base", "HEAD", &main]).await.ok();
    g.commits = git(wt, &["rev-list", "--count", &format!("{main}..HEAD")]).await?.trim().parse().unwrap_or(0);
    if let Some(b) = &base {
        g.files = git(wt, &["diff", "--name-only", b, "HEAD"]).await?.lines().map(String::from).collect();
    }
    g.base = base;
    Ok(())
}

/// Supprime un worktree (tâche fusionnée ou close). Sans effet s'il n'existe pas.
pub async fn remove(root: &Path, project: &str, key: &str) -> Result<()> {
    plain_name("clé de worktree", key)?;
    let pdir = project_dir(root, project)?;
    let repo = pdir.join("repo.git");
    let wt = pdir.join("wt").join(key);
    if repo.exists() && wt.exists() {
        let _ = git(&repo, &["worktree", "remove", "--force", &wt.to_string_lossy()]).await;
    }
    if wt.exists() {
        let _ = std::fs::remove_dir_all(&wt);
    }
    if repo.exists() {
        let _ = git(&repo, &["worktree", "prune"]).await;
    }
    Ok(())
}

// ---- fusion ---------------------------------------------------------------------------------------------------------------

pub struct MergeOutcome {
    pub status: &'static str,
    pub head: Option<String>,
    pub conflicts: Vec<String>,
    pub output: String,
}

fn tail(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    chars[chars.len().saturating_sub(n)..].iter().collect()
}

/// Fusionne `branch` dans la branche principale, vérifie, pousse. Conflit ou vérification en échec : rien n'est poussé (RG_33_08).
pub async fn merge(root: &Path, m: &MergeRequest) -> MergeOutcome {
    match merge_inner(root, m).await {
        Ok(o) => o,
        Err(e) => MergeOutcome { status: "error", head: None, conflicts: vec![], output: format!("{e:#}") },
    }
}

async fn merge_inner(root: &Path, m: &MergeRequest) -> Result<MergeOutcome> {
    branch_name(&m.branch).await?;
    branch_name(&m.main_branch).await?;
    let pdir = project_dir(root, &m.project_id)?;
    let main = format!("origin/{}", m.main_branch);
    let source = format!("origin/{}", m.branch);
    let dir = pdir.join("fusion");
    let dir_s = dir.to_string_lossy().into_owned();
    for attempt in 0..2 {
        let repo = ensure_repo(&pdir, &m.repo_url).await?;
        if !has_ref(&repo, &source).await {
            bail!("branche {} absente du dépôt", m.branch);
        }
        if usable_worktree(&repo, &dir).await {
            let _ = git(&dir, &["merge", "--abort"]).await;
            git(&dir, &["reset", "--quiet", "--hard"]).await?;
            git(&dir, &["clean", "-qfdx"]).await?;
            git(&dir, &["checkout", "--quiet", "--detach", &main]).await?;
        } else {
            git(&repo, &["worktree", "add", "--quiet", "--detach", &dir_s, &main]).await?;
        }
        if let Err(e) = git_as(&dir, &m.author, &["merge", "--no-ff", "--no-edit", "--quiet", "-m", &m.message, &source]).await {
            let conflicts = unmerged(&dir).await;
            let _ = git(&dir, &["merge", "--abort"]).await;
            if conflicts.is_empty() {
                return Err(e);
            }
            return Ok(MergeOutcome { status: "conflict", head: None, conflicts, output: String::new() });
        }
        if m.check {
            if let Some(out) = check(&dir).await? {
                let _ = git(&dir, &["reset", "--quiet", "--hard", &main]).await;
                return Ok(MergeOutcome { status: "checks_failed", head: None, conflicts: vec![], output: out });
            }
        }
        match git(&dir, &["push", "--quiet", "origin", &format!("HEAD:refs/heads/{}", m.main_branch)]).await {
            Ok(_) => {
                let head = git(&dir, &["rev-parse", "HEAD"]).await.ok();
                let _ = git(&repo, &["fetch", "--quiet", "origin"]).await;
                return Ok(MergeOutcome { status: "merged", head, conflicts: vec![], output: String::new() });
            }
            // La branche principale a bougé pendant la vérification : un second essai sur la version à jour.
            Err(e) if attempt == 0 => tracing::info!("fusion de {} : nouvel essai ({e:#})", m.branch),
            Err(e) => return Err(e.context("poussée de la branche principale")),
        }
    }
    unreachable!("la boucle rend toujours un résultat")
}

// ---- nouveau projet ---------------------------------------------------------------------------------------------------------

pub struct InitOutcome {
    pub status: &'static str,
    pub head: Option<String>,
    pub output: String,
}

/// Premier commit d'un nouveau projet (RG_33_16) : le dépôt distant doit être vide, rien n'y est jamais écrasé.
pub async fn init(root: &Path, r: &RepoInit) -> InitOutcome {
    match init_inner(root, r).await {
        Ok(o) => o,
        Err(e) => InitOutcome { status: "error", head: None, output: format!("{e:#}") },
    }
}

/// Chemin d'un fichier fourni par le serveur : relatif, sans `..`, hors de `.git`, en caractères simples.
fn init_path(p: &str) -> Result<PathBuf> {
    let ok = !p.is_empty()
        && p.len() <= 200
        && !p.starts_with('/')
        && p.split('/').all(|c| !c.is_empty() && c != "." && c != ".." && !c.eq_ignore_ascii_case(".git") && !c.starts_with('-') && c.chars().all(|ch| ch.is_ascii_alphanumeric() || "-_.".contains(ch)));
    if !ok {
        bail!("chemin de fichier refusé : {p:?}");
    }
    Ok(p.split('/').collect())
}

async fn init_inner(root: &Path, r: &RepoInit) -> Result<InitOutcome> {
    branch_name(&r.main_branch).await?;
    if r.repo_url.starts_with('-') {
        bail!("adresse de dépôt invalide");
    }
    if r.files.is_empty() || r.files.len() > 64 {
        bail!("1 à 64 fichiers attendus");
    }
    let files: Vec<(PathBuf, &InitFile)> = r.files.iter().map(|f| init_path(&f.path).map(|p| (p, f))).collect::<Result<_>>()?;
    let pdir = project_dir(root, &r.project_id)?;
    std::fs::create_dir_all(&pdir)?;
    // Le dépôt distant doit être vide : la moindre référence (branche, étiquette) arrête tout.
    let refs = git(&pdir, &["ls-remote", "--", &r.repo_url]).await.context("lecture du dépôt distant")?;
    if !refs.trim().is_empty() {
        let names: Vec<&str> = refs.lines().filter_map(|l| l.split_whitespace().nth(1)).take(10).collect();
        return Ok(InitOutcome { status: "not_empty", head: None, output: format!("le dépôt contient déjà : {}", names.join(", ")) });
    }
    let dir = pdir.join("init");
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    std::fs::create_dir_all(&dir)?;
    let result = async {
        git(&dir, &["init", "--quiet"]).await?;
        git(&dir, &["symbolic-ref", "HEAD", &format!("refs/heads/{}", r.main_branch)]).await?;
        for (path, f) in &files {
            let full = dir.join(path);
            if let Some(parent) = full.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&full, &f.content)?;
            // L'index porte le bit exécutable, même sur un disque qui ne le connaît pas (Windows).
            let args: &[&str] = if f.executable { &["add", "--chmod=+x", "--"] } else { &["add", "--"] };
            let mut all = args.to_vec();
            all.push(&f.path);
            git(&dir, &all).await?;
        }
        git_as(&dir, &r.author, &["commit", "--quiet", "-m", &r.message]).await?;
        git(&dir, &["remote", "add", "origin", &r.repo_url]).await?;
        // Sans --force : si quelqu'un a poussé entre-temps, la poussée échoue et rien n'est écrasé.
        git(&dir, &["push", "--quiet", "origin", &format!("HEAD:refs/heads/{}", r.main_branch)]).await.context("poussée de la branche principale")?;
        git(&dir, &["rev-parse", "HEAD"]).await
    }
    .await;
    let _ = std::fs::remove_dir_all(&dir);
    let head = result?;
    Ok(InitOutcome { status: "initialized", head: Some(head), output: String::new() })
}

/// Vérification du dépôt avant de pousser : `.stt/check` (script sh) ou `.stt/check.cmd` sous Windows.
/// `Ok(None)` : rien à vérifier ou vérification réussie ; `Ok(Some(sortie))` : échec.
async fn check(dir: &Path) -> Result<Option<String>> {
    let (program, args): (&str, Vec<String>) = if cfg!(windows) && dir.join(".stt").join("check.cmd").exists() {
        ("cmd", vec!["/C".into(), ".stt\\check.cmd".into()])
    } else if dir.join(".stt").join("check").exists() {
        ("sh", vec![".stt/check".into()])
    } else {
        return Ok(None);
    };
    let mut c = Command::new(program);
    c.args(&args).current_dir(dir).stdin(Stdio::null()).kill_on_drop(true);
    let out = match tokio::time::timeout(Duration::from_secs(1200), c.output()).await {
        Ok(r) => r.with_context(|| format!("lancement de {program} impossible"))?,
        Err(_) => return Ok(Some("vérification arrêtée après 20 min".into())),
    };
    if out.status.success() {
        return Ok(None);
    }
    let all = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    Ok(Some(format!("code {:?}\n{}", out.status.code(), tail(all.trim(), 4000))))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(dir: &Path, args: &[&str]) {
        let st = std::process::Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=T", "-c", "user.email=t@t"]).args(args).output().unwrap();
        assert!(st.status.success(), "git {args:?} : {}", String::from_utf8_lossy(&st.stderr));
    }

    /// Dépôt « distant » nu avec un premier commit sur main.
    fn origin(base: &Path) -> String {
        let o = base.join("origin.git");
        std::fs::create_dir_all(&o).unwrap();
        sh(&o, &["init", "--quiet", "--bare", "-b", "main"]);
        let seed = base.join("seed");
        std::fs::create_dir_all(&seed).unwrap();
        sh(&seed, &["init", "--quiet", "-b", "main"]);
        std::fs::write(seed.join("LISEZMOI.md"), "ligne 1\n").unwrap();
        sh(&seed, &["add", "-A"]);
        sh(&seed, &["commit", "--quiet", "-m", "départ"]);
        sh(&seed, &["push", "--quiet", o.to_str().unwrap(), "main"]);
        o.to_string_lossy().into_owned()
    }

    fn ws(url: &str, key: &str, mode: &str, branch: Option<&str>) -> Workspace {
        Workspace {
            project_id: "stt".into(),
            repo_url: url.into(),
            main_branch: "main".into(),
            key: key.into(),
            mode: mode.into(),
            branch: branch.map(String::from),
            git_ref: None,
            sync_main: false,
            author: Some(Person { name: "Léa".into(), email: "lea@personas.stt".into() }),
            co_author: Some(Person { name: "Ana".into(), email: "ana@exemple.fr".into() }),
            commit_message: Some("T1 · essai".into()),
        }
    }

    fn mreq(url: &str, branch: &str) -> MergeRequest {
        MergeRequest {
            req_id: "m".into(),
            project_id: "stt".into(),
            repo_url: url.into(),
            main_branch: "main".into(),
            branch: branch.into(),
            message: format!("Fusion de {branch}"),
            author: Person { name: "Sup".into(), email: "sup@exemple.fr".into() },
            check: true,
        }
    }

    fn show(origin: &str, what: &str) -> String {
        let o = std::process::Command::new("git").args(["--git-dir", origin, "show", what]).output().unwrap();
        String::from_utf8_lossy(&o.stdout).into_owned()
    }

    #[tokio::test]
    async fn branch_commit_push_scope_and_merge() {
        let base = tempfile::tempdir().unwrap();
        let url = origin(base.path());
        let root = base.path().join("runner");
        let w = ws(&url, "t-t1", "branch", Some("persona/lea/t1-essai"));
        let (wt, conflicts) = prepare(&root, &w).await.unwrap();
        assert!(conflicts.is_empty());
        std::fs::create_dir_all(wt.join("src")).unwrap();
        std::fs::create_dir_all(wt.join("docs")).unwrap();
        std::fs::write(wt.join("src/a.rs"), "fn a() {}\n").unwrap();
        std::fs::write(wt.join("docs/hors.md"), "hors périmètre\n").unwrap();
        std::fs::write(wt.join("LISEZMOI.md"), "modifié hors périmètre\n").unwrap();
        let g = finish(&root, &w, &wt, &["src/".into(), "tests/".into()], "done").await;
        assert_eq!(g.error, None);
        assert!(g.committed && g.pushed);
        assert_eq!(g.files, vec!["src/a.rs"]);
        let mut rejected = g.rejected.clone();
        rejected.sort();
        assert_eq!(rejected, vec!["LISEZMOI.md", "docs/hors.md"]);
        assert_eq!(g.commits, 1);
        // Auteur : la persona ; co-auteur : le compte qui a demandé.
        let log = show(&url, "persona/lea/t1-essai");
        assert!(log.contains("Author: Léa <lea@personas.stt>"), "{log}");
        assert!(log.contains("Co-authored-by: Ana <ana@exemple.fr>"), "{log}");
        // Sans changement, une nouvelle exécution ne commite rien.
        let (wt2, _) = prepare(&root, &w).await.unwrap();
        assert_eq!(wt2, wt);
        let g2 = finish(&root, &w, &wt, &[], "done").await;
        assert!(!g2.committed && !g2.pushed && g2.commits == 1);

        let m = merge(&root, &mreq(&url, "persona/lea/t1-essai")).await;
        assert_eq!((m.status, m.output.as_str()), ("merged", ""));
        assert!(show(&url, "main:src/a.rs").contains("fn a()"));
        remove(&root, "stt", "t-t1").await.unwrap();
        assert!(!wt.exists());
    }

    #[tokio::test]
    async fn conflict_then_resolution_with_sync_main() {
        let base = tempfile::tempdir().unwrap();
        let url = origin(base.path());
        let root = base.path().join("runner");
        for (key, br, text) in [("t-a", "persona/lea/a", "version A\n"), ("t-b", "persona/lea/b", "version B\n")] {
            let w = ws(&url, key, "branch", Some(br));
            let (wt, _) = prepare(&root, &w).await.unwrap();
            std::fs::write(wt.join("LISEZMOI.md"), text).unwrap();
            assert_eq!(finish(&root, &w, &wt, &[], "done").await.error, None);
        }
        assert_eq!(merge(&root, &mreq(&url, "persona/lea/a")).await.status, "merged");
        let m = merge(&root, &mreq(&url, "persona/lea/b")).await;
        assert_eq!((m.status, m.conflicts.clone()), ("conflict", vec!["LISEZMOI.md".to_string()]));
        assert!(show(&url, "main:LISEZMOI.md").contains("version A"));

        // Tâche de résolution : même branche, même worktree, la branche principale y est fusionnée d'abord.
        let mut w = ws(&url, "t-b", "branch", Some("persona/lea/b"));
        w.sync_main = true;
        let (wt, conflicts) = prepare(&root, &w).await.unwrap();
        assert_eq!(conflicts, vec!["LISEZMOI.md"]);
        // L'agent n'a pas résolu : rien n'est commité.
        let g = finish(&root, &w, &wt, &[], "done").await;
        assert!(g.error.as_deref().unwrap_or("").contains("conflits non résolus"), "{g:?}");
        std::fs::write(wt.join("LISEZMOI.md"), "version A et B\n").unwrap();
        let g = finish(&root, &w, &wt, &[], "done").await;
        assert_eq!(g.error, None);
        assert!(g.committed && g.pushed);
        assert_eq!(merge(&root, &mreq(&url, "persona/lea/b")).await.status, "merged");
        assert!(show(&url, "main:LISEZMOI.md").contains("version A et B"));
    }

    #[tokio::test]
    async fn failing_check_blocks_merge_and_read_mode_is_detached() {
        let base = tempfile::tempdir().unwrap();
        let url = origin(base.path());
        let root = base.path().join("runner");
        let w = ws(&url, "t-c", "branch", Some("persona/lea/c"));
        let (wt, _) = prepare(&root, &w).await.unwrap();
        std::fs::create_dir_all(wt.join(".stt")).unwrap();
        std::fs::write(wt.join(".stt/check"), "echo tests rouges\nexit 3\n").unwrap();
        assert_eq!(finish(&root, &w, &wt, &[], "done").await.error, None);
        let m = merge(&root, &mreq(&url, "persona/lea/c")).await;
        assert_eq!(m.status, "checks_failed");
        assert!(m.output.contains("tests rouges"), "{}", m.output);
        assert!(show(&url, "main:.stt/check").is_empty(), "rien ne doit être poussé");

        // Lecture : copie détachée de la branche demandée.
        let mut r = ws(&url, "th-1", "read", None);
        r.git_ref = Some("persona/lea/c".into());
        let (rd, _) = prepare(&root, &r).await.unwrap();
        assert!(rd.join(".stt/check").exists());
        let head = std::process::Command::new("git").arg("-C").arg(&rd).args(["symbolic-ref", "-q", "HEAD"]).output().unwrap();
        assert!(!head.status.success(), "HEAD doit être détachée");
        // Noms dangereux refusés.
        let mut bad = ws(&url, "../x", "read", None);
        assert!(prepare(&root, &bad).await.is_err());
        bad.key = "ok".into();
        bad.project_id = "../etc".into();
        assert!(prepare(&root, &bad).await.is_err());
    }

    // ---- nouveau projet (RG_33_16) ----

    fn empty_origin(base: &Path) -> String {
        let o = base.join("vide.git");
        std::fs::create_dir_all(&o).unwrap();
        sh(&o, &["init", "--quiet", "--bare"]);
        o.to_string_lossy().into_owned()
    }

    fn ireq(url: &str, files: &[(&str, &str, bool)]) -> RepoInit {
        RepoInit {
            req_id: "i".into(),
            project_id: "nouveau".into(),
            repo_url: url.into(),
            main_branch: "main".into(),
            message: "Initialisation du projet par STT Cockpit".into(),
            author: Person { name: "Sup".into(), email: "sup@exemple.fr".into() },
            files: files.iter().map(|(p, c, x)| InitFile { path: (*p).into(), content: (*c).into(), executable: *x }).collect(),
        }
    }

    fn refs(origin: &str) -> String {
        let o = std::process::Command::new("git").args(["ls-remote", origin]).output().unwrap();
        String::from_utf8_lossy(&o.stdout).into_owned()
    }

    #[tokio::test]
    async fn init_commits_files_and_creates_main() {
        let base = tempfile::tempdir().unwrap();
        let url = empty_origin(base.path());
        let root = base.path().join("runner");
        let r = ireq(&url, &[("README.md", "# Nouveau\n", false), (".gitignore", "target/\n", false), (".stt/check", "#!/bin/sh\nexit 0\n", true), ("docs/a/b.md", "b\n", false)]);
        let o = init(&root, &r).await;
        assert_eq!((o.status, o.output.as_str()), ("initialized", ""));
        assert_eq!(show(&url, "main:README.md"), "# Nouveau\n");
        assert_eq!(show(&url, "main:docs/a/b.md"), "b\n");
        let tree = std::process::Command::new("git").args(["--git-dir", &url, "ls-tree", "main", ".stt/check", "README.md"]).output().unwrap();
        let tree = String::from_utf8_lossy(&tree.stdout);
        assert!(tree.contains("100755 blob") && tree.contains(".stt/check"), "{tree}");
        assert!(tree.contains("100644 blob") && tree.contains("README.md"), "{tree}");
        let log = std::process::Command::new("git").args(["--git-dir", &url, "log", "-1", "--format=%an <%ae> %s", "main"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&log.stdout).trim(), "Sup <sup@exemple.fr> Initialisation du projet par STT Cockpit");
        assert_eq!(o.head.as_deref().map(str::len), Some(40));
        assert!(!root.join("nouveau").join("init").exists(), "dossier de travail nettoyé");
        // Le projet est désormais utilisable : une tâche part de la branche principale.
        let mut w = ws(&url, "t-t1", "branch", Some("persona/lea/t1"));
        w.project_id = "nouveau".into();
        let (wt, _) = prepare(&root, &w).await.unwrap();
        assert!(wt.join(".stt/check").exists());
        // Une seconde initialisation trouve le dépôt occupé et n'y touche pas.
        let again = init(&root, &ireq(&url, &[("README.md", "écrasé\n", false)])).await;
        assert_eq!(again.status, "not_empty");
        assert!(again.output.contains("refs/heads/main"), "{}", again.output);
        assert_eq!(show(&url, "main:README.md"), "# Nouveau\n");
    }

    #[tokio::test]
    async fn init_never_touches_a_repo_with_history() {
        let base = tempfile::tempdir().unwrap();
        let url = origin(base.path());
        let before = refs(&url);
        let o = init(&base.path().join("runner"), &ireq(&url, &[("README.md", "x\n", false)])).await;
        assert_eq!(o.status, "not_empty");
        assert_eq!(refs(&url), before);
        assert_eq!(show(&url, "main:LISEZMOI.md"), "ligne 1\n");
    }

    #[tokio::test]
    async fn init_refuses_unsafe_paths_before_touching_the_remote() {
        let base = tempfile::tempdir().unwrap();
        let url = empty_origin(base.path());
        let root = base.path().join("runner");
        for bad in ["../hors.md", ".git/config", "/etc/passwd", "a//b.md", "docs/../x", "-x", "doc s.md", ".GIT/hooks/pre-commit"] {
            let o = init(&root, &ireq(&url, &[("README.md", "x\n", false), (bad, "y\n", false)])).await;
            assert_eq!(o.status, "error", "{bad}");
            assert!(o.output.contains("chemin de fichier refusé"), "{bad} : {}", o.output);
        }
        assert!(init(&root, &ireq(&url, &[])).await.output.contains("1 à 64 fichiers"));
        let mut bad = ireq(&url, &[("README.md", "x\n", false)]);
        bad.main_branch = "-main".into();
        assert_eq!(init(&root, &bad).await.status, "error");
        assert!(refs(&url).trim().is_empty(), "le dépôt distant est resté vide");
    }
}
