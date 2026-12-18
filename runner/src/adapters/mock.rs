//! Adaptateur factice pour les tests de bout en bout : il lance `sh -c` et imite un flux d'agent, sans aucun CLI installé.

use super::{json_line, Acc, Adapter, BuildCtx, Event, Invocation};
use crate::protocol::RunStart;
use serde_json::json;

pub struct Mock;

impl Adapter for Mock {
    fn provider(&self) -> &'static str {
        "ollama"
    }
    fn default_binary(&self) -> &'static str {
        "mock"
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let session = req.session_id.clone().unwrap_or_else(|| format!("mock-{}", req.run_id));
        let script = format!(
            r#"echo '{{"type":"started","session_id":"{session}"}}'; sleep 0.1; echo '{{"type":"text","text":"Réponse simulée de {persona}."}}'; echo '{{"type":"done","input":120,"output":30}}'"#,
            persona = req.persona_id.replace('\'', "")
        );
        Invocation { program: "sh".into(), args: vec!["-c".into(), script], cwd: ctx.workdir.clone(), session_id: Some(session), ..Default::default() }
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
            Some("done") => {
                acc.usage.input = v.get("input").and_then(|x| x.as_u64()).unwrap_or(0);
                acc.usage.output = v.get("output").and_then(|x| x.as_u64()).unwrap_or(0);
                vec![]
            }
            _ => vec![],
        }
    }
}
