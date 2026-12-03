import type {
    OrderIntegrationEvent
} from "../events/orderEvent.js";

export async function handleOrderCreated(
    event: OrderIntegrationEvent
): Promise<void> {
    console.log(
        `[OrderCreated] Order #${event.orderId} received. ` +
        `EventId: ${event.eventId}`
    );
}

export async function handleOrderConfirmed(
    event: OrderIntegrationEvent
): Promise<void> {
    console.log(
        `[OrderConfirmed] Order #${event.orderId} confirmed. ` +
        `EventId: ${event.eventId}`
    );
}

export async function handleOrderCancelled(
    event: OrderIntegrationEvent
): Promise<void> {
    console.log(
        `[OrderCancelled] Order #${event.orderId} cancelled. ` +
        `EventId: ${event.eventId}`
    );
}