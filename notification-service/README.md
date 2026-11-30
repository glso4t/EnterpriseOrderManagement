# Notification Service

An event-driven Node.js and TypeScript microservice
for EnterpriseOrderManagement.

## Requirements

- Node.js 24
- npm
- Running RabbitMQ broker
- Existing notification-service queue

## Setup

From the notification-service directory:

    npm ci

Copy .env.example to .env and configure the local
RabbitMQ credentials.

Never commit the .env file.

## Build

    npm run build

## Type Checking

    npm run typecheck

## Run

    npm run dev

The current implementation performs a startup
connection check against RabbitMQ, verifies that
the notification queue exists, and closes its
connection and channel.

It does not consume or acknowledge messages yet.

## Tests

    npm test

The configuration tests do not require a running
RabbitMQ broker.

## Architecture

- src/index.ts: Application entry point
- src/config/env.ts: Configuration and validation
- src/messaging/rabbitmq.ts: RabbitMQ connectivity
- tests/: Automated tests
