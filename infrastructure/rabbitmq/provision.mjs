import assert from "node:assert/strict";

import { setTimeout as delay }
    from "node:timers/promises";


// ================================================
// TOPOLOGY CONTRACT
// ================================================

const MAIN_EXCHANGE = "enterprise.events";

const MAIN_QUEUE = "notification-service";

const MAIN_ROUTING_KEY = "orders.#";

const DLX = "enterprise.events.dlx";

const DLQ = "notification-service.dlq";

const DEAD_ROUTING_KEY = "notification-service.dead";

const RETRY_RETURN_EXCHANGE =
    "notification-service.retry.return";

const RETRY_DELAYS_MS = [
    5000,
    10000,
    20000,
    40000,
    80000
];


// ================================================
// CONFIGURATION
// ================================================

const mode = process.argv[2] ?? "provision";

const baseUrl = "http://rabbitmq:15672";

const virtualHost = encodeURIComponent("/");

const username =
    process.env.RABBITMQ_USERNAME ?? "eom_dev";

const password =
    process.env.RABBITMQ_PASSWORD;

assert.ok(
    password,
    "RABBITMQ_PASSWORD is required."
);

const authorization =
    "Basic " +
    Buffer.from(
        `${username}:${password}`
    ).toString("base64");


// ================================================
// TOPOLOGY DEFINITIONS
// ================================================

const exchanges = [
    {
        name: MAIN_EXCHANGE,
        type: "topic"
    },
    {
        name: DLX,
        type: "direct"
    },
    {
        name: RETRY_RETURN_EXCHANGE,
        type: "topic"
    }
];

const queues = [
    {
        name: MAIN_QUEUE,
        type: "classic",
        arguments: {}
    },
    {
        name: DLQ,
        type: "classic",
        arguments: {}
    }
];

const bindings = [
    {
        exchange: MAIN_EXCHANGE,
        queue: MAIN_QUEUE,
        routingKey: MAIN_ROUTING_KEY
    },
    {
        exchange: DLX,
        queue: DLQ,
        routingKey: DEAD_ROUTING_KEY
    },
    {
        exchange: RETRY_RETURN_EXCHANGE,
        queue: MAIN_QUEUE,
        routingKey: MAIN_ROUTING_KEY
    }
];


// ================================================
// RETRY TOPOLOGY
// ================================================

for (
    let index = 0;
    index < RETRY_DELAYS_MS.length;
    index++
) {

    const retryCount = index + 1;

    const queueName =
        `notification-service.retry.${retryCount}`;

    const exchangeName =
        `${queueName}.exchange`;


    exchanges.push({
        name: exchangeName,

        type: "topic"
    });


    queues.push({
        name: queueName,

        type: "quorum",

        arguments: {
            "x-queue-type": "quorum",

            "x-message-ttl":
                RETRY_DELAYS_MS[index],

            "x-dead-letter-exchange":
                RETRY_RETURN_EXCHANGE
        }
    });


    bindings.push({
        exchange: exchangeName,

        queue: queueName,

        routingKey: MAIN_ROUTING_KEY
    });
}


// ================================================
// POLICY DEFINITIONS
// ================================================

const policies = [
    {
        name: "notification-dlx",

        pattern: "^notification-service$",

        "apply-to": "queues",

        priority: 10,

        definition: {
            "dead-letter-exchange": DLX,

            "dead-letter-routing-key":
                DEAD_ROUTING_KEY
        }
    },

    {
        name: "notification-retry-safety",

        pattern:
            "^notification-service\\.retry\\.[1-5]$",

        "apply-to": "quorum_queues",

        priority: 20,

        definition: {
            "dead-letter-strategy":
                "at-least-once",

            overflow: "reject-publish"
        }
    }
];


// ================================================
// HTTP API HELPER
// ================================================

async function request(
    method,
    path,
    body,
    allowNotFound = false
) {

    const headers = {
        Authorization: authorization,

        Accept: "application/json"
    };

    if (body !== undefined) {

        headers["Content-Type"] =
            "application/json";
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

            signal:
                AbortSignal.timeout(30000)
        }
    );


    if (
        response.status === 404 &&
        allowNotFound
    ) {

        await response.arrayBuffer();

        return null;
    }


    const content = await response.text();

    if (!response.ok) {

        throw new Error(
            `${method} ${path} failed ` +
            `with HTTP ${response.status}: ` +
            content.slice(0, 500)
        );
    }


    return content
        ? JSON.parse(content)
        : null;
}


// ================================================
// RESOURCE PATHS
// ================================================

function exchangePath(name) {

    return (
        `/api/exchanges/${virtualHost}/` +
        encodeURIComponent(name)
    );
}


