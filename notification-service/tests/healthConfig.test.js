import test from "node:test";

import assert from "node:assert/strict";

import {
    loadHealthConfig
} from "../dist/config/healthConfig.js";


test("health configuration uses the default port", () => {

    const config =
        loadHealthConfig({});

    assert.equal(
        config.port,
        3001
    );
});


test("health configuration accepts a custom port", () => {

    const config =
        loadHealthConfig({
            HEALTH_PORT: "4001"
        });

    assert.equal(
        config.port,
        4001
    );
});


test("health configuration accepts valid port boundaries", () => {

    assert.equal(
        loadHealthConfig({
            HEALTH_PORT: "1"
        }).port,
        1
    );

    assert.equal(
        loadHealthConfig({
            HEALTH_PORT: "65535"
        }).port,
        65535
    );
});


test("health configuration rejects invalid ports", () => {

    const invalidPorts = [
        "",
        "0",
        "-1",
        "65536",
        "3001.5",
        "abc",
        " 3001 ",
        "1e3"
    ];

    for (const port of invalidPorts) {

        assert.throws(

            () => loadHealthConfig({
                HEALTH_PORT: port
            }),

            /HEALTH_PORT must be between 1 and 65535/
        );
    }
});