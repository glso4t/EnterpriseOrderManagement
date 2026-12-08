import {
    InboxDeferredError,
    InboxIdentityConflictError,
    InboxRetryableError,
    InboxTerminalError
} from "../inbox/inboxMessage.js";

import {
    EventValidationError
} from "../events/eventParser.js";

export const RETRY_DELAYS_MS = [
    5000,
    10000,
    20000,
    40000,
    80000
] as const;

export const RETRY_COUNT_HEADER =
    "x-notification-retry-count";

export type FailureDecision =
    | {
        action: "Retry";
        retryCount: number;
        reason: string;
    }
    | {
        action: "DeadLetter";
        reason: string;
    }
    | {
        action: "Stop";
    };

export function decideFailure(
    error: unknown,
    retryCount: unknown
): FailureDecision {

    if (error instanceof EventValidationError) {
        return {
            action: "DeadLetter",
            reason: "INVALID_EVENT"
        };
    }

    if (
        error instanceof InboxIdentityConflictError
    ) {
        return {
            action: "DeadLetter",
            reason: "IDENTITY_CONFLICT"
        };
    }

    if (error instanceof InboxTerminalError) {
        return {
            action: "DeadLetter",
            reason: "TERMINAL_INBOX_FAILURE"
        };
    }

    if (
        error instanceof InboxDeferredError &&
        error.reason === "Uncertain"
    ) {
        return {
            action: "DeadLetter",
            reason: "UNCERTAIN_SMTP_OUTCOME"
        };
    }

    const retryable =
        error instanceof InboxRetryableError ||
        (
            error instanceof InboxDeferredError &&
            error.reason === "Busy"
        );

    if (!retryable) {
        return { action: "Stop" };
    }

    const count =
        retryCount === undefined
            ? 0
            : retryCount;

    if (
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count < 0
    ) {
        return {
            action: "DeadLetter",
            reason: "INVALID_RETRY_METADATA"
        };
    }

    if (count >= RETRY_DELAYS_MS.length) {
        return {
            action: "DeadLetter",
            reason: "RETRY_LIMIT_REACHED"
        };
    }

    return {
        action: "Retry",

        retryCount: count + 1,

        reason:
            error instanceof InboxDeferredError
                ? "INBOX_BUSY"
                : "SMTP_TRANSIENT_FAILURE"
    };
}