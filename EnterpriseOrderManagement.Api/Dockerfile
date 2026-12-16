# syntax=docker/dockerfile:1


# ==================================================
# STAGE 1 - BUILD AND PUBLISH
# ==================================================

# Use the .NET 10 SDK on Ubuntu 24.04.
FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS build

# Set the working directory inside the build stage.
WORKDIR /src

# Copy the project file first to optimize restore caching.
COPY EnterpriseOrderManagement.Api.csproj ./

# Restore NuGet dependencies.
RUN dotnet restore EnterpriseOrderManagement.Api.csproj \
    -p:Configuration=Release \
    -p:UseAppHost=false

# Copy the remaining application source code.
COPY . .

# Build and publish the application in Release mode.
# Dependencies have already been restored.
RUN dotnet publish EnterpriseOrderManagement.Api.csproj \
    --configuration Release \
    --output /app/publish \
    --no-restore \
    -p:UseAppHost=false


# ==================================================
# STAGE 2 - RUNTIME
# ==================================================

# Use the smaller ASP.NET Core runtime image.
FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble AS runtime

# Root permissions are needed only to install packages.
USER root

# Install curl for the Docker health check.
# Remove package indexes to reduce image size.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

# Set the application working directory.
WORKDIR /app

# Copy only the published application from the build stage.
COPY --from=build /app/publish/ ./

# Configure the default application environment.
ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_HTTP_PORTS=8080

# Document the application's internal HTTP port.
EXPOSE 8080

# Run the final application as the built-in non-root user.
USER $APP_UID

# Check application liveness every 10 seconds.
# Require HTTP 200 exactly.
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
    CMD code="$(curl --noproxy '*' --silent --show-error --max-time 3 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:8080/health/live)" && test "$code" = "200"

    # Use exec form so the .NET application receives signals directly.
ENTRYPOINT ["dotnet", "EnterpriseOrderManagement.Api.dll"]