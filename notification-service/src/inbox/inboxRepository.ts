import type {
    DatabaseSync
} from "node:sqlite";

import {
    randomUUID
} from "node:crypto";

import type {
    InboxClaim,
    InboxClaimResult,
    InboxIdentity,
    InboxMessage
} from "./inboxMessage.js";

import {
    InboxIdentityConflictError,
    InboxOwnershipError
} from "./inboxMessage.js";

export const MAX_INBOX_ATTEMPTS = 6;

export class InboxRepository {

    constructor(
        private readonly database: DatabaseSync,
        private readonly leaseMilliseconds: number
    ) {
        if (
            !Number.isSafeInteger(leaseMilliseconds) ||
            leaseMilliseconds <= 0
        ) {
            throw new RangeError(
                "Invalid Inbox lease duration."
            );
        }
    }

    private nowUtc(): number {
        const row = this.database.prepare(`
            SELECT CAST(
                unixepoch('subsec') * 1000
                AS INTEGER
            ) AS NowUtc
        `).get();

        return Number(row?.NowUtc);
    }

    private transaction<T>(
        operation: () => T
    ): T {

        this.database.exec("BEGIN IMMEDIATE");

        try {
            const result = operation();

            this.database.exec("COMMIT");

            return result;

        } catch (error) {
            this.database.exec("ROLLBACK");

            throw error;
        }
    }

    get(eventId: string): InboxMessage | undefined {

        return this.database.prepare(`
            SELECT *
            FROM InboxMessages
            WHERE EventId = ?
        `).get(
            eventId.toLowerCase()
        ) as InboxMessage | undefined;
    }

    tryClaim(
        identity: InboxIdentity
    ): InboxClaimResult {

        const eventId =
            identity.eventId.toLowerCase();

        return this.transaction(() => {

            const now = this.nowUtc();

            let existing = this.get(eventId);

            if (existing === undefined) {

                this.database.prepare(`
                    INSERT INTO InboxMessages (
                        EventId,
                        EventType,
                        PayloadHash,
                        Status,
                        ReceivedOnUtc,
                        AttemptCount
                    )
                    VALUES (?, ?, ?, 'Pending', ?, 0)
                `).run(
                    eventId,
                    identity.eventType,
                    identity.payloadHash,
                    now
                );

                existing = this.get(eventId)!;
            }

            // The same identity must represent
            // the same business event.
            if (
                existing.EventType !== identity.eventType ||
                existing.PayloadHash !== identity.payloadHash
            ) {
                throw new InboxIdentityConflictError(
                    eventId
                );
            }

            if (existing.Status === "Completed") {
                return { kind: "Completed" };
            }

            if (existing.Status === "Uncertain") {
                return { kind: "Uncertain" };
            }

            if (existing.Status === "Failed") {
                if (
                    existing.LastErrorCode ===
                        "SMTP_PERMANENT_FAILURE" ||
                    existing.LastErrorCode ===
                        "RETRY_EXHAUSTED"
                ) {
                    return { kind: "Terminal" };
                }
            }

            if (existing.Status === "Processing") {
                const lockedUntil =
                    existing.LockedUntilUtc!;

                if (lockedUntil > now) {
                    return { kind: "Busy" };
                }

                // An expired lease after SendStarted
                // is not proof of an unsuccessful send.
                if (existing.SendStartedOnUtc !== null) {

                    this.database.prepare(`
                        UPDATE InboxMessages
                        SET
                            Status = 'Uncertain',
                            LockToken = NULL,
                            LockedUntilUtc = NULL,
                            LastErrorCode =
                                'LEASE_EXPIRED_AFTER_SEND_STARTED'
                        WHERE EventId = ?
                    `).run(eventId);

                    return { kind: "Uncertain" };
                }

                // An expired claim without SendStarted
                // can be safely reclaimed.
            }

            if (
                existing.AttemptCount >= MAX_INBOX_ATTEMPTS
            ) {
                this.database.prepare(`
                    UPDATE InboxMessages
                    SET
                        Status = 'Failed',
                        LockToken = NULL,
                        LockedUntilUtc = NULL,
                        SendStartedOnUtc = NULL,
                        LastErrorCode = 'RETRY_EXHAUSTED'
                    WHERE EventId = ?
                `).run(eventId);
                return { kind: "Terminal" };
            }

            const lockToken = randomUUID();

            const lockedUntil =
                now + this.leaseMilliseconds;

            this.database.prepare(`
                UPDATE InboxMessages
                SET
                    Status = 'Processing',
                    AttemptCount = AttemptCount + 1,
                    LockToken = ?,
                    LockedUntilUtc = ?,
                    SendStartedOnUtc = NULL,
                    CompletedOnUtc = NULL,
                    LastErrorCode = NULL
                WHERE EventId = ?
            `).run(
                lockToken,
                lockedUntil,
                eventId
            );

            return {
                kind: "Acquired",
                claim: {
                    eventId,
                    lockToken
                }
            };
        });
    }


    get leaseRenewalIntervalMs(): number {

    return Math.max(
        1,
        Math.floor(this.leaseMilliseconds / 3)
    );
}

