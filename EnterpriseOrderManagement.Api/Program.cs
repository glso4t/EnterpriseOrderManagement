using EnterpriseOrderManagement.Api.Repositories;
using EnterpriseOrderManagement.Api.Repositories.Interfaces;
using EnterpriseOrderManagement.Api.Services;
using EnterpriseOrderManagement.Api.Services.Interfaces;
using EnterpriseOrderManagement.Api.Services.Auth;
using EnterpriseOrderManagement.Api.Data;
using EnterpriseOrderManagement.Api.Middleware;
using EnterpriseOrderManagement.Api.Configuration;
using EnterpriseOrderManagement.Api.OpenApi;
using EnterpriseOrderManagement.Api.Models;
using EnterpriseOrderManagement.Api.Events.Domain;
using EnterpriseOrderManagement.Api.Events.Integration;
using EnterpriseOrderManagement.Api.BackgroundServices;
using EnterpriseOrderManagement.Api.Health;

using System.Threading.RateLimiting;
using System.IdentityModel.Tokens.Jwt;
using System.Text;

using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.Extensions.Options;

using RabbitMQ.Client;

const string FrontendCorsPolicy = "FrontendPolicy";

var builder = WebApplication.CreateBuilder(args);

var isComposeDeployment =
    builder.Configuration.IsComposeDeployment();

// Controllers
builder.Services.AddControllers();

// OpenAPI documentation
builder.Services.AddOpenApi(options =>
{
    options.AddDocumentTransformer(
        (document, context, cancellationToken) =>
        {
            document.Info = new Microsoft.OpenApi.OpenApiInfo
            {
                Title = "EnterpriseOrderManagement API",
                Version = "v1",
                Description =
                    "REST API for managing Products, Customers and Orders."
            };

            return Task.CompletedTask;
        });

    options.AddDocumentTransformer<
        BearerSecuritySchemeTransformer>();

    options.AddOperationTransformer<
        BearerSecurityRequirementTransformer>();
});


// JWT Settings Registration
var jwtSettings = builder.Configuration
    .GetSection(JwtSettings.SectionName)
    .Get<JwtSettings>()
    ?? throw new InvalidOperationException(
        "JWT settings are missing."
    );

if (Encoding.UTF8.GetByteCount(jwtSettings.SecretKey) < 32)
{
    throw new InvalidOperationException(
        "JWT SecretKey must contain at least 32 bytes."
    );
}

if (string.IsNullOrWhiteSpace(jwtSettings.Issuer) ||
    string.IsNullOrWhiteSpace(jwtSettings.Audience) ||
    jwtSettings.AccessTokenExpirationMinutes <= 0)
{
    throw new InvalidOperationException(
        "JWT configuration is invalid."
    );
}

builder.Services.Configure<JwtSettings>(
    builder.Configuration.GetSection(
        JwtSettings.SectionName
    )
);

builder.Services.AddScoped<
    IJwtTokenService,
    JwtTokenService
>();

builder.Services.AddScoped<
    IRefreshTokenService,
    RefreshTokenService
>();


// JWT Bearer Authentication & Validation
builder.Services
    .AddAuthentication(
        JwtBearerDefaults.AuthenticationScheme
    )
    .AddJwtBearer(options =>
    {
        options.MapInboundClaims = false;

        options.TokenValidationParameters =
            new TokenValidationParameters
            {
                ValidateIssuerSigningKey = true,

                IssuerSigningKey = new SymmetricSecurityKey(
                    Encoding.UTF8.GetBytes(
                        jwtSettings.SecretKey
                    )
                ),

                ValidateIssuer = true,
                ValidIssuer = jwtSettings.Issuer,

                ValidateAudience = true,
                ValidAudience = jwtSettings.Audience,

                ValidateLifetime = true,

                ClockSkew = TimeSpan.FromSeconds(30),

                NameClaimType =
                    JwtRegisteredClaimNames.Sub,

                RoleClaimType = "role"
            };
    });


// Authorization
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy(
        "AdminOnly",
        policy => policy.RequireRole("Admin")
    );
});


// CORS
var allowedOrigins = builder.Configuration
    .GetSection("Cors:AllowedOrigins")
    .Get<string[]>()
    ?? Array.Empty<string>();

