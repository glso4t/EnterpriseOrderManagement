using EnterpriseOrderManagement.Api.Health;
using EnterpriseOrderManagement.Api.Services;

using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Logging.Abstractions;

using Moq;
using RabbitMQ.Client;

namespace EnterpriseOrderManagement.Tests;

public class RabbitMqHealthCheckTests
{
    [Fact]
    public async Task CheckHealthAsync_WithoutConnection_ReturnsDegraded()
    {
        // Arrange
        var factory =
            new Mock<IConnectionFactory>();

        await using var manager =
            new RabbitMqConnectionManager(
                factory.Object,

                NullLogger<RabbitMqConnectionManager>
                    .Instance
            );

        var healthCheck =
            new RabbitMqHealthCheck(manager);

        // Act
        var result =
            await healthCheck.CheckHealthAsync(
                new HealthCheckContext()
            );

        // Assert
        Assert.Equal(
            HealthStatus.Degraded,
            result.Status
        );

        // The health check must not create a connection.
        factory.Verify(
            x => x.CreateConnectionAsync(
                It.IsAny<CancellationToken>()
            ),
            Times.Never
        );
    }


    [Fact]
    public async Task CheckHealthAsync_WithOpenConnection_ReturnsHealthy()
    {
        // Arrange
        var connection =
            new Mock<IConnection>();

        connection
            .SetupGet(x => x.IsOpen)
            .Returns(true);

        var factory =
            new Mock<IConnectionFactory>();

        factory
            .Setup(
                x => x.CreateConnectionAsync(
                    It.IsAny<CancellationToken>()
                )
            )
            .ReturnsAsync(connection.Object);

        await using var manager =
            new RabbitMqConnectionManager(
                factory.Object,

                NullLogger<RabbitMqConnectionManager>
                    .Instance
            );

        // Simulate the connection established
        // by the normal application workflow.
        await manager.GetConnectionAsync();

        var healthCheck =
            new RabbitMqHealthCheck(manager);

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

        // Only the normal application workflow
        // should have created the connection.
        factory.Verify(
            x => x.CreateConnectionAsync(
                It.IsAny<CancellationToken>()
            ),
            Times.Once
        );
    }


    [Fact]
    public async Task CheckHealthAsync_ConnectionLostAndRecovered_UpdatesStatus()
    {
        // Arrange
        var connection =
            new Mock<IConnection>();

        connection
            .SetupGet(x => x.IsOpen)
            .Returns(true);

        var factory =
            new Mock<IConnectionFactory>();

        factory
            .Setup(
                x => x.CreateConnectionAsync(
                    It.IsAny<CancellationToken>()
                )
            )
            .ReturnsAsync(connection.Object);

        await using var manager =
            new RabbitMqConnectionManager(
                factory.Object,

                NullLogger<RabbitMqConnectionManager>
                    .Instance
            );

        await manager.GetConnectionAsync();

        var healthCheck =
            new RabbitMqHealthCheck(manager);

        // Simulate connection failure.
        connection
            .SetupGet(x => x.IsOpen)
            .Returns(false);

        var unavailable =
            await healthCheck.CheckHealthAsync(
                new HealthCheckContext()
            );

        Assert.Equal(
            HealthStatus.Degraded,
            unavailable.Status
        );

        // Simulate successful automatic recovery.
        connection
            .SetupGet(x => x.IsOpen)
            .Returns(true);

        var recovered =
            await healthCheck.CheckHealthAsync(
                new HealthCheckContext()
            );

        Assert.Equal(
            HealthStatus.Healthy,
            recovered.Status
        );

        // No additional connection attempts.
        factory.Verify(
            x => x.CreateConnectionAsync(
                It.IsAny<CancellationToken>()
            ),
            Times.Once
        );
    }
}