import {
    loadConfig
} from "./config/env.js";

import {
    loadSmtpConfig
} from "./config/smtpConfig.js";

import {
    loadInboxConfig
} from "./config/inboxConfig.js";

import {
    loadLifecycleConfig
} from "./config/lifecycleConfig.js";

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

import {
    runWithRecovery
} from "./lifecycle/recoverySupervisor.js";

import {
    installShutdownHandlers
} from "./lifecycle/shutdown.js";

import {
    UnsafeCleanupError
} from "./lifecycle/recoveryPolicy.js";

async function main(): Promise<void> {

    console.log(
        "[NotificationService] Starting..."
    );

    const config =
        loadConfig();

    const smtpConfig =
        loadSmtpConfig();

    const inboxConfig =
        loadInboxConfig();

    const lifecycleConfig =
        loadLifecycleConfig();

    const database =
        openInboxDatabase(
            inboxConfig.databasePath
        );

    const shutdown =
        installShutdownHandlers(
            lifecycleConfig.shutdownTimeoutMs
        );

    try {

        const repository =
            new InboxRepository(

                database,

                inboxConfig.leaseMilliseconds
            );

        const emailService =
            createEmailService(smtpConfig);

        const handlers =
            createOrderHandlers(emailService);

        const inboxProcessor =
            new InboxProcessor(

                repository,

                event =>
                    dispatchOrderEvent(
                        event,
                        handlers
                    )
            );

        console.log(
            "[NotificationService] Inbox initialized."
        );

        console.log(
            "[NotificationService] Recovery supervisor starting."
        );

        await runWithRecovery(

            (signal, onReady) =>

                runConsumer(

                    config.rabbitMq,

                    event =>
                        inboxProcessor.process(
                            event
                        ),

                    signal,

                    onReady
                ),

            shutdown.signal
        );

        console.log(
            "[NotificationService] Consumer stopped."
        );

    } catch (error: unknown) {

        if (
            error instanceof UnsafeCleanupError
        ) {

            console.error(
                "[NotificationService] " +
                "Unsafe cleanup. Forcing process exit."
            );

            // Do not close the database while
            // an abandoned task may still use it.
            // The OS releases process-owned resources.
            process.exit(1);
        }

        throw error;

    } finally {

        try {

            database.close();

            console.log(
                "[NotificationService] Inbox database closed."
            );

        } finally {

            shutdown.dispose();
        }
    }
}

main().catch((error: unknown) => {

    console.error(

        "[NotificationService] Fatal application failure.",

        error instanceof Error
            ? `Error type: ${error.name}`
            : "Unknown error"
    );

    process.exitCode = 1;
});