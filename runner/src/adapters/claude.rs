//! Claude Code (contrat relevé sur la 2.1.353) : `claude -p --output-format stream-json --verbose`.
//! Le runner choisit l'UUID de session au premier tour (`--session-id`) et reprend avec `--resume`.
//! Le prompt système est enregistré au premier tour et réutilisé tel quel aux reprises (`--system-prompt-snapshot`, actif par défaut).
//! Sans identifiants, le CLI sort avec le code 0 et un `result` en `is_error: true` (`api_error: "no_credential"`).

use super::{cli_schema, json_line, u64_at, Acc, Adapter, BuildCtx, Event, Invocation};
use crate::protocol::RunStart;
use serde_json::json;

pub struct Claude;

/// Commandes git en lecture permises à une persona en lecture seule (règles de permission de Claude Code).
pub const GIT_READ: [&str; 14] = [
    "Bash(git status *)",
    "Bash(git log *)",
    "Bash(git diff *)",
    "Bash(git show *)",
    "Bash(git ls-files *)",
    "Bash(git blame *)",
    "Bash(git rev-parse *)",
    "Bash(git rev-list *)",
    "Bash(git merge-base *)",
    "Bash(git shortlog *)",
    "Bash(git branch -a *)",
    "Bash(git branch -r *)",
    "Bash(git branch --list *)",
    "Bash(git worktree list *)",
];

