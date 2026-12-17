#Requires -Version 7.3

param(
    [ValidateRange(60, 900)]
    [int]$StartupTimeoutSeconds = 240,

    [switch]$AcceptSqlEula
)

$ErrorActionPreference = "Stop"

# Keep explicit control of native command errors.
$PSNativeCommandUseErrorActionPreference = $false


# ================================================
# PRECONDITIONS
# ================================================

if (-not $AcceptSqlEula) {

    throw (
        "Review the SQL Server license terms first. " +
        "Use -AcceptSqlEula only after accepting them."
    )
}


# ================================================
# HELPER FUNCTIONS
# ================================================

function Invoke-Docker {

    param(
        [string[]]$DockerArgs
    )

    $result = & docker @DockerArgs

    if ($LASTEXITCODE -ne 0) {

        throw "Docker command failed: exit code $LASTEXITCODE."
    }

    return $result
}


function Assert-Condition {

    param(
        [bool]$Condition,

        [string]$Message
    )

    if (-not $Condition) {

        throw $Message
    }
}


# ================================================
# TEST CONFIGURATION
# ================================================

$root = (
    Resolve-Path (
        Join-Path $PSScriptRoot "../.."
    )
).Path

$composeFile = Join-Path $root "compose.yaml"

$smokeFile = Join-Path `
    $PSScriptRoot `
    "infrastructure-smoke.mjs"

if (-not (Test-Path $composeFile)) {

    throw "compose.yaml was not found."
}

if (-not (Test-Path $smokeFile)) {

    throw "infrastructure-smoke.mjs was not found."
}


$testId = [Guid]::NewGuid().ToString("N")

$projectName = "eom-infra-smoke-$testId"

$nodeImage = "node:24-bookworm-slim"

$passed = 0

$cleanupRequired = $false


# Use temporary credentials for this execution only.
$sqlPassword =
    "Eom9!" + [Guid]::NewGuid().ToString("N")

$rabbitPassword =
    "Eom9!" + [Guid]::NewGuid().ToString("N")


# ================================================
# TEMPORARY ENVIRONMENT VARIABLES
# ================================================

$testEnvironment = @{

    EOM_ACCEPT_SQL_EULA = "Y"

    EOM_SQL_SA_PASSWORD = $sqlPassword

    EOM_RABBITMQ_PASSWORD = $rabbitPassword

    SMOKE_TEST_ID = $testId

    SMOKE_RABBITMQ_PASSWORD = $rabbitPassword
}

$previousEnvironment = @{}


# Explicit project and Compose file.
# Do not include compose.local.yaml.
$composeArgs = @(
    "compose",

    "--project-name", $projectName,

    "-f", $composeFile
)


function Invoke-Compose {

    param(
        [string[]]$ComposeCommand
    )

    return Invoke-Docker -DockerArgs (
        $composeArgs + $ComposeCommand
    )
}


# Get the container ID of a Compose service.
function Get-ServiceContainerId {

    param(
        [string]$Service
    )

    $id = Invoke-Compose -ComposeCommand @(
        "ps",
        "-q",
        $Service
    )

    Assert-Condition `
        -Condition (
            -not [string]::IsNullOrWhiteSpace($id)
        ) `
        -Message "Container not found: $Service"

    return $id.Trim()
}


# Execute the Node.js helper in one isolated network.
function Invoke-NodeProbe {

    param(
        [string]$Network,

        [string]$Mode
    )

    $arguments = @(
        "run",
        "--rm",

        "--network",
        "${projectName}_${Network}",

        "--user", "1000:1000",

        "--env", "SMOKE_TEST_ID",

        "--mount",
        "type=bind,source=$smokeFile,target=/smoke.mjs,readonly"
    )

    # Only RabbitMQ probes receive broker credentials.
    if ($Mode.StartsWith("rabbit-")) {

        $arguments += @(
            "--env",
            "SMOKE_RABBITMQ_PASSWORD"
        )
    }

    $arguments += @(
        $nodeImage,

        "node",

        "/smoke.mjs",

        $Mode
    )

    Invoke-Docker -DockerArgs $arguments |
        ForEach-Object {
            Write-Host $_
        }
}


# Execute authenticated SQL inside the SQL Server container.
function Invoke-SqlQuery {

    param(
        [string]$Query
    )

    Invoke-Compose -ComposeCommand @(
        "exec",
        "-T",

        "-e",
        "SMOKE_SQL_QUERY=$Query",

        "sqlserver",

        "sh",
        "-c",

        'export SQLCMDPASSWORD="$MSSQL_SA_PASSWORD"; exec /opt/mssql-tools18/bin/sqlcmd -S tcp:127.0.0.1,1433 -U sa -C -b -l 5 -t 15 -Q "$SMOKE_SQL_QUERY"'
    ) | Out-Null
}


# Start all services and wait for their health checks.
function Start-Infrastructure {

    param(
        [switch]$ForceRecreate
    )

    $arguments = @(
        "up",

        "-d",

        "--wait",

        "--wait-timeout",
        "$StartupTimeoutSeconds"
    )

    if ($ForceRecreate) {

        $arguments += "--force-recreate"
    }

    Invoke-Compose -ComposeCommand $arguments |
        Out-Null
}


