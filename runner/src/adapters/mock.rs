//! Adaptateur factice pour les tests de bout en bout : il lance `sh -c` et imite un flux d'agent, sans aucun CLI installé.
//!
//! Pour les tests du travail planifié, il suit aussi le schéma de sortie qu'on lui passe, comme Claude Code ou Codex :
//! - réponse de la cheffe de projet : `{reply, plan}`, avec le plan donné dans le prompt par une ligne `MOCK-PLAN: {…}` ;
//! - rapport de fin de tâche : rapport minimal « done » pour le `task_id « … »` du prompt.
//!
//! Dans un worktree en mode branche, une persona qui écrit y laisse un fichier, sous le premier dossier de son périmètre.

use super::{json_line, Acc, Adapter, BuildCtx, Event, Invocation};
use crate::protocol::RunStart;
use serde_json::{json, Value};

pub struct Mock;

/// Sortie structurée que le factice rend pour ce schéma, s'il le reconnaît.
fn structured_for(req: &RunStart) -> Option<Value> {
    let title = req.output_schema.as_ref()?.get("title")?.as_str()?.to_string();
    match title.as_str() {
        "Réponse de la cheffe de projet" => {
            let plan = req.prompt.lines().find_map(|l| l.trim().strip_prefix("MOCK-PLAN:")).and_then(|j| serde_json::from_str::<Value>(j.trim()).ok());
            Some(json!({ "reply": if plan.is_some() { "Plan proposé." } else { "Réponse simulée de la cheffe de projet." }, "plan": plan }))
        }
        "Rapport de fin de tâche" => {
            let id = req.prompt.split("task_id « ").nth(1)?.split(" »").next()?.to_string();
            Some(json!({
                "task_id": id, "status": "done", "summary": "Fait par le runner factice.", "files_changed": [], "tests": [],
                "decisions": [], "open_questions": [], "handoffs": [], "next_steps": [], "review": null
            }))
        }
        _ => None,
    }
}

impl Adapter for Mock {
    fn provider(&self) -> &'static str {
        "ollama"
    }
    fn default_binary(&self) -> &'static str {
        "mock"
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let session = req.session_id.clone().unwrap_or_else(|| format!("mock-{}", req.run_id));
        let mut env = vec![];
        let mut script = format!(
            r#"echo '{{"type":"started","session_id":"{session}"}}'; sleep 0.1; echo '{{"type":"text","text":"Réponse simulée de {persona}."}}'; "#,
            persona = req.persona_id.replace('\'', "")
        );
        if let Some(v) = structured_for(req) {
            // Par l'environnement : aucun échappement à gérer dans le script.
            env.push(("STT_MOCK_STRUCTURED".to_string(), json!({"type": "structured", "value": v}).to_string()));
            script.push_str(r#"printf '%s\n' "$STT_MOCK_STRUCTURED"; "#);
        }
        if req.access == "write" && req.workspace.as_ref().is_some_and(|w| w.mode == "branch") {
            let dir = req.paths.first().map(|p| p.trim_end_matches('/').to_string()).filter(|p| !p.is_empty() && !p.contains("..")).unwrap_or_else(|| ".".into());
            env.push(("STT_MOCK_DIR".to_string(), dir));
            env.push(("STT_MOCK_FILE".to_string(), format!("mock-{}.txt", &req.run_id.chars().filter(|c| c.is_ascii_alphanumeric()).take(12).collect::<String>())));
            script.push_str(r#"mkdir -p "$STT_MOCK_DIR" && printf 'Écrit par le runner factice.\n' > "$STT_MOCK_DIR/$STT_MOCK_FILE"; "#);
        }
        script.push_str(r#"echo '{"type":"done","input":120,"output":30}'"#);
        Invocation { program: "sh".into(), args: vec!["-c".into(), script], env, cwd: ctx.workdir.clone(), session_id: Some(session), ..Default::default() }
    }

    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event> {
        let Some(v) = json_line(line) else { return vec![("raw", json!(line))] };
        match v.get("type").and_then(|t| t.as_str()) {
            Some("started") => {
                acc.session_id = v.get("session_id").and_then(|x| x.as_str()).map(String::from);
                vec![("status", json!({"stage": "init"}))]
            }
            Some("text") => {
                let t = v.get("text").and_then(|x| x.as_str()).unwrap_or("");
                acc.text.push_str(t);
                vec![("text", json!(t))]
            }
            Some("structured") => {
                acc.structured = v.get("value").cloned();
                vec![]
            }
            Some("done") => {
                acc.usage.input = v.get("input").and_then(|x| x.as_u64()).unwrap_or(0);
                acc.usage.output = v.get("output").and_then(|x| x.as_u64()).unwrap_or(0);
                vec![]
            }
            _ => vec![],
        }
    }
}
