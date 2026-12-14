using EnterpriseOrderManagement.Api.Configuration;

using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace EnterpriseOrderManagement.Tests;

public class ApplicationConfigurationTests
{
    private static IConfiguration CreateConfiguration(
        Dictionary<string, string?> values)
    {
        return new ConfigurationBuilder()
            .AddInMemoryCollection(values)
            .Build();
    }


    private static Dictionary<string, string?>
        CreateValidRabbitMqConfiguration()
    {
        return new Dictionary<string, string?>
        {
            ["RabbitMQ:HostName"] = "rabbitmq",
            ["RabbitMQ:Port"] = "5672",
            ["RabbitMQ:UserName"] = "test-user",
            ["RabbitMQ:Password"] = "test-password",
            ["RabbitMQ:VirtualHost"] = "/"
        };
    }


    [Fact]
    public void GetRequiredConnectionString_ReturnsConfiguredValue()
    {
        // Arrange
        const string expected =
            "Server=sqlserver,1433;Database=EomTests;User Id=test-user;Password=test-password;";

        var configuration = CreateConfiguration(
            new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] =
                    expected
            }
        );

        // Act
        var actual =
            ApplicationConfiguration
                .GetRequiredConnectionString(
                    configuration
                );

        // Assert
        Assert.Equal(expected, actual);
    }


    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void GetRequiredConnectionString_RejectsMissingValues(
        string? value)
    {
        // Arrange
        var configuration = CreateConfiguration(
            new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] =
                    value
            }
        );

        // Act
        var exception =
            Assert.Throws<InvalidOperationException>(
                () => ApplicationConfiguration
                    .GetRequiredConnectionString(
                        configuration
                    )
            );

        // Assert
        Assert.Contains(
            "ConnectionStrings:DefaultConnection",
            exception.Message
        );
    }


    [Fact]
    public void RabbitMqSettings_AcceptsContainerConfiguration()
    {
        // Arrange
        var configuration = CreateConfiguration(
            CreateValidRabbitMqConfiguration()
        );

        var services = new ServiceCollection();

        services.AddValidatedRabbitMqSettings(
            configuration
        );

        using var provider =
            services.BuildServiceProvider();

        // Act
        var settings = provider
            .GetRequiredService<
                IOptions<RabbitMqSettings>>()
            .Value;

        // Assert
        Assert.Equal(
            "rabbitmq",
            settings.HostName
        );

        Assert.Equal(
            5672,
            settings.Port
        );

        Assert.Equal(
            "test-user",
            settings.UserName
        );

        Assert.Equal(
            "test-password",
            settings.Password
        );

        Assert.Equal(
            "/",
            settings.VirtualHost
        );
    }


    [Fact]
    public void RabbitMqSettings_PreservesLocalDefaults()
    {
        // Arrange
        var configuration = CreateConfiguration(
            new Dictionary<string, string?>
            {
                ["RabbitMQ:UserName"] = "test-user",
                ["RabbitMQ:Password"] = "test-password"
            }
        );

        var services = new ServiceCollection();

        services.AddValidatedRabbitMqSettings(
            configuration
        );

        using var provider =
            services.BuildServiceProvider();

        // Act
        var settings = provider
            .GetRequiredService<
                IOptions<RabbitMqSettings>>()
            .Value;

        // Assert
        Assert.Equal(
            "localhost",
            settings.HostName
        );

        Assert.Equal(
            5672,
            settings.Port
        );

        Assert.Equal(
            "/",
            settings.VirtualHost
        );
    }


    [Theory]
    [InlineData(
        "RabbitMQ:HostName",
        "",
        "RabbitMQ:HostName must be configured."
    )]
    [InlineData(
        "RabbitMQ:Port",
        "0",
        "RabbitMQ:Port must be between 1 and 65535."
    )]
    [InlineData(
        "RabbitMQ:Port",
        "65536",
        "RabbitMQ:Port must be between 1 and 65535."
    )]
    [InlineData(
        "RabbitMQ:UserName",
        "",
        "RabbitMQ:UserName must be configured."
    )]
    [InlineData(
        "RabbitMQ:Password",
        "   ",
        "RabbitMQ:Password must be configured."
    )]
    [InlineData(
        "RabbitMQ:VirtualHost",
        "",
        "RabbitMQ:VirtualHost must be configured."
    )]
    public void RabbitMqSettings_RejectsInvalidConfiguration(
        string key,
        string value,
        string expectedError)
    {
        // Arrange
        var values =
            CreateValidRabbitMqConfiguration();

        values[key] = value;

        var configuration =
            CreateConfiguration(values);

        var services =
            new ServiceCollection();

        services.AddValidatedRabbitMqSettings(
            configuration
        );

        using var provider =
            services.BuildServiceProvider();

        // Act
        var exception =
            Assert.Throws<OptionsValidationException>(
                () => provider
                    .GetRequiredService<
                        IOptions<RabbitMqSettings>>()
                    .Value
            );

        // Assert
        Assert.Contains(
            expectedError,
            exception.Failures
        );
    }


    [Theory]
    [InlineData("Development", "true", true)]
    [InlineData("Development", "false", false)]
    [InlineData("Development", null, false)]
    [InlineData("Testing", "true", false)]
    [InlineData("Production", "true", false)]
    public void ShouldSeedIdentity_RespectsEnvironmentAndFlag(
        string environment,
        string? enabled,
        bool expected)
    {
        // Arrange
        var configuration = CreateConfiguration(
            new Dictionary<string, string?>
            {
                ["IdentitySeeding:Enabled"] =
                    enabled
            }
        );

        // Act
        var result =
            ApplicationConfiguration.ShouldSeedIdentity(
                environment,
                configuration
            );

        // Assert
        Assert.Equal(expected, result);
    }
}