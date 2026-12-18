//! État local du runner : cumul d'usage par session de CLI, conservé sur disque.
//! Une session de CLI vit sur le disque de la machine qui l'a créée ; ce cumul sert au delta des CLI qui rapportent un total
//! (Codex à la reprise), y compris après un redémarrage du runner.

use crate::protocol::Usage;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const MAX_SESSIONS: usize = 2000;

#[derive(Default, Serialize, Deserialize)]
pub struct SessionUsage {
    /// session -> (cumul, horodatage de dernière mise à jour en secondes)
    sessions: HashMap<String, (Usage, u64)>,
    #[serde(skip)]
    path: Option<PathBuf>,
}

impl SessionUsage {
    pub fn load(path: &Path) -> SessionUsage {
        let mut s: SessionUsage = std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        s.path = Some(path.to_path_buf());
        s
    }

    pub fn get(&self, session: &str) -> Usage {
        self.sessions.get(session).map(|(u, _)| u.clone()).unwrap_or_default()
    }

    /// Ajoute l'usage d'un tour au cumul de la session et enregistre.
    pub fn add(&mut self, session: &str, turn: &Usage) {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let e = self.sessions.entry(session.to_string()).or_insert((Usage::default(), now));
        e.0.input += turn.input;
        e.0.cached_input += turn.cached_input;
        e.0.cache_write += turn.cache_write;
        e.0.output += turn.output;
        e.0.reasoning += turn.reasoning;
        e.1 = now;
        if self.sessions.len() > MAX_SESSIONS {
            // On oublie les plus anciennes : une session aussi vieille ne sera plus reprise.
            let mut by_age: Vec<(String, u64)> = self.sessions.iter().map(|(k, v)| (k.clone(), v.1)).collect();
            by_age.sort_by_key(|x| x.1);
            for (k, _) in by_age.into_iter().take(self.sessions.len() - MAX_SESSIONS) {
                self.sessions.remove(&k);
            }
        }
        if let Some(p) = &self.path {
            if let Ok(t) = serde_json::to_string(self) {
                let _ = std::fs::write(p, t);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("sessions.json");
        let mut s = SessionUsage::load(&p);
        s.add("abc", &Usage { input: 10, output: 2, ..Default::default() });
        s.add("abc", &Usage { input: 5, ..Default::default() });
        let again = SessionUsage::load(&p);
        assert_eq!((again.get("abc").input, again.get("abc").output), (15, 2));
        assert_eq!(again.get("autre").input, 0);
    }
}
