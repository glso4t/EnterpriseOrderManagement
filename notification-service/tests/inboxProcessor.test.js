import test from "node:test";

import assert from "node:assert/strict";

import {
    createEvent,
    createTestRepository,
    expireLease
} from "./helpers/inboxFixtures.js";

import {
    InboxProcessor,
    createInboxIdentity
} from "../dist/inbox/inboxProcessor.js";

import {
    InboxDeferredError,
    InboxIdentityConflictError,
    InboxOwnershipError
} from "../dist/inbox/inboxMessage.js";

import {
    SmtpFailureError
} from "../dist/email/smtpFailure.js";

import {
    InboxRetryableError,
    InboxTerminalError
} from "../dist/inbox/inboxMessage.js";

import {
    MAX_INBOX_ATTEMPTS
} from "../dist/inbox/inboxRepository.js";

// Test 1
test("processes a new event and records completion", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls++;

            const row =
                repository.get(event.payload.eventId);

            assert.equal(row.Status, "Processing");

            assert.notEqual(
                row.SendStartedOnUtc,
                null
            );
        }
    );

    await processor.process(event);

    assert.equal(calls, 1);

    assert.equal(
        repository.get(event.payload.eventId).Status,
        "Completed"
    );
});

// Test 2
test("duplicate completed events do not dispatch again", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,
        async () => { calls++; }
    );

    await processor.process(event);
    await processor.process(event);
    await processor.process(event);

    assert.equal(calls, 1);
});

// Test 3
test("Busy events do not dispatch", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    repository.tryClaim(
        createInboxIdentity(event)
    );

    let calls = 0;

    const processor = new InboxProcessor(
        repository,
        async () => { calls++; }
    );

    await assert.rejects(
        () => processor.process(event),
        error =>
            error instanceof InboxDeferredError &&
            error.reason === "Busy"
    );

    assert.equal(calls, 0);
});

// Test 4
test("dispatch failure becomes Uncertain", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const processor = new InboxProcessor(
        repository,

        async () => {
            throw new Error("SMTP failure");
        }
    );

    await assert.rejects(
        () => processor.process(event),

        error =>
            error instanceof InboxDeferredError &&
            error.reason === "Uncertain"
    );

    assert.equal(
        repository.get(event.payload.eventId).Status,
        "Uncertain"
    );
});

// Test 5
test("Uncertain events do not dispatch again", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,

        async () => {
            calls++;
            throw new Error("Unknown result");
        }
    );

    await assert.rejects(
        () => processor.process(event)
    );

    await assert.rejects(
        () => processor.process(event),
        error =>
            error instanceof InboxDeferredError &&
            error.reason === "Uncertain"
    );

    assert.equal(calls, 1);
});

// Test 6
test("conflicting payload does not dispatch again", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,
        async () => { calls++; }
    );

    await processor.process(event);

    event.payload.totalAmount = 500;

    await assert.rejects(
        () => processor.process(event),
        InboxIdentityConflictError
    );

    assert.equal(calls, 1);
});

// Test 7
test("expired ownership prevents completion after dispatch", async (t) => {

    const { database, repository } =
        createTestRepository(t);

    const event = createEvent();

    const processor = new InboxProcessor(
        repository,

        async () => {
            expireLease(
                database,
                event.payload.eventId
            );
        }
    );

    await assert.rejects(
        () => processor.process(event),
        InboxOwnershipError
    );

    assert.equal(
        repository.tryClaim(
            createInboxIdentity(event)
        ).kind,
        "Uncertain"
    );
});

// Test 8
test("identity hash ignores original JSON property order", () => {

    const event = createEvent();

    const reordered = {
        type: event.type,

        payload: {
            ...event.payload,

            customer: {
                email: event.payload.customer.email,
                name: event.payload.customer.name
            }
        }
    };

    assert.equal(
        createInboxIdentity(event).payloadHash,
        createInboxIdentity(reordered).payloadHash
    );
});

test("known transient SMTP failure can be retried", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,

        async () => {

            calls++;

            if (calls === 1) {
                throw new SmtpFailureError(
                    "Transient"
                );
            }
        }
    );

    await assert.rejects(
        () => processor.process(event),
        InboxRetryableError
    );

    let row = repository.get(
        event.payload.eventId
    );

    assert.equal(row.Status, "Failed");

    assert.equal(
        row.SendStartedOnUtc,
        null
    );

    await processor.process(event);

    row = repository.get(
        event.payload.eventId
    );

    assert.equal(row.Status, "Completed");

    assert.equal(row.AttemptCount, 2);

    assert.equal(calls, 2);
});

test("permanent SMTP failure prevents later automatic processing", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,

        async () => {

            calls++;

            throw new SmtpFailureError(
                "Permanent"
            );
        }
    );

    await assert.rejects(
        () => processor.process(event),
        InboxTerminalError
    );

    await assert.rejects(
        () => processor.process(event),
        InboxTerminalError
    );

    assert.equal(calls, 1);

    assert.equal(
        repository.get(
            event.payload.eventId
        ).LastErrorCode,
        "SMTP_PERMANENT_FAILURE"
    );
});

test("persistent attempt limit survives independent deliveries", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,

        async () => {

            calls++;

            throw new SmtpFailureError(
                "Transient"
            );
        }
    );

    for (
        let attempt = 1;
        attempt <= MAX_INBOX_ATTEMPTS;
        attempt++
    ) {

        await assert.rejects(
            () => processor.process(event),

            attempt === MAX_INBOX_ATTEMPTS
                ? InboxTerminalError
                : InboxRetryableError
        );
    }

    await assert.rejects(
        () => processor.process(event),
        InboxTerminalError
    );

    const row = repository.get(
        event.payload.eventId
    );

    assert.equal(
        calls,
        MAX_INBOX_ATTEMPTS
    );

    assert.equal(
        row.LastErrorCode,
        "RETRY_EXHAUSTED"
    );
});

test("uncertain SMTP outcome cannot be retried automatically", async (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    let calls = 0;

    const processor = new InboxProcessor(
        repository,

        async () => {

            calls++;

            throw new SmtpFailureError(
                "Uncertain"
            );
        }
    );

    for (let attempt = 0; attempt < 2; attempt++) {

        await assert.rejects(
            () => processor.process(event),

            error =>
                error instanceof InboxDeferredError &&
                error.reason === "Uncertain"
        );
    }

    assert.equal(calls, 1);

    assert.equal(
        repository.get(
            event.payload.eventId
        ).Status,
        "Uncertain"
    );
});