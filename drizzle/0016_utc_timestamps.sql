-- The app's sessions used to run in the MySQL server's time zone (@@global.time_zone), while drizzle writes Dates as
-- UTC wall-clock time: on a server not in UTC, every time the app wrote is stored off by the server's offset (and
-- every CURRENT_TIMESTAMP default was read back off by it). From this release every session is in UTC, so the times
-- the app wrote are converted once, to what it meant. On a server in UTC (the Docker image, most managed MySQL) this
-- changes nothing.
-- Columns only MySQL fills (CURRENT_TIMESTAMP defaults) were stored right and are not touched. Columns filled both
-- ways (testCaseAuditLog.timestamp, testCaseCustomFieldValues.createdAt, reportShares.createdAt, users.lastSignedIn)
-- cannot be told apart row by row and stay as they are. A previous release reading this data again would see the
-- converted columns off by the offset.
-- COALESCE: CONVERT_TZ gives NULL for a zone it does not know; the value is then left as it is.
SET time_zone = '+00:00';--> statement-breakpoint
-- Assigning updatedAt its own value keeps ON UPDATE CURRENT_TIMESTAMP from touching it
UPDATE `testExecutions` SET `executedAt` = COALESCE(CONVERT_TZ(`executedAt`, '+00:00', @@global.time_zone), `executedAt`), `updatedAt` = `updatedAt` WHERE `executedAt` IS NOT NULL;--> statement-breakpoint
UPDATE `testRuns` SET `completedAt` = COALESCE(CONVERT_TZ(`completedAt`, '+00:00', @@global.time_zone), `completedAt`) WHERE `completedAt` IS NOT NULL;--> statement-breakpoint
UPDATE `apiTokens` SET `lastUsedAt` = COALESCE(CONVERT_TZ(`lastUsedAt`, '+00:00', @@global.time_zone), `lastUsedAt`) WHERE `lastUsedAt` IS NOT NULL;--> statement-breakpoint
UPDATE `reportShares` SET `expiresAt` = COALESCE(CONVERT_TZ(`expiresAt`, '+00:00', @@global.time_zone), `expiresAt`) WHERE `expiresAt` IS NOT NULL;--> statement-breakpoint
UPDATE `reportShares` SET `lastViewedAt` = COALESCE(CONVERT_TZ(`lastViewedAt`, '+00:00', @@global.time_zone), `lastViewedAt`) WHERE `lastViewedAt` IS NOT NULL;
