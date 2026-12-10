import test from "node:test";

import assert from "node:assert/strict";

import {
    EventEmitter
} from "node:events";

import {
    installShutdownHandlers
} from "../dist/lifecycle/shutdown.js";

function createHost() {

    const emitter =
        new EventEmitter();

    const exitCodes = [];

    const host = {

        on: (signal, listener) => {

            emitter.on(signal, listener);
        },

        removeListener: (signal, listener) => {

            emitter.removeListener(
                signal,
                listener
            );
        },

        forceExit: code => {

            exitCodes.push(code);
        }
    };

    return {
        emitter,
        host,
        exitCodes
    };
}

test("SIGINT requests cooperative shutdown", t => {

    const { emitter, host, exitCodes } =
        createHost();

    const shutdown =
        installShutdownHandlers(
            1000,
            host
        );

    t.after(() => shutdown.dispose());

    emitter.emit("SIGINT");

    assert.equal(
        shutdown.signal.aborted,
        true
    );

    assert.deepEqual(exitCodes, []);
});

test("SIGTERM requests cooperative shutdown", t => {

    const { emitter, host } =
        createHost();

    const shutdown =
        installShutdownHandlers(
            1000,
            host
        );

    t.after(() => shutdown.dispose());

    emitter.emit("SIGTERM");

    assert.equal(
        shutdown.signal.aborted,
        true
    );
});

test("second shutdown signal forces exit", t => {

    const { emitter, host, exitCodes } =
        createHost();

    const shutdown =
        installShutdownHandlers(
            1000,
            host
        );

    t.after(() => shutdown.dispose());

    emitter.emit("SIGINT");

    emitter.emit("SIGINT");

    assert.deepEqual(exitCodes, [1]);
});

test("dispose removes signal listeners", () => {

    const { emitter, host } =
        createHost();

    const shutdown =
        installShutdownHandlers(
            1000,
            host
        );

    shutdown.dispose();

    assert.equal(
        emitter.listenerCount("SIGINT"),
        0
    );

    assert.equal(
        emitter.listenerCount("SIGTERM"),
        0
    );
});