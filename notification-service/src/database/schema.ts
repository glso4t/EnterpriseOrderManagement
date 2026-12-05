export const inboxSchema = `
    CREATE TABLE IF NOT EXISTS InboxMessages (

        EventId TEXT NOT NULL PRIMARY KEY,

        EventType TEXT NOT NULL,

        PayloadHash TEXT NOT NULL
            CHECK (length(PayloadHash) = 64),

        Status TEXT NOT NULL
            CHECK (
                Status IN (
                    'Pending',
                    'Processing',
                    'Completed',
                    'Failed',
                    'Uncertain'
                )
            ),

        ReceivedOnUtc INTEGER NOT NULL,

        AttemptCount INTEGER NOT NULL DEFAULT 0
            CHECK (AttemptCount >= 0),

        LockToken TEXT NULL,

        LockedUntilUtc INTEGER NULL,

        SendStartedOnUtc INTEGER NULL,

        CompletedOnUtc INTEGER NULL,

        LastErrorCode TEXT NULL,

        CHECK (
            (
                Status = 'Processing'
                AND LockToken IS NOT NULL
                AND LockedUntilUtc IS NOT NULL
            )
            OR
            (
                Status <> 'Processing'
                AND LockToken IS NULL
                AND LockedUntilUtc IS NULL
            )
        ),

        CHECK (
            (
                Status = 'Completed'
                AND CompletedOnUtc IS NOT NULL
                AND SendStartedOnUtc IS NOT NULL
            )
            OR
            (
                Status <> 'Completed'
                AND CompletedOnUtc IS NULL
            )
        ),

        CHECK (
            Status NOT IN ('Pending', 'Failed')
            OR SendStartedOnUtc IS NULL
        ),

        CHECK (
            Status <> 'Uncertain'
            OR SendStartedOnUtc IS NOT NULL
        )

    ) STRICT;

    CREATE INDEX IF NOT EXISTS IX_InboxMessages_Status_Lease
    ON InboxMessages (
        Status,
        LockedUntilUtc
    );
`;