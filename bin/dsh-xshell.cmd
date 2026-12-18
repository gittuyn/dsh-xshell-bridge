@echo off
setlocal
set "ROOT=%~dp0.."
set "NODE_EXE="
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE if exist "C:\Program Files\nodejs\node.exe" set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not defined NODE_EXE set "NODE_EXE=node.exe"

if /I "%~1"=="mcp" (
  "%NODE_EXE%" "%ROOT%\src\mcp-server.cjs"
  exit /b %ERRORLEVEL%
)

if /I "%~1"=="setup-antigravity" (
  "%NODE_EXE%" "%ROOT%\src\setup-antigravity.cjs"
  exit /b %ERRORLEVEL%
)

"%NODE_EXE%" "%ROOT%\src\attach-cli.cjs" %*
exit /b %ERRORLEVEL%
