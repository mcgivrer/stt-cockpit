#!/usr/bin/env bash
# Installe tout ce qu'il faut pour travailler sur le cockpit STT : Node et les dépendances npm, Rust et les crates cargo.
# Debian et Ubuntu (WSL 2 compris), macOS. Sous Windows, passer par WSL.
#
#   bash scripts/install-deps.sh                  # Node, npm (server, pack), Rust, crates du runner et de stt-net
#   bash scripts/install-deps.sh --desktop        # en plus : WebKitGTK, crates et Node embarqué de l'application de bureau
#   bash scripts/install-deps.sh --e2e            # en plus : Python, Playwright et Chromium pour e2e/interface
#   bash scripts/install-deps.sh --all            # les deux
#   bash scripts/install-deps.sh --check          # puis les vérifications du dépôt : npm test, tsc, cargo test
#   bash scripts/install-deps.sh --build-desktop  # --desktop, puis le paquet de l'application (.deb, .app)
#   bash scripts/install-deps.sh --no-system      # sans sudo : dit ce qui manque au système au lieu de l'installer
#
# Il n'installe que ce qui manque et se relance sans risque : Node passe par nvm (version de .nvmrc, à côté du Node du
# système), Rust par rustup. Les dépendances npm suivent package-lock.json (npm ci), les crates les Cargo.lock.
set -eo pipefail   # pas de -u : nvm ne le supporte pas

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP=0 E2E=0 CHECK=0 BUILD=0 SYSTEM=1
for a in "$@"; do
  case "$a" in
    --desktop) DESKTOP=1 ;;
    --e2e) E2E=1 ;;
    --all) DESKTOP=1; E2E=1 ;;
    --check) CHECK=1 ;;
    --build-desktop) DESKTOP=1; BUILD=1 ;;
    --no-system) SYSTEM=0 ;;
    -h|--help) sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Option inconnue : $a (voir --help)" >&2; exit 2 ;;
  esac
done

etape() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok() { printf '    \033[32m✓\033[0m %s\n' "$*"; }
note() { printf '    \033[33m!\033[0m %s\n' "$*"; }
stop() { printf '\n\033[31mArrêt : %s\033[0m\n' "$*" >&2; exit 1; }

