import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";

import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { setTimeout as delay } from "node:timers/promises";


// ==================================================
// PATHS
// ==================================================

const currentFile =
    fileURLToPath(import.meta.url);

const dockerDirectory =
    path.dirname(currentFile);

const repositoryRoot =
    path.resolve(dockerDirectory, "../..");

const environmentFile =
    path.join(dockerDirectory, "compose.env");


// ==================================================
// CONFIGURATION
// ==================================================

const environment = parseEnv(
    fs.readFileSync(environmentFile, "utf8")
);

const recoveryMode =
    process.argv.includes("--recovery");

const publicOrigin =
    environment.EOM_PUBLIC_ORIGIN ??
    "https://localhost:8443";

const httpsPort = Number(
    environment.EOM_FRONTEND_HTTPS_PORT ??
    "8443"
);

const databaseName =
    "EnterpriseOrderManagementDb";

const adminEmail =
    environment.EOM_ADMIN_EMAIL ??
    "admin@example.test";

const adminPassword =
    environment.EOM_ADMIN_PASSWORD;

const queueName =
    environment.EOM_RABBITMQ_QUEUE ??
    "notification-service";

assert(
    adminPassword,
    "Missing administrator password."
);

assert(
    Number.isInteger(httpsPort) &&
    httpsPort > 0 &&
    httpsPort <= 65535,
    "Invalid HTTPS port."
);

let accessToken = "";
let refreshCookie = "";
let certificate;


// ==================================================
// LOGGING
// ==================================================

function pass(message) {
    console.log(`[PASS] ${message}`);
}

function info(message) {
    console.log(`[INFO] ${message}`);
}


// ==================================================
// DOCKER COMPOSE HELPER
// ==================================================

function compose(...commands) {

    const argumentsList = [

        "compose",

        "--project-name",
        "eom-infra",

        "--project-directory",
        repositoryRoot,

        "--env-file",
        environmentFile,

        "-f",
        path.join(repositoryRoot, "compose.yaml"),

        "-f",
        path.join(repositoryRoot, "compose.init.yaml"),

        "-f",
        path.join(repositoryRoot, "compose.rabbitmq.yaml"),

        "-f",
        path.join(repositoryRoot, "compose.apps.yaml"),

        ...commands
    ];

    // Prevent inherited environment variables
    // from overriding compose.env.

    const dockerEnvironment = {
        ...process.env
    };

    for (const key of Object.keys(environment)) {
        delete dockerEnvironment[key];
    }

    return execFileSync(
        "docker",
        argumentsList,
        {
            cwd: repositoryRoot,

            env: dockerEnvironment,

            encoding: "utf8",

            timeout: 120000,

            maxBuffer: 8 * 1024 * 1024,

            stdio: [
                "ignore",
                "pipe",
                "inherit"
            ]
        }
    ).trim();
}


// ==================================================
// BOUNDED POLLING
// ==================================================

async function waitUntil(
    description,
    action,
    timeoutMs = 120000
) {

    const deadline =
        Date.now() + timeoutMs;

    let lastError;

    while (Date.now() < deadline) {

        try {

            const result = await action();

            if (result) {
                return result;
            }

        } catch (error) {

            lastError = error;
        }

        await delay(1500);
    }

    throw new Error(
        `Timeout waiting for ${description}. ` +
        (lastError?.message ?? "")
    );
}


// ==================================================
// CONTAINER HEALTH CHECKS
// ==================================================

async function waitForHealthy(service) {

    await waitUntil(
        `${service} health`,

        () => {

            const output = compose(
                "ps",
                "--format",
                "json",
                service
            );

            if (!output) {
                return false;
            }

            const parsed =
                JSON.parse(output);

            const container =
                Array.isArray(parsed)
                    ? parsed[0]
                    : parsed;

            return container?.Health === "healthy";
        },

        180000
    );

    pass(`${service} is healthy`);
}


// ==================================================
// HTTPS CERTIFICATE
// ==================================================

