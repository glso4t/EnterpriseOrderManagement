# Notification Service

An event-driven Node.js and TypeScript microservice
for EnterpriseOrderManagement.

## Requirements

- Node.js 24
- npm
- Docker
- Running RabbitMQ broker
- Existing notification-service queue
- Configured RabbitMQ dead-letter policy

## Setup

From the notification-service directory:

    npm ci

Copy .env.example to .env and configure the local
RabbitMQ credentials.

Never commit the .env file.

## Mailpit

Create a persistent volume:

    docker volume create enterprise-mailpit-data

Create the local SMTP testing container:

    docker run -d --name enterprise-mailpit --restart unless-stopped -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 -v enterprise-mailpit-data:/data -e MP_DATABASE=/data/mailpit.db axllent/mailpit:v1.34.1

For an existing container:

    docker start enterprise-mailpit

Mailpit Web UI:

    http://localhost:8025

SMTP port: 1025

Do not enable SMTP forwarding or relaying during
local development.

## Configuration

RABBITMQ_PREFETCH controls the number of
unacknowledged deliveries per consumer.

Default: 1
Accepted range: 1-100

SMTP configuration:

    SMTP_HOST=127.0.0.1
    SMTP_PORT=1025
    EMAIL_FROM=orders@example.test

Only local Mailpit SMTP configuration is supported
at this stage.

## Build and Type Checking

    npm run build
    npm run typecheck

## Run

    npm run dev

The service consumes and validates Order integration
events from RabbitMQ.

Supported routing keys:

- orders.order-created.v2
- orders.order-confirmed.v2
- orders.order-cancelled.v2

Validated events are dispatched to asynchronous
handlers that generate and send HTML and plain-text
email notifications using Nodemailer.

## Message Handling

- Successful SMTP processing: ACK
- Invalid contract: Reject without requeue
- SMTP or unexpected processing failure: Stop without ACK
- Connection or channel failure: Stop the consumer

The service attempts ACK only after the SMTP operation
has completed successfully and the consumer is not
known to be stopping.

An SMTP acceptance does not guarantee delivery
to a real recipient's mailbox.

## Current Limitations

Persistent Inbox and duplicate protection are not
implemented yet.

Repeated delivery may produce duplicate emails.

A stable email Message-ID is used for correlation,
not as an exactly-once delivery guarantee.

Unexpected processing failures require a manual restart.

SMTP timeouts limit individual network stages but do
not impose a global operation deadline.

Automatic recovery, bounded retries and coordinated
graceful shutdown will be added in later lessons.

Use only disposable test events and test customer data.

## Tests

    npm test

The automated unit tests do not require RabbitMQ
or Mailpit to be running.

## Architecture

- src/index.ts: Application composition root
- src/config/env.ts: RabbitMQ configuration
- src/config/smtpConfig.ts: SMTP configuration
- src/messaging/rabbitmq.ts: RabbitMQ connectivity
- src/messaging/consumer.ts: Async event consumption
- src/events/orderEvent.ts: Runtime event schemas
- src/events/eventParser.ts: Parsing and validation
- src/events/eventDispatcher.ts: Async handler selection
- src/handlers/orderHandlers.ts: Notification handlers
- src/email/emailTemplates.ts: HTML and text templates
- src/email/emailService.ts: SMTP email sending
- tests/: Automated tests


## Persistent Inbox

The Notification Service uses the built-in Node.js
SQLite module for persistent event processing state.

Configuration:

    INBOX_DB_PATH=./data/inbox.db
    INBOX_LEASE_SECONDS=60

The database is initialized automatically.

Inbox states:

- Pending
- Processing
- Completed
- Failed
- Uncertain

Completed events are acknowledged without repeating
the email operation.

Atomic claims, unique event identities, lock tokens
and leases protect processing ownership.

Uncertain SMTP outcomes are not automatically retried.

Busy, Uncertain and unexpected processing failures
stop the current consumer session without ACK.

The database must be shared by all local instances
that consume the same notification queue.

