import {
    isRecoverableFailure
} from "../lifecycle/recoveryPolicy.js";

export class SessionLifecycle {

    private accepting = true;

    private settlementAllowed = true;

    private failure: unknown = undefined;

    private readonly active =
        new Set<Promise<void>>();

    private notifyStop!: () => void;

    readonly stopped = new Promise<void>(
        resolve => {

            this.notifyStop = resolve;
        }
    );

    get isAccepting(): boolean {

        return this.accepting;
    }

    get hasFailed(): boolean {

        return this.failure !== undefined;
    }

    get error(): unknown {

        return this.failure;
    }

    get activeCount(): number {

        return this.active.size;
    }

    canSettle(): boolean {

        return this.settlementAllowed;
    }

    requestShutdown(): void {

        this.accepting = false;

        this.notifyStop();
    }

    fail(error: unknown): void {

        this.accepting = false;

        this.settlementAllowed = false;

        const candidate = error ?? new Error(
            "Unknown session failure."
        );

        const firstFailure =
            this.failure === undefined;

        const fatalOverridesRecoverable =
            !firstFailure &&
            isRecoverableFailure(this.failure) &&
            !isRecoverableFailure(candidate);

        if (
            firstFailure ||
            fatalOverridesRecoverable
        ) {

            this.failure = candidate;
        }

        this.notifyStop();
    }

    disableSettlement(): void {

        this.settlementAllowed = false;
    }

    start(
        work: () => Promise<void>
    ): boolean {

        if (!this.accepting) {

            return false;
        }

        const task = Promise.resolve()

            .then(work)

            .catch((error: unknown) => {

                this.fail(error);
            });

        this.active.add(task);

        void task.then(() => {

            this.active.delete(task);
        });

        return true;
    }

    async drain(): Promise<void> {

        this.requestShutdown();

        await Promise.all(
            Array.from(this.active)
        );
    }
}