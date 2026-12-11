import test from "node:test";
import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import {
    setTimeout as sleep
} from "node:timers/promises";

import amqp from "amqplib";
import nodemailer from "nodemailer";

import { SMTPServer } from "smtp-server";

import {
    runConsumerSession
} from "../../dist/messaging/consumerSession.js";

import {
    runWithRecovery
} from "../../dist/lifecycle/recoverySupervisor.js";

import {
    declareRetryTopology
} from "../../dist/messaging/retryTopology.js";

import {
    publishConfirmed
} from "../../dist/messaging/retryPublisher.js";

import {
    InboxProcessor
} from "../../dist/inbox/inboxProcessor.js";

import {
    classifySmtpFailure,
    SmtpFailureError
} from "../../dist/email/smtpFailure.js";

import {
    withDeadline
} from "../../dist/lifecycle/deadline.js";

import {
    createEvent,
    createTestRepository
} from "../helpers/inboxFixtures.js";

import {
    openInboxDatabase
} from "../../dist/database/database.js";

import {
    InboxRepository
} from "../../dist/inbox/inboxRepository.js";

const BROKER_URL =
    "amqp://eom_test:eom_test_only@127.0.0.1:5673";

const QUEUE = "notification-service";

const DLQ = "notification-service.dlq";

const SMTP_PORT = 2526;

function deferred() {

    let resolve;

    const promise = new Promise(done => {

        resolve = done;
    });

    return { promise, resolve };
}

async function waitFor(
    predicate,
    timeoutMs = 15000,
    description = "integration condition",
    diagnostics = () => undefined
) {

    const deadline =
        Date.now() + timeoutMs;

    let last;

    while (Date.now() < deadline) {

        last = await predicate();

        if (last) {
            return last;
        }

        await sleep(50);
    }

    assert.fail(
        `Expected ${description} was not reached. ` +
        `Last value: ${JSON.stringify(last)}. ` +
        `Diagnostics: ${JSON.stringify(diagnostics())}`
    );
}
async function connect() {

    const connection = await amqp.connect(
        BROKER_URL,
        { timeout: 5000 }
    );

    connection.on("error", () => {});

    return connection;
}

async function createTopology(channel) {

    await channel.assertExchange(
        "enterprise.events",
        "topic",
        { durable: true }
    );

    await channel.assertQueue(
        QUEUE,
        { durable: true }
    );

    await channel.bindQueue(
        QUEUE,
        "enterprise.events",
        "orders.#"
    );

    await channel.assertExchange(
        "enterprise.events.dlx",
        "direct",
        { durable: true }
    );

    await channel.assertQueue(
        DLQ,
        { durable: true }
    );

    await channel.bindQueue(
        DLQ,
        "enterprise.events.dlx",
        "notification-service.dead"
    );

    await declareRetryTopology(
        channel,
        QUEUE
    );
}

