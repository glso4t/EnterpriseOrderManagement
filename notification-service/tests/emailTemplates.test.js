import test from "node:test";

import assert from "node:assert/strict";

import {
    randomUUID
} from "node:crypto";

import {
    buildOrderEmail,
    escapeHtml
} from "../dist/email/emailTemplates.js";

import {
    OrderEventTypes
} from "../dist/events/orderEvent.js";

function createEvent() {
    return {
        eventId: randomUUID(),
        orderId: 105,
        customerId: 12,

        customer: {
            name: "Test Customer",
            email: "customer@example.test"
        },

        totalAmount: 149.90,

        occurredOnUtc:
            "2026-11-30T14:30:00+00:00",

        schemaVersion: 2
    };
}

test("builds the OrderCreated email", () => {
    const event = createEvent();

    const email = buildOrderEmail(
        OrderEventTypes.Created,
        event
    );

    assert.equal(
        email.subject,
        "Order #105 received"
    );

    assert.ok(
        email.text.includes("Hello Test Customer")
    );

    assert.ok(
        email.text.includes("149.90")
    );

    assert.ok(
        email.html.includes("Order received")
    );

    assert.ok(
        email.html.includes("149.90")
    );

    assert.ok(
        email.text.includes("Status: Created")
    );

    assert.ok(
        email.text.includes(
            "2026-11-30T14:30:00.000Z"
        )
    );
});

test("builds the OrderConfirmed email", () => {
    const email = buildOrderEmail(
        OrderEventTypes.Confirmed,
        createEvent()
    );

    assert.equal(
        email.subject,
        "Order #105 confirmed"
    );

    assert.ok(
        email.text.includes("Status: Confirmed")
    );

    assert.ok(
        email.html.includes("Order confirmed")
    );
});

test("builds the OrderCancelled email", () => {
    const email = buildOrderEmail(
        OrderEventTypes.Cancelled,
        createEvent()
    );

    assert.equal(
        email.subject,
        "Order #105 cancelled"
    );

    assert.ok(
        email.text.includes("Status: Cancelled")
    );

    assert.ok(
        email.html.includes("Order cancelled")
    );
});

test("escapes untrusted customer names in HTML", () => {
    const event = createEvent();

    event.customer.name =
        "<b>Customer & Co</b>";

    const email = buildOrderEmail(
        OrderEventTypes.Created,
        event
    );

    assert.ok(
        email.html.includes(
            "&lt;b&gt;Customer &amp; Co&lt;/b&gt;"
        )
    );

    assert.equal(
        email.html.includes(
            "<b>Customer & Co</b>"
        ),
        false
    );

    assert.ok(
        email.text.includes(
            "<b>Customer & Co</b>"
        )
    );

    assert.equal(
        escapeHtml(`&<>"'`),
        "&amp;&lt;&gt;&quot;&#39;"
    );
});