function queuePath(name) {

    return (
        `/api/queues/${virtualHost}/` +
        encodeURIComponent(name)
    );
}


function policyPath(name) {

    return (
        `/api/policies/${virtualHost}/` +
        encodeURIComponent(name)
    );
}


function bindingPath(binding) {

    return (
        `/api/bindings/${virtualHost}/e/` +
        encodeURIComponent(binding.exchange) +
        "/q/" +
        encodeURIComponent(binding.queue)
    );
}


// ================================================
// AUTHENTICATION
// ================================================

async function checkAuthentication() {

    const user = await request(
        "GET",
        "/api/whoami"
    );

    assert.equal(
        user.name,
        username
    );

    console.log(
        "[PASS] RabbitMQ Management API authentication."
    );
}


// ================================================
// EXCHANGE VERIFICATION
// ================================================

function assertExchange(actual, expected) {

    assert.ok(
        actual,
        `Missing exchange: ${expected.name}`
    );

    assert.equal(
        actual.type,
        expected.type,
        `Unexpected exchange type: ${expected.name}`
    );

    assert.equal(
        actual.durable,
        true
    );

    assert.equal(
        actual.auto_delete,
        false
    );

    assert.equal(
        actual.internal,
        false
    );

    assert.deepEqual(
        actual.arguments ?? {},
        {}
    );
}


async function ensureExchange(exchange) {

    const path =
        exchangePath(exchange.name);

    const existing = await request(
        "GET",
        path,
        undefined,
        true
    );

    if (existing !== null) {

        assertExchange(
            existing,
            exchange
        );

        console.log(
            `[UNCHANGED] Exchange: ${exchange.name}`
        );

        return;
    }


    await request(
        "PUT",
        path,
        {
            type: exchange.type,

            durable: true,

            auto_delete: false,

            internal: false,

            arguments: {}
        }
    );


    assertExchange(
        await request("GET", path),
        exchange
    );

    console.log(
        `[CREATED] Exchange: ${exchange.name}`
    );
}


// ================================================
// QUEUE VERIFICATION
// ================================================

function assertQueue(actual, expected) {

    assert.ok(
        actual,
        `Missing queue: ${expected.name}`
    );

    assert.equal(
        actual.type,
        expected.type,
        `Unexpected queue type: ${expected.name}`
    );

    assert.equal(
        actual.durable,
        true
    );

    assert.equal(
        actual.auto_delete,
        false
    );

    assert.equal(
        actual.exclusive,
        false
    );


    const actualArguments = {
        ...(actual.arguments ?? {})
    };


    // A classic queue can have its type selected
    // explicitly or through the broker default.
    if (
        expected.type === "classic" &&
        actualArguments["x-queue-type"] === "classic"
    ) {

        delete actualArguments["x-queue-type"];
    }


    assert.deepEqual(
        actualArguments,

        expected.arguments,

        `Unexpected queue arguments: ${expected.name}`
    );
}


async function ensureQueue(queue) {

    const path =
        queuePath(queue.name);

    const existing = await request(
        "GET",
        path,
        undefined,
        true
    );


    if (existing !== null) {

        assertQueue(
            existing,
            queue
        );

        console.log(
            `[UNCHANGED] Queue: ${queue.name}`
        );

        return;
    }


    // Explicit queue type for newly created queues.
    // Retry queues retain their existing arguments.
    const queueArguments = {
        "x-queue-type": queue.type,

        ...queue.arguments
    };


    await request(
        "PUT",
        path,
        {
            durable: true,

            auto_delete: false,

            arguments: queueArguments
        }
    );


    assertQueue(
        await request("GET", path),
        queue
    );

    console.log(
        `[CREATED] Queue: ${queue.name}`
    );
}


// ================================================
// BINDINGS
// ================================================

function hasExpectedBinding(
    existingBindings,
    expected
) {

    return existingBindings.some(
        binding =>
            binding.source === expected.exchange &&
            binding.destination === expected.queue &&
            binding.destination_type === "queue" &&
            binding.routing_key === expected.routingKey &&
            Object.keys(
                binding.arguments ?? {}
            ).length === 0
    );
}


async function ensureBinding(binding) {

    const path =
        bindingPath(binding);

    const existing = await request(
        "GET",
        path
    );


    if (
        hasExpectedBinding(
            existing,
            binding
        )
    ) {

        console.log(
            `[UNCHANGED] Binding: ` +
            `${binding.exchange} -> ${binding.queue}`
        );

        return;
    }


    await request(
        "POST",
        path,
        {
            routing_key: binding.routingKey,

            arguments: {}
        }
    );


    console.log(
        `[CREATED] Binding: ` +
        `${binding.exchange} -> ${binding.queue}`
    );
}


