using EnterpriseOrderManagement.Api.Health;

using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Options;

namespace EnterpriseOrderManagement.Tests;

public class HealthCheckRegistrationTests
{
    [Fact]
    public void AddEomHealthChecks_RegistersAllRequiredChecks()
    {
        // Arrange
        var services =
            new ServiceCollection();

        // Act
        services.AddEomHealthChecks();

        using var provider =
            services.BuildServiceProvider();

        var registrations = provider
            .GetRequiredService<
                IOptions<HealthCheckServiceOptions>>()
            .Value
            .Registrations;

        // Assert
        Assert.Equal(
            3,
            registrations.Count
        );

        Assert.Contains(
            registrations,
            check => check.Name == "application"
        );

        Assert.Contains(
            registrations,
            check => check.Name == "sqlserver"
        );

        Assert.Contains(
            registrations,
            check => check.Name == "rabbitmq"
        );
    }


    [Fact]
    public void AddEomHealthChecks_ExcludesRabbitMqFromReadiness()
    {
        // Arrange
        var services =
            new ServiceCollection();

        services.AddEomHealthChecks();

        using var provider =
            services.BuildServiceProvider();

        var registrations = provider
            .GetRequiredService<
                IOptions<HealthCheckServiceOptions>>()
            .Value
            .Registrations;

        // Act
        var readinessChecks = registrations
            .Where(
                check => check.Tags.Contains("ready")
            )
            .Select(check => check.Name)
            .OrderBy(name => name)
            .ToArray();

        // Assert
        Assert.Equal(
            new[] { "application", "sqlserver" },
            readinessChecks
        );

        Assert.DoesNotContain(
            "rabbitmq",
            readinessChecks
        );
    }


    [Fact]
    public void AddEomHealthChecks_RabbitMqFailureIsDegraded()
    {
        // Arrange
        var services =
            new ServiceCollection();

        services.AddEomHealthChecks();

        using var provider =
            services.BuildServiceProvider();

        var registration = provider
            .GetRequiredService<
                IOptions<HealthCheckServiceOptions>>()
            .Value
            .Registrations
            .Single(
                check => check.Name == "rabbitmq"
            );

        // Assert
        Assert.Equal(
            HealthStatus.Degraded,
            registration.FailureStatus
        );
    }


    [Fact]
    public void AddEomHealthChecks_SqlServerHasTimeout()
    {
        // Arrange
        var services =
            new ServiceCollection();

        services.AddEomHealthChecks();

        using var provider =
            services.BuildServiceProvider();

        var registration = provider
            .GetRequiredService<
                IOptions<HealthCheckServiceOptions>>()
            .Value
            .Registrations
            .Single(
                check => check.Name == "sqlserver"
            );

        // Assert
        Assert.Equal(
            HealthStatus.Unhealthy,
            registration.FailureStatus
        );

        Assert.Equal(
            TimeSpan.FromSeconds(3),
            registration.Timeout
        );
    }
}