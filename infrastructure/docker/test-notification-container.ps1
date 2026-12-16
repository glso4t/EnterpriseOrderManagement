param(
    [string]$Image = "eom-notification:lesson27",

    [int]$StartupTimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"


# ==================================================
# HELPER FUNCTIONS
# ==================================================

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


function Assert-Condition {

    param(
        [bool]$Condition,

        [string]$Message
    )

    if (-not $Condition) {

        throw $Message
    }
}


# Start an isolated Notification Service container.
function Start-NotificationContainer {

    param(
        [string]$ContainerName,

        [string]$VolumeName
    )

    Invoke-Docker -DockerArgs @(
        "run",
        "-d",

        "--name", $ContainerName,

        "--network", "none",

        "--mount",
        "type=volume,source=$VolumeName,target=/data",

        "--env", "NODE_ENV=production",

        "--env", "RABBITMQ_HOST=127.0.0.1",

        "--env", "RABBITMQ_PORT=5672",

        "--env", "RABBITMQ_USERNAME=smoke-user",

        "--env", "RABBITMQ_PASSWORD=smoke-password",

        "--env", "RABBITMQ_VHOST=/",

        "--env", "RABBITMQ_QUEUE=notification-service",

        "--env", "RABBITMQ_PREFETCH=1",

        "--env", "SMTP_HOST=127.0.0.1",

        "--env", "SMTP_PORT=1025",

        "--env", "EMAIL_FROM=orders@example.test",

        "--env", "INBOX_DB_PATH=/data/inbox.db",

        "--env", "INBOX_LEASE_SECONDS=60",

        "--env", "HEALTH_PORT=3001",

        "--env", "SHUTDOWN_TIMEOUT_SECONDS=30",

        $Image
    ) | Out-Null
}


# Wait for Docker to report the container as healthy.
function Wait-ContainerHealthy {

    param(
        [string]$ContainerName
    )

    $deadline =
        [DateTime]::UtcNow.AddSeconds(
            $StartupTimeoutSeconds
        )

    while ([DateTime]::UtcNow -lt $deadline) {

        $running = Invoke-Docker -DockerArgs @(
            "inspect",
            "--format",
            "{{.State.Running}}",
            $ContainerName
        )

        if ($running -ne "true") {

            throw "Container $ContainerName stopped during startup."
        }


        $healthStatus = Invoke-Docker -DockerArgs @(
            "inspect",
            "--format",
            "{{.State.Health.Status}}",
            $ContainerName
        )

        Write-Host "[WAIT] $ContainerName health: $healthStatus"


        if ($healthStatus -eq "healthy") {

            return
        }

        Start-Sleep -Seconds 2
    }

    throw "Container $ContainerName did not become healthy before the deadline."
}


# Call an HTTP health endpoint from inside the container.
function Get-ContainerHealthResponse {

    param(
        [string]$ContainerName,

        [string]$Path
    )

    $javascript = @'
const path = process.argv[1];

const url =
    'http://127.0.0.1:' +
    process.env.HEALTH_PORT +
    path;

const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(3000)
});

const body = await response.json();

console.log(JSON.stringify({
    httpStatus: response.status,
    body
}));
'@

    $result = Invoke-Docker -DockerArgs @(
        "exec",
        $ContainerName,
        "node",
        "--input-type=module",
        "-e",
        $javascript,
        $Path
    )

    return (
        ($result -join "`n") |
        ConvertFrom-Json
    )
}


# Stop the application and verify a normal shutdown.
function Stop-NotificationContainer {

    param(
        [string]$ContainerName
    )

    Invoke-Docker -DockerArgs @(
        "stop",
        "--time", "40",
        $ContainerName
    ) | Out-Null


    $exitCode = Invoke-Docker -DockerArgs @(
        "inspect",
        "--format",
        "{{.State.ExitCode}}",
        $ContainerName
    )


    Assert-Condition `
        -Condition (([int]$exitCode) -eq 0) `
        -Message "Container $ContainerName exited with code $exitCode."


    $logs = & docker logs $ContainerName 2>&1

    if ($LASTEXITCODE -ne 0) {

        throw "Could not read container shutdown logs."
    }

    $logText = $logs -join "`n"


    Assert-Condition `
        -Condition (
            $logText -match '\[Shutdown\] Requested: SIGTERM'
        ) `
        -Message "SIGTERM was not recorded by the shutdown handler."


    Assert-Condition `
        -Condition (
            $logText -match 'Inbox database closed'
        ) `
        -Message "The application did not report closing its SQLite database."
}


