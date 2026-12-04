import {
    OrderEventTypes
} from "../events/orderEvent.js";

import type {
    OrderEventType,
    OrderIntegrationEvent
} from "../events/orderEvent.js";

export interface EmailContent {
    subject: string;
    text: string;
    html: string;
}

interface TemplateDefinition {
    subjectSuffix: string;
    title: string;
    description: string;
    status: string;
    color: string;
}

const templates: Record<
    OrderEventType,
    TemplateDefinition
> = {
    [OrderEventTypes.Created]: {
        subjectSuffix: "received",
        title: "Order received",
        description:
            "Your order has been created successfully.",
        status: "Created",
        color: "#2563eb"
    },

    [OrderEventTypes.Confirmed]: {
        subjectSuffix: "confirmed",
        title: "Order confirmed",
        description:
            "Your order has been confirmed successfully.",
        status: "Confirmed",
        color: "#15803d"
    },

    [OrderEventTypes.Cancelled]: {
        subjectSuffix: "cancelled",
        title: "Order cancelled",
        description:
            "Your order has been cancelled.",
        status: "Cancelled",
        color: "#b91c1c"
    }
};

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function buildOrderEmail(
    type: OrderEventType,
    event: OrderIntegrationEvent
): EmailContent {

    const template = templates[type];

    const subject =
        `Order #${event.orderId} ` +
        template.subjectSuffix;

    const amount =
        event.totalAmount.toFixed(2);

    const customerName =
        escapeHtml(event.customer.name);

    const occurredOnUtc =
        new Date(event.occurredOnUtc).toISOString();

    const text = [
        template.title,
        "",
        `Hello ${event.customer.name},`,
        "",
        template.description,
        "",
        `Order number: #${event.orderId}`,
        `Status: ${template.status}`,
        `Total amount: ${amount}`,
        `Event time: ${occurredOnUtc}`,
        "",
        "Thank you,",
        "Enterprise Order Management Team"
    ].join("\n");

    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport"
            content="width=device-width, initial-scale=1">
    <title>${subject}</title>
</head>
<body style="
    margin: 0;
    padding: 24px;
    background-color: #f1f5f9;
    font-family: Arial, sans-serif;
    color: #334155;
">
    <div style="
        max-width: 600px;
        margin: 0 auto;
        background-color: #ffffff;
    ">
        <div style="
            padding: 24px;
            background-color: #1e293b;
            color: #ffffff;
        ">
            <strong>Enterprise Order Management</strong>
        </div>

        <div style="padding: 24px;">
            <h1 style="color: ${template.color};">
                ${template.title}
            </h1>

            <p>Hello ${customerName},</p>

            <p>${template.description}</p>

            <table style="
                width: 100%;
                border-collapse: collapse;
                background-color: #f8fafc;
            ">
                <tr>
                    <td style="padding: 12px;">
                        Order number
                    </td>
                    <td style="padding: 12px;">
                        <strong>#${event.orderId}</strong>
                    </td>
                </tr>
                <tr>
                    <td style="padding: 12px;">
                        Status
                    </td>
                    <td style="
                        padding: 12px;
                        color: ${template.color};
                    ">
                        <strong>${template.status}</strong>
                    </td>
                </tr>
                <tr>
                    <td style="padding: 12px;">
                        Total amount
                    </td>
                    <td style="padding: 12px;">
                        <strong>${amount}</strong>
                    </td>
                </tr>
                <tr>
                    <td style="padding: 12px;">
                        Event time
                    </td>
                    <td style="padding: 12px;">
                        ${occurredOnUtc}
                    </td>
                </tr>
            </table>

            <p>Thank you,</p>

            <p>Enterprise Order Management Team</p>
        </div>

        <div style="
            padding: 16px;
            background-color: #f8fafc;
            color: #64748b;
            font-size: 12px;
        ">
            This is an automated order notification.
        </div>
    </div>
</body>
</html>`;

    return {
        subject,
        text,
        html
    };
}