//! Journal des demandes et des réponses (cible `journal`, niveau info) : ce que le cockpit demande à la machine et ce
//! qu'elle répond, horodaté, sans nom d'utilisateur ni secret en clair.
//!
//! Masqué avant d'écrire :
//! - les personnes que le runner connaît (co-auteur humain d'une tâche, auteur d'une fusion) : `[utilisateur]` ;
//! - les adresses de courriel : `[courriel]` ;
//! - les identifiants dans une adresse (`https://nom:jeton@…`), les en-têtes `Bearer`, les jetons reconnaissables
//!   (cockpit `stt*_`, GitHub, GitLab, Slack, OpenAI et Anthropic `sk-`, AWS, Google, JWT), les clés privées PEM et les
//!   valeurs de `password=`, `token:`, `api_key=`… : `[secret]` ;
//! - le dossier personnel dans les chemins : `~` (il porte le nom du compte de la machine).
//!
//! Le prompt système (fiche de la persona) n'est pas journalisé, ni le flux de l'exécution : seulement la demande et la
//! réponse finale, abrégées au-delà de `journal_max` caractères (début et fin gardés).

use crate::protocol::{GitResult, MergeRequest, Person, RepoInit, RunStart, ToServer};
use regex::Regex;
use std::sync::OnceLock;

/// Masque les données personnelles et les secrets d'un texte avant de le journaliser.
#[derive(Default, Clone)]
pub struct Redactor {
    names: Vec<Regex>,
    home: Option<String>,
}

