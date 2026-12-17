CREATE TABLE `reportShares` (
	`id` varchar(64) NOT NULL,
	`testRunId` varchar(64) NOT NULL,
	`projectId` varchar(64) NOT NULL,
	`token` varchar(64) NOT NULL,
	`createdBy` varchar(64) NOT NULL,
	`createdAt` timestamp DEFAULT (now()),
	`expiresAt` timestamp,
	`lastViewedAt` timestamp,
	CONSTRAINT `reportShares_id` PRIMARY KEY(`id`),
	CONSTRAINT `reportShares_testRunId_unique` UNIQUE(`testRunId`),
	CONSTRAINT `reportShares_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE INDEX `project_idx` ON `reportShares` (`projectId`);