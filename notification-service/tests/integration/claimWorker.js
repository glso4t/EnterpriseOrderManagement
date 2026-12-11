import {
    openInboxDatabase
} from "../../dist/database/database.js";

import {
    InboxRepository
} from "../../dist/inbox/inboxRepository.js";

const database = openInboxDatabase(
    process.argv[2]
);

const repository = new InboxRepository(
    database,
    60000
);

process.on("message", command => {

    try {

        if (command.action === "claim") {

            const result = repository.tryClaim(
                command.identity
            );

            if (
                result.kind === "Acquired" &&
                command.markSendStarted
            ) {

                repository.markSendStarted(
                    result.claim
                );
            }

            process.send({
                kind: result.kind
            });

        } else if (command.action === "close") {

            database.close();

            process.disconnect();
        }

    } catch (error) {

        process.send({
            kind: "Error",

            error: error instanceof Error
                ? error.name
                : "Unknown"
        });
    }
});

process.send({
    kind: "Ready"
});