builder.Services.AddCors(options =>
{
    options.AddPolicy(FrontendCorsPolicy, policy =>
    {
        policy
            .WithOrigins(allowedOrigins)
            .WithMethods(
                "GET",
                "POST",
                "PUT",
                "PATCH",
                "DELETE")
            .WithHeaders(
                "Authorization",
                "Content-Type",
                "X-Refresh-Request")
            .AllowCredentials();
    });
});


// Rate Limiting
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode =
        StatusCodes.Status429TooManyRequests;

    options.GlobalLimiter =
        PartitionedRateLimiter.Create<HttpContext, string>(
            httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    partitionKey:
                        httpContext.Connection.RemoteIpAddress
                            ?.ToString()
                        ?? "unknown",

                    factory: _ =>
                        new FixedWindowRateLimiterOptions
                        {
                            PermitLimit = 120,
                            Window = TimeSpan.FromMinutes(1),
                            QueueLimit = 0,
                            AutoReplenishment = true
                        }
                )
        );
});


// Error Handling
builder.Services.AddProblemDetails();

builder.Services.AddExceptionHandler<
    GlobalExceptionHandler>();

// Access to the current authenticated HTTP user
builder.Services.AddHttpContextAccessor();

// Database
// Resolve the connection string through
// the registered configuration providers.
builder.Services.AddDbContext<
    EnterpriseOrderManagementDbContext>(
        (serviceProvider, options) =>
        {
            var configuration = serviceProvider
                .GetRequiredService<IConfiguration>();

            var connectionString =
                ApplicationConfiguration
                    .GetRequiredConnectionString(
                        configuration
                    );

            options.UseSqlServer(connectionString);
        }
    );

// Unit of Work
builder.Services.AddScoped<
    IUnitOfWork,
    EfUnitOfWork>();

// Identity Registration
builder.Services
    .AddIdentityCore<ApplicationUser>(options =>
    {
        // User configuration
        options.User.RequireUniqueEmail = true;
        // Password configuration
        options.Password.RequiredLength = 8;
        options.Password.RequireDigit = true;
        options.Password.RequireLowercase = true;
        options.Password.RequireUppercase = true;
        options.Password.RequireNonAlphanumeric = false;
        // Account lockout
        options.Lockout.DefaultLockoutTimeSpan =
            TimeSpan.FromMinutes(5);
        options.Lockout.MaxFailedAccessAttempts = 5;
        options.Lockout.AllowedForNewUsers = true;
        // Email confirmation is not yet implemented.
        options.SignIn.RequireConfirmedEmail = false;
    })
    .AddRoles<IdentityRole>()
    .AddEntityFrameworkStores<
        EnterpriseOrderManagementDbContext>()
    .AddSignInManager()
    .AddDefaultTokenProviders();


// Inventory Settings
builder.Services.Configure<InventorySettings>(
    builder.Configuration.GetSection(
        InventorySettings.SectionName
    )
);

// RabbitMQ Settings
// Bind settings and validate them
// during application startup.
builder.Services.AddValidatedRabbitMqSettings(
    builder.Configuration
);


// Product Services
builder.Services.AddScoped<
    IProductRepository,
    ProductRepository
>();

builder.Services.AddScoped<
    IProductService,
    ProductService
>();


// Customer Services
builder.Services.AddScoped<
    ICustomerRepository,
    CustomerRepository
>();

builder.Services.AddScoped<
    ICustomerService,
    CustomerService
>();


// Order Services
builder.Services.AddScoped<
    IOrderRepository,
    OrderRepository
>();

builder.Services.AddScoped<
    IOrderService,
    OrderService
>();


// Domain Events
builder.Services.AddScoped<
    IDomainEventDispatcher,
    DomainEventDispatcher
>();

builder.Services.AddScoped<
    IDomainEventHandler<OrderCreatedDomainEvent>,
    OrderCreatedDomainEventHandler
>();

builder.Services.AddScoped<
    IDomainEventHandler<OrderConfirmedDomainEvent>,
    OrderConfirmedDomainEventHandler
>();

builder.Services.AddScoped<
    IDomainEventHandler<OrderCancelledDomainEvent>,
    OrderCancelledDomainEventHandler
>();

builder.Services.AddScoped<
    ICustomerSnapshotProvider,
    CustomerSnapshotProvider
>();

builder.Services.AddScoped<
    OutboxMessageClaimService