async function createFixture(t) {
    let database;
    const connection = await connect();

    let running;
    let controller;
    let sessionConnection;
    let readyCount = 0;

    let server;
    let serverListening = false;
    let publisher;

    // Always clean up the session before
    // the underlying database is closed.
    t.after(async () => {

        try {

            if (controller) {
                controller.abort();
            }

            if (running) {

                await withDeadline(
                    running,
                    30000,
                    "Integration session cleanup"
                );
            }

        } finally {

            try {

                if (serverListening) {

                    await new Promise(resolve => {

                        server.close(resolve);
                    });
                }

            } finally {

                try {

                    await publisher?.close();

                } finally {

                    try {

                        await connection.close();

                    } finally {

                        database?.close();
                    }
                }
            }
        }
    });

    publisher =
        await connection.createConfirmChannel();

    publisher.on("error", () => {});

    await createTopology(publisher);

    // This test broker must be disposable.
    // Refuse to purge queues with active consumers.
    const queues = [

        QUEUE,

        DLQ,

        ...Array.from(
            { length: 5 },

            (_, i) =>
                `notification-service.retry.${i + 1}`
        )
    ];

    for (const queue of queues) {

        const state =
            await publisher.checkQueue(queue);

        assert.equal(
            state.consumerCount,
            0,

            `Unexpected consumer on test queue ${queue}`
        );

        await publisher.purgeQueue(queue);
    }

    database = openInboxDatabase(":memory:");

    const repository =
        new InboxRepository(database, 60000);

    const smtp = {

        responseCode: 250,

        attempts: 0,

        accepted: [],

        gate: null,

        dataReceived: false
    };

    server = new SMTPServer({

        secure: false,

        authOptional: true,

        disabledCommands: [
            "AUTH",
            "STARTTLS"
        ],

        disableReverseLookup: true,

        socketTimeout: 15000,

        closeTimeout: 2000,

        onData(stream, session, callback) {

            const chunks = [];

            stream.on("data", chunk => {

                chunks.push(chunk);
            });

            stream.once("end", async () => {

                smtp.attempts++;

                smtp.dataReceived = true;

                try {

                    if (smtp.gate) {

                        await smtp.gate.promise;
                    }

                    const code =
                        smtp.responseCode;

                    if (code !== 250) {

                        const error =
                            new Error("Test SMTP rejection");

                        error.responseCode = code;

                        callback(error);

                        return;
                    }

                    smtp.accepted.push(
                        Buffer.concat(chunks).toString("utf8")
                    );

                    callback(null, "Accepted by test SMTP");

                } catch (error) {

                    callback(error);
                }
            });
        }
    });

    await new Promise((resolve, reject) => {

        server.once("error", reject);

        server.listen(

            SMTP_PORT,

            "127.0.0.1",

            resolve
        );
    });

    serverListening = true;

    const transporter =
        nodemailer.createTransport({

            host: "127.0.0.1",

            port: SMTP_PORT,

            secure: false,

            ignoreTLS: true,

            pool: false,

            connectionTimeout: 5000,

            greetingTimeout: 5000,

            socketTimeout: 10000
        });

    async function send(event) {

        try {

            const result =
                await transporter.sendMail({

                    from: "eom@example.test",

                    to: event.payload.customer.email,

                    subject: event.type,

                    text: `Order ${event.payload.orderId}`,

                    messageId:
                        `<${event.payload.eventId}@eom.test>`
                });

            if (result.accepted.length !== 1) {

                throw new Error(
                    "Unexpected SMTP acceptance result"
                );
            }

        } catch (error) {

            throw new SmtpFailureError(
                classifySmtpFailure(error)
            );
        }
    }

    async function start(dispatch = send) {

        assert.equal(running, undefined);

        const processor = new InboxProcessor(
            repository,
            dispatch
        );

        controller = new AbortController();

        running = runWithRecovery(

            (signal, onReady) => {

                return runConsumerSession(

                    {

                        openConnection: async () => {

                            sessionConnection =
                                await connect();

                            return sessionConnection;
                        },

                        queueName: QUEUE,

                        prefetch: 1
                    },

                    event => processor.process(event),

                    signal,

                    () => {

                        readyCount++;

                        onReady();
                    }
                );
            },

            controller.signal,

            {

                // Keep actual asynchronous backoff,
                // but remove random variation.
                random: () => 0.5
            }
        );

        // Attach a rejection handler immediately.
        // The promise remains available for assertions.
        void running.catch(() => {});

        await withDeadline(

            Promise.race([

                waitFor(() => readyCount >= 1),

                running.then(() => {

                    throw new Error(
                        "Session stopped before readiness"
                    );
                })
            ]),

            20000,

            "Consumer readiness"
        );
    }

    return {

        database,
        repository,
        smtp,
        publisher,
        send,
        start,

        async publish(event, rawBody) {

            await publishConfirmed(

                publisher,

                {

                    exchange: "enterprise.events",

                    routingKey: event.type,

                    body: rawBody ??
                        Buffer.from(
                            JSON.stringify(event.payload),
                            "utf8"
                        ),

                    options: {

                        mandatory: true,

                        persistent: true,

                        contentType: "application/json",

                        messageId: event.payload.eventId,

                        type: event.type
                    }
                }
            );
        },

        async stop() {

            controller?.abort();

            if (running) {

                await withDeadline(

                    running,

                    30000,

                    "Consumer shutdown"
                );
            }
        },

        async disconnectSession() {

            assert.ok(sessionConnection);

            await sessionConnection.close();
        },

        async waitForRecovery() {

            await waitFor(
                () => readyCount >= 2,
                20000
            );
        },

        async deadLetter() {

            return await waitFor(

                async () => {

                    return await publisher.get(
                        DLQ,
                        { noAck: false }
                    );
                },

                20000
            );
        }
    };
}

