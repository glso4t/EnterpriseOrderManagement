import assert from "node:assert/strict";

import { lookup } from "node:dns/promises";

import { createConnection } from "node:net";

import { once } from "node:events";

import { createInterface } from "node:readline";

import { setTimeout as delay } from "node:timers/promises";


// ================================================
// CONFIGURATION
// ================================================

const mode = process.argv[2];

const testId = process.env.SMOKE_TEST_ID;

assert.ok(
    testId && /^[a-f0-9]{32}$/.test(testId),
    "A valid SMOKE_TEST_ID is required."
);

const queueName = `eom-smoke-${testId}`;

const exchangeName = `eom-smoke-exchange-${testId}`;

const messagePayload = `Infrastructure smoke test ${testId}`;

const emailSubject = `EOM Lesson 29 - ${testId}`;

const emailBody = `Infrastructure email persistence ${testId}`;

const rabbitBaseUrl = "http://rabbitmq:15672";

const mailpitBaseUrl = "http://mailpit:8025";

const virtualHost = encodeURIComponent("/");

const queuePath =
    `/api/queues/${virtualHost}/${queueName}`;

const exchangePath =
    `/api/exchanges/${virtualHost}/${exchangeName}`;


// ================================================
// DNS AND TCP CONNECTIVITY
// ================================================

async function checkTcpConnectivity(host, port) {

    const address = await lookup(host);

    assert.ok(
        address.address,
        `DNS lookup failed for ${host}.`
    );

    const socket = createConnection({
        host,
        port
    });

    socket.setTimeout(5000, () => {
        socket.destroy(
            new Error(`TCP timeout: ${host}:${port}`)
        );
    });

    try {

        await once(socket, "connect");

        console.log(
            `[PASS] DNS and TCP: ${host}:${port}`
        );

    } finally {

        socket.destroy();
    }
}


// ================================================
// HTTP HELPER
// ================================================

async function request(
    baseUrl,
    path,
    method = "GET",
    body,
    authorization
) {

    const headers = {
        Accept: "application/json"
    };

    if (authorization) {
        headers.Authorization = authorization;
    }

    if (body !== undefined) {
        headers["Content-Type"] = "application/json";
    }

    const response = await fetch(
        `${baseUrl}${path}`,
        {
            method,

            headers,

            body:
                body === undefined
                    ? undefined
                    : JSON.stringify(body),

            redirect: "error",

            signal: AbortSignal.timeout(35000)
        }
    );

    const content = await response.text();

    assert.ok(
        response.ok,
        `${method} ${path} failed with HTTP ${response.status}.`
    );

    return content
        ? JSON.parse(content)
        : null;
}


// ================================================
// RABBITMQ MANAGEMENT API
// ================================================

async function rabbitRequest(
    path,
    method = "GET",
    body
) {

    const password =
        process.env.SMOKE_RABBITMQ_PASSWORD;

    assert.ok(
        password,
        "SMOKE_RABBITMQ_PASSWORD is required."
    );

    const credentials = Buffer.from(
        `eom_dev:${password}`
    ).toString("base64");

    return request(
        rabbitBaseUrl,
        path,
        method,
        body,
        `Basic ${credentials}`
    );
}


// Verify access using the expected RabbitMQ user.
async function checkRabbitAuthentication() {

    const user = await rabbitRequest(
        "/api/whoami"
    );

    assert.equal(
        user.name,
        "eom_dev"
    );

    console.log(
        "[PASS] RabbitMQ Management API authentication."
    );
}


// ================================================
// RABBITMQ - CREATE PERSISTENT TEST DATA
// ================================================