function loadCertificate() {

    certificate = compose(
        "exec",
        "-T",
        "frontend",
        "cat",
        "/run/eom-tls/localhost.pem"
    );

    assert(
        certificate.includes(
            "-----BEGIN CERTIFICATE-----"
        ),
        "Invalid HTTPS certificate."
    );

    pass("Local HTTPS certificate loaded");
}


// ==================================================
// SHARED HTTPS REQUEST HELPER
// ==================================================

function sendHttps(
    requestPath,
    {
        method = "GET",
        headers = {},
        body = null,
        timeoutMs = 15000
    } = {}
) {

    return new Promise((resolve, reject) => {

        const requestHeaders = {

            Host: `localhost:${httpsPort}`,

            ...headers
        };

        const payload =
            body === null
                ? null
                : JSON.stringify(body);

        if (payload !== null) {

            requestHeaders["Content-Type"] =
                "application/json";

            requestHeaders["Content-Length"] =
                Buffer.byteLength(payload);
        }

        const options = {

            hostname: "localhost",

            family: 4,

            servername: "localhost",

            port: httpsPort,

            ca: certificate,

            rejectUnauthorized: true,

            path: requestPath,

            method,

            headers: requestHeaders,

            signal:
                AbortSignal.timeout(timeoutMs)
        };

        const req = https.request(
            options,

            response => {

                let content = "";

                response.setEncoding("utf8");

                response.on("data", chunk => {
                    content += chunk;
                });

                response.on("error", reject);

                response.on("end", () => {

                    resolve({
                        statusCode: response.statusCode,
                        headers: response.headers,
                        content
                    });
                });
            }
        );

        req.on("error", reject);

        if (payload !== null) {
            req.write(payload);
        }

        req.end();
    });
}


// ==================================================
// API REQUEST HELPER
// ==================================================

async function request(
    endpoint,
    body = null,
    expectedStatus = 200
) {

    const headers = {

        "Content-Type": "application/json"
    };

    if (accessToken) {

        headers.Authorization =
            `Bearer ${accessToken}`;
    }

    if (
        refreshCookie &&
        endpoint.startsWith("/auth/")
    ) {

        headers.Cookie =
            refreshCookie;
    }

    if (endpoint === "/auth/refresh") {

        headers.Origin =
            publicOrigin;

        headers["X-Refresh-Request"] =
            "1";
    }

    const result = await sendHttps(
        "/api/v1" + endpoint,

        {
            method:
                body === null ? "GET" : "POST",

            headers,

            body
        }
    );

    assert.equal(
        result.statusCode,
        expectedStatus,
        `${endpoint} returned HTTP ${result.statusCode}; ` +
        `expected HTTP ${expectedStatus}.`
    );

    if (
        endpoint === "/auth/login" ||
        endpoint === "/auth/refresh"
    ) {

        validateRefreshCookie(
            result.headers["set-cookie"]
        );
    }

    if (
        expectedStatus === 401 ||
        !result.content
    ) {

        return null;
    }

    return JSON.parse(result.content);
}


// ==================================================
// REFRESH COOKIE VALIDATION
// ==================================================

function validateRefreshCookie(cookies) {

    const cookie = cookies?.find(
        item => item.startsWith("eom_refresh=")
    );

    assert(
        cookie,
        "Refresh cookie was not returned."
    );

    assert.match(
        cookie,
        /;\s*httponly\b/i
    );

    assert.match(
        cookie,
        /;\s*secure\b/i
    );

    // Matches the existing AuthController.

    assert.match(
        cookie,
        /;\s*samesite=none\b/i
    );

    assert.match(
        cookie,
        /;\s*path=\/api\/v1\/auth(?:;|$)/i
    );

    const nextCookie =
        cookie.split(";")[0];

    assert(
        nextCookie.length > "eom_refresh=".length,
        "Refresh cookie is empty."
    );

    if (refreshCookie) {

        assert.notEqual(
            nextCookie,
            refreshCookie,
            "Refresh cookie was not rotated."
        );
    }

    refreshCookie =
        nextCookie;
}


