@echo off
setlocal
cd /d "%~dp0"
node omnimax/server.mjs --open
if errorlevel 1 pause
