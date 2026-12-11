import test from "node:test";

import assert from "node:assert/strict";

import {
    setTimeout as sleep
} from "node:timers/promises";

import {
    createEvent,
    createTestRepository,
    expireLease
} from "./helpers/inboxFixtures.js";

import {
    createInboxIdentity
} from "../dist/inbox/inboxProcessor.js";

import {
    InboxOwnershipError
} from "../dist/inbox/inboxMessage.js";

import {
    startLeaseHeartbeat
} from "../dist/inbox/leaseHeartbeat.js";

import {
    SessionLifecycle
} from "../dist/messaging/sessionLifecycle.js";

import {
    RecoverableSessionError
} from "../dist/lifecycle/recoveryPolicy.js";

test("renewal extends a valid owned lease", t => {

    const { database, repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    // Shorten the existing lease without expiring it.
    database.prepare(`
        UPDATE InboxMessages
        SET LockedUntilUtc =
            CAST(unixepoch('subsec') * 1000 AS INTEGER)
            + 10000
        WHERE EventId = ?
    `).run(identity.eventId);

    const before =
        repository.get(identity.eventId);

    repository.renewLease(claim);

    const after =
        repository.get(identity.eventId);

    assert.ok(
        after.LockedUntilUtc >
        before.LockedUntilUtc
    );

    assert.equal(
        after.LockToken,
        before.LockToken
    );

    assert.equal(after.AttemptCount, 1);
});

test("renewal rejects a wrong lock token", t => {

    const { repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    assert.throws(

        () => repository.renewLease({

            ...claim,

            lockToken: "wrong-token"
        }),

        InboxOwnershipError
    );
});

test("renewal cannot revive an expired lease", t => {

    const { database, repository } =
        createTestRepository(t);

    const identity =
        createInboxIdentity(createEvent());

    const { claim } =
        repository.tryClaim(identity);

    expireLease(database, identity.eventId);

    assert.throws(

        () => repository.renewLease(claim),

        InboxOwnershipError
    );
});

test("heartbeat renews until stopped", async t => {

    let renewals = 0;

    const heartbeat = startLeaseHeartbeat(

        () => { renewals++; },

        10
    );

    t.after(() => heartbeat.stop());

    // Wait for actual execution, not an exact tick count.
    const deadline = Date.now() + 2000;

    while (
        renewals === 0 &&
        Date.now() < deadline
    ) {

        await sleep(10);
    }

    assert.ok(renewals > 0);

    heartbeat.stop();

    const count = renewals;

    await sleep(40);

    assert.equal(renewals, count);

    assert.doesNotThrow(
        () => heartbeat.check()
    );
});

test("heartbeat records renewal failures", async t => {

    const expected =
        new Error("Database unavailable");

    let attempted = false;

    const heartbeat = startLeaseHeartbeat(

        () => {

            attempted = true;

            throw expected;
        },

        10
    );

    t.after(() => heartbeat.stop());

    const deadline = Date.now() + 2000;

    while (
        !attempted &&
        Date.now() < deadline
    ) {

        await sleep(10);
    }

    assert.ok(attempted);

    assert.throws(

        () => heartbeat.check(),

        error => error === expected
    );
});

test("fatal failure overrides earlier recoverable failure", () => {

    const lifecycle = new SessionLifecycle();

    const fatal =
        new Error("Unexpected database failure");

    lifecycle.fail(
        new RecoverableSessionError("Disconnected")
    );

    lifecycle.fail(fatal);

    assert.equal(lifecycle.error, fatal);

    assert.equal(lifecycle.canSettle(), false);
});

test("recoverable failure cannot override fatal failure", () => {

    const lifecycle = new SessionLifecycle();

    const fatal =
        new Error("Programming failure");

    lifecycle.fail(fatal);

    lifecycle.fail(
        new RecoverableSessionError("Disconnected")
    );

    assert.equal(lifecycle.error, fatal);
});