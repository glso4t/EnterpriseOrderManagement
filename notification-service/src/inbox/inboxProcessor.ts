import { createHash } from "node:crypto";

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
    InboxDeferredError,
    InboxRetryableError,
    InboxTerminalError
} from "./inboxMessage.js";

import {
    SmtpFailureError
} from "../email/smtpFailure.js";

import type {
    InboxRepository
} from "./inboxRepository.js";

import {
    startLeaseHeartbeat
} from "./leaseHeartbeat.js";

export function createInboxIdentity(
    event: ReceivedOrderEvent
): InboxIdentity {

    const payload = event.payload;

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

    return {
        eventId: normalized.eventId,
        eventType: event.type,

        payloadHash: createHash("sha256")
            .update(
                JSON.stringify(normalized),
                "utf8"
            )
            .digest("hex")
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

        if (result.kind === "Terminal") {

            throw new InboxTerminalError();
        }

        if (
            result.kind === "Busy" ||
            result.kind === "Uncertain"
        ) {

            throw new InboxDeferredError(
                result.kind
            );
        }

        const claim = result.claim;

        console.log(
            `[Inbox] Claim acquired. ` +
            `EventId: ${claim.eventId}`
        );

        const heartbeat = startLeaseHeartbeat(

            () => this.repository.renewLease(claim),

            this.repository.leaseRenewalIntervalMs
        );

        try {

            heartbeat.check();

            this.repository.markSendStarted(claim);

            try {

                await this.dispatch(event);

            } catch (error: unknown) {

                // Do not change the processing state
                // after a failed ownership renewal.
                heartbeat.stop();
                heartbeat.check();

                if (
                    error instanceof SmtpFailureError &&
                    (
                        error.kind === "Transient" ||
                        error.kind === "Permanent"
                    )
                ) {

                    const disposition =
                        this.repository.markKnownSmtpFailure(
                            claim,
                            error.kind
                        );

                    if (disposition === "Retryable") {

                        throw new InboxRetryableError();
                    }

                    throw new InboxTerminalError();
                }

                this.repository.markUncertain(claim);

                throw new InboxDeferredError(
                    "Uncertain"
                );
            }

            heartbeat.stop();

            heartbeat.check();

            this.repository.markCompleted(claim);

            console.log(
                `[Inbox] Event completed. ` +
                `EventId: ${claim.eventId}`
            );

        } finally {

            // Idempotent timer cleanup.
            heartbeat.stop();
        }
    }
}