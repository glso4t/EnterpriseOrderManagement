import type {
    ReceivedOrderEvent,
    OrderIntegrationEvent,
    OrderEventType
} from "./orderEvent.js";

export type OrderEventHandler =
    (event: OrderIntegrationEvent) => Promise<void>;

export type OrderEventHandlers =
    Record<OrderEventType, OrderEventHandler>;

export async function dispatchOrderEvent(
    event: ReceivedOrderEvent,
    handlers: OrderEventHandlers
): Promise<void> {

    const handler = handlers[event.type];

    await handler(event.payload);
}