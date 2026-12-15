import test from "node:test";

import assert from "node:assert/strict";

import {
    EventEmitter
} from "node:events";

import {
    runConsumerSession
} from "../dist/messaging/consumerSession.js";

import {
    RecoverableSessionError
} from "../dist/lifecycle/recoveryPolicy.js";

import {
    createEvent,
    createDelivery
} from "./helpers/inboxFixtures.js";

import {
    NotificationHealthState
} from "../dist/health/notificationHealthState.js";


function createFakeBroker() {

    const calls = [];

    const connection =
        new EventEmitter();

    const channel =
        new EventEmitter();

    const publisher =
        new EventEmitter();

    // Signals that consumer cancellation
    // has been requested.
    const cancelled = deferred();

    let deliveryCallback;


    channel.checkQueue =
        async () => ({});

    channel.checkExchange =
        async () => ({});

    channel.assertQueue =
        async () => ({});

    channel.assertExchange =
        async () => ({});

    channel.bindQueue =
        async () => ({});

    channel.prefetch =
        async () => ({});


    channel.consume =
        async (queue, callback) => {

            deliveryCallback = callback;

            return {
                consumerTag: "test-consumer"
            };
        };


    channel.cancel =
        async () => {

            calls.push("cancel");

            cancelled.resolve();
        };


    channel.ack = () => {

        calls.push("ack");
    };


    channel.reject = () => {

        calls.push("reject");
    };


    // NEW: Simulate the consumer channel close.
    channel.close =
        async () => {

            calls.push("consumer-channel-close");

            channel.emit("close");
        };


    // NEW: Simulate the transfer channel close.
    publisher.close =
        async () => {

            calls.push("transfer-channel-close");

            publisher.emit("close");
        };


    connection.createChannel =
        async () => channel;


    connection.createConfirmChannel =
        async () => publisher;


    connection.close =
        async () => {

            calls.push("connection-close");

            connection.emit("close");
        };


    return {

        calls,

        connection,

        cancelled: cancelled.promise,

        options: {

            openConnection:
                async () => connection,

            queueName:
                "notification-service",

            prefetch: 1
        },

        deliver(message) {

            deliveryCallback(message);
        }
    };
}


function deferred() {

    let resolve;

    const promise = new Promise(
        done => {

            resolve = done;
        }
    );

    return {
        promise,
        resolve
    };
}


// -------------------------------------------------
// Test 1 - Graceful Shutdown
// -------------------------------------------------

test(
    "graceful shutdown drains delivery before closing connection",

    async () => {

        const broker = createFakeBroker();

        const controller =
            new AbortController();

        const ready = deferred();

        const started = deferred();

        const finish = deferred();


        const session = runConsumerSession(

            broker.options,

            async () => {

                started.resolve();

                await finish.promise;

                broker.calls.push(
                    "processing-complete"
                );
            },

            controller.signal,

            ready.resolve
        );


        await ready.promise;


        broker.deliver(
            createDelivery(createEvent())
        );


        await started.promise;


        // Request graceful shutdown.
        controller.abort();


        // Wait until the consumer has been cancelled.
        await broker.cancelled;


        // The active delivery has not finished.
        // No ACK or resource close is allowed yet.
        assert.deepEqual(
            broker.calls,
            ["cancel"]
        );


        // Allow the active delivery to complete.
        finish.resolve();


        // Wait for the entire shutdown procedure.
        await session;


        // Verify the exact shutdown sequence.
        assert.deepEqual(
            broker.calls,
            [
                "cancel",

                "processing-complete",

                "ack",

                "consumer-channel-close",

                "transfer-channel-close",

                "connection-close"
            ]
        );
    }
);


// -------------------------------------------------
// Test 2 - Unexpected Connection Loss
// -------------------------------------------------

test(
    "connection loss drains active processing without ACK",

    async () => {

        const broker = createFakeBroker();

        const controller =
            new AbortController();

        const ready = deferred();

        const started = deferred();

        const finish = deferred();


        const session = runConsumerSession(

            broker.options,

            async () => {

                started.resolve();

                await finish.promise;

                broker.calls.push(
                    "processing-complete"
                );
            },

            controller.signal,

            ready.resolve
        );


        const failure = assert.rejects(
            session,
            RecoverableSessionError
        );


        await ready.promise;


        broker.deliver(
            createDelivery(createEvent())
        );


        await started.promise;


        // Simulate an unexpected connection loss.
        broker.connection.emit("close");


        // Allow active processing to complete.
        finish.resolve();


        await failure;


        // No ACK and no additional resource
        // close operations should be performed.
        assert.deepEqual(
            broker.calls,
            ["processing-complete"]
        );
    }
);


test("connection loss updates readiness before active delivery finishes", async () => {

    // Arrange
    const broker =
        createFakeBroker();

    const controller =
        new AbortController();

    const health =
        new NotificationHealthState();

    const ready = deferred();

    const started = deferred();

    const finish = deferred();

    let processingCompleted = false;


    const session = runConsumerSession(

        broker.options,

        async () => {

            // Simulate an active delivery.
            started.resolve();

            // Processing remains active until
            // the test explicitly releases it.
            await finish.promise;

            processingCompleted = true;
        },

        controller.signal,

        // onReady callback
        () => {

            health.markReady();

            ready.resolve();
        },

        // onNotReady callback
        () => {

            health.markRecovering();
        }
    );


    // Register the expected failure immediately.
    const failure = assert.rejects(

        session,

        RecoverableSessionError
    );


    try {

        await ready.promise;

        assert.equal(
            health.isReady,
            true
        );


        // Start processing an integration event.
        broker.deliver(
            createDelivery(createEvent())
        );

        await started.promise;


        // Act:
        // Simulate an unexpected RabbitMQ connection loss.
        broker.connection.emit("close");


        // Allow the lifecycle Promise callback to execute.
        await Promise.resolve();


        // Assert:
        // Readiness must become false immediately,
        // even though delivery processing has not finished.
        assert.equal(
            health.currentState,
            "recovering"
        );

        assert.equal(
            health.isReady,
            false
        );

        assert.equal(
            processingCompleted,
            false
        );


    } finally {

        // Always release the active task,
        // even when an assertion fails.
        finish.resolve();

        await failure;
    }


    assert.equal(
        processingCompleted,
        true
    );

    assert.equal(
        health.isReady,
        false
    );
});
