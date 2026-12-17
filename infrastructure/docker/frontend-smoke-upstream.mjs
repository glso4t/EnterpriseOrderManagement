import { createServer } from "node:http";


const server = createServer(
    async (request, response) => {

        const chunks = [];

        for await (const chunk of request) {
            chunks.push(chunk);
        }

        const body =
            Buffer.concat(chunks).toString("utf8");

        response.setHeader(
            "Content-Type",
            "application/json"
        );

        response.setHeader(
            "Cache-Control",
            "no-store"
        );


        // Simulate an API endpoint that does not exist.
        if (request.url === "/api/v1/missing") {

            response.writeHead(404);

            response.end(
                JSON.stringify({
                    message: "Upstream not found"
                })
            );

            return;
        }


        // Simulate the attributes of the real refresh cookie.
        // This is NOT a valid authentication token.
        if (
            request.url === "/api/v1/auth/refresh"
            &&
            request.method === "POST"
        ) {
            response.setHeader(
                "Set-Cookie",
                "eom_refresh=smoke-cookie; " +
                "Path=/api/v1/auth; " +
                "HttpOnly; Secure; SameSite=None"
            );
        }


        // Echo request details for proxy assertions.
        response.writeHead(200);

        response.end(
            JSON.stringify({

                method: request.method,

                url: request.url,

                host: request.headers.host,

                forwardedFor:
                    request.headers["x-forwarded-for"],

                forwardedProto:
                    request.headers["x-forwarded-proto"],

                forwardedHost:
                    request.headers["x-forwarded-host"]
                    ?? null,

                forwarded:
                    request.headers.forwarded
                    ?? null,

                origin:
                    request.headers.origin,

                refreshHeader:
                    request.headers["x-refresh-request"],

                authorization:
                    request.headers.authorization,

                cookie:
                    request.headers.cookie,

                body
            })
        );
    }
);


server.listen(8080, "0.0.0.0", () => {

    console.log(
        "[SmokeUpstream] Listening on port 8080."
    );
});


process.on("SIGTERM", () => {

    server.close(() => {

        process.exitCode = 0;
    });

    server.closeAllConnections();
});