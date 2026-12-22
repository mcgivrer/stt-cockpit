//! Protocole serveur <-> runner, version 4 (v2 : sortie structurée, worktrees, fusion ; v3 : mises à jour signées ;
//! v4 : initialisation du dépôt vide d'un nouveau projet).
//! Miroir de `server/src/protocol.ts` : toute évolution se fait des deux côtés.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 4;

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

/// v4 : premier commit d'un nouveau projet dans un dépôt distant vide (RG_33_16) : les fichiers viennent du serveur,
/// la branche principale est créée et poussée. Un dépôt qui a déjà une référence n'est jamais touché.
#[derive(Debug, Clone, Deserialize)]
pub struct RepoInit {
    pub req_id: String,
    pub project_id: String,
    pub repo_url: String,
    pub main_branch: String,
    pub message: String,
    pub author: Person,
    pub files: Vec<InitFile>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct InitFile {
    /// Chemin relatif, séparateur `/`.
    pub path: String,
    pub content: String,
    /// Script à rendre exécutable (`.stt/check`), y compris sous Windows grâce à l'index de git.
    #[serde(default)]
    pub executable: bool,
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
        /// v3 : triplet Rust du binaire (RG_23_01), pour lui proposer le binaire de sa cible.
        target: String,
        /// v3 : version gardée en `.prev`, pour un retour arrière demandé depuis le cockpit.
        prev_version: Option<String>,
        /// v3 : le binaire embarque une clé de release et peut donc se mettre à jour seul.
        updates: bool,
        /// v3 : dossier du runner, `~` pour le dossier personnel (le nom du compte n'en sort pas) ; le cockpit en tire le
        /// chemin local de chaque projet, `<workdir>/<projet>`.
        workdir: Option<String>,
    },
    /// v3 : avancement d'une mise à jour (RG_23_04 à RG_23_07).
    #[serde(rename = "update.status")]
    UpdateStatus {
        /// Version visée.
        version: String,
        /// Version de départ.
        from: String,
        /// draining | downloading | installing | probation | done | failed | rolled_back
        phase: String,
        error: Option<String>,
        /// Fin de la période probatoire (ms depuis l'époque).
        until: Option<u64>,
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
    /// v4 : résultat d'une initialisation de dépôt.
    #[serde(rename = "repo.init.result")]
    RepoInitResult {
        req_id: String,
        /// initialized | not_empty | error
        status: String,
        head: Option<String>,
        /// Références déjà présentes (not_empty) ou erreur.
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
    /// v4 : premier commit d'un nouveau projet dans son dépôt vide.
    #[serde(rename = "repo.init")]
    RepoInit(RepoInit),
    /// Supprime un worktree devenu inutile (tâche fusionnée ou close).
    #[serde(rename = "worktree.remove")]
    WorktreeRemove { project_id: String, key: String },
    /// v3 : nouvelle version à installer, avec le manifeste signé de sa release (RG_23_02 à RG_23_05).
    #[serde(rename = "update.offer")]
    UpdateOffer(UpdateOffer),
    /// v3 : revenir à la version gardée en `.prev` (RG_15_18, « Revenir en … »).
    #[serde(rename = "update.rollback")]
    UpdateRollback {
        #[serde(default = "yes")]
        drain: bool,
        #[serde(default = "drain_default")]
        drain_timeout_s: u64,
    },
}

fn drain_default() -> u64 {
    1800
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateOffer {
    pub version: String,
    /// Manifeste tel qu'il a été signé, octet pour octet.
    pub manifest: String,
    /// Signature ed25519 du manifeste, en base64.
    pub signature: String,
    /// Drain avant bascule (RG_15_10) : les exécutions en cours se terminent d'abord.
    #[serde(default = "yes")]
    pub drain: bool,
    /// Délai maximum du drain ; ensuite, les exécutions restantes sont arrêtées proprement.
    #[serde(default = "drain_default")]
    pub drain_timeout_s: u64,
    /// Période probatoire (RG_15_12).
    pub probation_s: u64,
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
    fn parses_v3_update_messages() {
        let j = r#"{"type":"update.offer","version":"0.5.0","manifest":"{}","signature":"c2ln","drain":false,"drain_timeout_s":60,"probation_s":600}"#;
        match serde_json::from_str::<FromServer>(j).unwrap() {
            FromServer::UpdateOffer(o) => assert_eq!((o.version.as_str(), o.drain, o.probation_s), ("0.5.0", false, 600)),
            _ => panic!("mauvais type"),
        }
        match serde_json::from_str::<FromServer>(r#"{"type":"update.rollback"}"#).unwrap() {
            FromServer::UpdateRollback { drain, drain_timeout_s } => assert!(drain && drain_timeout_s == 1800),
            _ => panic!("mauvais type"),
        }
        let s = ToServer::UpdateStatus { version: "0.5.0".into(), from: "0.4.0".into(), phase: "probation".into(), error: None, until: Some(5) };
        assert_eq!(serde_json::to_string(&s).unwrap(), r#"{"type":"update.status","version":"0.5.0","from":"0.4.0","phase":"probation","error":null,"until":5}"#);
    }

    #[test]
    fn parses_v4_repo_init() {
        let j = r##"{"type":"repo.init","req_id":"i1","project_id":"nouveau","repo_url":"git@x:y.git","main_branch":"main","message":"Initialisation",
            "author":{"name":"Sup","email":"sup@exemple.fr"},"files":[{"path":"README.md","content":"# N\n"},{"path":".stt/check","content":"exit 0\n","executable":true}]}"##;
        match serde_json::from_str::<FromServer>(j).unwrap() {
            FromServer::RepoInit(r) => {
                assert_eq!((r.project_id.as_str(), r.files.len()), ("nouveau", 2));
                assert!(!r.files[0].executable && r.files[1].executable);
            }
            _ => panic!("mauvais type"),
        }
        let s = ToServer::RepoInitResult { req_id: "i1".into(), status: "initialized".into(), head: Some("abc".into()), output: String::new() };
        assert_eq!(serde_json::to_string(&s).unwrap(), r#"{"type":"repo.init.result","req_id":"i1","status":"initialized","head":"abc","output":""}"#);
    }

    #[test]
    fn hello_serializes_with_type_tag() {
        let h = ToServer::Heartbeat { running: vec!["a".into()] };
        assert_eq!(serde_json::to_string(&h).unwrap(), r#"{"type":"heartbeat","running":["a"]}"#);
    }
}
