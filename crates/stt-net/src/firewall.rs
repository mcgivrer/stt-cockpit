//! Ouverture des ports du serveur embarqué sur le réseau local, selon l'OS.
//!
//! Ce module ne lance rien : il construit les commandes, que l'application de bureau exécute. Toutes les valeurs
//! insérées dans les commandes sont des nombres ou des chemins mis en forme ici ; rien ne vient du réseau.
//!
//! - Windows : règles entrantes du pare-feu, limitées au programme et aux profils Privé et Domaine. L'installeur les pose
//!   (il est déjà élevé) ; l'application sait les reposer, en demandant l'élévation (UAC).
//! - macOS : rien à exécuter. Le système demande lui-même l'autorisation (réseau local, connexions entrantes) ; l'app
//!   déclare `NSLocalNetworkUsageDescription` et `NSBonjourServices`.
//! - Linux : ufw ou firewalld s'ils sont actifs, via pkexec (fenêtre d'authentification de polkit).

use base64::Engine;

pub const RULE: &str = "STT Cockpit";
pub const RULE_MDNS: &str = "STT Cockpit mDNS";
pub const MDNS_PORT: u16 = 5353;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cmd {
    pub program: String,
    pub args: Vec<String>,
}

impl Cmd {
    fn new(program: &str, args: &[&str]) -> Self {
        Self { program: program.into(), args: args.iter().map(|s| s.to_string()).collect() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinuxFirewall {
    Ufw,
    Firewalld,
}

// ---- Windows ------------------------------------------------------------------------------------------------------------------

/// Chaîne PowerShell entre apostrophes.
fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// `-EncodedCommand` : UTF-16LE en base64, aucun guillemet à échapper.
fn ps_encoded(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Script qui (re)pose les deux règles : TCP du serveur (programme Node) et UDP 5353 de l'annonce (programme de l'app).
pub fn windows_rules_script(port: u16, server_program: &str, app_program: &str) -> String {
    format!(
        "$ErrorActionPreference = 'Stop'\n\
         Get-NetFirewallRule -DisplayName {r} -ErrorAction SilentlyContinue | Remove-NetFirewallRule\n\
         Get-NetFirewallRule -DisplayName {m} -ErrorAction SilentlyContinue | Remove-NetFirewallRule\n\
         New-NetFirewallRule -DisplayName {r} -Direction Inbound -Action Allow -Profile Private,Domain -Program {sp} -Protocol TCP -LocalPort {port} | Out-Null\n\
         New-NetFirewallRule -DisplayName {m} -Direction Inbound -Action Allow -Profile Private,Domain -Program {ap} -Protocol UDP -LocalPort {MDNS_PORT} | Out-Null\n",
        r = ps_quote(RULE),
        m = ps_quote(RULE_MDNS),
        sp = ps_quote(server_program),
        ap = ps_quote(app_program),
    )
}

/// Commande qui demande l'élévation (UAC) puis pose les règles. Code de sortie 0 : règles posées.
pub fn windows_open(port: u16, server_program: &str, app_program: &str) -> Cmd {
    let inner = ps_encoded(&windows_rules_script(port, server_program, app_program));
    let outer = format!(
        "$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','{inner}'; exit $p.ExitCode"
    );
    Cmd::new("powershell.exe", &["-NoProfile", "-NonInteractive", "-EncodedCommand", &ps_encoded(&outer)])
}

/// Vérifie, sans élévation, que la règle du serveur existe pour ce port. Code 0 : présente.
pub fn windows_check(port: u16) -> Cmd {
    let script = format!(
        "$r = Get-NetFirewallRule -DisplayName {} -ErrorAction SilentlyContinue | Get-NetFirewallPortFilter | Where-Object {{ $_.LocalPort -eq '{port}' }}; if ($r) {{ exit 0 }} else {{ exit 1 }}",
        ps_quote(RULE)
    );
    Cmd::new("powershell.exe", &["-NoProfile", "-NonInteractive", "-EncodedCommand", &ps_encoded(&script)])
}

// ---- Linux --------------------------------------------------------------------------------------------------------------------

/// Sondes sans droits particuliers : code 0 si le pare-feu est actif.
pub fn linux_detect() -> Vec<(LinuxFirewall, Cmd)> {
    vec![
        (LinuxFirewall::Ufw, Cmd::new("systemctl", &["is-active", "--quiet", "ufw"])),
        (LinuxFirewall::Firewalld, Cmd::new("systemctl", &["is-active", "--quiet", "firewalld"])),
    ]
}

/// Ouverture via pkexec : une seule authentification pour toutes les règles.
pub fn linux_open(fw: LinuxFirewall, port: u16) -> Cmd {
    let script = match fw {
        LinuxFirewall::Ufw => format!("ufw allow {port}/tcp comment '{RULE}' && ufw allow {MDNS_PORT}/udp comment '{RULE_MDNS}'"),
        LinuxFirewall::Firewalld => format!("firewall-cmd --permanent --add-port={port}/tcp && firewall-cmd --permanent --add-service=mdns && firewall-cmd --reload"),
    };
    Cmd::new("pkexec", &["/bin/sh", "-c", &script])
}

// ---- macOS --------------------------------------------------------------------------------------------------------------------

/// État du pare-feu applicatif, lisible sans droits.
pub fn macos_state() -> Cmd {
    Cmd::new("/usr/libexec/ApplicationFirewall/socketfilterfw", &["--getglobalstate"])
}

/// « Firewall is enabled. (State = 1) » ou « … disabled. (State = 0) ».
pub fn macos_enabled(output: &str) -> bool {
    output.contains("State = 1") || output.contains("State = 2") || output.to_lowercase().contains("enabled")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode(b64: &str) -> String {
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64).unwrap();
        let units: Vec<u16> = bytes.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16(&units).unwrap()
    }

    #[test]
    fn windows_open_elevates_once_and_quotes_paths() {
        let c = windows_open(7443, r"C:\Program Files\STT Cockpit\stt-node.exe", r"C:\Program Files\STT Cockpit\l'app.exe");
        assert_eq!(c.program, "powershell.exe");
        let outer = decode(c.args.last().unwrap());
        assert!(outer.contains("-Verb RunAs -Wait"), "{outer}");
        let inner_b64 = outer.split("'-EncodedCommand','").nth(1).unwrap().split('\'').next().unwrap();
        let inner = decode(inner_b64);
        assert!(inner.contains(r"-Program 'C:\Program Files\STT Cockpit\stt-node.exe' -Protocol TCP -LocalPort 7443"), "{inner}");
        assert!(inner.contains(r"-Program 'C:\Program Files\STT Cockpit\l''app.exe' -Protocol UDP -LocalPort 5353"), "{inner}");
        assert!(inner.contains("-Profile Private,Domain"));
        assert!(decode(windows_check(7443).args.last().unwrap()).contains("$_.LocalPort -eq '7443'"));
    }

    #[test]
    fn linux_and_macos() {
        assert_eq!(
            linux_open(LinuxFirewall::Ufw, 7443).args,
            vec!["/bin/sh", "-c", "ufw allow 7443/tcp comment 'STT Cockpit' && ufw allow 5353/udp comment 'STT Cockpit mDNS'"]
        );
        assert!(linux_open(LinuxFirewall::Firewalld, 7443).args[2].contains("--add-port=7443/tcp && firewall-cmd --permanent --add-service=mdns && firewall-cmd --reload"));
        assert_eq!(linux_detect().len(), 2);
        assert!(macos_enabled("Firewall is enabled. (State = 1)"));
        assert!(!macos_enabled("Firewall is disabled. (State = 0)"));
    }
}
