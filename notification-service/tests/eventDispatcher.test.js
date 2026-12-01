import test from "node:test";

import assert from "node:assert/strict";

import {
    randomUUID
} from "node:crypto";

import {
    dispatchOrderEvent
} from "../dist/events/eventDispatcher.js";

import {
    OrderEventTypes
} from "../dist/events/orderEvent.js";

function createEvent(type) {
    return {
        type,

        payload: {
            eventId: randomUUID(),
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
        }
    };
}

function createTestHandlers(calls) {
    return {
        [OrderEventTypes.Created]: (payload) => {
            calls.push({
                type: OrderEventTypes.Created,
                payload
            });
        },

        [OrderEventTypes.Confirmed]: (payload) => {
            calls.push({
                type: OrderEventTypes.Confirmed,
                payload
            });
        },

        [OrderEventTypes.Cancelled]: (payload) => {
            calls.push({
                type: OrderEventTypes.Cancelled,
                payload
            });
        }
    };
}

test("dispatches OrderCreated to the correct handler", () => {
    const calls = [];

    const handlers = createTestHandlers(calls);

    const event = createEvent(
        OrderEventTypes.Created
    );

    dispatchOrderEvent(event, handlers);

    assert.deepEqual(calls, [
        {
            type: OrderEventTypes.Created,
            payload: event.payload
        }
    ]);
});

test("dispatches OrderConfirmed to the correct handler", () => {
    const calls = [];

    const handlers = createTestHandlers(calls);

    const event = createEvent(
        OrderEventTypes.Confirmed
    );

    dispatchOrderEvent(event, handlers);

    assert.deepEqual(calls, [
        {
            type: OrderEventTypes.Confirmed,
            payload: event.payload
        }
    ]);
});

test("dispatches OrderCancelled to the correct handler", () => {
    const calls = [];

    const handlers = createTestHandlers(calls);

    const event = createEvent(
        OrderEventTypes.Cancelled
    );

    dispatchOrderEvent(event, handlers);

    assert.deepEqual(calls, [
        {
            type: OrderEventTypes.Cancelled,
            payload: event.payload
        }
    ]);
});