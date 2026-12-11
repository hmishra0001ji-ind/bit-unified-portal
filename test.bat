@echo off
cd /d %~dp0
echo Running smoke tests...
node docs/smoke-test.mjs
echo.
pause
