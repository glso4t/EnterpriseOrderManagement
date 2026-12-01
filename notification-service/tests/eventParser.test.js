import test from "node:test";

import assert from "node:assert/strict";

import {
    randomUUID
} from "node:crypto";

import {
    parseOrderEvent,
    EventValidationError
} from "../dist/events/eventParser.js";

import {
    OrderEventTypes
} from "../dist/events/orderEvent.js";

function createValidMessage(
    routingKey = OrderEventTypes.Created
) {
    const eventId = randomUUID();

    const payload = {
        eventId,
        orderId: 105,
        customerId: 12,

        customer: {
            name: "Test Customer",
            email: "customer@example.com"
        },

        totalAmount: 149.90,

        occurredOnUtc:
            "2026-11-30T14:30:00+00:00",

        schemaVersion: 2
    };

    return {
        fields: {
            routingKey
        },

        properties: {
            messageId: eventId,
            type: routingKey,
            contentType: "application/json"
        },

        content: Buffer.from(
            JSON.stringify(payload),
            "utf8"
        )
    };
}

function updatePayload(message, update) {
    const payload = JSON.parse(
        message.content.toString("utf8")
    );

    update(payload);

    message.content = Buffer.from(
        JSON.stringify(payload),
        "utf8"
    );
}

function assertValidationError(message, code) {
    assert.throws(
        () => parseOrderEvent(message),

        (error) =>
            error instanceof EventValidationError &&
            error.code === code
    );
}

// Test 1
test("accepts all supported v2 order event types", () => {
    for (
        const type of Object.values(OrderEventTypes)
    ) {
        const message = createValidMessage(type);

        const result = parseOrderEvent(message);

        assert.equal(result.type, type);

        assert.equal(
            result.payload.orderId,
            105
        );

        assert.equal(
            result.payload.eventId,
            message.properties.messageId
        );

        assert.equal(
            result.payload.schemaVersion,
            2
        );
    }
});

// Test 2
test("rejects unsupported event types", () => {
    const message = createValidMessage(
        "orders.order-created.v1"
    );

    assertValidationError(
        message,
        "UNSUPPORTED_EVENT_TYPE"
    );
});

// Test 3
test("rejects mismatched message type metadata", () => {
    const message = createValidMessage();

    message.properties.type =
        OrderEventTypes.Cancelled;

    assertValidationError(
        message,
        "INVALID_METADATA"
    );
});

// Test 4
test("rejects invalid content type", () => {
    const message = createValidMessage();

    message.properties.contentType =
        "text/plain";

    assertValidationError(
        message,
        "INVALID_METADATA"
    );
});

// Test 5
test("rejects missing MessageId", () => {
    const message = createValidMessage();

    delete message.properties.messageId;

    assertValidationError(
        message,
        "INVALID_METADATA"
    );
});

// Test 6
test("rejects malformed JSON", () => {
    const message = createValidMessage();

    message.content = Buffer.from(
        '{"orderId":}',
        "utf8"
    );

    assertValidationError(
        message,
        "INVALID_JSON"
    );
});

// Test 7
test("rejects invalid UTF-8", () => {
    const message = createValidMessage();

    message.content = Buffer.from([
        0xC3,
        0x28
    ]);

    assertValidationError(
        message,
        "INVALID_JSON"
    );
});

// Test 8
test("rejects unsupported schema version", () => {
    const message = createValidMessage();

    updatePayload(message, payload => {
        payload.schemaVersion = 1;
    });

    assertValidationError(
        message,
        "INVALID_CONTRACT"
    );
});

// Test 9
test("rejects invalid order IDs", () => {
    const invalidIds = [
        0,
        -1,
        1.5,
        "105",
        2147483648
    ];

    for (const invalidId of invalidIds) {
        const message = createValidMessage();

        updatePayload(message, payload => {
            payload.orderId = invalidId;
        });

        assertValidationError(
            message,
            "INVALID_CONTRACT"
        );
    }
});

// Test 10
test("rejects missing or invalid customer data", () => {
    const invalidCustomers = [
        null,
        {},
        {
            name: " ",
            email: "customer@example.com"
        },
        {
            name: "Test Customer",
            email: "invalid-email"
        }
    ];

    for (const customer of invalidCustomers) {
        const message = createValidMessage();

        updatePayload(message, payload => {
            payload.customer = customer;
        });

        assertValidationError(
            message,
            "INVALID_CONTRACT"
        );
    }
});

// Test 11
test("rejects invalid event ID, date or amount", () => {
    const invalidValues = [
        { eventId: "not-a-guid" },
        { occurredOnUtc: "not-a-date" },
        { totalAmount: -10 }
    ];

    for (const values of invalidValues) {
        const message = createValidMessage();

        updatePayload(message, payload => {
            Object.assign(payload, values);
        });

        assertValidationError(
            message,
            "INVALID_CONTRACT"
        );
    }
});

// Test 12
test("rejects mismatched EventId and MessageId", () => {
    const message = createValidMessage();

    message.properties.messageId = randomUUID();

    assertValidationError(
        message,
        "EVENT_ID_MISMATCH"
    );
});

// Test 13
test("accepts case differences in GUID representation", () => {
    const message = createValidMessage();

    message.properties.messageId =
        message.properties.messageId.toUpperCase();

    const result = parseOrderEvent(message);

    assert.equal(
        result.payload.eventId.toLowerCase(),
        message.properties.messageId.toLowerCase()
    );
});