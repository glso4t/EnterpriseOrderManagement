import {
    createHash
} from "node:crypto";

import type {
    ReceivedOrderEvent
} from "../events/orderEvent.js";

import type {
    EventDispatcher
} from "../messaging/consumer.js";

import type {
    InboxIdentity
} from "./inboxMessage.js";

import {
    InboxDeferredError
} from "./inboxMessage.js";

import type {
    InboxRepository
} from "./inboxRepository.js";

export function createInboxIdentity(
    event: ReceivedOrderEvent
): InboxIdentity {

    const payload = event.payload;

    // Fixed property order for consistent hashing.
    const normalized = {
        eventType: event.type,

        eventId:
            payload.eventId.toLowerCase(),

        orderId: payload.orderId,

        customerId: payload.customerId,

        customer: {
            name: payload.customer.name,
            email: payload.customer.email
        },

        totalAmount: payload.totalAmount,

        occurredOnUtc:
            new Date(
                payload.occurredOnUtc
            ).toISOString(),

        schemaVersion: payload.schemaVersion
    };

    const payloadHash = createHash("sha256")
        .update(
            JSON.stringify(normalized),
            "utf8"
        )
        .digest("hex");

    return {
        eventId: normalized.eventId,
        eventType: event.type,
        payloadHash
    };
}

export class InboxProcessor {

    constructor(
        private readonly repository: InboxRepository,
        private readonly dispatch: EventDispatcher
    ) {}

    async process(
        event: ReceivedOrderEvent
    ): Promise<void> {

        const identity =
            createInboxIdentity(event);

        const result =
            this.repository.tryClaim(identity);

        if (result.kind === "Completed") {

            console.log(
                `[Inbox] Duplicate completed event skipped. ` +
                `EventId: ${identity.eventId}`
            );

            return;
        }

        if (
            result.kind === "Busy" ||
            result.kind === "Uncertain"
        ) {

            console.warn(
                `[Inbox] Event deferred. ` +
                `Reason: ${result.kind}, ` +
                `EventId: ${identity.eventId}`
            );

            throw new InboxDeferredError(
                result.kind
            );
        }

        const claim = result.claim;

        console.log(
            `[Inbox] Claim acquired. ` +
            `EventId: ${claim.eventId}`
        );

        // Persist intent BEFORE calling the
        // external notification operation.
        this.repository.markSendStarted(claim);

        try {
            await this.dispatch(event);

        } catch (error) {

            //conservative classification.
            // Any failure after SendStarted is uncertain.
            try {
                this.repository.markUncertain(claim);

            } catch {
                console.error(
                    `[Inbox] Could not record uncertain state. ` +
                    `EventId: ${claim.eventId}`
                );
            }

            throw error;
        }

        // If this operation fails, do not ACK.
        // Expired processing can later become Uncertain.
        this.repository.markCompleted(claim);

        console.log(
            `[Inbox] Event completed. ` +
            `EventId: ${claim.eventId}`
        );
    }
}