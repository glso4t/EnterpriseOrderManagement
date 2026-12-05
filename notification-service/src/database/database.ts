import { DatabaseSync } from "node:sqlite";

import { mkdirSync } from "node:fs";

import {
    dirname,
    resolve
} from "node:path";

import { inboxSchema } from "./schema.js";

export function openInboxDatabase(
    databasePath: string
): DatabaseSync {

    const path = databasePath === ":memory:"
        ? databasePath
        : resolve(databasePath);

    if (path !== ":memory:") {
        mkdirSync(dirname(path), {
            recursive: true
        });
    }

    const database = new DatabaseSync(path);

    try {
        database.exec(`
            PRAGMA busy_timeout = 1000;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA foreign_keys = ON;
        `);

        database.exec(inboxSchema);

        return database;

    } catch (error) {
        database.close();

        throw error;
    }
}