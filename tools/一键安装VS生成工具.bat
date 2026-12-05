@echo off
chcp 65001 >nul
title Install VS Build Tools (Desktop C++)
echo ============================================================
echo  Installing Visual Studio Build Tools - Desktop C++ workload
echo  Target: D:\dev\vs2022bt   (about 3-4 GB, 10-30 min)
echo  Keep this window open until it finishes.
echo ============================================================
echo.
"D:\dev\vs_buildtools.exe" --passive --wait --norestart --nocache --installPath "D:\dev\vs2022bt" --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended
set CODE=%ERRORLEVEL%
echo.
echo Installer exit code: %CODE%
if "%CODE%"=="0" echo OK - Build Tools installed.
if "%CODE%"=="3010" echo OK - installed, reboot recommended.
if not "%CODE%"=="0" if not "%CODE%"=="3010" echo FAILED - please check %TEMP%\dd_*.log
echo.
pause
