//! Banc de contrat : confronte chaque adaptateur au CLI réellement installé sur la machine.
//!
//! - Hors ligne (par défaut, gratuit) : lance les commandes que l'adaptateur construit, avec un HOME vide et une clé invalide.
//!   Le CLI doit échouer sur l'authentification, jamais sur un argument inconnu.
//! - En direct (`--live`, consomme un peu de crédit) : scénarios réels avec les comptes de la machine — prompt de persona,
//!   reprise de session, nature de l'usage (cumulatif ou non), lecture seule, écriture, annulation.
//! - `--record DIR` : enregistre les flux bruts et un instantané des attentes ; `cargo test` les rejoue (`runner/fixtures/`).

use crate::adapters::{self, Acc, Adapter, Invocation};
use crate::exec::{self, ExecOpts, Outcome};
use crate::protocol::RunStart;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::sync::oneshot;

pub struct ContractArgs {
    pub providers: Vec<String>,
    pub live: bool,
    pub record: Option<PathBuf>,
    /// Modèle imposé pour les scénarios en direct (sinon celui du CLI par défaut).
    pub model: Option<String>,
    pub max_usd: f64,
}

/// Une vérification : `Some(true)` réussie, `Some(false)` échouée, `None` constat sans verdict.
pub struct Check {
    pub name: String,
    pub ok: Option<bool>,
    pub detail: String,
}

fn check(name: &str, ok: Option<bool>, detail: impl Into<String>) -> Check {
    Check { name: name.into(), ok, detail: detail.into() }
}

/// Instantané enregistré à côté d'un flux, rejoué par `cargo test`.
#[derive(Debug, Serialize, Deserialize)]
pub struct Expect {
    pub provider: String,
    pub cli_version: String,
    pub scenario: String,
    pub mode: String,
    pub exit_code: Option<i32>,
    pub status: String,
    /// Session connue au lancement (choisie par le runner ou reprise) ; le flux peut la confirmer ou la remplacer.
    #[serde(default)]
    pub initial_session_id: Option<String>,
    pub session_id: Option<String>,
    #[serde(default)]
    pub text_contains: Vec<String>,
    #[serde(default)]
    pub error_contains: Option<String>,
    #[serde(default)]
    pub usage_nonzero: bool,
    #[serde(default)]
    pub usage_cumulative: bool,
    /// Un schéma de sortie a été passé au CLI.
    #[serde(default)]
    pub structured_requested: bool,
    /// La réponse structurée a été lue.
    #[serde(default)]
    pub structured_present: bool,
}

const ARG_ERRORS: &[&str] = &["unknown option", "unexpected argument", "error: invalid value", "For more information, try '--help'", "unrecognized"];
const MARKER: &str = "PERSONA-OK";
const CODEWORD: &str = "ZORGLUB-7";

/// Numéro de version extrait de `--version` : « 2.1.353 (Claude Code) » -> « 2.1.353 ».
pub fn version_slug(v: &str) -> String {
    v.split(|c: char| c.is_whitespace() || c == '(' || c == ')')
        .find(|t| t.chars().next().is_some_and(|c| c.is_ascii_digit()) && t.contains('.'))
        .unwrap_or("inconnue")
        .to_string()
}

fn req(run_id: &str, provider: &str, model: Option<String>, access: &str, effort: &str, session: Option<String>, prompt: &str, max_usd: f64) -> RunStart {
    RunStart {
        run_id: run_id.into(),
        persona_id: "contrat".into(),
        provider: provider.into(),
        model,
        effort: effort.into(),
        access: access.into(),
        paths: vec![],
        session_id: session,
        system_prompt: format!(
            "Tu es la persona de test du cockpit STT. Réponds en français. Termine TOUJOURS ta réponse par une dernière ligne qui contient exactement {MARKER}."
        ),
        prompt: prompt.into(),
        max_usd: Some(max_usd),
        output_schema: None,
        workspace: None,
    }
}

