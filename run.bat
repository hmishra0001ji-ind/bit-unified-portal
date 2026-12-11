@echo off
cd /d %~dp0
echo Starting BIT Unified Portal...

where pm2 >nul 2>nul
if %errorlevel%==0 (
  call pm2 start ecosystem.config.cjs --env development >nul 2>nul
  call pm2 save >nul 2>nul
  echo Portal started with PM2.
) else (
  start "BIT Unified Portal" cmd /k "node src/server.js"
)

timeout /t 2 >nul
start http://localhost:3000
echo.
echo URL: http://localhost:3000
echo ERP: http://localhost:3000/portal
echo.
pause