impl Adapter for Claude {
    fn provider(&self) -> &'static str {
        "claude"
    }
    fn min_version(&self) -> Option<&'static str> {
        Some("2.1.346") // banc de contrat : voir docs/tests-de-contrat.md
    }
    fn upgrade_hint(&self) -> &'static str {
        "claude update"
    }
    fn credential_env(&self) -> &'static [&'static str] {
        &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]
    }
    fn structured_output(&self) -> bool {
        true
    }
    fn default_binary(&self) -> &'static str {
        "claude"
    }
    fn models(&self) -> Vec<String> {
        vec!["opus".into(), "sonnet".into(), "haiku".into()]
    }

    fn build(&self, req: &RunStart, ctx: &BuildCtx) -> Invocation {
        let mut inv = Invocation { program: ctx.binary.clone(), cwd: ctx.workdir.clone(), ..Default::default() };
        let a = &mut inv.args;
        a.extend(["-p", "--output-format", "stream-json", "--verbose"].map(String::from));
        match &req.session_id {
            Some(id) => {
                a.extend(["--resume".into(), id.clone()]);
                inv.session_id = Some(id.clone());
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                a.extend(["--session-id".into(), id.clone()]);
                inv.session_id = Some(id);
                // Claude enregistre ce prompt au premier tour : une nouvelle version de fiche ouvre donc une nouvelle session.
                if !req.system_prompt.trim().is_empty() {
                    let f = ctx.tmp.join(format!("stt-prompt-{}.md", req.run_id));
                    if std::fs::write(&f, &req.system_prompt).is_ok() {
                        a.extend(["--append-system-prompt-file".into(), f.to_string_lossy().into_owned()]);
                        inv.temp_files.push(f);
                    }
                }
            }
        }
        if let Some(m) = &req.model {
            a.extend(["--model".into(), m.clone()]);
        }
        a.extend(["--effort".into(), req.effort.clone()]);
        if let Some(usd) = req.max_usd {
            a.extend(["--max-budget-usd".into(), format!("{usd}")]);
        }
        // Sortie structurée : le schéma passe en ligne, la réponse arrive dans `structured_output` du `result`.
        if let Some(schema) = &req.output_schema {
            a.extend(["--json-schema".into(), cli_schema(schema).to_string()]);
            inv.structured = true;
        }
        match req.access.as_str() {
            "read-only" => {
                // En `dontAsk`, toute commande shell non pré-autorisée est refusée : git en lecture l'est ici, pour que la
                // persona voie l'état réel des branches et de la branche principale (sa copie est un worktree, dont le
                // dépôt vit hors de son dossier : les commandes git n'y sont pas tenues pour sûres d'office).
                a.push("--allowedTools".into());
                a.extend(GIT_READ.iter().map(|r| r.to_string()));
                a.extend(["--disallowedTools", "Edit,Write,NotebookEdit", "--permission-mode", "dontAsk"].map(String::from));
            }
            _ => a.extend(["--permission-mode", "acceptEdits"].map(String::from)),
        }
        // Sans argument de prompt, `claude -p` lit le prompt sur l'entrée standard.
        inv.stdin = Some(req.prompt.clone());
        inv
    }

    fn parse_line(&self, line: &str, acc: &mut Acc) -> Vec<Event> {
        let Some(v) = json_line(line) else { return vec![("raw", json!(line))] };
        let mut out: Vec<Event> = vec![];
        match v.get("type").and_then(|t| t.as_str()) {
            Some("system") => {
                if let Some(id) = v.get("session_id").and_then(|x| x.as_str()) {
                    acc.session_id = Some(id.to_string());
                }
                out.push(("status", json!({"stage": "init", "model": v.get("model")})));
            }
            Some("assistant") => {
                if let Some(blocks) = v.pointer("/message/content").and_then(|c| c.as_array()) {
                    for b in blocks {
                        match b.get("type").and_then(|t| t.as_str()) {
                            Some("text") => {
                                let t = b.get("text").and_then(|x| x.as_str()).unwrap_or("");
                                acc.text.push_str(t);
                                out.push(("text", json!(t)));
                            }
                            Some("tool_use") => out.push(("tool", json!({"name": b.get("name"), "input": b.get("input")}))),
                            _ => {}
                        }
                    }
                }
            }
            Some("result") => {
                acc.session_id = v.get("session_id").and_then(|x| x.as_str()).map(String::from).or(acc.session_id.take());
                acc.final_text = v.get("result").and_then(|x| x.as_str()).map(String::from);
                acc.cost_usd = v.get("total_cost_usd").and_then(|x| x.as_f64());
                acc.structured = v.get("structured_output").filter(|x| x.is_object()).cloned();
                if let Some(u) = v.get("usage") {
                    // Chez Anthropic, input_tokens exclut le cache : le harness définit input comme l'entrée totale.
                    let cache_read = u64_at(u, "cache_read_input_tokens");
                    let cache_write = u64_at(u, "cache_creation_input_tokens");
                    acc.usage.input = u64_at(u, "input_tokens") + cache_read + cache_write;
                    acc.usage.cached_input = cache_read;
                    acc.usage.cache_write = cache_write;
                    acc.usage.output = u64_at(u, "output_tokens");
                    // La réflexion est déjà comptée dans output_tokens.
                    acc.usage.reasoning = u.pointer("/output_tokens_details/thinking_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
                }
                // Usage de cette invocation (hypothèse prudente : au pire on surcompte). Le scénario « reprise » du contrat tranche.
                acc.usage_cumulative = false;
                if v.get("is_error").and_then(|x| x.as_bool()).unwrap_or(false) {
                    let msg = acc.final_text.clone().unwrap_or_else(|| "Claude Code a signalé une erreur.".into());
                    // Code le plus parlant : erreur d'API, sinon raison de fin (`aborted_streaming` à l'annulation).
                    let code = ["api_error", "terminal_reason", "subtype"].iter().find_map(|k| v.get(*k).and_then(|x| x.as_str()));
                    acc.error = Some(match code {
                        Some(code) => format!("{msg} ({code})"),
                        None => msg,
                    });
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
    fn structured_output_schema_inline_and_result_read() {
        let mut r = test_req("claude");
        r.output_schema = Some(json!({"$schema": "https://json-schema.org/draft/2020-12/schema", "type": "object", "properties": {"a": {"type": "string"}}}));
        let inv = Claude.build(&r, &test_ctx());
        let i = inv.args.iter().position(|a| a == "--json-schema").expect("--json-schema");
        let schema: serde_json::Value = serde_json::from_str(&inv.args[i + 1]).unwrap();
        assert!(schema.get("$schema").is_none() && schema["type"] == "object");
        assert!(inv.structured);
        let mut acc = Acc::default();
        Claude.parse_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"s","structured_output":{"a":"x"},"usage":{"input_tokens":1,"output_tokens":1}}"#, &mut acc);
        assert_eq!(acc.structured, Some(json!({"a": "x"})));
    }

    #[test]
    fn first_turn_picks_session_and_prompt_file() {
        let inv = Claude.build(&test_req("claude"), &test_ctx());
        assert_eq!(inv.args[0], "-p");
        let i = inv.args.iter().position(|a| a == "--session-id").unwrap();
        assert_eq!(inv.args[i + 1], inv.session_id.clone().unwrap());
        assert!(inv.args.contains(&"--append-system-prompt-file".to_string()));
        assert!(inv.args.windows(2).any(|w| w == ["--effort", "high"]));
        assert!(inv.args.windows(2).any(|w| w == ["--permission-mode", "acceptEdits"]));
        assert_eq!(inv.stdin.as_deref(), Some("fais le test"));
        assert!(!inv.args.contains(&"fais le test".to_string()));
        for f in inv.temp_files {
            let _ = std::fs::remove_file(f);
        }
    }

    #[test]
    fn next_turn_resumes_and_read_only_blocks_writes() {
        let mut req = test_req("claude");
        req.session_id = Some("abc".into());
        req.access = "read-only".into();
        let inv = Claude.build(&req, &test_ctx());
        assert!(inv.args.windows(2).any(|w| w == ["--resume", "abc"]));
        assert!(!inv.args.contains(&"--append-system-prompt-file".to_string()));
        assert!(inv.args.contains(&"--disallowedTools".to_string()));
        // Git en lecture : chaque règle est un argument de --allowedTools, avant les autres options.
        let i = inv.args.iter().position(|a| a == "--allowedTools").expect("--allowedTools");
        assert_eq!(&inv.args[i + 1..i + 1 + GIT_READ.len()], &GIT_READ.map(String::from)[..]);
        assert_eq!(inv.args[i + 1 + GIT_READ.len()], "--disallowedTools");
        assert!(!inv.args.iter().any(|a| a.contains("git push") || a.contains("git commit") || a.contains("git merge ")));
    }

    #[test]
    fn writing_personas_get_no_git_rules() {
        let inv = Claude.build(&test_req("claude"), &test_ctx());
        assert!(!inv.args.contains(&"--allowedTools".to_string()));
        for f in inv.temp_files {
            let _ = std::fs::remove_file(f);
        }
    }

    #[test]
    fn parses_stream_and_counts_cache_in_input() {
        let mut acc = Acc::default();
        Claude.parse_line(r#"{"type":"system","subtype":"init","session_id":"s1"}"#, &mut acc);
        let ev = Claude.parse_line(r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Bonjour"},{"type":"tool_use","name":"Read","input":{}}]}}"#, &mut acc);
        assert_eq!(ev.len(), 2);
        Claude.parse_line(
            r#"{"type":"result","subtype":"success","is_error":false,"result":"Fini","session_id":"s1","total_cost_usd":0.5,"usage":{"input_tokens":10,"cache_read_input_tokens":100,"cache_creation_input_tokens":5,"output_tokens":7}}"#,
            &mut acc,
        );
        assert_eq!(acc.final_text.as_deref(), Some("Fini"));
        assert_eq!((acc.usage.input, acc.usage.cached_input, acc.usage.cache_write, acc.usage.output), (115, 100, 5, 7));
        assert!(!acc.usage_cumulative && acc.error.is_none());
    }
}
