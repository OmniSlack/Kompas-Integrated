@echo off
setlocal
cd /d "%~dp0"
node omnimax/cycle.mjs --check
if errorlevel 1 goto done
echo Run a synthetic replay and append its technical result to experience-r6?
choice /C YN /N /M "Y = run and record, N = exit: "
if errorlevel 2 goto done
if errorlevel 1 node omnimax/cycle.mjs --run
:done
pause
