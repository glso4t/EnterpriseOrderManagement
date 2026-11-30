import test from "node:test";

import assert from "node:assert/strict";

import {
    loadConfig
} from "../dist/config/env.js";

function createValidEnvironment() {
    return {
        NODE_ENV: "test",

        RABBITMQ_HOST: "localhost",
        RABBITMQ_PORT: "5672",
        RABBITMQ_USERNAME: "test-user",
        RABBITMQ_PASSWORD: "test-password",
        RABBITMQ_VHOST: "/",
        RABBITMQ_QUEUE: "notification-service"
    };
}

test("loadConfig returns valid configuration", () => {
    const env = createValidEnvironment();

    const config = loadConfig(env);

    assert.equal(config.nodeEnv, "test");

    assert.equal(
        config.rabbitMq.host,
        "localhost"
    );

    assert.equal(
        config.rabbitMq.port,
        5672
    );

    assert.equal(
        config.rabbitMq.queueName,
        "notification-service"
    );
});

test("loadConfig converts the port to a number", () => {
    const env = createValidEnvironment();

    const config = loadConfig(env);

    assert.equal(
        typeof config.rabbitMq.port,
        "number"
    );
});

test("loadConfig rejects a missing password", () => {
    const env = createValidEnvironment();

    delete env.RABBITMQ_PASSWORD;

    assert.throws(
        () => loadConfig(env),
        /Missing required environment variable: RABBITMQ_PASSWORD/
    );
});

test("loadConfig rejects an empty queue name", () => {
    const env = createValidEnvironment();

    env.RABBITMQ_QUEUE = " ";

    assert.throws(
        () => loadConfig(env),
        /Missing required environment variable: RABBITMQ_QUEUE/
    );
});

test("loadConfig rejects invalid ports", () => {
    const invalidPorts = [
        "abc",
        "0",
        "-1",
        "65536",
        "5672.5",
        "0x1628",
        "5.672e3"
    ];

    for (const invalidPort of invalidPorts) {
        const env = createValidEnvironment();

        env.RABBITMQ_PORT = invalidPort;

        assert.throws(
            () => loadConfig(env),
            /RABBITMQ_PORT must be an integer/
        );
    }
});

test("loadConfig defaults to development environment", () => {
    const env = createValidEnvironment();

    delete env.NODE_ENV;

    const config = loadConfig(env);

    assert.equal(
        config.nodeEnv,
        "development"
    );
});