import test from "node:test";

import assert from "node:assert/strict";

import {
    NotificationHealthState
} from "../dist/health/notificationHealthState.js";

import {
    createHealthServer,
    startHealthServer,
    stopHealthServer
} from "../dist/health/healthServer.js";


// Creates an isolated HTTP server for each test.
async function createTestServer(t) {

    const health =
        new NotificationHealthState();

    const server =
        createHealthServer(health);

    // Port 0 instructs the operating system
    // to select an available port automatically.
    await startHealthServer(
        server,
        0
    );

    // Always release the server after the test.
    t.after(async () => {

        await stopHealthServer(server);
    });

    const address =
        server.address();

    assert.ok(
        address &&
        typeof address === "object"
    );

    const baseUrl =
        `http://127.0.0.1:${address.port}`;

    return {
        health,
        server,
        baseUrl
    };
}


test("liveness endpoint returns HTTP 200 during startup", async (t) => {

    const { baseUrl } =
        await createTestServer(t);

    const response =
        await fetch(`${baseUrl}/health/live`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        200
    );

    assert.deepEqual(body, {
        status: "Healthy"
    });
});


test("readiness endpoint returns HTTP 503 during startup", async (t) => {

    const { baseUrl } =
        await createTestServer(t);

    const response =
        await fetch(`${baseUrl}/health/ready`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        503
    );

    assert.deepEqual(body, {
        status: "Unhealthy",
        state: "starting"
    });
});


test("readiness endpoint returns HTTP 200 when consumer is ready", async (t) => {

    const { baseUrl, health } =
        await createTestServer(t);

    health.markReady();

    const response =
        await fetch(`${baseUrl}/health/ready`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        200
    );

    assert.deepEqual(body, {
        status: "Healthy",
        state: "ready"
    });
});


test("readiness endpoint returns HTTP 503 during recovery", async (t) => {

    const { baseUrl, health } =
        await createTestServer(t);

    health.markReady();

    health.markRecovering();

    const response =
        await fetch(`${baseUrl}/health/ready`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        503
    );

    assert.deepEqual(body, {
        status: "Unhealthy",
        state: "recovering"
    });
});


test("readiness endpoint returns HTTP 200 after recovery", async (t) => {

    const { baseUrl, health } =
        await createTestServer(t);

    health.markReady();

    health.markRecovering();

    const unavailableResponse =
        await fetch(`${baseUrl}/health/ready`);

    assert.equal(
        unavailableResponse.status,
        503
    );

    await unavailableResponse.json();

    health.markReady();

    const recoveredResponse =
        await fetch(`${baseUrl}/health/ready`);

    const body =
        await recoveredResponse.json();

    assert.equal(
        recoveredResponse.status,
        200
    );

    assert.equal(
        body.state,
        "ready"
    );
});


test("liveness remains healthy during consumer recovery", async (t) => {

    const { baseUrl, health } =
        await createTestServer(t);

    health.markRecovering();

    const response =
        await fetch(`${baseUrl}/health/live`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        200
    );

    assert.equal(
        body.status,
        "Healthy"
    );
});


test("readiness returns HTTP 503 during shutdown", async (t) => {

    const { baseUrl, health } =
        await createTestServer(t);

    health.markReady();

    health.markStopping();

    const response =
        await fetch(`${baseUrl}/health/ready`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        503
    );

    assert.deepEqual(body, {
        status: "Unhealthy",
        state: "stopping"
    });
});


test("unknown health endpoint returns HTTP 404", async (t) => {

    const { baseUrl } =
        await createTestServer(t);

    const response =
        await fetch(`${baseUrl}/unknown`);

    const body =
        await response.json();

    assert.equal(
        response.status,
        404
    );

    assert.equal(
        body.status,
        "NotFound"
    );
});


test("unsupported HTTP method returns HTTP 405", async (t) => {

    const { baseUrl } =
        await createTestServer(t);

    const response =
        await fetch(
            `${baseUrl}/health/live`,
            {
                method: "POST"
            }
        );

    const body =
        await response.json();

    assert.equal(
        response.status,
        405
    );

    assert.equal(
        response.headers.get("allow"),
        "GET"
    );

    assert.equal(
        body.status,
        "MethodNotAllowed"
    );
});


test("health responses are JSON and cannot be cached", async (t) => {

    const { baseUrl } =
        await createTestServer(t);

    const response =
        await fetch(`${baseUrl}/health/live`);

    assert.equal(
        response.headers.get("content-type"),
        "application/json; charset=utf-8"
    );

    assert.equal(
        response.headers.get("cache-control"),
        "no-store"
    );

    await response.json();
});


test("health server releases its listener during shutdown", async (t) => {

    const { server } =
        await createTestServer(t);

    assert.equal(
        server.listening,
        true
    );

    await stopHealthServer(server);

    assert.equal(
        server.listening,
        false
    );
});


test("health server rejects startup when port is already occupied", async (t) => {

    const { server } =
        await createTestServer(t);

    const address =
        server.address();

    assert.ok(
        address &&
        typeof address === "object"
    );

    const secondServer =
        createHealthServer(
            new NotificationHealthState()
        );

    t.after(async () => {

        await stopHealthServer(secondServer);
    });

    await assert.rejects(

        () => startHealthServer(
            secondServer,
            address.port
        ),

        {
            code: "EADDRINUSE"
        }
    );

    assert.equal(
        secondServer.listening,
        false
    );
});