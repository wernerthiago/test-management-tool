import { test, expect } from './fixtures';
import { nanoid } from 'nanoid';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { TestCasesPage } from './pages/TestCasesPage';

test.describe('Settings: deleting folders and custom fields', () => {
  let userId: string;
  let projectId: string;

  test.beforeEach(async ({ page, utils }) => {
    userId = (await utils.createTestUser({})).id;
    projectId = (await utils.createTestProject({ name: `e2e-settings-${nanoid(8)}`, createdBy: userId })).id;
    await utils.signInAs(page, userId);
    await page.addInitScript((id: string) => localStorage.setItem('selectedProjectId', id), projectId);
  });

  test.afterEach(async ({ utils }) => {
    await utils.deleteProjectData(projectId);
    await utils.deleteUserById(userId);
  });

  test.describe('Folders', () => {
    /** A folder "Middle" holding a test case and a subfolder "Child", inside "Parent" unless `topLevel`. */
    async function seedFolderTree(utils: typeof import('./testUtils'), { topLevel = false } = {}) {
      const parent = topLevel ? null : await utils.createFolder({ projectId, name: 'Parent' });
      const middle = await utils.createFolder({ projectId, name: 'Middle', parentId: parent?.id });
      const child = await utils.createFolder({ projectId, name: 'Child', parentId: middle.id });
      const testCase = await utils.createTestCase({ projectId, title: `Case in Middle ${nanoid(6)}`, createdBy: userId, folderId: middle.id });
      return { parentId: parent?.id ?? null, middleId: middle.id, childId: child.id, testCase };
    }

    test('should move the test cases and subfolders of a deleted folder to its parent folder', async ({ page, utils }) => {
      const tree = await seedFolderTree(utils);
      const settings = new ProjectSettingsPage(page);
      await settings.goto('Folders');

      await settings.deleteFolder('Middle');

      await expect(settings.folderDeletedToast).toBeVisible();
      await expect(settings.folderRow('Middle')).toBeHidden();
      expect(await utils.countOwnedRows('folder', tree.middleId)).toEqual(utils.ownedRowCounts('folder', 0));
      expect(await utils.getTestCaseFolderId(tree.testCase.id)).toBe(tree.parentId);
      expect(await utils.getFolderParentId(tree.childId)).toBe(tree.parentId);
    });

    test('should move the test cases and subfolders of a deleted top-level folder to the root', async ({ page, utils }) => {
      const tree = await seedFolderTree(utils, { topLevel: true });
      const settings = new ProjectSettingsPage(page);
      await settings.goto('Folders');

      await settings.deleteFolder('Middle');

      await expect(settings.folderDeletedToast).toBeVisible();
      expect(await utils.countOwnedRows('folder', tree.middleId)).toEqual(utils.ownedRowCounts('folder', 0));
      expect(await utils.getTestCaseFolderId(tree.testCase.id)).toBeNull();
      expect(await utils.getFolderParentId(tree.childId)).toBeNull();
    });

    test('should list the test cases of a deleted folder under Root, not Unknown', async ({ page, utils }) => {
      const tree = await seedFolderTree(utils, { topLevel: true });
      const settings = new ProjectSettingsPage(page);
      await settings.goto('Folders');
      await settings.deleteFolder('Middle');
      await expect(settings.folderDeletedToast).toBeVisible();

      const testCases = new TestCasesPage(page);
      await testCases.goto();

      await expect(testCases.folderGroup('Root')).toContainText(tree.testCase.title);
      await expect(testCases.folderGroup('Unknown')).toHaveCount(0);
    });

    test('should say what will move before deleting a folder, and keep it when cancelled', async ({ page, utils }) => {
      const tree = await seedFolderTree(utils);
      await utils.createTestCase({ projectId, caseNumber: 2, title: 'Second case in Middle', createdBy: userId, folderId: tree.middleId });
      const settings = new ProjectSettingsPage(page);
      await settings.goto('Folders');

      const message = await settings.deleteFolder('Middle', { cancel: true });

      expect(message).toBe('Delete folder "Middle"? Its 2 test cases and 1 subfolder will move to "Parent".');
      await expect(settings.folderRow('Middle')).toBeVisible();
      expect(await utils.countOwnedRows('folder', tree.middleId)).toEqual({ folders: 1, subfolders: 1, testCases: 2 });
    });
  });

  test.describe('Custom fields', () => {
    test('should delete the custom field with its values, and keep the test cases', async ({ page, utils }) => {
      const content = await utils.seedProjectContent(projectId, userId);
      const settings = new ProjectSettingsPage(page);
      await settings.goto('Custom Fields');

      await settings.deleteCustomField('Seeded field');

      await expect(settings.customFieldDeletedToast).toBeVisible();
      await expect(settings.customFieldRow('Seeded field')).toBeHidden();
      expect(await utils.countOwnedRows('customField', content.customFieldId)).toEqual(utils.ownedRowCounts('customField', 0));
      expect(await utils.countOwnedRows('testCase', content.testCaseId)).toEqual({ ...utils.ownedRowCounts('testCase', 1), testCaseCustomFieldValues: 0 });
    });

    test('should keep the values of other custom fields', async ({ page, utils }) => {
      const content = await utils.seedProjectContent(projectId, userId);
      const other = await utils.createCustomField({ projectId, name: 'Other field', fieldType: 'text' });
      await utils.setCustomFieldValue({ testCaseId: content.testCaseId, customFieldId: other.id, value: 'kept' });
      const settings = new ProjectSettingsPage(page);
      await settings.goto('Custom Fields');

      await settings.deleteCustomField('Seeded field');

      await expect(settings.customFieldDeletedToast).toBeVisible();
      expect(await utils.countOwnedRows('customField', other.id)).toEqual(utils.ownedRowCounts('customField', 1));
    });
  });
});
