@echo off
rem Verification lancee par STT Cockpit avant chaque fusion dans la branche principale : un code non nul la refuse.
if not exist pyproject.toml if not exist requirements.txt (echo Pas encore de pyproject.toml : rien a verifier. & exit /b 0)
python -m pytest -q
if %errorlevel%==5 exit /b 0
exit /b %errorlevel%
