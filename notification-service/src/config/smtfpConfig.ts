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

export function loadSmtpConfig(
    env: NodeJS.ProcessEnv = process.env
): SmtpConfig {

    const host = env.SMTP_HOST ?? "127.0.0.1";

    // Local development only.
    if (
        host !== "127.0.0.1" &&
        host !== "localhost"
    ) {
        throw new SmtpConfigurationError(
            "SMTP_HOST must be a local Mailpit host."
        );
    }

    const rawPort = env.SMTP_PORT ?? "1025";

    const port = Number(rawPort);

    if (
        !/^\d+$/.test(rawPort) ||
        port !== 1025
    ) {
        throw new SmtpConfigurationError(
            "SMTP_PORT must be 1025 for local Mailpit testing."
        );
    }

    const from = env.EMAIL_FROM ??
        "orders@example.test";

    const senderResult = z.email().safeParse(from);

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