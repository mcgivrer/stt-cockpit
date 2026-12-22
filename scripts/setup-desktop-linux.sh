#!/usr/bin/env bash
# Prépare une machine Debian ou Ubuntu, WSL 2 compris, pour construire l'application de bureau (desktop/).
# Raccourci de scripts/install-deps.sh, gardé pour la documentation et les habitudes :
#
#   bash scripts/setup-desktop-linux.sh            # = bash scripts/install-deps.sh --desktop
#   bash scripts/setup-desktop-linux.sh --build    # = bash scripts/install-deps.sh --build-desktop (paquet .deb)
#
# Les autres options passent telles quelles (--e2e, --check, --no-system) : voir bash scripts/install-deps.sh --help.
set -eo pipefail
args=()
for a in "$@"; do
  case "$a" in
    --build) args+=(--build-desktop) ;;
    -h|--help) sed -n '2,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) args+=("$a") ;;
  esac
done
exec bash "$(dirname "${BASH_SOURCE[0]}")/install-deps.sh" --desktop "${args[@]}"
