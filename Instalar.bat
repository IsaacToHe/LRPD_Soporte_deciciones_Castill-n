@echo off
setlocal EnableExtensions
pushd "%~dp0" || goto :folder_error

call :resolve_node
if not defined NODE_DIR (
  echo No se encontro Node.js 24 o posterior con npm disponible.
  call :install_node
  call :resolve_node
)
if not defined NODE_DIR goto :node_error

set "PATH=%NODE_DIR%;%PATH%"
for /f "delims=" %%V in ('node -v 2^>nul') do echo Usando Node.js %%V en "%NODE_DIR%".

node --env-file-if-exists=.env -e "const p = Number(process.env.PORT || 3000); if (!Number.isInteger(p) || p < 1 || p > 65535) process.exit(1); fetch('http://127.0.0.1:' + p + '/', { signal: AbortSignal.timeout(1000), redirect: 'manual' }).then(async r => { if (r.ok && (await r.text()).includes('| Soporte de decisiones</title>')) process.exit(0); process.exit(1); }).catch(() => process.exit(1));" >nul 2>&1
if not errorlevel 1 goto :server_running_error

set "NODE_USE_SYSTEM_CA=1"
call :check_deps
if not errorlevel 1 (
  node -e "fetch('https://registry.npmjs.org/-/ping', { signal: AbortSignal.timeout(3000) }).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));" >nul 2>&1
  if errorlevel 1 (
    echo.
    echo Sin conexion a npm, pero las dependencias locales ya estan instaladas.
    goto :success
  )
)

echo Instalando las dependencias del login...
call npm.cmd ci
if errorlevel 1 goto :install_error

call :check_deps
if errorlevel 1 goto :install_error

:success
echo.
echo Dependencias instaladas. Puedes abrir Ejecutar.bat.
popd
pause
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

:install_node
set "WINGET_EXE="
if exist "%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe" set "WINGET_EXE=%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe"
if not defined WINGET_EXE (
  for /f "delims=" %%W in ('where winget.exe 2^>nul') do if not defined WINGET_EXE set "WINGET_EXE=%%W"
)
if not defined WINGET_EXE goto :install_node_zip

echo Intentando instalar Node.js LTS con winget...
echo Si Windows solicita permiso de administrador, acepta para continuar.
"%WINGET_EXE%" install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
call :resolve_node
if defined NODE_DIR exit /b 0

if defined NODE_FOUND_VER (
  "%WINGET_EXE%" upgrade --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
  call :resolve_node
  if defined NODE_DIR exit /b 0
)

echo No se pudo completar la instalacion con winget.

:install_node_zip
echo Instalando Node.js LTS oficial para el usuario actual en "%LOCALAPPDATA%\Programs\nodejs"...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12;$arch=if($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64'){'arm64'}elseif([Environment]::Is64BitOperatingSystem){'x64'}else{throw 'Se requiere Windows de 64 bits.'};$idx=Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 20;$tag='win-'+$arch+'-zip';$rel=$idx|Where-Object{$_.lts -and ([int]($_.version.TrimStart('v').Split('.')[0]) -ge 24) -and ($_.files -contains $tag)}|Select-Object -First 1;if(-not $rel){throw 'No se encontro una version LTS compatible.'};$ver=$rel.version;$zip='node-'+$ver+'-win-'+$arch+'.zip';$sums=(Invoke-RestMethod -Uri ('https://nodejs.org/dist/'+$ver+'/SHASUMS256.txt') -TimeoutSec 20)-split'\r?\n';$line=$sums|Where-Object{$_.Trim() -match ('\s'+[regex]::Escape($zip)+'$')}|Select-Object -First 1;if(-not $line){throw 'No se encontro el hash SHA-256.'};$exp=($line.Trim()-split'\s+')[0];$zp=Join-Path $env:TEMP $zip;Invoke-WebRequest -UseBasicParsing -Uri ('https://nodejs.org/dist/'+$ver+'/'+$zip) -OutFile $zp -TimeoutSec 180;$act=(Get-FileHash -LiteralPath $zp -Algorithm SHA256).Hash;if($act -ine $exp){Remove-Item -LiteralPath $zp -Force -ErrorAction SilentlyContinue;throw 'Fallo la verificacion SHA-256.'};$base=Join-Path $env:LOCALAPPDATA 'Programs';$stg=Join-Path $base 'nodejs.tmp';$dst=Join-Path $base 'nodejs';if(Test-Path -LiteralPath $stg){Remove-Item -LiteralPath $stg -Recurse -Force};New-Item -ItemType Directory -Path $base -Force|Out-Null;Add-Type -AssemblyName System.IO.Compression.FileSystem;[System.IO.Compression.ZipFile]::ExtractToDirectory($zp,$stg);Remove-Item -LiteralPath $zp -Force -ErrorAction SilentlyContinue;$in=Join-Path $stg ('node-'+$ver+'-win-'+$arch);if(-not (Test-Path -LiteralPath (Join-Path $in 'node.exe'))){throw 'Paquete de Node.js incompleto.'};if(Test-Path -LiteralPath $dst){Remove-Item -LiteralPath $dst -Recurse -Force};Move-Item -LiteralPath $in -Destination $dst;Remove-Item -LiteralPath $stg -Recurse -Force -ErrorAction SilentlyContinue;$up=[Environment]::GetEnvironmentVariable('Path','User');$ents=if($up){$up-split';'|Where-Object{$_ -and $_.Trim()}}else{@()};if(-not ($ents|Where-Object{$_.Trim().TrimEnd('\') -ieq $dst})){$np=if($up){$up.TrimEnd(';')+';'+$dst}else{$dst};[Environment]::SetEnvironmentVariable('Path',$np,'User')}"
exit /b %errorlevel%

:check_deps
node -e "const fs = require('node:fs'); const path = require('node:path'); for (const d of Object.keys(require('./package.json').dependencies)) { if (!fs.existsSync(path.join(process.cwd(), 'node_modules', ...d.split('/'), 'package.json'))) process.exit(1); require.resolve(d, { paths: [process.cwd()] }); }" >nul 2>&1
exit /b %errorlevel%

:server_running_error
echo.
echo El login esta activo en este momento. Cierra Ejecutar.bat antes de reinstalar.
goto :fail

:install_error
echo.
echo No se pudieron instalar las dependencias. Revisa el error de npm.
goto :fail

:node_error
echo.
if defined NODE_FOUND_VER (
  echo Se encontro Node.js %NODE_FOUND_VER%, pero se necesita Node.js 24 o posterior con npm.
) else (
  echo Se necesita Node.js 24 o posterior con npm disponible en PATH.
)
echo Puedes instalarlo manualmente desde https://nodejs.org/ y volver a abrir Instalar.bat.
goto :fail

:folder_error
echo No se pudo abrir la carpeta del proyecto.
pause
exit /b 1

:fail
popd
pause
exit /b 1
