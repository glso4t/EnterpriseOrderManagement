export interface InboxConfig {
    databasePath: string;
    leaseMilliseconds: number;
}

export class InboxConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "InboxConfigurationError";
    }
}

export function loadInboxConfig(
    env: NodeJS.ProcessEnv = process.env
): InboxConfig {

    const databasePath =
        env.INBOX_DB_PATH ?? "./data/inbox.db";

    if (
        databasePath.trim() === "" ||
        databasePath === ":memory:"
    ) {
        throw new InboxConfigurationError(
            "INBOX_DB_PATH must identify a persistent file."
        );
    }

    const rawLease =
        env.INBOX_LEASE_SECONDS ?? "60";

    const leaseSeconds = Number(rawLease);

    if (
        !/^\d+$/.test(rawLease) ||
        !Number.isInteger(leaseSeconds) ||
        leaseSeconds < 30 ||
        leaseSeconds > 3600
    ) {
        throw new InboxConfigurationError(
            "INBOX_LEASE_SECONDS must be between 30 and 3600."
        );
    }

    return {
        databasePath,
        leaseMilliseconds: leaseSeconds * 1000
    };
}