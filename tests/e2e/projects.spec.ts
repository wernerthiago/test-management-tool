import { test, expect } from './fixtures';
import { nanoid } from 'nanoid';
import { ProjectSelectionPage } from './pages/ProjectSelectionPage';
import type { seedProjectContent } from './testUtils';

test.describe('Project deletion', () => {
  let userId: string;
  let project: { id: string; name: string };
  let content: Awaited<ReturnType<typeof seedProjectContent>>;
  const extraProjects: string[] = [];

  test.beforeEach(async ({ page, utils }) => {
    userId = (await utils.createTestUser({})).id;
    const name = `e2e-delete-project-${nanoid(8)}`;
    project = { id: (await utils.createTestProject({ name, createdBy: userId })).id, name };
    content = await utils.seedProjectContent(project.id, userId);
    await utils.signInAs(page, userId);
  });

  test.afterEach(async ({ utils }) => {
    for (const id of [project.id, ...extraProjects.splice(0)]) await utils.deleteProjectData(id);
    await utils.deleteUserById(userId);
  });

  test('should delete the project with its test cases, test runs, executions and settings', async ({ page, utils }) => {
    const projects = new ProjectSelectionPage(page);
    await projects.goto();
    expect(await utils.countOwnedRows('project', project.id)).toEqual(utils.ownedRowCounts('project', 1));

    await projects.deleteProject(project.name);

    await expect(projects.projectDeletedToast).toBeVisible();
    await expect(projects.projectCard(project.name)).toBeHidden();
    expect(await utils.countOwnedRows('project', project.id)).toEqual(utils.ownedRowCounts('project', 0));
    expect(await utils.countOwnedRows('testCase', content.testCaseId)).toEqual(utils.ownedRowCounts('testCase', 0));
    expect(await utils.countOwnedRows('testRun', content.testRunId)).toEqual(utils.ownedRowCounts('testRun', 0));
  });

  test('should leave the data of other projects untouched', async ({ page, utils }) => {
    const other = await utils.createTestProject({ name: `e2e-keep-project-${nanoid(8)}`, createdBy: userId });
    extraProjects.push(other.id);
    const otherContent = await utils.seedProjectContent(other.id, userId);
    const projects = new ProjectSelectionPage(page);
    await projects.goto();

    await projects.deleteProject(project.name);

    await expect(projects.projectDeletedToast).toBeVisible();
    expect(await utils.countOwnedRows('project', other.id)).toEqual(utils.ownedRowCounts('project', 1));
    expect(await utils.countOwnedRows('testCase', otherContent.testCaseId)).toEqual(utils.ownedRowCounts('testCase', 1));
    expect(await utils.countOwnedRows('testRun', otherContent.testRunId)).toEqual(utils.ownedRowCounts('testRun', 1));
  });
});
