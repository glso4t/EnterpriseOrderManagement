USE [EnterpriseOrderManagementDb];
GO

SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- ================================================
-- BUSINESS TABLES
-- ================================================

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.Products TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.Customers TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.Orders TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.OrderItems TO [eom_runtime];


-- ================================================
-- ASP.NET CORE IDENTITY
-- ================================================

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetUsers TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetRoles TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetUserRoles TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetUserClaims TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetRoleClaims TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetUserLogins TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.AspNetUserTokens TO [eom_runtime];

GRANT SELECT, INSERT, UPDATE, DELETE
ON OBJECT::dbo.RefreshTokens TO [eom_runtime];


-- ================================================
-- AUDIT LOGGING
-- ================================================

GRANT SELECT, INSERT
ON OBJECT::dbo.AuditLogs TO [eom_runtime];

DENY UPDATE, DELETE
ON OBJECT::dbo.AuditLogs TO [eom_runtime];


-- ================================================
-- TRANSACTIONAL OUTBOX
-- ================================================

GRANT SELECT, INSERT, UPDATE
ON OBJECT::dbo.OutboxMessages TO [eom_runtime];


-- ================================================
-- PROTECT MIGRATION HISTORY
-- ================================================

DENY INSERT, UPDATE, DELETE
ON OBJECT::dbo.__EFMigrationsHistory
TO [eom_runtime];


-- ================================================
-- REQUIRED APPLICATION ROLES
-- ================================================

-- Seed the two existing Identity roles.
-- No user or administrator account is created.

IF NOT EXISTS
(
    SELECT 1
    FROM dbo.AspNetRoles
    WHERE NormalizedName = N'USER'
)
BEGIN
    INSERT INTO dbo.AspNetRoles
    (
        Id,
        Name,
        NormalizedName,
        ConcurrencyStamp
    )
    VALUES
    (
        CONVERT(nvarchar(36), NEWID()),
        N'User',
        N'USER',
        CONVERT(nvarchar(36), NEWID())
    );
END;


IF NOT EXISTS
(
    SELECT 1
    FROM dbo.AspNetRoles
    WHERE NormalizedName = N'ADMIN'
)
BEGIN
    INSERT INTO dbo.AspNetRoles
    (
        Id,
        Name,
        NormalizedName,
        ConcurrencyStamp
    )
    VALUES
    (
        CONVERT(nvarchar(36), NEWID()),
        N'Admin',
        N'ADMIN',
        CONVERT(nvarchar(36), NEWID())
    );
END;


COMMIT TRANSACTION;

PRINT 'EOM runtime permissions and Identity roles initialized.';
GO