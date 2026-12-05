import { randomUUID } from "node:crypto";

import {
    OrderEventTypes
} from "../../dist/events/orderEvent.js";

import {
    openInboxDatabase
} from "../../dist/database/database.js";

import {
    InboxRepository
} from "../../dist/inbox/inboxRepository.js";

export function createEvent() {
    return {
        type: OrderEventTypes.Created,

        payload: {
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
        }
    };
}

export function createDelivery(event) {
    return {
        fields: {
            routingKey: event.type,
            deliveryTag: 1,
            redelivered: false
        },

        properties: {
            messageId: event.payload.eventId,
            type: event.type,
            contentType: "application/json"
        },

        content: Buffer.from(
            JSON.stringify(event.payload),
            "utf8"
        )
    };
}

export function createTestRepository(t) {

    const database =
        openInboxDatabase(":memory:");

    const repository =
        new InboxRepository(database, 60000);

    t.after(() => database.close());

    return {
        database,
        repository
    };
}

export function expireLease(database, eventId) {
    database.prepare(`
        UPDATE InboxMessages
        SET LockedUntilUtc = 0
        WHERE EventId = ?
    `).run(eventId.toLowerCase());
}