@echo off
rem Verification lancee par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
if not exist package.json (echo Pas encore de package.json : rien a verifier. & exit /b 0)
call npm ci || exit /b 1
call npm test
