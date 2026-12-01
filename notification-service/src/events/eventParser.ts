import type { ConsumeMessage } from "amqplib";

import { TextDecoder } from "node:util";

import {
    OrderEventTypeSchema,
    OrderIntegrationEventSchema
} from "./orderEvent.js";

import type {
    ReceivedOrderEvent
} from "./orderEvent.js";

export type EventValidationErrorCode =
    | "UNSUPPORTED_EVENT_TYPE"
    | "INVALID_METADATA"
    | "INVALID_JSON"
    | "INVALID_CONTRACT"
    | "EVENT_ID_MISMATCH";

export class EventValidationError extends Error {
    constructor(
        public readonly code: EventValidationErrorCode,
        message: string
    ) {
        super(message);

        this.name = "EventValidationError";
    }
}

export function parseOrderEvent(
    message: ConsumeMessage
): ReceivedOrderEvent {

    // 1. Validate the routing key.
    const eventTypeResult =
        OrderEventTypeSchema.safeParse(
            message.fields.routingKey
        );

    if (!eventTypeResult.success) {
        throw new EventValidationError(
            "UNSUPPORTED_EVENT_TYPE",
            "Unsupported integration event routing key."
        );
    }

    // 2. Verify RabbitMQ message metadata.
    if (
        message.properties.type !==
        eventTypeResult.data
    ) {
        throw new EventValidationError(
            "INVALID_METADATA",
            "Message type does not match the routing key."
        );
    }

    if (
        message.properties.contentType !==
        "application/json"
    ) {
        throw new EventValidationError(
            "INVALID_METADATA",
            "Message content type must be application/json."
        );
    }

    const messageId = message.properties.messageId;

    if (
        typeof messageId !== "string" ||
        messageId.trim() === ""
    ) {
        throw new EventValidationError(
            "INVALID_METADATA",
            "MessageId is missing."
        );
    }

    // 3. Decode UTF-8 bytes and parse JSON.
    let payload: unknown;

    try {
        const decoder = new TextDecoder(
            "utf-8",
            { fatal: true }
        );

        const json = decoder.decode(
            message.content
        );

        payload = JSON.parse(json);
    } catch {
        throw new EventValidationError(
            "INVALID_JSON",
            "Message content is not valid UTF-8 JSON."
        );
    }

    // 4. Validate the event contract.
    const eventResult =
        OrderIntegrationEventSchema.safeParse(
            payload
        );

    if (!eventResult.success) {
        throw new EventValidationError(
            "INVALID_CONTRACT",
            "Message does not match the order event contract."
        );
    }

    // 5. Verify the event identity.
    if (
        messageId.toLowerCase() !==
        eventResult.data.eventId.toLowerCase()
    ) {
        throw new EventValidationError(
            "EVENT_ID_MISMATCH",
            "MessageId does not match the payload EventId."
        );
    }

    // 6. Return only validated data.
    return {
        type: eventTypeResult.data,
        payload: eventResult.data
    };
}