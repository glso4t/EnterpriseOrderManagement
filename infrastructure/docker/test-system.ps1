[CmdletBinding()]
param(
    [switch]$Build
)

Set-StrictMode -Version Latest

$ErrorActionPreference = "Stop"


# ==================================================
# Paths
# ==================================================

$ComposeScript = Join-Path `
    $PSScriptRoot `
    "compose.ps1"

$SmokeScript = Join-Path `
    $PSScriptRoot `
    "system-smoke.mjs"


# ==================================================
# Validate tools
# ==================================================

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {

    throw "Docker is not installed."
}


if (-not (Get-Command node -ErrorAction SilentlyContinue)) {

    throw "Node.js is not installed."
}


$NodeVersion = & node -p "process.versions.node"


if ($LASTEXITCODE -ne 0) {

    throw "Unable to determine Node.js version."
}


$NodeMajorVersion = [int](
    $NodeVersion.Split(".")[0]
)


if ($NodeMajorVersion -ne 24) {

    throw "Node.js 24 is required."
}


# ==================================================
# Validate test files
# ==================================================

foreach ($file in @(
    $ComposeScript,
    $SmokeScript
)) {

    if (-not (Test-Path -LiteralPath $file)) {

        throw "Missing file: $file"
    }
}


# ==================================================
# Validate JavaScript syntax
# ==================================================

Write-Host `
    "[INFO] Checking smoke test syntax..." `
    -ForegroundColor Cyan


& node --check $SmokeScript


if ($LASTEXITCODE -ne 0) {

    throw "Smoke test contains JavaScript syntax errors."
}


# ==================================================
# Validate Compose
# ==================================================

Write-Host `
    "[INFO] Validating Docker Compose configuration..." `
    -ForegroundColor Cyan


& $ComposeScript config --quiet


# ==================================================
# Optional build and startup
# ==================================================

if ($Build) {

    Write-Host `
        "[INFO] Building and starting services..." `
        -ForegroundColor Cyan

    & $ComposeScript up --build -d
}


# ==================================================
# Run smoke test
# ==================================================

Write-Host `
    "[INFO] Running Order-to-Email smoke test..." `
    -ForegroundColor Cyan


& node $SmokeScript


if ($LASTEXITCODE -ne 0) {

    throw "Order-to-Email smoke test failed."
}


Write-Host `
    "[PASS] System smoke test completed." `
    -ForegroundColor Green