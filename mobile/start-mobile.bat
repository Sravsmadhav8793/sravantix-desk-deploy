@echo off
cd /d "%~dp0"
rem The Inbox folder follows Chrome's download folder. Edit this line if your downloads go elsewhere.
if not defined AD_INBOX if exist "D:\Downloads\" set "AD_INBOX=D:\Downloads\AccountingDesk-Inbox"
where python >nul 2>nul && (python server.py) || (py server.py)
pause
