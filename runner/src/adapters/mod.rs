//! Adaptateurs de CLI agentiques. Chaque adaptateur sait construire la commande headless d'un CLI et lire son flux de sortie.
//! Les drapeaux suivent `pack/config/providers.yaml`. `stt-runner contract` les confronte au CLI installé, et les flux réels qu'il
//! enregistre (`runner/fixtures/`) sont rejoués par `cargo test`.

mod agy;
mod claude;
mod codex;
mod mock;
mod vibe;

use crate::protocol::{HarnessProbe, RunStart, Usage};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tokio::process::Command;

/// Ce que le runner lance, prêt à l'exécution.
#[derive(Debug, Clone, Default)]
pub struct Invocation {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    /// Fichiers ou dossiers temporaires à supprimer après l'exécution (prompt système, export de Vibe…).
    pub temp_files: Vec<PathBuf>,
    /// Fichiers produits par le CLI à côté du flux (export de Vibe) : `finish` les lit, le banc de contrat les enregistre.
    pub artifacts: Vec<PathBuf>,
    /// Prompt passé sur l'entrée standard plutôt qu'en argument : pas de limite de longueur ni de souci d'échappement
    /// (sous Windows, un `.cmd` passe par cmd.exe, qui coupe un argument à la première fin de ligne).
    pub stdin: Option<String>,
    /// Identifiant de session connu avant le lancement (Claude Code l'impose, les autres le découvrent dans le flux).
    pub session_id: Option<String>,
    /// Vrai si le CLI a reçu un schéma de sortie : `finish` lit alors la réponse structurée.
    pub structured: bool,
}

pub struct BuildCtx {
    pub binary: String,
    pub workdir: PathBuf,
    pub tmp: PathBuf,
}

/// Ce que l'on retient du flux d'un CLI pendant l'exécution.
#[derive(Debug, Default)]
pub struct Acc {
    pub session_id: Option<String>,
    /// Texte accumulé au fil des messages de l'assistant.
    pub text: String,
    /// Texte final donné par le CLI : il l'emporte sur le texte accumulé.
    pub final_text: Option<String>,
    pub usage: Usage,
    pub cost_usd: Option<f64>,
    pub error: Option<String>,
    /// Vrai quand l'usage rapporté cumule toute la session : le runner n'en remonte que le delta.
    pub usage_cumulative: bool,
    /// Avertissements du CLI (options ignorées, configuration incomplète).
    pub warnings: Vec<String>,
    /// Réponse structurée du CLI (schéma imposé), déjà validée par lui.
    pub structured: Option<serde_json::Value>,
}

pub type Event = (&'static str, serde_json::Value);

/// Signal d'arrêt propre : le CLI sort en gardant sa session, pour qu'on puisse la reprendre.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum StopSignal {
    Int,
    Term,
}

pub trait Adapter: Send + Sync {
    fn provider(&self) -> &'static str;
    fn default_binary(&self) -> &'static str;
    fn models(&self) -> Vec<String> {
        vec![]
    }
    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation;
    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event>;
    fn version_args(&self) -> Vec<&'static str> {
        vec!["--version"]
    }
    /// Après la fin du processus : lit les fichiers annexes (`inv.artifacts`) et interprète le code de sortie.
    fn finish(&self, _inv: &Invocation, _exit_code: Option<i32>, _acc: &mut Acc) {}
    fn stop_signal(&self) -> StopSignal {
        StopSignal::Int
    }
    /// Variables d'environnement qui portent les identifiants : le contrôle hors ligne les retire.
    fn credential_env(&self) -> &'static [&'static str] {
        &[]
    }
    /// Plus ancienne version du CLI validée par le banc de contrat. En dessous, la machine n'annonce pas ce harness.
    fn min_version(&self) -> Option<&'static str> {
        None
    }
    /// Modèle utilisé par le banc de contrat quand `--model` n'est pas donné (sinon celui de la machine).
    fn contract_model(&self) -> Option<&'static str> {
        None
    }
    /// Vrai si l'adaptateur transmet `output_schema` au CLI (sortie structurée native) ; sinon le serveur lit le bloc JSON.
    fn structured_output(&self) -> bool {
        false
    }
    /// Commande à donner à l'utilisateur pour mettre le CLI à jour.
    fn upgrade_hint(&self) -> &'static str {
        "mettre le CLI à jour"
    }
}

