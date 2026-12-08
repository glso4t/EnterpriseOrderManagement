import test from "node:test";

import assert from "node:assert/strict";

import {
    decideFailure,
    RETRY_DELAYS_MS
} from "../dist/messaging/retryPolicy.js";

import {
    InboxDeferredError,
    InboxIdentityConflictError,
    InboxRetryableError,
    InboxTerminalError
} from "../dist/inbox/inboxMessage.js";

test("uses exponential retry delay buckets", () => {

    assert.deepEqual(
        RETRY_DELAYS_MS,
        [5000, 10000, 20000, 40000, 80000]
    );
});

test("increments the retry count", () => {

    const error = new InboxRetryableError();

    assert.deepEqual(
        decideFailure(error, undefined),
        {
            action: "Retry",
            retryCount: 1,
            reason: "SMTP_TRANSIENT_FAILURE"
        }
    );

    assert.equal(
        decideFailure(error, 4).retryCount,
        5
    );
});

test("retry limit routes the delivery to DLQ", () => {

    assert.deepEqual(
        decideFailure(
            new InboxRetryableError(),
            5
        ),
        {
            action: "DeadLetter",
            reason: "RETRY_LIMIT_REACHED"
        }
    );
});

test("Busy events receive delayed retries", () => {

    assert.deepEqual(
        decideFailure(
            new InboxDeferredError("Busy"),
            0
        ),
        {
            action: "Retry",
            retryCount: 1,
            reason: "INBOX_BUSY"
        }
    );
});

test("terminal uncertain and conflicting events go to DLQ", () => {

    for (const error of [
        new InboxTerminalError(),
        new InboxDeferredError("Uncertain"),
        new InboxIdentityConflictError("E1")
    ]) {

        assert.equal(
            decideFailure(error, 0).action,
            "DeadLetter"
        );
    }
});

test("rejects malformed counters and stops on unknown errors", () => {

    for (const count of [
        -1,
        1.5,
        "2",
        null,
        Infinity
    ]) {

        assert.equal(
            decideFailure(
                new InboxRetryableError(),
                count
            ).reason,
            "INVALID_RETRY_METADATA"
        );
    }

    assert.deepEqual(
        decideFailure(
            new Error("Database unavailable"),
            0
        ),
        { action: "Stop" }
    );
});