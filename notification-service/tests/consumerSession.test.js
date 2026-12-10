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

function createFakeBroker() {

    const calls = [];

    const connection =
        new EventEmitter();

    const channel =
        new EventEmitter();

    const publisher =
        new EventEmitter();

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
        };

    channel.ack = () => {

        calls.push("ack");
    };

    channel.reject = () => {

        calls.push("reject");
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

test("graceful shutdown drains delivery before closing connection", async () => {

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

            broker.calls.push("processing-complete");
        },

        controller.signal,

        ready.resolve
    );

    await ready.promise;

    broker.deliver(
        createDelivery(createEvent())
    );

    await started.promise;

    controller.abort();

    assert.equal(
        broker.calls.includes("connection-close"),
        false
    );

    finish.resolve();

    await session;

    assert.ok(broker.calls.includes("cancel"));

    const completedIndex = broker.calls.indexOf("processing-complete");
    const ackIndex = broker.calls.indexOf("ack");
    const closeIndex = broker.calls.indexOf("connection-close");

    assert.ok(completedIndex !== -1);
    assert.ok(ackIndex > completedIndex);
    assert.equal(closeIndex, broker.calls.length - 1);
});

test("connection loss drains active processing without ACK", async () => {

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

    broker.connection.emit("close");

    finish.resolve();

    await failure;

    assert.deepEqual(
        broker.calls,
        ["processing-complete"]
    );
});