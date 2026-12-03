import {
    OrderEventTypes
} from "./orderEvent.js";

import type {
    ReceivedOrderEvent,
    OrderIntegrationEvent,
    OrderEventType
} from "./orderEvent.js";

import {
    handleOrderCreated,
    handleOrderConfirmed,
    handleOrderCancelled
} from "../handlers/orderHandlers.js";

export type OrderEventHandler =
    (event: OrderIntegrationEvent) => Promise<void>;

export type OrderEventHandlers =
    Record<OrderEventType, OrderEventHandler>;

const defaultHandlers: OrderEventHandlers = {
    [OrderEventTypes.Created]: handleOrderCreated,

    [OrderEventTypes.Confirmed]: handleOrderConfirmed,

    [OrderEventTypes.Cancelled]: handleOrderCancelled
};

export async function dispatchOrderEvent(
    event: ReceivedOrderEvent,
    handlers: OrderEventHandlers = defaultHandlers
): Promise<void> {

    const handler = handlers[event.type];

    await handler(event.payload);
}