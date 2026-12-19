//! Code d'enrôlement d'une machine : `stt1.<jeton>.<empreinte>`.
//!
//! Le serveur le donne à l'admin ; le runner le reçoit par `--join-token`. L'empreinte (base64url, 43 caractères) est
//! celle du certificat du serveur : le runner l'enregistre et n'acceptera que ce serveur. Un jeton nu (sans préfixe)
//! reste accepté, sans épinglage (serveur derrière un vrai certificat, ou en HTTP sur la machine même).
//! Miroir : `server/src/machines.ts` (`enrollmentCode`).

use crate::tls::Fingerprint;
use anyhow::{bail, Result};

pub const PREFIX: &str = "stt1.";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnrollCode {
    pub token: String,
    pub fingerprint: Option<Fingerprint>,
}

impl EnrollCode {
    pub fn parse(s: &str) -> Result<Self> {
        let s = s.trim();
        let Some(rest) = s.strip_prefix(PREFIX) else {
            if s.is_empty() || s.contains(char::is_whitespace) {
                bail!("jeton d'enrôlement invalide");
            }
            return Ok(Self { token: s.to_string(), fingerprint: None });
        };
        let Some((token, fp)) = rest.rsplit_once('.') else { bail!("code d'enrôlement incomplet : empreinte absente") };
        if token.is_empty() {
            bail!("code d'enrôlement incomplet : jeton absent");
        }
        Ok(Self { token: token.to_string(), fingerprint: Some(Fingerprint::parse(fp)?) })
    }

    pub fn encode(&self) -> String {
        match &self.fingerprint {
            Some(f) => format!("{PREFIX}{}.{}", self.token, f.b64()),
            None => self.token.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_plain_token() {
        let c = EnrollCode { token: "stte_Ab-9_x".into(), fingerprint: Some(Fingerprint([7; 32])) };
        let s = c.encode();
        assert!(s.starts_with("stt1.stte_Ab-9_x."));
        assert_eq!(EnrollCode::parse(&s).unwrap(), c);
        assert_eq!(EnrollCode::parse(" stte_abc ").unwrap(), EnrollCode { token: "stte_abc".into(), fingerprint: None });
        assert!(EnrollCode::parse("stt1.stte_abc").is_err());
        assert!(EnrollCode::parse("stt1.stte_abc.pasuneempreinte").is_err());
    }

    /// Même vecteur que server/test/lan.test.ts : les deux implémentations doivent s'accorder.
    #[test]
    fn shared_vector_with_server() {
        let fp = Fingerprint::parse(&"0f".repeat(32)).unwrap();
        let code = EnrollCode { token: "stte_vecteur".into(), fingerprint: Some(fp) }.encode();
        assert_eq!(code, "stt1.stte_vecteur.Dw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8");
    }
}
