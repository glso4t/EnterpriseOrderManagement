import test from "node:test";

import assert from "node:assert/strict";

import {
    NotificationHealthState
} from "../dist/health/notificationHealthState.js";


test("initial notification state is starting", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    // Assert
    assert.equal(
        health.currentState,
        "starting"
    );

    assert.equal(
        health.isReady,
        false
    );
});


test("notification service becomes ready after subscription", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    // Act
    health.markReady();

    // Assert
    assert.equal(
        health.currentState,
        "ready"
    );

    assert.equal(
        health.isReady,
        true
    );
});


test("notification service becomes unavailable during recovery", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    health.markReady();

    // Act
    health.markRecovering();

    // Assert
    assert.equal(
        health.currentState,
        "recovering"
    );

    assert.equal(
        health.isReady,
        false
    );
});


test("notification service becomes ready again after recovery", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    health.markReady();

    health.markRecovering();

    // Act
    health.markReady();

    // Assert
    assert.equal(
        health.currentState,
        "ready"
    );

    assert.equal(
        health.isReady,
        true
    );
});


test("notification service becomes unavailable during shutdown", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    health.markReady();

    // Act
    health.markStopping();

    // Assert
    assert.equal(
        health.currentState,
        "stopping"
    );

    assert.equal(
        health.isReady,
        false
    );
});


test("late ready callback cannot override the stopping state", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    health.markStopping();

    // Act
    health.markReady();

    // Assert
    assert.equal(
        health.currentState,
        "stopping"
    );

    assert.equal(
        health.isReady,
        false
    );
});


test("late recovery callback cannot override the stopping state", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    health.markStopping();

    // Act
    health.markRecovering();

    // Assert
    assert.equal(
        health.currentState,
        "stopping"
    );

    assert.equal(
        health.isReady,
        false
    );
});


test("repeated lifecycle updates are idempotent", () => {

    // Arrange
    const health =
        new NotificationHealthState();

    // Act and Assert
    health.markReady();
    health.markReady();

    assert.equal(
        health.currentState,
        "ready"
    );

    health.markRecovering();
    health.markRecovering();

    assert.equal(
        health.currentState,
        "recovering"
    );

    health.markStopping();
    health.markStopping();

    assert.equal(
        health.currentState,
        "stopping"
    );

    assert.equal(
        health.isReady,
        false
    );
});