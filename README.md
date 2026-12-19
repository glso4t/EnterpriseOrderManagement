# EnterpriseOrderManagement

A distributed Enterprise Order Management System built with a multi-layered ASP.NET Core backend and a React frontend. 

The system implements asynchronous event-driven communication,
reliable message processing, persistent deduplication,
authentication, authorization and automated containerized
deployment using Docker Compose.

## Structure

- `EnterpriseOrderManagement.Api` - ASP.NET Core 10 REST API (EF Core, SQL Server, Identity, JWT)
- `EnterpriseOrderManagement.Tests` - xUnit unit and integration tests
- `frontend` - React 19 + TypeScript + Vite
- `notification-service` - Node.js + TypeScript notification microservice
- `infrastructure/docker` - Docker configuration and smoke tests
- `infrastructure/sql` - Database initialization and permission scripts
- `infrastructure/rabbitmq` - RabbitMQ topology provisioning
- `compose*.yaml` - Docker Compose service configurations

## Backend

The backend follows a Controller-Service-Repository architecture
and provides RESTful API endpoints for enterprise order management.

Implemented features:

- Product, customer and order management
- Order lifecycle and inventory management
- Pagination, filtering and sorting
- DTO validation and centralized exception handling
- Optimistic concurrency control
- ASP.NET Core Identity
- JWT authentication and refresh tokens
- Role-based authorization
- Audit logging
- Transactional Outbox Pattern
- Background event publishing
- Concurrency-safe message claiming
- Publisher confirmations
- Bounded retries and failure handling

Run from the solution folder:

    dotnet restore
    dotnet build
    dotnet test

Configure the required database, authentication and RabbitMQ
settings before starting the API.

## Frontend

The frontend is built with React, TypeScript and Vite.

Copy `frontend/.env.example` to `frontend/.env.local` and set `VITE_API_BASE_URL`. Then, from `frontend`:

    npm install
    npm run dev
    npm run lint
    npm run build
    npm run runtime:info

In the containerized environment, the frontend is served
by Nginx, which also provides HTTPS termination and
reverse proxy functionality for the backend API.

## Notification Service

The notification service is an independent Node.js
and TypeScript application.

It consumes Order integration events from RabbitMQ,
validates event contracts and generates email
notifications using Nodemailer.

Mailpit is used as the local SMTP testing server.

Implemented reliability mechanisms:

- Persistent SQLite Inbox Pattern
- Atomic event claiming
- Persistent deduplication
- Processing leases and lease renewal
- Bounded retries using RabbitMQ TTL queues
- Dead Letter Exchange and Dead Letter Queue
- Uncertain SMTP delivery handling
- Automatic consumer recovery
- Graceful shutdown
- Liveness and readiness health endpoints

From the notification-service directory:

    npm ci
    npm run build
    npm test

Run the messaging integration tests with the required
RabbitMQ infrastructure:

    npm run test:integration

Configure .env using .env.example, start RabbitMQ
and Mailpit, and run:

    npm run dev

The Mailpit inbox is available through the configured
host port.

See `notification-service/README.md` for setup details.

## Docker Infrastructure

The complete application supports containerized deployment
using Docker and Docker Compose.

Containerized services:

- ASP.NET Core API
- React frontend with Nginx
- Node.js Notification Service
- SQL Server
- RabbitMQ
- Mailpit

Docker infrastructure features:

- Multi-stage Docker builds
- Non-root application containers
- Persistent Docker volumes
- Docker network isolation
- Environment-based configuration
- Container health checks
- HTTPS termination
- Reverse proxy configuration
- Secure refresh token cookies
- Graceful container shutdown
- Automated startup dependency management

## Automated Provisioning

Docker Compose coordinates dedicated one-shot initialization
jobs before starting the application services.

Database initialization includes:

- Automatic database creation
- Dedicated migration and runtime database users
- EF Core migration bundle execution
- Least-privilege database permissions
- ASP.NET Core Identity role initialization
- Idempotent database provisioning

RabbitMQ initialization includes:

- Exchange creation
- Queue creation
- Routing bindings
- Dead Letter Exchange and Dead Letter Queue
- Quorum retry queues
- Retry TTL configuration
- RabbitMQ policies
- Automated topology verification
- Idempotent topology provisioning

Application services start after their required infrastructure
and initialization dependencies have completed successfully.

See `infrastructure/docker/README.md` for Docker deployment,
configuration and infrastructure testing instructions.

## Testing

The project includes:

- Backend unit tests
- Backend integration tests
- Frontend tests and static analysis
- Notification Service unit tests
- Real RabbitMQ and SMTP integration tests
- Inbox concurrency and deduplication tests
- Retry and dead-letter routing tests
- Consumer recovery tests
- Graceful shutdown tests
- Docker container smoke tests
- Infrastructure provisioning tests
- Database migration verification
- Idempotency verification
- Full-system end-to-end smoke tests
- Container restart and recovery verification

Infrastructure and deployment test scripts are located in:

    infrastructure/docker

## Current Development Status

Docker and Containerization completed.

The project implements a distributed, event-driven architecture
with reliable message processing, persistent state,
automated infrastructure provisioning and full-system
Docker Compose integration.

Future development includes:

- Advanced resiliency mechanisms
- Distributed tracing and OpenTelemetry
- Centralized logging and metrics
- Monitoring and alerting
- Expanded automated integration and end-to-end testing
- CI/CD pipelines
- DevSecOps and automated security checks
- Production deployment and rollback strategies