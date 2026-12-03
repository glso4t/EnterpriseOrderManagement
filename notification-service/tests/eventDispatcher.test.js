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
        [OrderEventTypes.Created]: async (payload) => {
            calls.push({
                type: OrderEventTypes.Created,
                payload
            });
        },

        [OrderEventTypes.Confirmed]: async (payload) => {
            calls.push({
                type: OrderEventTypes.Confirmed,
                payload
            });
        },

        [OrderEventTypes.Cancelled]: async (payload) => {
            calls.push({
                type: OrderEventTypes.Cancelled,
                payload
            });
        }
    };
}

test("dispatches OrderCreated to the correct handler", async () => {
    const calls = [];

    const handlers = createTestHandlers(calls);

    const event = createEvent(
        OrderEventTypes.Created
    );

    await dispatchOrderEvent(event, handlers);

    assert.deepEqual(calls, [
        {
            type: OrderEventTypes.Created,
            payload: event.payload
        }
    ]);
});

test("dispatches OrderConfirmed to the correct handler", async () => {
    const calls = [];

    const handlers = createTestHandlers(calls);

    const event = createEvent(
        OrderEventTypes.Confirmed
    );

    await dispatchOrderEvent(event, handlers);

    assert.deepEqual(calls, [
        {
            type: OrderEventTypes.Confirmed,
            payload: event.payload
        }
    ]);
});

test("dispatches OrderCancelled to the correct handler", async () => {
    const calls = [];

    const handlers = createTestHandlers(calls);

    const event = createEvent(
        OrderEventTypes.Cancelled
    );

    await dispatchOrderEvent(event, handlers);

    assert.deepEqual(calls, [
        {
            type: OrderEventTypes.Cancelled,
            payload: event.payload
        }
    ]);
});

test("dispatcher propagates asynchronous handler failure", async () => {
    const event = createEvent(
        OrderEventTypes.Created
    );

    const handlers = createTestHandlers([]);

    handlers[OrderEventTypes.Created] =
        async () => {
            throw new Error(
                "Simulated asynchronous failure."
            );
        };

    await assert.rejects(
        () => dispatchOrderEvent(event, handlers),

        /Simulated asynchronous failure/
    );
});

test("dispatcher waits for handler completion", async () => {
    const event = createEvent(
        OrderEventTypes.Created
    );

    let releaseHandler;

    const handlerGate = new Promise(resolve => {
        releaseHandler = resolve;
    });

    const handlers = createTestHandlers([]);

    let completed = false;

    handlers[OrderEventTypes.Created] =
        async () => {
            await handlerGate;
        };

    const dispatchTask =
        dispatchOrderEvent(
            event,
            handlers
        ).then(() => {
            completed = true;
        });

    // Allow already scheduled continuations to run.
    await new Promise(resolve => {
        setImmediate(resolve);
    });

    try {
        assert.equal(completed, false);
    } finally {
        releaseHandler();

        await dispatchTask;
    }

    assert.equal(completed, true);
});