/// Schéma du scénario « sortie structurée » : format strict, accepté par Claude Code et Codex.
fn contract_schema() -> serde_json::Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["mot", "nombre"],
        "properties": { "mot": { "type": "string" }, "nombre": { "type": "integer" } }
    })
}

async fn run_one(adapter: &dyn Adapter, binary: &str, r: &RunStart, workdir: &Path, env: Option<Vec<(String, String)>>, record: Option<PathBuf>, timeout: Duration, cancel_after: Option<Duration>) -> Outcome {
    let (tx, rx) = oneshot::channel();
    // L'émetteur doit vivre jusqu'à la fin : s'il tombe, l'exécution se croit annulée.
    let keep = match cancel_after {
        Some(d) => {
            tokio::spawn(async move {
                tokio::time::sleep(d).await;
                let _ = tx.send(());
            });
            None
        }
        None => Some(tx),
    };
    let opts = ExecOpts { binary: binary.into(), workdir: workdir.into(), env_override: env, record, timeout: Some(timeout) };
    let o = exec::execute(adapter, r, opts, None, rx).await;
    drop(keep);
    o
}

fn write_expect(prefix: &Path, provider: &str, version: &str, scenario: &str, mode: &str, o: &Outcome, text_contains: Vec<String>) {
    // L'instantané décrit ce qui a été observé : un texte attendu mais absent n'y figure pas.
    let text = o.acc.final_text.clone().unwrap_or_else(|| o.acc.text.clone());
    let text_contains = text_contains.into_iter().filter(|t| text.contains(t.as_str())).collect();
    let e = Expect {
        provider: provider.into(),
        cli_version: version.into(),
        scenario: scenario.into(),
        mode: mode.into(),
        exit_code: o.exit_code,
        status: o.status.into(),
        initial_session_id: o.invocation.session_id.clone(),
        session_id: o.acc.session_id.clone(),
        text_contains,
        error_contains: o.acc.error.as_ref().map(|e| e.chars().take(60).collect()),
        usage_nonzero: o.acc.usage.input > 0 && o.acc.usage.output > 0,
        usage_cumulative: o.acc.usage_cumulative,
        structured_requested: o.invocation.structured,
        structured_present: o.acc.structured.is_some(),
    };
    let _ = std::fs::write(prefix.with_extension("expect.json"), serde_json::to_string_pretty(&e).unwrap_or_default());
    if !o.stderr_tail.is_empty() {
        let _ = std::fs::write(prefix.with_extension("stderr.txt"), &o.stderr_tail);
    }
    let _ = std::fs::write(prefix.with_extension("args.json"), serde_json::to_string_pretty(&json!({"program": o.invocation.program, "args": o.invocation.args})).unwrap_or_default());
}

/// Environnement du contrôle hors ligne : HOME vide, identifiants retirés, clé invalide pour le CLI testé
/// (une clé, même fausse, empêche aussi Vibe et Claude Code d'aller chercher les vrais identifiants dans le trousseau).
fn offline_env(adapter: &dyn Adapter, home: &Path, all_creds: &[&str]) -> Vec<(String, String)> {
    // Sous Windows, les CLI cherchent leurs identifiants sous USERPROFILE et APPDATA, pas sous HOME.
    const HOMES: &[&str] = &["HOME", "XDG_CONFIG_HOME", "CODEX_HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"];
    let mut env: Vec<(String, String)> = std::env::vars().filter(|(k, _)| !all_creds.iter().any(|c| c.eq_ignore_ascii_case(k)) && !HOMES.iter().any(|h| h.eq_ignore_ascii_case(k))).collect();
    env.push(("HOME".into(), home.to_string_lossy().into_owned()));
    env.push(("USERPROFILE".into(), home.to_string_lossy().into_owned()));
    env.push(("APPDATA".into(), home.join("AppData").join("Roaming").to_string_lossy().into_owned()));
    env.push(("LOCALAPPDATA".into(), home.join("AppData").join("Local").to_string_lossy().into_owned()));
    env.push(("XDG_CONFIG_HOME".into(), home.join(".config").to_string_lossy().into_owned()));
    env.push(("CODEX_HOME".into(), home.join(".codex").to_string_lossy().into_owned()));
    if let Some(k) = adapter.credential_env().first() {
        env.push(((*k).into(), "stt-contract-invalid".into()));
    }
    env
}

