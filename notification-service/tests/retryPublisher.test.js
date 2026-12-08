import test from "node:test";

import assert from "node:assert/strict";

import {
    EventEmitter
} from "node:events";

import {
    buildTransfer,
    publishConfirmed
} from "../dist/messaging/retryPublisher.js";

import {
    createEvent,
    createDelivery
} from "./helpers/inboxFixtures.js";

function createConfirmChannel(
    behavior
) {

    const channel = new EventEmitter();

    channel.publish = (
        exchange,
        routingKey,
        body,
        options,
        callback
    ) => {

        behavior({
            exchange,
            routingKey,
            body,
            options,
            callback,
            channel
        });

        return true;
    };

    return channel;
}

function createTransfer() {

    const message = createDelivery(
        createEvent()
    );

    return buildTransfer(
        message,
        {
            action: "Retry",
            retryCount: 2,
            reason: "SMTP_TRANSIENT_FAILURE"
        }
    );
}

test("retry transfer preserves event identity and routing key", () => {

    const event = createEvent();

    const message =
        createDelivery(event);

    const transfer = buildTransfer(
        message,
        {
            action: "Retry",
            retryCount: 2,
            reason: "SMTP_TRANSIENT_FAILURE"
        }
    );

    assert.equal(
        transfer.exchange,
        "notification-service.retry.2.exchange"
    );

    assert.equal(
        transfer.routingKey,
        event.type
    );

    assert.equal(
        transfer.options.messageId,
        event.payload.eventId
    );

    assert.equal(
        transfer.options.headers[
            "x-notification-retry-count"
        ],
        2
    );

    assert.deepEqual(
        transfer.body,
        message.content
    );
});

test("successful broker confirmation completes publication", async () => {

    const channel = createConfirmChannel(
        ({ callback }) => callback(null)
    );

    await publishConfirmed(
        channel,
        createTransfer()
    );

    assert.equal(
        channel.listenerCount("return"),
        0
    );
});

test("negative broker confirmation rejects publication", async () => {

    const channel = createConfirmChannel(
        ({ callback }) => {
            callback(new Error("NACK"));
        }
    );

    await assert.rejects(
        () => publishConfirmed(
            channel,
            createTransfer()
        ),
        /Broker rejected/
    );
});

test("mandatory return prevents success even with positive confirm", async () => {

    const channel = createConfirmChannel(
        ({ channel, options, callback }) => {

            channel.emit("return", {
                properties: {
                    headers: options.headers
                }
            });

            callback(null);
        }
    );

    await assert.rejects(
        () => publishConfirmed(
            channel,
            createTransfer()
        ),
        /unroutable/
    );
});

test("missing confirmation times out", async () => {

    const channel =
        createConfirmChannel(() => {});

    await assert.rejects(
        () => publishConfirmed(
            channel,
            createTransfer(),
            20
        ),
        /timed out/
    );
});