import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  PlusIcon,
  FolderIcon,
  TrashIcon,
  ArrowRightIcon,
  ShieldIcon,
  LogOutIcon,
  KeyRoundIcon,
  UsersIcon,
  PencilIcon,
  FolderInputIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { APP_TITLE } from "@/const";
import { toast } from "sonner";
import { useLocation } from "wouter";

type Project = inferRouterOutputs<AppRouter>["projects"]["list"][number];
type Team = inferRouterOutputs<AppRouter>["teams"]["list"][number];

/** Select value for "No team": Radix Select items cannot have an empty value. */
const NO_TEAM = "none";
const toTeamId = (choice: string) => (choice === NO_TEAM ? null : choice);
const projectCountLabel = (count: number) => `${count} ${count === 1 ? "project" : "projects"}`;

/** Key of the "No team" section in the collapsed set (team ids are nanoids, so it cannot clash). */
const NO_TEAM_SECTION = "no-team";
/** The sections collapsed on this browser, kept between visits like the selected project. */
const COLLAPSED_TEAMS_KEY = "collapsedTeams";

function readCollapsedTeams(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(COLLAPSED_TEAMS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Which team sections are collapsed, remembered in localStorage. */
function useCollapsedTeams() {
  const [collapsed, setCollapsed] = useState(readCollapsedTeams);
  const update = (next: Set<string>) => {
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_TEAMS_KEY, JSON.stringify(Array.from(next)));
    } catch {
      // Storage full or disabled: the choice still holds until the page is left
    }
  };
  const setOpen = (id: string, open: boolean) => {
    const next = new Set(collapsed);
    if (open) next.delete(id);
    else next.add(id);
    update(next);
  };
  return { collapsed, setOpen, setAllOpen: (ids: string[], open: boolean) => update(open ? new Set() : new Set(ids)) };
}

/**
 * A team's projects (or those in no team) under a header whose title expands and collapses them. The actions and
 * the project count stay in the header while the projects are hidden.
 */