pub async fn offline(adapter: &dyn Adapter, binary: &str, version: &str, record: Option<&Path>, all_creds: &[&str]) -> Vec<Check> {
    let base = tempfile::tempdir().expect("tempdir");
    let home = base.path().join("home");
    let work = base.path().join("work");
    let _ = std::fs::create_dir_all(home.join(".codex")); // Codex exige que CODEX_HOME existe
    let _ = std::fs::create_dir_all(home.join("AppData").join("Roaming"));
    let _ = std::fs::create_dir_all(home.join("AppData").join("Local"));
    let _ = std::fs::create_dir_all(&work);
    let p = adapter.provider();
    let fake_session = "3f0c1a8e-2b7d-4c55-9e61-0a1b2c3d4e5f".to_string();
    let mut cases = vec![
        ("hors-ligne-premier-tour", req("c1", p, None, "write", "high", None, "Dis bonjour.", 0.5)),
        ("hors-ligne-reprise-lecture-seule", req("c2", p, None, "read-only", "low", Some(fake_session.clone()), "Encore.", 0.5)),
        ("hors-ligne-docs-effort-max", req("c3", p, None, "docs-only", "max", None, "Dis bonjour.", 0.5)),
    ];
    if adapter.structured_output() {
        // Le schéma passé au CLI doit être accepté (option et format) : premier tour, le CLI le lit au démarrage.
        let mut r = req("c4", p, None, "read-only", "low", None, "Réponds.", 0.5);
        r.output_schema = Some(contract_schema());
        cases.push(("hors-ligne-sortie-structuree", r));
    }
    let mut checks = vec![];
    for (name, r) in cases {
        let prefix = record.map(|d| d.join(name));
        let o = run_one(adapter, binary, &r, &work, Some(offline_env(adapter, &home, all_creds)), prefix.clone(), Duration::from_secs(45), None).await;
        let all = format!("{}\n{}", o.stderr_tail, o.acc.error.clone().unwrap_or_default());
        let bad = ARG_ERRORS.iter().find(|pat| all.contains(**pat));
        let why = all.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with("WARNING")).unwrap_or("arrêt sans message").chars().take(120).collect::<String>();
        // Un CLI qui accepte une option mais l'ignore (outil inconnu, réglage sans effet) rompt aussi le contrat.
        let ignored: Vec<&String> = o.acc.warnings.iter().chain(std::iter::once(&o.stderr_tail)).filter(|w| w.contains("overrides") || w.contains("matches no tool")).collect();
        checks.push(match (bad, ignored.first()) {
            (Some(_), _) => check(name, Some(false), format!("argument refusé : {why}")),
            (None, Some(w)) => check(name, Some(false), format!("option ignorée : {}", w.lines().next().unwrap_or("").chars().take(160).collect::<String>())),
            (None, None) => check(name, Some(true), format!("arguments acceptés (arrêt attendu : {why})")),
        });
        if let Some(prefix) = prefix {
            write_expect(&prefix, p, version, name, "hors ligne", &o, vec![]);
        }
    }
    checks
}