# ================================================
# EXECUTE SMOKE CHECKS
# ================================================

try {

    # Preserve the caller's original environment.
    foreach ($key in $testEnvironment.Keys) {

        $previousEnvironment[$key] =
            [Environment]::GetEnvironmentVariable(
                $key,
                "Process"
            )

        [Environment]::SetEnvironmentVariable(
            $key,

            $testEnvironment[$key],

            "Process"
        )
    }


    Write-Host "=========================================="
    Write-Host "EOM Infrastructure Smoke Tests"
    Write-Host "Project: $projectName"
    Write-Host "=========================================="


    # ============================================
    # TEST 1 - Compose configuration
    # ============================================

    Invoke-Compose -ComposeCommand @(
        "config",
        "--quiet"
    ) | Out-Null


    $passed++

    Write-Host "[PASS] Compose configuration is valid."


    # Ensure the probe image is available before
    # joining isolated networks.
    Invoke-Docker -DockerArgs @(
        "pull",
        $nodeImage
    ) | Out-Null


    # ============================================
    # TEST 2 - Infrastructure startup
    # ============================================

    $cleanupRequired = $true

    Start-Infrastructure


    $services = @(
        "sqlserver",
        "rabbitmq",
        "mailpit"
    )

    $originalIds = @{}


    foreach ($service in $services) {

        $id = Get-ServiceContainerId `
            -Service $service

        $originalIds[$service] = $id

        $status = Invoke-Docker -DockerArgs @(
            "inspect",

            "--format",

            "{{.State.Health.Status}}",

            $id
        )

        Assert-Condition `
            -Condition ($status -eq "healthy") `
            -Message "$service is not healthy."
    }


    $passed++

    Write-Host "[PASS] All infrastructure services are healthy."


    # ============================================
    # TEST 3 - Network isolation and host ports
    # ============================================

    $expectedNetworks = @{

        sqlserver = "database"

        rabbitmq = "messaging"

        mailpit = "mail"
    }


    foreach ($service in $services) {

        $id = $originalIds[$service]

        $containerJson = Invoke-Docker -DockerArgs @(
            "inspect",

            $id
        )

        $containerInfo = (
            ($containerJson -join "`n") |
                ConvertFrom-Json
        )[0]


        $bindings =
            $containerInfo.HostConfig.PortBindings

        Assert-Condition `
            -Condition (
                $null -eq $bindings -or
                @($bindings.PSObject.Properties).Count -eq 0
            ) `
            -Message "$service unexpectedly publishes host ports."


        $networks = @(
            $containerInfo.NetworkSettings.Networks.
                PSObject.Properties.Name
        )

        $expectedNetwork =
            "${projectName}_$($expectedNetworks[$service])"

        Assert-Condition `
            -Condition (
                $networks.Count -eq 1 -and
                $networks[0] -eq $expectedNetwork
            ) `
            -Message "$service is attached to an unexpected network."


        $internal = Invoke-Docker -DockerArgs @(
            "network",

            "inspect",

            "--format",

            "{{.Internal}}",

            $expectedNetwork
        )

        Assert-Condition `
            -Condition ($internal -eq "true") `
            -Message "$expectedNetwork is not internal."
    }


    $passed++

    Write-Host "[PASS] Internal networks and no published host ports."


    # ============================================
    # TEST 4 - Persistent named volume mounts
    # ============================================

    $expectedVolumes = @{

        sqlserver = @{
            Name = "sql-data"
            Path = "/var/opt/mssql"
        }

        rabbitmq = @{
            Name = "rabbitmq-data"
            Path = "/var/lib/rabbitmq"
        }

        mailpit = @{
            Name = "mailpit-data"
            Path = "/data"
        }
    }


    foreach ($service in $services) {

        $id = $originalIds[$service]

        $mountJson = Invoke-Docker -DockerArgs @(
            "inspect",

            "--format",

            "{{json .Mounts}}",

            $id
        )

        $mounts = (
            ($mountJson -join "`n") |
                ConvertFrom-Json
        )

        $expected =
            $expectedVolumes[$service]

        $expectedName =
            "${projectName}_$($expected.Name)"

        $matches = @(
            $mounts |
                Where-Object {
                    $_.Type -eq "volume" -and
                    $_.Name -eq $expectedName -and
                    $_.Destination -eq $expected.Path -and
                    $_.RW -eq $true
                }
        )

        Assert-Condition `
            -Condition ($matches.Count -eq 1) `
            -Message "Expected volume is missing for $service."
    }


    $passed++

    Write-Host "[PASS] All persistent volumes are mounted correctly."


    # ============================================
    # TEST 5 - SQL DNS, TCP and authentication
    # ============================================

    Invoke-NodeProbe `
        -Network "database" `
        -Mode "sql-check"


    Invoke-SqlQuery `
        -Query "SET NOCOUNT ON; SELECT 1;"


    $passed++

    Write-Host "[PASS] SQL Server connectivity and authentication."


    # ============================================
    # TEST 6 - Create persistent SQL test data
    # ============================================

    Invoke-SqlQuery `
        -Query "CREATE DATABASE EomInfrastructureSmoke;"


    $seedSql = @"
