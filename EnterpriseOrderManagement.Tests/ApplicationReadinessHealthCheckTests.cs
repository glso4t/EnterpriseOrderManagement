using EnterpriseOrderManagement.Api.Health;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Moq;

namespace EnterpriseOrderManagement.Tests;

public class ApplicationReadinessHealthCheckTests
{
    [Fact]
    public async Task CheckHealthAsync_BeforeStartup_ReturnsUnhealthy()
    {
        // Arrange
        var lifetime =
            new Mock<IHostApplicationLifetime>();

        lifetime
            .SetupGet(x => x.ApplicationStarted)
            .Returns(CancellationToken.None);

        lifetime
            .SetupGet(x => x.ApplicationStopping)
            .Returns(CancellationToken.None);

        var healthCheck =
            new ApplicationReadinessHealthCheck(
                lifetime.Object
            );

        // Act
        var result =
            await healthCheck.CheckHealthAsync(
                new HealthCheckContext()
            );

        // Assert
        Assert.Equal(
            HealthStatus.Unhealthy,
            result.Status
        );
    }


    [Fact]
    public async Task CheckHealthAsync_AfterStartup_ReturnsHealthy()
    {
        // Arrange
        var lifetime =
            new Mock<IHostApplicationLifetime>();

        lifetime
            .SetupGet(x => x.ApplicationStarted)
            .Returns(new CancellationToken(true));

        lifetime
            .SetupGet(x => x.ApplicationStopping)
            .Returns(CancellationToken.None);

        var healthCheck =
            new ApplicationReadinessHealthCheck(
                lifetime.Object
            );

        // Act
        var result =
            await healthCheck.CheckHealthAsync(
                new HealthCheckContext()
            );

        // Assert
        Assert.Equal(
            HealthStatus.Healthy,
            result.Status
        );
    }


    [Fact]
    public async Task CheckHealthAsync_DuringShutdown_ReturnsUnhealthy()
    {
        // Arrange
        var lifetime =
            new Mock<IHostApplicationLifetime>();

        lifetime
            .SetupGet(x => x.ApplicationStarted)
            .Returns(new CancellationToken(true));

        lifetime
            .SetupGet(x => x.ApplicationStopping)
            .Returns(new CancellationToken(true));

        var healthCheck =
            new ApplicationReadinessHealthCheck(
                lifetime.Object
            );

        // Act
        var result =
            await healthCheck.CheckHealthAsync(
                new HealthCheckContext()
            );

        // Assert
        Assert.Equal(
            HealthStatus.Unhealthy,
            result.Status
        );
    }
}