function TeamSection({
  title,
  count,
  description,
  actions,
  open,
  onOpenChange,
  testId,
  children,
}: {
  title: string;
  count: number;
  description?: string | null;
  actions?: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <section data-testid={testId} className="space-y-4">
        <div className="flex items-start justify-between gap-4 border-b pb-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-3">
              {/* The button inside the heading (not the other way round): the heading's name stays the title */}
              <h2 className="text-2xl font-semibold min-w-0">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="group/toggle flex items-center gap-2 max-w-full text-left rounded-md hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-testid="team-toggle"
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className="h-5 w-5 flex-shrink-0 text-muted-foreground transition-transform group-data-[state=open]/toggle:rotate-90"
                    />
                    <span className="truncate">{title}</span>
                  </button>
                </CollapsibleTrigger>
              </h2>
              <span className="text-sm text-muted-foreground flex-shrink-0" data-testid="team-project-count">
                {projectCountLabel(count)}
              </span>
            </div>
            {description && <p className="text-sm text-muted-foreground line-clamp-2 mt-1 ml-7">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-1 flex-shrink-0">{actions}</div>}
        </div>
        <CollapsibleContent data-testid="team-projects">{children}</CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/** "No team" plus every team, for the create and move dialogs. */
function TeamSelect({ teams, value, onChange, testId }: { teams: Team[]; value: string; onChange: (value: string) => void; testId: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_TEAM}>No team</SelectItem>
        {teams.map((team) => (
          <SelectItem key={team.id} value={team.id}>
            {team.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ProjectCard({
  project,
  canMove,
  deleting,
  onOpen,
  onMove,
  onDelete,
}: {
  project: Project;
  canMove: boolean;
  deleting: boolean;
  onOpen: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  return (
    <Card data-testid="project-card" className="hover:shadow-xl transition-all cursor-pointer group relative" onClick={onOpen}>
      <CardHeader>
        {/* min-w-0: CardHeader is a grid; without it a long name widens the card and pushes the buttons onto the next card */}
        <div className="flex items-start justify-between min-w-0">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
              <FolderIcon className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <CardTitle className="text-xl truncate">{project.name}</CardTitle>
            </div>
          </div>
          <div className="flex flex-shrink-0">
            {canMove && (
              <Button
                variant="ghost"
                size="icon"
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                aria-label="Move to another team"
                title="Move to another team"
                data-testid="move-project"
                onClick={(e) => {
                  e.stopPropagation();
                  onMove();
                }}
              >
                <FolderInputIcon className="h-4 w-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              aria-label="Delete project"
              data-testid="delete-project"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              disabled={deleting}
            >
              <TrashIcon className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        </div>
        <CardDescription className="line-clamp-2 mt-2">{project.description || "No description"}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">
            Created {project.createdAt ? new Date(project.createdAt).toLocaleDateString() : "N/A"}
          </span>
          <Button variant="ghost" size="sm" className="group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
            Open
            <ArrowRightIcon className="h-4 w-4 ml-2" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function ProjectSelection() {
  const [, setLocation] = useLocation();
  const { user, logout, logoutEverywhere } = useAuth({ redirectOnUnauthenticated: true });

  // Create project dialog
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [projectTeam, setProjectTeam] = useState(NO_TEAM);

  // Create / edit team dialog (team: the team being edited)
  const [teamDialog, setTeamDialog] = useState<{ team: Team | null } | null>(null);
  const [teamName, setTeamName] = useState("");
  const [teamDescription, setTeamDescription] = useState("");

  const [moveTarget, setMoveTarget] = useState<Project | null>(null);
  const [moveTeam, setMoveTeam] = useState(NO_TEAM);
  const [deleteTeamTarget, setDeleteTeamTarget] = useState<Team | null>(null);

  const { collapsed, setOpen: setTeamOpen, setAllOpen: setAllTeamsOpen } = useCollapsedTeams();

  const utils = trpc.useUtils();
  const { data: projects, isLoading: projectsLoading } = trpc.projects.list.useQuery();
  const { data: teams, isLoading: teamsLoading } = trpc.teams.list.useQuery();
  const isLoading = projectsLoading || teamsLoading;
  const teamList = teams ?? [];

  const createMutation = trpc.projects.create.useMutation({
    onSuccess: (data) => {
      utils.projects.list.invalidate();
      toast.success("Project created successfully");
      setCreateDialogOpen(false);
      setName("");
      setDescription("");
      // Automatically navigate to the new project
      localStorage.setItem("selectedProjectId", data.id);
      setLocation("/dashboard");
    },
    onError: (error) => {
      toast.error("Failed to create project: " + error.message);
      utils.teams.list.invalidate();
    },
  });

  const deleteMutation = trpc.projects.delete.useMutation({
    onSuccess: () => {
      utils.projects.list.invalidate();
      toast.success("Project deleted successfully");
      // Clear selected project if it was deleted
      const selectedProjectId = localStorage.getItem("selectedProjectId");
      if (selectedProjectId) {
        localStorage.removeItem("selectedProjectId");
      }
    },
    onError: (error) => {
      toast.error("Failed to delete project: " + error.message);
    },
  });

  const moveMutation = trpc.projects.update.useMutation({
    onSuccess: () => {
      utils.projects.list.invalidate();
      toast.success("Project moved");
      setMoveTarget(null);
    },
    onError: (error) => {
      toast.error("Failed to move project: " + error.message);
      utils.teams.list.invalidate();
    },
  });

  const teamMutationHandlers = (successMessage: string) => ({
    onSuccess: () => {
      utils.teams.list.invalidate();
      toast.success(successMessage);
      setTeamDialog(null);
    },
    onError: (error: { message: string }) => {
      toast.error(error.message);
    },
  });
  const createTeamMutation = trpc.teams.create.useMutation(teamMutationHandlers("Team created"));
  const updateTeamMutation = trpc.teams.update.useMutation(teamMutationHandlers("Team updated"));

  const deleteTeamMutation = trpc.teams.delete.useMutation({
    onSuccess: () => {
      utils.teams.list.invalidate();
      toast.success("Team deleted");
    },
    onError: (error) => {
      // E.g. someone added a project to the team meanwhile: show it
      toast.error(error.message);
      utils.teams.list.invalidate();
      utils.projects.list.invalidate();
    },
  });

  const handleCreate = () => {
    if (!name.trim()) {
      toast.error("Project name is required");
      return;
    }
    createMutation.mutate({ name, description, teamId: toTeamId(projectTeam) });
  };

  const openCreateProject = (teamId: string | null) => {
    setProjectTeam(teamId ?? NO_TEAM);
    setCreateDialogOpen(true);
  };

  const openTeamDialog = (team: Team | null) => {
    setTeamName(team?.name ?? "");
    setTeamDescription(team?.description ?? "");
    setTeamDialog({ team });
  };

  const handleSaveTeam = (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamName.trim()) {
      toast.error("Team name is required");
      return;
    }
    if (teamDialog?.team) {
      updateTeamMutation.mutate({ id: teamDialog.team.id, name: teamName, description: teamDescription });
    } else {
      createTeamMutation.mutate({ name: teamName, description: teamDescription });
    }
  };

  const openMoveProject = (project: Project) => {
    setMoveTeam(project.teamId ?? NO_TEAM);
    setMoveTarget(project);
  };

  const handleDelete = (id: string, projectName: string) => {
    if (confirm(`Are you sure you want to delete "${projectName}"?`)) {
      deleteMutation.mutate({ id });
    }
  };

  const handleSelectProject = (projectId: string) => {
    localStorage.setItem("selectedProjectId", projectId);
    setLocation("/dashboard");
  };

  // Projects by team; a project whose team is missing is shown under "No team"
  const projectsByTeam = new Map<string, Project[]>(teamList.map((team) => [team.id, []]));
  const projectsWithoutTeam: Project[] = [];
  for (const project of projects ?? []) {
    const teamProjects = project.teamId ? projectsByTeam.get(project.teamId) : undefined;
    if (teamProjects) teamProjects.push(project);
    else projectsWithoutTeam.push(project);
  }
  const deleteTeamProjectCount = deleteTeamTarget ? projectsByTeam.get(deleteTeamTarget.id)?.length ?? 0 : 0;
  const sectionIds = [...teamList.map((team) => team.id), ...(projectsWithoutTeam.length > 0 ? [NO_TEAM_SECTION] : [])];
  const anySectionOpen = sectionIds.some((id) => !collapsed.has(id));

  const renderProjectGrid = (list: Project[]) => (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {list.map((project) => (
        <ProjectCard
          key={project.id}
          project={project}
          canMove={teamList.length > 0}
          deleting={deleteMutation.isPending}
          onOpen={() => handleSelectProject(project.id)}
          onMove={() => openMoveProject(project)}
          onDelete={() => handleDelete(project.id, project.name)}
        />
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800">
      <div className="container max-w-6xl py-12">
        {user && (
          <div className="flex items-center justify-end gap-2 mb-6">
            <span className="text-sm text-muted-foreground mr-2" data-testid="signed-in-user">
              {user.name || user.email}
            </span>
            {user.role === "admin" && (
              <Button variant="outline" size="sm" onClick={() => setLocation("/admin")} data-testid="open-admin-panel">
                <ShieldIcon className="h-4 w-4 mr-2" />
                Admin panel
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setLocation("/change-password")}>
              <KeyRoundIcon className="h-4 w-4 mr-2" />
              Change password
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await logout();
                window.location.href = "/login";
              }}
              data-testid="sign-out"
            >
              <LogOutIcon className="h-4 w-4 mr-2" />
              Sign out
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={logoutEverywhere}
              title="End your sessions on every device and browser"
              data-testid="sign-out-everywhere"
            >
              Sign out everywhere
            </Button>
          </div>
        )}
        <div className="text-center mb-12">
          <h1 className="text-4xl font-bold mb-4">{APP_TITLE}</h1>
          <p className="text-lg text-muted-foreground">Select a project to get started or create a new one</p>
        </div>

        <div className="flex justify-center gap-3 mb-8">
          <Button size="lg" className="shadow-lg" onClick={() => openCreateProject(null)} data-testid="create-project">
            <PlusIcon className="h-5 w-5 mr-2" />
            Create New Project
          </Button>
          <Button size="lg" variant="outline" className="shadow-lg" onClick={() => openTeamDialog(null)} data-testid="create-team">
            <UsersIcon className="h-5 w-5 mr-2" />
            Create Team
          </Button>
        </div>

        {isLoading ? (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-48" />
            ))}
          </div>
        ) : teamList.length > 0 ? (
          <div>
            {sectionIds.length > 1 && (
              <div className="flex justify-end mb-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setAllTeamsOpen(sectionIds, !anySectionOpen)}
                  data-testid="toggle-all-teams"
                >
                  {anySectionOpen ? (
                    <ChevronsDownUpIcon className="h-4 w-4 mr-2" />
                  ) : (
                    <ChevronsUpDownIcon className="h-4 w-4 mr-2" />
                  )}
                  {anySectionOpen ? "Collapse all" : "Expand all"}
                </Button>
              </div>
            )}
            <div className="space-y-10">
              {teamList.map((team) => {
                const teamProjects = projectsByTeam.get(team.id) ?? [];
                return (
                  <TeamSection
                    key={team.id}
                    title={team.name}
                    count={teamProjects.length}
                    description={team.description}
                    open={!collapsed.has(team.id)}
                    onOpenChange={(open) => setTeamOpen(team.id, open)}
                    testId="team-section"
                    actions={
                      <>
                        <Button variant="outline" size="sm" onClick={() => openCreateProject(team.id)} data-testid="team-add-project">
                          <PlusIcon className="h-4 w-4 mr-2" />
                          Add project
                        </Button>
                        <Button variant="ghost" size="icon" aria-label="Edit team" onClick={() => openTeamDialog(team)} data-testid="edit-team">
                          <PencilIcon className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Delete team"
                          onClick={() => setDeleteTeamTarget(team)}
                          disabled={deleteTeamMutation.isPending}
                          data-testid="delete-team"
                        >
                          <TrashIcon className="h-4 w-4 text-destructive" />
                        </Button>
                      </>
                    }
                  >
                    {teamProjects.length > 0 ? (
                      renderProjectGrid(teamProjects)
                    ) : (
                      <p className="text-sm text-muted-foreground">No projects in this team yet.</p>
                    )}
                  </TeamSection>
                );
              })}
              {projectsWithoutTeam.length > 0 && (
                <TeamSection
                  title="No team"
                  count={projectsWithoutTeam.length}
                  open={!collapsed.has(NO_TEAM_SECTION)}
                  onOpenChange={(open) => setTeamOpen(NO_TEAM_SECTION, open)}
                  testId="no-team-section"
                >
                  {renderProjectGrid(projectsWithoutTeam)}
                </TeamSection>
              )}
            </div>
          </div>
        ) : projects && projects.length > 0 ? (
          renderProjectGrid(projects)
        ) : (
          <Card className="max-w-md mx-auto">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <div className="h-20 w-20 rounded-full bg-primary/10 flex items-center justify-center mb-4">
                <FolderIcon className="h-10 w-10 text-primary" />
              </div>
              <h3 className="text-xl font-medium mb-2">No projects yet</h3>
              <p className="text-muted-foreground text-center mb-6">Create your first project to start organizing test cases</p>
              <Button onClick={() => openCreateProject(null)} size="lg">
                <PlusIcon className="h-5 w-5 mr-2" />
                Create Your First Project
              </Button>
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create New Project</DialogTitle>
            <DialogDescription>Add a new project to organize your test cases</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="name">Project Name *</Label>
              <Input id="name" placeholder="My Test Project" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                placeholder="Project description..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
              />
            </div>
            {teamList.length > 0 && (
              <div className="space-y-2">
                <Label>Team</Label>
                <TeamSelect teams={teamList} value={projectTeam} onChange={setProjectTeam} testId="project-team-select" />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate} disabled={createMutation.isPending} data-testid="create-project-submit">
              {createMutation.isPending ? "Creating..." : "Create Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!teamDialog} onOpenChange={(open) => !open && setTeamDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{teamDialog?.team ? "Edit Team" : "Create Team"}</DialogTitle>
            <DialogDescription>Teams group projects on this page. Every user can still open every project.</DialogDescription>
          </DialogHeader>
          <form id="team-form" onSubmit={handleSaveTeam} className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="team-name">Team Name *</Label>
              <Input id="team-name" data-testid="team-name" placeholder="Payments" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-description">Description</Label>
              <Textarea
                id="team-description"
                data-testid="team-description"
                placeholder="Team description..."
                value={teamDescription}
                onChange={(e) => setTeamDescription(e.target.value)}
                rows={3}
              />
            </div>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTeamDialog(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="team-form"
              disabled={createTeamMutation.isPending || updateTeamMutation.isPending}
              data-testid="team-submit"
            >
              {teamDialog?.team ? "Save" : "Create Team"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!moveTarget} onOpenChange={(open) => !open && setMoveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move “{moveTarget?.name}”</DialogTitle>
            <DialogDescription>Choose the team this project belongs to. Its test cases, runs and settings do not change.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-4">
            <Label>Team</Label>
            <TeamSelect teams={teamList} value={moveTeam} onChange={setMoveTeam} testId="move-project-team-select" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMoveTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => moveTarget && moveMutation.mutate({ id: moveTarget.id, teamId: toTeamId(moveTeam) })}
              disabled={moveMutation.isPending}
              data-testid="move-project-submit"
            >
              Move
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTeamTarget} onOpenChange={(open) => !open && setDeleteTeamTarget(null)}>
        <AlertDialogContent data-testid="delete-team-dialog">
          {deleteTeamProjectCount > 0 ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>“{deleteTeamTarget?.name}” can't be deleted yet</AlertDialogTitle>
                <AlertDialogDescription>
                  It still has {projectCountLabel(deleteTeamProjectCount)}. Delete them or move them to another team first.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Close</AlertDialogCancel>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete team “{deleteTeamTarget?.name}”?</AlertDialogTitle>
                <AlertDialogDescription>The team has no projects. This cannot be undone.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => deleteTeamTarget && deleteTeamMutation.mutate({ id: deleteTeamTarget.id })}
                  data-testid="delete-team-confirm"
                >
                  Delete team
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
