import { z } from "zod";

export const OrderEventTypes = {
    Created: "orders.order-created.v2",
    Confirmed: "orders.order-confirmed.v2",
    Cancelled: "orders.order-cancelled.v2"
} as const;

export const OrderEventTypeSchema = z.enum([
    OrderEventTypes.Created,
    OrderEventTypes.Confirmed,
    OrderEventTypes.Cancelled
]);

export type OrderEventType =
    z.infer<typeof OrderEventTypeSchema>;

export const CustomerSnapshotSchema = z.object({
    name: z.string().trim().min(1),

    email: z.email()
});

export type CustomerSnapshot =
    z.infer<typeof CustomerSnapshotSchema>;

export const OrderIntegrationEventSchema = z.object({
    eventId: z.uuid(),

    orderId: z.number()
        .int()
        .positive()
        .max(2147483647),

    customerId: z.number()
        .int()
        .positive()
        .max(2147483647),

    customer: CustomerSnapshotSchema,

    totalAmount: z.number()
        .nonnegative(),

    occurredOnUtc: z.iso.datetime({
        offset: true
    }),

    schemaVersion: z.literal(2)
});

export type OrderIntegrationEvent =
    z.infer<typeof OrderIntegrationEventSchema>;

export interface ReceivedOrderEvent {
    type: OrderEventType;
    payload: OrderIntegrationEvent;
}