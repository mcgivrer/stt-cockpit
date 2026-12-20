//! Configuration du runner : `~/.config/stt-runner/config.toml` (ou `--config`). Après l'enrôlement, le jeton de machine y est écrit.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    /// Adresse du serveur, par exemple `https://cockpit.exemple.fr` ou `http://127.0.0.1:7420`. Vide : à découvrir.
    #[serde(default)]
    pub server_url: String,
    /// Empreinte du certificat du serveur (`sha256:…`), épinglée à l'enrôlement : en `https`, seul ce certificat est accepté.
    #[serde(default)]
    pub server_fingerprint: Option<String>,
    /// Retrouver le serveur sur le réseau local (mDNS) au démarrage et après une coupure : son adresse peut changer.
    #[serde(default)]
    pub discover: bool,
    #[serde(default)]
    pub name: Option<String>,
    /// Jeton d'enrôlement à usage unique (`sttj_…`). Effacé dès que le serveur remet le jeton de machine.
    #[serde(default)]
    pub join_token: Option<String>,
    #[serde(default)]
    pub machine_token: Option<String>,
    #[serde(default)]
    pub uuid: Option<String>,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default = "default_slots")]
    pub slots: u32,
    /// Répertoire où les agents travaillent (les worktrees de projet viendront ensuite).
    #[serde(default)]
    pub workdir: Option<PathBuf>,
    /// Binaire à utiliser par fournisseur : `claude = "/opt/bin/claude"`.
    #[serde(default)]
    pub clis: HashMap<String, String>,
    /// Modèles accessibles sur cette machine, par fournisseur : `vibe = ["mistral-5-0-nano", "devstral-small"]`. Ils
    /// dépendent du compte et de l'abonnement de chaque machine ; le runner annonce cette liste au cockpit, qui ne propose
    /// qu'eux dans l'éditeur des personas (RG_30_16). À défaut, la liste de l'adaptateur.
    #[serde(default)]
    pub models: HashMap<String, Vec<String>>,
    /// Active l'adaptateur factice (tests de bout en bout).
    #[serde(default)]
    pub mock: bool,
}

fn default_slots() -> u32 {
    2
}

impl Config {
    /// `~/.config/stt-runner/config.toml` ; sous Windows `%APPDATA%\\stt-runner\\config.toml`.
    pub fn default_path() -> PathBuf {
        let windows = if cfg!(windows) { std::env::var_os("APPDATA").map(PathBuf::from) } else { None };
        let base = windows
            .or_else(|| std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from))
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
            .or_else(|| std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".config")))
            .unwrap_or_else(|| PathBuf::from("."));
        base.join("stt-runner").join("config.toml")
    }

    pub fn load(path: &Path) -> Result<Config> {
        let text = std::fs::read_to_string(path).with_context(|| format!("lecture de {}", path.display()))?;
        toml::from_str(&text).with_context(|| format!("analyse de {}", path.display()))
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(path, toml::to_string_pretty(self)?)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?; // contient un jeton
        }
        Ok(())
    }

    /// Empreinte épinglée, si la configuration en porte une.
    pub fn fingerprint(&self) -> Result<Option<stt_net::Fingerprint>> {
        self.server_fingerprint.as_deref().map(stt_net::Fingerprint::parse).transpose()
    }

    /// `http(s)://hôte` -> `ws(s)://hôte/ws/runner`.
    pub fn ws_url(&self) -> String {
        let base = self.server_url.trim_end_matches('/');
        let ws = if let Some(r) = base.strip_prefix("https://") {
            format!("wss://{r}")
        } else if let Some(r) = base.strip_prefix("http://") {
            format!("ws://{r}")
        } else {
            base.to_string()
        };
        format!("{ws}/ws/runner")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(url: &str) -> Config {
        toml::from_str(&format!("server_url = \"{url}\"")).unwrap()
    }

    #[test]
    fn ws_url_follows_scheme() {
        assert_eq!(cfg("http://127.0.0.1:7420/").ws_url(), "ws://127.0.0.1:7420/ws/runner");
        assert_eq!(cfg("https://c.fr").ws_url(), "wss://c.fr/ws/runner");
    }

    #[test]
    fn models_by_provider_are_optional() {
        let c: Config = toml::from_str("server_url = \"https://x\"\n[models]\nvibe = [\"mistral-5-0-nano\", \"devstral-small\"]").unwrap();
        assert_eq!(c.models["vibe"], vec!["mistral-5-0-nano", "devstral-small"]);
        assert!(cfg("https://x").models.is_empty());
    }

    #[test]
    fn fingerprint_and_discovery_fields_are_optional() {
        let c: Config = toml::from_str("discover = true").unwrap();
        assert_eq!((c.server_url.as_str(), c.discover), ("", true));
        assert!(c.fingerprint().unwrap().is_none());
        let c: Config = toml::from_str(&format!("server_url = \"https://x\"\nserver_fingerprint = \"sha256:{}\"", "ab".repeat(32))).unwrap();
        assert_eq!(c.fingerprint().unwrap(), Some(stt_net::Fingerprint([0xab; 32])));
    }

    #[test]
    fn roundtrip_keeps_token_private() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("c.toml");
        let mut c = cfg("http://x");
        c.machine_token = Some("sttm_abc".into());
        c.save(&p).unwrap();
        assert_eq!(Config::load(&p).unwrap().machine_token.as_deref(), Some("sttm_abc"));
        assert_eq!(c.slots, 2);
    }
}