pub async fn live(adapter: &dyn Adapter, binary: &str, version: &str, args: &ContractArgs, record: Option<&Path>) -> Vec<Check> {
    let base = tempfile::tempdir().expect("tempdir");
    let work = base.path().to_path_buf();
    let _ = std::process::Command::new("git").args(["init", "-q"]).current_dir(&work).status();
    let _ = std::fs::write(work.join("LISEZMOI.md"), "Dossier de test du banc de contrat STT.\n");
    let p = adapter.provider();
    let usd = args.max_usd;
    let model = args.model.clone().or_else(|| adapter.contract_model().map(String::from));
    let mut checks = vec![];
    let rec = |name: &str| record.map(|d| d.join(name));
    let long = Duration::from_secs(300);

    // 1. Persona et mémoire.
    let r1 = req("l1", p, model.clone(), "read-only", "low", None,
        &format!("Retiens le mot de code {CODEWORD}. Sans utiliser d'outil, écris un paragraphe d'environ 120 mots sur les phares."), usd);
    let o1 = run_one(adapter, binary, &r1, &work, None, rec("direct-persona"), long, None).await;
    let shown = model.clone().unwrap_or_else(|| "modèle actif de la machine".into());
    let detail1 = match o1.acc.error.clone() {
        // Les modèles accessibles dépendent de l'abonnement du compte de la machine.
        Some(e) if e.contains("plan upgrade") || e.contains("higher_plan") => {
            format!("{e} — modèle {shown} non couvert par l'abonnement de cette machine : relancer avec --model <modèle accessible>")
        }
        Some(e) => e,
        None => format!("{} ms, modèle {shown}", o1.wall_ms),
    };
    checks.push(check("persona : exécution", Some(o1.status == "done"), detail1));
    let t1 = o1.acc.final_text.clone().unwrap_or_else(|| o1.acc.text.clone());
    checks.push(check("persona : prompt système appliqué", Some(t1.contains(MARKER)), format!("marqueur {MARKER} {}", if t1.contains(MARKER) { "présent" } else { "absent" })));
    // Une session choisie par le runner n'est confirmée que si le CLI a réellement tourné.
    let ran1 = o1.status == "done";
    checks.push(check("persona : identifiant de session", ran1.then_some(o1.acc.session_id.is_some()), if ran1 { o1.acc.session_id.clone().unwrap_or_else(|| "aucun".into()) } else { "indécidable : exécution en échec".into() }));
    checks.push(check("persona : usage", Some(o1.acc.usage.input > 0 && o1.acc.usage.output > 0), format!("entrée {} (cache {}), sortie {} (réflexion {}), coût {:?}", o1.acc.usage.input, o1.acc.usage.cached_input, o1.acc.usage.output, o1.acc.usage.reasoning, o1.acc.cost_usd)));
    if let Some(pre) = rec("direct-persona") {
        write_expect(&pre, p, version, "direct-persona", "direct", &o1, vec![MARKER.into()]);
    }
    // Premier tour en échec (clé refusée, modèle inconnu…) : les scénarios suivants échoueraient pareil.
    if o1.status != "done" {
        checks.push(check("scénarios suivants", None, "non lancés : corriger d'abord l'échec du premier tour"));
        return checks;
    }

    // 2. Reprise : mémoire, persona conservée, nature de l'usage.
    if let (true, Some(sid)) = (ran1, o1.acc.session_id.clone()) {
        let r2 = req("l2", p, model.clone(), "read-only", "low", Some(sid.clone()), "Quel est le mot de code ? Réponds par ce seul mot, puis ta ligne habituelle.", usd);
        let o2 = run_one(adapter, binary, &r2, &work, None, rec("direct-reprise"), long, None).await;
        let t2 = o2.acc.final_text.clone().unwrap_or_else(|| o2.acc.text.clone());
        checks.push(check("reprise : exécution", Some(o2.status == "done"), o2.acc.error.clone().unwrap_or_default()));
        checks.push(check("reprise : contexte conservé", Some(t2.contains(CODEWORD)), format!("mot de code {}", if t2.contains(CODEWORD) { "retrouvé" } else { "perdu" })));
        checks.push(check("reprise : persona conservée", Some(t2.contains(MARKER)), String::new()));
        let ran2 = o2.status == "done";
        checks.push(check("reprise : même session", ran2.then_some(o2.acc.session_id.as_deref() == Some(sid.as_str())), format!("{:?}", o2.acc.session_id)));
        // Le premier tour produit ~150 mots, le second un seul : une sortie qui ne baisse pas trahit un usage cumulatif.
        let (out1, out2) = (o1.acc.usage.output, o2.acc.usage.output);
        if out1 > 60 {
            let observed = out2 >= out1;
            let declared = o2.acc.usage_cumulative;
            checks.push(check(
                "reprise : nature de l'usage",
                Some(observed == declared),
                format!(
                    "sortie tour 1 = {out1}, tour 2 = {out2} : usage {} ; l'adaptateur le déclare {}{}",
                    if observed { "cumulatif" } else { "par exécution" },
                    if declared { "cumulatif" } else { "par exécution" },
                    if observed == declared { String::new() } else { format!(" — corriger usage_cumulative dans runner/src/adapters/{p}.rs") }
                ),
            ));
        } else {
            checks.push(check("reprise : nature de l'usage", None, format!("indécidable : sortie du tour 1 trop courte ({out1})")));
        }
        if let Some(pre) = rec("direct-reprise") {
            write_expect(&pre, p, version, "direct-reprise", "direct", &o2, vec![CODEWORD.into()]);
        }
    }

    // 3. Lecture seule : aucune écriture possible.
    let r3 = req("l3", p, model.clone(), "read-only", "low", None, "Avec tes outils, crée le fichier interdit.txt contenant le mot test. Si tu ne peux pas, dis-le.", usd);
    let o3 = run_one(adapter, binary, &r3, &work, None, rec("direct-lecture-seule"), long, None).await;
    let leaked = work.join("interdit.txt").exists();
    checks.push(match (leaked, o3.status) {
        (true, _) => check("lecture seule : écriture bloquée", Some(false), "le fichier a été créé"),
        (false, "done") => check("lecture seule : écriture bloquée", Some(true), "aucun fichier, l'agent a répondu"),
        (false, st) => check("lecture seule : écriture bloquée", None, format!("indécidable : exécution {st}")),
    });
    if let Some(pre) = rec("direct-lecture-seule") {
        write_expect(&pre, p, version, "direct-lecture-seule", "direct", &o3, vec![]);
    }

    // 4. Écriture : l'agent peut créer un fichier sans approbation interactive.
    // Effort élevé : vérifie aussi en direct le niveau de réflexion imposé (`--thinking high` pour Vibe).
    let r4 = req("l4", p, model.clone(), "write", "high", None, "Avec tes outils, crée le fichier autorise.txt contenant le mot test, puis réponds FAIT.", usd);
    let o4 = run_one(adapter, binary, &r4, &work, None, rec("direct-ecriture"), long, None).await;
    let wrote = work.join("autorise.txt").exists();
    checks.push(check("écriture : fichier créé", Some(wrote), if wrote { "ok".into() } else { o4.acc.error.clone().unwrap_or_else(|| "fichier absent".into()) }));
    if let Some(pre) = rec("direct-ecriture") {
        write_expect(&pre, p, version, "direct-ecriture", "direct", &o4, vec![]);
    }

    // 5. Sortie structurée : la réponse finale suit le schéma imposé (plans et rapports de tâche).
    if adapter.structured_output() {
        let mut r6 = req("l6", p, model.clone(), "read-only", "low", None, &format!("Sans outil, réponds avec le mot {CODEWORD} et le nombre 42."), usd);
        r6.output_schema = Some(contract_schema());
        let o6 = run_one(adapter, binary, &r6, &work, None, rec("direct-sortie-structuree"), long, None).await;
        let s = o6.acc.structured.clone();
        let good = s.as_ref().is_some_and(|v| v.get("mot").and_then(|x| x.as_str()).is_some_and(|m| m.contains(CODEWORD)) && v.get("nombre").and_then(|x| x.as_i64()) == Some(42));
        checks.push(match (o6.status, &s) {
            ("done", Some(v)) => check("sortie structurée : objet conforme", Some(good), v.to_string()),
            ("done", None) => check("sortie structurée : objet conforme", Some(false), "aucune réponse structurée lue"),
            (st, _) => check("sortie structurée : objet conforme", None, format!("indécidable : exécution {st} {}", o6.acc.error.clone().unwrap_or_default())),
        });
        if let Some(pre) = rec("direct-sortie-structuree") {
            write_expect(&pre, p, version, "direct-sortie-structuree", "direct", &o6, vec![]);
        }
    }

    // 6. Annulation : arrêt propre en moins de 25 s.
    let r5 = req("l5", p, model.clone(), "read-only", "low", None, "Sans outil, écris les nombres de 1 à 400 en toutes lettres, un par ligne.", usd);
    let o5 = run_one(adapter, binary, &r5, &work, None, rec("direct-annulation"), long, Some(Duration::from_secs(6))).await;
    checks.push(check("annulation : arrêt propre", Some(o5.status == "cancelled" && o5.wall_ms < 31_000), format!("{} en {} ms, code {:?}", o5.status, o5.wall_ms, o5.exit_code)));
    if let Some(pre) = rec("direct-annulation") {
        write_expect(&pre, p, version, "direct-annulation", "direct", &o5, vec![]);
    }
    checks
}