USE EomInfrastructureSmoke;

CREATE TABLE dbo.SmokeRecords
(
    Id varchar(32) NOT NULL PRIMARY KEY,

    Description nvarchar(200) NOT NULL
);

INSERT INTO dbo.SmokeRecords
(
    Id,
    Description
)
VALUES
(
    '$testId',
    N'Infrastructure persistence test'
);

IF NOT EXISTS
(
    SELECT 1
    FROM dbo.SmokeRecords
    WHERE Id = '$testId'
)
BEGIN
    THROW 50001, 'Smoke record was not created.', 1;
END;
"@


    Invoke-SqlQuery `
        -Query $seedSql


    $passed++

    Write-Host "[PASS] Persistent SQL test record created."


    # ============================================
    # TEST 7 - RabbitMQ persistent message
    # ============================================

    Invoke-NodeProbe `
        -Network "messaging" `
        -Mode "rabbit-seed"


    $passed++

    Write-Host "[PASS] RabbitMQ message created and verified."


    # ============================================
    # TEST 8 - Real SMTP and captured email
    # ============================================

    Invoke-NodeProbe `
        -Network "mail" `
        -Mode "mail-seed"


    $passed++

    Write-Host "[PASS] Mailpit SMTP and HTTP API verified."


    # ============================================
    # TEST 9 - Recreate all infrastructure containers
    # ============================================

    Write-Host ""
    Write-Host "Recreating infrastructure containers..."


    Start-Infrastructure `
        -ForceRecreate


    foreach ($service in $services) {

        $newId = Get-ServiceContainerId `
            -Service $service

        Assert-Condition `
            -Condition (
                $newId -ne $originalIds[$service]
            ) `
            -Message "$service container was not replaced."


        $status = Invoke-Docker -DockerArgs @(
            "inspect",

            "--format",

            "{{.State.Health.Status}}",

            $newId
        )

        Assert-Condition `
            -Condition ($status -eq "healthy") `
            -Message "Recreated $service is not healthy."
    }


    $passed++

    Write-Host "[PASS] All containers replaced successfully."


    # ============================================
    # TEST 10 - SQL Server data persistence
    # ============================================

    $verifySql = @"
USE EomInfrastructureSmoke;

IF NOT EXISTS
(
    SELECT 1
    FROM dbo.SmokeRecords
    WHERE Id = '$testId'
    AND Description = N'Infrastructure persistence test'
)
BEGIN
    THROW 50002, 'Persistent SQL record was lost.', 1;
END;
"@


    Invoke-SqlQuery `
        -Query $verifySql


    $passed++

    Write-Host "[PASS] SQL Server record survived container recreation."


    # ============================================
    # TEST 11 - RabbitMQ message persistence
    # ============================================

    Invoke-NodeProbe `
        -Network "messaging" `
        -Mode "rabbit-verify"


    $passed++

    Write-Host "[PASS] RabbitMQ message persistence verified."


    # ============================================
    # TEST 12 - Mailpit email persistence
    # ============================================

    Invoke-NodeProbe `
        -Network "mail" `
        -Mode "mail-verify"


    $passed++

    Write-Host "[PASS] Mailpit email persistence verified."


    # ============================================
    # FINAL SUMMARY
    # ============================================

    Write-Host ""
    Write-Host "=========================================="

    Write-Host "Passed: $passed / 12" `
        -ForegroundColor Green

    Write-Host "All infrastructure smoke checks passed."

    Write-Host "=========================================="

}
catch {

    Write-Host ""

    Write-Host "[FAIL] $($_.Exception.Message)" `
        -ForegroundColor Red

    Write-Host "Passed before failure: $passed / 12"


    if ($cleanupRequired) {

        Write-Host ""
        Write-Host "Infrastructure diagnostic logs:"

        & docker @composeArgs logs --tail 60
    }

    throw

}
finally {

    $cleanupFailed = $false

    try {

        # Only the randomly generated smoke-test
        # Compose project is removed.
        if (
            $cleanupRequired -and
            $projectName -match '^eom-infra-smoke-[a-f0-9]{32}$'
        ) {

            & docker @composeArgs down --volumes

            if ($LASTEXITCODE -ne 0) {

                $cleanupFailed = $true

                Write-Warning (
                    "Temporary project cleanup failed: " +
                    $projectName
                )

            } else {

                Write-Host (
                    "[Cleanup] Temporary containers, " +
                    "networks and volumes removed."
                )
            }
        }

    } finally {

        # Restore the original process environment.
        foreach ($key in $previousEnvironment.Keys) {

            [Environment]::SetEnvironmentVariable(
                $key,

                $previousEnvironment[$key],

                "Process"
            )
        }
    }

    if ($cleanupFailed -and $passed -eq 12) {

        throw "Smoke checks passed, but cleanup failed."
    }
}