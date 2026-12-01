import type {
    OrderIntegrationEvent
} from "../events/orderEvent.js";

export function handleOrderCreated(
    event: OrderIntegrationEvent
): void {
    console.log(
        `[OrderCreated] Order #${event.orderId} received. ` +
        `EventId: ${event.eventId}`
    );
}

export function handleOrderConfirmed(
    event: OrderIntegrationEvent
): void {
    console.log(
        `[OrderConfirmed] Order #${event.orderId} confirmed. ` +
        `EventId: ${event.eventId}`
    );
}

export function handleOrderCancelled(
    event: OrderIntegrationEvent
): void {
    console.log(
        `[OrderCancelled] Order #${event.orderId} cancelled. ` +
        `EventId: ${event.eventId}`
    );
}