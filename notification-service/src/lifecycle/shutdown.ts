export interface ShutdownHost {

    on(
        signal: "SIGINT" | "SIGTERM",
        listener: () => void
    ): void;

    removeListener(
        signal: "SIGINT" | "SIGTERM",
        listener: () => void
    ): void;

    forceExit(code: number): void;
}

export function installShutdownHandlers(
    timeoutMs: number,

    host: ShutdownHost = {

        on: (signal, listener) => {
            process.on(signal, listener);
        },

        removeListener: (signal, listener) => {
            process.removeListener(
                signal,
                listener
            );
        },

        forceExit: code => {
            process.exit(code);
        }
    }
) {

    const controller =
        new AbortController();

    let timer: ReturnType<typeof setTimeout>
        | undefined;

    let shutdownRequested = false;

    function requestShutdown(
        reason: string
    ): void {

        if (shutdownRequested) {

            console.error(
                "[Shutdown] Repeated signal. Forcing exit."
            );

            host.forceExit(1);

            return;
        }

        shutdownRequested = true;

        console.log(
            `[Shutdown] Requested: ${reason}`
        );

        timer = setTimeout(() => {

            console.error(
                "[Shutdown] Deadline exceeded. Forcing exit."
            );

            host.forceExit(1);

        }, timeoutMs);

        controller.abort();
    }

    const onSigint = () =>
        requestShutdown("SIGINT");

    const onSigterm = () =>
        requestShutdown("SIGTERM");

    host.on("SIGINT", onSigint);
    host.on("SIGTERM", onSigterm);

    return {

        signal: controller.signal,

        dispose(): void {

            if (timer !== undefined) {

                clearTimeout(timer);
            }

            host.removeListener(
                "SIGINT",
                onSigint
            );

            host.removeListener(
                "SIGTERM",
                onSigterm
            );
        }
    };
}