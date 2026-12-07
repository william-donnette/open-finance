@echo off
rem Double-clic : lance Open Finance avec son assistant local. Options : start.cmd -Demo -OllamaNatif -Modele qwen3:8b
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
if errorlevel 1 pause
