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

## Configuration

RABBITMQ_PREFETCH controls the maximum number of
unacknowledged deliveries per consumer.

Default: 1
Accepted range: 1-100

Keep prefetch at 1 during initial development.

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
contracts and dispatched to asynchronous handlers.

The current handlers write processing logs only.
No emails are sent yet.

Use an isolated development environment containing
disposable test events. Successful processing
acknowledges and removes messages from the queue.

## Message Handling

- Valid event and completed handler: ACK
- Invalid contract: Reject without requeue
- Unexpected processing failure: Stop the consumer
- Connection or channel failure: Stop the consumer

Acknowledgments are sent on the original channel
only after successful asynchronous processing.

The redelivered flag is logged for diagnostics.
It is not used as a deduplication mechanism.

## Current Limitations

Persistent deduplication is not implemented.

Unexpected failures require a manual restart.

Automatic recovery, bounded retries and coordinated
graceful shutdown will be added in later lessons.

In-flight external operations may continue after
a RabbitMQ connection failure.

## Tests

    npm test

The unit tests do not require a running RabbitMQ broker.

## Architecture

- src/index.ts: Application entry point
- src/config/env.ts: Configuration validation
- src/messaging/rabbitmq.ts: Connection management
- src/messaging/consumer.ts: Async event consumption
- src/events/orderEvent.ts: Runtime event schemas
- src/events/eventParser.ts: Parsing and validation
- src/events/eventDispatcher.ts: Async handler selection
- src/handlers/orderHandlers.ts: Order event handlers
- tests/: Automated tests
