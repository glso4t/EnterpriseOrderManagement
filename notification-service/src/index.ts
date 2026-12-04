import {
    loadConfig
} from "./config/env.js";

import {
    loadSmtpConfig,
    SmtpConfigurationError
} from "./config/smtpConfig.js";

import {
    createEmailService
} from "./email/emailService.js";

import {
    createOrderHandlers
} from "./handlers/orderHandlers.js";

import {
    dispatchOrderEvent
} from "./events/eventDispatcher.js";

import {
    runConsumer
} from "./messaging/consumer.js";

async function main(): Promise<void> {

    console.log(
        "[NotificationService] Starting..."
    );

    const config = loadConfig();

    const smtpConfig = loadSmtpConfig();

    console.log(
        `[NotificationService] Environment: ${config.nodeEnv}`
    );

    const emailService =
        createEmailService(smtpConfig);

    const handlers =
        createOrderHandlers(emailService);

    console.log(
        "[NotificationService] Email service configured."
    );

    console.log(
        "[NotificationService] Starting RabbitMQ consumer..."
    );

    await runConsumer(
        config.rabbitMq,

        (event) =>
            dispatchOrderEvent(event, handlers)
    );
}

main().catch((error: unknown) => {

    if (error instanceof SmtpConfigurationError) {
        console.error(
            `[NotificationService] ${error.message}`
        );

    } else if (error instanceof Error) {
        const safeConfigError =
            error.message.startsWith(
                "Missing required environment variable:"
            ) ||
            error.message ===
                "RABBITMQ_PORT must be an integer between 1 and 65535." ||
            error.message ===
                "RABBITMQ_PREFETCH must be an integer between 1 and 100.";

        if (safeConfigError) {
            console.error(
                `[NotificationService] ${error.message}`
            );
        } else {
            console.error(
                "[NotificationService] Consumer stopped unexpectedly.",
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