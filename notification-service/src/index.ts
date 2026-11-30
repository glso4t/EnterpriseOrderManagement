import { loadConfig } from "./config/env.js";

import {
    checkRabbitMqConnection
} from "./messaging/rabbitmq.js";

async function main(): Promise<void> {
    console.log(
        "[NotificationService] Starting..."
    );

    const config = loadConfig();

    console.log(
        `[NotificationService] Environment: ${config.nodeEnv}`
    );

    console.log(
        "[RabbitMQ] Checking broker and queue..."
    );

    const result = await checkRabbitMqConnection(
        config.rabbitMq
    );

    console.log(
        "[RabbitMQ] Connection successful."
    );

    console.log(
        `[RabbitMQ] Queue: ${result.queueName}`
    );

    console.log(
        `[RabbitMQ] Ready messages: ${result.messageCount}`
    );

    console.log(
        `[RabbitMQ] Active consumers: ${result.consumerCount}`
    );

    console.log(
        "[NotificationService] Startup check completed."
    );
}

main().catch((error: unknown) => {
    if (error instanceof Error) {
        const safeConfigError =
            error.message.startsWith(
                "Missing required environment variable:"
            ) ||
            error.message ===
                "RABBITMQ_PORT must be an integer between 1 and 65535.";

        if (safeConfigError) {
            console.error(
                `[NotificationService] ${error.message}`
            );
        } else {
            console.error(
                "[NotificationService] RabbitMQ startup check failed.",
                `Error type: ${error.name}`
            );
        }
    } else {
        console.error(
            "[NotificationService] An unexpected error occurred."
        );
    }

    process.exitCode = 1;
});