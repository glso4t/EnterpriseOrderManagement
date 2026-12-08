import type {
    ConfirmChannel,
    ConsumeMessage,
    Options
} from "amqplib";

import {
    randomUUID
} from "node:crypto";

import type {
    FailureDecision
} from "./retryPolicy.js";

import {
    RETRY_COUNT_HEADER
} from "./retryPolicy.js";

import {
    DEAD_LETTER_EXCHANGE,
    DEAD_LETTER_ROUTING_KEY,
    retryExchangeName
} from "./retryTopology.js";

export type TransferDecision = Exclude<
    FailureDecision,
    { action: "Stop" }
>;

export interface MessageTransfer {
    exchange: string;
    routingKey: string;
    body: Buffer;
    options: Options.Publish;
}

export function buildTransfer(
    message: ConsumeMessage,
    decision: TransferDecision
): MessageTransfer {

    const headers: Record<string, unknown> = {
        "x-notification-original-routing-key":
            message.fields.routingKey,

        "x-notification-failure-reason":
            decision.reason
    };

    const previousCount =
        message.properties.headers?.[
            RETRY_COUNT_HEADER
        ];

    if (decision.action === "Retry") {

        headers[RETRY_COUNT_HEADER] =
            decision.retryCount;

    } else if (
        typeof previousCount === "number" &&
        Number.isSafeInteger(previousCount) &&
        previousCount >= 0
    ) {

        headers[RETRY_COUNT_HEADER] =
            previousCount;
    }

    return {
        exchange:
            decision.action === "Retry"
                ? retryExchangeName(
                    decision.retryCount
                )
                : DEAD_LETTER_EXCHANGE,

        routingKey:
            decision.action === "Retry"
                ? message.fields.routingKey
                : DEAD_LETTER_ROUTING_KEY,

        body: message.content,

        options: {
            mandatory: true,
            persistent: true,

            contentType:
                message.properties.contentType,

            contentEncoding:
                message.properties.contentEncoding,

            messageId:
                message.properties.messageId,

            type:
                message.properties.type,

            timestamp:
                message.properties.timestamp,

            correlationId:
                message.properties.correlationId,

            headers
        }
    };
}

export async function publishConfirmed(
    channel: ConfirmChannel,
    transfer: MessageTransfer,
    timeoutMilliseconds = 5000
): Promise<void> {

    const transferId = randomUUID();

    return new Promise<void>(
        (resolve, reject) => {

            let settled = false;

            function finish(
                error?: Error
            ): void {

                if (settled) {
                    return;
                }

                settled = true;

                clearTimeout(timer);

                channel.removeListener(
                    "return",
                    onReturned
                );

                channel.removeListener(
                    "close",
                    onClosed
                );

                channel.removeListener(
                    "error",
                    onError
                );

                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            }

            function onReturned(
                returned: ConsumeMessage
            ): void {

                if (
                    returned.properties.headers?.[
                        "x-notification-transfer-id"
                    ] === transferId
                ) {

                    finish(new Error(
                        "Message transfer was unroutable."
                    ));
                }
            }

            function onClosed(): void {
                finish(new Error(
                    "Transfer channel closed."
                ));
            }

            function onError(): void {
                finish(new Error(
                    "Transfer channel failed."
                ));
            }

            const timer = setTimeout(
                () => finish(new Error(
                    "Message transfer confirmation timed out."
                )),
                timeoutMilliseconds
            );

            channel.on("return", onReturned);
            channel.on("close", onClosed);
            channel.on("error", onError);

            try {
                channel.publish(
                    transfer.exchange,

                    transfer.routingKey,

                    transfer.body,

                    {
                        ...transfer.options,

                        headers: {
                            ...transfer.options.headers,

                            "x-notification-transfer-id":
                                transferId
                        }
                    },

                    error => {
                        if (error) {
                            finish(new Error(
                                "Broker rejected message transfer."
                            ));
                        } else {
                            finish();
                        }
                    }
                );

            } catch {
                finish(new Error(
                    "Could not publish message transfer."
                ));
            }
        }
    );
}