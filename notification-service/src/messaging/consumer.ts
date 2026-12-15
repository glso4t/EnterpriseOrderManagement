import type {
    Channel,
    ConsumeMessage
} from "amqplib";

import type {
    RabbitMqConfig
} from "../config/env.js";

import type {
    ReceivedOrderEvent
} from "../events/orderEvent.js";

import {
    EventValidationError,
    parseOrderEvent
} from "../events/eventParser.js";

import {
    connectRabbitMq
} from "./rabbitmq.js";

import {
    runConsumerSession
} from "./consumerSession.js";

export type DeliveryChannel = Pick<
    Channel,
    "ack" | "reject"
>;

export type EventDispatcher =
    (event: ReceivedOrderEvent) => Promise<void>;

export type DeliveryFailureHandler = (
    message: ConsumeMessage,
    error: unknown
) => Promise<void>;

export async function processDelivery(
    channel: DeliveryChannel,
    message: ConsumeMessage,
    dispatch: EventDispatcher,
    canSettle: () => boolean = () => true,
    handleFailure?: DeliveryFailureHandler
): Promise<void> {

    if (!canSettle()) {
        return;
    }

    async function transferFailure(
        error: unknown
    ): Promise<void> {

        if (!handleFailure) {
            throw error;
        }

        if (!canSettle()) {
            return;
        }

        await handleFailure(message, error);

        if (!canSettle()) {
            return;
        }

        channel.ack(message, false);

        console.log(
            "[Consumer] Failed delivery transferred and ACK sent."
        );
    }

    let event: ReceivedOrderEvent;

    try {
        event = parseOrderEvent(message);

    } catch (error: unknown) {

        if (error instanceof EventValidationError) {

            console.warn(
                `[Consumer] Invalid event. ` +
                `Reason: ${error.code}`
            );

            if (handleFailure) {

                await transferFailure(error);

            } else if (canSettle()) {

                // Compatibility with existing tests
                // and the previous processing API.
                channel.reject(message, false);
            }

            return;
        }

        throw error;
    }

    console.log(
        `[Consumer] Processing EventId: ` +
        `${event.payload.eventId}, ` +
        `DeliveryTag: ${message.fields.deliveryTag}, ` +
        `Redelivered: ${message.fields.redelivered}`
    );

    try {
        await dispatch(event);

    } catch (error: unknown) {

        await transferFailure(error);

        return;
    }

    if (!canSettle()) {

        console.warn(
            "[Consumer] ACK skipped because consumer is stopping."
        );

        return;
    }

    channel.ack(message, false);

    console.log(
        `[Consumer] ACK sent for EventId: ` +
        `${event.payload.eventId}`
    );
}

export async function runConsumer(
    config: RabbitMqConfig,

    dispatch: EventDispatcher,

    signal: AbortSignal =
        new AbortController().signal,

    onReady: () => void = () => {},

    // Called when the session stops accepting deliveries.
    onNotReady: () => void = () => {}
): Promise<void> {

    await runConsumerSession(
        {
            openConnection: () =>
                connectRabbitMq(config),

            queueName: config.queueName,

            prefetch: config.prefetch
        },

        dispatch,

        signal,

        onReady,

        onNotReady
    );
}