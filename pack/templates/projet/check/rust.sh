#!/bin/sh
# Vérification lancée par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
set -e
if [ ! -f Cargo.toml ]; then echo "Pas encore de Cargo.toml : rien à vérifier."; exit 0; fi
cargo test
