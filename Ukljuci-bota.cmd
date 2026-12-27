@echo off
setlocal
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 goto nonode

rem Pomocni fajlovi idu van ovog foldera, da ne bi zavrsili na GitHubu.
set "RAD=%LOCALAPPDATA%\Kounzliga-bot"
if not exist "%RAD%\scripts" mkdir "%RAD%\scripts"
copy /y "%~dp0package.json" "%RAD%\" >nul
copy /y "%~dp0package-lock.json" "%RAD%\" >nul
copy /y "%~dp0scripts\bot-login.js" "%RAD%\scripts\" >nul
cd /d "%RAD%"
if not exist node_modules\uqr (
  echo Prvo pokretanje, skidam sta treba. Sacekaj minut-dva...
  call npm install --omit=dev --no-fund --no-audit
)
node scripts\bot-login.js
echo.
pause
exit /b

:nonode
echo Na ovom kompjuteru nema programa Node.js, a bez njega ovo ne radi.
echo Otvaram stranicu za skidanje. Skini Windows Installer, instaliraj ga i pokreni ovo ponovo.
start "" https://nodejs.org/en/download
echo.
pause
