ALTER TABLE `users` ADD `failedLoginCount` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `failedLoginWindowStart` timestamp;--> statement-breakpoint
ALTER TABLE `users` ADD `lockedUntil` timestamp;