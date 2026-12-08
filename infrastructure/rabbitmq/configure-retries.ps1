#requires -Version 7.3

[CmdletBinding()]
param(
    [string]$ContainerName = 'enterprise-rabbitmq',
    [string]$VirtualHost = '/'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandArgumentPassing = 'Standard'

$definition = '{"dead-letter-strategy":"at-least-once","overflow":"reject-publish"}'

& docker exec $ContainerName rabbitmqctl list_policies `
    -p $VirtualHost

if ($LASTEXITCODE -ne 0) {
    throw 'Could not list RabbitMQ policies.'
}

& docker exec $ContainerName rabbitmqctl set_policy `
    -p $VirtualHost `
    notification-retry-safety `
    '^notification-service\.retry\.[1-5]$' `
    $definition `
    --apply-to quorum_queues `
    --priority 20

if ($LASTEXITCODE -ne 0) {
    throw 'Could not configure retry policy.'
}

& docker exec $ContainerName rabbitmqctl list_policies `
    -p $VirtualHost

if ($LASTEXITCODE -ne 0) {
    throw 'Could not verify retry policy.'
}

Write-Host 'Notification retry policy configured.'
Write-Host 'Verify the effective policies after queue creation.'