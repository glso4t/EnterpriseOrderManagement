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
    decideFailure,
    RETRY_COUNT_HEADER
} from "./retryPolicy.js";

import {
    declareRetryTopology
} from "./retryTopology.js";

import {
    buildTransfer,
    publishConfirmed
} from "./retryPublisher.js";

type DeliveryChannel = Pick<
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

        await declareRetryTopology(
            consumerChannel,
            config.queueName
        );

        await consumerChannel.prefetch(
            config.prefetch
        );

        if (stopping) {
            throw await stopped;
        }

        const handleFailure: DeliveryFailureHandler =
            async (message, error) => {

            const decision = decideFailure(
                error,

                message.properties.headers?.[
                    RETRY_COUNT_HEADER
                ]
            );

            if (decision.action === "Stop") {
                throw error;
            }

            if (stopping) {
                throw new Error(
                    "Cannot transfer delivery while stopping."
                );
            }

            const transferChannel =
                await connection.createConfirmChannel();

            // Keep an error listener for the complete
            // lifecycle of this temporary channel.
            transferChannel.on("error", () => {
                stopConsumer(new Error(
                    "Failure transfer channel error."
                ));
            });

            try {

                if (stopping) {
                    throw new Error(
                        "Consumer stopped before transfer."
                    );
                }

                const transfer = buildTransfer(
                    message,
                    decision
                );

                await publishConfirmed(
                    transferChannel,
                    transfer
                );

                console.log(
                    `[Retry] Transfer confirmed. ` +
                    `Action: ${decision.action}, ` +
                    `Reason: ${decision.reason}`
                );

            } finally {

                await transferChannel.close().catch(
                    () => {

                        stopConsumer(new Error(
                            "Could not close transfer channel."
                        ));
                    }
                );
            }
        };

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
                        () => !stopping,
                        handleFailure
                    ).catch(() => {
                        stopConsumer(
                            new Error(
                                "Unexpected message processing or transfer failure."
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