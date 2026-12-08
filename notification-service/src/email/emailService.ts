import nodemailer from "nodemailer";

import type {
    SmtpConfig
} from "../config/smtpConfig.js";

import type {
    EmailContent
} from "./emailTemplates.js";

import {
    classifySmtpFailure,
    SmtpFailureError
} from "./smtpFailure.js";

export interface EmailMessage extends EmailContent {
    to: string;
    eventId: string;
}

export interface EmailSender {
    send(message: EmailMessage): Promise<void>;
}

export interface SmtpMessage {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    messageId: string;
}

export interface SmtpSendResult {
    accepted: readonly unknown[];
    rejected: readonly unknown[];
}

export type SmtpSendOperation =
    (message: SmtpMessage) => Promise<SmtpSendResult>;

export class EmailDeliveryError extends Error {
    constructor(message: string) {
        super(message);

        this.name = "EmailDeliveryError";
    }
}

export class EmailService implements EmailSender {

    constructor(
        private readonly from: string,
        private readonly sendMail: SmtpSendOperation
    ) {}

    async send(message: EmailMessage): Promise<void> {

        const smtpMessage: SmtpMessage = {
            from: this.from,
            to: message.to,
            subject: message.subject,
            text: message.text,
            html: message.html,

            messageId:
                `<${message.eventId.toLowerCase()}@example.test>`
        };

        const result = await this.sendMail(
            smtpMessage
        );

        if (
            result.accepted.length !== 1 ||
            result.rejected.length !== 0
        ) {
            throw new EmailDeliveryError(
                "SMTP did not accept the notification recipient."
            );
        }

        console.log(
            `[EmailService] SMTP accepted notification. ` +
            `EventId: ${message.eventId}`
        );
    }
}

export function createEmailService(
    config: SmtpConfig
): EmailService {

    const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,

        // Local Mailpit only.
        secure: false,
        pool: false,

        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,

        disableFileAccess: true,
        disableUrlAccess: true
    });

    return new EmailService(
        config.from,

        async (message) => {
            try {
                const result =
                    await transporter.sendMail(message);

                return {
                    accepted: result.accepted,
                    rejected: result.rejected
                };

            } catch (error: unknown) {

                throw new SmtpFailureError(
                    classifySmtpFailure(error)
                );
            }
        }
    );
}