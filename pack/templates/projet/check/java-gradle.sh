#!/bin/sh
# Vérification lancée par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
set -e
if [ ! -f build.gradle ] && [ ! -f build.gradle.kts ]; then echo "Pas encore de build.gradle : rien à vérifier."; exit 0; fi
if [ -x ./gradlew ]; then ./gradlew check; else gradle check; fi