// ==================================================
// REACT SPA ROUTING
// ==================================================

async function verifyFrontend() {

    const response = await sendHttps(
        "/orders",

        {
            timeoutMs: 10000
        }
    );

    assert.equal(
        response.statusCode,
        200,
        `Frontend returned HTTP ${response.statusCode}.`
    );

    assert(
        response.content.includes('id="root"'),
        "React root element missing."
    );

    pass("HTTPS and React SPA routing");
}


// ==================================================
// SQL SERVER DATABASE QUERY
// ==================================================

function querySql(query) {

    return compose(

        "exec",

        "-T",

        "sqlserver",

        "sh",

        "-ec",

        [
            'SQLCMDPASSWORD="$MSSQL_SA_PASSWORD"',
            '/opt/mssql-tools18/bin/sqlcmd',
            '-S localhost',
            '-U sa',
            '-C',
            '-b',
            '-h -1',
            '-W',
            '-d "$1"',
            '-Q "$2"'
        ].join(" "),

        "sh",

        databaseName,

        "SET NOCOUNT ON; " + query
    );
}


// ==================================================
// OUTBOX VERIFICATION
// ==================================================

async function verifyOutbox(orderId) {

    assert(
        Number.isSafeInteger(orderId) &&
        orderId > 0,
        "Invalid order ID."
    );

    const query = `

        SELECT TOP (1)

            LOWER(
                CONVERT(varchar(36), Id)
            )

        FROM dbo.OutboxMessages

        WHERE JSON_VALUE(
            Content,
            '$.orderId'
        ) = '${orderId}'

        AND Type = 'orders.order-created.v2'

        AND ProcessedOnUtc IS NOT NULL

        AND DeadLetteredOnUtc IS NULL

    `;

    const eventId = await waitUntil(
        "Outbox processing",

        () => {

            const result =
                querySql(query);

            if (
                /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
                    result
                )
            ) {
                return result;
            }

            return false;
        }
    );

    pass("Outbox message processed");

    return eventId;
}


// ==================================================
// SQLITE INBOX VERIFICATION
// ==================================================

function readInboxStatus(eventId) {

    const code = `

        const {
            DatabaseSync
        } = require("node:sqlite");

        const database = new DatabaseSync(
            process.env.INBOX_DB_PATH ||
            "/data/inbox.db",
            {
                readOnly: true
            }
        );

        try {

            const result = database.prepare(
                "SELECT Status " +
                "FROM InboxMessages " +
                "WHERE lower(EventId) = ?"
            ).get(process.argv[1]);

            console.log(
                result?.Status ?? ""
            );

        } finally {

            database.close();
        }
    `;

    return compose(

        "exec",

        "-T",

        "notification",

        "node",

        "--disable-warning=ExperimentalWarning",

        "--input-type=commonjs",

        "-e",

        code,

        eventId
    );
}


// ==================================================
// MAILPIT VERIFICATION
// ==================================================

async function countEmails(orderId, email) {

    // The notification container can reach Mailpit
    // through the internal mail network.

    const code = `

        const response = await fetch(

            "http://mailpit:8025/api/v1/messages?limit=100",

            {
                signal:
                    AbortSignal.timeout(5000)
            }
        );

        if (!response.ok) {

            throw new Error(
                "Mailpit request failed: " +
                response.status
            );
        }

        console.log(
            JSON.stringify(
                await response.json()
            )
        );
    `;

    const output = compose(

        "exec",

        "-T",

        "notification",

        "node",

        "--input-type=module",

        "-e",

        code
    );

    const result =
        JSON.parse(output);

    const messages =
        result.messages ?? [];

    const matches = messages.filter(
        message =>

            message.Subject ===
                `Order #${orderId} received`

            &&

            message.To.some(
                recipient =>
                    recipient.Address === email
            )
    );

    return matches.length;
}


