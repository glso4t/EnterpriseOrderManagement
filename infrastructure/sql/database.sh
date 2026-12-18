#!/bin/sh

set -eu

SQLCMD=/opt/mssql-tools18/bin/sqlcmd
DATABASE=EnterpriseOrderManagementDb


# ================================================
# VALIDATION
# ================================================

validate_password() {

    value="$1"

    # Deployment passwords for these jobs must use
    # a restricted alphabet because bootstrap.sql
    # uses SQLCMD scripting variables.

    case "$value" in
        ''|*[!A-Za-z0-9_!.-]*)
            echo "Invalid provisioning password format." >&2
            exit 1
            ;;
    esac

    if [ "${#value}" -lt 24 ] || [ "${#value}" -gt 128 ]; then
        echo "Provisioning passwords must contain 24-128 characters." >&2
        exit 1
    fi
}


run_sql() {

    login="$1"
    password="$2"
    database="$3"

    shift 3

    SQLCMDPASSWORD="$password" "$SQLCMD" \
        -S tcp:sqlserver,1433 \
        -U "$login" \
        -d "$database" \
        -C \
        -b \
        -l 10 \
        -t 120 \
        "$@"
}


require_smoke_test() {

    case "${SMOKE_TEST_ID:-}" in
        ''|*[!a-f0-9]*)
            echo "A smoke-test identifier is required." >&2
            exit 1
            ;;
    esac

    if [ "${#SMOKE_TEST_ID}" -ne 32 ]; then
        echo "Invalid smoke-test identifier." >&2
        exit 1
    fi
}


# ================================================
# JOB MODES
# ================================================

case "${1:-}" in

    bootstrap)

        validate_password "${EOM_SQL_MIGRATION_PASSWORD:?}"
        validate_password "${EOM_SQL_APP_PASSWORD:?}"

        run_sql \
            sa \
            "${EOM_SQL_SA_PASSWORD:?}" \
            master \
            -i /provision/bootstrap.sql

        # Existing credentials must still work.
        # Do not silently rotate passwords.

        run_sql \
            eom_migrator \
            "$EOM_SQL_MIGRATION_PASSWORD" \
            "$DATABASE" \
            -Q "SELECT 1;"

        run_sql \
            eom_app \
            "$EOM_SQL_APP_PASSWORD" \
            "$DATABASE" \
            -Q "SELECT 1;"

        echo "[Bootstrap] Completed."
        ;;


    finalize)

        run_sql \
            eom_migrator \
            "${EOM_SQL_MIGRATION_PASSWORD:?}" \
            "$DATABASE" \
            -i /provision/finalize.sql

        echo "[Finalization] Completed."
        ;;


    verify)

        # Verify the schema with migration credentials.

        run_sql \
            eom_migrator \
            "${EOM_SQL_MIGRATION_PASSWORD:?}" \
            "$DATABASE" \
            -Q "
                IF
                (
                    SELECT COUNT(*)
                    FROM dbo.__EFMigrationsHistory
                ) < 13
                BEGIN
                    THROW 50010, 'Missing baseline migrations.', 1;
                END;

                IF NOT EXISTS
                (
                    SELECT 1
                    FROM dbo.__EFMigrationsHistory
                    WHERE MigrationId =
                        '20261126195110_AddOutboxFailureCounters'
                )
                BEGIN
                    THROW 50011, 'Expected migration is missing.', 1;
                END;
            "

        # Verify the actual runtime identity and permissions.

        run_sql \
            eom_app \
            "${EOM_SQL_APP_PASSWORD:?}" \
            "$DATABASE" \
            -Q "
                IF USER_NAME() <> 'eom_app'
                BEGIN
                    THROW 50012, 'Unexpected database user.', 1;
                END;

                IF IS_SRVROLEMEMBER('sysadmin') <> 0
                   OR IS_ROLEMEMBER('db_owner') <> 0
                   OR IS_ROLEMEMBER('db_ddladmin') <> 0
                BEGIN
                    THROW 50013, 'Elevated runtime permissions.', 1;
                END;

                IF HAS_PERMS_BY_NAME(
                    DB_NAME(), 'DATABASE', 'CREATE TABLE'
                ) <> 0
                BEGIN
                    THROW 50014, 'Runtime user can create tables.', 1;
                END;

                IF HAS_PERMS_BY_NAME(
                    'dbo.AuditLogs', 'OBJECT', 'DELETE'
                ) <> 0
                BEGIN
                    THROW 50015, 'Runtime user can delete audit logs.', 1;
                END;

                IF HAS_PERMS_BY_NAME(
                    'dbo.__EFMigrationsHistory', 'OBJECT', 'UPDATE'
                ) <> 0
                BEGIN
                    THROW 50016, 'Runtime can modify migration history.', 1;
                END;

                IF HAS_PERMS_BY_NAME(
                    'dbo.OutboxMessages', 'OBJECT', 'UPDATE'
                ) <> 1
                BEGIN
                    THROW 50017, 'Required Outbox permission missing.', 1;
                END;

                IF
                (
                    SELECT COUNT(*)
                    FROM dbo.AspNetRoles
                    WHERE NormalizedName IN ('USER', 'ADMIN')
                ) <> 2
                BEGIN
                    THROW 50018, 'Required Identity roles missing.', 1;
                END;

                SELECT TOP (1) Id FROM dbo.Products;
            "

        echo "[Verification] Schema and runtime permissions verified."
        ;;


    smoke-seed)

        require_smoke_test

        run_sql \
            eom_app \
            "${EOM_SQL_APP_PASSWORD:?}" \
            "$DATABASE" \
            -Q "
                INSERT INTO dbo.Products
                (
                    Name,
                    Price,
                    Stock
                )
                VALUES
                (
                    N'EOM-SMOKE-$SMOKE_TEST_ID',
                    10.00,
                    1
                );
            "

        echo "[Smoke] Test product created."
        ;;


    smoke-verify)

        require_smoke_test

        run_sql \
            eom_app \
            "${EOM_SQL_APP_PASSWORD:?}" \
            "$DATABASE" \
            -Q "
                IF
                (
                    SELECT COUNT(*)
                    FROM dbo.Products
                    WHERE Name = N'EOM-SMOKE-$SMOKE_TEST_ID'
                    AND Price = 10.00
                    AND Stock = 1
                ) <> 1
                BEGIN
                    THROW 50019, 'Persistent test product was lost or duplicated.', 1;
                END;
            "

        echo "[Smoke] Existing test product preserved."
        ;;


    *)

        echo "Unknown database provisioning mode." >&2
        exit 1
        ;;

esac