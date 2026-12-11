@echo off
cd /d %~dp0
if not exist node_modules (
  echo No npm dependencies required.
)
echo Starting BIT Unified Portal...
node src/server.js
pause
