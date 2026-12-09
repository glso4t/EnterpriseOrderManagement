export const STABLE_SESSION_MS = 30000;

const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30000;

export class RecoverableSessionError extends Error {

    constructor(message: string) {

        super(message);

        this.name = "RecoverableSessionError";
    }
}

export class UnsafeCleanupError extends Error {

    constructor() {

        super("Consumer session cleanup could not be verified.");

        this.name = "UnsafeCleanupError";
    }
}

export function calculateRecoveryDelay(
    attempt: number,
    random: () => number = Math.random
): number {

    if (
        !Number.isSafeInteger(attempt) ||
        attempt < 1
    ) {
        throw new RangeError(
            "Recovery attempt must be positive."
        );
    }

    const exponent = Math.min(
        attempt - 1,
        20
    );

    const nominalDelay = Math.min(
        MAX_DELAY_MS,
        BASE_DELAY_MS * 2 ** exponent
    );

    const jitterFactor =
        0.8 + random() * 0.4;

    return Math.min(
        MAX_DELAY_MS,
        Math.round(
            nominalDelay * jitterFactor
        )
    );
}

export function isRecoverableFailure(
    error: unknown
): boolean {

    if (
        error instanceof RecoverableSessionError
    ) {
        return true;
    }

    if (
        typeof error !== "object" ||
        error === null
    ) {
        return false;
    }

    const details = error as {
        code?: unknown;
        replyCode?: unknown;
    };

    // Recognized transient network failures.
    const networkCodes = [
        "ECONNREFUSED",
        "ECONNRESET",
        "ETIMEDOUT",
        "EPIPE",
        "ENETUNREACH",
        "EHOSTUNREACH",
        "EAI_AGAIN"
    ];

    if (
        typeof details.code === "string" &&
        networkCodes.includes(details.code)
    ) {
        return true;
    }

    // AMQP NOT_FOUND can occur while the API
    // is still initializing its topology.
    return details.code === 404 ||
        details.replyCode === 404;
}