@echo off
rem Build and sign Gradia into dist\Gradia-<version>.zxp (Windows).
rem Needs tools\sign.config.bat (copy tools\sign.config.example.bat; it is gitignored, never commit it).
setlocal EnableExtensions
set "TOOLS=%~dp0"
set "ROOT=%~dp0.."
if not exist "%TOOLS%sign.config.bat" (
  echo Missing tools\sign.config.bat. Copy tools\sign.config.example.bat to tools\sign.config.bat and fill it in.
  exit /b 1
)
call "%TOOLS%sign.config.bat"
if not exist "%ZXPSIGNCMD%" ( echo ZXPSignCmd not found: %ZXPSIGNCMD% & exit /b 1 )
if not exist "%CERT%" ( echo Certificate not found: %CERT% & exit /b 1 )
if "%TSA%"=="" set "TSA=http://timestamp.digicert.com"

pushd "%ROOT%"
call node tools\build.js || ( popd & exit /b 1 )
for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set "VERSION=%%v"
set "OUT=%ROOT%\dist\Gradia-%VERSION%.zxp"
if exist "%OUT%" del "%OUT%"
"%ZXPSIGNCMD%" -sign "%ROOT%\dist\Gradia" "%OUT%" "%CERT%" "%CERT_PASSWORD%" -tsa "%TSA%"
if errorlevel 1 ( echo Signing failed. & popd & exit /b 1 )
"%ZXPSIGNCMD%" -verify "%OUT%" -certinfo
if errorlevel 1 ( echo Verification failed. & popd & exit /b 1 )
copy /y "%ROOT%\install\*.*" "%ROOT%\dist\" >nul
echo.
echo Done: %OUT%
popd
endlocal
