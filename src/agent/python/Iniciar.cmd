@echo off
setlocal
cd /d "%~dp0"
set "TRIBUTO_ACAO=iniciar"
if /i "%~1"=="painel" set "TRIBUTO_ACAO=iniciar"
if /i "%~1"=="--background" set "TRIBUTO_ACAO=iniciar --background"
if /i "%~1"=="instalar" set "TRIBUTO_ACAO=instalar"
if /i "%~1"=="remover" set "TRIBUTO_ACAO=remover"
if /i "%~1"=="configurar" set "TRIBUTO_ACAO=configurar"
if /i "%~1"=="configurar-zen" set "TRIBUTO_ACAO=configurar-zen"
if /i "%~1"=="configurar-zen-antigo" set "TRIBUTO_ACAO=configurar-zen-antigo"
if /i "%~1"=="diagnosticar" set "TRIBUTO_ACAO=diagnosticar"
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 -E -s -B "%~dp0agente.py" %TRIBUTO_ACAO%
goto done
:python
where python.exe >nul 2>&1
if errorlevel 1 goto missing
python.exe -E -s -B "%~dp0agente.py" %TRIBUTO_ACAO%
goto done
:missing
echo Instale o Python 3.10 ou superior para Windows e marque Add python.exe to PATH.
pause
exit /b 1
:done
set "TRIBUTO_RESULT=%errorlevel%"
if not "%TRIBUTO_RESULT%"=="0" pause
exit /b %TRIBUTO_RESULT%
