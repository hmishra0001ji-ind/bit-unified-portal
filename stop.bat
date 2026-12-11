@echo off
cd /d %~dp0
where pm2 >nul 2>nul
if %errorlevel%==0 (
  call pm2 stop bit-portal >nul 2>nul
  echo Portal stopped.
) else (
  echo Stop the node window manually.
)
pause