async function seedRabbitMq() {

    await checkTcpConnectivity(
        "rabbitmq",
        5672
    );

    await checkTcpConnectivity(
        "rabbitmq",
        15672
    );

    await checkRabbitAuthentication();


    // Create a dedicated durable direct exchange.
    await rabbitRequest(
        exchangePath,
        "PUT",
        {
            type: "direct",

            durable: true,

            auto_delete: false,

            internal: false,

            arguments: {}
        }
    );


    // Create a dedicated durable quorum queue.
    await rabbitRequest(
        queuePath,
        "PUT",
        {
            durable: true,

            auto_delete: false,

            arguments: {
                "x-queue-type": "quorum"
            }
        }
    );


    // Bind the queue to the test exchange.
    await rabbitRequest(
        `/api/bindings/${virtualHost}/e/${exchangeName}/q/${queueName}`,
        "POST",
        {
            routing_key: queueName,

            arguments: {}
        }
    );


    const queue = await rabbitRequest(
        queuePath
    );

    assert.equal(
        queue.durable,
        true
    );

    assert.equal(
        queue.type,
        "quorum"
    );

    console.log(
        "[PASS] Durable quorum queue created."
    );


    // Publish a persistent test message.
    const result = await rabbitRequest(
        `${exchangePath}/publish`,
        "POST",
        {
            properties: {
                delivery_mode: 2,

                content_type: "text/plain",

                message_id: testId
            },

            routing_key: queueName,

            payload: messagePayload,

            payload_encoding: "string"
        }
    );

    assert.equal(
        result.routed,
        true
    );

    console.log(
        "[PASS] Persistent RabbitMQ message published."
    );


    // Verify that the message is retrievable,
    // but requeue it for the persistence test.
    await verifyRabbitMessage(
        "ack_requeue_true"
    );

    console.log(
        "[PASS] Test message available before recreation."
    );
}


// ================================================
// RABBITMQ - VERIFY PERSISTENCE
// ================================================

async function verifyRabbitMessage(ackMode) {

    const messages = await rabbitRequest(
        `${queuePath}/get`,
        "POST",
        {
            count: 1,

            ackmode: ackMode,

            encoding: "auto",

            truncate: 10000
        }
    );

    assert.ok(
        Array.isArray(messages)
    );

    assert.equal(
        messages.length,
        1,
        "Expected exactly one test message."
    );

    const message = messages[0];

    assert.equal(
        message.payload,
        messagePayload
    );

    assert.equal(
        message.properties.message_id,
        testId
    );

    assert.equal(
        message.properties.delivery_mode,
        2
    );
}


async function verifyRabbitMq() {

    await checkTcpConnectivity(
        "rabbitmq",
        5672
    );

    await checkRabbitAuthentication();

    const queue = await rabbitRequest(
        queuePath
    );

    assert.equal(
        queue.type,
        "quorum"
    );

    assert.equal(
        queue.durable,
        true
    );


    // Retrieve and remove the test message.
    await verifyRabbitMessage(
        "ack_requeue_false"
    );


    const remaining = await rabbitRequest(
        `${queuePath}/get`,
        "POST",
        {
            count: 1,

            ackmode: "ack_requeue_false",

            encoding: "auto",

            truncate: 10000
        }
    );

    assert.equal(
        remaining.length,
        0
    );

    console.log(
        "[PASS] RabbitMQ message survived container recreation."
    );
}


// ================================================
// MAILPIT - REAL SMTP COMMUNICATION
// ================================================

