export type NotificationState =
    | "starting"
    | "ready"
    | "recovering"
    | "stopping";


export class NotificationHealthState {

    private state: NotificationState =
        "starting";

    get currentState(): NotificationState {
        return this.state;
    }

    get isReady(): boolean {
        return this.state === "ready";
    }


    markReady(): void {

        // Shutdown is a terminal state.
        if (this.state === "stopping") {
            return;
        }

        this.state = "ready";
    }


    markRecovering(): void {

        // Never overwrite the shutdown state.
        if (this.state === "stopping") {
            return;
        }

        this.state = "recovering";
    }


    markStopping(): void {
        this.state = "stopping";
    }
}