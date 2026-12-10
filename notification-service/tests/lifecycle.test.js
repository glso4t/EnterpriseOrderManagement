import test from "node:test";

import assert from "node:assert/strict";

import {
    loadLifecycleConfig
} from "../dist/config/lifecycleConfig.js";

import {
    withDeadline,
    DeadlineExceededError
} from "../dist/lifecycle/deadline.js";

import {
    calculateRecoveryDelay,
    isRecoverableFailure,
    RecoverableSessionError,
    UnsafeCleanupError
} from "../dist/lifecycle/recoveryPolicy.js";

test("loads the default shutdown timeout", () => {

    assert.deepEqual(
        loadLifecycleConfig({}),

        {
            shutdownTimeoutMs: 30000
        }
    );
});

test("validates configured shutdown timeout", () => {

    assert.equal(

        loadLifecycleConfig({
            SHUTDOWN_TIMEOUT_SECONDS: "60"
        }).shutdownTimeoutMs,

        60000
    );

    for (const value of [
        "", "9", "301", "-1",
        "abc", "1.5", "1e2"
    ]) {

        assert.throws(
            () => loadLifecycleConfig({

                SHUTDOWN_TIMEOUT_SECONDS: value
            })
        );
    }
});

test("recovery delay grows exponentially and is capped", () => {

    const delays = [];

    for (let attempt = 1; attempt <= 7; attempt++) {

        delays.push(
            calculateRecoveryDelay(
                attempt,
                () => 0.5
            )
        );
    }

    assert.deepEqual(delays, [

        1000,
        2000,
        4000,
        8000,
        16000,
        30000,
        30000
    ]);
});

test("recovery jitter stays inside the expected range", () => {

    assert.equal(
        calculateRecoveryDelay(1, () => 0),
        800
    );

    assert.equal(
        calculateRecoveryDelay(1, () => 0.999),
        1200
    );

    assert.equal(
        calculateRecoveryDelay(10, () => 0.999),
        30000
    );
});

test("classifies known transport failures as recoverable", () => {

    for (const code of [
        "ECONNREFUSED",
        "ECONNRESET",
        "ETIMEDOUT",
        404
    ]) {

        assert.equal(
            isRecoverableFailure({ code }),
            true
        );
    }

    assert.equal(

        isRecoverableFailure(
            new RecoverableSessionError("Disconnected")
        ),

        true
    );
});

test("does not recover fatal or unknown errors", () => {

    for (const error of [

        { code: 403 },

        { code: 406 },

        new UnsafeCleanupError(),

        new Error("Unexpected programming failure")

    ]) {

        assert.equal(
            isRecoverableFailure(error),
            false
        );
    }
});

test("deadline returns the original operation result", async () => {

    const result = await withDeadline(

        Promise.resolve(42),

        1000,

        "Test operation"
    );

    assert.equal(result, 42);
});

test("deadline rejection does not cancel the underlying task", async () => {

    let completed = false;

    let finish;

    const operation = new Promise(resolve => {

        finish = () => {

            completed = true;

            resolve();
        };
    });

    await assert.rejects(

        () => withDeadline(
            operation,
            20,
            "Pending operation"
        ),

        DeadlineExceededError
    );

    assert.equal(completed, false);

    finish();

    await operation;

    assert.equal(completed, true);
});