//! Mistral Vibe (contrat relevé sur la 3.2.7, source publique `mistralai/mistral-vibe`, `docs/programmatic-mode.md`).
//!
//! - Commande : `vibe --prompt-file <fichier> --output streaming`. Chaque ligne est une entrée d'historique terminée :
//!   `{"type":"message","role":"user|assistant","content":[{"type":"text","text":…}],"sessionId":…}`,
//!   `{"type":"reasoning",…}`, `{"type":"effect","detail":{"toolName":…},"state":{…}}`.
//! - Session : le runner choisit l'UUID au premier tour (`--session-id`) et reprend avec `--resume`.
//! - Usage et coût : absents du flux, ils sont dans `export.json` (`--output-dir`), comptés pour cette exécution seule.
//! - Effort : `--thinking high` pour un effort élevé (nouvelle session seulement) ; sinon le réglage du modèle. Les niveaux
//!   acceptés dépendent du modèle et la liste locale de Vibe ne fait pas foi : l'API refuse `low` pour devstral-small
//!   (seuls `none` et `high` passent), alors que la configuration de Vibe l'annonce. `high` est accepté partout.
//! - Prompt de persona : `--system-prompt-file` remplace les consignes propres à Vibe ; les règles du harness, les instructions
//!   des outils et les AGENTS.md (lus grâce à `--trust`) suivent toujours.
//! - Arrêt propre : SIGTERM ; l'export est écrit et la session reste reprenable.
//! - Sortie 3 : un plafond (tours, prix, jetons, délai) a arrêté l'agent avant la fin.

use super::{json_line, u64_at, Acc, Adapter, BuildCtx, Event, Invocation, StopSignal};
use crate::protocol::RunStart;
use serde_json::{json, Value};

pub struct Vibe;

/// Tours maximum selon l'effort ; le plafond de prix vient du budget de la persona (`max_usd`).
pub fn max_turns(effort: &str) -> u32 {
    match effort {
        "low" => 8,
        "medium" => 20,
        _ => 40,
    }
}

/// Niveau de réflexion à imposer, ou `None` pour garder celui du modèle.
/// Banc de contrat du 2026-12-18 : `high` figure chez tous les modèles du catalogue ; `low` et `medium` non.
pub fn thinking(effort: &str) -> Option<&'static str> {
    match effort {
        "low" | "medium" => None,
        _ => Some("high"),
    }
}

/// Outils intégrés de Vibe 3.2.7 : `search_replace` est devenu `edit`, et il n'y a plus d'outil `grep` ni `ls` — l'agent
/// cherche avec `bash`, qui peut aussi écrire. Sans `bash`, une persona en lecture seule lit des fichiers mais ne cherche pas.
pub fn tools_for(access: &str) -> &'static [&'static str] {
    match access {
        "read-only" => &["read_file", "todo"],
        "docs-only" => &["read_file", "write_file", "edit", "todo"],
        _ => &["read_file", "write_file", "edit", "bash", "todo"],
    }
}

