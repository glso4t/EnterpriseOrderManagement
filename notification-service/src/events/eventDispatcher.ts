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
    (event: OrderIntegrationEvent) => void;

export type OrderEventHandlers =
    Record<OrderEventType, OrderEventHandler>;

const defaultHandlers: OrderEventHandlers = {
    [OrderEventTypes.Created]: handleOrderCreated,

    [OrderEventTypes.Confirmed]: handleOrderConfirmed,

    [OrderEventTypes.Cancelled]: handleOrderCancelled
};

export function dispatchOrderEvent(
    event: ReceivedOrderEvent,
    handlers: OrderEventHandlers = defaultHandlers
): void {
    const handler = handlers[event.type];

    handler(event.payload);
}