# ==================================================
# ISOLATED TEST RESOURCES
# ==================================================

$suffix =
    [Guid]::NewGuid().ToString("N").Substring(0, 12)

$containerA =
    "eom-notification-smoke-a-$suffix"

$containerB =
    "eom-notification-smoke-b-$suffix"

$volumeName =
    "eom-inbox-smoke-$suffix"

$eventId =
    [Guid]::NewGuid().ToString()

$volumeCreated = $false

$containerACreated = $false

$containerBCreated = $false

$passed = 0


try {

    Write-Host "=========================================="
    Write-Host "EOM Notification Container Smoke Tests"
    Write-Host "Image: $Image"
    Write-Host "=========================================="


    # ==============================================
    # TEST 1 - Node.js 24 Runtime
    # ==============================================

    $nodeVersion = Invoke-Docker -DockerArgs @(
        "run",
        "--rm",
        "--network", "none",
        "--entrypoint", "node",
        $Image,
        "--version"
    )


    Assert-Condition `
        -Condition ($nodeVersion -match '^v24\.') `
        -Message "The image must use Node.js 24."


    $passed++

    Write-Host "[PASS] Node.js runtime: $nodeVersion"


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
        -Message "The Notification Service is running as root."


    $passed++

    Write-Host "[PASS] Non-root execution. UID: $uid"


    # ==============================================
    # TEST 3 - Production dependencies only
    # ==============================================

    $dependencyCheck = @'
import assert from 'node:assert/strict';

import { createRequire } from 'node:module';

const require = createRequire(
    '/app/package.json'
);

const productionDependencies = [
    'amqplib',
    'nodemailer',
    'zod'
];

for (const name of productionDependencies) {
    assert.ok(require.resolve(name));
}

const developmentDependencies = [
    'typescript',
    'smtp-server',
    '@types/node',
    '@types/amqplib'
];

for (const name of developmentDependencies) {
    assert.throws(
        () => require.resolve(name + '/package.json'),
        { code: 'MODULE_NOT_FOUND' }
    );
}

console.log('Production dependency checks passed.');
'@

    Invoke-Docker -DockerArgs @(
        "run",
        "--rm",
        "--network", "none",
        "--entrypoint", "node",
        $Image,
        "--input-type=module",
        "-e",
        $dependencyCheck
    ) | Out-Null


    $passed++

    Write-Host "[PASS] Production dependencies are correct."


    # ==============================================
    # TEST 4 - Compiled JavaScript artifacts
    # ==============================================

    $artifactCheck = @'
import assert from 'node:assert/strict';

import {
    existsSync,
    readFileSync
} from 'node:fs';

assert.ok(
    existsSync('/app/dist/index.js')
);

assert.ok(
    existsSync('/app/dist/health/healthServer.js')
);

assert.ok(
    existsSync('/app/dist/inbox/inboxRepository.js')
);

assert.equal(
    existsSync('/app/src'),
    false
);

assert.equal(
    existsSync('/app/tests'),
    false
);

assert.equal(
    existsSync('/app/.env'),
    false
);

const packageJson = JSON.parse(
    readFileSync('/app/package.json', 'utf8')
);

assert.equal(
    packageJson.type,
    'module'
);

console.log('Runtime artifact checks passed.');
'@

    Invoke-Docker -DockerArgs @(
        "run",
        "--rm",
        "--network", "none",
        "--entrypoint", "node",
        $Image,
        "--input-type=module",
        "-e",
        $artifactCheck
    ) | Out-Null


    $passed++

    Write-Host "[PASS] Runtime artifacts are correct."


    # ==============================================
    # Create a dedicated temporary volume
    # ==============================================

    Invoke-Docker -DockerArgs @(
        "volume",
        "create",
        $volumeName
    ) | Out-Null

    $volumeCreated = $true


    # ==============================================
    # TEST 5 - SQLite writable persistent storage
    # ==============================================

    $sqliteCheck = @'
import assert from 'node:assert/strict';

import {
    accessSync,
    constants,
    existsSync
} from 'node:fs';

import {
    openInboxDatabase
} from '/app/dist/database/database.js';

accessSync('/data', constants.W_OK);

const database =
    openInboxDatabase('/data/inbox.db');

try {

    const journalMode = database.prepare(
        'PRAGMA journal_mode'
    ).get();

    assert.equal(
        journalMode.journal_mode,
        'wal'
    );

    const table = database.prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
         AND name = 'InboxMessages'`
    ).get();

    assert.ok(table);

    assert.ok(
        existsSync('/data/inbox.db')
    );

} finally {

    database.close();
}

console.log('SQLite volume checks passed.');
'@

    Invoke-Docker -DockerArgs @(
        "run",
        "--rm",

        "--network", "none",

        "--mount",
        "type=volume,source=$volumeName,target=/data",

        "--entrypoint", "node",

        $Image,

        "--input-type=module",
        "-e",
        $sqliteCheck
    ) | Out-Null


    $passed++

    Write-Host "[PASS] SQLite Inbox initialized in writable volume."


    # ==============================================
    # TEST 6 - Container startup and Docker health
    # ==============================================

    Start-NotificationContainer `
        -ContainerName $containerA `
        -VolumeName $volumeName

    $containerACreated = $true


    Wait-ContainerHealthy `
        -ContainerName $containerA


    $passed++

    Write-Host "[PASS] Notification container became healthy."


    # ==============================================
    # TEST 7 - Liveness and readiness
    # ==============================================

    $live = Get-ContainerHealthResponse `
        -ContainerName $containerA `
        -Path "/health/live"


    Assert-Condition `
        -Condition ($live.httpStatus -eq 200) `
        -Message "Liveness must return HTTP 200."


    Assert-Condition `
        -Condition ($live.body.status -eq "Healthy") `
        -Message "Unexpected liveness response."


    $ready = Get-ContainerHealthResponse `
        -ContainerName $containerA `
        -Path "/health/ready"


    Assert-Condition `
        -Condition ($ready.httpStatus -eq 503) `
        -Message "Readiness must return HTTP 503 without RabbitMQ."


    Assert-Condition `
        -Condition ($ready.body.status -eq "Unhealthy") `
        -Message "Unexpected readiness response."


    Assert-Condition `
        -Condition (
            $ready.body.state -in @(
                "starting",
                "recovering"
            )
        ) `
        -Message "Unexpected consumer lifecycle state."


    $passed++

    Write-Host "[PASS] Liveness 200 and readiness 503."


    # ==============================================
    # TEST 8 - Complete a synthetic Inbox event
    # ==============================================

    $seedInbox = @'
import assert from 'node:assert/strict';

import { createHash } from 'node:crypto';

import {
    openInboxDatabase
} from '/app/dist/database/database.js';

import {
    InboxRepository
} from '/app/dist/inbox/inboxRepository.js';

const eventId = process.argv[1];

const identity = {
    eventId,
    eventType: 'OrderCreated',
    payloadHash: createHash('sha256')
        .update('lesson27-smoke-test-payload')
        .digest('hex')
};

const database =
    openInboxDatabase('/data/inbox.db');

try {

    const repository =
        new InboxRepository(database, 60000);

    const result =
        repository.tryClaim(identity);

    assert.equal(
        result.kind,
        'Acquired'
    );

    repository.markSendStarted(
        result.claim
    );

    // Simulate a successful email operation.
    // No real email is sent by this smoke test.

    repository.markCompleted(
        result.claim
    );

    const message =
        repository.get(eventId);

    assert.equal(
        message.Status,
        'Completed'
    );

    assert.equal(
        message.AttemptCount,
        1
    );

    assert.ok(
        message.CompletedOnUtc !== null
    );

    console.log('Synthetic event completed.');

} finally {

    database.close();
}
'@

    Invoke-Docker -DockerArgs @(
        "exec",
        $containerA,
        "node",
        "--input-type=module",
        "-e",
        $seedInbox,
        $eventId
    ) | Out-Null


    $passed++

    Write-Host "[PASS] Synthetic Inbox event completed."


    # ==============================================
    # TEST 9 - Graceful shutdown of container A
    # ==============================================

    Stop-NotificationContainer `
        -ContainerName $containerA


    Invoke-Docker -DockerArgs @(
        "rm",
        $containerA
    ) | Out-Null

    $containerACreated = $false


    $passed++

    Write-Host "[PASS] First container stopped gracefully and was removed."


    # ==============================================
    # TEST 10 - Replacement and Inbox persistence
    # ==============================================

    Start-NotificationContainer `
        -ContainerName $containerB `
        -VolumeName $volumeName

    $containerBCreated = $true


    Wait-ContainerHealthy `
        -ContainerName $containerB


    $verifyInbox = @'
import assert from 'node:assert/strict';

import { createHash } from 'node:crypto';

import {
    openInboxDatabase
} from '/app/dist/database/database.js';

import {
    InboxRepository
} from '/app/dist/inbox/inboxRepository.js';

const eventId = process.argv[1];

const identity = {
    eventId,
    eventType: 'OrderCreated',
    payloadHash: createHash('sha256')
        .update('lesson27-smoke-test-payload')
        .digest('hex')
};

const database =
    openInboxDatabase('/data/inbox.db');

try {

    const repository =
        new InboxRepository(database, 60000);

    const existing =
        repository.get(eventId);

    assert.ok(existing);

    assert.equal(
        existing.Status,
        'Completed'
    );

    const duplicate =
        repository.tryClaim(identity);

    assert.equal(
        duplicate.kind,
        'Completed'
    );

    const message =
        repository.get(eventId);

    assert.equal(
        message.AttemptCount,
        1
    );

    console.log(
        'Completed event survived container replacement.'
    );

} finally {

    database.close();
}
'@

    Invoke-Docker -DockerArgs @(
        "exec",
        $containerB,
        "node",
        "--input-type=module",
        "-e",
        $verifyInbox,
        $eventId
    ) | Out-Null


    Stop-NotificationContainer `
        -ContainerName $containerB


    $passed++

    Write-Host "[PASS] Inbox persisted and duplicate claim was prevented."
    Write-Host "[PASS DETAIL] Replacement container stopped gracefully."


    # ==============================================
    # FINAL TEST SUMMARY
    # ==============================================

    Write-Host ""
    Write-Host "=========================================="

    Write-Host "Passed: $passed / 10" `
        -ForegroundColor Green

    Write-Host "All Notification container smoke checks passed."

    Write-Host "=========================================="

}
catch {

    Write-Host ""

    Write-Host "[FAIL] $($_.Exception.Message)" `
        -ForegroundColor Red

    Write-Host "Passed before failure: $passed / 10"


    if ($containerACreated) {

        Write-Host ""
        Write-Host "Container A diagnostic logs:"

        & docker logs --tail 80 $containerA
    }


    if ($containerBCreated) {

        Write-Host ""
        Write-Host "Container B diagnostic logs:"

        & docker logs --tail 80 $containerB
    }

    throw

}
finally {

    # Remove only resources created by this smoke test.

    if ($containerACreated) {

        & docker rm -f $containerA | Out-Null

        if ($LASTEXITCODE -ne 0) {

            Write-Warning "Could not remove $containerA."
        }
    }


    if ($containerBCreated) {

        & docker rm -f $containerB | Out-Null

        if ($LASTEXITCODE -ne 0) {

            Write-Warning "Could not remove $containerB."
        }
    }


    if ($volumeCreated) {

        & docker volume rm $volumeName | Out-Null

        if ($LASTEXITCODE -ne 0) {

            Write-Warning "Could not remove test volume $volumeName."
        }
        else {

            Write-Host "[Cleanup] Temporary Inbox volume removed."
        }
    }
}