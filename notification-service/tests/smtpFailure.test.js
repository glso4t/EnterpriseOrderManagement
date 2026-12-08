import test from "node:test";

import assert from "node:assert/strict";

import {
    classifySmtpFailure
} from "../dist/email/smtpFailure.js";

test("classifies connection failures as transient", () => {

    for (const code of [
        "ECONNECTION",
        "EDNS",
        "ETIMEDOUT"
    ]) {

        assert.equal(
            classifySmtpFailure({
                command: "CONN",
                code
            }),
            "Transient"
        );
    }
});

test("classifies explicit SMTP 4xx rejection as transient", () => {

    assert.equal(
        classifySmtpFailure({
            command: "RCPT TO",
            responseCode: 450
        }),
        "Transient"
    );
});

test("classifies explicit permanent rejection", () => {

    assert.equal(
        classifySmtpFailure({
            command: "RCPT TO",
            responseCode: 550
        }),
        "Permanent"
    );
});

test("classifies DATA timeout as uncertain", () => {

    assert.equal(
        classifySmtpFailure({
            command: "DATA",
            code: "ETIMEDOUT"
        }),
        "Uncertain"
    );
});

test("classifies unsupported or ambiguous errors conservatively", () => {

    for (const error of [
        null,
        "unknown",
        new Error("Unexpected error"),

        {
            command: "DATA",
            responseCode: 503
        },

        {
            command: "AUTH LOGIN",
            responseCode: 535
        }
    ]) {

        assert.equal(
            classifySmtpFailure(error),
            "Uncertain"
        );
    }
});