// ================================================
// POLICIES
// ================================================

function assertPolicy(actual, expected) {

    assert.ok(
        actual,
        `Missing policy: ${expected.name}`
    );

    assert.equal(
        actual.pattern,
        expected.pattern
    );

    assert.equal(
        actual["apply-to"],
        expected["apply-to"]
    );

    assert.equal(
        actual.priority,
        expected.priority
    );

    assert.deepEqual(
        actual.definition,
        expected.definition
    );
}


async function ensurePolicy(policy) {

    const path =
        policyPath(policy.name);

    const existing = await request(
        "GET",
        path,
        undefined,
        true
    );


    // Fail instead of silently changing a policy
    // that may protect existing messages.
    if (existing !== null) {

        assertPolicy(
            existing,
            policy
        );

        console.log(
            `[UNCHANGED] Policy: ${policy.name}`
        );

        return;
    }


    await request(
        "PUT",
        path,
        {
            pattern: policy.pattern,

            "apply-to": policy["apply-to"],

            priority: policy.priority,

            definition: policy.definition
        }
    );


    console.log(
        `[CREATED] Policy: ${policy.name}`
    );
}


// ================================================
// PREFLIGHT VALIDATION
// ================================================

async function checkExistingTopology() {

    // Inspect existing resources before creating
    // new ones. Never delete conflicting resources.

    for (const exchange of exchanges) {

        const existing = await request(
            "GET",
            exchangePath(exchange.name),
            undefined,
            true
        );

        if (existing !== null) {

            assertExchange(
                existing,
                exchange
            );
        }
    }


    for (const queue of queues) {

        const existing = await request(
            "GET",
            queuePath(queue.name),
            undefined,
            true
        );

        if (existing !== null) {

            assertQueue(
                existing,
                queue
            );
        }
    }


    for (const policy of policies) {

        const existing = await request(
            "GET",
            policyPath(policy.name),
            undefined,
            true
        );

        if (existing !== null) {

            assertPolicy(
                existing,
                policy
            );
        }
    }

    console.log(
        "[PASS] Existing topology preflight validation."
    );
}


// ================================================
// EFFECTIVE POLICY VERIFICATION
// ================================================

async function verifyEffectivePolicies() {

    const deadline =
        Date.now() + 20000;


    while (Date.now() < deadline) {

        const mainQueue = await request(
            "GET",
            queuePath(MAIN_QUEUE)
        );

        let ready =
            mainQueue.policy === "notification-dlx";


        for (
            let index = 1;
            index <= RETRY_DELAYS_MS.length;
            index++
        ) {

            const queue = await request(
                "GET",
                queuePath(
                    `notification-service.retry.${index}`
                )
            );

            ready =
                ready &&
                queue.policy ===
                    "notification-retry-safety";
        }


        if (ready) {

            console.log(
                "[PASS] Expected queue policies are active."
            );

            return;
        }

        await delay(500);
    }


    throw new Error(
        "Expected queue policies did not become active."
    );
}


// ================================================
// VERIFY COMPLETE TOPOLOGY
// ================================================

async function verifyTopology() {

    for (const exchange of exchanges) {

        const actual = await request(
            "GET",
            exchangePath(exchange.name)
        );

        assertExchange(
            actual,
            exchange
        );
    }


    for (const queue of queues) {

        const actual = await request(
            "GET",
            queuePath(queue.name)
        );

        assertQueue(
            actual,
            queue
        );
    }


    for (const binding of bindings) {

        const actual = await request(
            "GET",
            bindingPath(binding)
        );

        assert.ok(
            hasExpectedBinding(
                actual,
                binding
            ),

            `Missing binding: ` +
            `${binding.exchange} -> ${binding.queue}`
        );
    }


    for (const policy of policies) {

        const actual = await request(
            "GET",
            policyPath(policy.name)
        );

        assertPolicy(
            actual,
            policy
        );
    }


    await verifyEffectivePolicies();


    console.log(
        `[PASS] ${exchanges.length} exchanges verified.`
    );

    console.log(
        `[PASS] ${queues.length} queues verified.`
    );

    console.log(
        `[PASS] ${bindings.length} required bindings verified.`
    );

    console.log(
        `[PASS] ${policies.length} policies verified.`
    );
}


// ================================================
// PROVISIONING WORKFLOW
// ================================================

async function provisionTopology() {

    await checkExistingTopology();


    // Exchanges must exist before queues
    // can route or dead-letter messages.
    for (const exchange of exchanges) {

        await ensureExchange(exchange);
    }


    // Apply policies before new queues are created.
    for (const policy of policies) {

        await ensurePolicy(policy);
    }


    for (const queue of queues) {

        await ensureQueue(queue);
    }


    for (const binding of bindings) {

        await ensureBinding(binding);
    }


    await verifyTopology();

    console.log(
        "[SUCCESS] RabbitMQ provisioning completed."
    );
}


