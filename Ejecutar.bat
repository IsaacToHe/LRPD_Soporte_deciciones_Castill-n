@echo off
setlocal EnableExtensions
pushd "%~dp0" || goto :folder_error

call :resolve_node
if not defined NODE_DIR goto :node_error

set "PATH=%NODE_DIR%;%PATH%"

node --env-file-if-exists=.env -e "const p = Number(process.env.PORT || 3000); if (!Number.isInteger(p) || p < 1 || p > 65535) process.exit(1); const url = 'http://127.0.0.1:' + p + '/'; fetch(url, { signal: AbortSignal.timeout(1500), redirect: 'manual' }).then(async r => { if (r.ok && (await r.text()).includes('| Soporte de decisiones</title>')) console.log('El login ya esta activo en ' + url); else process.exitCode = 1; }).catch(() => { process.exitCode = 1; });" 2>nul
if not errorlevel 1 goto :already_running

node -e "const fs = require('node:fs'); const path = require('node:path'); for (const d of Object.keys(require('./package.json').dependencies)) { if (!fs.existsSync(path.join(process.cwd(), 'node_modules', ...d.split('/'), 'package.json'))) process.exit(1); require.resolve(d, { paths: [process.cwd()] }); }" >nul 2>&1 || goto :dependency_error

echo Iniciando el login. Manten esta ventana abierta mientras lo usas.
call npm.cmd start
if errorlevel 1 goto :start_error
popd
exit /b 0

:resolve_node
set "NODE_DIR="
set "NODE_FOUND_VER="
set "NODE_TMP=%TEMP%\soporte-node-resolve-%RANDOM%.tmp"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "$d=@();foreach($v in @($env:PATH,[Environment]::GetEnvironmentVariable('Path','Machine'),[Environment]::GetEnvironmentVariable('Path','User'))){if($v){$d+=$v-split';'}};if($env:ProgramFiles){$d+=Join-Path $env:ProgramFiles 'nodejs'};if(${env:ProgramFiles(x86)}){$d+=Join-Path ${env:ProgramFiles(x86)} 'nodejs'};if($env:LOCALAPPDATA){$d+=Join-Path $env:LOCALAPPDATA 'Programs\nodejs';$d+=Join-Path $env:LOCALAPPDATA 'nodejs'};if($env:NVM_SYMLINK){$d+=$env:NVM_SYMLINK};$s=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase);$old='';foreach($x in $d){if(-not $x){continue};$c=$x.Trim().Trim([char]34).TrimEnd('\');if(-not $c -or -not $s.Add($c)){continue};try{$n=Join-Path $c 'node.exe';$m=Join-Path $c 'npm.cmd';if((Test-Path -LiteralPath $n -PathType Leaf)-and(Test-Path -LiteralPath $m -PathType Leaf)){$ver=(& $n -p 'process.versions.node' 2>$null).Trim();$maj=[int]($ver.Split('.')[0]);if($maj -ge 24){'OK:'+$c;exit 0};if(-not $old){$old=$ver}}}catch{}};if($old){'OLD:'+$old};exit 1" > "%NODE_TMP%" 2>nul
if exist "%NODE_TMP%" (
  for /f "usebackq tokens=1,* delims=:" %%A in ("%NODE_TMP%") do (
    if "%%A"=="OK" set "NODE_DIR=%%B"
    if "%%A"=="OLD" set "NODE_FOUND_VER=%%B"
  )
  del /q "%NODE_TMP%" >nul 2>&1
)
exit /b 0

:already_running
popd
pause
exit /b 0

:dependency_error
echo Faltan dependencias. Abre Instalar.bat y vuelve a intentarlo.
goto :fail

:node_error
if defined NODE_FOUND_VER (
  echo Se encontro Node.js %NODE_FOUND_VER%, pero se necesita Node.js 24 o posterior con npm.
) else (
  echo Se necesita Node.js 24 o posterior con npm disponible en PATH.
)
echo Ejecuta Instalar.bat para instalar los requisitos.
goto :fail

:start_error
echo.
echo No se pudo iniciar el login. Revisa el error anterior.
goto :fail

:folder_error
echo No se pudo abrir la carpeta del proyecto.
pause
exit /b 1

:fail
popd
pause
exit /b 1
