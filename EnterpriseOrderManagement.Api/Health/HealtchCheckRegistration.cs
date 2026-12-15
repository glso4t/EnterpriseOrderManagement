using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using HealthCheckRegistrationType =
    Microsoft.Extensions.Diagnostics.HealthChecks
        .HealthCheckRegistration;

namespace EnterpriseOrderManagement.Api.Health;

public static class HealthCheckRegistration
{
    public static IServiceCollection AddEomHealthChecks(
        this IServiceCollection services)
    {
        services
            .AddHealthChecks()

            // Required for API readiness.
            .AddCheck<ApplicationReadinessHealthCheck>(
                name: "application",
                failureStatus: HealthStatus.Unhealthy,
                tags: new[] { "ready", "dependencies" }
            )

            // Required for API readiness.
            .AddCheck<SqlServerHealthCheck>(
                name: "sqlserver",
                failureStatus: HealthStatus.Unhealthy,
                tags: new[] { "ready", "dependencies" },
                timeout: TimeSpan.FromSeconds(3)
            )

            // Diagnostic dependency.
            // Not required for accepting orders.
            .AddCheck<RabbitMqHealthCheck>(
                name: "rabbitmq",
                failureStatus: HealthStatus.Degraded,
                tags: new[] { "dependencies" }
            );

        return services;
    }


    public static WebApplication MapEomHealthChecks(
        this WebApplication app)
    {
        // Liveness: no external dependency checks.
        app.MapHealthChecks(
            "/health/live",
            CreateOptions(_ => false)
        )
        .AllowAnonymous()
        .DisableRateLimiting();


        // Readiness: application lifecycle and SQL Server.
        app.MapHealthChecks(
            "/health/ready",
            CreateOptions(
                registration =>
                    registration.Tags.Contains("ready")
            )
        )
        .AllowAnonymous()
        .DisableRateLimiting();


        // Diagnostic health of all registered dependencies.
        app.MapHealthChecks(
            "/health/dependencies",
            CreateOptions(
                registration =>
                    registration.Tags.Contains("dependencies")
            )
        )
        .AllowAnonymous();

        return app;
    }


    private static HealthCheckOptions CreateOptions(
        Func<HealthCheckRegistrationType, bool> predicate)
    {
        return new HealthCheckOptions
        {
            Predicate = predicate,

            ResultStatusCodes =
                new Dictionary<HealthStatus, int>
                {
                    [HealthStatus.Healthy] =
                        StatusCodes.Status200OK,

                    [HealthStatus.Degraded] =
                        StatusCodes.Status200OK,

                    [HealthStatus.Unhealthy] =
                        StatusCodes.Status503ServiceUnavailable
                },

            AllowCachingResponses = false,

            ResponseWriter = async (context, report) =>
            {
                // Expose only status information.
                // Never expose exceptions, credentials
                // or database connection strings.
                var response = new
                {
                    status = report.Status.ToString(),

                    checks = report.Entries.ToDictionary(
                        entry => entry.Key,
                        entry => entry.Value.Status.ToString()
                    )
                };

                await context.Response.WriteAsJsonAsync(
                    response
                );
            }
        };
    }
}