#!/usr/bin/env bash
# Prépare une machine Debian ou Ubuntu, WSL 2 compris, pour construire l'application de bureau (desktop/).
#
#   bash scripts/setup-desktop-linux.sh            # prérequis, dépendances npm, Node embarqué
#   bash scripts/setup-desktop-linux.sh --build    # puis construit le paquet .deb
#
# Ce qu'il installe, seulement s'il manque :
#   - paquets système (sudo) : WebKitGTK 4.1, compilateur C, outils de paquet ;
#   - Node 22 avec nvm (version lue dans .nvmrc), sans toucher au Node du système ;
#   - Rust stable avec rustup.
# Puis : npm install, npm run desktop:prepare (Node officiel du sidecar, SHA-256 vérifiée).
# On peut le relancer sans risque : ce qui est déjà là est laissé tel quel.
set -eo pipefail   # pas de -u : nvm ne le supporte pas

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD=0
for a in "$@"; do
  case "$a" in
    --build) BUILD=1 ;;
    -h|--help) sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Option inconnue : $a (voir --help)" >&2; exit 2 ;;
  esac
done

etape() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok() { printf '    \033[32m✓\033[0m %s\n' "$*"; }
note() { printf '    \033[33m!\033[0m %s\n' "$*"; }
stop() { printf '\n\033[31mArrêt : %s\033[0m\n' "$*" >&2; exit 1; }

# --- 0. Système ----------------------------------------------------------------------------------------------------
etape "Système"
[ -r /etc/os-release ] || stop "système inconnu (pas de /etc/os-release)."
. /etc/os-release
case " ${ID:-} ${ID_LIKE:-} " in
  *" debian "*|*" ubuntu "*) ok "${PRETTY_NAME:-$ID}" ;;
  *) stop "ce script vise Debian et Ubuntu ; pour ${PRETTY_NAME:-$ID}, voir docs/desktop.md (prérequis Tauri)." ;;
esac
WSL=0
if grep -qiE 'microsoft|wsl' /proc/version 2>/dev/null; then
  WSL=1
  ok "WSL détecté"
  if [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]; then ok "affichage WSLg disponible (les fenêtres s'ouvrent sous Windows)"
  else note "pas d'affichage (WSLg) : la construction marche, pas l'ouverture de la fenêtre. Mets WSL à jour depuis Windows : wsl --update"; fi
  case "$REPO" in
    /mnt/[a-z]/*) note "le dépôt est sur le disque Windows ($REPO) : npm et cargo y sont bien plus lents. Mieux vaut le cloner dans WSL (~/…)." ;;
  esac
fi
[ "$(uname -m)" = x86_64 ] || [ "$(uname -m)" = aarch64 ] || stop "architecture $(uname -m) non prise en charge (x86_64 ou aarch64)."

# --- 1. Paquets système ---------------------------------------------------------------------------------------------
etape "Paquets système"
# WebKitGTK 4.1 (Tauri 2), compilateur et en-têtes ; appindicator, dont le paquet .deb déclare la dépendance pour
# l'icône de la barre d'état ; patchelf et xdg-utils pour l'AppImage ; git pour les projets.
PKGS=(build-essential pkg-config curl wget file git ca-certificates libwebkit2gtk-4.1-dev libssl-dev libxdo-dev librsvg2-dev libayatana-appindicator3-dev patchelf xdg-utils)
missing=()
for p in "${PKGS[@]}"; do
  dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || missing+=("$p")
done
if [ ${#missing[@]} -eq 0 ]; then
  ok "déjà installés"
else
  SUDO=sudo; [ "$(id -u)" -eq 0 ] && SUDO=
  if [ -n "$SUDO" ] && ! command -v sudo >/dev/null; then stop "sudo absent : installe en root ${missing[*]}"; fi
  note "à installer : ${missing[*]}"
  [ -n "$SUDO" ] && note "sudo va demander ton mot de passe Linux (celui de WSL)."
  $SUDO apt-get update
  if ! $SUDO apt-get install -y "${missing[@]}"; then
    apt-cache show libwebkit2gtk-4.1-dev >/dev/null 2>&1 || stop "libwebkit2gtk-4.1-dev introuvable : il faut Ubuntu 22.04 ou plus récent (ou Debian 12). Sous WSL : wsl --install -d Ubuntu-24.04"
    stop "l'installation des paquets a échoué (voir ci-dessus)."
  fi
  ok "installés"
fi

# --- 2. Node 22 (nvm) -----------------------------------------------------------------------------------------------
etape "Node"
WANT="$(tr -d ' \n\r' < "$REPO/.nvmrc")"
node_ok() {
  command -v node >/dev/null || return 1
  local v; v="$(node -p 'process.versions.node' 2>/dev/null)" || return 1
  local maj min; IFS=. read -r maj min _ <<< "$v"
  [ "$maj" -gt 22 ] || { [ "$maj" -eq 22 ] && [ "$min" -ge 18 ]; }
}
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
# Un nvm commun en lecture seule (installé pour toute la machine) : on prend le sien, dans ~/.nvm.
if [ -d "$NVM_DIR" ] && [ ! -w "$NVM_DIR" ]; then export NVM_DIR="$HOME/.nvm"; fi
set +e   # nvm n'est pas fait pour « set -e » : chaque étape est vérifiée à la main
# nvm déjà installé : on le charge, il passe devant le Node du système.
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" --no-use
if [ -s "$NVM_DIR/nvm.sh" ] && nvm ls "$WANT" >/dev/null 2>&1; then nvm use "$WANT" >/dev/null; fi
if node_ok; then
  ok "Node $(node -v) ($(command -v node))"
else
  [ -n "$(command -v node || true)" ] && note "Node $(node -v) trop ancien : Node $WANT via nvm, à côté (celui du système reste)."
  if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    # Dernière version publiée de nvm, d'après ses étiquettes git (pas de limite d'appels comme l'API GitHub).
    tag="$(git ls-remote --tags --refs https://github.com/nvm-sh/nvm.git 'v*' | sed 's#.*/##' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)"
    [ -n "$tag" ] || stop "version de nvm introuvable (github.com injoignable ?)."
    note "installation de nvm $tag"
    curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/$tag/install.sh" \
      | PROFILE="$HOME/.bashrc" GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master bash >/dev/null \
      || stop "installation de nvm échouée."
    . "$NVM_DIR/nvm.sh" --no-use
  fi
  nvm install "$WANT" >/dev/null || stop "nvm install $WANT a échoué."
  nvm alias default "$WANT" >/dev/null
  nvm use "$WANT" >/dev/null || stop "nvm use $WANT a échoué."
  node_ok || stop "Node $(node -v) toujours trop ancien après nvm."
  ok "Node $(node -v) installé avec nvm, version par défaut des nouveaux terminaux"
