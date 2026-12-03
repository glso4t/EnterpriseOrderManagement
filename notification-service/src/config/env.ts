export interface RabbitMqConfig {
    host: string;
    port: number;
    username: string;
    password: string;
    virtualHost: string;
    queueName: string;
    prefetch: number;
}

export interface AppConfig {
    nodeEnv: string;
    rabbitMq: RabbitMqConfig;
}

function readRequired(
    env: NodeJS.ProcessEnv,
    name: string
): string {
    const value = env[name];

    if (value === undefined || value.trim() === "") {
        throw new Error(
            `Missing required environment variable: ${name}`
        );
    }

    return value;
}

function readPort(
    env: NodeJS.ProcessEnv
): number {
    const rawValue = readRequired(
        env,
        "RABBITMQ_PORT"
    );

    const port = Number(rawValue);

    if (
        !/^\d+$/.test(rawValue) ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error(
            "RABBITMQ_PORT must be an integer between 1 and 65535."
        );
    }

    return port;
}

function readPrefetch(
    env: NodeJS.ProcessEnv
): number {
    const rawValue =
        env.RABBITMQ_PREFETCH ?? "1";

    const prefetch = Number(rawValue);

    if (
        !/^\d+$/.test(rawValue) ||
        !Number.isInteger(prefetch) ||
        prefetch < 1 ||
        prefetch > 100
    ) {
        throw new Error(
            "RABBITMQ_PREFETCH must be an integer between 1 and 100."
        );
    }

    return prefetch;
}

export function loadConfig(
    env: NodeJS.ProcessEnv = process.env
): AppConfig {
    return {
        nodeEnv: env.NODE_ENV ?? "development",

        rabbitMq: {
            host: readRequired(
                env,
                "RABBITMQ_HOST"
            ),

            port: readPort(env),

            username: readRequired(
                env,
                "RABBITMQ_USERNAME"
            ),

            password: readRequired(
                env,
                "RABBITMQ_PASSWORD"
            ),

            virtualHost: readRequired(
                env,
                "RABBITMQ_VHOST"
            ),

            queueName: readRequired(
                env,
                "RABBITMQ_QUEUE"
            ),

            prefetch: readPrefetch(env)
        }
    };
}