export interface LeaseHeartbeat {

    check(): void;

    stop(): void;
}

export function startLeaseHeartbeat(
    renew: () => void,
    intervalMs: number
): LeaseHeartbeat {

    if (
        !Number.isSafeInteger(intervalMs) ||
        intervalMs <= 0 ||
        intervalMs > 2147483647
    ) {

        throw new RangeError(
            "Invalid lease renewal interval."
        );
    }

    let failed = false;

    let failure: unknown;

    const timer = setInterval(() => {

        try {

            renew();

        } catch (error: unknown) {

            failed = true;

            failure = error ?? new Error(
                "Lease renewal failed."
            );

            clearInterval(timer);
        }

    }, intervalMs);

    return {

        check(): void {

            if (failed) {
                throw failure;
            }
        },

        stop(): void {

            clearInterval(timer);
        }
    };
}