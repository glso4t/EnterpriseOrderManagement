/**
 * Resolves the API base URL.
 *
 * Supported modes:
 *
 * 1. Absolute HTTP/HTTPS origin:
 *    https://localhost:7287
 *
 * 2. Same-origin:
 *    /
 *
 * The API endpoints already contain /api/v1.
 */
export function resolveApiBaseUrl(
    rawValue: unknown
): string {

    if (
        typeof rawValue !== "string" ||
        rawValue.trim() === ""
    ) {
        throw new Error(
            "VITE_API_BASE_URL is not configured."
        );
    }

    const value = rawValue.trim();

    // Same-origin mode.
    //
    // Returning an empty string allows an endpoint
    // such as /api/v1/orders to remain relative
    // to the current browser origin.
    if (value === "/") {
        return "";
    }

    // Remove unnecessary trailing slashes.
    const normalized =
        value.replace(/\/+$/, "");

    // Accept only an HTTP or HTTPS origin.
    // Reject paths, queries, fragments,
    // whitespace, backslashes and credentials.
    if (!/^https?:\/\/[^/?#\\\s@]+$/i.test(normalized)) {
        throw new Error(
            "VITE_API_BASE_URL must be an HTTP/HTTPS origin or '/'."
        );
    }

    let url: URL;

    try {
        url = new URL(normalized);
    } catch {
        throw new Error(
            "VITE_API_BASE_URL contains an invalid URL."
        );
    }

    // Extra validation after parsing.
    if (
        (url.protocol !== "http:" &&
            url.protocol !== "https:") ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
    ) {
        throw new Error(
            "VITE_API_BASE_URL must be an HTTP/HTTPS origin or '/'."
        );
    }

    // Example:
    // https://localhost:7287/
    // becomes:
    // https://localhost:7287
    return url.origin;
}