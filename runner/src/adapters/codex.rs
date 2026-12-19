//! Codex (contrat relevé sur la 0.179, source `openai/codex`, `codex-rs/exec/src/exec_events.rs`) : `codex exec --json`.
//! Les options se placent avant `resume`. `--skip-git-repo-check` : le répertoire de travail n'est pas toujours un dépôt git.
//! Usage : `turn.completed` porte le delta du total du fil vu par ce processus ; à la reprise, le total restauré depuis le
//! journal y entre aussi, donc l'usage d'un tour repris est cumulatif (à confirmer par le scénario « reprise » du contrat).

use super::{cli_schema, json_line, json_object_in, u64_at, with_preamble, Acc, Adapter, BuildCtx, Event, Invocation};
use crate::protocol::RunStart;
use serde_json::json;

pub struct Codex;

impl Adapter for Codex {
    fn provider(&self) -> &'static str {
        "codex"
    }
    fn min_version(&self) -> Option<&'static str> {
        Some("0.179.0") // banc de contrat : voir docs/tests-de-contrat.md
    }
    fn upgrade_hint(&self) -> &'static str {
        "npm install -g @openai/codex"
    }
    fn credential_env(&self) -> &'static [&'static str] {
        &["CODEX_API_KEY", "OPENAI_API_KEY"]
    }
    fn structured_output(&self) -> bool {
        true
    }
    fn default_binary(&self) -> &'static str {
        "codex"
    }

    fn finish(&self, inv: &Invocation, exit_code: Option<i32>, acc: &mut Acc) {
        if exit_code != Some(0) && acc.error.is_none() {
            acc.error = acc.warnings.last().cloned();
        }
        // Avec `--output-schema`, la réponse finale est l'objet JSON lui-même.
        if inv.structured && acc.error.is_none() {
            acc.structured = acc.final_text.as_deref().and_then(json_object_in);
        }
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let mut inv = Invocation { program: ctx.binary.clone(), cwd: ctx.workdir.clone(), session_id: req.session_id.clone(), ..Default::default() };
        let a = &mut inv.args;
        a.extend(["exec", "--json"].map(String::from));
        let sandbox = if req.access == "read-only" { "read-only" } else { "workspace-write" };
        a.extend(["-C".into(), ctx.workdir.to_string_lossy().into_owned(), "--sandbox".into(), sandbox.into(), "--skip-git-repo-check".into()]);
        if let Some(m) = &req.model {
            a.extend(["-m".into(), m.clone()]);
        }
        // Codex plafonne l'effort à xhigh.
        let effort = if req.effort == "max" { "xhigh" } else { req.effort.as_str() };
        a.extend(["-c".into(), format!("model_reasoning_effort={effort}")]);
        // Sortie structurée : schéma en fichier, en mode strict (toutes les propriétés requises, absences à null).
        if let Some(schema) = &req.output_schema {
            let f = ctx.tmp.join(format!("stt-schema-{}.json", req.run_id));
            if std::fs::write(&f, cli_schema(schema).to_string()).is_ok() {
                a.extend(["--output-schema".into(), f.to_string_lossy().into_owned()]);
                inv.temp_files.push(f);
                inv.structured = true;
            }
        }
        if let Some(id) = &req.session_id {
            a.extend(["resume".into(), id.clone()]);
        }
        // « - » : Codex lit le prompt sur l'entrée standard (préambule de persona compris).
        a.push("-".into());
        inv.stdin = Some(with_preamble(req));
        inv
    }

    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event> {
        let Some(v) = json_line(line) else { return vec![("raw", json!(line))] };
        let mut out: Vec<Event> = vec![];
        match v.get("type").and_then(|t| t.as_str()) {
            Some("thread.started") => {
                acc.session_id = v.get("thread_id").and_then(|x| x.as_str()).map(String::from);
                out.push(("status", json!({"stage": "init"})));
            }
            Some("item.completed") => {
                let item = v.get("item").cloned().unwrap_or_default();
                match item.get("type").and_then(|t| t.as_str()) {
                    Some("agent_message") => {
                        let t = item.get("text").and_then(|x| x.as_str()).unwrap_or("");
                        if !acc.text.is_empty() {
                            acc.text.push_str("\n\n");
                        }
                        acc.text.push_str(t);
                        // La réponse finale est la dernière hors commentaire de progression.
                        if item.get("phase").and_then(|x| x.as_str()) != Some("commentary") {
                            acc.final_text = Some(t.to_string());
                        }
                        out.push(("text", json!(t)));
                    }
                    Some("error") => {
                        out.push(("status", json!({"stage": "warning", "message": item.get("message")})));
                    }
                    Some("command_execution") | Some("file_change") | Some("mcp_tool_call") => out.push(("tool", item)),
                    _ => {}
                }
            }
            Some("turn.completed") => {
                acc.usage_cumulative = true;
                if let Some(u) = v.get("usage") {
                    // Chez OpenAI, le cache et le raisonnement sont déjà inclus dans l'entrée et la sortie, et l'usage est celui du tour.
                    acc.usage.input += u64_at(u, "input_tokens");
                    acc.usage.cached_input += u64_at(u, "cached_input_tokens");
                    acc.usage.cache_write += u64_at(u, "cache_write_input_tokens");
                    acc.usage.output += u64_at(u, "output_tokens");
                    acc.usage.reasoning += u64_at(u, "reasoning_output_tokens");
                }
            }
            Some("turn.failed") => {
                acc.error = Some(v.pointer("/error/message").and_then(|x| x.as_str()).unwrap_or("Codex a signalé une erreur.").to_string());
            }
            // Un événement « error » n'est pas toujours fatal : Codex en émet pendant qu'il se reconnecte.
            // Il n'explique l'échec que si le processus finit mal (voir `finish`).
            Some("error") => {
                let m = v.get("message").and_then(|x| x.as_str()).unwrap_or("").to_string();
                out.push(("status", json!({"stage": "warning", "message": m})));
                acc.warnings.push(m);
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
    fn structured_output_schema_file_before_resume_and_final_message_parsed() {
        let mut r = test_req("codex");
        r.session_id = Some("th1".into());
        r.output_schema = Some(json!({"$id": "x", "type": "object"}));
        let inv = Codex.build(&r, &test_ctx());
        let i = inv.args.iter().position(|a| a == "--output-schema").expect("--output-schema");
        let resume = inv.args.iter().position(|a| a == "resume").unwrap();
        assert!(i < resume);
        let written: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&inv.args[i + 1]).unwrap()).unwrap();
        assert_eq!(written, json!({"type": "object"}));
        let mut acc = Acc::default();
        Codex.parse_line(r#"{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"{\"a\": 1}"}}"#, &mut acc);
        Codex.finish(&inv, Some(0), &mut acc);
        assert_eq!(acc.structured, Some(json!({"a": 1})));
        for f in &inv.temp_files {
            let _ = std::fs::remove_file(f);
        }
    }

    #[test]
    fn options_go_before_resume_and_effort_is_capped() {
        let mut req = test_req("codex");
        req.effort = "max".into();
        req.session_id = Some("th-1".into());
        let inv = Codex.build(&req, &test_ctx());
        let resume = inv.args.iter().position(|a| a == "resume").unwrap();
        let sandbox = inv.args.iter().position(|a| a == "--sandbox").unwrap();
        assert!(sandbox < resume);
        assert!(inv.args.contains(&"--skip-git-repo-check".to_string()));
        assert!(inv.args.contains(&"model_reasoning_effort=xhigh".to_string()));
        // Au tour suivant, le prompt de persona n'est pas répété ; le prompt passe par l'entrée standard.
        assert_eq!(inv.args.last().unwrap(), "-");
        assert_eq!(inv.stdin.as_deref(), Some("fais le test"));
    }

    #[test]
    fn reconnect_errors_are_not_fatal() {
        let mut acc = Acc::default();
        Codex.parse_line(r#"{"type":"error","message":"Reconnecting... waiting for network"}"#, &mut acc);
        Codex.parse_line(r#"{"type":"item.completed","item":{"type":"agent_message","text":"Fait."}}"#, &mut acc);
        Codex.finish(&Invocation::default(), Some(0), &mut acc);
        assert!(acc.error.is_none());
        let mut ko = Acc::default();
        Codex.parse_line(r#"{"type":"error","message":"Connexion impossible"}"#, &mut ko);
        Codex.finish(&Invocation::default(), Some(1), &mut ko);
        assert_eq!(ko.error.as_deref(), Some("Connexion impossible"));
    }

    #[test]
    fn first_turn_carries_persona_preamble() {
        let inv = Codex.build(&test_req("codex"), &test_ctx());
        assert!(inv.stdin.as_deref().unwrap().starts_with("SYS"));
    }

    #[test]
    fn parses_thread_message_and_usage() {
        let mut acc = Acc::default();
        Codex.parse_line(r#"{"type":"thread.started","thread_id":"t9"}"#, &mut acc);
        Codex.parse_line(r#"{"type":"item.completed","item":{"type":"agent_message","text":"Fait."}}"#, &mut acc);
        Codex.parse_line(r#"{"type":"turn.completed","usage":{"input_tokens":50,"cached_input_tokens":20,"output_tokens":9,"reasoning_output_tokens":3}}"#, &mut acc);
        assert_eq!(acc.session_id.as_deref(), Some("t9"));
        assert_eq!(acc.text, "Fait.");
        assert_eq!((acc.usage.input, acc.usage.cached_input, acc.usage.output, acc.usage.reasoning), (50, 20, 9, 3));
        assert!(acc.usage_cumulative);
    }
}
