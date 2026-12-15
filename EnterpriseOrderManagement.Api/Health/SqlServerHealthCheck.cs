using EnterpriseOrderManagement.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace EnterpriseOrderManagement.Api.Health;

public sealed class SqlServerHealthCheck(
    EnterpriseOrderManagementDbContext dbContext)
    : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        // Check whether EF Core can connect
        // to the configured database.
        var canConnect =
            await dbContext.Database.CanConnectAsync(
                cancellationToken
            );
        if (!canConnect)
        {
            return HealthCheckResult.Unhealthy(
                "SQL Server is unavailable."
            );
        }
        return HealthCheckResult.Healthy(
            "SQL Server connection is available."
        );
    }
}