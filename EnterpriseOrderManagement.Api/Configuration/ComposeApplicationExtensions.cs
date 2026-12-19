using EnterpriseOrderManagement.Api.Data;

namespace EnterpriseOrderManagement.Api.Configuration;

public static class ComposeApplicationExtensions
{
    public static bool IsComposeDeployment(
        this IConfiguration configuration)
    {
        return configuration["EOM_COMPOSE"] == "1";
    }


    public static async Task RunComposeInitializationAsync(
        this WebApplication app)
    {
        if (!app.Configuration.IsComposeDeployment()
            ||
            !app.Environment.IsProduction()
            ||
            app.Configuration["EOM_SEED"] != "1"
            ||
            !app.Configuration.GetValue<bool>(
                "IdentitySeeding:Enabled"
            ))
        {
            throw new InvalidOperationException(
                "Invalid Compose Identity initialization configuration."
            );
        }

        app.Logger.LogInformation(
            "Starting Compose Identity initialization."
        );

        await IdentitySeeder.SeedAsync(
            app.Services,
            app.Configuration
        );

        app.Logger.LogInformation(
            "Compose Identity initialization completed."
        );
    }
}