test(
    "all v2 contracts are consumed and duplicates skip SMTP",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        await fixture.start();

        const types = [

            "orders.order-created.v2",

            "orders.order-confirmed.v2",

            "orders.order-cancelled.v2"
        ];

        for (const type of types) {

            const event = {

                ...createEvent(),

                type
            };

            await fixture.publish(event);

            await waitFor(

                () => fixture.repository
                    .get(event.payload.eventId)
                    ?.Status === "Completed"
            );

            // Publish the exact same event again.
            await fixture.publish(event);
        }

        // A sentinel proves the previous deliveries
        // were processed by the prefetch-one consumer.
        const sentinel = createEvent();

        await fixture.publish(sentinel);

        await waitFor(

            () => fixture.repository
                .get(sentinel.payload.eventId)
                ?.Status === "Completed"
        );

        await fixture.stop();

        assert.equal(

            fixture.smtp.accepted.length,

            4
        );

        const queue =
            await fixture.publisher.checkQueue(QUEUE);

        assert.equal(queue.messageCount, 0);
    }
);

test(
    "SMTP 451 retries through the real RabbitMQ TTL queue",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        fixture.smtp.responseCode = 451;

        await fixture.start();

        const event = createEvent();

        await fixture.publish(event);

        await waitFor(

            () => fixture.repository
                .get(event.payload.eventId)
                ?.Status === "Failed"
        );

        fixture.smtp.responseCode = 250;

        await waitFor(

            () => fixture.repository
                .get(event.payload.eventId)
                ?.Status === "Completed",

            25000
        );

        await fixture.stop();

        const row = fixture.repository.get(
            event.payload.eventId
        );

        assert.equal(row.AttemptCount, 2);

        assert.equal(fixture.smtp.attempts, 2);

        assert.equal(fixture.smtp.accepted.length, 1);

        const dlq =
            await fixture.publisher.checkQueue(DLQ);

        assert.equal(dlq.messageCount, 0);
    }
);

test(
    "SMTP 550 goes to DLQ without automatic resend",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        fixture.smtp.responseCode = 550;

        await fixture.start();

        const event = createEvent();

        await fixture.publish(event);

        const dead =
            await fixture.deadLetter();

        assert.equal(

            dead.properties.messageId,

            event.payload.eventId
        );

        assert.equal(

            dead.properties.headers[
                "x-notification-failure-reason"
            ],

            "TERMINAL_INBOX_FAILURE"
        );

        fixture.publisher.ack(dead);

        await fixture.stop();

        const row = fixture.repository.get(
            event.payload.eventId
        );

        assert.equal(row.Status, "Failed");

        assert.equal(

            row.LastErrorCode,

            "SMTP_PERMANENT_FAILURE"
        );

        assert.equal(fixture.smtp.attempts, 1);

        assert.equal(fixture.smtp.accepted.length, 0);
    }
);

test(
    "invalid JSON reaches the real DLQ without SMTP",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        await fixture.start();

        const event = createEvent();

        await fixture.publish(

            event,

            Buffer.from('{"orderId":}')
        );

        const dead =
            await fixture.deadLetter();

        assert.equal(

            dead.properties.headers[
                "x-notification-failure-reason"
            ],

            "INVALID_EVENT"
        );

        fixture.publisher.ack(dead);

        await fixture.stop();

        assert.equal(

            fixture.repository.get(
                event.payload.eventId
            ),

            undefined
        );

        assert.equal(fixture.smtp.attempts, 0);
    }
);

