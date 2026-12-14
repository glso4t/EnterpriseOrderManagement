import test from "node:test";

import assert from "node:assert/strict";

import {
    resolveApiBaseUrl
} from "../src/config/apiBaseUrl.ts";


test("preserves the local development API origin", () => {

    const result =
        resolveApiBaseUrl(
            "https://localhost:7287"
        );

    assert.equal(
        result,
        "https://localhost:7287"
    );
});


test("normalizes trailing slashes", () => {

    const result =
        resolveApiBaseUrl(
            "https://localhost:7287///"
        );

    assert.equal(
        result,
        "https://localhost:7287"
    );
});


test("supports same-origin API requests", () => {

    const result =
        resolveApiBaseUrl("/");

    assert.equal(result, "");
});


test("builds a direct API request URL", () => {

    const baseUrl =
        resolveApiBaseUrl(
            "https://localhost:7287"
        );

    const endpoint =
        "/api/v1/orders";

    assert.equal(
        `${baseUrl}${endpoint}`,
        "https://localhost:7287/api/v1/orders"
    );
});


test("builds a relative same-origin API request URL", () => {

    const baseUrl =
        resolveApiBaseUrl("/");

    const endpoint =
        "/api/v1/orders";

    assert.equal(
        `${baseUrl}${endpoint}`,
        "/api/v1/orders"
    );
});


test("accepts a valid HTTP origin", () => {

    assert.equal(
        resolveApiBaseUrl(
            "http://localhost:5269"
        ),
        "http://localhost:5269"
    );
});


test("rejects missing API base URL configuration", () => {

    for (const value of [
        undefined,
        null,
        "",
        "   "
    ]) {
        assert.throws(
            () => resolveApiBaseUrl(value),
            /VITE_API_BASE_URL is not configured/
        );
    }
});


test("rejects unsupported URL configurations", () => {

    const invalidValues = [
        "//example.com",
        "localhost:7287",
        "ftp://example.com",
        "javascript:alert(1)",
        "https://",
        "/api/v1",
        "https://example.com/api/v1",
        "https://example.com?token=secret",
        "https://example.com#fragment",
        "https://user:password@example.com",
        "https://localhost:99999"
    ];

    for (const value of invalidValues) {

        assert.throws(
            () => resolveApiBaseUrl(value),
            /VITE_API_BASE_URL/
        );
    }
});