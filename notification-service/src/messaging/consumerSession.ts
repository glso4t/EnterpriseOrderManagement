import type {
    Channel,
    ConfirmChannel,
    ConsumeMessage
} from "amqplib";

import type {
    connect
} from "amqplib";

import {
    withDeadline,
    DeadlineExceededError
} from "../lifecycle/deadline.js";

import {
    RecoverableSessionError,
    UnsafeCleanupError,
    isRecoverableFailure
} from "../lifecycle/recoveryPolicy.js";

import {
    SessionLifecycle
} from "./sessionLifecycle.js";

import {
    declareRetryTopology
} from "./retryTopology.js";

import {
    decideFailure,
    RETRY_COUNT_HEADER
} from "./retryPolicy.js";

import {
    buildTransfer,
    publishConfirmed
} from "./retryPublisher.js";

import {
    processDelivery
} from "./consumer.js";

import type {
    EventDispatcher,
    DeliveryFailureHandler
} from "./consumer.js";

type RabbitConnection =
    Awaited<ReturnType<typeof connect>>;

const SETUP_TIMEOUT_MS = 10000;

const CLEANUP_TIMEOUT_MS = 20000;

export interface ConsumerSessionOptions {

    openConnection:
        () => Promise<RabbitConnection>;

    queueName: string;

    prefetch: number;
}

function classifyTransportError(
    error: unknown
): unknown {

    if (isRecoverableFailure(error)) {

        return new RecoverableSessionError(
            "RabbitMQ transport unavailable."
        );
    }

    if (
        typeof error === "object" &&
        error !== null
    ) {

        const details = error as {
            code?: unknown;
            message?: unknown;
        };

        // Connection forced / internal broker error.
        if (
            details.code === 320 ||
            details.code === 541
        ) {

            return new RecoverableSessionError(
                "RabbitMQ connection interrupted."
            );
        }

        if (
            details.message ===
                "Heartbeat timeout" ||
            details.message ===
                "Unexpected close"
        ) {

            return new RecoverableSessionError(
                "RabbitMQ transport interrupted."
            );
        }
    }

    return error;
}

