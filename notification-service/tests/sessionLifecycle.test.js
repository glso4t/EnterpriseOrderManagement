import test from "node:test";

import assert from "node:assert/strict";

import {
    SessionLifecycle
} from "../dist/messaging/sessionLifecycle.js";

test("graceful shutdown stops admission but allows settlement", () => {

    const lifecycle =
        new SessionLifecycle();

    lifecycle.requestShutdown();

    assert.equal(
        lifecycle.isAccepting,
        false
    );

    assert.equal(
        lifecycle.canSettle(),
        true
    );

    const accepted = lifecycle.start(
        async () => {

            assert.fail(
                "New work must not start"
            );
        }
    );

    assert.equal(accepted, false);
});

test("connection failure disables admission and settlement", () => {

    const lifecycle =
        new SessionLifecycle();

    lifecycle.fail(
        new Error("Connection lost")
    );

    assert.equal(
        lifecycle.isAccepting,
        false
    );

    assert.equal(
        lifecycle.canSettle(),
        false
    );

    assert.equal(
        lifecycle.hasFailed,
        true
    );
});

test("drain waits for active work", async () => {

    const lifecycle =
        new SessionLifecycle();

    let finish;

    let drained = false;

    const pending = new Promise(resolve => {

        finish = resolve;
    });

    lifecycle.start(
        async () => {

            await pending;
        }
    );

    const draining =
        lifecycle.drain().then(() => {

            drained = true;
        });

    await Promise.resolve();

    assert.equal(drained, false);

    assert.equal(
        lifecycle.activeCount,
        1
    );

    finish();

    await draining;

    assert.equal(drained, true);

    assert.equal(
        lifecycle.activeCount,
        0
    );
});

test("delivery failures stop the session", async () => {

    const lifecycle =
        new SessionLifecycle();

    lifecycle.start(
        async () => {

            throw new Error(
                "Database unavailable"
            );
        }
    );

    await lifecycle.stopped;

    await lifecycle.drain();

    assert.equal(
        lifecycle.hasFailed,
        true
    );

    assert.equal(
        lifecycle.canSettle(),
        false
    );

    assert.equal(
        lifecycle.activeCount,
        0
    );
});

test("successful in-flight work may settle during graceful shutdown", async () => {

    const lifecycle =
        new SessionLifecycle();

    let finish;

    let acknowledgments = 0;

    const pending = new Promise(resolve => {

        finish = resolve;
    });

    lifecycle.start(
        async () => {

            await pending;

            if (lifecycle.canSettle()) {

                acknowledgments++;
            }
        }
    );

    const draining = lifecycle.drain();

    finish();

    await draining;

    assert.equal(acknowledgments, 1);
});

test("connection loss prevents late settlement", async () => {

    const lifecycle =
        new SessionLifecycle();

    let finish;

    let acknowledgments = 0;

    const pending = new Promise(resolve => {

        finish = resolve;
    });

    lifecycle.start(
        async () => {

            await pending;

            if (lifecycle.canSettle()) {

                acknowledgments++;
            }
        }
    );

    lifecycle.fail(
        new Error("Connection lost")
    );

    finish();

    await lifecycle.drain();

    assert.equal(acknowledgments, 0);
});