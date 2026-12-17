using System.Net;
using System.Text.Json;

using EnterpriseOrderManagement.Api.Configuration;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;

using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace EnterpriseOrderManagement.Tests;

public class ReverseProxyConfigurationTests
{
    private const string TrustedProxy =
        "172.30.28.10";

    private const string ClientAddress =
        "192.0.2.50";


    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void AddEomReverseProxy_WithoutConfiguration_IsDisabled(
        string? address)
    {
        var configuration =
            new ConfigurationBuilder()
                .AddInMemoryCollection(
                    new Dictionary<string, string?>
                    {
                        ["ReverseProxy:KnownProxy"] =
                            address
                    }
                )
                .Build();

        var services =
            new ServiceCollection();

        var enabled =
            services.AddEomReverseProxy(
                configuration
            );

        Assert.False(enabled);
    }


    [Theory]
    [InlineData("invalid-ip")]
    [InlineData("api")]
    [InlineData("0.0.0.0")]
    [InlineData("172.30.28.0/24")]
    [InlineData("::1")]
    public void AddEomReverseProxy_RejectsInvalidAddresses(
        string address)
    {
        var configuration =
            new ConfigurationBuilder()
                .AddInMemoryCollection(
                    new Dictionary<string, string?>
                    {
                        ["ReverseProxy:KnownProxy"] =
                            address
                    }
                )
                .Build();

        var services =
            new ServiceCollection();

        Assert.Throws<InvalidOperationException>(
            () => services.AddEomReverseProxy(
                configuration
            )
        );
    }


    [Theory]
    [InlineData(
        "172.30.28.10",
        true,
        "https",
        "192.0.2.50"
    )]
    [InlineData(
        "172.30.28.99",
        true,
        "http",
        "172.30.28.99"
    )]
    [InlineData(
        "172.30.28.10",
        false,
        "http",
        "172.30.28.10"
    )]
    public async Task ForwardedHeaders_RespectProxyTrust(
        string immediatePeer,
        bool configureProxy,
        string expectedScheme,
        string expectedAddress)
    {
        // Arrange
        var builder =
            WebApplication.CreateBuilder();

        builder.WebHost.UseTestServer();

        if (configureProxy)
        {
            builder.Configuration[
                "ReverseProxy:KnownProxy"
            ] = TrustedProxy;
        }
        else
        {
            builder.Configuration[
                "ReverseProxy:KnownProxy"
            ] = "";
        }

        var enabled =
            builder.Services.AddEomReverseProxy(
                builder.Configuration
            );

        await using var app =
            builder.Build();

        // Simulate the immediate TCP peer.
        app.Use(async (context, next) =>
        {
            context.Connection.RemoteIpAddress =
                IPAddress.Parse(immediatePeer);

            await next(context);
        });

        if (enabled)
        {
            app.UseForwardedHeaders();
        }

        // Test-only diagnostic endpoint.
        app.MapGet("/", (HttpContext context) =>
        {
            return new
            {
                scheme =
                    context.Request.Scheme,

                remoteIp =
                    context.Connection
                        .RemoteIpAddress
                        ?.ToString()
            };
        });

        await app.StartAsync();

        using var client =
            app.GetTestClient();

        using var request =
            new HttpRequestMessage(
                HttpMethod.Get,
                "http://localhost/"
            );

        request.Headers.TryAddWithoutValidation(
            "X-Forwarded-For",
            ClientAddress
        );

        request.Headers.TryAddWithoutValidation(
            "X-Forwarded-Proto",
            "https"
        );

        // Act
        using var response =
            await client.SendAsync(request);

        response.EnsureSuccessStatusCode();

        var content =
            await response.Content.ReadAsStringAsync();

        using var json =
            JsonDocument.Parse(content);

        // Assert
        Assert.Equal(
            expectedScheme,
            json.RootElement
                .GetProperty("scheme")
                .GetString()
        );

        Assert.Equal(
            expectedAddress,
            json.RootElement
                .GetProperty("remoteIp")
                .GetString()
        );
    }
}