//! Certificat auto-signé du serveur et épinglage côté client.
//!
//! Le cockpit embarqué n'a pas de certificat d'une autorité : il en génère un, et son empreinte voyage dans le code
//! d'enrôlement. Le runner n'accepte alors que ce certificat-là (épinglage), quel que soit le nom ou l'adresse.

use anyhow::{bail, Context, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use sha2::{Digest, Sha256};
use std::fmt;
use std::sync::Arc;

/// Empreinte SHA-256 du certificat (DER). Affichée `sha256:<64 hex>`, transportée en base64url (43 caractères).
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Fingerprint(pub [u8; 32]);

impl Fingerprint {
    pub fn of_der(der: &[u8]) -> Self {
        Self(Sha256::digest(der).into())
    }

    /// Empreinte du premier certificat d'un fichier PEM.
    pub fn of_pem(pem: &str) -> Result<Self> {
        let der = pem_der(pem).context("certificat PEM illisible")?;
        Ok(Self::of_der(&der))
    }

    pub fn hex(&self) -> String {
        self.0.iter().map(|b| format!("{b:02x}")).collect()
    }

    pub fn b64(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.0)
    }

    /// Accepte `sha256:ab12…`, `AB:12:…` (format de Node et d'OpenSSL), l'hexadécimal nu ou le base64url.
    pub fn parse(s: &str) -> Result<Self> {
        let t = s.trim();
        let t = t.strip_prefix("sha256:").or_else(|| t.strip_prefix("SHA256:")).unwrap_or(t);
        let hex: String = t.chars().filter(|c| *c != ':').collect();
        if hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let mut out = [0u8; 32];
            for (i, b) in out.iter_mut().enumerate() {
                *b = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16)?;
            }
            return Ok(Self(out));
        }
        if let Ok(v) = URL_SAFE_NO_PAD.decode(t) {
            if let Ok(arr) = <[u8; 32]>::try_from(v.as_slice()) {
                return Ok(Self(arr));
            }
        }
        bail!("empreinte de certificat invalide : {s:?}")
    }
}

impl fmt::Display for Fingerprint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "sha256:{}", self.hex())
    }
}

impl fmt::Debug for Fingerprint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

fn pem_der(pem: &str) -> Option<Vec<u8>> {
    let start = pem.find("-----BEGIN CERTIFICATE-----")? + "-----BEGIN CERTIFICATE-----".len();
    let end = pem[start..].find("-----END CERTIFICATE-----")? + start;
    let b64: String = pem[start..end].chars().filter(|c| !c.is_whitespace()).collect();
    base64::engine::general_purpose::STANDARD.decode(b64).ok()
}

/// Certificat auto-signé et sa clé, en PEM.
pub struct SelfSigned {
    pub cert_pem: String,
    pub key_pem: String,
    pub fingerprint: Fingerprint,
}

/// Génère le certificat du serveur embarqué (ECDSA P-256), valable pour `names` (noms et adresses).
pub fn generate_self_signed(names: &[String]) -> Result<SelfSigned> {
    let mut sans: Vec<String> = vec!["localhost".into(), "127.0.0.1".into()];
    for n in names {
        if !n.is_empty() && !sans.contains(n) {
            sans.push(n.clone());
        }
    }
    let ck = rcgen::generate_simple_self_signed(sans).context("génération du certificat")?;
    Ok(SelfSigned { fingerprint: Fingerprint::of_der(ck.cert.der()), cert_pem: ck.cert.pem(), key_pem: ck.key_pair.serialize_pem() })
}

/// Vérificateur qui n'accepte que le certificat d'empreinte donnée. Les signatures de la poignée de main restent
/// vérifiées : seule la chaîne de confiance (autorité, nom) est remplacée par l'épinglage.
#[derive(Debug)]
struct Pinned {
    fingerprint: Fingerprint,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let got = Fingerprint::of_der(end_entity.as_ref());
        if got == self.fingerprint {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General(format!("certificat du serveur inattendu : {got}, attendu {}", self.fingerprint)))
        }
    }

    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// Fournisseur cryptographique : `ring`, celui que le runner utilise déjà par tokio-tungstenite. rustls le marque obsolète
/// faute d'échange de clés post-quantique ; sans incidence ici (réseau local, certificat épinglé).
#[allow(deprecated)]
pub fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Configuration rustls d'un client qui épingle le certificat du serveur.
pub fn pinned_client_config(fingerprint: Fingerprint) -> ClientConfig {
    let provider = provider();
    ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .expect("versions TLS par défaut")
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pinned { fingerprint, provider }))
        .with_no_client_auth()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::pki_types::{pem::PemObject, PrivateKeyDer};
    use rustls::{ClientConnection, ServerConfig, ServerConnection};

    fn server_config(s: &SelfSigned) -> ServerConfig {
        let cert = CertificateDer::from_pem_slice(s.cert_pem.as_bytes()).unwrap();
        let key = PrivateKeyDer::from_pem_slice(s.key_pem.as_bytes()).unwrap();
        ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![cert], key)
            .unwrap()
    }

    /// Poignée de main TLS en mémoire, sans réseau.
    fn handshake(client: ClientConfig, server: ServerConfig, name: &str) -> Result<(), rustls::Error> {
        let mut c = ClientConnection::new(Arc::new(client), ServerName::try_from(name.to_string()).unwrap()).unwrap();
        let mut s = ServerConnection::new(Arc::new(server)).unwrap();
        for _ in 0..20 {
            let mut buf = vec![];
            while c.wants_write() {
                c.write_tls(&mut buf).unwrap();
            }
            if !buf.is_empty() {
                s.read_tls(&mut buf.as_slice()).unwrap();
                s.process_new_packets()?;
            }
            let mut back = vec![];
            while s.wants_write() {
                s.write_tls(&mut back).unwrap();
            }
            if !back.is_empty() {
                c.read_tls(&mut back.as_slice()).unwrap();
                c.process_new_packets()?;
            }
            if !c.is_handshaking() && !s.is_handshaking() {
                return Ok(());
            }
        }
        panic!("poignée de main inachevée");
    }

    #[test]
    fn pinned_client_accepts_only_its_certificate_whatever_the_name() {
        let a = generate_self_signed(&["cockpit.local".into()]).unwrap();
        let b = generate_self_signed(&[]).unwrap();
        assert_ne!(a.fingerprint, b.fingerprint);
        assert_eq!(Fingerprint::of_pem(&a.cert_pem).unwrap(), a.fingerprint);
        // Le nom ne compte pas : seule l'empreinte décide.
        handshake(pinned_client_config(a.fingerprint), server_config(&a), "192.168.1.20").unwrap();
        let err = handshake(pinned_client_config(b.fingerprint), server_config(&a), "cockpit.local").unwrap_err();
        assert!(err.to_string().contains("certificat du serveur inattendu"), "{err}");
    }

    #[test]
    fn fingerprint_formats() {
        let f = Fingerprint([0xab; 32]);
        let node_style = vec!["AB"; 32].join(":");
        for s in [f.to_string(), f.hex(), f.b64(), node_style, format!("SHA256:{}", f.hex().to_uppercase())] {
            assert_eq!(Fingerprint::parse(&s).unwrap(), f, "{s}");
        }
        assert_eq!(f.b64().len(), 43);
        assert!(Fingerprint::parse("sha256:abcd").is_err());
    }
}
