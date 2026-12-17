using System.Net;
using System.Net.Sockets;

using Microsoft.AspNetCore.HttpOverrides;

namespace EnterpriseOrderManagement.Api.Configuration;

public static class ReverseProxyConfiguration
{
    public static bool AddEomReverseProxy(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        // Read the optional trusted proxy address.
        var rawAddress =
            configuration["ReverseProxy:KnownProxy"];

        // Local development does not require a proxy.
        if (string.IsNullOrWhiteSpace(rawAddress))
        {
            return false;
        }

        // This deployment uses one trusted IPv4 proxy.
        if (!IPAddress.TryParse(
                rawAddress,
                out var proxyAddress
            )
            ||
            proxyAddress.AddressFamily
                != AddressFamily.InterNetwork
            ||
            proxyAddress.Equals(IPAddress.Any))
        {
            throw new InvalidOperationException(
                "ReverseProxy:KnownProxy must contain a valid IPv4 address."
            );
        }

        services.Configure<ForwardedHeadersOptions>(
            options =>
            {
                options.ForwardedHeaders =
                    ForwardedHeaders.XForwardedFor |
                    ForwardedHeaders.XForwardedProto;

                // Only one reverse proxy hop is expected.
                options.ForwardLimit = 1;

                // The Nginx proxy provides both headers.
                options.RequireHeaderSymmetry = true;

                // Remove default trusted network entries.
                options.KnownIPNetworks.Clear();

                options.KnownProxies.Clear();

                // Trust only the explicitly configured proxy.
                options.KnownProxies.Add(proxyAddress);
            }
        );

        return true;
    }
}