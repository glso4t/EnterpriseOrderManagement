using EnterpriseOrderManagement.Api.Services;
using EnterpriseOrderManagement.Api.Services.Interfaces;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace EnterpriseOrderManagement.Api.Health;

public sealed class RabbitMqHealthCheck(
    IRabbitMqConnectionManager connectionManager)
    : IHealthCheck
{
    public Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        // Observe the existing production connection manager.
        // Do not call GetConnectionAsync().
        var connected =
            connectionManager is RabbitMqConnectionManager manager
            && manager.IsConnected;

        var result = connected
            ? HealthCheckResult.Healthy(
                "RabbitMQ connection is open."
            )
            : HealthCheckResult.Degraded(
                "RabbitMQ connection is not available."
            );

        return Task.FromResult(result);
    }
}