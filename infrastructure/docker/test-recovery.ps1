[CmdletBinding()]
param()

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
# Validate files
# ==================================================

foreach ($file in @(
    $ComposeScript,
    $SmokeScript
)) {

    if (-not (Test-Path -LiteralPath $file)) {

        throw "Missing required file: $file"
    }
}


# ==================================================
# Validate environment
# ==================================================

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {

    throw "Docker is required."
}


if (-not (Get-Command node -ErrorAction SilentlyContinue)) {

    throw "Node.js is required."
}


$NodeVersion = & node -p "process.versions.node"

if (
    $LASTEXITCODE -ne 0 -or
    $NodeVersion -notmatch '^24\.'
) {

    throw "Node.js 24 is required."
}


# ==================================================
# Compose validation
# ==================================================

& $ComposeScript config --quiet


# ==================================================
# Recovery test
# ==================================================

Write-Host ""

Write-Host `
    "========================================" `
    -ForegroundColor Cyan

Write-Host `
    "Enterprise Order Management" `
    -ForegroundColor Cyan

Write-Host `
    "Restart and Recovery Test" `
    -ForegroundColor Cyan

Write-Host `
    "========================================" `
    -ForegroundColor Cyan

Write-Host ""


Write-Warning `
    "This test temporarily stops and restarts local Docker services."


try {

    & node $SmokeScript --recovery

    if ($LASTEXITCODE -ne 0) {

        throw "Recovery test failed."
    }


    Write-Host ""

    Write-Host `
        "[PASS] Recovery test completed." `
        -ForegroundColor Green
}
catch {

    Write-Host ""

    Write-Host `
        "[FAIL] Recovery test failed." `
        -ForegroundColor Red


    try {

        & $ComposeScript ps -a
    }
    catch {

        Write-Warning `
            "Could not retrieve container status."
    }

    throw
}