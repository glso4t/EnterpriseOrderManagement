#Requires -Version 7.3

param(
    [switch]$AcceptSqlEula,

    [ValidateRange(60, 900)]
    [int]$StartupTimeoutSeconds = 300,

    [string]$DatabaseComposeFile = "compose.init.yaml",

    [string]$BootstrapService = "db-bootstrap",

    [string]$MigrationService = "db-migrate",

    [string]$FinalizeService = "db-finalize",

    [string]$MigratorPasswordVariable =
        "EOM_SQL_MIGRATION_PASSWORD",

    [string]$AppPasswordVariable =
        "EOM_SQL_APP_PASSWORD"
)


$ErrorActionPreference = "Stop"

$PSNativeCommandArgumentPassing = "Standard"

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
# TEST CONFIGURATION
# ================================================

$root = (
    Resolve-Path (
        Join-Path $PSScriptRoot "../.."
    )
).Path

$baseCompose = Join-Path $root "compose.yaml"

$databaseCompose = Join-Path `
    $root `
    $DatabaseComposeFile

$rabbitCompose = Join-Path `
    $root `
    "compose.rabbitmq.yaml"


foreach ($file in @(
    $baseCompose,
    $databaseCompose,
    $rabbitCompose
)) {

    if (-not (Test-Path $file)) {

        throw "Compose file not found: $file"
    }
}


$testId = [Guid]::NewGuid().ToString("N")

$projectName = "eom-provision-smoke-$testId"

$databaseName = "EnterpriseOrderManagementDb"

$migratorUser = "eom_migrator"

$appUser = "eom_app"

$passed = 0

$cleanupRequired = $false


# ================================================
# HELPER FUNCTIONS
# ================================================