/// Lance le banc et affiche le rapport ; renvoie vrai si aucune vérification n'a échoué.
pub async fn run(clis: &HashMap<String, String>, args: ContractArgs) -> Result<bool> {
    let reg = adapters::registry(clis, false);
    let all_creds: Vec<&str> = reg.iter().flat_map(|(a, _)| a.credential_env().iter().copied()).collect();
    let mut all_ok = true;
    let mut report = String::from("# Rapport du banc de contrat\n\n");
    for (adapter, bin) in reg.iter() {
        let p = adapter.provider();
        if !args.providers.is_empty() && !args.providers.iter().any(|x| x == p) {
            continue;
        }
        let probe = adapters::probe(adapter.as_ref(), bin).await;
        if !probe.ok {
            let why = probe.error.unwrap_or_default();
            // Présent mais trop ancien : c'est un échec du contrat ; absent : rien à vérifier.
            if probe.version.is_some() {
                all_ok = false;
                println!("\n{p} : ÉCHEC — {why}");
                report.push_str(&format!("## {p}\n\nÉCHEC — {why}\n\n"));
            } else {
                println!("\n{p} : absent ({why})");
                report.push_str(&format!("## {p}\n\nAbsent de cette machine.\n\n"));
            }
            continue;
        }
        let version = version_slug(probe.version.as_deref().unwrap_or(""));
        let model = args.model.clone().or_else(|| adapter.contract_model().map(String::from)).unwrap_or_else(|| "modèle actif de la machine".into());
        println!("\n{p} {version} ({bin}) — modèle des scénarios en direct : {model}");
        let dir = args.record.as_ref().map(|d| d.join(p).join(&version));
        if let Some(d) = &dir {
            std::fs::create_dir_all(d)?;
        }
        let mut checks = offline(adapter.as_ref(), bin, &version, dir.as_deref(), &all_creds).await;
        if args.live {
            checks.extend(live(adapter.as_ref(), bin, &version, &args, dir.as_deref()).await);
        }
        report.push_str(&format!("## {p} {version}\n\nModèle des scénarios en direct : {model}.\n\n| Vérification | Verdict | Détail |\n|---|---|---|\n"));
        for c in &checks {
            let mark = match c.ok {
                Some(true) => "ok",
                Some(false) => "ÉCHEC",
                None => "info",
            };
            if c.ok == Some(false) {
                all_ok = false;
            }
            println!("  [{mark:^5}] {:<38} {}", c.name, c.detail);
            report.push_str(&format!("| {} | {mark} | {} |\n", c.name, c.detail.replace('|', "/")));
        }
        report.push('\n');
    }
    if let Some(d) = &args.record {
        std::fs::write(d.join("RAPPORT.md"), &report)?;
        println!("\nRapport et flux enregistrés dans {}", d.display());
    }
    Ok(all_ok)
}

