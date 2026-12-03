@echo off
rem Installs the Gradia .zxp that sits next to this file, using Adobe's own plugin installer (UPIA),
rem which comes with the Creative Cloud desktop app. Then restart After Effects: Window > Extensions > Gradia.
setlocal
set "UPIA=%CommonProgramFiles%\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
set "ZXP="
for %%f in ("%~dp0Gradia*.zxp") do set "ZXP=%%~ff"
if not defined ZXP ( echo Could not find Gradia*.zxp next to this file. & pause & exit /b 1 )
if not exist "%UPIA%" (
  echo Adobe's plugin installer was not found. Install or update the Creative Cloud desktop app, or use the
  echo aescripts ZXP Installer ^(free^) and drop "%ZXP%" onto it.
  pause & exit /b 1
)
echo Installing %ZXP% ...
"%UPIA%" /install "%ZXP%"
if errorlevel 1 (
  echo.
  echo The installer reported a problem. Close After Effects, then right-click this file and choose
  echo "Run as administrator". If it still fails, use the aescripts ZXP Installer.
  pause & exit /b 1
)
echo.
echo Gradia is installed. Restart After Effects and open Window ^> Extensions ^> Gradia.
pause
