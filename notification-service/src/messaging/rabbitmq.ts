import amqp from "amqplib";

import type {
    RabbitMqConfig
} from "../config/env.js";

export interface RabbitMqConnectionCheckResult {
    queueName: string;
    messageCount: number;
    consumerCount: number;
}

export async function connectRabbitMq(
    config: RabbitMqConfig
) {
    const connection = await amqp.connect(
        {
            protocol: "amqp",
            hostname: config.host,
            port: config.port,
            username: config.username,
            password: config.password,
            vhost: config.virtualHost,
            heartbeat: 15
        },
        {
            timeout: 5000,
            noDelay: true
        }
    );

    connection.on("error", () => {
        console.error(
            "[RabbitMQ] Connection error."
        );
    });

    return connection;
}

export async function checkRabbitMqConnection(
    config: RabbitMqConfig
): Promise<RabbitMqConnectionCheckResult> {

    const connection =
        await connectRabbitMq(config);

    try {
        const channel =
            await connection.createChannel();

        channel.on("error", () => {
            console.error(
                "[RabbitMQ] Channel error."
            );
        });

        try {
            const queueInfo = await channel.checkQueue(
                config.queueName
            );

            return {
                queueName: queueInfo.queue,
                messageCount: queueInfo.messageCount,
                consumerCount: queueInfo.consumerCount
            };
        } finally {
            await channel.close().catch(() => {
                console.warn(
                    "[RabbitMQ] Could not gracefully close channel."
                );
            });
        }
    } finally {
        await connection.close().catch(() => {
            console.warn(
                "[RabbitMQ] Could not gracefully close connection."
            );
        });
    }
}