    renewLease(claim: InboxClaim): void {

        this.transaction(() => {

            const now = this.nowUtc();

            const newExpiration =
                now + this.leaseMilliseconds;

            const result = this.database.prepare(`
                UPDATE InboxMessages
                SET LockedUntilUtc = MAX(
                    LockedUntilUtc, ?
                )
                WHERE EventId = ?
                AND LockToken = ?
                AND Status = 'Processing'
                AND LockedUntilUtc > ?
            `).run(
                newExpiration,
                claim.eventId,
                claim.lockToken,
                now
            );

            this.requireUpdatedRow(
                result.changes
            );
        });
    }

    markSendStarted(claim: InboxClaim): void {

        this.transaction(() => {

            const now = this.nowUtc();

            const result = this.database.prepare(`
                UPDATE InboxMessages
                SET SendStartedOnUtc = ?
                WHERE EventId = ?
                    AND LockToken = ?
                    AND Status = 'Processing'
                    AND LockedUntilUtc > ?
                    AND SendStartedOnUtc IS NULL
            `).run(
                now,
                claim.eventId,
                claim.lockToken,
                now
            );

            this.requireUpdatedRow(result.changes);
        });
    }

    markCompleted(claim: InboxClaim): void {

        this.transaction(() => {

            const now = this.nowUtc();

            const result = this.database.prepare(`
                UPDATE InboxMessages
                SET
                    Status = 'Completed',
                    CompletedOnUtc = ?,
                    LockToken = NULL,
                    LockedUntilUtc = NULL,
                    LastErrorCode = NULL
                WHERE EventId = ?
                    AND LockToken = ?
                    AND Status = 'Processing'
                    AND LockedUntilUtc > ?
                    AND SendStartedOnUtc IS NOT NULL
            `).run(
                now,
                claim.eventId,
                claim.lockToken,
                now
            );

            this.requireUpdatedRow(result.changes);
        });
    }

    markFailedBeforeSend(
        claim: InboxClaim
    ): void {

        this.transaction(() => {

            const now = this.nowUtc();

            const result = this.database.prepare(`
                UPDATE InboxMessages
                SET
                    Status = 'Failed',
                    LockToken = NULL,
                    LockedUntilUtc = NULL,
                    LastErrorCode = 'PRE_SEND_FAILURE'
                WHERE EventId = ?
                    AND LockToken = ?
                    AND Status = 'Processing'
                    AND LockedUntilUtc > ?
                    AND SendStartedOnUtc IS NULL
            `).run(
                claim.eventId,
                claim.lockToken,
                now
            );

            this.requireUpdatedRow(result.changes);
        });
    }

    markUncertain(
        claim: InboxClaim
    ): void {

        this.transaction(() => {

            const now = this.nowUtc();

            const result = this.database.prepare(`
                UPDATE InboxMessages
                SET
                    Status = 'Uncertain',
                    LockToken = NULL,
                    LockedUntilUtc = NULL,
                    LastErrorCode = 'SEND_OUTCOME_UNKNOWN'
                WHERE EventId = ?
                    AND LockToken = ?
                    AND Status = 'Processing'
                    AND LockedUntilUtc > ?
                    AND SendStartedOnUtc IS NOT NULL
            `).run(
                claim.eventId,
                claim.lockToken,
                now
            );

            this.requireUpdatedRow(result.changes);
        });
    }

    markKnownSmtpFailure(
        claim: InboxClaim,
        kind: "Transient" | "Permanent"
    ): "Retryable" | "Terminal" {

        return this.transaction(() => {

            const now = this.nowUtc();
            const row = this.get(claim.eventId);

            if (
                row === undefined ||
                row.Status !== "Processing" ||
                row.LockToken !== claim.lockToken ||
                row.LockedUntilUtc === null ||
                row.LockedUntilUtc <= now ||
                row.SendStartedOnUtc === null
            ) {
                throw new InboxOwnershipError();
            }

            const exhausted =
                row.AttemptCount >= MAX_INBOX_ATTEMPTS;

            const terminal =
                kind === "Permanent" || exhausted;

            const errorCode =
                kind === "Permanent"
                    ? "SMTP_PERMANENT_FAILURE"
                    : exhausted
                        ? "RETRY_EXHAUSTED"
                        : "SMTP_TRANSIENT_FAILURE";

            const result = this.database.prepare(`
                UPDATE InboxMessages
                SET
                    Status = 'Failed',
                    LockToken = NULL,
                    LockedUntilUtc = NULL,
                    SendStartedOnUtc = NULL,
                    LastErrorCode = ?
                WHERE EventId = ?
                AND LockToken = ?
                AND Status = 'Processing'
                AND LockedUntilUtc > ?
                AND SendStartedOnUtc IS NOT NULL
            `).run(
                errorCode,
                claim.eventId,
                claim.lockToken,
                now
            );

            this.requireUpdatedRow(result.changes);

            return terminal
                ? "Terminal"
                : "Retryable";
        });
    }

    private requireUpdatedRow(
        changes: number | bigint
    ): void {

        if (Number(changes) !== 1) {
            throw new InboxOwnershipError();
        }
    }
}