test(
    "failure after SMTP acceptance becomes Uncertain",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        await fixture.start(async event => {

            // Real SMTP communication succeeds.
            await fixture.send(event);

            // Inject an application failure before
            // the Inbox records completion.
            throw new Error(
                "Injected post-SMTP failure"
            );
        });

        const event = createEvent();

        await fixture.publish(event);

        const dead =
            await fixture.deadLetter();

        assert.equal(

            dead.properties.headers[
                "x-notification-failure-reason"
            ],

            "UNCERTAIN_SMTP_OUTCOME"
        );

        fixture.publisher.ack(dead);

        await fixture.publish(event);

        const duplicate =
            await fixture.deadLetter();

        fixture.publisher.ack(duplicate);

        await fixture.stop();

        const row = fixture.repository.get(
            event.payload.eventId
        );

        assert.equal(row.Status, "Uncertain");

        assert.equal(fixture.smtp.accepted.length, 1);

        assert.equal(row.AttemptCount, 1);
    }
);

test(
    "real broker mandatory return rejects transfer",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        const exchange =
            `eom.it.unbound.${randomUUID()}`;

        await fixture.publisher.assertExchange(

            exchange,

            "direct",

            { durable: false }
        );

        try {

            await assert.rejects(

                () => publishConfirmed(

                    fixture.publisher,

                    {

                        exchange,

                        routingKey: "unbound",

                        body: Buffer.from("test"),

                        options: {

                            mandatory: true,

                            persistent: false
                        }
                    }
                ),

                /unroutable/
            );

        } finally {

            await fixture.publisher.deleteExchange(
                exchange
            );
        }
    }
);

test(
    "graceful shutdown drains a real delayed SMTP send",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        const gate = deferred();

        fixture.smtp.gate = gate;

        try {

            await fixture.start();

            const event = createEvent();

            await fixture.publish(event);

            await waitFor(
                () => fixture.smtp.dataReceived
            );

            let stopped = false;

            const stopping = fixture.stop().then(() => {

                stopped = true;
            });

            void stopping.catch(() => {});

            await sleep(100);

            assert.equal(stopped, false);

            gate.resolve();

            await stopping;

            assert.equal(stopped, true);

            assert.equal(

                fixture.repository
                    .get(event.payload.eventId)
                    .Status,

                "Completed"
            );

            assert.equal(
                fixture.smtp.accepted.length,
                1
            );

            // Lesson 22 - Broker state synchronization

            const deadline = Date.now() + 5000;

            let queue =
                await fixture.publisher.checkQueue(QUEUE);

            console.log("[Shutdown Test] Initial queue state:", {
                consumerCount: queue.consumerCount,
                messageCount: queue.messageCount
            });

            // Περιμένουμε μέχρι να σταθεροποιηθεί
            // η κατάσταση της ουράς.

            while (
                (
                    queue.consumerCount !== 0 ||
                    queue.messageCount !== 0
                ) &&
                Date.now() < deadline
            ) {

                await sleep(50);

                queue =
                    await fixture.publisher.checkQueue(QUEUE);
            }

            console.log("[Shutdown Test] Final queue state:", {
                consumerCount: queue.consumerCount,
                messageCount: queue.messageCount
            });

            // Diagnostic: inspect the remaining RabbitMQ message.

            if (queue.messageCount > 0) {

                const remainingMessage =
                    await fixture.publisher.get(QUEUE, {
                        noAck: false
                    });

                if (remainingMessage) {

                    try {

                        console.log("[Shutdown Diagnostic]", {
                            expectedEventId: event.payload.eventId,

                            actualMessageId:
                                remainingMessage.properties.messageId,

                            redelivered:
                                remainingMessage.fields.redelivered,

                            routingKey:
                                remainingMessage.fields.routingKey,

                            sameEvent:
                                remainingMessage.properties.messageId ===
                                event.payload.eventId
                        });

                    } finally {

                        // Return the message to the queue.
                        // Do not acknowledge or discard it.

                        fixture.publisher.nack(
                            remainingMessage,
                            false,
                            true
                        );
                    }
                }
            }

            assert.equal(
                queue.consumerCount,
                0,
                "RabbitMQ consumer remained active after shutdown"
            );

            assert.equal(
                queue.messageCount,
                0,
                "RabbitMQ message remained queued after shutdown"
            );

        } finally {

            gate.resolve();
        }
    }
);

