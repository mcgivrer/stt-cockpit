#!/bin/sh
# Vérification lancée par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
set -e
if [ ! -f package.json ]; then echo "Pas encore de package.json : rien à vérifier."; exit 0; fi
npm ci
npm test