fn patterns() -> &'static [(Regex, &'static str)] {
    static P: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    P.get_or_init(|| {
        let r = |s: &str| Regex::new(s).expect("motif du journal");
        vec![
            (r(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"), "[clé privée]"),
            (r(r"(?i)\b([a-z][a-z0-9+.-]*://)[^/\s:@]+(?::[^/\s@]*)?@"), "${1}[secret]@"),
            (r(r"(?i)\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}"), "$1 [secret]"),
            (
                r(r"\b(?:stt[a-z]_[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})"),
                "[secret]",
            ),
            (
                r(r#"(?i)\b(password|passwd|pwd|mot[ _-]de[ _-]passe|secret|client[_-]?secret|token|jeton|api[_-]?key|apikey|access[_-]?key|private[_-]?key)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)"#),
                "$1$2[secret]",
            ),
            (r(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[courriel]"),
        ]
    })
}

impl Redactor {
    /// Le dossier personnel de la machine, remplacé par `~`.
    pub fn new() -> Redactor {
        let home = std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok()).filter(|h| h.len() > 1);
        Redactor { names: vec![], home }
    }

    /// Ajoute une personne à masquer : son nom complet et chacun de ses mots de 3 lettres ou plus (le prénom seul).
    pub fn person(mut self, p: Option<&Person>) -> Redactor {
        if let Some(p) = p {
            let mut words: Vec<String> = vec![p.name.trim().to_string()];
            words.extend(p.name.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_string()));
            for w in words.into_iter().filter(|w| w.chars().count() >= 3) {
                if let Ok(re) = Regex::new(&format!(r"(?i)\b{}\b", regex::escape(&w))) {
                    self.names.push(re);
                }
            }
        }
        self
    }

    pub fn redact(&self, text: &str) -> String {
        let mut s = text.to_string();
        if let Some(h) = &self.home {
            s = s.replace(h.as_str(), "~");
        }
        for (re, by) in patterns() {
            s = re.replace_all(&s, *by).into_owned();
        }
        for re in &self.names {
            s = re.replace_all(&s, "[utilisateur]").into_owned();
        }
        s
    }
}

/// Chemin avec `~` à la place du dossier personnel : il porte le nom du compte de la machine.
pub fn tilde(p: &std::path::Path) -> String {
    Redactor::new().home_only(&p.display().to_string())
}

impl Redactor {
    fn home_only(&self, s: &str) -> String {
        match &self.home {
            Some(h) if s == h.as_str() => "~".into(),
            Some(h) if s.starts_with(h.as_str()) && s[h.len()..].starts_with(['/', '\\']) => format!("~{}", &s[h.len()..]),
            _ => s.to_string(),
        }
    }
}

/// Garde le début et la fin d'un long texte (la demande de l'utilisateur est souvent à la fin d'un prompt de contexte).
/// `max` à 0 : texte complet.
pub fn abridge(text: &str, max: usize) -> String {
    let n = text.chars().count();
    if max == 0 || n <= max {
        return text.to_string();
    }
    let head = max / 4;
    let tail = max - head;
    let start: String = text.chars().take(head).collect();
    let end: String = text.chars().skip(n - tail).collect();
    format!("{start}\n[… {} caractères omis …]\n{end}", n - head - tail)
}

/// Texte sur plusieurs lignes, indenté sous la ligne d'en-tête du journal.
fn block(text: &str) -> String {
    let t = text.trim();
    if t.is_empty() {
        return "(vide)".into();
    }
    t.lines().map(|l| format!("\n    │ {l}")).collect()
}

fn short(id: &str) -> &str {
    &id[..id.len().min(8)]
}

/// Demande reçue du cockpit.
pub fn request(r: &RunStart, red: &Redactor, max: usize) {
    let mut ctx = format!("persona {} · {} · {}", r.persona_id, r.provider, r.model.as_deref().unwrap_or("modèle par défaut"));
    ctx.push_str(&format!(" · effort {} · accès {}", r.effort, r.access));
    if let Some(ws) = &r.workspace {
        ctx.push_str(&format!(" · projet {}", ws.project_id));
        match ws.branch.as_deref() {
            Some(b) if ws.mode == "branch" => ctx.push_str(&format!(" · branche {b}")),
            _ => ctx.push_str(" · lecture"),
        }
    }
    if r.session_id.is_some() {
        ctx.push_str(" · suite de session");
    }
    tracing::info!(target: "journal", "→ demande {} : {}{}", short(&r.run_id), red.redact(&ctx), block(&red.redact(&abridge(&r.prompt, max))));
}

fn git_summary(g: &GitResult) -> String {
    let mut s = vec![];
    if let Some(b) = &g.branch {
        s.push(format!("branche {b}"));
    }
    s.push(format!("{} commit(s), {} fichier(s)", g.commits, g.files.len()));
    s.push(if g.pushed { "poussée".into() } else { "non poussée".into() });
    if !g.rejected.is_empty() {
        s.push(format!("{} hors périmètre", g.rejected.len()));
    }
    if !g.conflicts.is_empty() {
        s.push(format!("{} conflit(s)", g.conflicts.len()));
    }
    if let Some(e) = &g.error {
        s.push(format!("erreur git : {e}"));
    }
    s.join(", ")
}

/// Réponse rendue au cockpit.
pub fn response(m: &ToServer, red: &Redactor, max: usize) {
    let ToServer::RunEnded { run_id, status, text, usage, wall_ms, cost_usd, error, structured, git, .. } = m else { return };
    let mut head = format!("{status} en {:.1} s · tokens {} entrée ({} en cache) / {} sortie", *wall_ms as f64 / 1000.0, usage.input, usage.cached_input, usage.output);
    if let Some(c) = cost_usd {
        head.push_str(&format!(" · {c:.4} $"));
    }
    if structured.is_some() {
        head.push_str(" · sortie structurée");
    }
    if let Some(g) = git {
        head.push_str(&format!(" · {}", git_summary(g)));
    }
    let body = match error {
        Some(e) if text.trim().is_empty() => format!("erreur : {e}"),
        Some(e) => format!("erreur : {e}\n{}", abridge(text, max)),
        None => abridge(text, max),
    };
    if status == "done" {
        tracing::info!(target: "journal", "← réponse {} : {}{}", short(run_id), red.redact(&head), block(&red.redact(&body)));
    } else {
        tracing::warn!(target: "journal", "← réponse {} : {}{}", short(run_id), red.redact(&head), block(&red.redact(&body)));
    }
}

/// Demande de fusion et son résultat.
pub fn merge_request(m: &MergeRequest) {
    tracing::info!(target: "journal", "→ fusion {} : projet {} · {} dans {}{}", short(&m.req_id), m.project_id, m.branch, m.main_branch, if m.check { " · avec vérification" } else { "" });
}

/// Initialisation du dépôt vide d'un nouveau projet, et son résultat (v4).
pub fn repo_init_request(r: &RepoInit) {
    tracing::info!(target: "journal", "→ initialisation {} : projet {} · {} fichier(s) · branche {}", short(&r.req_id), r.project_id, r.files.len(), r.main_branch);
}

pub fn repo_init_result(req_id: &str, status: &str, output: &str, red: &Redactor) {
    let out = if output.trim().is_empty() || status == "initialized" { String::new() } else { block(&red.redact(&abridge(output, 2000))) };
    tracing::info!(target: "journal", "← initialisation {} : {status}{out}", short(req_id));
}

pub fn merge_result(req_id: &str, status: &str, conflicts: &[String], output: &str, red: &Redactor) {
    let detail = if conflicts.is_empty() { String::new() } else { format!(" · conflits : {}", conflicts.join(", ")) };
    let out = if output.trim().is_empty() || status == "merged" { String::new() } else { block(&red.redact(&abridge(output, 2000))) };
    tracing::info!(target: "journal", "← fusion {} : {status}{detail}{out}", short(req_id));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_people_and_secrets() {
        let red = Redactor { names: vec![], home: Some("/home/frederic".into()) }.person(Some(&Person { name: "Frédéric D.".into(), email: "fred@exemple.fr".into() }));
        let s = red.redact(
            "Frédéric demande : clone https://fred:ghp_abcdefghijklmnopqrstuvwx1234@github.com/x/y.git \
             avec password=hunter2 et Authorization: Bearer abcdefghijklmnop, écris à fred@exemple.fr, \
             clé sk-ant-api03-ABCDEFGHIJKLMNOPQRST, jeton sttm_0123456789abcdef, fichier /home/frederic/Projects/a.rs",
        );
        for leak in ["Frédéric", "fred@", "fred:", "ghp_", "hunter2", "abcdefghijklmnop", "sk-ant", "sttm_0123", "/home/frederic"] {
            assert!(!s.contains(leak), "{leak} visible dans : {s}");
        }
        for kept in ["[utilisateur] demande", "https://[secret]@github.com/x/y.git", "password=[secret]", "Bearer [secret]", "[courriel]", "~/Projects/a.rs"] {
            assert!(s.contains(kept), "{kept} absent de : {s}");
        }
    }

    #[test]
    fn keeps_ordinary_text_and_short_names() {
        // Un nom d'une lettre ou deux ne masque pas tout le texte ; le code et les commits restent lisibles.
        let red = Redactor::default().person(Some(&Person { name: "F".into(), email: "f@x.fr".into() }));
        let t = "Fichier src/lib.rs, commit abc1234 : fn main() { let token_count = 3; }";
        assert_eq!(red.redact(t), t);
        let pk = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----";
        assert_eq!(red.redact(pk), "[clé privée]");
    }

    #[test]
    fn tilde_hides_the_account_folder() {
        let red = Redactor { names: vec![], home: Some("/home/frederic".into()) };
        assert_eq!(red.home_only("/home/frederic/.stt-cockpit/runners/atelier"), "~/.stt-cockpit/runners/atelier");
        assert_eq!(red.home_only("/home/frederic"), "~");
        assert_eq!(red.home_only("/home/fredericx/a"), "/home/fredericx/a", "préfixe sans séparateur : autre dossier");
        assert_eq!(red.home_only("/srv/stt"), "/srv/stt");
    }

    #[test]
    fn abridge_keeps_start_and_end() {
        assert_eq!(abridge("court", 100), "court");
        assert_eq!(abridge(&"x".repeat(50), 0).len(), 50);
        let long = format!("{}{}", "a".repeat(500), "QUESTION");
        let a = abridge(&long, 100);
        assert!(a.starts_with(&"a".repeat(25)) && a.ends_with("QUESTION") && a.contains("[… 408 caractères omis …]"), "{a}");
    }
}
