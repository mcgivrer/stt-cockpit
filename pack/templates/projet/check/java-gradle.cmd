@echo off
rem Verification lancee par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
if not exist build.gradle if not exist build.gradle.kts (echo Pas encore de build.gradle : rien a verifier. & exit /b 0)
if exist gradlew.bat (call gradlew.bat check) else (call gradle check)
