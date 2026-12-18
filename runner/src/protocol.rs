//! Protocole serveur <-> runner, version 1. Miroir de `server/src/protocol.ts` : toute évolution se fait des deux côtés.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;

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
    #[serde(default)]
    #[allow(dead_code)] // sera utilisé avec les worktrees
    pub paths: Vec<String>,
    pub session_id: Option<String>,
    pub system_prompt: String,
    pub prompt: String,
    pub max_usd: Option<f64>,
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
    fn hello_serializes_with_type_tag() {
        let h = ToServer::Heartbeat { running: vec!["a".into()] };
        assert_eq!(serde_json::to_string(&h).unwrap(), r#"{"type":"heartbeat","running":["a"]}"#);
    }
}
