# Notification Service

An event-driven Node.js and TypeScript microservice
for EnterpriseOrderManagement.

## Requirements

- Node.js 24
- npm
- Running RabbitMQ broker
- Existing notification-service queue
- Configured RabbitMQ dead-letter policy

## Setup

From the notification-service directory:

    npm ci

Copy .env.example to .env and configure the local
RabbitMQ credentials.

Never commit the .env file.

## Build and Type Checking

    npm run build
    npm run typecheck

## Run

    npm run dev

The service connects to RabbitMQ and subscribes to
the existing notification-service queue.

Supported routing keys:

- orders.order-created.v2
- orders.order-confirmed.v2
- orders.order-cancelled.v2

Incoming messages are validated against their event
contracts and dispatched to the appropriate handler.

The current handlers only write processing logs.
No emails are sent yet.

Use an isolated development environment containing
disposable test events. Successful processing
acknowledges and removes messages from the queue.

## Message Handling

- Valid event and successful handler: ACK
- Invalid or unsupported contract: Reject without requeue
- Unexpected processing failure: Stop the consumer

Invalid messages can be routed to the configured DLQ.

Automatic recovery, retries and graceful shutdown
will be implemented in subsequent lessons.

## Tests

    npm test

The unit tests do not require a running RabbitMQ broker.

## Architecture

- src/index.ts: Application entry point
- src/config/env.ts: Configuration validation
- src/messaging/rabbitmq.ts: Connection management
- src/messaging/consumer.ts: Event consumption
- src/events/orderEvent.ts: Runtime event schemas
- src/events/eventParser.ts: Parsing and validation
- src/events/eventDispatcher.ts: Handler selection
- src/handlers/orderHandlers.ts: Order event handlers
- tests/: Automated tests

## Current Scope

Lesson 15: RabbitMQ consumption and contract validation.

Email notifications, persistent Inbox storage,
advanced retries and recovery are not implemented yet.