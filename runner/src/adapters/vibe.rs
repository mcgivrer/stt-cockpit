//! Mistral Vibe : `vibe --prompt … --output streaming`. Pas de niveau d'effort : il devient un plafond de tours et de prix.
//! Pas de drapeau de prompt système : préambule au premier tour. En headless, `--auto-approve` est obligatoire, d'où la liste d'outils
//! restreinte selon l'accès. Le format exact du flux (session, usage) est à fixer par les tests de contrat : l'analyse est tolérante.

use super::{json_line, u64_at, with_preamble, Acc, Adapter, BuildCtx, Event, Invocation};
use crate::protocol::RunStart;
use serde_json::json;

pub struct Vibe;

/// (tours max, prix max en USD) selon l'effort ; valeurs de `providers.yaml`.
pub fn budget(effort: &str) -> (u32, f64) {
    match effort {
        "low" => (8, 0.5),
        "medium" => (20, 1.5),
        _ => (40, 4.0),
    }
}

pub fn tools_for(access: &str) -> &'static [&'static str] {
    match access {
        "read-only" => &["read_file", "grep", "ls"],
        "docs-only" => &["read_file", "grep", "ls", "write_file", "search_replace"],
        _ => &["read_file", "grep", "ls", "write_file", "search_replace", "bash"],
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
        vec!["devstral-2".into(), "devstral-small-2".into()]
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let mut inv = Invocation { program: ctx.binary.clone(), cwd: ctx.workdir.clone(), session_id: req.session_id.clone(), ..Default::default() };
        let a = &mut inv.args;
        a.extend(["--prompt".into(), with_preamble(req), "--output".into(), "streaming".into(), "--workdir".into(), ctx.workdir.to_string_lossy().into_owned()]);
        if let Some(m) = &req.model {
            a.extend(["--model".into(), m.clone()]);
        }
        if let Some(id) = &req.session_id {
            a.extend(["--resume".into(), id.clone()]);
        }
        let (turns, mut usd) = budget(&req.effort);
        if let Some(cap) = req.max_usd {
            usd = usd.min(cap);
        }
        a.extend(["--max-turns".into(), turns.to_string(), "--max-price".into(), format!("{usd}")]);
        a.push("--auto-approve".into());
        for t in tools_for(&req.access) {
            a.extend(["--enabled-tools".into(), (*t).into()]);
        }
        inv
    }

    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event> {
        let Some(v) = json_line(line) else { return vec![("raw", json!(line))] };
        let mut out: Vec<Event> = vec![];
        if let Some(id) = v.get("session_id").and_then(|x| x.as_str()) {
            acc.session_id = Some(id.to_string());
        }
        if let Some(u) = v.get("usage") {
            acc.usage.input = u64_at(u, "prompt_tokens").max(u64_at(u, "input_tokens"));
            acc.usage.output = u64_at(u, "completion_tokens").max(u64_at(u, "output_tokens"));
        }
        if let Some(c) = v.get("cost").or_else(|| v.get("price")).and_then(|x| x.as_f64()) {
            acc.cost_usd = Some(c);
        }
        match v.get("role").or_else(|| v.get("type")).and_then(|x| x.as_str()) {
            Some("assistant") | Some("message") => {
                if let Some(t) = v.get("content").and_then(|x| x.as_str()).filter(|t| !t.is_empty()) {
                    acc.text.push_str(t);
                    out.push(("text", json!(t)));
                }
                if let Some(calls) = v.get("tool_calls").and_then(|x| x.as_array()) {
                    for c in calls {
                        out.push(("tool", c.clone()));
                    }
                }
            }
            Some("tool") | Some("tool_call") => out.push(("tool", v.clone())),
            Some("error") => acc.error = Some(v.get("message").and_then(|x| x.as_str()).unwrap_or("Mistral Vibe a signalé une erreur.").to_string()),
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
    fn effort_becomes_budget() {
        assert_eq!(budget("low"), (8, 0.5));
        assert_eq!(budget("max"), (40, 4.0));
    }

    #[test]
    fn read_only_has_no_write_or_bash_and_cap_applies() {
        let mut req = test_req("vibe");
        req.access = "read-only".into();
        req.max_usd = Some(1.0);
        let inv = Vibe.build(&req, &test_ctx());
        assert!(inv.args.contains(&"--auto-approve".to_string()));
        assert!(!inv.args.contains(&"bash".to_string()) && !inv.args.contains(&"write_file".to_string()));
        assert!(inv.args.windows(2).any(|w| w == ["--max-price", "1"]));
        assert!(inv.args.windows(2).any(|w| w == ["--max-turns", "40"]));
    }

    #[test]
    fn write_enables_bash_and_resume() {
        let mut req = test_req("vibe");
        req.session_id = Some("v1".into());
        let inv = Vibe.build(&req, &test_ctx());
        assert!(inv.args.contains(&"bash".to_string()));
        assert!(inv.args.windows(2).any(|w| w == ["--resume", "v1"]));
        assert!(inv.args.windows(2).any(|w| w == ["--prompt", "fais le test"]));
    }

    #[test]
    fn parsing_is_tolerant() {
        let mut acc = Acc::default();
        assert_eq!(Vibe.parse_line("pas du json", &mut acc).len(), 1);
        Vibe.parse_line(r#"{"role":"assistant","content":"Salut","session_id":"s3","usage":{"prompt_tokens":12,"completion_tokens":5}}"#, &mut acc);
        assert_eq!((acc.text.as_str(), acc.session_id.as_deref(), acc.usage.input), ("Salut", Some("s3"), 12));
    }
}
