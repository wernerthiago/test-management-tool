import { Page, Locator } from '@playwright/test';
import { resolveBaseUrl } from '../testUtils';

export class ProjectSelectionPage {
  readonly page: Page;
  readonly heading: Locator;
  readonly signedInUser: Locator;
  readonly adminPanelButton: Locator;
  readonly signOutButton: Locator;
  readonly signOutEverywhereButton: Locator;
  readonly projectDeletedToast: Locator;
  readonly createTeamButton: Locator;
  readonly teamNameInput: Locator;
  readonly teamDescriptionInput: Locator;
  readonly teamSubmitButton: Locator;
  readonly noTeamSection: Locator;
  readonly projectNameInput: Locator;
  readonly projectTeamSelect: Locator;
  readonly createProjectSubmitButton: Locator;
  readonly moveProjectTeamSelect: Locator;
  readonly moveProjectSubmitButton: Locator;
  readonly deleteTeamDialog: Locator;
  readonly deleteTeamConfirmButton: Locator;
  readonly teamCreatedToast: Locator;
  readonly teamUpdatedToast: Locator;
  readonly teamDeletedToast: Locator;
  readonly projectMovedToast: Locator;
  readonly teamHasProjectsToast: Locator;
  /** "Collapse all" / "Expand all", shown when there are two sections or more */
  readonly toggleAllTeamsButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByText('Select a project to get started or create a new one');
    this.signedInUser = page.getByTestId('signed-in-user');
    this.adminPanelButton = page.getByTestId('open-admin-panel');
    this.signOutButton = page.getByTestId('sign-out');
    this.signOutEverywhereButton = page.getByTestId('sign-out-everywhere');
    this.projectDeletedToast = page.getByText('Project deleted successfully');
    this.createTeamButton = page.getByTestId('create-team');
    this.teamNameInput = page.getByTestId('team-name');
    this.teamDescriptionInput = page.getByTestId('team-description');
    this.teamSubmitButton = page.getByTestId('team-submit');
    this.noTeamSection = page.getByTestId('no-team-section');
    this.projectNameInput = page.getByLabel('Project Name *');
    this.projectTeamSelect = page.getByTestId('project-team-select');
    this.createProjectSubmitButton = page.getByTestId('create-project-submit');
    this.moveProjectTeamSelect = page.getByTestId('move-project-team-select');
    this.moveProjectSubmitButton = page.getByTestId('move-project-submit');
    this.deleteTeamDialog = page.getByTestId('delete-team-dialog');
    this.deleteTeamConfirmButton = page.getByTestId('delete-team-confirm');
    this.teamCreatedToast = page.getByText('Team created');
    this.teamUpdatedToast = page.getByText('Team updated');
    this.teamDeletedToast = page.getByText('Team deleted');
    this.projectMovedToast = page.getByText('Project moved');
    this.toggleAllTeamsButton = page.getByTestId('toggle-all-teams');
    this.teamHasProjectsToast = page.getByText('This team still has projects. Delete them or move them to another team before deleting the team.');
  }

  async goto() {
    await this.page.goto(new URL('/', await resolveBaseUrl()).toString());
  }

  projectCard(name: string) {
    return this.page.getByTestId('project-card').filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** Deletes a project from its card, accepting the confirmation prompt. */
  async deleteProject(name: string) {
    this.page.once('dialog', (dialog) => dialog.accept());
    await this.projectCard(name).getByTestId('delete-project').click();
  }

  /** The section listing a team's projects, found by the team's name. */
  teamSection(name: string) {
    return this.page.getByTestId('team-section').filter({ has: this.page.getByRole('heading', { name, exact: true }) });
  }

  /** The button in a section's heading that expands and collapses its projects (aria-expanded tells which). */
  sectionToggle(section: Locator) {
    return section.getByTestId('team-toggle');
  }

  async createTeam(name: string, description?: string) {
    await this.createTeamButton.click();
    await this.teamNameInput.fill(name);
    if (description !== undefined) await this.teamDescriptionInput.fill(description);
    await this.teamSubmitButton.click();
  }

  async editTeam(currentName: string, { name, description }: { name: string; description: string }) {
    await this.teamSection(currentName).getByTestId('edit-team').click();
    await this.teamNameInput.fill(name);
    await this.teamDescriptionInput.fill(description);
    await this.teamSubmitButton.click();
  }

  /** Creates a project from a team's "Add project" button, which picks that team in the dialog. */
  async addProjectToTeam(teamName: string, projectName: string) {
    await this.teamSection(teamName).getByTestId('team-add-project').click();
    await this.projectNameInput.fill(projectName);
    await this.createProjectSubmitButton.click();
  }

  /** Moves a project to a team, or out of its team with teamName null. */
  async moveProject(projectName: string, teamName: string | null) {
    await this.projectCard(projectName).getByTestId('move-project').click();
    await this.moveProjectTeamSelect.click();
    await this.page.getByRole('option', { name: teamName ?? 'No team', exact: true }).click();
    await this.moveProjectSubmitButton.click();
  }

  /** Opens the delete dialog of a team (which only offers to delete a team without projects). */
  async openDeleteTeam(name: string) {
    await this.teamSection(name).getByTestId('delete-team').click();
  }
}
