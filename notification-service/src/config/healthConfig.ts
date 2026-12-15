export interface HealthConfig {
    port: number;
}

export function loadHealthConfig(
    env: NodeJS.ProcessEnv = process.env
): HealthConfig {

    // Default health server port.
    const rawPort =
        env.HEALTH_PORT ?? "3001";

    const port =
        Number(rawPort);

    // Reject invalid port values.
    if (
        !/^\d+$/.test(rawPort) ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error(
            "HEALTH_PORT must be between 1 and 65535."
        );
    }

    return {
        port
    };
}