import test from "node:test";

import assert from "node:assert/strict";

import {
    loadConfig
} from "../dist/config/env.js";

import {
    loadSmtpConfig,
    SmtpConfigurationError
} from "../dist/config/smtpConfig.js";

import {
    loadInboxConfig
} from "../dist/config/inboxConfig.js";

import {
    loadLifecycleConfig
} from "../dist/config/lifecycleConfig.js";


function createContainerEnvironment() {
    return {
        NODE_ENV: "production",

        RABBITMQ_HOST: "rabbitmq",
        RABBITMQ_PORT: "5672",
        RABBITMQ_USERNAME: "test-user",
        RABBITMQ_PASSWORD: "test-password",
        RABBITMQ_VHOST: "/",
        RABBITMQ_QUEUE: "notification-service",
        RABBITMQ_PREFETCH: "1",

        SMTP_HOST: "mailpit",
        SMTP_PORT: "1025",
        EMAIL_FROM: "orders@example.test",

        INBOX_DB_PATH: "/data/inbox.db",
        INBOX_LEASE_SECONDS: "60",

        SHUTDOWN_TIMEOUT_SECONDS: "30"
    };
}


test("loads RabbitMQ container configuration", () => {

    const config =
        loadConfig(createContainerEnvironment());

    assert.equal(
        config.nodeEnv,
        "production"
    );

    assert.deepEqual(config.rabbitMq, {
        host: "rabbitmq",
        port: 5672,
        username: "test-user",
        password: "test-password",
        virtualHost: "/",
        queueName: "notification-service",
        prefetch: 1
    });
});


test("accepts the Mailpit Docker service hostname", () => {

    const config =
        loadSmtpConfig(createContainerEnvironment());

    assert.deepEqual(config, {
        host: "mailpit",
        port: 1025,
        from: "orders@example.test"
    });
});


test("rejects hosts outside the Mailpit allowlist", () => {

    const invalidHosts = [
        "",
        "rabbitmq",
        "smtp.gmail.com",
        "mailpit.example.com",
        "mailpit "
    ];

    for (const host of invalidHosts) {

        const env = {
            ...createContainerEnvironment(),

            SMTP_HOST: host
        };

        assert.throws(
            () => loadSmtpConfig(env),
            SmtpConfigurationError
        );
    }
});


test("does not allow production SMTP ports for Mailpit", () => {

    const env = {
        ...createContainerEnvironment(),

        SMTP_PORT: "587"
    };

    assert.throws(
        () => loadSmtpConfig(env),
        SmtpConfigurationError
    );
});


test("accepts an absolute container Inbox database path", () => {

    const config =
        loadInboxConfig(
            createContainerEnvironment()
        );

    assert.deepEqual(config, {
        databasePath: "/data/inbox.db",
        leaseMilliseconds: 60000
    });
});


test("loads container application lifecycle configuration", () => {

    const config =
        loadLifecycleConfig(
            createContainerEnvironment()
        );

    assert.deepEqual(config, {
        shutdownTimeoutMs: 30000
    });
});