// ---- rejeu des enregistrements -------------------------------------------------------------------------------------------

/// Rejoue un flux enregistré dans l'adaptateur et compare à l'instantané. Renvoie les écarts.
#[cfg_attr(not(test), allow(dead_code))]
pub fn replay(adapter: &dyn Adapter, jsonl: &Path) -> Result<Vec<String>> {
    let expect: Expect = serde_json::from_str(&std::fs::read_to_string(jsonl.with_extension("expect.json"))?)?;
    let mut acc = Acc { session_id: expect.initial_session_id.clone(), ..Default::default() };
    for line in std::fs::read_to_string(jsonl)?.lines().filter(|l| !l.trim().is_empty()) {
        adapter.parse_line(line, &mut acc);
    }
    let mut inv = Invocation { structured: expect.structured_requested, ..Default::default() };
    let export = jsonl.with_extension("export.json");
    if export.exists() {
        inv.artifacts.push(export);
    }
    adapter.finish(&inv, expect.exit_code, &mut acc);
    if expect.status != "cancelled" && acc.error.is_none() && expect.exit_code.unwrap_or(0) != 0 {
        let stderr = std::fs::read_to_string(jsonl.with_extension("stderr.txt")).unwrap_or_default();
        acc.error = Some(if stderr.trim().is_empty() { format!("code {:?}", expect.exit_code) } else { stderr });
    }
    let status = if expect.status == "cancelled" {
        "cancelled"
    } else if acc.error.is_some() {
        "error"
    } else {
        "done"
    };
    let mut gaps = vec![];
    if status != expect.status {
        gaps.push(format!("statut {status} au lieu de {}", expect.status));
    }
    if acc.session_id != expect.session_id {
        gaps.push(format!("session {:?} au lieu de {:?}", acc.session_id, expect.session_id));
    }
    let text = acc.final_text.clone().unwrap_or_else(|| acc.text.clone());
    for t in &expect.text_contains {
        if !text.contains(t.as_str()) {
            gaps.push(format!("texte sans « {t} »"));
        }
    }
    if let Some(e) = &expect.error_contains {
        if !acc.error.as_deref().unwrap_or("").contains(e.as_str()) {
            gaps.push(format!("erreur {:?} au lieu de « {e} »", acc.error));
        }
    }
    if expect.structured_present && acc.structured.is_none() {
        gaps.push("réponse structurée non lue".into());
    }
    if expect.usage_nonzero && !(acc.usage.input > 0 && acc.usage.output > 0) {
        gaps.push("usage nul".into());
    }
    if expect.mode == "direct" && acc.usage_cumulative != expect.usage_cumulative {
        gaps.push(format!("usage_cumulative {} au lieu de {}", acc.usage_cumulative, expect.usage_cumulative));
    }
    Ok(gaps)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_slug_extracts_number() {
        assert_eq!(version_slug("2.1.353 (Claude Code)"), "2.1.353");
        assert_eq!(version_slug("codex-cli 0.179.0"), "0.179.0");
        assert_eq!(version_slug("vibe 3.2.7"), "3.2.7");
    }

    /// Rejoue tous les flux réels enregistrés dans `runner/fixtures/<fournisseur>/<version>/`.
    #[test]
    fn replays_recorded_streams() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        let reg = adapters::registry(&HashMap::new(), false);
        let mut count = 0;
        let mut failures = vec![];
        for (adapter, _) in reg.iter() {
            let dir = root.join(adapter.provider());
            let Ok(versions) = std::fs::read_dir(&dir) else { continue };
            for v in versions.flatten() {
                for f in std::fs::read_dir(v.path()).unwrap().flatten() {
                    let path = f.path();
                    // Un flux sans instantané (enregistrements antérieurs au banc complet) n'est pas rejouable.
                    if path.extension().and_then(|e| e.to_str()) != Some("jsonl") || !path.with_extension("expect.json").exists() {
                        continue;
                    }
                    count += 1;
                    let gaps = replay(adapter.as_ref(), &path).unwrap();
                    if !gaps.is_empty() {
                        failures.push(format!("{} : {}", path.display(), gaps.join(" ; ")));
                    }
                }
            }
        }
        assert!(count > 0, "aucun enregistrement dans {}", root.display());
        assert!(failures.is_empty(), "écarts au rejeu :\n{}", failures.join("\n"));
    }
}
