// Cible des releases (RG_23_01) : le runner l'annonce au cockpit, qui lui propose le binaire de cette cible.
// Un runner compilé depuis les sources avec la glibc ou MinGW annonce la cible publiée équivalente : le binaire
// Linux publié est statique (musl) et tourne sur toute distribution ; celui de Windows est en MSVC.
fn main() {
    let target = std::env::var("TARGET").expect("TARGET");
    let release = target.replace("-linux-gnu", "-linux-musl").replace("-windows-gnu", "-windows-msvc");
    println!("cargo:rustc-env=STT_TARGET={release}");
    // Clés publiques des releases, embarquées (RG_23_08).
    println!("cargo:rerun-if-changed=../pack/config/runner-release-keys.txt");
    println!("cargo:rerun-if-changed=build.rs");
}
