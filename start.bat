@echo off
cd /d "%~dp0"
echo Starting CBSE Class 12 PaperHub on http://127.0.0.1:3012 ...
node --use-system-ca server.mjs
pause
