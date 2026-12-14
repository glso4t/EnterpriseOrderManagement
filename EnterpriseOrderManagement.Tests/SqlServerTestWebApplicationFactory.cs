using EnterpriseOrderManagement.Api.Data;
using EnterpriseOrderManagement.Api.BackgroundServices;

using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;

using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Data.SqlClient;

namespace EnterpriseOrderManagement.Tests;

public sealed class SqlServerTestWebApplicationFactory
    : WebApplicationFactory<Program>
{
private readonly string _testConnectionString =
    $@"Server=(localdb)\MSSQLLocalDB;Database=EnterpriseOrderManagement_Tests_{Guid.NewGuid():N};Trusted_Connection=True;TrustServerCertificate=True;Application Name=EnterpriseOrderManagement.Tests";

    private bool _disposed;

    private bool _databaseInitialized;


    // Configure settings before Program executes.
    protected override IHost CreateHost(
        IHostBuilder builder)
    {
        var testSettings =
            new Dictionary<string, string?>
            {
                // Isolated database for this fixture.
                ["ConnectionStrings:DefaultConnection"] =
                    _testConnectionString,

                // Test-only JWT configuration.
                ["Jwt:Issuer"] =
                    "EnterpriseOrderManagement.Tests",

                ["Jwt:Audience"] =
                    "EnterpriseOrderManagement.Tests",

                ["Jwt:SecretKey"] =
                    "EOM-TEST-ONLY-SECRET-KEY-AT-LEAST-32-BYTES-2026",

                ["Jwt:AccessTokenExpirationMinutes"] =
                    "15",

                // Test-only RabbitMQ configuration.
                ["RabbitMQ:HostName"] =
                    "localhost",

                ["RabbitMQ:Port"] =
                    "5672",

                ["RabbitMQ:UserName"] =
                    "test-user",

                ["RabbitMQ:Password"] =
                    "test-password",

                ["RabbitMQ:VirtualHost"] =
                    "/",

                // Disable automatic identity seeding.
                ["IdentitySeeding:Enabled"] =
                    "false"
            };

        builder.ConfigureHostConfiguration(
            configuration =>
            {
                configuration.AddInMemoryCollection(
                    testSettings
                );
            }
        );

        builder.ConfigureAppConfiguration(
            (_, configuration) =>
            {
                configuration.AddInMemoryCollection(
                    testSettings
                );
            }
        );

        return base.CreateHost(builder);
    }


    protected override void ConfigureWebHost(
        IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        builder.ConfigureTestServices(services =>
        {
            // ---------------------------------------
            // Lesson 24 - Isolated test database
            // ---------------------------------------

            // Remove the original application DbContext.
            services.RemoveAll<
                EnterpriseOrderManagementDbContext>();

            // Remove the original typed DbContext options.
            services.RemoveAll<
                DbContextOptions<
                    EnterpriseOrderManagementDbContext>>();

            // Remove the original non-generic options.
            services.RemoveAll<DbContextOptions>();

            // Remove the original EF Core configuration.
            // EF Core 9/10 stores configuration separately
            // from the DbContextOptions registration.
            services.RemoveAll<
                IDbContextOptionsConfiguration<
                    EnterpriseOrderManagementDbContext>>();

            // Register a new DbContext that explicitly
            // uses the isolated test connection string.
            //
            // Do not resolve the application's database
            // connection string from IConfiguration.
            services.AddDbContext<
                EnterpriseOrderManagementDbContext>(
                    options =>
                    {
                        options.UseSqlServer(
                            _testConnectionString
                        );
                    }
                );


            // ---------------------------------------
            // Remove external hosted services
            // ---------------------------------------

            var hostedServicesToRemove = services
                .Where(descriptor =>
                    descriptor.ServiceType ==
                        typeof(IHostedService) &&
                    (
                        descriptor.ImplementationType ==
                            typeof(
                                OutboxPublisherBackgroundService
                            )
                        ||
                        descriptor.ImplementationType ==
                            typeof(
                                RabbitMqTopologyHostedService
                            )
                    )
                )
                .ToList();

            foreach (
                var descriptor in hostedServicesToRemove
            )
            {
                services.Remove(descriptor);
            }


            // ---------------------------------------
            // Test authentication
            // ---------------------------------------

            services
                .AddAuthentication(options =>
                {
                    options.DefaultScheme =
                        TestAuthHandler.SchemeName;

                    options.DefaultAuthenticateScheme =
                        TestAuthHandler.SchemeName;

                    options.DefaultChallengeScheme =
                        TestAuthHandler.SchemeName;

                    options.DefaultForbidScheme =
                        TestAuthHandler.SchemeName;
                })
                .AddScheme<
                    AuthenticationSchemeOptions,
                    TestAuthHandler>(
                        TestAuthHandler.SchemeName,
                        _ => { }
                    );
        });
    }


    // Additional safety check:
    // Never migrate or delete a database that does
    // not belong to this isolated test fixture.
    private void EnsureIsolatedTestDatabase(
        EnterpriseOrderManagementDbContext dbContext)
    {
        var actualConnectionString =
            dbContext.Database.GetConnectionString();
            
        var expected = new SqlConnectionStringBuilder(
            _testConnectionString
        );

        var actual = new SqlConnectionStringBuilder(
            actualConnectionString
        );

        Console.WriteLine(
            $"Expected Server: {expected.DataSource}"
        );

        Console.WriteLine(
            $"Actual Server: {actual.DataSource}"
        );

        Console.WriteLine(
            $"Expected Database: {expected.InitialCatalog}"
        );

        Console.WriteLine(
            $"Actual Database: {actual.InitialCatalog}"
        );

        Console.WriteLine(
            $"Expected Application Name: {expected.ApplicationName}"
        );

        Console.WriteLine(
            $"Actual Application Name: {actual.ApplicationName}"
        );

        Console.WriteLine(
            $"Equivalent connection settings: {expected.EquivalentTo(actual)}"
        );
        if (!string.Equals(
                actualConnectionString,
                _testConnectionString,
                StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "The integration test database configuration is not isolated."
            );
        }
    }


    public void InitializeDatabase()
    {
        using var scope =
            Services.CreateScope();

        var dbContext = scope.ServiceProvider
            .GetRequiredService<
                EnterpriseOrderManagementDbContext>();

        // Validate isolation before changing the database.
        EnsureIsolatedTestDatabase(dbContext);

        // Create the isolated test database and
        // apply all migrations.
        dbContext.Database.Migrate();

        _databaseInitialized = true;
    }


    protected override void Dispose(bool disposing)
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;

        try
        {
            if (disposing && _databaseInitialized)
            {
                try
                {
                    using var scope =
                        Services.CreateScope();

                    var db = scope.ServiceProvider
                        .GetRequiredService<
                            EnterpriseOrderManagementDbContext>();

                    // Never delete a non-test database.
                    EnsureIsolatedTestDatabase(db);

                    db.Database.EnsureDeleted();
                }
                catch (ObjectDisposedException)
                {
                    // The host has already been disposed.
                }
            }
        }
        finally
        {
            base.Dispose(disposing);
        }
    }
}