/// Schéma tel que les CLI l'acceptent : sans les mots-clés de document (`$schema`, `$id`) que le mode strict d'OpenAI refuse.
pub fn cli_schema(schema: &serde_json::Value) -> serde_json::Value {
    let mut s = schema.clone();
    if let Some(o) = s.as_object_mut() {
        o.remove("$schema");
        o.remove("$id");
    }
    s
}

/// Dernier objet JSON d'une réponse : texte entier, ou dernier bloc ```json.
pub fn json_object_in(text: &str) -> Option<serde_json::Value> {
    let t = text.trim();
    if let Ok(v @ serde_json::Value::Object(_)) = serde_json::from_str::<serde_json::Value>(t) {
        return Some(v);
    }
    let mut last = None;
    let mut rest = t;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let body_start = after.find('\n').map(|i| i + 1).unwrap_or(after.len());
        let Some(end) = after[body_start..].find("```") else { break };
        if let Ok(v @ serde_json::Value::Object(_)) = serde_json::from_str::<serde_json::Value>(after[body_start..body_start + end].trim()) {
            last = Some(v);
        }
        rest = &after[body_start + end + 3..];
    }
    last
}

/// « 2.1.346 (Claude Code) », « vibe 3.2.7 » -> [2, 1, 346], [3, 2, 7].
pub fn parse_version(text: &str) -> Option<Vec<u64>> {
    let token = text
        .split(|c: char| c.is_whitespace() || c == '(' || c == ')')
        .find(|t| t.chars().next().is_some_and(|c| c.is_ascii_digit()) && t.contains('.'))?;
    token.split(['.', '-', '+']).take(3).map(|n| n.parse().ok()).collect()
}

/// Vrai si `found` est au moins `min` (comparaison numérique, composant par composant).
pub fn version_at_least(found: &str, min: &str) -> bool {
    match (parse_version(found), parse_version(min)) {
        (Some(f), Some(m)) => f >= m,
        _ => true, // version illisible : on laisse le banc de contrat trancher
    }
}

/// Tous les adaptateurs, avec le binaire configuré pour chacun. `mock` remplace Ollama (lot 6) pour les tests de bout en bout.
pub fn registry(clis: &HashMap<String, String>, mock: bool) -> Vec<(Box<dyn Adapter>, String)> {
    let mut all: Vec<Box<dyn Adapter>> = vec![Box::new(claude::Claude), Box::new(codex::Codex), Box::new(agy::Agy), Box::new(vibe::Vibe)];
    if mock {
        all.push(Box::new(mock::Mock));
    }
    all.into_iter()
        .map(|a| {
            let bin = clis.get(a.provider()).cloned().unwrap_or_else(|| a.default_binary().to_string());
            (a, resolve_binary(&bin))
        })
        .collect()
}

/// Sous Windows, `Command::new("codex")` ne trouve que `codex.exe` : les CLI installés par npm sont des `.cmd`.
/// On cherche donc dans le PATH, dans l'ordre, `.exe`, `.cmd`, `.bat`. Ailleurs, le nom est gardé tel quel.
pub fn resolve_binary(bin: &str) -> String {
    let p = std::path::Path::new(bin);
    if !cfg!(windows) || p.extension().is_some() || p.components().count() > 1 {
        return bin.to_string();
    }
    let Some(path) = std::env::var_os("PATH") else { return bin.to_string() };
    for dir in std::env::split_paths(&path) {
        for ext in ["exe", "cmd", "bat"] {
            let candidate = dir.join(format!("{bin}.{ext}"));
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
    }
    bin.to_string()
}

/// Modèles annoncés : ceux que la configuration de la machine déclare pour ce fournisseur, sinon ceux de l'adaptateur.
/// Une liste vide dans la configuration rend la main à l'adaptateur.
pub fn with_models(mut p: HarnessProbe, declared: &HashMap<String, Vec<String>>) -> HarnessProbe {
    if p.ok {
        if let Some(m) = declared.get(&p.provider).filter(|m| !m.is_empty()) {
            p.models = m.iter().map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect();
        }
    }
    p
}

/// Sonde un harness : le binaire répond-il à `--version` ? Une machine n'annonce que ce qui marche.
pub async fn probe(adapter: &dyn Adapter, binary: &str) -> HarnessProbe {
    if adapter.provider() == "ollama" && binary == "mock" {
        return HarnessProbe { provider: "ollama".into(), ok: true, version: Some("mock".into()), models: vec![], error: None };
    }
    let mut cmd = Command::new(binary);
    cmd.args(adapter.version_args()).stdin(std::process::Stdio::null()).kill_on_drop(true);
    let res = tokio::time::timeout(Duration::from_secs(8), cmd.output()).await;
    match res {
        Ok(Ok(out)) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let version = text.lines().find(|l| !l.trim().is_empty()).map(|l| l.trim().to_string());
            if let (Some(v), Some(min)) = (version.as_deref(), adapter.min_version()) {
                if !version_at_least(v, min) {
                    let error = format!("version {v} plus ancienne que la dernière validée ({min}) : {}", adapter.upgrade_hint());
                    return HarnessProbe { provider: adapter.provider().into(), ok: false, version, models: vec![], error: Some(error) };
                }
            }
            HarnessProbe { provider: adapter.provider().into(), ok: true, version, models: adapter.models(), error: None }
        }
        Ok(Ok(out)) => HarnessProbe {
            provider: adapter.provider().into(),
            ok: false,
            version: None,
            models: vec![],
            error: Some(format!("{binary} --version a échoué ({})", out.status)),
        },
        Ok(Err(e)) => HarnessProbe { provider: adapter.provider().into(), ok: false, version: None, models: vec![], error: Some(format!("{binary} : {e}")) },
        Err(_) => HarnessProbe { provider: adapter.provider().into(), ok: false, version: None, models: vec![], error: Some(format!("{binary} --version : délai dépassé")) },
    }
}

