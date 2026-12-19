//! Protocole serveur <-> runner, version 2 (v2 : sortie structurée, worktrees, fusion). Miroir de `server/src/protocol.ts` : toute évolution se fait des deux côtés.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 2;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Usage {
    pub input: u64,
    pub cached_input: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
}

impl Usage {
    /// Différence avec un cumul précédent, jamais négative : un CLI qui repart de zéro ne doit pas produire de delta absurde.
    pub fn delta_from(&self, prev: &Usage) -> Usage {
        let d = |a: u64, b: u64| a.saturating_sub(b);
        Usage {
            input: d(self.input, prev.input),
            cached_input: d(self.cached_input, prev.cached_input),
            cache_write: d(self.cache_write, prev.cache_write),
            output: d(self.output, prev.output),
            reasoning: d(self.reasoning, prev.reasoning),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HarnessProbe {
    pub provider: String,
    pub ok: bool,
    pub version: Option<String>,
    pub models: Vec<String>,
    pub error: Option<String>,
}

/// Auteur ou co-auteur d'un commit.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Person {
    pub name: String,
    pub email: String,
}

/// Où travaille l'agent : un worktree du dépôt du projet (RG_33_05). Absent hors projet : dossier de travail du runner.
#[derive(Debug, Clone, Deserialize)]
pub struct Workspace {
    pub project_id: String,
    pub repo_url: String,
    pub main_branch: String,
    /// Nom du dossier du worktree, stable pour une tâche ou un fil : la session du CLI y est rattachée.
    pub key: String,
    /// `branch` : branche de travail, commitée et poussée après l'exécution ; `read` : copie détachée de `git_ref`, rien n'est commité.
    pub mode: String,
    #[serde(default)]
    pub branch: Option<String>,
    /// Branche lue en mode `read` (défaut : la branche principale).
    #[serde(default, rename = "ref")]
    pub git_ref: Option<String>,
    /// Fusionne la branche principale dans la branche de travail avant l'exécution (tâche de résolution, RG_33_08).
    #[serde(default)]
    pub sync_main: bool,
    #[serde(default)]
    pub author: Option<Person>,
    #[serde(default)]
    pub co_author: Option<Person>,
    #[serde(default)]
    pub commit_message: Option<String>,
}

/// Ce que l'exécution a laissé dans le dépôt.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct GitResult {
    pub branch: Option<String>,
    pub head: Option<String>,
    /// Point de départ de la branche (merge-base avec la branche principale).
    pub base: Option<String>,
    /// Commits de la branche absents de la branche principale.
    pub commits: u32,
    /// Fichiers modifiés par la branche depuis `base`.
    pub files: Vec<String>,
    /// Vrai si cette exécution a produit un commit.
    pub committed: bool,
    pub pushed: bool,
    /// Fichiers modifiés hors du périmètre `paths` de la persona : remis en l'état, non commités.
    pub rejected: Vec<String>,
    /// Conflits laissés à résoudre par `sync_main`.
    pub conflicts: Vec<String>,
    pub error: Option<String>,
}

/// Demande de fusion d'une branche dans la branche principale (RG_33_07, RG_33_08).
#[derive(Debug, Clone, Deserialize)]
pub struct MergeRequest {
    pub req_id: String,
    pub project_id: String,
    pub repo_url: String,
    pub main_branch: String,
    pub branch: String,
    pub message: String,
    pub author: Person,
    /// Lance la vérification du dépôt (`.stt/check`) sur le résultat avant de pousser.
    #[serde(default = "yes")]
    pub check: bool,
}

fn yes() -> bool {
    true
}

/// runner -> serveur
#[derive(Debug, Serialize)]
#[serde(tag = "type")]
pub enum ToServer {
    #[serde(rename = "hello")]
    Hello {
        protocol: u32,
        uuid: String,
        name: String,
        version: String,
        os: String,
        arch: String,
        labels: Vec<String>,
        slots: u32,
        harnesses: Vec<HarnessProbe>,
        /// Version de git sur la machine ; sans git, pas de tâche dans un worktree.
        git: Option<String>,
    },
    #[serde(rename = "heartbeat")]
    Heartbeat { running: Vec<String> },
    #[serde(rename = "run.event")]
    RunEvent { run_id: String, seq: u64, kind: String, data: serde_json::Value },
    #[serde(rename = "run.ended")]
    RunEnded {
        run_id: String,
        status: String,
        session_id: Option<String>,
        text: String,
        usage: Usage,
        wall_ms: u64,
        cost_usd: Option<f64>,
        error: Option<String>,
        /// Sortie structurée native du CLI (`--json-schema`, `--output-schema`), validée par le CLI.
        structured: Option<serde_json::Value>,
        git: Option<GitResult>,
    },
    #[serde(rename = "merge.result")]
    MergeResult {
        req_id: String,
        /// merged | conflict | checks_failed | error
        status: String,
        head: Option<String>,
        conflicts: Vec<String>,
        /// Fin de la sortie de la vérification ou de l'erreur.
        output: String,
    },
}

#[derive(Debug, Clone, Deserialize)]
pub struct RunStart {
    pub run_id: String,
    pub persona_id: String,
    pub provider: String,
    pub model: Option<String>,
    pub effort: String,
    pub access: String,
    /// Périmètre d'écriture dans le worktree ; vide : tout le dépôt.
    #[serde(default)]
    pub paths: Vec<String>,
    pub session_id: Option<String>,
    pub system_prompt: String,
    pub prompt: String,
    pub max_usd: Option<f64>,
    /// Schéma JSON imposé à la réponse finale, quand le CLI sait le faire.
    #[serde(default)]
    pub output_schema: Option<serde_json::Value>,
    #[serde(default)]
    pub workspace: Option<Workspace>,
}

/// serveur -> runner
#[derive(Debug, Deserialize)]
#[serde(tag = "type")]
pub enum FromServer {
    #[serde(rename = "welcome")]
    Welcome { machine_uuid: String, machine_token: Option<String>, heartbeat_s: u64 },
    #[serde(rename = "reject")]
    Reject { reason: String },
    #[serde(rename = "run.start")]
    RunStart(RunStart),
    #[serde(rename = "run.cancel")]
    RunCancel { run_id: String },
    #[serde(rename = "merge.request")]
    MergeRequest(MergeRequest),
    /// Supprime un worktree devenu inutile (tâche fusionnée ou close).
    #[serde(rename = "worktree.remove")]
    WorktreeRemove { project_id: String, key: String },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delta_never_negative() {
        let prev = Usage { input: 100, output: 50, ..Default::default() };
        let now = Usage { input: 30, output: 80, ..Default::default() };
        let d = now.delta_from(&prev);
        assert_eq!((d.input, d.output), (0, 30));
    }

