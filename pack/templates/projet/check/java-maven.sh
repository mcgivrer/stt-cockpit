#!/bin/sh
# Vérification lancée par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
set -e
if [ ! -f pom.xml ]; then echo "Pas encore de pom.xml : rien à vérifier."; exit 0; fi
if [ -x ./mvnw ]; then ./mvnw -B -q verify; else mvn -B -q verify; fi
