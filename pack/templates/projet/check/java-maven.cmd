@echo off
rem Verification lancee par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
if not exist pom.xml (echo Pas encore de pom.xml : rien a verifier. & exit /b 0)
if exist mvnw.cmd (call mvnw.cmd -B -q verify) else (call mvn -B -q verify)
