import {
    getStoredToken,
    saveToken
} from "../auth/tokenStorage";

import {
    AUTH_SESSION_EXPIRED_EVENT,
    AUTH_TOKEN_REFRESHED_EVENT
} from "../auth/authEvents";

import {
    resolveApiBaseUrl
} from "../config/apiBaseUrl";


let refreshPromise: Promise<string | null> | null = null;

const API_BASE_URL =
    import.meta.env.VITE_API_BASE_URL;

// Support both absolute URLs and same-origin requests.
function getBaseUrl(): string {
    return resolveApiBaseUrl(API_BASE_URL);
}

// Makes an API request and handles authentication,
// refresh tokens and API error responses.
export async function apiRequest<T>(
    endpoint: string,
    options: RequestInit = {}
): Promise<T> {
    const normalizedEndpoint = endpoint.startsWith("/")
        ? endpoint
        : `/${endpoint}`;
    let response = await sendApiRequest(
        normalizedEndpoint,
        options
    );
    // Try to refresh only for protected API requests.
    if (
        response.status === 401 &&
        !isAuthenticationEndpoint(normalizedEndpoint)
    ) {
        const newAccessToken =
            await refreshAccessToken();
        if (!newAccessToken) {
            window.dispatchEvent(
                new Event(AUTH_SESSION_EXPIRED_EVENT)
            );
        } else {
            // Retry the original request exactly once.
            response = await sendApiRequest(
                normalizedEndpoint,
                options
            );
            // If it still returns 401, end the session.
            if (response.status === 401) {
                window.dispatchEvent(
                    new Event(
                        AUTH_SESSION_EXPIRED_EVENT
                    )
                );
            }
        }
    }
    if (!response.ok) {
        throw new Error(
            await getApiErrorMessage(response)
        );
    }
    if (response.status === 204) {
        return undefined as T;
    }
    const responseText =
        await response.text();
    if (!responseText.trim()) {
        return undefined as T;
    }
    return JSON.parse(responseText) as T;
}



// Extracts a meaningful error message from
// an API response.
async function getApiErrorMessage(
    response: Response
): Promise<string> {
    if (response.status === 401) {
        return "401 Unauthorized: the token is missing, invalid or expired.";
    }
    if (response.status === 403) {
        return "403 Forbidden: Admin role is required for this operation.";
    }
    try {
        const body: unknown =
            await response.json();
        if (
            typeof body === "object" &&
            body !== null
        ) {
            const errorBody =
                body as Record<string, unknown>;
            const errors =
                errorBody.errors;
            let validationMessages: string[] = [];
            // ASP.NET Core Identity validation errors.
            // Example:
            // { errors: ["Password requires a digit."] }
            if (Array.isArray(errors)) {
                validationMessages = errors.filter(
                    (message): message is string =>
                        typeof message === "string" &&
                        message.trim().length > 0
                );
            }
            // ASP.NET Core ModelState validation errors.
            // Example:
            // { errors: { Email: ["Invalid email."] } }
            else if (
                typeof errors === "object" &&
                errors !== null
            ) {
                validationMessages = Object.values(
                    errors as Record<string, unknown>
                ).flatMap((value) =>
                    Array.isArray(value)
                        ? value.filter(
                            (message): message is string =>
                                typeof message === "string" &&
                                message.trim().length > 0
                        )
                        : []
                );
            }
            // Return all available validation messages.
            if (validationMessages.length > 0) {
                return validationMessages.join(" ");
            }
            // RFC ProblemDetails response.
            if (
                typeof errorBody.detail === "string" &&
                errorBody.detail.trim().length > 0
            ) {
                return errorBody.detail;
            }
            // Application-specific client error message.
            // Example: Duplicate email during registration.
            if (
                response.status < 500 &&
                typeof errorBody.message === "string" &&
                errorBody.message.trim().length > 0
            ) {
                return errorBody.message;
            }
            // General ProblemDetails title.
            if (
                typeof errorBody.title === "string" &&
                errorBody.title.trim().length > 0
            ) {
                return errorBody.title;
            }
        }
    } catch {
        // The response did not contain readable JSON.
    }
    return `Request failed. HTTP ${response.status}`;
}


function isAuthenticationEndpoint(
    endpoint: string
): boolean {
    return (
        endpoint.startsWith("/api/v1/auth/login") ||
        endpoint.startsWith("/api/v1/auth/register") ||
        endpoint.startsWith("/api/v1/auth/refresh") ||
        endpoint.startsWith("/api/v1/auth/logout")
    );
}

// Returns the headers for API requests,
// including the current user's access token.
function getApiHeaders(
    hasBody: boolean
): HeadersInit {
    const headers: Record<string, string> = {
        Accept: "application/json"
    };
    const token = getStoredToken();
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    if (hasBody) {
        headers["Content-Type"] =
            "application/json";
    }
    return headers;
}

async function sendApiRequest(
    endpoint: string,
    options: RequestInit
): Promise<Response> {
    const hasBody =
        options.body !== undefined &&
        options.body !== null;
    const headers = new Headers(
        getApiHeaders(hasBody)
    );
    if (options.headers) {
        const additionalHeaders =
            new Headers(options.headers);
        additionalHeaders.forEach((value, key) => {
            headers.set(key, value);
        });
    }
    // Direct mode:
    // https://localhost:7287/api/v1/orders
    //
    // Same-origin mode:
    // /api/v1/orders
    return fetch(
        `${getBaseUrl()}${endpoint}`,
        {
            ...options,
            headers
        }
    );
}


export async function refreshAccessToken():
    Promise<string | null> {

    if (!refreshPromise) {
        refreshPromise = (async () => {
            const response = await fetch(
                `${getBaseUrl()}/api/v1/auth/refresh`,
                {
                    method: "POST",
                    credentials: "include",
                    headers: {
                        Accept: "application/json",
                        "X-Refresh-Request": "1"
                    }
                }
            );
            // The refresh cookie is invalid or expired.
            if (
                response.status === 401 ||
                response.status === 403
            ) {
                return null;
            }
            if (!response.ok) {
                throw new Error(
                    "Could not refresh the authentication session."
                );
            }
            const data = await response.json() as {
                accessToken?: unknown;
            };
            if (
                typeof data.accessToken !== "string"
            ) {
                throw new Error(
                    "Invalid refresh response."
                );
            }
            // Store the new access token.
            saveToken(data.accessToken);
            // Notify React that the access token changed.
            window.dispatchEvent(
                new Event(
                    AUTH_TOKEN_REFRESHED_EVENT
                )
            );
            return data.accessToken;
        })().finally(() => {
            refreshPromise = null;
        });
    }
    return refreshPromise;
}