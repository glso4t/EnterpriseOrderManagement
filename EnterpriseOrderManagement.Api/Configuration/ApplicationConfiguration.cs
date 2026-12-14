using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace EnterpriseOrderManagement.Api.Configuration;

public static class ApplicationConfiguration
{
    // Διαβάζει το connection string από τους διαθέσιμους
    // configuration providers.
    public static string GetRequiredConnectionString(
        IConfiguration configuration)
    {
        var connectionString =
            configuration.GetConnectionString(
                "DefaultConnection"
            );

        // Εντοπίζουμε έγκαιρα την απουσία configuration.
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                "ConnectionStrings:DefaultConnection must be configured."
            );
        }

        return connectionString;
    }

    // Καταχωρίζει και ελέγχει τις RabbitMQ ρυθμίσεις.
    public static IServiceCollection AddValidatedRabbitMqSettings(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        services
            .AddOptions<RabbitMqSettings>()

            .Bind(
                configuration.GetSection(
                    RabbitMqSettings.SectionName
                )
            )

            .Validate(
                settings =>
                    !string.IsNullOrWhiteSpace(
                        settings.HostName
                    ),
                "RabbitMQ:HostName must be configured."
            )

            .Validate(
                settings =>
                    settings.Port >= 1 &&
                    settings.Port <= 65535,
                "RabbitMQ:Port must be between 1 and 65535."
            )

            .Validate(
                settings =>
                    !string.IsNullOrWhiteSpace(
                        settings.UserName
                    ),
                "RabbitMQ:UserName must be configured."
            )

            .Validate(
                settings =>
                    !string.IsNullOrWhiteSpace(
                        settings.Password
                    ),
                "RabbitMQ:Password must be configured."
            )

            .Validate(
                settings =>
                    !string.IsNullOrWhiteSpace(
                        settings.VirtualHost
                    ),
                "RabbitMQ:VirtualHost must be configured."
            )

            // Το validation πραγματοποιείται και
            // κατά την εκκίνηση του application host.
            .ValidateOnStart();

        return services;
    }

    // Επιτρέπουμε το υπάρχον automatic identity seeding
    // μόνο στο Development και όταν είναι ενεργοποιημένο.
    public static bool ShouldSeedIdentity(
        string environmentName,
        IConfiguration configuration)
    {
        return string.Equals(
                    environmentName,
                    Environments.Development,
                    StringComparison.OrdinalIgnoreCase
                )
                &&
                configuration.GetValue<bool>(
                    "IdentitySeeding:Enabled"
                );
    }
}