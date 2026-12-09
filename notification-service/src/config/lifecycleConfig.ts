export interface LifecycleConfig {
    shutdownTimeoutMs: number;
}

export function loadLifecycleConfig(
    env: NodeJS.ProcessEnv = process.env
): LifecycleConfig {

    const raw =
        env.SHUTDOWN_TIMEOUT_SECONDS ?? "30";

    const seconds = Number(raw);

    if (
        !/^\d+$/.test(raw) ||
        !Number.isInteger(seconds) ||
        seconds < 10 ||
        seconds > 300
    ) {
        throw new Error(
            "SHUTDOWN_TIMEOUT_SECONDS must be between 10 and 300."
        );
    }

    return {
        shutdownTimeoutMs: seconds * 1000
    };
}