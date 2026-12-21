@echo off
cd /d "%~dp0"
.venv\Scripts\python.exe view_room.py
if errorlevel 1 pause
