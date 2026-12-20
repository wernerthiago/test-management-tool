import { test, expect } from './fixtures';
import { nanoid } from 'nanoid';
import { ProjectSelectionPage } from './pages/ProjectSelectionPage';

// Teams group projects on the landing page. Tests run in parallel against one database, so every team and project
// gets a unique name and is found by it.
test.describe('Teams', () => {
  let userId: string;
  let projects: ProjectSelectionPage;
  const teamIds: string[] = [];
  const projectIds: string[] = [];
  /** Teams and projects created through the UI, found by name for cleanup. */
  const teamNames: string[] = [];
  const projectNames: string[] = [];

  const uniqueName = (prefix: string) => `${prefix}-${nanoid(8)}`;

  test.beforeEach(async ({ page, utils }) => {
    userId = (await utils.createTestUser({})).id;
    await utils.signInAs(page, userId);
    projects = new ProjectSelectionPage(page);
  });

  test.afterEach(async ({ utils }) => {
    for (const name of projectNames.splice(0)) {
      const project = await utils.getProjectByName(name);
      if (project) projectIds.push(project.id);
    }
    for (const name of teamNames.splice(0)) {
      for (const team of await utils.getTeamsByName(name)) teamIds.push(team.id);
    }
    for (const id of projectIds.splice(0)) await utils.deleteProjectData(id);
    for (const id of teamIds.splice(0)) await utils.deleteTeamById(id);
    await utils.deleteUserById(userId);
  });

  async function seedTeam(utils: typeof import('./testUtils'), prefix = 'e2e-team') {
    const team = await utils.createTestTeam({ name: uniqueName(prefix), createdBy: userId });
    teamIds.push(team.id);
    return team;
  }

  async function seedProject(utils: typeof import('./testUtils'), teamId?: string) {
    const name = uniqueName('e2e-team-project');
    const project = await utils.createTestProject({ name, createdBy: userId, teamId });
    projectIds.push(project.id);
    return { id: project.id, name };
  }

  test('should create a team', async ({ utils }) => {
    const name = uniqueName('e2e-team');
    teamNames.push(name);
    await projects.goto();

    await projects.createTeam(name, 'Checkout and payments');

    await expect(projects.teamCreatedToast).toBeVisible();
    await expect(projects.teamSection(name)).toContainText('Checkout and payments');
    await expect(projects.teamSection(name).getByTestId('team-project-count')).toHaveText('0 projects');
    expect(await utils.getTeamsByName(name)).toEqual([
      expect.objectContaining({ description: 'Checkout and payments', createdBy: userId }),
    ]);
  });

  test('should create a project in a team', async ({ page, utils }) => {
    const team = await seedTeam(utils);
    const projectName = uniqueName('e2e-team-project');
    projectNames.push(projectName);
    await projects.goto();

    await projects.addProjectToTeam(team.name, projectName);

    await expect(page).toHaveURL(/\/dashboard$/);
    expect((await utils.getProjectByName(projectName))?.teamId).toBe(team.id);
    await projects.goto();
    await expect(projects.teamSection(team.name).getByTestId('project-card')).toHaveCount(1);
    await expect(projects.teamSection(team.name).getByTestId('team-project-count')).toHaveText('1 project');
  });

  test("should collapse and expand a team's projects, keeping its header", async ({ utils }) => {
    const team = await seedTeam(utils);
    const project = await seedProject(utils, team.id);
    await projects.goto();
    const section = projects.teamSection(team.name);
    await expect(projects.projectCard(project.name)).toBeVisible();
    await expect(projects.sectionToggle(section)).toHaveAttribute('aria-expanded', 'true');

    await projects.sectionToggle(section).click();

    await expect(projects.projectCard(project.name)).toHaveCount(0);
    await expect(projects.sectionToggle(section)).toHaveAttribute('aria-expanded', 'false');
    await expect(section.getByTestId('team-project-count')).toHaveText('1 project');
    await expect(section.getByTestId('team-add-project')).toBeVisible();
    await projects.sectionToggle(section).click();
    await expect(projects.projectCard(project.name)).toBeVisible();
  });

  test('should keep a team collapsed after the page is reloaded', async ({ page, utils }) => {
    const collapsedTeam = await seedTeam(utils);
    const hidden = await seedProject(utils, collapsedTeam.id);
    const openTeam = await seedTeam(utils);
    const shown = await seedProject(utils, openTeam.id);
    await projects.goto();
    await projects.sectionToggle(projects.teamSection(collapsedTeam.name)).click();
    await expect(projects.projectCard(hidden.name)).toHaveCount(0);

    await page.reload();

    await expect(projects.projectCard(shown.name)).toBeVisible();
    await expect(projects.projectCard(hidden.name)).toHaveCount(0);
    await expect(projects.sectionToggle(projects.teamSection(collapsedTeam.name))).toHaveAttribute('aria-expanded', 'false');
  });

  test('should collapse and expand the projects in no team', async ({ utils }) => {
    await seedTeam(utils); // the "No team" section is shown once there are teams
    const project = await seedProject(utils);
    await projects.goto();

    await projects.sectionToggle(projects.noTeamSection).click();

    await expect(projects.projectCard(project.name)).toHaveCount(0);
    await projects.sectionToggle(projects.noTeamSection).click();
    await expect(projects.projectCard(project.name)).toBeVisible();
  });

  test('should collapse and expand every team at once', async ({ utils }) => {
    const first = await seedProject(utils, (await seedTeam(utils)).id);
    const second = await seedProject(utils, (await seedTeam(utils)).id);
    await projects.goto();
    await expect(projects.toggleAllTeamsButton).toHaveText('Collapse all');

    await projects.toggleAllTeamsButton.click();

    await expect(projects.projectCard(first.name)).toHaveCount(0);
    await expect(projects.projectCard(second.name)).toHaveCount(0);
    await expect(projects.toggleAllTeamsButton).toHaveText('Expand all');
    await projects.toggleAllTeamsButton.click();
    await expect(projects.projectCard(first.name)).toBeVisible();
    await expect(projects.projectCard(second.name)).toBeVisible();
    await expect(projects.toggleAllTeamsButton).toHaveText('Collapse all');
  });

  test('should move a project to another team', async ({ utils }) => {
    const from = await seedTeam(utils, 'e2e-team-from');
    const to = await seedTeam(utils, 'e2e-team-to');
    const project = await seedProject(utils, from.id);
    await projects.goto();

    await projects.moveProject(project.name, to.name);

    await expect(projects.projectMovedToast).toBeVisible();
    await expect(projects.teamSection(to.name).getByText(project.name, { exact: true })).toBeVisible();
    await expect(projects.teamSection(from.name).getByTestId('project-card')).toHaveCount(0);
    expect((await utils.getProjectByName(project.name))?.teamId).toBe(to.id);
  });

  test('should move a project out of its team', async ({ utils }) => {
    const team = await seedTeam(utils);
    const project = await seedProject(utils, team.id);
    await projects.goto();

    await projects.moveProject(project.name, null);

    await expect(projects.projectMovedToast).toBeVisible();
    await expect(projects.noTeamSection.getByText(project.name, { exact: true })).toBeVisible();
    await expect(projects.teamSection(team.name).getByTestId('project-card')).toHaveCount(0);
    expect((await utils.getProjectByName(project.name))?.teamId).toBeNull();
  });

  test('should rename a team', async ({ utils }) => {
    const team = await seedTeam(utils);
    const newName = uniqueName('e2e-team-renamed');
    await projects.goto();

    await projects.editTeam(team.name, { name: newName, description: 'Renamed team' });

    await expect(projects.teamUpdatedToast).toBeVisible();
    await expect(projects.teamSection(newName)).toContainText('Renamed team');
    await expect(projects.teamSection(team.name)).toHaveCount(0);
    expect(await utils.getTeamById(team.id)).toEqual({ id: team.id, name: newName, description: 'Renamed team' });
  });

  test('should delete a team that has no projects', async ({ utils }) => {
    const team = await seedTeam(utils);
    await projects.goto();

    await projects.openDeleteTeam(team.name);
    await projects.deleteTeamConfirmButton.click();

    await expect(projects.teamDeletedToast).toBeVisible();
    await expect(projects.teamSection(team.name)).toHaveCount(0);
    expect(await utils.getTeamById(team.id)).toBeNull();
  });

  test('should not offer to delete a team that still has projects', async ({ utils }) => {
    const team = await seedTeam(utils);
    const project = await seedProject(utils, team.id);
    await projects.goto();

    await projects.openDeleteTeam(team.name);

    await expect(projects.deleteTeamDialog).toContainText('It still has 1 project. Delete them or move them to another team first.');
    await expect(projects.deleteTeamConfirmButton).toHaveCount(0);
    expect(await utils.countOwnedRows('team', team.id)).toEqual(utils.ownedRowCounts('team', 1));
    expect((await utils.getProjectByName(project.name))?.teamId).toBe(team.id);
  });

  test('should refuse to delete a team that got a project after the page loaded', async ({ utils }) => {
    const team = await seedTeam(utils);
    await projects.goto();
    await expect(projects.teamSection(team.name).getByTestId('team-project-count')).toHaveText('0 projects');
    // Someone else adds a project to the team: the page still shows it empty, the server must refuse
    const project = await seedProject(utils, team.id);

    await projects.openDeleteTeam(team.name);
    await projects.deleteTeamConfirmButton.click();

    await expect(projects.teamHasProjectsToast).toBeVisible();
    await expect(projects.teamSection(team.name).getByText(project.name, { exact: true })).toBeVisible();
    expect(await utils.countOwnedRows('team', team.id)).toEqual(utils.ownedRowCounts('team', 1));
  });
});
