//! Annonce et découverte du serveur sur le réseau local (mDNS / DNS-SD), service `_stt-cockpit._tcp`.
//!
//! L'application de bureau annonce le serveur qu'elle embarque ; `stt-runner discover` le trouve. Les propriétés TXT :
//! `v` (version du protocole runner), `fp` (empreinte du certificat, base64url ; absente en HTTP), `ver` (version du
//! serveur). L'empreinte annoncée n'est jamais crue sur parole : le runner la compare à celle du code d'enrôlement.

use crate::tls::Fingerprint;
use anyhow::{Context, Result};
use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent, ServiceInfo};
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

pub const SERVICE_TYPE: &str = "_stt-cockpit._tcp.local.";

#[derive(Debug, Clone)]
pub struct Announcement {
    /// Nom lisible de l'instance (« STT Cockpit sur atelier »).
    pub instance: String,
    pub port: u16,
    pub fingerprint: Option<Fingerprint>,
    pub protocol: u32,
    pub version: String,
}

/// Annonce en cours ; elle s'arrête quand l'objet est libéré.
pub struct Announcer {
    daemon: Option<ServiceDaemon>,
    fullname: String,
}

impl Announcer {
    /// `loopback` : annonce aussi sur 127.0.0.1 (tests, ou runner sur la même machine).
    pub fn start(a: &Announcement, loopback: bool) -> Result<Self> {
        let daemon = ServiceDaemon::new().context("démarrage du service mDNS")?;
        if loopback {
            daemon.enable_interface(IfKind::LoopbackV4)?;
        }
        let host = format!("{}.local.", dns_label(&local_hostname()));
        let mut props: HashMap<String, String> = HashMap::new();
        props.insert("v".into(), a.protocol.to_string());
        props.insert("ver".into(), a.version.clone());
        if let Some(fp) = a.fingerprint {
            props.insert("fp".into(), fp.b64());
        }
        let info = ServiceInfo::new(SERVICE_TYPE, &a.instance, &host, (), a.port, props)?.enable_addr_auto();
        let fullname = info.get_fullname().to_string();
        daemon.register(info).context("annonce mDNS")?;
        Ok(Self { daemon: Some(daemon), fullname })
    }

    pub fn fullname(&self) -> &str {
        &self.fullname
    }
}

impl Drop for Announcer {
    fn drop(&mut self) {
        if let Some(d) = self.daemon.take() {
            if let Ok(rx) = d.unregister(&self.fullname) {
                let _ = rx.recv_timeout(Duration::from_secs(1));
            }
            let _ = d.shutdown();
        }
    }
}

/// Un serveur trouvé sur le réseau local.
#[derive(Debug, Clone)]
pub struct Found {
    pub instance: String,
    pub host: String,
    pub addresses: Vec<IpAddr>,
    pub port: u16,
    pub fingerprint: Option<Fingerprint>,
    pub protocol: Option<u32>,
    pub version: Option<String>,
}

impl Found {
    /// Adresses du serveur, IPv4 d'abord ; `https` quand il annonce un certificat.
    pub fn urls(&self) -> Vec<String> {
        let scheme = if self.fingerprint.is_some() { "https" } else { "http" };
        let mut addrs = self.addresses.clone();
        addrs.sort_by_key(|a| (a.is_ipv6(), a.is_loopback(), *a));
        addrs
            .iter()
            .filter(|a| !matches!(a, IpAddr::V6(v6) if (v6.segments()[0] & 0xffc0) == 0xfe80))
            .map(|a| match a {
                IpAddr::V4(v4) => format!("{scheme}://{v4}:{}", self.port),
                IpAddr::V6(v6) => format!("{scheme}://[{v6}]:{}", self.port),
            })
            .collect()
    }
}

