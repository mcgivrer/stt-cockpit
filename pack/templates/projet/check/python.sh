#!/bin/sh
# Vérification lancée par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
if [ ! -f pyproject.toml ] && [ ! -f requirements.txt ]; then echo "Pas encore de pyproject.toml : rien à vérifier."; exit 0; fi
python3 -m pytest -q
code=$?
# 5 : aucun test trouvé, ce n'est pas un échec.
[ "$code" -eq 5 ] && exit 0
exit "$code"
