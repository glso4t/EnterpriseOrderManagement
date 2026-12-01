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
    dispatchOrderEvent
} from "../events/eventDispatcher.js";

import {
    connectRabbitMq
} from "./rabbitmq.js";

type DeliveryChannel = Pick<
    Channel,
    "ack" | "reject"
>;

type EventDispatcher =
    (event: ReceivedOrderEvent) => void;

/**
 * Processes a single delivery.
 *
 * Invalid contracts are rejected without requeue.
 * Valid events are acknowledged only after dispatch.
 * Unexpected failures propagate to the consumer owner.
 */
export function processDelivery(
    channel: DeliveryChannel,
    message: ConsumeMessage,
    dispatch: EventDispatcher = dispatchOrderEvent
): void {

    let event: ReceivedOrderEvent;

    try {
        event = parseOrderEvent(message);
    } catch (error: unknown) {
        if (error instanceof EventValidationError) {
            console.warn(
                `[Consumer] Rejected message. ` +
                `Reason: ${error.code}`
            );

            channel.reject(message, false);

            return;
        }

        throw error;
    }

    // The handler must finish successfully before ACK.
    dispatch(event);

    channel.ack(message);

    console.log(
        `[Consumer] ACK sent for EventId: ` +
        `${event.payload.eventId}`
    );
}

/**
 * Starts a long-running RabbitMQ consumer.
 *
 * Automatic reconnection and graceful shutdown
 * will be implemented later.
 */
export async function runConsumer(
    config: RabbitMqConfig
): Promise<void> {

    const connection =
        await connectRabbitMq(config);

    let channel: Channel | undefined;

    let stopping = false;

    let stopConsumer!: (reason: Error) => void;

    const stopped = new Promise<Error>((resolve) => {
        stopConsumer = (reason: Error): void => {
            if (stopping) {
                return;
            }

            stopping = true;

            resolve(reason);
        };
    });

    connection.on("error", () => {
        stopConsumer(
            new Error("RabbitMQ connection error.")
        );
    });

    connection.on("close", () => {
        stopConsumer(
            new Error("RabbitMQ connection closed.")
        );
    });

    try {
        channel = await connection.createChannel();

        const consumerChannel = channel;

        consumerChannel.on("error", () => {
            stopConsumer(
                new Error("RabbitMQ channel error.")
            );
        });

        consumerChannel.on("close", () => {
            stopConsumer(
                new Error("RabbitMQ channel closed.")
            );
        });

        // Verify the existing queue.
        await consumerChannel.checkQueue(
            config.queueName
        );

        // Start with one unacknowledged message.
        await consumerChannel.prefetch(1);

        const subscription =
            await consumerChannel.consume(
                config.queueName,

                (message) => {
                    if (message === null) {
                        stopConsumer(
                            new Error(
                                "RabbitMQ cancelled the consumer."
                            )
                        );

                        return;
                    }

                    if (stopping) {
                        return;
                    }

                    try {
                        processDelivery(
                            consumerChannel,
                            message
                        );
                    } catch {
                        // Do not ACK or reject an unexpected
                        // processing failure.
                        //
                        // Closing the channel allows RabbitMQ
                        // to recover unacknowledged deliveries.

                        stopConsumer(
                            new Error(
                                "Unexpected message processing failure."
                            )
                        );
                    }
                },

                {
                    noAck: false
                }
            );

        if (!stopping) {
            console.log(
                `[Consumer] Listening on queue: ` +
                `${config.queueName}`
            );

            console.log(
                `[Consumer] Consumer tag: ` +
                `${subscription.consumerTag}`
            );
        }

        // Wait until the consumer or connection fails.
        const reason = await stopped;

        throw reason;
    } finally {
        stopping = true;

        if (channel !== undefined) {
            await channel.close().catch(() => {
                console.warn(
                    "[RabbitMQ] Could not gracefully close channel."
                );
            });
        }

        await connection.close().catch(() => {
            console.warn(
                "[RabbitMQ] Could not gracefully close connection."
            );
        });
    }
}