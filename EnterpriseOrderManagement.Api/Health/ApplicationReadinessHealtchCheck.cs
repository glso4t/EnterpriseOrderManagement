using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;

namespace EnterpriseOrderManagement.Api.Health;

public sealed class ApplicationReadinessHealthCheck(
    IHostApplicationLifetime applicationLifetime)
    : IHealthCheck
{
    public Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (
            applicationLifetime
                .ApplicationStopping
                .IsCancellationRequested
        )
        {
            return Task.FromResult(
                HealthCheckResult.Unhealthy(
                    "Application is shutting down."
                )
            );
        }

        if (
            !applicationLifetime
                .ApplicationStarted
                .IsCancellationRequested
        )
        {
            return Task.FromResult(
                HealthCheckResult.Unhealthy(
                    "Application startup is not completed."
                )
            );
        }

        return Task.FromResult(
            HealthCheckResult.Healthy(
                "Application startup is completed."
            )
        );
    }
}