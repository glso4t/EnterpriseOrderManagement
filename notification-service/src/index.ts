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
    loadHealthConfig
} from "./config/healthConfig.js";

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

import {
    NotificationHealthState
} from "./health/notificationHealthState.js";

import {
    createHealthServer,
    startHealthServer,
    stopHealthServer
} from "./health/healthServer.js";


async function main(): Promise<void> {

    console.log(
        "[NotificationService] Starting..."
    );


    // Load and validate application configuration.
    const config =
        loadConfig();

    const smtpConfig =
        loadSmtpConfig();

    const inboxConfig =
        loadInboxConfig();

    const lifecycleConfig =
        loadLifecycleConfig();

    const healthConfig =
        loadHealthConfig();


    // Initialize the SQLite Inbox.
    const database =
        openInboxDatabase(
            inboxConfig.databasePath
        );


    // Install the existing graceful shutdown handlers.
    const shutdown =
        installShutdownHandlers(
            lifecycleConfig.shutdownTimeoutMs
        );


    // Lesson 25:
    // Create the shared application health state.
    const health =
        new NotificationHealthState();

    const healthServer =
        createHealthServer(health);


    // Once shutdown begins, readiness must become false.
    const onShutdownRequested = () => {

        health.markStopping();
    };

    shutdown.signal.addEventListener(
        "abort",
        onShutdownRequested,
        { once: true }
    );


    try {

        // Start the infrastructure HTTP server.
        await startHealthServer(
            healthServer,
            healthConfig.port
        );

        console.log(
            "[Health] Listening on " +
            `127.0.0.1:${healthConfig.port}`
        );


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


        // Preserve the existing recovery supervisor.
        await runWithRecovery(

            async (signal, onReady) => {

                try {

                    await runConsumer(

                        config.rabbitMq,

                        event =>
                            inboxProcessor.process(
                                event
                            ),

                        signal,

                        // Consumer subscription established.
                        () => {

                            if (signal.aborted) {
                                return;
                            }

                            health.markReady();

                            // Preserve recovery supervisor
                            // stable-session tracking.
                            onReady();

                            console.log(
                                "[Health] Consumer ready."
                            );
                        },

                        // Consumer session is unavailable.
                        () => {

                            if (signal.aborted) {

                                health.markStopping();

                            } else {

                                health.markRecovering();
                            }
                        }
                    );

                } finally {

                    // Defensive cleanup:
                    // Never leave readiness enabled
                    // after the session has ended.
                    if (signal.aborted) {

                        health.markStopping();

                    } else {

                        health.markRecovering();
                    }
                }
            },

            shutdown.signal
        );


        console.log(
            "[NotificationService] Consumer stopped."
        );


    } catch (error: unknown) {

        health.markStopping();


        // Preserve the existing fatal cleanup behavior.
        if (
            error instanceof UnsafeCleanupError
        ) {

            console.error(
                "[NotificationService] " +
                "Unsafe cleanup. Forcing process exit."
            );

            // Do not close the SQLite database while
            // an abandoned task may still be using it.
            process.exit(1);
        }

        throw error;


    } finally {

        // Readiness becomes unavailable before
        // releasing the application resources.
        health.markStopping();

        try {

            // Close the infrastructure HTTP server.
            await stopHealthServer(
                healthServer
            );

            console.log(
                "[Health] Server stopped."
            );

        } finally {

            try {

                // The consumer has stopped and its
                // active processing has completed.
                database.close();

                console.log(
                    "[NotificationService] Inbox database closed."
                );

            } finally {

                shutdown.signal.removeEventListener(
                    "abort",
                    onShutdownRequested
                );

                shutdown.dispose();
            }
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