import {
    OrderEventTypes
} from "../events/orderEvent.js";

import type {
    OrderEventType,
    OrderIntegrationEvent
} from "../events/orderEvent.js";

import type {
    OrderEventHandlers
} from "../events/eventDispatcher.js";

import type {
    EmailSender
} from "../email/emailService.js";

import {
    buildOrderEmail
} from "../email/emailTemplates.js";

export function createOrderHandlers(
    emailSender: EmailSender
): OrderEventHandlers {

    async function sendOrderNotification(
        type: OrderEventType,
        event: OrderIntegrationEvent
    ): Promise<void> {

        const content = buildOrderEmail(
            type,
            event
        );

        await emailSender.send({
            to: event.customer.email,
            eventId: event.eventId,

            subject: content.subject,
            text: content.text,
            html: content.html
        });

        console.log(
            `[OrderNotification] Completed. ` +
            `Type: ${type}, ` +
            `OrderId: ${event.orderId}, ` +
            `EventId: ${event.eventId}`
        );
    }

    return {
        [OrderEventTypes.Created]: async (event) => {
            await sendOrderNotification(
                OrderEventTypes.Created,
                event
            );
        },

        [OrderEventTypes.Confirmed]: async (event) => {
            await sendOrderNotification(
                OrderEventTypes.Confirmed,
                event
            );
        },

        [OrderEventTypes.Cancelled]: async (event) => {
            await sendOrderNotification(
                OrderEventTypes.Cancelled,
                event
            );
        }
    };
}