/// Cherche les serveurs pendant `timeout`.
pub fn discover(timeout: Duration, loopback: bool) -> Result<Vec<Found>> {
    let daemon = ServiceDaemon::new().context("démarrage du service mDNS")?;
    if loopback {
        daemon.enable_interface(IfKind::LoopbackV4)?;
    }
    let rx = daemon.browse(SERVICE_TYPE).context("recherche mDNS")?;
    let deadline = Instant::now() + timeout;
    let mut found: HashMap<String, Found> = HashMap::new();
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(ServiceEvent::ServiceResolved(info)) => {
                let instance = info.get_fullname().trim_end_matches(SERVICE_TYPE).trim_end_matches('.').to_string();
                let entry = found.entry(info.get_fullname().to_string()).or_insert_with(|| Found {
                    instance,
                    host: info.get_hostname().trim_end_matches('.').to_string(),
                    addresses: vec![],
                    port: info.get_port(),
                    fingerprint: info.get_property_val_str("fp").and_then(|f| Fingerprint::parse(f).ok()),
                    protocol: info.get_property_val_str("v").and_then(|v| v.parse().ok()),
                    version: info.get_property_val_str("ver").map(String::from),
                });
                for a in info.get_addresses() {
                    if !entry.addresses.contains(a) {
                        entry.addresses.push(*a);
                    }
                }
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
    let _ = daemon.shutdown();
    let mut out: Vec<Found> = found.into_values().collect();
    out.sort_by(|a, b| a.instance.cmp(&b.instance));
    Ok(out)
}

/// Le serveur à retenir : celui de l'empreinte attendue, sinon le seul trouvé.
pub fn pick(found: &[Found], expected: Option<Fingerprint>) -> Option<&Found> {
    match expected {
        Some(fp) => found.iter().find(|f| f.fingerprint == Some(fp)),
        None if found.len() == 1 => found.first(),
        None => None,
    }
}

/// Nom de la machine (variable d'environnement, puis /etc/hostname).
pub fn local_hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "stt-cockpit".into())
}

/// Étiquette DNS valable : minuscules, chiffres et tirets.
fn dns_label(s: &str) -> String {
    let out: String = s.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "stt-cockpit".into() } else { out.chars().take(63).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(fp: Option<Fingerprint>, addrs: &[&str]) -> Found {
        Found {
            instance: "STT Cockpit sur atelier".into(),
            host: "atelier.local".into(),
            addresses: addrs.iter().map(|a| a.parse().unwrap()).collect(),
            port: 7443,
            fingerprint: fp,
            protocol: Some(2),
            version: Some("0.1.0".into()),
        }
    }

    #[test]
    fn urls_and_pick() {
        let f = found(Some(Fingerprint([1; 32])), &["fe80::1", "fd00::2", "192.168.1.20"]);
        assert_eq!(f.urls(), vec!["https://192.168.1.20:7443", "https://[fd00::2]:7443"]);
        let g = found(None, &["10.0.0.5"]);
        assert_eq!(g.urls(), vec!["http://10.0.0.5:7443"]);
        let all = vec![f.clone(), g.clone()];
        assert_eq!(pick(&all, Some(Fingerprint([1; 32]))).unwrap().port, 7443);
        assert!(pick(&all, Some(Fingerprint([2; 32]))).is_none());
        assert!(pick(&all, None).is_none(), "plusieurs serveurs sans empreinte : pas de choix au hasard");
        assert!(pick(&[g], None).is_some());
        assert_eq!(dns_label("Poste de Frédéric_2"), "poste-de-fr-d-ric-2");
    }

    /// Annonce puis découverte réelles, sur l'interface de bouclage. Demande le multicast sur `lo` :
    /// `cargo test -p stt-net -- --ignored` sur une machine qui l'autorise.
    #[test]
    #[ignore]
    fn announce_then_discover_on_loopback() {
        let fp = Fingerprint([9; 32]);
        let _a = Announcer::start(&Announcement { instance: "STT Cockpit test".into(), port: 17443, fingerprint: Some(fp), protocol: 2, version: "0.1.0".into() }, true).unwrap();
        let found = discover(Duration::from_secs(4), true).unwrap();
        let me = pick(&found, Some(fp)).expect("serveur annoncé introuvable");
        assert_eq!((me.port, me.protocol), (17443, Some(2)));
    }
}
