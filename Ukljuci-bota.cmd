@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules\uqr (
  echo Prvo pokretanje, skidam sta treba...
  call npm install --no-fund --no-audit
)
node scripts\bot-login.js
echo.
pause
