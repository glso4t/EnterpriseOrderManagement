import test from "node:test";

import assert from "node:assert/strict";

import {
    randomUUID
} from "node:crypto";

import {
    processDelivery
} from "../dist/messaging/consumer.js";

import {
    OrderEventTypes
} from "../dist/events/orderEvent.js";

function createMessage() {
    const eventId = randomUUID();

    return {
        fields: {
            routingKey: OrderEventTypes.Created,
            deliveryTag: 1,
            redelivered: false
        },

        properties: {
            messageId: eventId,
            type: OrderEventTypes.Created,
            contentType: "application/json"
        },

        content: Buffer.from(
            JSON.stringify({
                eventId,
                orderId: 105,
                customerId: 12,

                customer: {
                    name: "Test Customer",
                    email: "customer@example.com"
                },

                totalAmount: 149.90,

                occurredOnUtc:
                    "2026-11-30T14:30:00+00:00",

                schemaVersion: 2
            }),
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
            calls.push(
                `reject:${requeue}`
            );
        }
    };
}

//ελέγχουμε πότε θα ολοκληρωθεί ή θα αποτύχει ένα Promise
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

// Test 1
test("acknowledges only after successful dispatch", async () => {
    const calls = [];

    const message = createMessage();

    const channel = createTestChannel(calls);

    await processDelivery(
        channel,
        message,
        async () => {
            calls.push("dispatch");
        }
    );

    assert.deepEqual(calls, [
        "dispatch",
        "ack"
    ]);
});

// Test 2
test("rejects invalid events without dispatch or ACK", async () => {
    const calls = [];

    const message = createMessage();

    message.content = Buffer.from(
        '{"invalid":}',
        "utf8"
    );

    const channel = createTestChannel(calls);

    await processDelivery(
        channel,
        message,
        async () => {
            calls.push("dispatch");
        }
    );

    assert.deepEqual(calls, [
        "reject:false"
    ]);
});

// Test 3
test("unexpected handler failures do not ACK or reject", async () => {
    const calls = [];

    const message = createMessage();

    const channel = createTestChannel(calls);

    await assert.rejects(
        () => processDelivery(
            channel,
            message,
            async () => {
                calls.push("dispatch");

                throw new Error(
                    "Simulated handler failure."
                );
            }
        ),

        /Simulated handler failure/
    );

    assert.deepEqual(calls, [
        "dispatch"
    ]);
});

// Test 4
test("ACK failures propagate without a second settlement", async () => {
    const calls = [];

    const message = createMessage();

    const channel = {
        ack() {
            calls.push("ack");

            throw new Error(
                "Channel closed."
            );
        },

        reject() {
            calls.push("reject");
        }
    };

    await assert.rejects(
        () => processDelivery(
            channel,
            message,
            async () => {
                calls.push("dispatch");
            }
        ),

        /Channel closed/
    );

    assert.deepEqual(calls, [
        "dispatch",
        "ack"
    ]);
});

// Test 5
test("does not ACK while the asynchronous handler is pending", async () => {
    const calls = [];

    const gate = createDeferred();

    const message = createMessage();

    const channel = createTestChannel(calls);

    const processingTask = processDelivery(
        channel,
        message,
        async () => {
            calls.push("handler-started");

            await gate.promise;

            calls.push("handler-completed");
        }
    );

    await new Promise(resolve => {
        setImmediate(resolve);
    });

    try {
        assert.deepEqual(calls, [
            "handler-started"
        ]);
    } finally {
        gate.resolve();

        await processingTask;
    }

    assert.deepEqual(calls, [
        "handler-started",
        "handler-completed",
        "ack"
    ]);
});

// Test 6
test("delayed asynchronous failure leaves delivery unsettled", async () => {
    const calls = [];

    const gate = createDeferred();

    const message = createMessage();

    const channel = createTestChannel(calls);

    const processingTask = processDelivery(
        channel,
        message,
        async () => {
            calls.push("handler-started");

            await gate.promise;
        }
    );

    const rejectionCheck = assert.rejects(
        processingTask,
        /Delayed handler failure/
    );

    gate.reject(
        new Error("Delayed handler failure")
    );

    await rejectionCheck;

    assert.deepEqual(calls, [
        "handler-started"
    ]);
});

// Test 7
test("skips ACK when consumer stops during handler execution", async () => {
    const calls = [];

    const gate = createDeferred();

    const message = createMessage();

    const channel = createTestChannel(calls);

    let stopping = false;

    const processingTask = processDelivery(
        channel,
        message,
        async () => {
            calls.push("handler-started");

            await gate.promise;

            calls.push("handler-completed");
        },

        () => !stopping
    );

    stopping = true;

    gate.resolve();

    await processingTask;

    assert.deepEqual(calls, [
        "handler-started",
        "handler-completed"
    ]);
});

// Test 8
test("does not process a delivery when consumer is already stopping", async () => {
    const calls = [];

    const message = createMessage();

    const channel = createTestChannel(calls);

    await processDelivery(
        channel,
        message,
        async () => {
            calls.push("dispatch");
        },

        () => false
    );

    assert.deepEqual(calls, []);
});

// Test 9
test("acknowledges only the specific delivery", async () => {
    const message = createMessage();

    const acknowledgments = [];

    const channel = {
        ack(delivery, allUpTo) {
            acknowledgments.push({
                delivery,
                allUpTo
            });
        },

        reject() {
            assert.fail(
                "Reject should not be called."
            );
        }
    };

    await processDelivery(
        channel,
        message,
        async () => {}
    );

    assert.equal(
        acknowledgments.length,
        1
    );

    assert.equal(
        acknowledgments[0].delivery,
        message
    );

    assert.equal(
        acknowledgments[0].allUpTo,
        false
    );
});

// Test 10
test("redelivered messages are still processed", async () => {
    const calls = [];

    const message = createMessage();

    message.fields.redelivered = true;

    const channel = createTestChannel(calls);

    await processDelivery(
        channel,
        message,
        async () => {
            calls.push("dispatch");
        }
    );

    assert.deepEqual(calls, [
        "dispatch",
        "ack"
    ]);
});

// Test 11
test("reject failures propagate without ACK", async () => {
    const calls = [];

    const message = createMessage();

    message.content = Buffer.from(
        '{"invalid":}',
        "utf8"
    );

    const channel = {
        ack() {
            calls.push("ack");
        },

        reject() {
            calls.push("reject");

            throw new Error(
                "Reject failed."
            );
        }
    };

    await assert.rejects(
        () => processDelivery(
            channel,
            message,
            async () => {
                calls.push("dispatch");
            }
        ),

        /Reject failed/
    );

    assert.deepEqual(calls, [
        "reject"
    ]);
});