>();

builder.Services.AddScoped<
    OutboxMessageCompletionService
>();

builder.Services.AddScoped<
    OutboxMessageLeaseRenewalService
>();

// RabbitMQ Connection Factory
builder.Services.AddSingleton<IConnectionFactory>(
    serviceProvider =>
    {
        var settings = serviceProvider
            .GetRequiredService<
                IOptions<RabbitMqSettings>>()
            .Value;
        return new ConnectionFactory
        {
            HostName = settings.HostName,
            Port = settings.Port,
            UserName = settings.UserName,
            Password = settings.Password,
            VirtualHost = settings.VirtualHost,
            AutomaticRecoveryEnabled = true,

            NetworkRecoveryInterval =
                TimeSpan.FromSeconds(5),

            TopologyRecoveryEnabled = true,

            ClientProvidedName =
                "EnterpriseOrderManagement.Api"
        };
    });

// RabbitMQ Connection
builder.Services.AddSingleton<
    IRabbitMqConnectionManager,
    RabbitMqConnectionManager
>();

// RabbitMQ Publisher
builder.Services.AddSingleton<
    IIntegrationEventPublisher,
    RabbitMqIntegrationEventPublisher
>();

// Outside Docker Compose, the API manages
// its RabbitMQ topology.
if (!isComposeDeployment)
{
    builder.Services.AddHostedService<
        RabbitMqTopologyHostedService
    >();
}

// Outbox Background Worker
builder.Services.AddHostedService<
    OutboxPublisherBackgroundService
>();

// Health check registrations.
builder.Services.AddEomHealthChecks();

// Optional trusted reverse proxy configuration.
var reverseProxyEnabled =
    builder.Services.AddEomReverseProxy(
        builder.Configuration
    );

var app = builder.Build();

//COMPOSE IDENTITY INITIALIZATION
if (app.Configuration["EOM_SEED"] == "1")
{
    try
    {
        await app.RunComposeInitializationAsync();
    }
    finally
    {
        await app.DisposeAsync();
    }

    return;
}

// Process trusted proxy information before HTTPS,
// rate limiting, authentication and other middleware.
if (reverseProxyEnabled)
{
    app.UseForwardedHeaders();
}

// Fail early if the database connection
// string is missing
// This validates configuration only.
// It does not open a database connection.
ApplicationConfiguration.GetRequiredConnectionString(
    app.Configuration
);


// Centralized Exception Handling
app.UseExceptionHandler();

app.UseStatusCodePages();


// HSTS only outside Development
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
}

// Business API requests retain HTTPS redirection.
// Infrastructure probes can use internal HTTP.
// Only the exact health endpoint paths are excluded.
app.UseWhen(
    context =>
        !string.Equals(
            context.Request.Path.Value,
            "/health/live",
            StringComparison.OrdinalIgnoreCase
        )
        &&
        !string.Equals(
            context.Request.Path.Value,
            "/health/ready",
            StringComparison.OrdinalIgnoreCase
        )
        &&
        !string.Equals(
            context.Request.Path.Value,
            "/health/dependencies",
            StringComparison.OrdinalIgnoreCase
        ),
    branch =>
    {
        if (isComposeDeployment)
        {
            branch.Use(async (context, next) =>
            {
                if (!context.Request.IsHttps)
                {
                    context.Response.StatusCode =
                        StatusCodes.Status400BadRequest;

                    return;
                }

                await next();
            });
        }
        else
        {
            branch.UseHttpsRedirection();
        }
    }
);

// Routing
app.UseRouting();


// CORS
app.UseCors(FrontendCorsPolicy);


// Rate Limiting
app.UseRateLimiter();


// Authentication
app.UseAuthentication();

// Authorization
app.UseAuthorization();


// Map Controllers
app.MapControllers();

// Infrastructure health endpoints
app.MapEomHealthChecks();

// OpenAPI
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}


// Identity Seeding
// Development environment AND
// IdentitySeeding:Enabled must both be true.
//
// Production database initialization will
// be designed later.
if (ApplicationConfiguration.ShouldSeedIdentity(
        app.Environment.EnvironmentName,
        app.Configuration))
{
    await IdentitySeeder.SeedAsync(
        app.Services,
        app.Configuration
    );
}


app.Run();

public partial class Program { }