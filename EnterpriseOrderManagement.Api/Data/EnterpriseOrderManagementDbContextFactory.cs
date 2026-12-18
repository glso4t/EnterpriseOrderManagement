using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace EnterpriseOrderManagement.Api.Data;

public sealed class EnterpriseOrderManagementDbContextFactory
    : IDesignTimeDbContextFactory<
        EnterpriseOrderManagementDbContext>
{
    public EnterpriseOrderManagementDbContext CreateDbContext(
        string[] args)
    {
        string? connectionString;

        var bundleMode =
            Environment.GetEnvironmentVariable(
                "EOM_MIGRATION_BUNDLE"
            ) == "1";

        if (bundleMode)
        {
            // Container migration mode.
            // Never fall back to Windows LocalDB.
            connectionString =
                Environment.GetEnvironmentVariable(
                    "ConnectionStrings__DefaultConnection"
                );
        }
        else
        {
            // Preserve the existing local development
            // configuration providers.

            var contentRoot =
                Directory.GetCurrentDirectory();

            var projectDirectory = Path.Combine(
                contentRoot,
                "EnterpriseOrderManagement.Api"
            );

            if (Directory.Exists(projectDirectory))
            {
                contentRoot = projectDirectory;
            }

            var builder = WebApplication.CreateBuilder(
                new WebApplicationOptions
                {
                    Args = args,

                    ContentRootPath = contentRoot,

                    ApplicationName =
                        typeof(
                            EnterpriseOrderManagementDbContextFactory
                        ).Assembly.GetName().Name
                }
            );

            connectionString =
                builder.Configuration.GetConnectionString(
                    "DefaultConnection"
                );
        }

        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                "A database connection string is required " +
                "for EF Core migration operations."
            );
        }

        var options =
            new DbContextOptionsBuilder<
                EnterpriseOrderManagementDbContext>();

        options.UseSqlServer(connectionString);

        // Migration operations do not require
        // an authenticated HTTP request.
        var httpContextAccessor =
            new HttpContextAccessor();

        return new EnterpriseOrderManagementDbContext(
            options.Options,
            httpContextAccessor
        );
    }
}