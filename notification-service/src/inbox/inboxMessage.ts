export type InboxStatus =
    | "Pending"
    | "Processing"
    | "Completed"
    | "Failed"
    | "Uncertain";

export interface InboxIdentity {
    eventId: string;
    eventType: string;
    payloadHash: string;
}

export interface InboxClaim {
    eventId: string;
    lockToken: string;
}

export type InboxClaimResult =
    | {
        kind: "Acquired";
        claim: InboxClaim;
    }
    | {
        kind: "Completed";
    }
    | {
        kind: "Busy";
    }
    | {
        kind: "Uncertain";
    }
    | {
        kind: "Terminal";
    };

export interface InboxMessage {
    EventId: string;
    EventType: string;
    PayloadHash: string;
    Status: InboxStatus;

    ReceivedOnUtc: number;
    AttemptCount: number;

    LockToken: string | null;
    LockedUntilUtc: number | null;

    SendStartedOnUtc: number | null;
    CompletedOnUtc: number | null;

    LastErrorCode: string | null;
}

export class InboxIdentityConflictError
    extends Error {

    constructor(eventId: string) {
        super(
            `Conflicting payload for EventId: ${eventId}`
        );

        this.name = "InboxIdentityConflictError";
    }
}

export class InboxOwnershipError extends Error {
    constructor() {
        super("Inbox processing ownership was lost.");

        this.name = "InboxOwnershipError";
    }
}

export class InboxDeferredError extends Error {

    constructor(
        public readonly reason: "Busy" | "Uncertain"
    ) {
        super(`Inbox processing deferred: ${reason}`);

        this.name = "InboxDeferredError";
    }
}

export class InboxTerminalError extends Error {
    constructor() {
        super("Inbox event requires dead-letter handling.");

        this.name = "InboxTerminalError";
    }
}

export class InboxRetryableError extends Error {
    constructor() {
        super("Inbox event requires a delayed retry.");

        this.name = "InboxRetryableError";
    }
}