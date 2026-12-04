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

It consumes Order integration events from RabbitMQ,
validates event contracts and generates email
notifications using Nodemailer.

Mailpit is used as the local SMTP testing server.

From the notification-service directory:

    npm ci
    npm run build
    npm test

Configure .env using .env.example, start RabbitMQ
and Mailpit, and run:

    npm run dev

The Mailpit inbox is available at:

    http://localhost:8025

Persistent deduplication, bounded retries and automatic
consumer recovery are not implemented yet.

See notification-service/README.md for setup details.