// ==================================================
// RABBITMQ BACKLOG
// ==================================================

function readQueueDepth() {

    const output = compose(

        "exec",

        "-T",

        "rabbitmq",

        "rabbitmqctl",

        "-q",

        "list_queues",

        "-p",

        environment.EOM_RABBITMQ_VHOST ?? "/",

        "name",

        "messages_ready"
    );

    const line = output
        .split(/\r?\n/)
        .find(item =>
            item.trim().split(/\s+/)[0] ===
            queueName
        );

    if (!line) {
        return -1;
    }

    const depth = Number(
        line.trim().split(/\s+/)[1]
    );

    assert(
        Number.isSafeInteger(depth) &&
        depth >= 0,
        "Invalid RabbitMQ queue depth."
    );

    return depth;
}


// ==================================================
// AUTHENTICATION
// ==================================================

async function authenticate() {

    // Unauthorized request.

    await request(
        "/auth/me",
        null,
        401
    );

    pass("Unauthorized access rejected");


    // Administrator login.

    const login = await request(
        "/auth/login",

        {
            email: adminEmail,
            password: adminPassword
        }
    );

    accessToken =
        login.accessToken;

    assert(
        accessToken,
        "Access token missing."
    );

    pass("Administrator login");

    pass("Secure refresh cookie");


    // Authenticated request.

    await request("/auth/me");

    pass("Authenticated API request");


    // Refresh without access token.

    accessToken = "";

    const refresh = await request(
        "/auth/refresh",
        {}
    );

    accessToken =
        refresh.accessToken;

    assert(
        accessToken,
        "Refreshed access token missing."
    );

    await request("/auth/me");

    pass("Refresh token rotation");
}


// ==================================================
// MAIN SYSTEM TEST
// ==================================================

