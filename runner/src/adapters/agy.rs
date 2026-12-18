//! Antigravity : `agy -p <prompt> --output-format stream-json`. Aucun drapeau de prompt système : préambule au premier tour.

use super::{json_line, u64_at, with_preamble, Acc, Adapter, BuildCtx, Event, Invocation};
use crate::protocol::RunStart;
use serde_json::json;

pub struct Agy;

impl Adapter for Agy {
    fn provider(&self) -> &'static str {
        "agy"
    }
    fn credential_env(&self) -> &'static [&'static str] {
        &["GEMINI_API_KEY", "GOOGLE_API_KEY"]
    }
    fn default_binary(&self) -> &'static str {
        "agy"
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let mut inv = Invocation { program: ctx.binary.clone(), cwd: ctx.workdir.clone(), session_id: req.session_id.clone(), ..Default::default() };
        let a = &mut inv.args;
        a.extend(["-p".into(), with_preamble(req), "--output-format".into(), "stream-json".into()]);
        if let Some(m) = &req.model {
            a.extend(["--model".into(), m.clone()]);
        }
        a.extend(["--effort".into(), req.effort.clone()]);
        if let Some(id) = &req.session_id {
            a.extend(["--conversation".into(), id.clone()]);
        }
        // Le bac à sable est actif dans tous les accès ; le runner borne en plus le répertoire de travail.
        a.push("--sandbox".into());
        inv
    }

    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event> {
        let Some(v) = json_line(line) else { return vec![("raw", json!(line))] };
        let mut out: Vec<Event> = vec![];
        match v.get("type").and_then(|t| t.as_str()) {
            Some("assistant") | Some("message") => {
                if let Some(t) = v.get("text").or_else(|| v.get("content")).and_then(|x| x.as_str()) {
                    acc.text.push_str(t);
                    out.push(("text", json!(t)));
                }
            }
            Some("tool_call") | Some("tool_use") => out.push(("tool", v.clone())),
            Some("result") => {
                acc.session_id = v.get("conversation_id").and_then(|x| x.as_str()).map(String::from).or(acc.session_id.take());
                acc.final_text = v.get("result").and_then(|x| x.as_str()).map(String::from);
                if let Some(u) = v.get("usage") {
                    let cache = u64_at(u, "cache_read_tokens");
                    acc.usage.input = u64_at(u, "input_tokens");
                    acc.usage.cached_input = cache;
                    acc.usage.output = u64_at(u, "output_tokens");
                    acc.usage.reasoning = u64_at(u, "thinking_tokens");
                }
                // Non vérifié (CLI absent du banc) : hypothèse prudente « par exécution », au pire on surcompte.
                acc.usage_cumulative = false;
                if v.get("is_error").and_then(|x| x.as_bool()).unwrap_or(false) {
                    acc.error = Some(acc.final_text.clone().unwrap_or_else(|| "Antigravity a signalé une erreur.".into()));
                }
            }
            _ => {}
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::super::{test_ctx, test_req};
    use super::*;

    #[test]
    fn builds_with_conversation_and_sandbox() {
        let mut req = test_req("agy");
        req.session_id = Some("c1".into());
        let inv = Agy.build(&req, &test_ctx());
        assert!(inv.args.windows(2).any(|w| w == ["--conversation", "c1"]));
        assert!(inv.args.contains(&"--sandbox".to_string()));
        assert_eq!(inv.args[1], "fais le test");
    }

    #[test]
    fn parses_result() {
        let mut acc = Acc::default();
        Agy.parse_line(r#"{"type":"result","result":"ok","conversation_id":"c7","usage":{"input_tokens":9,"output_tokens":4,"thinking_tokens":2,"cache_read_tokens":3}}"#, &mut acc);
        assert_eq!(acc.session_id.as_deref(), Some("c7"));
        assert_eq!((acc.usage.input, acc.usage.cached_input, acc.usage.reasoning), (9, 3, 2));
        assert!(!acc.usage_cumulative);
    }
}
