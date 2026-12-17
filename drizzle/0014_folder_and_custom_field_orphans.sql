-- Deleting a folder used to leave its test cases and subfolders pointing at it (the Test Cases page listed those test
-- cases under a folder named "Unknown"), and deleting a custom field left its values behind. Now deleting a folder
-- moves its content to the folder's parent and deleting a custom field deletes its values. For what earlier deletes
-- left: move the test cases and subfolders of deleted folders to the root (the deleted folder's parent is no longer
-- known), and delete the values of deleted custom fields.
UPDATE `testCases` SET `folderId` = NULL
  WHERE `folderId` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `folders` WHERE `folders`.`id` = `testCases`.`folderId`);--> statement-breakpoint
-- A self join: MySQL refuses a subquery on the table being updated
UPDATE `folders` AS `child` LEFT JOIN `folders` AS `parent` ON `parent`.`id` = `child`.`parentId`
  SET `child`.`parentId` = NULL
  WHERE `child`.`parentId` IS NOT NULL AND `parent`.`id` IS NULL;--> statement-breakpoint
DELETE FROM `testCaseCustomFieldValues`
  WHERE NOT EXISTS (SELECT 1 FROM `customFields` WHERE `customFields`.`id` = `testCaseCustomFieldValues`.`customFieldId`);
