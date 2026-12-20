// Les commandes de l'application ne sont ouvertes qu'à son interface locale (capabilities/default.json) ; les pages
// servies par un serveur (capabilities/remote.json) ne reçoivent que tray_update, qui alimente la barre d'état et
// vérifie l'origine de la page (RG_37_59).
const COMMANDS: &[&str] = &[
    "check_server",
    "open_server",
    "embedded_state",
    "start_embedded",
    "stop_embedded",
    "firewall_status",
    "open_firewall",
    "update_state",
    "set_update_settings",
    "check_update_now",
    "tray_update",
];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("échec du script de construction Tauri");
}