export async function runConsumerSession(
    options: ConsumerSessionOptions,
    dispatch: EventDispatcher,
    signal: AbortSignal,
    onReady: () => void,
    onNotReady: () => void = () => {}
): Promise<void> {

    if (signal.aborted) {

        return;
    }

    const lifecycle = new SessionLifecycle();

    // Update readiness when the session stops accepting
    // deliveries, without waiting for cleanup to finish.
    void lifecycle.stopped.then(() => {
        onNotReady();
    });

    let connection: RabbitConnection | undefined;

    let consumerChannel: Channel | undefined;

    let transferChannel: ConfirmChannel | undefined;

    let consumerTag: string | undefined;

    let connectionClosed = false;

    let consumerChannelClosed = false;

    let transferChannelClosed = false;

    let closing = false;

    let transferTail: Promise<void> =
        Promise.resolve();

    const onAbort = () => {

        lifecycle.requestShutdown();
    };

    signal.addEventListener(
        "abort",
        onAbort,
        { once: true }
    );

    function transportFailed(
        error: unknown
    ): void {

        if (!closing) {

            lifecycle.fail(
                classifyTransportError(error)
            );
        }
    }

    function unexpectedClose(
        resource: string
    ): void {

        if (!closing) {

            lifecycle.fail(
                new RecoverableSessionError(
                    `${resource} closed unexpectedly.`
                )
            );
        }
    }

    async function setup(): Promise<void> {

        connection =
            await options.openConnection();

        connection.on(
            "error",
            transportFailed
        );

        connection.on("close", () => {

            connectionClosed = true;

            unexpectedClose("Connection");
        });

        if (!lifecycle.isAccepting) {

            return;
        }

        consumerChannel =
            await connection.createChannel();

        consumerChannel.on(
            "error",
            transportFailed
        );

        consumerChannel.on("close", () => {

            consumerChannelClosed = true;

            unexpectedClose(
                "Consumer channel"
            );
        });

        if (!lifecycle.isAccepting) {

            return;
        }

        await declareRetryTopology(
            consumerChannel,
            options.queueName
        );

        if (!lifecycle.isAccepting) {

            return;
        }

        await consumerChannel.prefetch(
            options.prefetch
        );

        if (!lifecycle.isAccepting) {

            return;
        }

        transferChannel =
            await connection.createConfirmChannel();

        transferChannel.on(
            "error",
            transportFailed
        );

        transferChannel.on("close", () => {

            transferChannelClosed = true;

            unexpectedClose(
                "Transfer channel"
            );
        });

        if (!lifecycle.isAccepting) {

            return;
        }

        const deliveryChannel = consumerChannel;

        const publisher = transferChannel;

        const handleFailure: DeliveryFailureHandler =
            (message, error) => {

                const decision = decideFailure(
                    error,

                    message.properties.headers?.[
                        RETRY_COUNT_HEADER
                    ]
                );

                if (decision.action === "Stop") {

                    return Promise.reject(error);
                }

                // Serialize transfers on the
                // session-owned confirm channel.
                const operation =
                    transferTail.then(async () => {

                if (!lifecycle.canSettle()) {

                    if (lifecycle.hasFailed) {
                        throw lifecycle.error;
                    }

                    throw new Error(
                        "Session cannot transfer messages."
                    );
                }

                        await publishConfirmed(
                            publisher,

                            buildTransfer(
                                message,
                                decision
                            )
                        );

                        console.log(
                            `[Retry] Transfer confirmed. ` +
                            `Action: ${decision.action}, ` +
                            `Reason: ${decision.reason}`
                        );
                    });

                transferTail =
                    operation.catch(
                        (error: unknown) => {

                            lifecycle.fail(error);
                        }
                    );

                return operation;
            };

        const subscription =
            await deliveryChannel.consume(
                options.queueName,

                (
                    message: ConsumeMessage | null
                ) => {

                    if (message === null) {

                        lifecycle.fail(
                            new RecoverableSessionError(
                                "Consumer cancelled by broker."
                            )
                        );

                        return;
                    }

                    lifecycle.start(
                        () => processDelivery(

                            deliveryChannel,

                            message,

                            dispatch,

                            () =>
                                lifecycle.canSettle(),

                            handleFailure
                        )
                    );

                    // If admission is closed,
                    // the delivery remains unacked.
                },

                {
                    noAck: false
                }
            );

        consumerTag =
            subscription.consumerTag;

        if (lifecycle.isAccepting) {

            console.log(
                `[Consumer] Listening on queue: ` +
                `${options.queueName}`
            );

            console.log(
                `[Consumer] Consumer tag: ` +
                `${consumerTag}`
            );

            console.log(
                `[Consumer] Prefetch: ` +
                `${options.prefetch}`
            );

            onReady();
        }
    }

    async function cleanup(): Promise<void> {

        // Stop accepting new deliveries.
        lifecycle.requestShutdown();

        // Cancel the consumer while the transport
        // is still available.
        if (
            !lifecycle.hasFailed &&
            consumerChannel !== undefined &&
            !consumerChannelClosed &&
            !connectionClosed &&
            consumerTag !== undefined
        ) {

            try {

                await consumerChannel.cancel(
                    consumerTag
                );

            } catch (error: unknown) {

                lifecycle.fail(
                    classifyTransportError(error)
                );
            }
        }

        // Wait for all active delivery processing.
        // The SQLite database must remain available.
        await lifecycle.drain();

        // No new delivery or transfer can
        // legally begin after this point.
        lifecycle.disableSettlement();

        closing = true;

        try {

            // Graceful shutdown:
            // Close the consumer channel explicitly
            // before closing the connection.
            //
            // This allows buffered channel operations,
            // including ACKs, to be transmitted.

            if (
                !lifecycle.hasFailed &&
                consumerChannel !== undefined &&
                !consumerChannelClosed &&
                !connectionClosed
            ) {

                await consumerChannel.close();

                console.log(
                    "[Consumer] Consumer channel closed."
                );
            }

            // Close the session-owned retry publisher
            // channel after active processing completes.

            if (
                !lifecycle.hasFailed &&
                transferChannel !== undefined &&
                !transferChannelClosed &&
                !connectionClosed
            ) {

                await transferChannel.close();

                console.log(
                    "[Consumer] Transfer channel closed."
                );
            }

        } finally {

            // Always attempt to release the connection,
            // even when an explicit channel close fails.

            if (
                connection !== undefined &&
                !connectionClosed
            ) {

                await connection.close();

                console.log(
                    "[Consumer] Connection closed."
                );
            }
        }

        // Never reuse closed channels
        // in another consumer session.

        console.log(
            "[Consumer] Session resources released."
        );
    }

    try {

        try {

            await withDeadline(
                setup(),

                SETUP_TIMEOUT_MS,

                "Consumer session setup"
            );

        } catch (error: unknown) {

            if (
                error instanceof DeadlineExceededError
            ) {

                // Setup may still be running.
                // Reconnecting would be unsafe.
                lifecycle.fail(error);

                throw new UnsafeCleanupError();
            }

            lifecycle.fail(
                classifyTransportError(error)
            );
        }

        await lifecycle.stopped;

        try {

            await withDeadline(
                cleanup(),

                CLEANUP_TIMEOUT_MS,

                "Consumer session cleanup"
            );

        } catch {

            // Cleanup may still be executing.
            // Do not start another session.
            throw new UnsafeCleanupError();
        }

        if (lifecycle.hasFailed) {

            throw lifecycle.error;
        }

    } finally {

        // Ensure the session cannot remain marked
        // ready after returning or throwing an error.
        onNotReady();

        signal.removeEventListener(
            "abort",
            onAbort
        );
    }
}