async function runTest() {

    info(
        recoveryMode
            ? "Starting recovery test"
            : "Starting system smoke test"
    );


    // ==============================================
    // INFRASTRUCTURE HEALTH
    // ==============================================

    for (const service of [

        "sqlserver",

        "rabbitmq",

        "mailpit",

        "api",

        "notification",

        "frontend"

    ]) {

        await waitForHealthy(service);
    }


    // ==============================================
    // HTTPS AND AUTHENTICATION
    // ==============================================

    loadCertificate();

    await verifyFrontend();

    await authenticate();


    // ==============================================
    // UNIQUE TEST DATA
    // ==============================================

    const uniqueId =
        randomUUID();

    const email =
        `${uniqueId}@example.test`;


    // ==============================================
    // PRODUCT CREATION
    // ==============================================

    const product = await request(

        "/products",

        {
            name: `Smoke product ${uniqueId}`,

            price: 12.5,

            stock: 10
        },

        201
    );

    pass("Product created");


    // ==============================================
    // CUSTOMER CREATION
    // ==============================================

    const customer = await request(

        "/customers",

        {
            name: "Smoke Test Customer",

            email
        },

        201
    );

    pass("Customer created");


    // ==============================================
    // OPTIONAL FAILURE INJECTION
    // ==============================================

    let order;

    let eventId;

    let initialDepth = 0;

    let notificationStopped = false;

    try {

        if (recoveryMode) {

            compose(
                "stop",
                "notification"
            );

            notificationStopped = true;

            info(
                "Notification Service stopped"
            );

            initialDepth =
                readQueueDepth();

            assert(
                initialDepth >= 0,
                "Main queue was not found."
            );
        }


        // ==========================================
        // ORDER CREATION
        // ==========================================

        order = await request(

            "/orders",

            {
                customerId: customer.id,

                items: [
                    {
                        productId: product.id,
                        quantity: 2
                    }
                ]
            },

            201
        );

        assert(
            Number.isSafeInteger(order.id) &&
            order.id > 0,
            "Invalid order ID."
        );

        pass("Order created");


        // ==========================================
        // ORDER TOTAL VERIFICATION
        // ==========================================

        assert.equal(
            order.totalAmount,
            25
        );

        pass("Order total verified");


        // ==========================================
        // INVENTORY VERIFICATION
        // ==========================================

        const updatedProduct =
            await request(
                `/products/${product.id}`
            );

        assert.equal(
            updatedProduct.stock,
            8
        );

        pass("Inventory updated");


        // ==========================================
        // OUTBOX VERIFICATION
        // ==========================================

        eventId =
            await verifyOutbox(order.id);


        // ==========================================
        // RABBITMQ RECOVERY VERIFICATION
        // ==========================================

        if (recoveryMode) {

            await waitUntil(

                "RabbitMQ backlog",

                () =>
                    readQueueDepth() > initialDepth
            );

            pass(
                "Pending message found in RabbitMQ"
            );

            compose(
                "restart",
                "rabbitmq"
            );

            await waitForHealthy("rabbitmq");

            await waitUntil(

                "Persistent RabbitMQ backlog",

                () =>
                    readQueueDepth() > initialDepth
            );

            pass(
                "Message survived broker restart"
            );
        }

    } finally {

        // Restore the consumer even if an
        // assertion or a request fails.

        if (notificationStopped) {

            compose(
                "start",
                "notification"
            );

            info(
                "Notification Service restarted"
            );
        }
    }


    // ==============================================
    // INBOX PROCESSING
    // ==============================================

    await waitForHealthy("notification");

    await waitUntil(

        "Inbox completion",

        () =>
            readInboxStatus(eventId) ===
            "Completed"
    );

    pass("SQLite Inbox completed");


    // ==============================================
    // EMAIL DELIVERY
    // ==============================================

    await waitUntil(

        "Mailpit delivery",

        async () =>
            await countEmails(
                order.id,
                email
            ) === 1
    );

    pass("Matching email received by Mailpit");


    // ==============================================
    // ADDITIONAL RECOVERY TESTS
    // ==============================================

    if (recoveryMode) {

        // Recreate notification container.

        compose(

            "up",

            "-d",

            "--no-deps",

            "--force-recreate",

            "notification"
        );

        await waitForHealthy("notification");

        assert.equal(
            readInboxStatus(eventId),
            "Completed"
        );

        pass(
            "Inbox survived container recreation"
        );


        // Restart SQL Server.

        compose(
            "restart",
            "sqlserver"
        );

        await waitForHealthy("sqlserver");


        // Restart API.

        compose(
            "restart",
            "api"
        );

        await waitForHealthy("api");


        // Verify persisted order.

        await waitUntil(

            "Order after SQL and API restart",

            async () => {

                const savedOrder =
                    await request(
                        `/orders/${order.id}`
                    );

                return savedOrder.id === order.id;
            }
        );

        pass(
            "Order survived SQL and API restart"
        );
    }


    // ==============================================
    // DUPLICATE EMAIL OBSERVATION
    // ==============================================

    for (let index = 0; index < 5; index++) {

        await delay(1000);

        assert.equal(

            await countEmails(
                order.id,
                email
            ),

            1,

            "Unexpected matching email count."
        );
    }

    pass("No duplicate email observed");


    // ==============================================
    // FINAL RESULTS
    // ==============================================

    console.log("");

    console.log("=====================================");

    console.log(
        recoveryMode
            ? "RECOVERY TEST PASSED"
            : "SYSTEM TEST PASSED"
    );

    console.log("=====================================");

    console.log(`Order ID: ${order.id}`);

    console.log(`Event ID: ${eventId}`);

    console.log(`Recipient: ${email}`);
}


// ==================================================
// ENTRY POINT
// ==================================================

try {

    await runTest();

} catch (error) {

    console.error("");

    console.error("[FAIL] System test failed.");

    console.error(
        error instanceof Error
            ? error.message
            : "Unknown error"
    );

    process.exitCode = 1;
}