test(
    "real connection closure creates a fresh session",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        await fixture.start();

        await fixture.disconnectSession();

        await fixture.waitForRecovery();

        const event = createEvent();

        await fixture.publish(event);

        await waitFor(

            () => fixture.repository
                .get(event.payload.eventId)
                ?.Status === "Completed"
        );

        await fixture.stop();

        assert.equal(

            fixture.smtp.accepted.length,

            1
        );

        const queue =
            await fixture.publisher.checkQueue(QUEUE);

        assert.equal(queue.consumerCount, 0);
    }
);

test(
    "unacked completed delivery is redelivered without another email",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        const event = createEvent();

        await fixture.publish(event);

        const connection = await connect();

        try {

            const channel =
                await connection.createChannel();

            const delivery = await waitFor(

                () => channel.get(

                    QUEUE,

                    { noAck: false }
                )
            );

            assert.equal(

                delivery.properties.messageId,

                event.payload.eventId
            );

            const processor = new InboxProcessor(

                fixture.repository,

                fixture.send
            );

            // Complete the real external operation
            // and persist the Inbox result.
            await processor.process(event);

            assert.equal(

                fixture.repository
                    .get(event.payload.eventId)
                    .Status,

                "Completed"
            );

            // Deliberately omit the RabbitMQ ACK.
            await channel.close();

        } finally {

            await connection.close();
        }

        await fixture.start();

        const sentinel = createEvent();

        await fixture.publish(sentinel);

        await waitFor(

            () => fixture.repository
                .get(sentinel.payload.eventId)
                ?.Status === "Completed"
        );

        await fixture.stop();

        // Original email + sentinel email.
        // Redelivery does not send the original again.
        assert.equal(

            fixture.smtp.accepted.length,

            2
        );

        assert.equal(

            fixture.repository
                .get(event.payload.eventId)
                .AttemptCount,

            1
        );

        const queue =
            await fixture.publisher.checkQueue(QUEUE);

        assert.equal(queue.messageCount, 0);
    }
);

test(
    "lease renewal protects a long-running real SMTP operation",

    { timeout: 60000 },

    async t => {

        const fixture = await createFixture(t);

        // A short lease makes the test practical.
        // Application configuration still defaults to 60s.
        const shortLeaseRepository =
            new InboxRepository(
                fixture.database,
                1200
            );

        const processor = new InboxProcessor(

            shortLeaseRepository,

            fixture.send
        );

        const gate = deferred();

        fixture.smtp.gate = gate;

        const event = createEvent();

        const processing =
            processor.process(event);

        void processing.catch(() => {});

        try {

            await waitFor(
                () => fixture.smtp.dataReceived
            );

            const initialExpiration =
                shortLeaseRepository
                    .get(event.payload.eventId)
                    .LockedUntilUtc;

            await waitFor(

                () => shortLeaseRepository
                    .get(event.payload.eventId)
                    .LockedUntilUtc >
                    initialExpiration,

                3000
            );

            // Hold the SMTP response beyond
            // the observed initial lease expiration.
            await waitFor(

                () => Date.now() >
                    initialExpiration,

                4000
            );

            const row = shortLeaseRepository.get(
                event.payload.eventId
            );

            assert.equal(row.Status, "Processing");

            assert.ok(
                row.LockedUntilUtc > Date.now()
            );

        } finally {

            gate.resolve();

            await processing;
        }

        assert.equal(

            shortLeaseRepository
                .get(event.payload.eventId)
                .Status,

            "Completed"
        );

        assert.equal(fixture.smtp.accepted.length, 1);
    }
);