    #[test]
    fn parses_run_start() {
        let j = r#"{"type":"run.start","run_id":"r1","persona_id":"lea","provider":"vibe","model":null,"effort":"high","access":"write","paths":["src/"],"session_id":null,"system_prompt":"s","prompt":"p","max_usd":4.0}"#;
        match serde_json::from_str::<FromServer>(j).unwrap() {
            FromServer::RunStart(r) => assert_eq!((r.provider.as_str(), r.max_usd), ("vibe", Some(4.0))),
            _ => panic!("mauvais type"),
        }
    }

    #[test]
    fn parses_v2_run_start_and_merge() {
        let j = r#"{"type":"run.start","run_id":"r1","persona_id":"lea","provider":"claude","model":null,"effort":"high","access":"write","paths":[],"session_id":null,"system_prompt":"s","prompt":"p","max_usd":null,
            "output_schema":{"type":"object"},
            "workspace":{"project_id":"stt","repo_url":"git@x:y.git","main_branch":"main","key":"t-t1","mode":"branch","branch":"persona/lea/t1-x","ref":null,"sync_main":false,
                         "author":{"name":"Léa","email":"lea@personas.stt"},"co_author":null,"commit_message":"T1"}}"#;
        match serde_json::from_str::<FromServer>(j).unwrap() {
            FromServer::RunStart(r) => {
                let w = r.workspace.unwrap();
                assert_eq!((w.mode.as_str(), w.branch.as_deref(), r.output_schema.is_some()), ("branch", Some("persona/lea/t1-x"), true));
            }
            _ => panic!("mauvais type"),
        }
        let m = r#"{"type":"merge.request","req_id":"m1","project_id":"stt","repo_url":"u","main_branch":"main","branch":"b","message":"m","author":{"name":"A","email":"a@b"}}"#;
        match serde_json::from_str::<FromServer>(m).unwrap() {
            FromServer::MergeRequest(r) => assert!(r.check),
            _ => panic!("mauvais type"),
        }
    }

    #[test]
    fn hello_serializes_with_type_tag() {
        let h = ToServer::Heartbeat { running: vec!["a".into()] };
        assert_eq!(serde_json::to_string(&h).unwrap(), r#"{"type":"heartbeat","running":["a"]}"#);
    }
}
