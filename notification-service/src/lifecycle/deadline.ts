export class DeadlineExceededError extends Error {

    constructor(operation: string) {

        super(`Deadline exceeded: ${operation}`);

        this.name = "DeadlineExceededError";
    }
}

export async function withDeadline<T>(
    operation: Promise<T>,
    timeoutMs: number,
    operationName: string
): Promise<T> {

    let timer: ReturnType<typeof setTimeout>
        | undefined;

    try {

        const timeout = new Promise<never>(
            (_, reject) => {

                timer = setTimeout(() => {

                    reject(
                        new DeadlineExceededError(
                            operationName
                        )
                    );

                }, timeoutMs);
            }
        );

        return await Promise.race([
            operation,
            timeout
        ]);

    } finally {

        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}