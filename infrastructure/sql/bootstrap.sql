USE [master];
GO

-- Create the application database only if missing.
IF DB_ID(N'EnterpriseOrderManagementDb') IS NULL
BEGIN
    CREATE DATABASE [EnterpriseOrderManagementDb];
END;
GO


-- Create the migration login.
IF SUSER_ID(N'eom_migrator') IS NULL
BEGIN
    CREATE LOGIN [eom_migrator]
    WITH
        PASSWORD = '$(EOM_SQL_MIGRATION_PASSWORD)',
        CHECK_POLICY = ON,
        CHECK_EXPIRATION = OFF;
END;
GO


-- Create the application login.
IF SUSER_ID(N'eom_app') IS NULL
BEGIN
    CREATE LOGIN [eom_app]
    WITH
        PASSWORD = '$(EOM_SQL_APP_PASSWORD)',
        CHECK_POLICY = ON,
        CHECK_EXPIRATION = OFF;
END;
GO


-- Neither deployment login should be a server administrator.
IF IS_SRVROLEMEMBER(N'sysadmin', N'eom_migrator') = 1
    OR IS_SRVROLEMEMBER(N'sysadmin', N'eom_app') = 1
BEGIN
    ;THROW 50001, 'Unexpected sysadmin membership.', 1;
END;
GO


USE [EnterpriseOrderManagementDb];
GO


-- Create database users mapped to their logins.
IF DATABASE_PRINCIPAL_ID(N'eom_migrator') IS NULL
BEGIN
    CREATE USER [eom_migrator]
    FOR LOGIN [eom_migrator];
END;
GO

IF DATABASE_PRINCIPAL_ID(N'eom_app') IS NULL
BEGIN
    CREATE USER [eom_app]
    FOR LOGIN [eom_app];
END;
GO


-- The migrator manages the schema of this database.
IF IS_ROLEMEMBER(N'db_owner', N'eom_migrator') <> 1
BEGIN
    ALTER ROLE [db_owner]
    ADD MEMBER [eom_migrator];
END;
GO


-- Create a dedicated runtime database role.
IF DATABASE_PRINCIPAL_ID(N'eom_runtime') IS NULL
BEGIN
    CREATE ROLE [eom_runtime]
    AUTHORIZATION [dbo];
END;
GO

IF IS_ROLEMEMBER(N'eom_runtime', N'eom_app') <> 1
BEGIN
    ALTER ROLE [eom_runtime]
    ADD MEMBER [eom_app];
END;
GO


-- Detect unexpected elevated runtime permissions.
IF IS_ROLEMEMBER(N'db_owner', N'eom_app') = 1
    OR IS_ROLEMEMBER(N'db_ddladmin', N'eom_app') = 1
    OR IS_ROLEMEMBER(N'db_securityadmin', N'eom_app') = 1
BEGIN
    ;THROW 50002, 'Unexpected elevated runtime role.', 1;
END;
GO

PRINT 'EOM database principals initialized.';
GO