import test from "node:test";

import assert from "node:assert/strict";

import {
    randomUUID
} from "node:crypto";

import {
    EmailService,
    EmailDeliveryError
} from "../dist/email/emailService.js";

function createMessage() {
    return {
        to: "customer@example.test",
        eventId: randomUUID(),
        subject: "Order #105 confirmed",
        text: "Your order has been confirmed.",
        html: "<h1>Order confirmed</h1>"
    };
}

test("sends the expected SMTP message", async () => {
    const calls = [];

    const service = new EmailService(
        "orders@example.test",

        async (message) => {
            calls.push(message);

            return {
                accepted: [message.to],
                rejected: []
            };
        }
    );

    const email = createMessage();

    await service.send(email);

    assert.equal(calls.length, 1);

    assert.deepEqual(calls[0], {
        from: "orders@example.test",
        to: email.to,
        subject: email.subject,
        text: email.text,
        html: email.html,

        messageId:
            `<${email.eventId}@example.test>`
    });
});

test("propagates SMTP transport failures", async () => {
    const service = new EmailService(
        "orders@example.test",

        async () => {
            throw new Error(
                "SMTP server unavailable."
            );
        }
    );

    await assert.rejects(
        () => service.send(createMessage()),

        /SMTP server unavailable/
    );
});

test("rejects a result with no accepted recipient", async () => {
    const service = new EmailService(
        "orders@example.test",

        async () => ({
            accepted: [],
            rejected: []
        })
    );

    await assert.rejects(
        () => service.send(createMessage()),

        EmailDeliveryError
    );
});

test("rejects unexpected partial or multiple recipient results", async () => {
    const email = createMessage();

    const invalidResults = [
        {
            accepted: [email.to],
            rejected: ["other@example.test"]
        },
        {
            accepted: [
                email.to,
                "other@example.test"
            ],
            rejected: []
        }
    ];

    for (const result of invalidResults) {
        const service = new EmailService(
            "orders@example.test",

            async () => result
        );

        await assert.rejects(
            () => service.send(email),

            EmailDeliveryError
        );
    }
});

test("preserves Message-ID across repeated sends", async () => {
    const messageIds = [];

    const service = new EmailService(
        "orders@example.test",

        async (message) => {
            messageIds.push(message.messageId);

            return {
                accepted: [message.to],
                rejected: []
            };
        }
    );

    const email = createMessage();

    await service.send(email);

    await service.send({
        ...email,

        eventId: email.eventId.toUpperCase()
    });

    assert.equal(messageIds.length, 2);

    assert.equal(
        messageIds[0],
        messageIds[1]
    );
});