impl Adapter for Vibe {
    fn provider(&self) -> &'static str {
        "vibe"
    }
    fn default_binary(&self) -> &'static str {
        "vibe"
    }
    fn models(&self) -> Vec<String> {
        // Les modèles accessibles dépendent de l'abonnement de chaque compte : le modèle par défaut de Vibe 3.2.7,
        // mistral-large-4-0, est refusé sans abonnement supérieur. Rien n'est donc annoncé d'office : la machine déclare
        // les siens dans sa configuration (`[models] vibe = [...]`), sinon la persona garde le modèle actif de Vibe.
        vec![]
    }
    fn stop_signal(&self) -> StopSignal {
        StopSignal::Term
    }
    fn min_version(&self) -> Option<&'static str> {
        Some("3.2.7") // banc de contrat : voir docs/tests-de-contrat.md
    }
    fn upgrade_hint(&self) -> &'static str {
        "vibe --check-upgrade (ou uv tool upgrade mistral-vibe)"
    }
    fn credential_env(&self) -> &'static [&'static str] {
        &["MISTRAL_API_KEY"]
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let scratch = ctx.tmp.join(format!("stt-vibe-{}", req.run_id));
        let _ = std::fs::create_dir_all(&scratch);
        let mut inv = Invocation { program: ctx.binary.clone(), cwd: ctx.workdir.clone(), ..Default::default() };
        let a = &mut inv.args;
        // Le prompt passe par un fichier : pas de limite de longueur ni d'échappement de ligne de commande.
        let prompt_file = scratch.join("prompt.md");
        let _ = std::fs::write(&prompt_file, &req.prompt);
        a.extend(["--prompt-file".into(), prompt_file.to_string_lossy().into_owned(), "--output".into(), "streaming".into()]);
        a.extend(["--workdir".into(), ctx.workdir.to_string_lossy().into_owned(), "--trust".into()]);
        match &req.session_id {
            Some(id) => {
                a.extend(["--resume".into(), id.clone()]);
                inv.session_id = Some(id.clone());
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                a.extend(["--session-id".into(), id.clone()]);
                inv.session_id = Some(id);
                // --model et --thinking ne valent que pour une nouvelle session.
                if let Some(m) = &req.model {
                    a.extend(["--model".into(), m.clone()]);
                }
                if let Some(level) = thinking(&req.effort) {
                    a.extend(["--thinking".into(), level.into()]);
                }
            }
        }
        // Le prompt de persona est repassé à chaque tour : la configuration d'agent est envoyée à chaque démarrage de session.
        if !req.system_prompt.trim().is_empty() {
            let f = scratch.join("persona.md");
            if std::fs::write(&f, &req.system_prompt).is_ok() {
                a.extend(["--system-prompt-file".into(), f.to_string_lossy().into_owned()]);
            }
        }
        a.extend(["--max-turns".into(), max_turns(&req.effort).to_string()]);
        if let Some(usd) = req.max_usd {
            a.extend(["--max-price".into(), format!("{usd}")]);
        }
        // Sans --auto-approve, tout appel d'outil soumis à approbation est refusé en headless ; la liste d'outils borne l'accès.
        a.push("--auto-approve".into());
        for t in tools_for(&req.access) {
            a.extend(["--enabled-tools".into(), (*t).into()]);
        }
        let out = scratch.join("out");
        a.extend(["--output-dir".into(), out.to_string_lossy().into_owned()]);
        inv.artifacts.push(out.join("export.json"));
        inv.temp_files.push(scratch);
        inv
    }

    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event> {
        let Some(v) = json_line(line) else { return vec![("raw", json!(line))] };
        if let Some(id) = v.get("sessionId").and_then(Value::as_str) {
            acc.session_id = Some(id.to_string());
        }
        // Brouillon abandonné (réponse coupée puis redemandée) : ignoré.
        if v.pointer("/outcome/type").and_then(Value::as_str) == Some("discarded") {
            return vec![];
        }
        match v.get("type").and_then(Value::as_str) {
            Some("message") if v.get("role").and_then(Value::as_str) == Some("assistant") => {
                let text = blocks_text(&v);
                if text.trim().is_empty() {
                    return vec![];
                }
                // Le texte final est le dernier message de l'assistant, comme dans la sortie `text` de Vibe.
                acc.final_text = Some(text.clone());
                if !acc.text.is_empty() {
                    acc.text.push_str("\n\n");
                }
                acc.text.push_str(&text);
                vec![("text", json!(text))]
            }
            Some("effect") => vec![(
                "tool",
                json!({
                    "name": v.pointer("/detail/toolName").or_else(|| v.get("title")),
                    "status": v.pointer("/state/status"),
                    "error": v.pointer("/state/error"),
                }),
            )],
            Some("reasoning") => vec![("status", json!({"stage": "reasoning"}))],
            _ => vec![],
        }
    }

    fn finish(&self, inv: &Invocation, exit_code: Option<i32>, acc: &mut Acc) {
        let Some(path) = inv.artifacts.first() else { return };
        let Ok(text) = std::fs::read_to_string(path) else { return };
        let Ok(export) = serde_json::from_str::<Value>(&text) else { return };
        apply_export(&export, exit_code, acc);
    }
}

