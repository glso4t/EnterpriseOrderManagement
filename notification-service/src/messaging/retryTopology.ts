import type {
    Channel
} from "amqplib";

import {
    RETRY_DELAYS_MS
} from "./retryPolicy.js";

export const NOTIFICATION_QUEUE =
    "notification-service";

export const RETRY_RETURN_EXCHANGE =
    "notification-service.retry.return";

export const DEAD_LETTER_EXCHANGE =
    "enterprise.events.dlx";

export const DEAD_LETTER_QUEUE =
    "notification-service.dlq";

export const DEAD_LETTER_ROUTING_KEY =
    "notification-service.dead";

export function retryQueueName(
    retryCount: number
): string {

    return `notification-service.retry.${retryCount}`;
}

export function retryExchangeName(
    retryCount: number
): string {

    return `${retryQueueName(retryCount)}.exchange`;
}

export async function declareRetryTopology(
    channel: Channel,
    queueName: string
): Promise<void> {

    if (queueName !== NOTIFICATION_QUEUE) {
        throw new Error(
            "Retry topology requires notification-service queue."
        );
    }

    // The existing topology belongs to the API.
    await channel.checkQueue(
        NOTIFICATION_QUEUE
    );

    await channel.checkExchange(
        DEAD_LETTER_EXCHANGE
    );

    await channel.checkQueue(
        DEAD_LETTER_QUEUE
    );

    await channel.assertExchange(
        RETRY_RETURN_EXCHANGE,
        "topic",
        {
            durable: true,
            autoDelete: false
        }
    );

    // Only the Notification Service queue
    // receives returned retry messages.
    await channel.bindQueue(
        NOTIFICATION_QUEUE,
        RETRY_RETURN_EXCHANGE,
        "orders.#"
    );

    for (
        let index = 0;
        index < RETRY_DELAYS_MS.length;
        index++
    ) {

        const retryCount = index + 1;

        const queue =
            retryQueueName(retryCount);

        const exchange =
            retryExchangeName(retryCount);

        await channel.assertExchange(
            exchange,
            "topic",
            {
                durable: true,
                autoDelete: false
            }
        );

        await channel.assertQueue(
            queue,
            {
                durable: true,
                exclusive: false,
                autoDelete: false,

                arguments: {
                    "x-queue-type": "quorum",

                    "x-message-ttl":
                        RETRY_DELAYS_MS[index],

                    "x-dead-letter-exchange":
                        RETRY_RETURN_EXCHANGE
                }
            }
        );

        await channel.bindQueue(
            queue,
            exchange,
            "orders.#"
        );
    }

    console.log(
        "[RabbitMQ] Notification retry topology initialized."
    );
}