# --- 0. Système ----------------------------------------------------------------------------------------------------
etape "Système"
OS='' WSL=0
case "$(uname -s)" in
  Darwin) OS=macos; ok "macOS $(sw_vers -productVersion 2>/dev/null)" ;;
  Linux)
    [ -r /etc/os-release ] && . /etc/os-release
    case " ${ID:-} ${ID_LIKE:-} " in
      *" debian "*|*" ubuntu "*) OS=debian; ok "${PRETTY_NAME:-$ID}" ;;
      *) OS=linux; note "${PRETTY_NAME:-Linux} : les paquets du système ne sont pas installés par ce script (il vise Debian, Ubuntu et macOS)." ;;
    esac
    if grep -qiE 'microsoft|wsl' /proc/version 2>/dev/null; then
      WSL=1; ok "WSL détecté"
      case "$REPO" in
        /mnt/[a-z]/*) note "le dépôt est sur le disque Windows ($REPO) : npm et cargo y sont bien plus lents. Mieux vaut le cloner dans WSL (~/…)." ;;
      esac
    fi ;;
  MINGW*|MSYS*|CYGWIN*) stop "sous Windows, ce script tourne dans WSL 2 (Ubuntu) : wsl --install -d Ubuntu-24.04, puis clone le dépôt dans WSL." ;;
  *) stop "système $(uname -s) non pris en charge." ;;
esac
case "$(uname -m)" in x86_64|amd64|aarch64|arm64) ;; *) stop "architecture $(uname -m) non prise en charge (x86_64 ou arm64)." ;; esac

# --- 1. Paquets du système ------------------------------------------------------------------------------------------
etape "Paquets du système"
SUDO=sudo; [ "$(id -u)" -eq 0 ] && SUDO=
if [ "$OS" = debian ]; then
  # Compilateur C (ring, dans le runner et stt-net), outils de base ; git pour les projets et les tests.
  PKGS=(build-essential pkg-config curl git ca-certificates)
  # Application de bureau : WebKitGTK 4.1 (Tauri 2), appindicator (le .deb déclare cette dépendance pour l'icône de la
  # barre d'état), patchelf et xdg-utils pour l'AppImage.
  [ "$DESKTOP" -eq 1 ] && PKGS+=(file wget libwebkit2gtk-4.1-dev libssl-dev libxdo-dev librsvg2-dev libayatana-appindicator3-dev patchelf xdg-utils)
  [ "$E2E" -eq 1 ] && PKGS+=(python3 python3-venv python3-pip)
  missing=()
  for p in "${PKGS[@]}"; do
    dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'install ok installed' || missing+=("$p")
  done
  if [ ${#missing[@]} -eq 0 ]; then
    ok "déjà installés"
  elif [ "$SYSTEM" -eq 0 ]; then
    note "manquent (--no-system, rien n'est installé) : ${missing[*]}"
    note "à installer à la main : sudo apt-get install -y ${missing[*]}"
  else
    if [ -n "$SUDO" ] && ! command -v sudo >/dev/null; then stop "sudo absent : installe en root ${missing[*]}"; fi
    note "à installer : ${missing[*]}"
    [ -n "$SUDO" ] && note "sudo va demander ton mot de passe$( [ "$WSL" -eq 1 ] && echo ' Linux (celui de WSL)')."
    $SUDO apt-get update
    if ! $SUDO apt-get install -y "${missing[@]}"; then
      if [ "$DESKTOP" -eq 1 ] && ! apt-cache show libwebkit2gtk-4.1-dev >/dev/null 2>&1; then
        stop "libwebkit2gtk-4.1-dev introuvable : il faut Ubuntu 22.04 ou plus récent (ou Debian 12). Sous WSL : wsl --install -d Ubuntu-24.04"
      fi
      stop "l'installation des paquets a échoué (voir ci-dessus)."
    fi
    ok "installés"
  fi
elif [ "$OS" = macos ]; then
  # Outils en ligne de commande de Xcode : compilateur, git, et le SDK dont WebKit pour l'application de bureau.
  if xcode-select -p >/dev/null 2>&1; then
    ok "outils en ligne de commande de Xcode : $(xcode-select -p)"
  elif [ "$SYSTEM" -eq 0 ]; then
    note "outils en ligne de commande de Xcode absents (--no-system) : xcode-select --install"
  else
    xcode-select --install >/dev/null 2>&1 || true
    stop "macOS installe les outils en ligne de commande de Xcode (fenêtre ouverte) : relance ce script une fois l'installation finie."
  fi
  [ "$E2E" -eq 1 ] && ! command -v python3 >/dev/null && stop "python3 absent : il vient avec les outils de Xcode, ou brew install python."
else
  for c in cc git curl; do command -v "$c" >/dev/null || note "$c absent : à installer avec le gestionnaire de paquets du système."; done
  [ "$DESKTOP" -eq 1 ] && note "application de bureau : WebKitGTK 4.1 et ses en-têtes, voir docs/desktop.md (prérequis Tauri)."
fi
command -v git >/dev/null || stop "git absent : il faut git pour nvm, les projets et les tests."
command -v curl >/dev/null || stop "curl absent."

# --- 2. Node (nvm) --------------------------------------------------------------------------------------------------
etape "Node"
WANT="$(tr -d ' \n\r' < "$REPO/.nvmrc")"
node_ok() {
  command -v node >/dev/null || return 1
  local v; v="$(node -p 'process.versions.node' 2>/dev/null)" || return 1
  local maj min; IFS=. read -r maj min _ <<< "$v"
  [ "$maj" -gt 22 ] || { [ "$maj" -eq 22 ] && [ "$min" -ge 18 ]; }
}
case "${SHELL##*/}" in zsh) PROFILE_FILE="$HOME/.zshrc" ;; *) PROFILE_FILE="$HOME/.bashrc" ;; esac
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
    note "installation de nvm $tag (chargé par $PROFILE_FILE)"
    curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/$tag/install.sh" \
      | PROFILE="$PROFILE_FILE" GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master bash >/dev/null \
      || stop "installation de nvm échouée."
    . "$NVM_DIR/nvm.sh" --no-use
  fi
  nvm install "$WANT" >/dev/null || stop "nvm install $WANT a échoué (nodejs.org injoignable ?)."
  nvm alias default "$WANT" >/dev/null
  nvm use "$WANT" >/dev/null || stop "nvm use $WANT a échoué."
  node_ok || stop "Node $(node -v) toujours trop ancien après nvm."
  ok "Node $(node -v) installé avec nvm, version par défaut des nouveaux terminaux"
