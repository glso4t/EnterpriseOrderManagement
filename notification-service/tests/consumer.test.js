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
            routingKey: OrderEventTypes.Created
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
        ack(message) {
            calls.push("ack");
        },

        reject(message, requeue) {
            calls.push(
                `reject:${requeue}`
            );
        }
    };
}

test("acknowledges only after successful dispatch", () => {
    const calls = [];

    const message = createMessage();

    const channel = createTestChannel(calls);

    processDelivery(
        channel,
        message,
        () => {
            calls.push("dispatch");
        }
    );

    assert.deepEqual(calls, [
        "dispatch",
        "ack"
    ]);
});

test("rejects invalid events without dispatch or ACK", () => {
    const calls = [];

    const message = createMessage();

    message.content = Buffer.from(
        '{"invalid":}',
        "utf8"
    );

    const channel = createTestChannel(calls);

    processDelivery(
        channel,
        message,
        () => {
            calls.push("dispatch");
        }
    );

    assert.deepEqual(calls, [
        "reject:false"
    ]);
});

test("unexpected handler failures do not ACK or reject", () => {
    const calls = [];

    const message = createMessage();

    const channel = createTestChannel(calls);

    assert.throws(
        () => processDelivery(
            channel,
            message,
            () => {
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

test("ACK failures propagate without a second settlement", () => {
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

    assert.throws(
        () => processDelivery(
            channel,
            message,
            () => {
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