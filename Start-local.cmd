@echo off
cd /d "%~dp0"
set PORT=4173
set HOST=127.0.0.1
echo Heritage Belarus: http://127.0.0.1:4173/
echo Stop the server with Ctrl+C.
node --env-file-if-exists=.env backend/server.cjs --open-browser
if errorlevel 1 pause