fi
set -e
ok "npm $(npm -v)"

# --- 3. Dépendances npm ---------------------------------------------------------------------------------------------
etape "Dépendances npm (serveur, pack, outils de l'interface et de l'application)"
cd "$REPO"
# npm ci : exactement les versions de package-lock.json, node_modules refait à neuf.
if ! npm ci --no-audit --no-fund; then
  stop "npm ci a échoué. Si package.json a changé sans package-lock.json, lance npm install puis commite le nouveau package-lock.json."
fi
ok "npm ci"

# --- 4. Rust (rustup) -----------------------------------------------------------------------------------------------
etape "Rust"
[ -s "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
if ! command -v cargo >/dev/null; then
  note "installation de Rust stable (rustup)"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable >/dev/null \
    || stop "installation de rustup échouée (sh.rustup.rs injoignable ?)."
  . "$HOME/.cargo/env"
fi
rv="$(rustc --version | awk '{print $2}')"
IFS=. read -r rmaj rmin _ <<< "$rv"
if [ "$rmaj" -eq 1 ] && [ "$rmin" -lt 85 ]; then
  if command -v rustup >/dev/null; then note "Rust $rv trop ancien : mise à jour"; rustup update stable >/dev/null; rustup default stable >/dev/null
  else stop "Rust $rv trop ancien (1.85 au moins) et pas installé par rustup : mets-le à jour."; fi
fi
ok "$(rustc --version)"
ok "$(cargo --version)"

# --- 5. Crates cargo ------------------------------------------------------------------------------------------------
etape "Crates cargo"
cargo fetch --locked --quiet || stop "cargo fetch a échoué (workspace racine)."
ok "workspace racine : runner, stt-net"
if [ "$DESKTOP" -eq 1 ]; then
  cargo fetch --locked --quiet --manifest-path desktop/src-tauri/Cargo.toml || stop "cargo fetch a échoué (application de bureau)."
  ok "application de bureau (desktop/src-tauri, workspace à part)"
fi

# --- 6. Application de bureau ---------------------------------------------------------------------------------------
if [ "$DESKTOP" -eq 1 ]; then
  etape "Serveur regroupé et Node embarqué de l'application (sidecar)"
  if ! npm run desktop:prepare; then
    # nodejs.org injoignable (proxy, hors ligne) : le Node local, déjà vérifié en 22.18 ou plus, fait l'affaire.
    note "téléchargement du Node officiel impossible : copie du Node local ($(command -v node))"
    npm run desktop:prepare -- --node "$(command -v node)"
  fi
  ok "desktop/src-tauri/binaries et resources prêts"
fi

# --- 7. Tests de l'interface (Python, Playwright) -------------------------------------------------------------------
if [ "$E2E" -eq 1 ]; then
  etape "Tests de l'interface : Python, Playwright, Chromium"
  # Environnement Python propre au dépôt (.venv) : Ubuntu 24.04 refuse pip hors d'un environnement (PEP 668).
  [ -x "$REPO/.venv/bin/python" ] || python3 -m venv "$REPO/.venv" || stop "python3 -m venv a échoué (paquet python3-venv ?)."
  "$REPO/.venv/bin/python" -m pip install --quiet --upgrade pip
  "$REPO/.venv/bin/python" -m pip install --quiet playwright websockets
  ok "$("$REPO/.venv/bin/python" -m pip show playwright | awk '/^Version/{print "playwright " $2}'), websockets dans .venv"
  if [ "$OS" = debian ]; then
    if [ "$SYSTEM" -eq 1 ]; then
      # Bibliothèques du système dont Chromium a besoin (installées par apt, d'où sudo).
      $SUDO "$REPO/.venv/bin/python" -m playwright install-deps chromium >/dev/null || stop "playwright install-deps chromium a échoué."
      ok "bibliothèques système de Chromium"
    else
      note "bibliothèques système de Chromium non installées (--no-system) : sudo .venv/bin/python -m playwright install-deps chromium"
    fi
  fi
  "$REPO/.venv/bin/python" -m playwright install chromium >/dev/null || stop "playwright install chromium a échoué (cdn.playwright.dev injoignable ?)."
  ok "Chromium pour Playwright"
fi

# --- 8. Vérifications du dépôt --------------------------------------------------------------------------------------
if [ "$CHECK" -eq 1 ]; then
  etape "Vérifications du dépôt"
  cargo build -p stt-runner   # npm test essaie aussi le vrai runner quand il est compilé
  npm test
  ok "npm test"
  (cd server && npx tsc --noEmit)
  ok "tsc --noEmit"
  cargo test
  ok "cargo test"
fi

# --- 9. Construction de l'application -------------------------------------------------------------------------------
if [ "$BUILD" -eq 1 ]; then
  etape "Construction de l'application de bureau (première fois : 10 à 20 min)"
  npm run desktop:build
  ok "construite dans desktop/src-tauri/target/release/bundle/"
fi

etape "Prêt"
echo "    Node $(node -v), npm $(npm -v), $(rustc --version | awk '{print "Rust " $2}')$( [ "$E2E" -eq 1 ] && echo ', Playwright dans .venv')"
cat <<EOF
    Ouvre un nouveau terminal (ou : source $PROFILE_FILE) pour avoir Node $WANT et cargo dans le PATH, puis :
      npm test && cargo test       # vérifications
      npm run server               # serveur sur http://127.0.0.1:7420
      cargo build -p stt-runner    # runner
EOF
if [ "$DESKTOP" -eq 1 ]; then
  cat <<EOF
      npm run desktop:dev          # application de bureau en développement$( [ "$WSL" -eq 1 ] && echo ', fenêtre ouverte sous Windows (WSLg)')
      npm run desktop:build        # paquet de l'application (.deb sous Linux)
EOF
fi
if [ "$E2E" -eq 1 ]; then
  cat <<EOF
      source .venv/bin/activate    # puis : python3 e2e/interface/w1_connexion_accueil.py (voir e2e/README.md)
EOF
fi
if [ "$WSL" -eq 1 ] && [ "$DESKTOP" -eq 1 ]; then
  [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ] || note "pas d'affichage (WSLg) : la construction marche, pas l'ouverture de la fenêtre. Mets WSL à jour depuis Windows : wsl --update"
  cat <<EOF
    Sous WSL :
      - l'application passe d'elle-même GTK en X11 (icône dans la barre des tâches de Windows) et WebKitGTK sans DMA-BUF
        (sinon fenêtre blanche avec certains pilotes) ; GDK_BACKEND ou WEBKIT_DISABLE_DMABUF_RENDERER posés à la main priment ;
      - pas d'icône dans la barre d'état (pas d'hôte sous WSLg) : fermer la fenêtre quitte l'application ;
      - « Ouvrir au réseau local » : les runners des autres machines ne joignent WSL qu'en réseau miroir
        (networkingMode=mirrored dans %UserProfile%\\.wslconfig).
EOF
fi
