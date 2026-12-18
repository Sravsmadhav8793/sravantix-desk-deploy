@echo off
rem Sravantix Desk agent: run this on the PC that has TallyPrime (keep it open).
rem 1) Edit the two lines below. 2) Start start-mobile.bat first. 3) Then run this file.
set AD_CLOUD_URL=https://YOUR-SERVER-ADDRESS
set AD_AGENT_KEY=PASTE-THE-AGENT-KEY-SHOWN-BY-THE-SERVER
cd /d "%~dp0"
python agent.py
pause