/// Lit `export.json` : usage de l'exécution (session principale + sous-agents), coût, issue.
pub fn apply_export(export: &Value, exit_code: Option<i32>, acc: &mut Acc) {
    if let Some(id) = export.get("session_id").and_then(Value::as_str) {
        acc.session_id = Some(id.to_string());
    }
    let mut add = |u: &Value| {
        acc.usage.input += u64_at(u, "input_tokens");
        acc.usage.cached_input += u64_at(u, "cached_input_tokens");
        acc.usage.output += u64_at(u, "output_tokens");
    };
    if let Some(u) = export.get("usage").filter(|u| u.is_object()) {
        add(u);
    }
    let mut cost = export.get("cost_usd").and_then(Value::as_f64);
    for s in export.get("subagents").and_then(Value::as_array).into_iter().flatten() {
        if let Some(u) = s.get("usage").filter(|u| u.is_object()) {
            add(u);
        }
        if let Some(c) = s.get("cost_usd").and_then(Value::as_f64) {
            cost = Some(cost.unwrap_or(0.0) + c);
        }
    }
    acc.cost_usd = cost;
    for w in export.get("warnings").and_then(Value::as_array).into_iter().flatten() {
        if let Some(m) = w.get("message").and_then(Value::as_str) {
            acc.warnings.push(m.to_string());
        }
    }
    acc.usage_cumulative = false; // « Usage, cost and steps count this run only, also on a resumed session »

    let outcome = export.get("outcome").and_then(Value::as_str).unwrap_or("unknown");
    let message = export.pointer("/error/message").and_then(Value::as_str);
    acc.error = match (outcome, exit_code) {
        ("finished", _) | (_, Some(0)) => None,
        // Arrêt demandé par le runner : traité comme une annulation, pas comme une erreur.
        ("terminated", _) => None,
        ("turn_limit", _) => Some("Arrêt : plafond de tours atteint avant la fin.".into()),
        ("price_limit", _) => Some("Arrêt : plafond de prix atteint avant la fin.".into()),
        ("token_limit", _) => Some("Arrêt : plafond de jetons atteint avant la fin.".into()),
        ("deadline", _) => Some("Arrêt : délai dépassé.".into()),
        ("length", _) => Some("Arrêt : limite de contexte ou de sortie du modèle atteinte.".into()),
        ("refusal", _) => Some("Le modèle a refusé de répondre.".into()),
        (o, _) => Some(match message {
            Some(m) => format!("{m} ({o})"),
            None => format!("Mistral Vibe s'est arrêté : {o}"),
        }),
    };
}

