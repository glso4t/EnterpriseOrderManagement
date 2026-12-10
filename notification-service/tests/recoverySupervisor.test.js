import test from "node:test";

import assert from "node:assert/strict";

import {
    runWithRecovery
} from "../dist/lifecycle/recoverySupervisor.js";

import {
    RecoverableSessionError,
    UnsafeCleanupError
} from "../dist/lifecycle/recoveryPolicy.js";

test("reconnects after recoverable session failure", async () => {

    const controller =
        new AbortController();

    let sessions = 0;

    const delays = [];

    await runWithRecovery(

        async (signal, onReady) => {

            sessions++;

            onReady();

            if (sessions < 3) {

                throw new RecoverableSessionError(
                    "Connection lost"
                );
            }

            controller.abort();
        },

        controller.signal,

        {
            random: () => 0.5,

            wait: async delay => {

                delays.push(delay);
            }
        }
    );

    assert.equal(sessions, 3);

    assert.deepEqual(
        delays,
        [1000, 2000]
    );
});

test("stable sessions reset the reconnect counter", async () => {

    const controller =
        new AbortController();

    let sessions = 0;

    let clock = 0;

    const delays = [];

    await runWithRecovery(

        async (signal, onReady) => {

            sessions++;

            onReady();

            if (sessions === 2) {

                clock += 30000;
            }

            if (sessions === 3) {

                controller.abort();

                return;
            }

            throw new RecoverableSessionError(
                "Session lost"
            );
        },

        controller.signal,

        {
            now: () => clock,

            random: () => 0.5,

            wait: async delay => {

                delays.push(delay);
            }
        }
    );

    assert.deepEqual(
        delays,
        [1000, 1000]
    );
});

test("shutdown during backoff prevents another session", async () => {

    const controller =
        new AbortController();

    let sessions = 0;

    await runWithRecovery(

        async () => {

            sessions++;

            throw new RecoverableSessionError(
                "Broker unavailable"
            );
        },

        controller.signal,

        {
            wait: async () => {

                controller.abort();
            }
        }
    );

    assert.equal(sessions, 1);
});

test("fatal cleanup failure never starts another session", async () => {

    const controller =
        new AbortController();

    let sessions = 0;

    let waits = 0;

    await assert.rejects(

        () => runWithRecovery(

            async () => {

                sessions++;

                throw new UnsafeCleanupError();
            },

            controller.signal,

            {
                wait: async () => {

                    waits++;
                }
            }
        ),

        UnsafeCleanupError
    );

    assert.equal(sessions, 1);

    assert.equal(waits, 0);
});

test("an already aborted supervisor does not start", async () => {

    const controller =
        new AbortController();

    controller.abort();

    await runWithRecovery(

        async () => {

            assert.fail(
                "Session must not start"
            );
        },

        controller.signal
    );
});

test("recovery waits until the previous session finishes", async () => {

    const controller =
        new AbortController();

    let sessions = 0;

    let activeSessions = 0;

    let maxActiveSessions = 0;

    let finishCleanup;

    const cleanup = new Promise(resolve => {

        finishCleanup = resolve;
    });

    const running = runWithRecovery(

        async () => {

            sessions++;

            activeSessions++;

            maxActiveSessions = Math.max(
                maxActiveSessions,
                activeSessions
            );

            try {

                if (sessions === 1) {

                    await cleanup;

                    throw new RecoverableSessionError(
                        "Session failed"
                    );
                }

                controller.abort();

            } finally {

                activeSessions--;
            }
        },

        controller.signal,

        {
            wait: async () => {}
        }
    );

    assert.equal(sessions, 1);

    finishCleanup();

    await running;

    assert.equal(sessions, 2);

    assert.equal(maxActiveSessions, 1);
});