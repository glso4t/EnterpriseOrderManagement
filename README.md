# EnterpriseOrderManagement

A distributed Enterprise Order Management System built with a multi-layered ASP.NET Core backend and a React frontend. Asynchronous notifications (Outbox, RabbitMQ, Node.js service) are being added incrementally.

## Structure

- `EnterpriseOrderManagement.Api` - ASP.NET Core 10 REST API (EF Core, SQL Server, Identity, JWT)
- `EnterpriseOrderManagement.Tests` - xUnit unit and integration tests
- `frontend` - React 19 + TypeScript + Vite
- `notification-service` - Node.js + TypeScript notification microservice

## Backend

Run from the solution folder:

    dotnet build
    dotnet test

## Frontend

Copy `frontend/.env.example` to `frontend/.env.local` and set `VITE_API_BASE_URL`. Then, from `frontend`:

    npm install
    npm run dev
    npm run lint
    npm run build
    npm run runtime:info


## Notification Service


The notification service is an independent Node.js
and TypeScript application.

From the notification-service directory:

    npm ci
    npm run build
    npm test

Copy .env.example to .env and configure the local
RabbitMQ credentials.

Run the service:

    npm run dev

The current implementation verifies RabbitMQ
connectivity and the existing notification queue.

See notification-service/README.md for details.