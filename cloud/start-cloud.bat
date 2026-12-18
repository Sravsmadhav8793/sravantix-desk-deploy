@echo off
rem Run the cloud server on a Windows machine (for testing). On a real server use the Dockerfile.
set AD_OWNER_USER=owner
cd /d "%~dp0"
python server.py
pause
