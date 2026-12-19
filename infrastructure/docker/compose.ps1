Set-StrictMode -Version Latest

$ErrorActionPreference = "Stop"


# ==================================================
# PATHS
# ==================================================

$DockerDirectory = $PSScriptRoot

$RepositoryRoot = (
    Resolve-Path -LiteralPath (
        Join-Path $DockerDirectory "../.."
    )
).Path

$EnvironmentFile = Join-Path `
    $DockerDirectory `
    "compose.env"

$InfrastructureFile = Join-Path `
    $RepositoryRoot `
    "compose.yaml"

$InitializationFile = Join-Path `
    $RepositoryRoot `
    "compose.init.yaml"

$RabbitMqFile = Join-Path `
    $RepositoryRoot `
    "compose.rabbitmq.yaml"

$ApplicationsFile = Join-Path `
    $RepositoryRoot `
    "compose.apps.yaml"


# ==================================================
# VALIDATE REQUIRED FILES
# ==================================================

$RequiredFiles = @(

    $EnvironmentFile,

    $InfrastructureFile,

    $InitializationFile,

    $RabbitMqFile,

    $ApplicationsFile
)


foreach ($file in $RequiredFiles) {

    if (-not (Test-Path -LiteralPath $file)) {

        throw "Required file was not found: $file"
    }
}


# ==================================================
# DOCKER COMPOSE ARGUMENTS
# ==================================================

$ComposeArguments = @(

    "compose",

    "--project-name", "eom-infra",

    "--project-directory", $RepositoryRoot,

    "--env-file", $EnvironmentFile,

    "-f", $InfrastructureFile,

    "-f", $InitializationFile,

    "-f", $RabbitMqFile,

    "-f", $ApplicationsFile
)


# ==================================================
# DEFAULT ACTION
# ==================================================

if ($args.Count -eq 0) {

    $ComposeArguments += @(

        "ps",

        "-a"
    )
}
else {

    $ComposeArguments += $args
}


# ==================================================
# PRESERVE EXISTING ENVIRONMENT VARIABLES
# ==================================================

$OriginalEnvironment = @{}


try {

    # Prevent shell variables from overriding compose.env.

    foreach (
        $line in (
            Get-Content -LiteralPath $EnvironmentFile
        )
    ) {

        if (
            $line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*='
        ) {

            $name = $Matches[1]

            $variable = Get-Item `
                -LiteralPath "Env:$name" `
                -ErrorAction SilentlyContinue

            if ($null -ne $variable) {

                $OriginalEnvironment[$name] = $variable.Value

                Remove-Item -LiteralPath "Env:$name"
            }
        }
    }


    # ==============================================
    # EXECUTE DOCKER COMPOSE
    # ==============================================

    & docker @ComposeArguments


    if ($LASTEXITCODE -ne 0) {

        throw (
            "Docker Compose command failed with exit code " +
            "$LASTEXITCODE."
        )
    }
}
finally {

    # Restore the original PowerShell environment.

    foreach ($entry in $OriginalEnvironment.GetEnumerator()) {

        Set-Item `
            -LiteralPath "Env:$($entry.Key)" `
            -Value $entry.Value
    }
}