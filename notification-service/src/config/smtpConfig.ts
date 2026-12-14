import { z } from "zod";

export interface SmtpConfig {
    host: string;
    port: number;
    from: string;
}

export class SmtpConfigurationError extends Error {
    constructor(message: string) {
        super(message);

        this.name = "SmtpConfigurationError";
    }
}
// Επιτρεπόμενα SMTP hostnames.
// localhost και 127.0.0.1:
// Υποστηρίζουν το υπάρχον local development.
// mailpit:
// Υποστηρίζει το μελλοντικό Docker Compose service.
const allowedMailpitHosts = new Set([
    "127.0.0.1",
    "localhost",
    "mailpit"
]);

export function loadSmtpConfig(
    env: NodeJS.ProcessEnv = process.env
): SmtpConfig {

    // Διατηρούμε το υπάρχον local default.
    const host =
        env.SMTP_HOST ?? "127.0.0.1";

    // Επιτρέπουμε μόνο τα αναμενόμενα Mailpit hostnames.
    // Δεν ενεργοποιούμε ακόμη γενική υποστήριξη
    // production SMTP servers.
    if (!allowedMailpitHosts.has(host)) {
        throw new SmtpConfigurationError(
            "SMTP_HOST must be localhost, 127.0.0.1 or mailpit."
        );
    }

    const rawPort =
        env.SMTP_PORT ?? "1025";

    const port = Number(rawPort);

    // Συνεχίζουμε να υποστηρίζουμε μόνο
    // το SMTP port του Mailpit.
    if (
        !/^\d+$/.test(rawPort) ||
        port !== 1025
    ) {
        throw new SmtpConfigurationError(
            "SMTP_PORT must be 1025 for Mailpit testing."
        );
    }

    const from =
        env.EMAIL_FROM ?? "orders@example.test";

    // Validation της διεύθυνσης αποστολέα.
    const senderResult =
        z.email().safeParse(from);

    if (!senderResult.success) {
        throw new SmtpConfigurationError(
            "EMAIL_FROM must contain a valid email address."
        );
    }

    return {
        host,
        port,
        from: senderResult.data
    };
}