// ================================================
// SMOKE TEST HELPERS
// ================================================

async function publishTestMessage(
    exchange,
    routingKey,
    messageId
) {

    const result = await request(
        "POST",

        `${exchangePath(exchange)}/publish`,

        {
            properties: {
                delivery_mode: 2,

                message_id: messageId,

                content_type: "text/plain"
            },

            routing_key: routingKey,

            payload: messageId,

            payload_encoding: "string"
        }
    );

    assert.equal(
        result.routed,
        true,

        `Test message was not routed: ${messageId}`
    );
}


async function getMessages(
    queue,
    ackMode
) {

    return request(
        "POST",

        `${queuePath(queue)}/get`,

        {
            count: 1,

            ackmode: ackMode,

            encoding: "auto",

            truncate: 10000
        }
    );
}


async function waitForMessage(
    queue,
    expectedId,
    ackMode = "ack_requeue_false",
    timeoutMs = 30000
) {

    const deadline =
        Date.now() + timeoutMs;


    while (Date.now() < deadline) {

        const messages = await getMessages(
            queue,
            ackMode
        );


        if (messages.length > 0) {

            assert.equal(
                messages[0].properties.message_id,
                expectedId
            );

            assert.equal(
                messages[0].payload,
                expectedId
            );

            return messages[0];
        }


        await delay(500);
    }


    throw new Error(
        `Timed out waiting for message in ${queue}.`
    );
}


// ================================================
// SMOKE TESTS
// ================================================

async function runSmokeTests() {

    const testId =
        process.env.EOM_SMOKE_TEST_ID;


    // This mode is destructive to consumed messages.
    // Only the isolated smoke-test project may use it.
    assert.ok(
        testId && /^[a-f0-9]{32}$/.test(testId),

        "Smoke mode requires an isolated test ID."
    );


    await verifyTopology();


    // Additional guard: the broker must have
    // no active application consumers or messages.
    for (const queue of queues) {

        const actual = await request(
            "GET",
            queuePath(queue.name)
        );

        assert.equal(
            actual.consumers,
            0,

            `Active consumer found in ${queue.name}.`
        );

        assert.equal(
            actual.messages,
            0,

            `Queue must be empty: ${queue.name}`
        );
    }


    // ============================================
    // TEST A - Main exchange routing
    // ============================================

    const mainId =
        `${testId}-main`;

    await publishTestMessage(
        MAIN_EXCHANGE,
        "orders.smoke",
        mainId
    );

    await waitForMessage(
        MAIN_QUEUE,
        mainId
    );

    console.log(
        "[PASS] Main exchange routed the test message."
    );


    // ============================================
    // TEST B - Main queue dead-letter policy
    // ============================================

    const deadId =
        `${testId}-dead`;

    await publishTestMessage(
        MAIN_EXCHANGE,
        "orders.smoke",
        deadId
    );


    // Reject without requeue.
    await waitForMessage(
        MAIN_QUEUE,

        deadId,

        "reject_requeue_false"
    );


    const deadMessage = await waitForMessage(
        DLQ,
        deadId
    );

    assert.ok(
        deadMessage.properties.headers?.["x-death"]
    );

    console.log(
        "[PASS] Rejected main-queue message reached DLQ."
    );


    // ============================================
    // TEST C - Retry TTL and return exchange
    // ============================================

    const retryId =
        `${testId}-retry`;

    await publishTestMessage(
        "notification-service.retry.1.exchange",

        "orders.smoke",

        retryId
    );


    const returnedMessage =
        await waitForMessage(
            MAIN_QUEUE,

            retryId,

            "ack_requeue_false",

            30000
        );


    const deaths =
        returnedMessage.properties.headers?.["x-death"];

    assert.ok(
        Array.isArray(deaths)
    );

    assert.ok(
        deaths.some(
            death =>
                death.queue ===
                    "notification-service.retry.1" &&
                death.reason === "expired"
        ),

        "Expected retry queue TTL expiration."
    );


    console.log(
        "[PASS] Retry message returned after TTL expiration."
    );


    console.log(
        "[SUCCESS] RabbitMQ routing smoke tests completed."
    );
}


// ================================================
// MAIN EXECUTION
// ================================================

async function main() {

    await checkAuthentication();


    switch (mode) {

        case "provision":

            await provisionTopology();

            break;


        case "verify":

            await verifyTopology();

            break;


        case "smoke":

            await runSmokeTests();

            break;


        default:

            throw new Error(
                `Unknown provisioning mode: ${mode}`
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