import test from "node:test";

import assert from "node:assert/strict";

import {
    loadSmtpConfig,
    SmtpConfigurationError
} from "../dist/config/smtpConfig.js";

test("loads default local SMTP configuration", () => {
    const config = loadSmtpConfig({});

    assert.deepEqual(config, {
        host: "127.0.0.1",
        port: 1025,
        from: "orders@example.test"
    });
});

test("accepts explicit local SMTP configuration", () => {
    const config = loadSmtpConfig({
        SMTP_HOST: "localhost",
        SMTP_PORT: "1025",
        EMAIL_FROM: "notifications@example.test"
    });

    assert.equal(config.host, "localhost");

    assert.equal(config.port, 1025);

    assert.equal(
        config.from,
        "notifications@example.test"
    );
});

test("rejects remote SMTP hosts", () => {
    assert.throws(
        () => loadSmtpConfig({
            SMTP_HOST: "smtp.example.com"
        }),

        SmtpConfigurationError
    );
});

test("rejects invalid or non-Mailpit SMTP ports", () => {
    const invalidPorts = [
        "",
        "abc",
        "0",
        "25",
        "465",
        "587",
        "65536",
        "1025.5"
    ];

    for (const port of invalidPorts) {
        assert.throws(
            () => loadSmtpConfig({
                SMTP_PORT: port
            }),

            SmtpConfigurationError
        );
    }
});

test("rejects invalid sender addresses", () => {
    const invalidSenders = [
        "",
        "invalid-email",
        "orders@example.test\nBcc: other@example.test"
    ];

    for (const sender of invalidSenders) {
        assert.throws(
            () => loadSmtpConfig({
                EMAIL_FROM: sender
            }),

            SmtpConfigurationError
        );
    }
});