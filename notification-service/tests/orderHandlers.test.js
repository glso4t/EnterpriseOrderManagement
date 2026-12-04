import test from "node:test";

import assert from "node:assert/strict";

import {
    randomUUID
} from "node:crypto";

import {
    OrderEventTypes
} from "../dist/events/orderEvent.js";

import {
    dispatchOrderEvent
} from "../dist/events/eventDispatcher.js";

import {
    createOrderHandlers
} from "../dist/handlers/orderHandlers.js";

import {
    EmailService
} from "../dist/email/emailService.js";

import {
    processDelivery
} from "../dist/messaging/consumer.js";

function createEvent(
    type = OrderEventTypes.Created
) {
    return {
        type,

        payload: {
            eventId: randomUUID(),
            orderId: 105,
            customerId: 12,

            customer: {
                name: "Test Customer",
                email: "customer@example.test"
            },

            totalAmount: 149.90,

            occurredOnUtc:
                "2026-11-30T14:30:00+00:00",

            schemaVersion: 2
        }
    };
}

function createDelivery(event) {
    return {
        fields: {
            routingKey: event.type,
            deliveryTag: 1,
            redelivered: false
        },

        properties: {
            type: event.type,
            contentType: "application/json",
            messageId: event.payload.eventId
        },

        content: Buffer.from(
            JSON.stringify(event.payload),
            "utf8"
        )
    };
}

function createTestChannel(calls) {
    return {
        ack(message, allUpTo) {
            calls.push("ack");
        },

        reject(message, requeue) {
            calls.push(`reject:${requeue}`);
        }
    };
}

function createDeferred() {
    let resolve;
    let reject;

    const promise = new Promise(
        (resolvePromise, rejectPromise) => {
            resolve = resolvePromise;
            reject = rejectPromise;
        }
    );

    return {
        promise,
        resolve,
        reject
    };
}

test("all order handlers send the correct email notification", async () => {
    const sentMessages = [];

    const handlers = createOrderHandlers({
        async send(message) {
            sentMessages.push(message);
        }
    });

    const scenarios = [
        [
            OrderEventTypes.Created,
            "Order #105 received"
        ],
        [
            OrderEventTypes.Confirmed,
            "Order #105 confirmed"
        ],
        [
            OrderEventTypes.Cancelled,
            "Order #105 cancelled"
        ]
    ];

    for (const [type, subject] of scenarios) {
        const event = createEvent(type);

        await dispatchOrderEvent(
            event,
            handlers
        );

        const message = sentMessages.at(-1);

        assert.equal(
            message.to,
            event.payload.customer.email
        );

        assert.equal(
            message.eventId,
            event.payload.eventId
        );

        assert.equal(
            message.subject,
            subject
        );
    }

    assert.equal(sentMessages.length, 3);
});

test("handler propagates email sender failures", async () => {
    const handlers = createOrderHandlers({
        async send() {
            throw new Error(
                "Simulated email failure."
            );
        }
    });

    await assert.rejects(
        () => dispatchOrderEvent(
            createEvent(),
            handlers
        ),

        /Simulated email failure/
    );
});

test("consumer waits for SMTP acceptance before ACK", async () => {
    const calls = [];

    const gate = createDeferred();

    const emailService = new EmailService(
        "orders@example.test",

        async (message) => {
            calls.push("smtp-started");

            await gate.promise;

            calls.push("smtp-accepted");

            return {
                accepted: [message.to],
                rejected: []
            };
        }
    );

    const handlers =
        createOrderHandlers(emailService);

    const channel =
        createTestChannel(calls);

    const delivery =
        createDelivery(createEvent());

    const processingTask = processDelivery(
        channel,
        delivery,

        (event) =>
            dispatchOrderEvent(event, handlers)
    );

    await new Promise(resolve => {
        setImmediate(resolve);
    });

    try {
        assert.deepEqual(calls, [
            "smtp-started"
        ]);
    } finally {
        gate.resolve();

        await processingTask;
    }

    assert.deepEqual(calls, [
        "smtp-started",
        "smtp-accepted",
        "ack"
    ]);
});

test("SMTP failure leaves the RabbitMQ delivery unsettled", async () => {
    const calls = [];

    const emailService = new EmailService(
        "orders@example.test",

        async () => {
            calls.push("smtp-started");

            throw new Error(
                "SMTP unavailable."
            );
        }
    );

    const handlers =
        createOrderHandlers(emailService);

    await assert.rejects(
        () => processDelivery(
            createTestChannel(calls),

            createDelivery(createEvent()),

            (event) =>
                dispatchOrderEvent(event, handlers)
        ),

        /SMTP unavailable/
    );

    assert.deepEqual(calls, [
        "smtp-started"
    ]);
});

test("skips ACK if the consumer stops during SMTP sending", async () => {
    const calls = [];

    const gate = createDeferred();

    let stopping = false;

    const emailService = new EmailService(
        "orders@example.test",

        async (message) => {
            calls.push("smtp-started");

            await gate.promise;

            calls.push("smtp-accepted");

            return {
                accepted: [message.to],
                rejected: []
            };
        }
    );

    const handlers =
        createOrderHandlers(emailService);

    const processingTask = processDelivery(
        createTestChannel(calls),

        createDelivery(createEvent()),

        (event) =>
            dispatchOrderEvent(event, handlers),

        () => !stopping
    );

    stopping = true;

    gate.resolve();

    await processingTask;

    assert.deepEqual(calls, [
        "smtp-started",
        "smtp-accepted"
    ]);
});