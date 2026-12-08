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
    InboxProcessor
} from "../dist/inbox/inboxProcessor.js";

import {
    SmtpFailureError
} from "../dist/email/smtpFailure.js";

import {
    decideFailure,
    RETRY_COUNT_HEADER
} from "../dist/messaging/retryPolicy.js";

function createChannel(calls) {

    return {
        ack() {
            calls.push("ack");
        },

        reject() {
            calls.push("reject");
        }
    };
}

function createFailureHandler(calls) {

    return async (message, error) => {

        const decision = decideFailure(
            error,

            message.properties.headers?.[
                RETRY_COUNT_HEADER
            ]
        );

        if (decision.action === "Stop") {
            throw error;
        }

        calls.push(
            `confirmed:${decision.action}`
        );
    };
}

test("transient failure transfers before original ACK", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const calls = [];

    const processor = new InboxProcessor(
        repository,

        async () => {

            calls.push("smtp");

            throw new SmtpFailureError(
                "Transient"
            );
        }
    );

    await processDelivery(
        createChannel(calls),

        createDelivery(event),

        e => processor.process(e),

        () => true,

        createFailureHandler(calls)
    );

    assert.deepEqual(calls, [
        "smtp",
        "confirmed:Retry",
        "ack"
    ]);

    assert.equal(
        repository.get(
            event.payload.eventId
        ).Status,
        "Failed"
    );
});

test("failed transfer never ACKs the original delivery", async (t) => {

    const { repository } =
        createTestRepository(t);

    const calls = [];

    const processor = new InboxProcessor(
        repository,

        async () => {

            throw new SmtpFailureError(
                "Transient"
            );
        }
    );

    await assert.rejects(
        () => processDelivery(
            createChannel(calls),

            createDelivery(createEvent()),

            e => processor.process(e),

            () => true,

            async () => {
                calls.push("transfer-failed");

                throw new Error(
                    "Retry publish failed"
                );
            }
        ),

        /Retry publish failed/
    );

    assert.deepEqual(calls, [
        "transfer-failed"
    ]);
});

test("uncertain event is transferred to DLQ before ACK", async (t) => {

    const { repository } =
        createTestRepository(t);

    const calls = [];

    const event = createEvent();

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls.push("smtp");

            throw new SmtpFailureError(
                "Uncertain"
            );
        }
    );

    await processDelivery(
        createChannel(calls),

        createDelivery(event),

        e => processor.process(e),

        () => true,

        createFailureHandler(calls)
    );

    assert.deepEqual(calls, [
        "smtp",
        "confirmed:DeadLetter",
        "ack"
    ]);

    assert.equal(
        repository.get(
            event.payload.eventId
        ).Status,
        "Uncertain"
    );
});

test("invalid event is transferred to DLQ without dispatching", async () => {

    const calls = [];

    const message = createDelivery(
        createEvent()
    );

    message.content =
        Buffer.from('{"invalid":}');

    await processDelivery(
        createChannel(calls),

        message,

        async () => {
            assert.fail(
                "Invalid event must not be dispatched"
            );
        },

        () => true,

        createFailureHandler(calls)
    );

    assert.deepEqual(calls, [
        "confirmed:DeadLetter",
        "ack"
    ]);
});

test("consumer stopping after transfer skips ACK", async (t) => {

    const { repository } =
        createTestRepository(t);

    const calls = [];

    let stopping = false;

    const processor = new InboxProcessor(
        repository,

        async () => {

            throw new SmtpFailureError(
                "Transient"
            );
        }
    );

    await processDelivery(
        createChannel(calls),

        createDelivery(createEvent()),

        e => processor.process(e),

        () => !stopping,

        async () => {

            calls.push("confirmed:Retry");

            stopping = true;
        }
    );

    assert.deepEqual(calls, [
        "confirmed:Retry"
    ]);
});