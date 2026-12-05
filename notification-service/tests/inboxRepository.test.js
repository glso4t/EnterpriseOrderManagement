import test from "node:test";

import assert from "node:assert/strict";

import {
    mkdtempSync,
    rmSync
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
    createEvent,
    createTestRepository,
    expireLease
} from "./helpers/inboxFixtures.js";

import {
    createInboxIdentity
} from "../dist/inbox/inboxProcessor.js";

import {
    InboxRepository
} from "../dist/inbox/inboxRepository.js";

import {
    openInboxDatabase
} from "../dist/database/database.js";

import {
    InboxOwnershipError,
    InboxIdentityConflictError
} from "../dist/inbox/inboxMessage.js";

// Test 1
test("claims a new event", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const result =
        repository.tryClaim(identity);

    assert.equal(result.kind, "Acquired");

    const row = repository.get(identity.eventId);

    assert.equal(row.Status, "Processing");
    assert.equal(row.AttemptCount, 1);

    assert.equal(
        row.LockToken,
        result.claim.lockToken
    );

    assert.equal(row.SendStartedOnUtc, null);
});

// Test 2
test("returns Busy for an active claim", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    repository.tryClaim(identity);

    const second =
        repository.tryClaim(identity);

    assert.equal(second.kind, "Busy");

    assert.equal(
        repository.get(identity.eventId).AttemptCount,
        1
    );
});

// Test 3
test("recognizes a completed event", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    repository.markSendStarted(claim);
    repository.markCompleted(claim);

    assert.equal(
        repository.tryClaim(identity).kind,
        "Completed"
    );

    const row = repository.get(identity.eventId);

    assert.equal(row.Status, "Completed");
    assert.equal(row.LockToken, null);
    assert.equal(row.LockedUntilUtc, null);
    assert.notEqual(row.CompletedOnUtc, null);
    assert.equal(row.AttemptCount, 1);
});

// Test 4
test("reclaims expired ownership before send starts", (t) => {

    const { database, repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const first =
        repository.tryClaim(identity);

    expireLease(database, identity.eventId);

    const second =
        repository.tryClaim(identity);

    assert.equal(second.kind, "Acquired");

    assert.notEqual(
        first.claim.lockToken,
        second.claim.lockToken
    );

    assert.equal(
        repository.get(identity.eventId).AttemptCount,
        2
    );

    assert.throws(
        () => repository.markSendStarted(first.claim),
        InboxOwnershipError
    );
});

// Test 5
test("expired lease after send started becomes Uncertain", (t) => {

    const { database, repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    repository.markSendStarted(claim);

    expireLease(database, identity.eventId);

    const result =
        repository.tryClaim(identity);

    assert.equal(result.kind, "Uncertain");

    const row = repository.get(identity.eventId);

    assert.equal(row.Status, "Uncertain");
    assert.equal(row.LockToken, null);
    assert.notEqual(row.SendStartedOnUtc, null);
});

// Test 6
test("rejects updates from the wrong owner", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    repository.markSendStarted(claim);

    assert.throws(
        () => repository.markCompleted({
            ...claim,
            lockToken: "wrong-token"
        }),
        InboxOwnershipError
    );

    assert.equal(
        repository.get(identity.eventId).Status,
        "Processing"
    );
});

// Test 7
test("rejects completion using an expired claim", (t) => {

    const { database, repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    repository.markSendStarted(claim);

    expireLease(database, identity.eventId);

    assert.throws(
        () => repository.markCompleted(claim),
        InboxOwnershipError
    );
});

// Test 8
test("rejects completion before send started", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    assert.throws(
        () => repository.markCompleted(claim),
        InboxOwnershipError
    );
});

// Test 9
test("known pre-send failure can be reclaimed", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    repository.markFailedBeforeSend(claim);

    assert.equal(
        repository.get(identity.eventId).Status,
        "Failed"
    );

    assert.equal(
        repository.tryClaim(identity).kind,
        "Acquired"
    );

    assert.equal(
        repository.get(identity.eventId).AttemptCount,
        2
    );
});

// Test 10
test("Uncertain events cannot be automatically reclaimed", (t) => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    repository.markSendStarted(claim);
    repository.markUncertain(claim);

    assert.equal(
        repository.tryClaim(identity).kind,
        "Uncertain"
    );
});

// Test 11
test("rejects different payloads using the same EventId", (t) => {

    const { repository } =
        createTestRepository(t);

    const event = createEvent();

    const first = createInboxIdentity(event);

    repository.tryClaim(first);

    event.payload.totalAmount = 999;

    const second = createInboxIdentity(event);

    assert.throws(
        () => repository.tryClaim(second),
        InboxIdentityConflictError
    );

    assert.equal(
        repository.get(first.eventId).PayloadHash,
        first.payloadHash
    );
});

// Test 12
test("database constraints reject invalid ownership", (t) => {

    const { database, repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    repository.tryClaim(identity);

    assert.throws(() => {
        database.prepare(`
            UPDATE InboxMessages
            SET LockToken = NULL
            WHERE EventId = ?
        `).run(identity.eventId);
    });

    assert.equal(
        repository.get(identity.eventId).Status,
        "Processing"
    );
});

// Test 13
test("completed state survives database reopen", () => {

    const directory = mkdtempSync(
        join(tmpdir(), "eom-inbox-")
    );

    const path = join(directory, "inbox.db");

    const identity =
        createInboxIdentity(createEvent());

    let database;

    try {
        database = openInboxDatabase(path);

        let repository =
            new InboxRepository(database, 60000);

        const { claim } =
            repository.tryClaim(identity);

        repository.markSendStarted(claim);
        repository.markCompleted(claim);

        database.close();
        database = undefined;

        database = openInboxDatabase(path);

        repository =
            new InboxRepository(database, 60000);

        assert.equal(
            repository.tryClaim(identity).kind,
            "Completed"
        );

    } finally {
        database?.close();

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
});

// Test 14
test("separate connections share processing ownership", () => {

    const directory = mkdtempSync(
        join(tmpdir(), "eom-ownership-")
    );

    const path = join(directory, "inbox.db");

    let databaseA;
    let databaseB;

    try {
        databaseA = openInboxDatabase(path);
        databaseB = openInboxDatabase(path);

        const repositoryA =
            new InboxRepository(databaseA, 60000);

        const repositoryB =
            new InboxRepository(databaseB, 60000);

        const identity =
            createInboxIdentity(createEvent());

        const first =
            repositoryA.tryClaim(identity);

        const second =
            repositoryB.tryClaim(identity);

        assert.equal(first.kind, "Acquired");
        assert.equal(second.kind, "Busy");

        repositoryA.markSendStarted(first.claim);
        repositoryA.markCompleted(first.claim);

        assert.equal(
            repositoryB.tryClaim(identity).kind,
            "Completed"
        );

    } finally {
        databaseB?.close();
        databaseA?.close();

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
});