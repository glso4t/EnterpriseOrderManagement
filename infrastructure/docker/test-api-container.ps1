param(
    [string]$Image = "eom-api:lesson26",

    [int]$StartupTimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"


# Execute a Docker command and fail if its exit code
# is different from zero.
function Invoke-Docker {

    param(
        [string[]]$DockerArgs
    )

    $result = & docker @DockerArgs

    if ($LASTEXITCODE -ne 0) {

        throw "Docker command failed with exit code $LASTEXITCODE."
    }

    return $result
}


# Simple assertion helper for container smoke checks.
function Assert-Condition {

    param(
        [bool]$Condition,

        [string]$Message
    )

    if (-not $Condition) {

        throw $Message
    }
}


# Read the HTTP status code from an endpoint
# inside the isolated container.
function Get-ContainerHttpStatus {

    param(
        [string]$Container,

        [string]$Path
    )

    $status = Invoke-Docker -DockerArgs @(
        "exec",
        $Container,
        "curl",
        "--noproxy", "*",
        "--silent",
        "--show-error",
        "--max-time", "10",
        "--output", "/dev/null",
        "--write-out", "%{http_code}",
        "http://127.0.0.1:8080$Path"
    )

    return [int]$status
}


# Use a unique container name for each execution.
$containerName =
    "eom-api-smoke-" +
    [Guid]::NewGuid().ToString("N").Substring(0, 12)

$containerCreated = $false

$passed = 0


try {

    Write-Host "======================================"
    Write-Host "EOM API Container Smoke Tests"
    Write-Host "Image: $Image"
    Write-Host "======================================"


    # ==============================================
    # TEST 1 - No SDK in the final runtime image
    # ==============================================

    $sdks = Invoke-Docker -DockerArgs @(
        "run",
        "--rm",
        "--network", "none",
        "--entrypoint", "dotnet",
        $Image,
        "--list-sdks"
    )

    Assert-Condition `
        -Condition (
            [string]::IsNullOrWhiteSpace(
                ($sdks -join "`n")
            )
        ) `
        -Message "The final image contains a .NET SDK."

    $passed++

    Write-Host "[PASS] Runtime image contains no SDK."


    # ==============================================
    # TEST 2 - Non-root execution
    # ==============================================

    $uid = Invoke-Docker -DockerArgs @(
        "run",
        "--rm",
        "--network", "none",
        "--entrypoint", "id",
        $Image,
        "-u"
    )

    Assert-Condition `
        -Condition (([int]$uid) -gt 0) `
        -Message "The container is running as root."

    $passed++

    Write-Host "[PASS] Non-root execution. UID: $uid"


    # ==============================================
    # TEST 3 - Published application exists
    # ==============================================

    Invoke-Docker -DockerArgs @(
        "run",
        "--rm",
        "--network", "none",
        "--entrypoint", "/usr/bin/test",
        $Image,
        "-r",
        "/app/EnterpriseOrderManagement.Api.dll"
    ) | Out-Null

    $passed++

    Write-Host "[PASS] Published application is readable."


    # ==============================================
    # Prepare isolated smoke-test configuration
    # ==============================================

    # Generate a temporary test-only JWT secret.
    # This is not a production signing key.
    $jwtSecret =
        [Guid]::NewGuid().ToString("N") +
        [Guid]::NewGuid().ToString("N")


    # Intentionally unreachable SQL Server.
    # The container has no external network access.
    $connectionString =
        "Server=127.0.0.1,1433;" +
        "Database=EomSmokeTests;" +
        "User Id=smoke-user;" +
        "Password=SmokeTestOnly123!;" +
        "Encrypt=True;" +
        "TrustServerCertificate=True;" +
        "Connect Timeout=1;" +
        "ConnectRetryCount=0;"


    # ==============================================
    # TEST 4 - Container startup and Docker health
    # ==============================================

    Invoke-Docker -DockerArgs @(
        "run",
        "-d",

        "--name", $containerName,

        "--network", "none",

        "--env", "ASPNETCORE_ENVIRONMENT=Production",

        "--env", "ASPNETCORE_HTTP_PORTS=8080",

        "--env", "IdentitySeeding__Enabled=false",

        "--env",
        "ConnectionStrings__DefaultConnection=$connectionString",

        "--env", "Jwt__SecretKey=$jwtSecret",

        "--env", "RabbitMQ__HostName=127.0.0.1",

        "--env", "RabbitMQ__Port=5672",

        "--env", "RabbitMQ__UserName=smoke-user",

        "--env", "RabbitMQ__Password=smoke-password",

        "--env", "RabbitMQ__VirtualHost=/",

        $Image
    ) | Out-Null

    $containerCreated = $true

    $deadline =
        [DateTime]::UtcNow.AddSeconds(
            $StartupTimeoutSeconds
        )

    $healthy = $false


    # Poll the actual Docker health state instead of
    # assuming that startup always takes a fixed time.
    while ([DateTime]::UtcNow -lt $deadline) {

        $running = Invoke-Docker -DockerArgs @(
            "inspect",
            "--format",
            "{{.State.Running}}",
            $containerName
        )

        if ($running -ne "true") {

            throw "The API container stopped during startup."
        }


        $healthStatus = Invoke-Docker -DockerArgs @(
            "inspect",
            "--format",
            "{{.State.Health.Status}}",
            $containerName
        )

        Write-Host "[WAIT] Docker health: $healthStatus"


        if ($healthStatus -eq "healthy") {

            $healthy = $true

            break
        }

        Start-Sleep -Seconds 2
    }


    Assert-Condition `
        -Condition $healthy `
        -Message "Container did not become healthy before the deadline."

    $passed++

    Write-Host "[PASS] Container started and became healthy."


    # ==============================================
    # TEST 5 - Liveness returns HTTP 200
    # ==============================================

    $liveStatus = Get-ContainerHttpStatus `
        -Container $containerName `
        -Path "/health/live"

    Assert-Condition `
        -Condition ($liveStatus -eq 200) `
        -Message "Liveness endpoint did not return HTTP 200."

    $passed++

    Write-Host "[PASS] Liveness returned HTTP 200."


    # ==============================================
    # TEST 6 - Readiness returns HTTP 503
    # ==============================================

    $readyStatus = Get-ContainerHttpStatus `
        -Container $containerName `
        -Path "/health/ready"

    Assert-Condition `
        -Condition ($readyStatus -eq 503) `
        -Message "Readiness must return HTTP 503 without SQL Server."

    $passed++

    Write-Host "[PASS] Readiness returned HTTP 503."


    # ==============================================
    # TEST 7 - Dependency health reporting
    # ==============================================

    $dependencyJson = Invoke-Docker -DockerArgs @(
        "exec",
        $containerName,
        "curl",
        "--noproxy", "*",
        "--silent",
        "--show-error",
        "--max-time", "10",
        "http://127.0.0.1:8080/health/dependencies"
    )

    $dependencyHealth =
        ($dependencyJson -join "`n") |
        ConvertFrom-Json


    Assert-Condition `
        -Condition (
            $dependencyHealth.status -eq "Unhealthy"
        ) `
        -Message "Overall dependency health must be Unhealthy."


    Assert-Condition `
        -Condition (
            $dependencyHealth.checks.application -eq "Healthy"
        ) `
        -Message "Application lifecycle must be Healthy."


    Assert-Condition `
        -Condition (
            $dependencyHealth.checks.sqlserver -eq "Unhealthy"
        ) `
        -Message "SQL Server must be reported as Unhealthy."


    Assert-Condition `
        -Condition (
            $dependencyHealth.checks.rabbitmq -eq "Degraded"
        ) `
        -Message "RabbitMQ must be reported as Degraded."


    $passed++

    Write-Host "[PASS] Dependency health is correct."


    # ==============================================
    # TEST 8 - Graceful shutdown
    # ==============================================

    Invoke-Docker -DockerArgs @(
        "stop",
        "--time", "40",
        $containerName
    ) | Out-Null


    $exitCode = Invoke-Docker -DockerArgs @(
        "inspect",
        "--format",
        "{{.State.ExitCode}}",
        $containerName
    )


    Assert-Condition `
        -Condition (([int]$exitCode) -eq 0) `
        -Message "Container did not shut down successfully. Exit code: $exitCode"

    $passed++

    Write-Host "[PASS] Graceful shutdown completed."


    Write-Host ""
    Write-Host "======================================"

    Write-Host "Passed: $passed / 8" `
        -ForegroundColor Green

    Write-Host "All container smoke checks passed."

    Write-Host "======================================"

}
catch {

    Write-Host ""
    Write-Host "[FAIL] $($_.Exception.Message)" `
        -ForegroundColor Red

    Write-Host "Passed before failure: $passed / 8"


    # Print diagnostic logs for the isolated test container.
    if ($containerCreated) {

        Write-Host ""
        Write-Host "Container diagnostic logs:"

        & docker logs --tail 80 $containerName
    }

    throw

}
finally {

    # Remove only the container created by this script.
    if ($containerCreated) {

        & docker rm -f $containerName | Out-Null

        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Could not remove test container $containerName."
        }
        else {
            Write-Host "[Cleanup] Test container removed."
        }
    }
}