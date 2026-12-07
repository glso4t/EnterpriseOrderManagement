export type SmtpFailureKind =
    | "Transient"
    | "Permanent"
    | "Uncertain";

export class SmtpFailureError extends Error {
    constructor(
        public readonly kind: SmtpFailureKind
    ) {
        super(`SMTP operation failed: ${kind}`);

        this.name = "SmtpFailureError";
    }
}

export function classifySmtpFailure(
    error: unknown
): SmtpFailureKind {

    if (
        typeof error !== "object" ||
        error === null
    ) {
        return "Uncertain";
    }

    const details = error as {
        code?: unknown;
        command?: unknown;
        responseCode?: unknown;
    };

    const command =
        typeof details.command === "string"
            ? details.command.toUpperCase()
            : "";

    const responseCode = details.responseCode;

    // Explicit rejection of the SMTP transaction.
    const messageCommand =
        command === "MAIL FROM" ||
        command === "RCPT TO" ||
        command === "DATA";

    if (
        messageCommand &&
        typeof responseCode === "number" &&
        Number.isInteger(responseCode)
    ) {
        if (
            responseCode >= 400 &&
            responseCode <= 499
        ) {
            return "Transient";
        }

        // Treat ambiguous protocol sequencing
        // errors conservatively.
        if (
            responseCode >= 500 &&
            responseCode <= 599 &&
            responseCode !== 503
        ) {
            return "Permanent";
        }
    }

    // Known connection-stage failures.
    // These occur before sending the email.
    if (
        command === "CONN" &&
        (
            details.code === "ECONNECTION" ||
            details.code === "EDNS" ||
            details.code === "ETIMEDOUT"
        )
    ) {
        return "Transient";
    }

    // Any other error may have occurred
    // after SMTP acceptance.
    return "Uncertain";
}