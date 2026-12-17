param(
    [string]$Image = "eom-frontend:lesson28",

    [int]$StartupTimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"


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


# Resolve local files independently of the current directory.
$tlsPath = (
    Resolve-Path (Join-Path $PSScriptRoot "tls")
).Path

$stubPath = (
    Resolve-Path (
        Join-Path $PSScriptRoot "frontend-smoke-upstream.mjs"
    )
).Path

foreach ($file in @("localhost.pem", "localhost.key")) {

    if (-not (Test-Path (Join-Path $tlsPath $file))) {

        throw "Missing TLS file: $file"
    }
}


# Unique resources for this smoke test.
$suffix = [Guid]::NewGuid().ToString("N").Substring(0, 12)

$network = "eom-frontend-smoke-$suffix"

$frontend = "eom-frontend-smoke-web-$suffix"

$upstream = "eom-frontend-smoke-api-$suffix"

$networkCreated = $false

$frontendCreated = $false

$upstreamCreated = $false

$passed = 0


# Execute curl inside the frontend container.
function Get-FrontendResponse {

    param(
        [string]$Path,

        [string[]]$ExtraArgs = @(),

        [switch]$Http
    )

    if ($Http) {

        $url = "http://127.0.0.1:8080$Path"

        $tlsArgs = @()

    } else {

        $url = "https://localhost:8443$Path"

        $tlsArgs = @(
            "--cacert", "/run/eom-tls/localhost.pem",

            "--resolve", "localhost:8443:127.0.0.1"
        )
    }

    $dockerArgs = @(
        "exec", $frontend,

        "curl",

        "--noproxy", "*",

        "--silent",

        "--show-error",

        "--max-time", "10"
    ) + $tlsArgs + $ExtraArgs + @($url)

    return Invoke-Docker -DockerArgs $dockerArgs
}


function Get-HttpsStatus {

    param(
        [string]$Path
    )

    $result = Get-FrontendResponse `
        -Path $Path `
        -ExtraArgs @(
            "--output", "/dev/null",

            "--write-out", "%{http_code}"
        )

    return [int]$result
}


try {

    Write-Host "EOM Frontend Container Smoke Tests"


    # ============================================
    # TEST 1 - Non-root runtime, no Node.js or npm
    # ============================================

    $uid = Invoke-Docker -DockerArgs @(
        "run", "--rm",

        "--network", "none",

        "--entrypoint", "id",

        $Image, "-u"
    )

    Assert-Condition `
        -Condition (([int]$uid) -gt 0) `
        -Message "Nginx must not run as root."

    Invoke-Docker -DockerArgs @(
        "run", "--rm",

        "--network", "none",

        "--entrypoint", "sh",

        $Image,

        "-c",

        "if command -v node || command -v npm; then exit 1; fi"
    ) | Out-Null

    $passed++

    Write-Host "[PASS] Non-root runtime without Node.js or npm."


    # ============================================
    # Prepare isolated Docker infrastructure
    # ============================================

    Invoke-Docker -DockerArgs @(
        "network", "create",

        "--internal",

        $network
    ) | Out-Null

    $networkCreated = $true


    # Fake API, reachable through the Docker alias api.
    Invoke-Docker -DockerArgs @(
        "run", "-d",

        "--name", $upstream,

        "--network", $network,

        "--network-alias", "api",

        "--mount",
        "type=bind,source=$stubPath,target=/stub.mjs,readonly",

        "node:24-bookworm-slim",

        "node", "/stub.mjs"
    ) | Out-Null

    $upstreamCreated = $true


    Invoke-Docker -DockerArgs @(
        "run", "-d",

        "--name", $frontend,

        "--network", $network,

        "--mount",
        "type=bind,source=$tlsPath,target=/run/eom-tls,readonly",

        $Image
    ) | Out-Null

    $frontendCreated = $true


    # ============================================
    # TEST 2 - Docker health and configuration
    # ============================================

    $deadline = [DateTime]::UtcNow.AddSeconds(
        $StartupTimeoutSeconds
    )

    $healthy = $false

    while ([DateTime]::UtcNow -lt $deadline) {

        $running = Invoke-Docker -DockerArgs @(
            "inspect", "--format",

            "{{.State.Running}}",

            $frontend
        )

        if ($running -ne "true") {

            throw "Frontend stopped during startup."
        }

        $healthStatus = Invoke-Docker -DockerArgs @(
            "inspect", "--format",

            "{{.State.Health.Status}}",

            $frontend
        )

        if ($healthStatus -eq "healthy") {

            $healthy = $true

            break
        }

        Write-Host "[WAIT] Docker health: $healthStatus"

        Start-Sleep -Seconds 2
    }

    Assert-Condition `
        -Condition $healthy `
        -Message "Frontend did not become healthy."

    Invoke-Docker -DockerArgs @(
        "exec", $frontend,

        "nginx", "-t"
    ) | Out-Null

    $passed++

    Write-Host "[PASS] Docker health and Nginx configuration."


    # ============================================
    # TEST 3 - HTTP to HTTPS redirect
    # ============================================

    $redirect = (
        Get-FrontendResponse `
            -Path "/orders?page=2" `
            -Http `
            -ExtraArgs @(
                "--header", "Host: localhost",

                "--dump-header", "-",

                "--output", "/dev/null"
            )
    ) -join "`n"

    Assert-Condition `
        -Condition (
            ($redirect -match "HTTP/1\.1 308") -and
            ($redirect -match "Location: https://localhost:8443/orders\?page=2")
        ) `
        -Message "Unexpected HTTP to HTTPS redirect."

    $passed++

    Write-Host "[PASS] HTTP redirects correctly to HTTPS."


    # ============================================
    # TEST 4 - TLS, React and SPA routing
    # ============================================

    $index = (
        Get-FrontendResponse -Path "/"
    ) -join "`n"

    Assert-Condition `
        -Condition ((Get-HttpsStatus "/") -eq 200) `
        -Message "Frontend root must return HTTP 200."

    Assert-Condition `
        -Condition (
            $index -match "Enterprise Order Management"
        ) `
        -Message "Expected EOM frontend was not returned."

    foreach ($path in @(
        "/orders", "/products", "/customers", "/login"
    )) {

        Assert-Condition `
            -Condition ((Get-HttpsStatus $path) -eq 200) `
            -Message "SPA route $path failed."

        $html = (
            Get-FrontendResponse -Path $path
        ) -join "`n"

        Assert-Condition `
            -Condition ($html -ceq $index) `
            -Message "SPA route did not return index.html."
    }

    $assetMatch = [regex]::Match(
        $index,
        'src="(/assets/[^"]+\.js)"'
    )

    Assert-Condition `
        -Condition $assetMatch.Success `
        -Message "Could not find Vite JavaScript asset."

    $assetPath = $assetMatch.Groups[1].Value

    Assert-Condition `
        -Condition ((Get-HttpsStatus $assetPath) -eq 200) `
        -Message "Vite JavaScript asset is unavailable."

    $passed++

    Write-Host "[PASS] HTTPS, React assets and SPA routing."


    # ============================================
    # TEST 5 - Invalid paths and host validation
    # ============================================

    Assert-Condition `
        -Condition (
            (Get-HttpsStatus "/assets/missing.js") -eq 404
        ) `
        -Message "Missing assets must return HTTP 404."

    Assert-Condition `
        -Condition (
            (Get-HttpsStatus "/health/dependencies") -eq 404
        ) `
        -Message "Internal API diagnostics must not be proxied."

    $invalidHost = Get-FrontendResponse `
        -Path "/" `
        -ExtraArgs @(
            "--header", "Host: invalid.example",

            "--output", "/dev/null",

            "--write-out", "%{http_code}"
        )

    Assert-Condition `
        -Condition (([int]$invalidHost) -eq 421) `
        -Message "Unexpected Host header was accepted."

    $passed++

    Write-Host "[PASS] Missing assets and invalid hosts rejected."


    # ============================================
    # TEST 6 - Reverse proxy path preservation
    # ============================================

    $deadline = [DateTime]::UtcNow.AddSeconds(
        $StartupTimeoutSeconds
    )

    $apiReady = $false

    while ([DateTime]::UtcNow -lt $deadline) {

        if (
            (Get-HttpsStatus "/api/v1/orders?page=2") -eq 200
        ) {

            $apiReady = $true

            break
        }

        Start-Sleep -Seconds 2
    }

    Assert-Condition `
        -Condition $apiReady `
        -Message "Fake API did not become reachable."

    $proxyResult = (
        (Get-FrontendResponse `
            -Path "/api/v1/orders?page=2") -join "`n"
    ) | ConvertFrom-Json

    Assert-Condition `
        -Condition (
            ($proxyResult.method -eq "GET") -and
            ($proxyResult.url -eq "/api/v1/orders?page=2") -and
            ($proxyResult.host -eq "localhost:8443")
        ) `
        -Message "Reverse proxy changed the request path or host."

    $passed++

    Write-Host "[PASS] API path and query string preserved."


    # ============================================
    # TEST 7 - Forwarded header spoofing protection
    # ============================================

    $proxyResult = (
        (Get-FrontendResponse `
            -Path "/api/v1/orders" `
            -ExtraArgs @(
                "--header", "X-Forwarded-For: 192.0.2.123",

                "--header", "X-Forwarded-Proto: http",

                "--header", "X-Forwarded-Host: invalid.example",

                "--header", "Forwarded: proto=http"
            )) -join "`n"
    ) | ConvertFrom-Json

    Assert-Condition `
        -Condition (
            ($proxyResult.forwardedFor -eq "127.0.0.1") -and
            ($proxyResult.forwardedProto -eq "https") -and
            ($null -eq $proxyResult.forwardedHost) -and
            ($null -eq $proxyResult.forwarded)
        ) `
        -Message "Untrusted forwarded headers were preserved."

    $passed++

    Write-Host "[PASS] Forwarded headers sanitized."


    # ============================================
    # TEST 8 - Authentication header and cookie flow
    # ============================================

    $authArgs = @(
        "--request", "POST",

        "--header", "Origin: https://localhost:8443",

        "--header", "X-Refresh-Request: 1",

        "--header", "Authorization: Bearer smoke-token",

        "--header", "Cookie: eom_refresh=old-smoke-cookie",

        "--data", "lesson28"
    )

    $authResult = (
        (Get-FrontendResponse `
            -Path "/api/v1/auth/refresh" `
            -ExtraArgs $authArgs) -join "`n"
    ) | ConvertFrom-Json

    Assert-Condition `
        -Condition (
            ($authResult.method -eq "POST") -and
            ($authResult.origin -eq "https://localhost:8443") -and
            ($authResult.refreshHeader -eq "1") -and
            ($authResult.authorization -eq "Bearer smoke-token") -and
            ($authResult.cookie -eq "eom_refresh=old-smoke-cookie") -and
            ($authResult.body -eq "lesson28")
        ) `
        -Message "Authentication request was not preserved."

    $cookieHeaders = (
        Get-FrontendResponse `
            -Path "/api/v1/auth/refresh" `
            -ExtraArgs (
                $authArgs + @(
                    "--dump-header", "-",

                    "--output", "/dev/null"
                )
            )
    ) -join "`n"

    Assert-Condition `
        -Condition (
            $cookieHeaders -match
            "Set-Cookie: eom_refresh=smoke-cookie; Path=/api/v1/auth; HttpOnly; Secure; SameSite=None"
        ) `
        -Message "Secure refresh cookie was not preserved."

    $passed++

    Write-Host "[PASS] Authentication headers and cookie forwarding."


# ============================================
# TEST 9 - API errors and upstream outage
# ============================================

Assert-Condition `
    -Condition (
        (Get-HttpsStatus "/api/v1/missing") -eq 404
    ) `
    -Message "Upstream 404 was not preserved."


Invoke-Docker -DockerArgs @(
    "rm", "-f", $upstream
) | Out-Null

$upstreamCreated = $false


# Depending on the network failure, Nginx
# may return either Bad Gateway or Gateway Timeout.

$outageStatus = Get-HttpsStatus "/api/v1/orders"


Assert-Condition `
    -Condition ($outageStatus -in @(502, 504)) `
    -Message "Expected HTTP 502 or 504 without upstream API. Actual: $outageStatus"


Write-Host "[INFO] Upstream outage returned HTTP $outageStatus."


# Static frontend must remain available,
# even when the upstream API is unavailable.

Assert-Condition `
    -Condition ((Get-HttpsStatus "/orders") -eq 200) `
    -Message "Static frontend stopped during API outage."


$passed++

Write-Host "[PASS] API failures do not break static frontend."


    # ============================================
    # TEST 10 - Graceful Nginx shutdown
    # ============================================

    Invoke-Docker -DockerArgs @(
        "stop", "--time", "15", $frontend
    ) | Out-Null

    $exitCode = Invoke-Docker -DockerArgs @(
        "inspect", "--format",

        "{{.State.ExitCode}}",

        $frontend
    )

    Assert-Condition `
        -Condition (([int]$exitCode) -eq 0) `
        -Message "Nginx did not stop gracefully."

    $passed++

    Write-Host "[PASS] Graceful Nginx shutdown."

    Write-Host ""

    Write-Host "Passed: $passed / 10" `
        -ForegroundColor Green

}
catch {

    Write-Host "[FAIL] $($_.Exception.Message)" `
        -ForegroundColor Red

    Write-Host "Passed before failure: $passed / 10"

    if ($frontendCreated) {

        & docker logs --tail 80 $frontend
    }

    if ($upstreamCreated) {

        & docker logs --tail 30 $upstream
    }

    throw

}
finally {

    if ($frontendCreated) {

        & docker rm -f $frontend | Out-Null

        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Frontend cleanup failed."
        }
    }

    if ($upstreamCreated) {

        & docker rm -f $upstream | Out-Null

        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Upstream cleanup failed."
        }
    }

    if ($networkCreated) {

        & docker network rm $network | Out-Null

        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Network cleanup failed."
        }
    }
}