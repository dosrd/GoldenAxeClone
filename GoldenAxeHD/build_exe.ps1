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
if (Test-Path (Join-Path $distDir "GoldenAxeHD")) { Remove-Item -Recurse -Force (Join-Path $distDir "GoldenAxeHD") }
New-Item -ItemType Directory -Force -Path $classes, $inputDir, $distDir | Out-Null

Write-Host "[2/5] Compiling Java sources with JDK 27..."
$cp = (Get-ChildItem "$libDir\*.jar" | ForEach-Object { $_.FullName }) -join ";"
$sources = [string[]](Get-ChildItem (Join-Path $root "src") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName })
$argFile = Join-Path $root "build\sources.txt"
[System.IO.File]::WriteAllLines($argFile, $sources)

& "$jdk\javac.exe" -encoding UTF-8 -cp $cp -d $classes "@$argFile"
if ($LASTEXITCODE -ne 0) { throw "javac failed with exit code $LASTEXITCODE" }

Write-Host "[3/5] Packaging assets, GLSL shaders, and JAR..."
Copy-Item -Path (Join-Path $root "assets\*") -Destination $classes -Recurse -Force
$jarPath = Join-Path $inputDir "GoldenAxeHD.jar"
& "$jdk\jar.exe" --create --file $jarPath --main-class main.Main -C $classes .
if ($LASTEXITCODE -ne 0) { throw "jar failed with exit code $LASTEXITCODE" }
Copy-Item -Path "$libDir\*.jar" -Destination $inputDir -Force

Write-Host "[4/5] Generating Windows .ico icon..."
$iconPng = Join-Path $root "assets\res\image\icon.png"
$iconIco = Join-Path $root "build\icon.ico"
$hasIcon = $false
if (Test-Path $iconPng) {
    try {
        python -c "from PIL import Image; img = Image.open(r'$iconPng').convert('RGBA'); img.save(r'$iconIco', format='ICO', sizes=[(256,256),(128,128),(64,64),(32,32),(16,16)])"
        if (Test-Path $iconIco) { $hasIcon = $true }
    } catch {
        Write-Warning "Icon conversion skipped: $_"
    }
}

Write-Host "[5/5] Building standalone GoldenAxeHD.exe with jpackage..."
$jpArgs = @(
    "--type", "app-image",
    "--name", "GoldenAxeHD",
    "--app-version", "1.0.0",
    "--input", $inputDir,
    "--main-jar", "GoldenAxeHD.jar",
    "--main-class", "main.Main",
    "--java-options", "--enable-native-access=ALL-UNNAMED",
    "--dest", $distDir
)
if ($hasIcon) {
    $jpArgs += @("--icon", $iconIco)
}

& "$jdk\jpackage.exe" @jpArgs
if ($LASTEXITCODE -ne 0) { throw "jpackage failed with exit code $LASTEXITCODE" }

$exe = Join-Path $distDir "GoldenAxeHD\GoldenAxeHD.exe"
Write-Host ""
Write-Host "SUCCESS! Standalone executable built at:" -ForegroundColor Green
Write-Host "  $exe" -ForegroundColor Cyan
