@echo off
rem Verification lancee par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
if not exist Cargo.toml (echo Pas encore de Cargo.toml : rien a verifier. & exit /b 0)
cargo test
