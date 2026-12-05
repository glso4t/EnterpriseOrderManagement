import {
    loadConfig
} from "./config/env.js";

import {
    loadSmtpConfig,
    SmtpConfigurationError
} from "./config/smtpConfig.js";

import {
    loadInboxConfig,
    InboxConfigurationError
} from "./config/inboxConfig.js";

import {
    openInboxDatabase
} from "./database/database.js";

import {
    InboxRepository
} from "./inbox/inboxRepository.js";

import {
    InboxProcessor
} from "./inbox/inboxProcessor.js";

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

    const inboxConfig = loadInboxConfig();

    const database = openInboxDatabase(
        inboxConfig.databasePath
    );

    try {
        console.log(
            `[NotificationService] Environment: ` +
            `${config.nodeEnv}`
        );

        const repository = new InboxRepository(
            database,
            inboxConfig.leaseMilliseconds
        );

        console.log(
            "[NotificationService] Inbox database initialized."
        );

        const emailService =
            createEmailService(smtpConfig);

        const handlers =
            createOrderHandlers(emailService);

        const inboxProcessor = new InboxProcessor(
            repository,

            (event) =>
                dispatchOrderEvent(event, handlers)
        );

        console.log(
            "[NotificationService] Email service configured."
        );

        console.log(
            "[NotificationService] Starting RabbitMQ consumer..."
        );

        await runConsumer(
            config.rabbitMq,

            (event) =>
                inboxProcessor.process(event)
        );

    } finally {

        database.close();

        console.log(
            "[NotificationService] Inbox database closed."
        );
    }
}

main().catch((error: unknown) => {

    if (
        error instanceof SmtpConfigurationError ||
        error instanceof InboxConfigurationError
    ) {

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