// ---- utilitaires partagés -------------------------------------------------------------------------------------------------

/// Pour les CLI sans option de prompt système (Codex, Antigravity, Vibe) : le prompt de la persona ouvre le premier tour.
pub(crate) fn with_preamble(req: &RunStart) -> String {
    if req.session_id.is_some() || req.system_prompt.trim().is_empty() {
        req.prompt.clone()
    } else {
        format!("{}\n\n---\n\n{}", req.system_prompt.trim_end(), req.prompt)
    }
}

pub(crate) fn json_line(line: &str) -> Option<serde_json::Value> {
    let t = line.trim();
    if !t.starts_with('{') {
        return None;
    }
    serde_json::from_str(t).ok()
}

pub(crate) fn u64_at(v: &serde_json::Value, key: &str) -> u64 {
    v.get(key).and_then(|x| x.as_u64()).unwrap_or(0)
}

#[cfg(test)]
mod version_tests {
    use super::*;

    #[test]
    fn compares_versions_numerically() {
        assert!(version_at_least("vibe 3.2.7", "3.2.7"));
        assert!(version_at_least("2.1.353 (Claude Code)", "2.1.346"));
        assert!(!version_at_least("vibe 2.25.4", "3.2.7"));
        assert!(!version_at_least("codex-cli 0.99.0", "0.179.0"));
        assert!(version_at_least("version inconnue", "3.0.0"));
    }

    #[test]
    fn declared_models_replace_the_adapter_list() {
        let probe = |provider: &str, ok: bool| HarnessProbe { provider: provider.into(), ok, version: None, models: vec!["opus".into()], error: None };
        let declared = HashMap::from([("vibe".to_string(), vec!["mistral-5-0-nano".to_string(), " devstral-small ".to_string()]), ("claude".to_string(), vec![])]);
        assert_eq!(with_models(probe("vibe", true), &declared).models, vec!["mistral-5-0-nano", "devstral-small"]);
        assert_eq!(with_models(probe("claude", true), &declared).models, vec!["opus"], "liste vide : celle de l'adaptateur");
        assert_eq!(with_models(probe("codex", true), &declared).models, vec!["opus"]);
        assert!(with_models(HarnessProbe { models: vec![], ..probe("vibe", false) }, &declared).models.is_empty(), "un CLI absent n'annonce rien");
        assert!(vibe::Vibe.models().is_empty(), "Vibe : modèles selon l'abonnement, à déclarer par machine");
    }
}

#[cfg(test)]
pub(crate) fn test_req(provider: &str) -> RunStart {
    RunStart {
        // Unique : les tests tournent en parallèle et certains adaptateurs créent un dossier de travail par run.
        run_id: uuid::Uuid::new_v4().to_string(),
        persona_id: "lea".into(),
        provider: provider.into(),
        model: Some("m1".into()),
        effort: "high".into(),
        access: "write".into(),
        paths: vec![],
        session_id: None,
        system_prompt: "SYS".into(),
        prompt: "fais le test".into(),
        max_usd: Some(2.0),
        output_schema: None,
        workspace: None,
    }
}

#[cfg(test)]
pub(crate) fn test_ctx() -> BuildCtx {
    BuildCtx { binary: "bin".into(), workdir: PathBuf::from("/w"), tmp: std::env::temp_dir() }
}
