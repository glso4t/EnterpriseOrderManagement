import {
    setTimeout as sleep
} from "node:timers/promises";

import {
    performance
} from "node:perf_hooks";

import {
    calculateRecoveryDelay,
    isRecoverableFailure,
    STABLE_SESSION_MS
} from "./recoveryPolicy.js";

export type SessionRunner = (
    signal: AbortSignal,
    onReady: () => void
) => Promise<void>;

export interface RecoveryOptions {

    now?: () => number;

    random?: () => number;

    wait?: (
        milliseconds: number,
        signal: AbortSignal
    ) => Promise<void>;
}

export async function runWithRecovery(
    runSession: SessionRunner,
    signal: AbortSignal,
    options: RecoveryOptions = {}
): Promise<void> {

    const now =
        options.now ??
        (() => performance.now());

    const random =
        options.random ?? Math.random;

    const wait =
        options.wait ??
        (async (
            milliseconds: number,
            stopSignal: AbortSignal
        ) => {

            await sleep(
                milliseconds,
                undefined,
                {
                    signal: stopSignal
                }
            );
        });

    let consecutiveFailures = 0;

    while (!signal.aborted) {

        let readyAt: number | undefined;

        try {

            console.log(
                "[Recovery] Starting consumer session."
            );

            await runSession(
                signal,

                () => {

                    readyAt = now();

                    console.log(
                        "[Recovery] Consumer session ready."
                    );
                }
            );

            if (signal.aborted) {
                return;
            }

            throw new Error(
                "Consumer session returned unexpectedly."
            );

        } catch (error: unknown) {

            // Fatal errors must remain fatal,
            // even if shutdown was requested.
            if (!isRecoverableFailure(error)) {
                throw error;
            }

            if (signal.aborted) {
                return;
            }

            const stableSession =
                readyAt !== undefined &&
                now() - readyAt >=
                    STABLE_SESSION_MS;

            if (stableSession) {

                consecutiveFailures = 0;
            }

            consecutiveFailures = Math.min(
                consecutiveFailures + 1,
                1000000
            );

            const delay =
                calculateRecoveryDelay(
                    consecutiveFailures,
                    random
                );

            console.warn(
                `[Recovery] Session unavailable. ` +
                `Reconnect in ${delay} ms.`
            );

            try {

                await wait(delay, signal);

            } catch (waitError: unknown) {

                if (signal.aborted) {
                    return;
                }

                throw waitError;
            }
        }
    }
}