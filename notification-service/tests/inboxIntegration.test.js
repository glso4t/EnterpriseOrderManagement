import test from "node:test";

import assert from "node:assert/strict";

import {
    createEvent,
    createDelivery,
    createTestRepository
} from "./helpers/inboxFixtures.js";

import {
    processDelivery
} from "../dist/messaging/consumer.js";

import {
    InboxProcessor,
    createInboxIdentity
} from "../dist/inbox/inboxProcessor.js";

function createChannel(calls, onAck) {
    return {
        ack() {
            onAck?.();

            calls.push("ack");
        },

        reject() {
            calls.push("reject");
        }
    };
}

// Test 1
test("persists completion before RabbitMQ ACK", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const calls = [];

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls.push("smtp");
        }
    );

    const channel = createChannel(
        calls,

        () => {
            assert.equal(
                repository.get(event.payload.eventId).Status,
                "Completed"
            );
        }
    );

    await processDelivery(
        channel,
        createDelivery(event),
        e => processor.process(e)
    );

    assert.deepEqual(calls, [
        "smtp",
        "ack"
    ]);
});

// Test 2
test("redelivery after lost ACK does not repeat SMTP", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const calls = [];

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls.push("smtp");
        }
    );

    await assert.rejects(
        () => processDelivery(
            {
                ack() {
                    throw new Error("ACK failed");
                },

                reject() {
                    assert.fail("Unexpected reject");
                }
            },

            createDelivery(event),

            e => processor.process(e)
        ),

        /ACK failed/
    );

    const redelivery = createDelivery(event);

    redelivery.fields.redelivered = true;

    await processDelivery(
        createChannel(calls),
        redelivery,
        e => processor.process(e)
    );

    assert.deepEqual(calls, [
        "smtp",
        "ack"
    ]);
});

// Test 3
test("SMTP failure never ACKs the delivery", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const calls = [];

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls.push("smtp");

            throw new Error("SMTP failed");
        }
    );

    await assert.rejects(
        () => processDelivery(
            createChannel(calls),
            createDelivery(event),
            e => processor.process(e)
        ),
        /Inbox processing deferred: Uncertain/
    );

    assert.deepEqual(calls, ["smtp"]);

    assert.equal(
        repository.get(event.payload.eventId).Status,
        "Uncertain"
    );
});

// Test 4
test("a Busy delivery is not acknowledged", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const calls = [];

    repository.tryClaim(
        createInboxIdentity(event)
    );

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls.push("smtp");
        }
    );

    await assert.rejects(
        () => processDelivery(
            createChannel(calls),
            createDelivery(event),
            e => processor.process(e)
        ),

        /Inbox processing deferred: Busy/
    );

    assert.deepEqual(calls, []);
});

// Test 5
test("invalid events never enter the Inbox", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const calls = [];

    const delivery = createDelivery(event);

    delivery.content = Buffer.from('{"invalid":}');

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls.push("smtp");
        }
    );

    await processDelivery(
        createChannel(calls),
        delivery,
        e => processor.process(e)
    );

    assert.deepEqual(calls, ["reject"]);

    assert.equal(
        repository.get(event.payload.eventId),
        undefined
    );
});