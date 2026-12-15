using System.Net;
using System.Text.Json;

using EnterpriseOrderManagement.Api.Health;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;

using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace EnterpriseOrderManagement.Tests;

public class HealthEndpointsTests
{
    private static async Task<WebApplication>
        CreateApplicationAsync(
            bool sqlAvailable,
            bool rabbitAvailable)
    {
        var builder =
            WebApplication.CreateBuilder();

        builder.WebHost.UseTestServer();

        // Register controlled health checks.
        // No real SQL Server or RabbitMQ is required.
        builder.Services
            .AddHealthChecks()

            .AddCheck(
                "application",

                () => HealthCheckResult.Healthy(),

                tags: new[]
                {
                    "ready",
                    "dependencies"
                }
            )

            .AddCheck(
                "sqlserver",

                () => sqlAvailable
                    ? HealthCheckResult.Healthy()
                    : HealthCheckResult.Unhealthy(),

                tags: new[]
                {
                    "ready",
                    "dependencies"
                }
            )

            .AddCheck(
                "rabbitmq",

                () => rabbitAvailable
                    ? HealthCheckResult.Healthy()
                    : HealthCheckResult.Degraded(),

                tags: new[]
                {
                    "dependencies"
                }
            );

        var app = builder.Build();

        app.MapEomHealthChecks();

        await app.StartAsync();

        return app;
    }


    [Theory]
    [InlineData(
        "/health/live",
        false,
        false,
        200,
        "Healthy"
    )]
    [InlineData(
        "/health/ready",
        true,
        false,
        200,
        "Healthy"
    )]
    [InlineData(
        "/health/ready",
        false,
        true,
        503,
        "Unhealthy"
    )]
    [InlineData(
        "/health/dependencies",
        true,
        true,
        200,
        "Healthy"
    )]
    [InlineData(
        "/health/dependencies",
        true,
        false,
        200,
        "Degraded"
    )]
    [InlineData(
        "/health/dependencies",
        false,
        false,
        503,
        "Unhealthy"
    )]
    public async Task HealthEndpoint_ReturnsExpectedStatus(
        string endpoint,
        bool sqlAvailable,
        bool rabbitAvailable,
        int expectedStatusCode,
        string expectedHealthStatus)
    {
        // Arrange
        await using var app =
            await CreateApplicationAsync(
                sqlAvailable,
                rabbitAvailable
            );

        using var client =
            app.GetTestClient();

        // Act
        using var response =
            await client.GetAsync(endpoint);

        var body =
            await response.Content.ReadAsStringAsync();

        using var json =
            JsonDocument.Parse(body);

        // Assert
        Assert.Equal(
            (HttpStatusCode)expectedStatusCode,
            response.StatusCode
        );

        Assert.Equal(
            expectedHealthStatus,

            json.RootElement
                .GetProperty("status")
                .GetString()
        );
    }
}