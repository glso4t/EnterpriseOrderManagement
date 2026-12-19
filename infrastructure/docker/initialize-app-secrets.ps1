[CmdletBinding()]
param()

Set-StrictMode -Version Latest

$ErrorActionPreference = "Stop"


# ==================================================
# PATHS
# ==================================================

$DockerDirectory = $PSScriptRoot

$EnvironmentFile = Join-Path `
    $DockerDirectory `
    "compose.env"

$ExampleFile = Join-Path `
    $DockerDirectory `
    "compose.env.example"


# ==================================================
# GENERATE CRYPTOGRAPHICALLY RANDOM SECRETS
# ==================================================

function New-EomApplicationSecret {

    $bytes = New-Object byte[] 32

    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()

    try {

        $generator.GetBytes($bytes)

        $hex = [System.BitConverter]::ToString(
            $bytes
        ).Replace("-", "")

        return "Aa9!" + $hex
    }
    finally {

        $generator.Dispose()
    }
}


function Test-EmptyValue {

    param(
        [string]$Value
    )

    return (
        [string]::IsNullOrWhiteSpace($Value) -or
        $Value.Trim() -in @('""', "''")
    )
}


# ==================================================
# VALIDATE CONFIGURATION FILES
# ==================================================

if (-not (Test-Path -LiteralPath $ExampleFile)) {

    throw "Missing compose.env.example"
}

if (-not (Test-Path -LiteralPath $EnvironmentFile)) {

    throw "Missing compose.env. Complete Lesson 30 configuration first."
}


# ==================================================
# READ EXISTING ENVIRONMENT
# ==================================================

$Lines = New-Object `
    System.Collections.Generic.List[string]

$ExistingIndexes = @{}

$ExistingValues = @{}


foreach ($line in (Get-Content -LiteralPath $EnvironmentFile)) {

    $index = $Lines.Count

    $Lines.Add($line)

    if (
        $line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$'
    ) {

        $key = $Matches[1]

        if ($ExistingIndexes.ContainsKey($key)) {

            throw "Duplicate environment variable: $key"
        }

        $ExistingIndexes[$key] = $index

        $ExistingValues[$key] = $Matches[2]
    }
}


# ==================================================
# APPLICATION SECRETS
# ==================================================

$GeneratedSecrets = @(

    "EOM_JWT_SECRET",

    "EOM_ADMIN_PASSWORD"
)


# ==================================================
# ADD MISSING CONFIGURATION
# ==================================================

$Changed = $false

$TemplateLines = @(
    Get-Content -LiteralPath $ExampleFile
)


foreach ($line in $TemplateLines) {

    if (
        $line -notmatch '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$'
    ) {

        continue
    }

    $key = $Matches[1]

    $value = $Matches[2]


    # Preserve existing configuration.
    if ($ExistingIndexes.ContainsKey($key)) {

        # Generate application secrets if they are empty.
        if (
            $key -in $GeneratedSecrets -and
            (Test-EmptyValue $ExistingValues[$key])
        ) {

            $value = New-EomApplicationSecret

            $index = $ExistingIndexes[$key]

            $Lines[$index] = "$key=$value"

            $ExistingValues[$key] = $value

            $Changed = $true
        }

        continue
    }


    # Generate new application secrets.
    if ($key -in $GeneratedSecrets) {

        $value = New-EomApplicationSecret
    }


    $ExistingIndexes[$key] = $Lines.Count

    $ExistingValues[$key] = $value

    $Lines.Add("$key=$value")

    $Changed = $true
}


# ==================================================
# VERIFY REQUIRED SECRETS
# ==================================================

$RequiredSecrets = @(

    "EOM_SQL_SA_PASSWORD",

    "EOM_SQL_MIGRATION_PASSWORD",

    "EOM_SQL_APP_PASSWORD",

    "EOM_RABBITMQ_PASSWORD",

    "EOM_JWT_SECRET",

    "EOM_ADMIN_PASSWORD"
)


$Missing = @()

foreach ($key in $RequiredSecrets) {

    if (
        -not $ExistingValues.ContainsKey($key) -or
        (Test-EmptyValue $ExistingValues[$key])
    ) {

        $Missing += $key
    }
}


if ($Missing.Count -gt 0) {

    throw (
        "Missing required secrets: " +
        ($Missing -join ", ")
    )
}


# ==================================================
# SAVE UPDATED CONFIGURATION
# ==================================================

if ($Changed) {

    $Encoding = New-Object `
        System.Text.UTF8Encoding($false)

    [System.IO.File]::WriteAllLines(

        $EnvironmentFile,

        $Lines.ToArray(),

        $Encoding
    )

    Write-Host `
        "[OK] Application configuration updated." `
        -ForegroundColor Green
}
else {

    Write-Host `
        "[OK] Application configuration already exists." `
        -ForegroundColor Green
}


Write-Host `
    "[OK] Required secrets are present." `
    -ForegroundColor Green