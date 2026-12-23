@echo off
title Zahi Business Cloud - Reset login
cd /d "%~dp0"
runtime\node.exe start.mjs reset
pause