fi
set -e

# --- 3. Rust ----------------------------------------------------------------------------------------------------
etape "Rust"
[ -s "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
if ! command -v cargo >/dev/null; then
  note "installation de Rust stable (rustup)"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable >/dev/null
  . "$HOME/.cargo/env"
fi
rv="$(rustc --version | awk '{print $2}')"
IFS=. read -r rmaj rmin _ <<< "$rv"
if [ "$rmaj" -eq 1 ] && [ "$rmin" -lt 85 ]; then
  if command -v rustup >/dev/null; then note "Rust $rv trop ancien : mise à jour"; rustup update stable >/dev/null; rustup default stable >/dev/null
  else stop "Rust $rv trop ancien (1.85 au moins) et pas installé par rustup : mets-le à jour."; fi
fi
ok "$(rustc --version)"

# --- 4. Dépendances du dépôt -------------------------------------------------------------------------------------
etape "Dépendances npm"
cd "$REPO"
npm install --no-audit --no-fund
ok "npm install"

etape "Serveur regroupé et Node embarqué (sidecar)"
if ! npm run desktop:prepare; then
  # nodejs.org injoignable (proxy, hors ligne) : le Node local, déjà vérifié en 22.18 ou plus, fait l'affaire.
  note "téléchargement du Node officiel impossible : copie du Node local ($(command -v node))"
  npm run desktop:prepare -- --node "$(command -v node)"
fi
ok "desktop/src-tauri/binaries et resources prêts"

# --- 5. Construction -------------------------------------------------------------------------------------------
if [ "$BUILD" -eq 1 ]; then
  etape "Construction du paquet .deb (première fois : 10 à 20 min)"
  npm run desktop:build
  deb="$(ls -t desktop/src-tauri/target/release/bundle/deb/*.deb 2>/dev/null | head -1 || true)"
  ok "construit : ${deb:-desktop/src-tauri/target/release/bundle/}"
fi

etape "Prêt"
cat <<EOF
    Ouvre un nouveau terminal (ou : source ~/.bashrc) pour avoir Node $WANT et cargo dans le PATH, puis :
      npm run desktop:dev      # l'application en développement, fenêtre ouverte$( [ "$WSL" -eq 1 ] && echo ' sous Windows (WSLg)')
      npm run desktop:build    # paquet .deb dans desktop/src-tauri/target/release/bundle/deb/
EOF
if [ "$WSL" -eq 1 ]; then
  cat <<EOF
    Sous WSL :
      - l'application passe d'elle-même GTK en X11 (icône dans la barre des tâches de Windows) et WebKitGTK sans DMA-BUF
        (sinon fenêtre blanche avec certains pilotes) ; GDK_BACKEND ou WEBKIT_DISABLE_DMABUF_RENDERER posés à la main priment ;
      - pas d'icône dans la barre d'état (pas d'hôte sous WSLg) : fermer la fenêtre quitte l'application ;
      - « Ouvrir au réseau local » : les runners des autres machines ne joignent WSL qu'en réseau miroir
        (networkingMode=mirrored dans %UserProfile%\\.wslconfig).
EOF
fi
