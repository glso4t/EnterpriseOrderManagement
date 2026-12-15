import {
    createServer
} from "node:http";

import type {
    Server
} from "node:http";

import {
    NotificationHealthState
} from "./notificationHealthState.js";


export function createHealthServer(
    health: NotificationHealthState
): Server {

    return createServer((request, response) => {

        response.setHeader(
            "Content-Type",
            "application/json; charset=utf-8"
        );

        response.setHeader(
            "Cache-Control",
            "no-store"
        );

        // Health endpoints accept GET requests.
        if (request.method !== "GET") {

            response.setHeader(
                "Allow",
                "GET"
            );

            response.writeHead(405);

            response.end(
                JSON.stringify({
                    status: "MethodNotAllowed"
                })
            );

            return;
        }


        // Liveness does not depend on RabbitMQ or SMTP.
        if (request.url === "/health/live") {

            response.writeHead(200);

            response.end(
                JSON.stringify({
                    status: "Healthy"
                })
            );

            return;
        }


        // Readiness depends on the consumer lifecycle.
        if (request.url === "/health/ready") {

            const ready = health.isReady;

            response.writeHead(
                ready ? 200 : 503
            );

            response.end(
                JSON.stringify({
                    status: ready
                        ? "Healthy"
                        : "Unhealthy",

                    state: health.currentState
                })
            );

            return;
        }


        // Unknown route.
        response.writeHead(404);

        response.end(
            JSON.stringify({
                status: "NotFound"
            })
        );
    });
}


export function startHealthServer(
    server: Server,
    port: number
): Promise<void> {

    return new Promise((resolve, reject) => {

        function onError(error: Error): void {

            server.removeListener(
                "listening",
                onListening
            );

            reject(error);
        }

        function onListening(): void {

            server.removeListener(
                "error",
                onError
            );

            resolve();
        }

        server.once(
            "error",
            onError
        );

        server.once(
            "listening",
            onListening
        );

        // The server is intended for local/container probes.
        server.listen(
            port,
            "127.0.0.1"
        );
    });
}


export function stopHealthServer(
    server: Server
): Promise<void> {

    if (!server.listening) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {

        server.close(error => {

            if (error) {
                reject(error);
                return;
            }

            resolve();
        });

        // Close health HTTP connections.
        // This does not close RabbitMQ connections.
        server.closeAllConnections();
    });
}