async function sendSmtpEmail() {

    const socket = createConnection({
        host: "mailpit",
        port: 1025
    });

    socket.setTimeout(10000, () => {

        socket.destroy(
            new Error("SMTP connection timed out.")
        );
    });

    const lines = createInterface({
        input: socket,

        crlfDelay: Infinity
    });

    const iterator =
        lines[Symbol.asyncIterator]();


    // Read SMTP replies, including multiline replies.
    async function readReply(expectedCode) {

        while (true) {

            const result = await iterator.next();

            assert.equal(
                result.done,
                false,
                "SMTP connection closed unexpectedly."
            );

            const line = result.value;

            const match =
                /^(\d{3})([ -])/.exec(line);

            assert.ok(
                match,
                "Invalid SMTP response."
            );

            assert.equal(
                Number(match[1]),
                expectedCode
            );

            // A space indicates the final response line.
            if (match[2] === " ") {
                return;
            }
        }
    }


    async function command(text, expectedCode) {

        socket.write(`${text}\r\n`);

        await readReply(expectedCode);
    }


    try {

        await once(socket, "connect");

        // SMTP greeting.
        await readReply(220);

        await command(
            "EHLO eom-smoke.local",
            250
        );

        await command(
            "MAIL FROM:<orders@example.test>",
            250
        );

        await command(
            "RCPT TO:<customer@example.test>",
            250
        );

        await command(
            "DATA",
            354
        );


        // Construct a small RFC-style email.
        const email = [
            "From: orders@example.test",

            "To: customer@example.test",

            `Subject: ${emailSubject}`,

            `Date: ${new Date().toUTCString()}`,

            `Message-ID: <${testId}@eom-smoke.local>`,

            "MIME-Version: 1.0",

            "Content-Type: text/plain; charset=UTF-8",

            "",

            emailBody,

            "."
        ].join("\r\n");

        socket.write(`${email}\r\n`);

        await readReply(250);

        await command(
            "QUIT",
            221
        );

        console.log(
            "[PASS] Mailpit accepted a real SMTP email."
        );

    } finally {

        lines.close();

        socket.destroy();
    }
}


// ================================================
// MAILPIT - HTTP API VERIFICATION
// ================================================

async function verifyMailpit() {

    const deadline = Date.now() + 30000;

    // Wait until the captured email is available.
    while (Date.now() < deadline) {

        const inbox = await request(
            mailpitBaseUrl,
            "/api/v1/messages?limit=50"
        );

        assert.ok(
            Array.isArray(inbox.messages)
        );

        const matches = inbox.messages.filter(
            message =>
                message.Subject === emailSubject
        );

        if (matches.length > 0) {

            assert.equal(
                matches.length,
                1,
                "Unexpected duplicate smoke-test email."
            );

            const messageId = matches[0].ID;

            const message = await request(
                mailpitBaseUrl,
                `/api/v1/message/${encodeURIComponent(messageId)}`
            );

            assert.equal(
                message.Subject,
                emailSubject
            );

            assert.ok(
                message.Text.includes(emailBody)
            );

            assert.equal(
                message.From.Address,
                "orders@example.test"
            );

            assert.ok(
                message.To.some(
                    recipient =>
                        recipient.Address ===
                        "customer@example.test"
                )
            );

            console.log(
                "[PASS] Stored Mailpit email verified."
            );

            return;
        }

        await delay(500);
    }

    throw new Error(
        "Expected email was not found in Mailpit."
    );
}


async function seedMailpit() {

    await checkTcpConnectivity(
        "mailpit",
        1025
    );

    await checkTcpConnectivity(
        "mailpit",
        8025
    );

    await sendSmtpEmail();

    await verifyMailpit();
}


// ================================================
// MAIN EXECUTION
// ================================================

async function main() {

    switch (mode) {

        case "sql-check":

            await checkTcpConnectivity(
                "sqlserver",
                1433
            );

            break;


        case "rabbit-seed":

            await seedRabbitMq();

            break;


        case "rabbit-verify":

            await verifyRabbitMq();

            break;


        case "mail-seed":

            await seedMailpit();

            break;


        case "mail-verify":

            await checkTcpConnectivity(
                "mailpit",
                8025
            );

            await verifyMailpit();

            console.log(
                "[PASS] Mailpit email survived container recreation."
            );

            break;


        default:

            throw new Error(
                `Unknown smoke-test mode: ${mode}`
            );
    }
}


try {

    await main();

} catch (error) {

    console.error(
        `[FAIL] ${error.message}`
    );

    process.exitCode = 1;
}