function Invoke-Docker {

    param(
        [string[]]$DockerArgs
    )

    $result = & docker @DockerArgs

    if ($LASTEXITCODE -ne 0) {

        throw (
            "Docker command failed with exit code " +
            "$LASTEXITCODE."
        )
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


function New-TestPassword {

    return (
        "Eom9!" +
        [Guid]::NewGuid().ToString("N")
    )
}


# ================================================
# TEMPORARY TEST CREDENTIALS
# ================================================

$sqlPassword = New-TestPassword

$migratorPassword = New-TestPassword

$appPassword = New-TestPassword

$rabbitPassword = New-TestPassword


$testEnvironment = @{

    EOM_ACCEPT_SQL_EULA = "Y"

    EOM_SQL_SA_PASSWORD = $sqlPassword

    EOM_RABBITMQ_PASSWORD = $rabbitPassword

    EOM_SMOKE_TEST_ID = $testId
}


Assert-Condition `
    -Condition (
        $MigratorPasswordVariable -match '^[A-Za-z_][A-Za-z0-9_]*$' -and
        $AppPasswordVariable -match '^[A-Za-z_][A-Za-z0-9_]*$' -and
        $MigratorPasswordVariable -ne $AppPasswordVariable -and
        -not $testEnvironment.ContainsKey($MigratorPasswordVariable) -and
        -not $testEnvironment.ContainsKey($AppPasswordVariable)
    ) `
    -Message "Invalid or conflicting password variable names."


$testEnvironment[$MigratorPasswordVariable] =
    $migratorPassword

$testEnvironment[$AppPasswordVariable] =
    $appPassword


$previousEnvironment = @{}


# Prevent automatic loading of the development .env.
$emptyEnvFile = Join-Path `
    ([System.IO.Path]::GetTempPath()) `
    "eom-smoke-$testId.env"

[System.IO.File]::WriteAllText(
    $emptyEnvFile,
    "# Isolated provisioning smoke tests"
)


$composeArgs = @(

    "compose",

    "--project-name", $projectName,

    "--project-directory", $root,

    "--env-file", $emptyEnvFile,

    "-f", $baseCompose,

    "-f", $databaseCompose,

    "-f", $rabbitCompose
)


function Invoke-Compose {

    param(
        [string[]]$ComposeCommand
    )

    return Invoke-Docker -DockerArgs (
        $composeArgs + $ComposeCommand
    )
}


# ================================================
# SQL HELPER
# ================================================

function Invoke-SqlQuery {

    param(
        [string]$Username,

        [string]$Password,

        [string]$Database,

        [string]$Query
    )

    $oldPassword =
        [Environment]::GetEnvironmentVariable(
            "SQLCMDPASSWORD",
            "Process"
        )

    $oldQuery =
        [Environment]::GetEnvironmentVariable(
            "SMOKE_SQL_QUERY",
            "Process"
        )


    try {

        [Environment]::SetEnvironmentVariable(
            "SQLCMDPASSWORD",
            $Password,
            "Process"
        );

        [Environment]::SetEnvironmentVariable(
            "SMOKE_SQL_QUERY",
            $Query,
            "Process"
        );


        Invoke-Compose -ComposeCommand @(

            "exec",

            "-T",

            "-e", "SQLCMDPASSWORD",

            "-e", "SMOKE_SQL_QUERY",

            "sqlserver",

            "sh",

            "-c",

            'exec /opt/mssql-tools18/bin/sqlcmd -S tcp:127.0.0.1,1433 -U "$1" -d "$2" -C -b -l 5 -t 20 -Q "$SMOKE_SQL_QUERY"',

            "sh",

            $Username,

            $Database

        ) | Out-Null

    } finally {

        [Environment]::SetEnvironmentVariable(
            "SQLCMDPASSWORD",
            $oldPassword,
            "Process"
        );

        [Environment]::SetEnvironmentVariable(
            "SMOKE_SQL_QUERY",
            $oldQuery,
            "Process"
        );
    }
}


# ================================================
# INITIALIZATION HELPERS
# ================================================

function Invoke-InitializationJob {

    param(
        [string]$Service,

        [string[]]$ExtraCommand = @()
    )

    Write-Host "[RUN] Initialization job: $Service"


    $arguments = @(

        "run",

        "--rm",

        "--no-deps",

        "--build",

        $Service

    ) + $ExtraCommand


    Invoke-Compose -ComposeCommand $arguments |
        ForEach-Object {

            Write-Host $_
        }
}


function Initialize-Database {

    Invoke-InitializationJob `
        -Service $BootstrapService

    Invoke-InitializationJob `
        -Service $MigrationService

    Invoke-InitializationJob `
        -Service $FinalizeService
}


function Verify-DatabaseSchema {

    $query = @'
SET NOCOUNT ON;

DECLARE @ExpectedTables TABLE
(
    Name sysname NOT NULL
);

INSERT INTO @ExpectedTables (Name)
VALUES
    ('Products'),
    ('Customers'),
    ('Orders'),
    ('OrderItems'),
    ('AspNetUsers'),
    ('AspNetRoles'),
    ('AspNetUserRoles'),
    ('AspNetUserClaims'),
    ('AspNetRoleClaims'),
    ('AspNetUserLogins'),
    ('AspNetUserTokens'),
    ('RefreshTokens'),
    ('AuditLogs'),
    ('OutboxMessages'),
    ('__EFMigrationsHistory');

IF EXISTS
(
    SELECT 1
    FROM @ExpectedTables AS expected
    WHERE OBJECT_ID(
        N'dbo.' + expected.Name,
        N'U'
    ) IS NULL
)
BEGIN
    THROW 50001, 'Required EOM table missing.', 1;
END;

IF
(
    SELECT COUNT(*)
    FROM dbo.__EFMigrationsHistory
) < 13
BEGIN
    THROW 50002, 'Expected migrations missing.', 1;
END;

IF NOT EXISTS
(
    SELECT 1
    FROM dbo.__EFMigrationsHistory
    WHERE MigrationId =
        '20261126195110_AddOutboxFailureCounters'
)
BEGIN
    THROW 50003, 'Expected Outbox migration missing.', 1;
END;

IF COL_LENGTH(
    'dbo.OutboxMessages',
    'MessageFailureCount'
) IS NULL
BEGIN
    THROW 50004, 'Outbox failure counter missing.', 1;
END;

IF COL_LENGTH(
    'dbo.OutboxMessages',
    'AbandonedClaimCount'
) IS NULL
BEGIN
    THROW 50005, 'Outbox claim counter missing.', 1;
END;

IF
(
    SELECT COUNT(*)
    FROM dbo.AspNetRoles
    WHERE NormalizedName = 'USER'
) <> 1
BEGIN
    THROW 50006, 'Expected one User role.', 1;
END;

IF
(
    SELECT COUNT(*)
    FROM dbo.AspNetRoles
    WHERE NormalizedName = 'ADMIN'
) <> 1
BEGIN
    THROW 50007, 'Expected one Admin role.', 1;
END;

IF NOT EXISTS
(
    SELECT 1
    FROM dbo.Products
    WHERE Id = 1
)
BEGIN
    THROW 50008, 'Expected seeded product missing.', 1;
END;
'@


    Invoke-SqlQuery `
        -Username "sa" `
        -Password $sqlPassword `
        -Database $databaseName `
        -Query $query
}


# ================================================
# SMOKE TEST EXECUTION
# ================================================

try {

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
    Write-Host "EOM Provisioning Smoke Tests"
    Write-Host "Project: $projectName"
    Write-Host "=========================================="


    # ============================================
    # TEST 1 - Compose validation and isolation
    # ============================================

    Invoke-Compose -ComposeCommand @(
        "config",
        "--quiet"
    ) | Out-Null


    $configOutput =
        Invoke-Compose -ComposeCommand @(
            "config",
            "--format",
            "json"
        )

    # Do not print the resolved configuration.
    # It contains temporary credentials.
    $config = (
        ($configOutput -join "`n") |
            ConvertFrom-Json
    )


    Assert-Condition `
        -Condition ($config.name -eq $projectName) `
        -Message "Unexpected Compose project name."


    $requiredServices = @(

        "sqlserver",

        "rabbitmq",

        "mailpit",

        $BootstrapService,

        $MigrationService,

        $FinalizeService,

        "rabbitmq-provision"
    )


    foreach ($service in $requiredServices) {

        $property =
            $config.services.PSObject.Properties[
                $service
            ]

        Assert-Condition `
            -Condition ($null -ne $property) `
            -Message "Required service missing: $service"


        $serviceConfig = $property.Value


        Assert-Condition `
            -Condition (
                -not $serviceConfig.container_name
            ) `
            -Message "Hardcoded container name found: $service"


        Assert-Condition `
            -Condition (
                -not $serviceConfig.ports
            ) `
            -Message "Published host ports found: $service"


        foreach ($mount in $serviceConfig.volumes) {

            if ($mount.type -eq "bind") {

                Assert-Condition `
                    -Condition ($mount.read_only -eq $true) `
                    -Message "Writable host bind mount found: $service"
            }
        }
    }


    foreach (
        $volume in
        $config.volumes.PSObject.Properties
    ) {

        Assert-Condition `
            -Condition (
                -not $volume.Value.external -and
                $volume.Value.name.StartsWith(
                    "${projectName}_"
                )
            ) `
            -Message "Non-isolated volume: $($volume.Name)"
    }


    foreach (
        $network in
        $config.networks.PSObject.Properties
    ) {

        Assert-Condition `
            -Condition (
                -not $network.Value.external -and
                $network.Value.name.StartsWith(
                    "${projectName}_"
                ) -and
                $network.Value.internal -eq $true
            ) `
            -Message "Non-isolated network: $($network.Name)"
    }


    $passed++

    Write-Host "[PASS] Compose configuration and isolation."


    # ============================================
    # TEST 2 - Infrastructure startup
    # ============================================

    $cleanupRequired = $true


    Invoke-Compose -ComposeCommand @(

        "up",

        "-d",

        "--wait",

        "--wait-timeout",

        "$StartupTimeoutSeconds",

        "sqlserver",

        "rabbitmq",

        "mailpit"

    ) | Out-Null


    foreach ($service in @(
        "sqlserver",
        "rabbitmq",
        "mailpit"
    )) {

        $containerId = Invoke-Compose `
            -ComposeCommand @(
                "ps",
                "-q",
                $service
            )

        Assert-Condition `
            -Condition (
                -not [string]::IsNullOrWhiteSpace(
                    $containerId
                )
            ) `
            -Message "Infrastructure container missing: $service"


        $health = Invoke-Docker -DockerArgs @(

            "inspect",

            "--format",

            "{{.State.Health.Status}}",

            $containerId
        )

        Assert-Condition `
            -Condition ($health -eq "healthy") `
            -Message "Infrastructure is not healthy: $service"
    }


    $passed++

    Write-Host "[PASS] All infrastructure services are healthy."


    # ============================================
    # TEST 3 - Database initialization
    # ============================================

    Initialize-Database


    $passed++

    Write-Host "[PASS] Database initialization jobs succeeded."


    # ============================================
    # TEST 4 - Database schema and roles
    # ============================================

    Verify-DatabaseSchema


    $passed++

    Write-Host "[PASS] Database schema, migrations and roles verified."


    # ============================================
    # TEST 5 - Migrator permissions
    # ============================================

    $migratorQuery = @'
SET NOCOUNT ON;

IF COALESCE(IS_ROLEMEMBER('db_owner'), 0) <> 1
BEGIN
    THROW 50010, 'Migrator is not database owner-role member.', 1;
END;

IF COALESCE(IS_SRVROLEMEMBER('sysadmin'), 1) <> 0
BEGIN
    THROW 50011, 'Migrator must not be sysadmin.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        DB_NAME(),
        'DATABASE',
        'CREATE TABLE'
    ),
    0
) <> 1
BEGIN
    THROW 50012, 'Migrator cannot create tables.', 1;
END;

SELECT COUNT(*)
FROM dbo.__EFMigrationsHistory;
'@


    Invoke-SqlQuery `
        -Username $migratorUser `
        -Password $migratorPassword `
        -Database $databaseName `
        -Query $migratorQuery


    $passed++

    Write-Host "[PASS] Migrator authentication and permissions."


    # ============================================
    # TEST 6 - Runtime application permissions
    # ============================================

    $appQuery = @'
SET NOCOUNT ON;

IF COALESCE(IS_SRVROLEMEMBER('sysadmin'), 1) <> 0
BEGIN
    THROW 50020, 'Application must not be sysadmin.', 1;
END;

IF COALESCE(IS_ROLEMEMBER('db_owner'), 0) <> 0
BEGIN
    THROW 50021, 'Application must not be db_owner.', 1;
END;

IF COALESCE(IS_ROLEMEMBER('db_ddladmin'), 0) <> 0
BEGIN
    THROW 50022, 'Application must not be db_ddladmin.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        DB_NAME(),
        'DATABASE',
        'CREATE TABLE'
    ),
    0
) <> 0
BEGIN
    THROW 50023, 'Application can create tables.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        'dbo.Products',
        'OBJECT',
        'ALTER'
    ),
    0
) <> 0
BEGIN
    THROW 50024, 'Application can alter business tables.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        'dbo.__EFMigrationsHistory',
        'OBJECT',
        'UPDATE'
    ),
    0
) <> 0
BEGIN
    THROW 50025, 'Application can modify migration history.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        'dbo.AuditLogs',
        'OBJECT',
        'DELETE'
    ),
    0
) <> 0
BEGIN
    THROW 50026, 'Application can delete audit logs.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        'dbo.AuditLogs',
        'OBJECT',
        'INSERT'
    ),
    0
) <> 1
BEGIN
    THROW 50027, 'Application cannot insert audit logs.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        'dbo.OutboxMessages',
        'OBJECT',
        'UPDATE'
    ),
    0
) <> 1
BEGIN
    THROW 50028, 'Application cannot update Outbox messages.', 1;
END;

IF COALESCE(
    HAS_PERMS_BY_NAME(
        'dbo.Orders',
        'OBJECT',
        'INSERT'
    ),
    0
) <> 1
BEGIN
    THROW 50029, 'Application cannot create orders.', 1;
END;

SELECT TOP (1) Id, Name
FROM dbo.Products;
'@


    Invoke-SqlQuery `
        -Username $appUser `
        -Password $appPassword `
        -Database $databaseName `
        -Query $appQuery


    $passed++

    Write-Host "[PASS] Runtime least-privilege permissions verified."


    # ============================================
    # TEST 7 - RabbitMQ provisioning
    # ============================================

    Invoke-InitializationJob `
        -Service "rabbitmq-provision"


    Invoke-InitializationJob `
        -Service "rabbitmq-provision" `
        -ExtraCommand @("verify")


    $passed++

    Write-Host "[PASS] RabbitMQ topology and policies verified."


    # ============================================
    # TEST 8 - Database idempotency
    # ============================================

    $marker = "EOM provisioning test $testId"


    $updateQuery = @"
UPDATE dbo.Products

SET Name = N'$marker'

WHERE Id = 1;

IF @@ROWCOUNT <> 1
BEGIN
    THROW 50030, 'Could not update smoke-test product.', 1;
END;
"@


    # Real update using runtime credentials.
    # The database belongs only to the smoke test.
    Invoke-SqlQuery `
        -Username $appUser `
        -Password $appPassword `
        -Database $databaseName `
        -Query $updateQuery


    # Execute every initialization job again.
    Initialize-Database


    Verify-DatabaseSchema


    $verifyMarkerQuery = @"
IF NOT EXISTS
(
    SELECT 1
    FROM dbo.Products
    WHERE Id = 1
    AND Name = N'$marker'
)
BEGIN
    THROW 50031, 'Initialization overwrote existing data.', 1;
END;
"@


    Invoke-SqlQuery `
        -Username $appUser `
        -Password $appPassword `
        -Database $databaseName `
        -Query $verifyMarkerQuery


    $passed++

    Write-Host "[PASS] Database initialization is repeatable and preserved test data."


    # ============================================
    # TEST 9 - RabbitMQ idempotency
    # ============================================

    Invoke-InitializationJob `
        -Service "rabbitmq-provision"


    Invoke-InitializationJob `
        -Service "rabbitmq-provision" `
        -ExtraCommand @("verify")


    $passed++

    Write-Host "[PASS] RabbitMQ provisioning is repeatable."


    # ============================================
    # TEST 10 - Real message routing
    # ============================================

    Invoke-Compose -ComposeCommand @(

        "run",

        "--rm",

        "--no-deps",

        "-e", "EOM_SMOKE_TEST_ID",

        "rabbitmq-provision",

        "smoke"

    ) | ForEach-Object {

        Write-Host $_
    }


    $passed++

    Write-Host "[PASS] Main routing, DLQ and retry return verified."


    # ============================================
    # FINAL SUMMARY
    # ============================================

    Write-Host ""
    Write-Host "=========================================="

    Write-Host "Passed: $passed / 10" `
        -ForegroundColor Green

    Write-Host "All provisioning smoke checks passed."

    Write-Host "=========================================="

}
catch {

    Write-Host ""

    Write-Host "[FAIL] $($_.Exception.Message)" `
        -ForegroundColor Red

    Write-Host "Passed before failure: $passed / 10"

    Write-Host "Failed project: $projectName"

    throw

}
finally {

    $cleanupFailed = $false

    try {

        # Remove only the uniquely named,
        # isolated provisioning test project.
        if (
            $cleanupRequired -and
            $projectName -match
                '^eom-provision-smoke-[a-f0-9]{32}$'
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
                    "[Cleanup] Temporary provisioning " +
                    "project removed."
                )
            }
        }

    } finally {

        foreach ($key in $previousEnvironment.Keys) {

            [Environment]::SetEnvironmentVariable(
                $key,

                $previousEnvironment[$key],

                "Process"
            )
        }

        Remove-Item `
            $emptyEnvFile `
            -ErrorAction SilentlyContinue
    }


    if ($cleanupFailed -and $passed -eq 10) {

        throw "Smoke checks passed, but cleanup failed."
    }
}