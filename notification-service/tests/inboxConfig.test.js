import test from "node:test";

import assert from "node:assert/strict";

import {
    loadInboxConfig,
    InboxConfigurationError
} from "../dist/config/inboxConfig.js";

test("loads default Inbox configuration", () => {
    assert.deepEqual(loadInboxConfig({}), {
        databasePath: "./data/inbox.db",
        leaseMilliseconds: 60000
    });
});

test("accepts configured database and lease", () => {

    const config = loadInboxConfig({
        INBOX_DB_PATH: "./data/custom.db",
        INBOX_LEASE_SECONDS: "120"
    });

    assert.equal(
        config.databasePath,
        "./data/custom.db"
    );

    assert.equal(
        config.leaseMilliseconds,
        120000
    );
});

test("rejects non-persistent database configuration", () => {

    for (const path of ["", " ", ":memory:"]) {
        assert.throws(
            () => loadInboxConfig({
                INBOX_DB_PATH: path
            }),
            InboxConfigurationError
        );
    }
});

test("rejects invalid lease durations", () => {

    for (const value of [
        "", "0", "29", "3601",
        "-1", "abc", "60.5", "1e2"
    ]) {
        assert.throws(
            () => loadInboxConfig({
                INBOX_LEASE_SECONDS: value
            }),
            InboxConfigurationError
        );
    }
});