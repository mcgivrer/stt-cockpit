//! Réseau local du cockpit STT (lot D), partagé par le runner et l'application de bureau.
//!
//! - [`tls`] : certificat auto-signé du serveur, empreinte SHA-256, client rustls qui n'accepte que ce certificat ;
//! - [`enroll`] : code d'enrôlement `stt1.<jeton>.<empreinte>`, qui porte l'empreinte à épingler ;
//! - [`mdns`] : annonce et découverte du serveur sur le réseau local (`_stt-cockpit._tcp`) ;
//! - [`firewall`] : ce qu'il faut demander au système pour ouvrir les ports, selon l'OS.
//!
//! Rien ici ne dépend de WebKit : la crate se teste avec `cargo test` sur n'importe quelle machine.

pub mod enroll;
pub mod firewall;
pub mod mdns;
pub mod tls;

pub use tls::Fingerprint;
