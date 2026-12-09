$ErrorActionPreference = "Stop"

$jdk = "C:\Program Files\Java\jdk-27.0.1.1\bin"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$classes = Join-Path $root "build\classes"
$inputDir = Join-Path $root "build\input"
$distDir = Join-Path $root "dist"
$libDir = Join-Path $root "lib"

Write-Host "[1/5] Cleaning previous build..."
if (Test-Path $classes) { Remove-Item -Recurse -Force $classes }
if (Test-Path $inputDir) { Remove-Item -Recurse -Force $inputDir }
if (Test-Path (Join-Path $distDir "GoldenAxe3D")) { Remove-Item -Recurse -Force (Join-Path $distDir "GoldenAxe3D") }
New-Item -ItemType Directory -Force -Path $classes, $inputDir, $distDir | Out-Null

Write-Host "[2/5] Compiling GoldenAxe3D (jMonkeyEngine 3.7) with JDK 27..."
$cp = (Get-ChildItem "$libDir\*.jar" | ForEach-Object { $_.FullName }) -join ";"
$sources = [string[]](Get-ChildItem (Join-Path $root "src") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName })
$argFile = Join-Path $root "build\sources.txt"
[System.IO.File]::WriteAllLines($argFile, $sources)

& "$jdk\javac.exe" -encoding UTF-8 -cp $cp -d $classes "@$argFile"
if ($LASTEXITCODE -ne 0) { throw "javac failed with exit code $LASTEXITCODE" }

Write-Host "[3/5] Packaging 3D models, textures, audio, and JAR..."
Copy-Item -Path (Join-Path $root "assets\*") -Destination $classes -Recurse -Force
$jarPath = Join-Path $inputDir "GoldenAxe3D.jar"
& "$jdk\jar.exe" --create --file $jarPath --main-class game.GoldenAxe3DApp -C $classes .
if ($LASTEXITCODE -ne 0) { throw "jar failed with exit code $LASTEXITCODE" }
Copy-Item -Path "$libDir\*.jar" -Destination $inputDir -Force

Write-Host "[4/5] Copying Windows .ico icon..."
$iconIco = "c:\Users\dabar\GoldenAxe\GoldenAxeClone\GoldenAxeHD\build\icon.ico"
$hasIcon = Test-Path $iconIco

Write-Host "[5/5] Building standalone GoldenAxe3D.exe with jpackage..."
$jpArgs = @(
    "--type", "app-image",
    "--name", "GoldenAxe3D",
    "--app-version", "1.0.0",
    "--input", $inputDir,
    "--main-jar", "GoldenAxe3D.jar",
    "--main-class", "game.GoldenAxe3DApp",
    "--java-options", "--enable-native-access=ALL-UNNAMED",
    "--dest", $distDir
)
if ($hasIcon) {
    $jpArgs += @("--icon", $iconIco)
}

& "$jdk\jpackage.exe" @jpArgs
if ($LASTEXITCODE -ne 0) { throw "jpackage failed with exit code $LASTEXITCODE" }

$exe = Join-Path $distDir "GoldenAxe3D\GoldenAxe3D.exe"
Write-Host ""
Write-Host "SUCCESS! Standalone 3D executable built at:" -ForegroundColor Green
Write-Host "  $exe" -ForegroundColor Cyan
