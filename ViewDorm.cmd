@echo off
cd /d "%~dp0"
.venv\Scripts\python.exe view_dorm.py
if errorlevel 1 pause

