-- Deleting a project, test run or test case used to leave the rows that belong to it behind (there are no
-- foreign keys, so nothing cascaded). Remove what earlier deletes left: first the rows of deleted projects,
-- then the rows of deleted test runs and test cases, which includes the ones the first statements just removed.
-- Every row deleted here belongs to something a user already deleted; executions of a deleted test case in a
-- run that still exists (shown as "TC-null") disappear from that run.
DELETE FROM `testRuns` WHERE NOT EXISTS (SELECT 1 FROM `projects` WHERE `projects`.`id` = `testRuns`.`projectId`);--> statement-breakpoint
DELETE FROM `testCases` WHERE NOT EXISTS (SELECT 1 FROM `projects` WHERE `projects`.`id` = `testCases`.`projectId`);--> statement-breakpoint
DELETE FROM `folders` WHERE NOT EXISTS (SELECT 1 FROM `projects` WHERE `projects`.`id` = `folders`.`projectId`);--> statement-breakpoint
DELETE FROM `customFields` WHERE NOT EXISTS (SELECT 1 FROM `projects` WHERE `projects`.`id` = `customFields`.`projectId`);--> statement-breakpoint
DELETE FROM `apiTokens` WHERE NOT EXISTS (SELECT 1 FROM `projects` WHERE `projects`.`id` = `apiTokens`.`projectId`);--> statement-breakpoint
DELETE FROM `reportShares` WHERE NOT EXISTS (SELECT 1 FROM `testRuns` WHERE `testRuns`.`id` = `reportShares`.`testRunId`)
  OR NOT EXISTS (SELECT 1 FROM `projects` WHERE `projects`.`id` = `reportShares`.`projectId`);--> statement-breakpoint
DELETE FROM `testExecutions` WHERE NOT EXISTS (SELECT 1 FROM `testRuns` WHERE `testRuns`.`id` = `testExecutions`.`testRunId`)
  OR NOT EXISTS (SELECT 1 FROM `testCases` WHERE `testCases`.`id` = `testExecutions`.`testCaseId`);--> statement-breakpoint
DELETE FROM `testSteps` WHERE NOT EXISTS (SELECT 1 FROM `testCases` WHERE `testCases`.`id` = `testSteps`.`testCaseId`);--> statement-breakpoint
DELETE FROM `gherkinScenarios` WHERE NOT EXISTS (SELECT 1 FROM `testCases` WHERE `testCases`.`id` = `gherkinScenarios`.`testCaseId`);--> statement-breakpoint
DELETE FROM `testCaseCustomFieldValues` WHERE NOT EXISTS (SELECT 1 FROM `testCases` WHERE `testCases`.`id` = `testCaseCustomFieldValues`.`testCaseId`);--> statement-breakpoint
DELETE FROM `testCaseAuditLog` WHERE NOT EXISTS (SELECT 1 FROM `testCases` WHERE `testCases`.`id` = `testCaseAuditLog`.`testCaseId`);