Do not deploy separate per-instance Inbox files
as a distributed deduplication mechanism.

SQLite database files are not committed to Git.

The Inbox does not guarantee exactly-once SMTP
delivery.


## Consumer Retry Policy

Transient SMTP failures and busy Inbox claims use
delayed RabbitMQ retry queues.

Retry delays:

- 5 seconds
- 10 seconds
- 20 seconds
- 40 seconds
- 80 seconds

The Inbox permits up to six processing claims
per event before terminal handling.

Retry messages return through a private notification
exchange, not the shared enterprise.events exchange.

Retry queues are quorum queues configured for
at-least-once dead-lettering.

Apply the RabbitMQ policies before starting the
Notification Service:

    pwsh -NoProfile -File ./infrastructure/rabbitmq/configure-dlx.ps1
    pwsh -NoProfile -File ./infrastructure/rabbitmq/configure-retries.ps1

Run these commands from the repository root.

Failure transfers use mandatory publishing
and publisher confirmations.

The original delivery is acknowledged only after
the retry or dead-letter transfer is confirmed.

Permanent failures, uncertain SMTP outcomes,
identity conflicts, invalid contracts and exhausted
retry chains are routed to notification-service.dlq.

Unexpected database or message transfer failures
stop the consumer without acknowledging unfinished
deliveries.

Do not automatically replay Uncertain events.

Manual DLQ reconciliation, automatic connection
recovery and coordinated graceful shutdown remain
future improvements.

The system does not guarantee exactly-once
SMTP delivery.


## Consumer Recovery and Graceful Shutdown

The Notification Service uses a recovery supervisor
to manage sequential RabbitMQ consumer sessions.

Each session owns its RabbitMQ connection,
consumer channel, confirm channel and subscription.

The SQLite Inbox and EmailService remain available
across consumer reconnections.

Recognized transient transport failures use
exponential reconnect backoff with jitter.

Reconnect delays grow from 1 second to a maximum
of 30 seconds.

A stable session resets the recovery counter.

Shutdown is requested through SIGINT or SIGTERM.

During graceful shutdown:

1. Stop admitting new deliveries.
2. Cancel the consumer subscription.
3. Drain active deliveries.
4. Close RabbitMQ session resources.
5. Close the SQLite Inbox.

Configuration:

    SHUTDOWN_TIMEOUT_SECONDS=30

Connection loss disables further settlement on
the failed session.

If session cleanup cannot be verified, the process
exits instead of starting another session.

A deadline does not cancel an underlying Promise.

An external process supervisor is recommended
for process-level restart and hard shutdown limits.

The Inbox does not guarantee exactly-once SMTP
delivery.


## Integration Testing and Final Hardening

The Notification Service supports persistent
Inbox processing, atomic claims and lease renewal.

Active processing leases are renewed approximately
every one third of the configured lease duration.

SMTP connections use explicit connection,
greeting and socket inactivity timeouts.

Fatal session errors take precedence over
recoverable session failures.

### Regression Tests

    npm test

Expected baseline: 147 tests.

### Infrastructure Integration Tests

Requirements:

- Node.js 24
- Docker
- Dedicated RabbitMQ test broker on port 5673
- Loopback SMTP test port 2526 available
- Retry quorum policies configured

    npm run test:integration

Expected baseline: 13 integration tests.

The integration suite uses real RabbitMQ,
SQLite, SMTP communication and child processes.

It verifies duplicate protection, delayed retries,
DLQ routing, mandatory returns, connection recovery,
graceful shutdown and processing lease renewal.

Never run these tests against production or shared
development queues. The dedicated test broker
contains disposable test data.

The combined expected Node.js test count is 160.

### Known Limitations

- No exactly-once SMTP delivery guarantee.
- SQLite requires a shared local database for
  coordination between local consumer instances.
- No automated DLQ reconciliation or replay.
- No persistent consumer retry scheduling deadline.
- Full distributed crash testing remains incomplete.
- Production observability and deployment hardening
  are separate milestones.