fn blocks_text(v: &Value) -> String {
    match v.get("content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n\n"),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::{test_ctx, test_req};
    use super::*;

    fn arg_after<'a>(inv: &'a Invocation, flag: &str) -> Option<&'a str> {
        inv.args.iter().position(|a| a == flag).map(|i| inv.args[i + 1].as_str())
    }

    #[test]
    fn first_turn_picks_session_model_and_thinking() {
        let mut req = test_req("vibe");
        req.effort = "max".into();
        let inv = Vibe.build(&req, &test_ctx());
        assert_eq!(arg_after(&inv, "--session-id"), inv.session_id.as_deref());
        assert_eq!(arg_after(&inv, "--model"), Some("m1"));
        assert_eq!(arg_after(&inv, "--thinking"), Some("high"));
        let prompt = std::fs::read_to_string(arg_after(&inv, "--prompt-file").unwrap()).unwrap();
        assert_eq!(prompt, "fais le test");
        assert!(inv.args.contains(&"--trust".to_string()) && inv.args.contains(&"--system-prompt-file".to_string()));
        assert!(inv.artifacts[0].ends_with("out/export.json"));
        let _ = std::fs::remove_dir_all(&inv.temp_files[0]);
    }

    #[test]
    fn low_effort_keeps_model_thinking() {
        let mut req = test_req("vibe");
        req.effort = "low".into();
        let inv = Vibe.build(&req, &test_ctx());
        assert!(!inv.args.contains(&"--thinking".to_string()));
        let _ = std::fs::remove_dir_all(&inv.temp_files[0]);
    }

    #[test]
    fn resume_skips_new_session_options() {
        let mut req = test_req("vibe");
        req.session_id = Some("v1".into());
        let inv = Vibe.build(&req, &test_ctx());
        assert_eq!(arg_after(&inv, "--resume"), Some("v1"));
        for f in ["--session-id", "--model", "--thinking"] {
            assert!(!inv.args.contains(&f.to_string()), "{f} interdit à la reprise");
        }
        let _ = std::fs::remove_dir_all(&inv.temp_files[0]);
    }

    #[test]
    fn read_only_has_no_write_tool() {
        let mut req = test_req("vibe");
        req.access = "read-only".into();
        let inv = Vibe.build(&req, &test_ctx());
        for t in ["bash", "write_file", "edit", "grep"] {
            assert!(!inv.args.contains(&t.to_string()));
        }
        assert_eq!(arg_after(&inv, "--max-price"), Some("2"));
        let _ = std::fs::remove_dir_all(&inv.temp_files[0]);
    }

    #[test]
    fn parses_entries_and_ignores_user_and_drafts() {
        let mut acc = Acc::default();
        let user = r#"{"id":"m0","sessionId":"s9","type":"message","role":"user","content":[{"type":"text","text":"question"}],"generationStatus":"completed"}"#;
        assert!(Vibe.parse_line(user, &mut acc).is_empty());
        let draft = r#"{"id":"m1","sessionId":"s9","type":"message","role":"assistant","content":[{"type":"text","text":"coupé"}],"outcome":{"type":"discarded","cause":"length"}}"#;
        assert!(Vibe.parse_line(draft, &mut acc).is_empty());
        let tool = r#"{"id":"e1","sessionId":"s9","type":"effect","detail":{"toolName":"read_file"},"state":{"status":"completed"}}"#;
        assert_eq!(Vibe.parse_line(tool, &mut acc)[0].0, "tool");
        let answer = r#"{"id":"m2","sessionId":"s9","type":"message","role":"assistant","content":[{"type":"text","text":"Bonjour"},{"type":"text","text":"Fin"}]}"#;
        Vibe.parse_line(answer, &mut acc);
        assert_eq!((acc.session_id.as_deref(), acc.final_text.as_deref()), (Some("s9"), Some("Bonjour\n\nFin")));
    }

    #[test]
    fn export_gives_usage_cost_and_outcome() {
        let mut acc = Acc::default();
        let export = json!({"outcome":"price_limit","session_id":"s9","usage":{"input_tokens":100,"output_tokens":20,"cached_input_tokens":40,"total_tokens":120},"cost_usd":0.5,
            "subagents":[{"usage":{"input_tokens":10,"output_tokens":5,"cached_input_tokens":0,"total_tokens":15},"cost_usd":0.1}]});
        apply_export(&export, Some(3), &mut acc);
        assert_eq!((acc.usage.input, acc.usage.cached_input, acc.usage.output), (110, 40, 25));
        assert!((acc.cost_usd.unwrap() - 0.6).abs() < 1e-9);
        assert!(acc.error.unwrap().contains("plafond de prix"));
        let mut ok = Acc::default();
        apply_export(&json!({"outcome":"finished","usage":null}), Some(0), &mut ok);
        assert!(ok.error.is_none());
    }
}
