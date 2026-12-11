import test from "node:test";

import assert from "node:assert/strict";

import { fork } from "node:child_process";

import { once } from "node:events";

import {
    mkdtempSync,
    rmSync
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { fileURLToPath } from "node:url";

import {
    openInboxDatabase
} from "../../dist/database/database.js";

import {
    InboxRepository
} from "../../dist/inbox/inboxRepository.js";

import {
    createInboxIdentity
} from "../../dist/inbox/inboxProcessor.js";

import {
    createEvent,
    expireLease
} from "../helpers/inboxFixtures.js";

import {
    withDeadline
} from "../../dist/lifecycle/deadline.js";

async function createWorker(t, path) {

    const worker = fork(

        fileURLToPath(
            new URL("./claimWorker.js", import.meta.url)
        ),

        [path],

        {
            execArgv: [],

            stdio: [
                "ignore",
                "inherit",
                "inherit",
                "ipc"
            ]
        }
    );

    const exited = new Promise(resolve => {

        worker.once("exit", resolve);

        worker.once("error", resolve);
    });

    t.after(async () => {

        if (
            worker.exitCode === null &&
            worker.signalCode === null
        ) {

            worker.kill("SIGKILL");
        }

        await withDeadline(
            exited,
            5000,
            "Worker termination"
        );
    });

    const [ready] = await withDeadline(

        once(worker, "message"),

        10000,

        "Worker startup"
    );

    assert.equal(ready.kind, "Ready");

    return {

        worker,

        exited,

        async claim(identity, markSendStarted = false) {

            const result = once(worker, "message");

            worker.send({

                action: "claim",

                identity,

                markSendStarted
            });

            const [message] = await withDeadline(

                result,

                10000,

                "Worker claim"
            );

            return message;
        }
    };
}

async function withTemporaryDatabase(t, operation) {

    const directory = mkdtempSync(
        join(tmpdir(), "eom-process-test-")
    );

    const path = join(
        directory,
        "inbox.db"
    );

    const database =
        openInboxDatabase(path);

    const repository =
        new InboxRepository(database, 60000);

    const children = [];

    try {

        await operation({

            database,

            repository,

            async startWorker() {

                const child =
                    await createWorker(t, path);

                children.push(child);

                return child;
            }
        });

    } finally {

        for (const child of children) {

            if (
                child.worker.exitCode === null &&
                child.worker.signalCode === null
            ) {

                child.worker.kill("SIGKILL");
            }

            await withDeadline(

                child.exited,

                5000,

                "Worker cleanup"
            );
        }

        database.close();

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

test(
    "concurrent processes acquire only one claim",
    { timeout: 30000 },

    async t => {

        await withTemporaryDatabase(t, async fixture => {

            const identity =
                createInboxIdentity(createEvent());

            const a = await fixture.startWorker();

            const b = await fixture.startWorker();

            const results = await Promise.all([

                a.claim(identity),

                b.claim(identity)
            ]);

            assert.deepEqual(

                results.map(x => x.kind).sort(),

                ["Acquired", "Busy"]
            );

            const row =
                fixture.repository.get(identity.eventId);

            assert.equal(row.AttemptCount, 1);

            assert.equal(row.Status, "Processing");
        });
    }
);

test(
    "crashed worker before send permits safe reclaim",
    { timeout: 30000 },

    async t => {

        await withTemporaryDatabase(t, async fixture => {

            const identity =
                createInboxIdentity(createEvent());

            const child =
                await fixture.startWorker();

            const first =
                await child.claim(identity);

            assert.equal(first.kind, "Acquired");

            child.worker.kill("SIGKILL");

            await child.exited;

            expireLease(
                fixture.database,
                identity.eventId
            );

            const result =
                fixture.repository.tryClaim(identity);

            assert.equal(result.kind, "Acquired");

            assert.equal(

                fixture.repository
                    .get(identity.eventId)
                    .AttemptCount,

                2
            );
        });
    }
);

test(
    "crashed worker after SendStarted becomes Uncertain",
    { timeout: 30000 },

    async t => {

        await withTemporaryDatabase(t, async fixture => {

            const identity =
                createInboxIdentity(createEvent());

            const child =
                await fixture.startWorker();

            const first =
                await child.claim(identity, true);

            assert.equal(first.kind, "Acquired");

            child.worker.kill("SIGKILL");

            await child.exited;

            expireLease(
                fixture.database,
                identity.eventId
            );

            const result =
                fixture.repository.tryClaim(identity);

            assert.equal(result.kind, "Uncertain");

            assert.equal(

                fixture.repository
                    .get(identity.eventId)
                    .Status,

                "Uncertain"
            );
        });
    }
);