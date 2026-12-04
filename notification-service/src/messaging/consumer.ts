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

type DeliveryChannel = Pick<
    Channel,
    "ack" | "reject"
>;

export type EventDispatcher =
    (event: ReceivedOrderEvent) => Promise<void>;

export async function processDelivery(
    channel: DeliveryChannel,
    message: ConsumeMessage,
    dispatch: EventDispatcher,
    canSettle: () => boolean = () => true
): Promise<void> {

    if (!canSettle()) {
        return;
    }

    let event: ReceivedOrderEvent;

    try {
        event = parseOrderEvent(message);
    } catch (error: unknown) {
        if (error instanceof EventValidationError) {
            console.warn(
                `[Consumer] Rejected message. ` +
                `Reason: ${error.code}`
            );

            if (canSettle()) {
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

    // Wait for the complete notification operation.
    await dispatch(event);

    if (!canSettle()) {
        console.warn(
            `[Consumer] ACK skipped because the ` +
            `consumer is stopping. EventId: ` +
            `${event.payload.eventId}`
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
    dispatch: EventDispatcher
): Promise<void> {

    const connection =
        await connectRabbitMq(config);

    let channel: Channel | undefined;

    let stopping = false;

    const activeDeliveries =
        new Set<Promise<void>>();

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

        await consumerChannel.checkQueue(
            config.queueName
        );

        await consumerChannel.prefetch(
            config.prefetch
        );

        if (stopping) {
            throw await stopped;
        }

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

                    const deliveryTask = processDelivery(
                        consumerChannel,
                        message,
                        dispatch,
                        () => !stopping
                    ).catch(() => {
                        stopConsumer(
                            new Error(
                                "Unexpected message processing failure."
                            )
                        );
                    });

                    activeDeliveries.add(deliveryTask);

                    void deliveryTask.then(() => {
                        activeDeliveries.delete(
                            deliveryTask
                        );
                    });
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

            console.log(
                `[Consumer] Prefetch: ${config.prefetch}`
            );
        }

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

        await Promise.allSettled(
            Array.from(activeDeliveries)
        );
    }
}