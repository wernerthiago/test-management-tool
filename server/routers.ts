import { clearSessionCookie, toPublicUser } from "./_core/auth";
import { adminProcedure, authedProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { nanoid } from "nanoid";
import * as db from "./db";
import { TRPCError } from "@trpc/server";
import { comparePassword, hashPassword, validatePasswordStrength } from "./utils/password";
import { isLocked, lockoutPolicy } from "./utils/loginLockout";
import { apiTokenDisplayPrefix, generateApiToken, hashApiToken } from "./utils/apiToken";
import { generateShareToken, publicShareLinksEnabled, renderRunReportById, toShareInfo } from "./reports/shareLinks";

const roleSchema = z.enum(["admin", "user"]);
const TEAM_NOT_FOUND_MSG = "Team not found";
const TEAM_HAS_PROJECTS_MSG =
  "This team still has projects. Delete them or move them to another team before deleting the team.";
/** Same rules as a password the user chooses (they replace it at first sign-in anyway). */
const temporaryPasswordSchema = z.string().superRefine((value, ctx) => {
  for (const message of validatePasswordStrength(value).errors) {
    ctx.addIssue({ code: "custom", message: message.replace(/^Password/, "Temporary password") });
  }
});

/** Refuses changes that would leave QualityLoom without any admin. */
async function assertNotLastAdmin(userId: string) {
  const target = await db.getUserById(userId);
  if (target?.role === "admin" && (await db.countAdmins()) <= 1) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "QualityLoom must keep at least one admin" });
  }
}

export const appRouter = router({
  auth: router({
    me: publicProcedure.query(({ ctx }) => (ctx.user ? toPublicUser(ctx.user) : null)),
    /** Ends this session: its cookie stops working even if it was copied. */
    logout: publicProcedure.mutation(async ({ ctx }) => {
      if (ctx.sessionId) await db.deleteSession(ctx.sessionId);
      clearSessionCookie(ctx.req, ctx.res);
      return { success: true } as const;
    }),
    /** Ends every session of the signed-in user, on every device, this one included. */
    logoutEverywhere: authedProcedure.mutation(async ({ ctx }) => {
      await db.deleteUserSessions(ctx.user.id);
      clearSessionCookie(ctx.req, ctx.res);
      return { success: true } as const;
    }),
    changePassword: authedProcedure
      .input(z.object({ currentPassword: z.string().min(1), newPassword: z.string() }))
      .mutation(async ({ ctx, input }) => {
        // A wrong current password is a password guess too: it counts toward the same lockout as sign-in
        const policy = lockoutPolicy();
        if (isLocked(ctx.user)) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: `Too many wrong passwords. Try again in ${Math.round(policy.lockoutMs / 60_000)} minutes.`,
          });
        }
        if (!ctx.user.passwordHash || !(await comparePassword(input.currentPassword, ctx.user.passwordHash))) {
          await db.recordFailedLogin(ctx.user.id, policy);
          throw new TRPCError({ code: "BAD_REQUEST", message: "Current password is incorrect" });
        }
        if (input.newPassword === input.currentPassword) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "New password must be different from the current one" });
        }
        const strength = validatePasswordStrength(input.newPassword, { login: ctx.user.email });
        if (!strength.valid) {
          throw new TRPCError({ code: "BAD_REQUEST", message: strength.errors.join(". ") });
        }
        await db.updateUserPassword(ctx.user.id, await hashPassword(input.newPassword), false);
        await db.clearLoginLockout(ctx.user.id);
        // Whoever knew the old password may hold a session: end all of them but this one
        await db.deleteUserSessions(ctx.user.id, ctx.sessionId ?? undefined);
        return { success: true } as const;
      }),
  }),

  admin: router({
    listUsers: adminProcedure.query(async () => (await db.getAllUsers()).map(toPublicUser)),

    createUser: adminProcedure
      .input(
        z.object({
          name: z.string().trim().min(1, "Name is required").max(255),
          email: z.string().trim().toLowerCase().email("Invalid email address"),
          role: roleSchema,
          temporaryPassword: temporaryPasswordSchema,
        })
      )
      .mutation(async ({ input }) => {
        if (await db.getUserByEmail(input.email)) {
          throw new TRPCError({ code: "CONFLICT", message: "A user with this email already exists" });
        }
        if (input.temporaryPassword.trim().toLowerCase() === input.email) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Temporary password must not be the user's email or username" });
        }
        const id = nanoid();
        await db.createUser({
          id,
          name: input.name,
          email: input.email,
          role: input.role,
          passwordHash: await hashPassword(input.temporaryPassword),
          mustChangePassword: true,
        });
        return { id };
      }),

    updateRole: adminProcedure
      .input(z.object({ userId: z.string(), role: roleSchema }))
      .mutation(async ({ input }) => {
        if (input.role !== "admin") await assertNotLastAdmin(input.userId);
        await db.updateUserRole(input.userId, input.role);
        return { success: true } as const;
      }),

    resetPassword: adminProcedure
      .input(z.object({ userId: z.string(), temporaryPassword: temporaryPasswordSchema }))
      .mutation(async ({ input }) => {
        const target = await db.getUserById(input.userId);
        if (!target) {
          throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });
        }
        if (target.email && input.temporaryPassword.trim().toLowerCase() === target.email.toLowerCase()) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Temporary password must not be the user's email or username" });
        }
        await db.updateUserPassword(input.userId, await hashPassword(input.temporaryPassword), true);
        await db.clearLoginLockout(input.userId);
        // The user signs in again with the temporary password, on every device
        await db.deleteUserSessions(input.userId);
        return { success: true } as const;
      }),

    /** Lifts a lockout after too many wrong passwords, before it ends by itself. */
    unlockUser: adminProcedure
      .input(z.object({ userId: z.string() }))
      .mutation(async ({ input }) => {
        if (!(await db.getUserById(input.userId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });
        }
        await db.clearLoginLockout(input.userId);
        return { success: true } as const;
      }),

    deleteUser: adminProcedure
      .input(z.object({ userId: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (input.userId === ctx.user.id) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot delete your own account" });
        }
        await assertNotLastAdmin(input.userId);
        await db.deleteUser(input.userId);
        return { success: true } as const;
      }),
  }),

  apiTokens: router({
    list: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => db.getApiTokensByProject(input.projectId)),

    /** Returns the token once; afterwards only its prefix can be shown. */
    create: protectedProcedure
      .input(z.object({ projectId: z.string(), name: z.string().trim().min(1, "Name is required").max(255) }))
      .mutation(async ({ ctx, input }) => {
        if (!(await db.getProjectById(input.projectId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        }
        const token = generateApiToken();
        await db.createApiToken({
          id: nanoid(),
          projectId: input.projectId,
          name: input.name,
          tokenHash: hashApiToken(token),
          tokenPrefix: apiTokenDisplayPrefix(token),
          createdBy: ctx.user.id,
        });
        return { token };
      }),

    revoke: protectedProcedure
      .input(z.object({ id: z.string(), projectId: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteApiToken(input.id, input.projectId);
        return { success: true } as const;
      }),
  }),

  /** Teams group projects on the landing page; they grant no permissions. */
  teams: router({
    list: protectedProcedure.query(async () => db.getAllTeams()),

    create: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1, "Team name is required").max(255),
          description: z.string().trim().max(5000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const team = { id: nanoid(), name: input.name, description: input.description || null, createdBy: ctx.user.id };
        await db.createTeam(team);
        return team;
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.string(),
          name: z.string().trim().min(1, "Team name is required").max(255).optional(),
          description: z.string().trim().max(5000).optional(),
        })
      )
      .mutation(async ({ input }) => {
        if (!(await db.getTeamById(input.id))) {
          throw new TRPCError({ code: "NOT_FOUND", message: TEAM_NOT_FOUND_MSG });
        }
        await db.updateTeam(input.id, {
          name: input.name,
          description: input.description === undefined ? undefined : input.description || null,
        });
        return { success: true } as const;
      }),

    /** Refused while the team has projects: they must be deleted or moved to another team first. */
    delete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        if ((await db.deleteTeam(input.id)) === "has_projects") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: TEAM_HAS_PROJECTS_MSG });
        }
        return { success: true } as const;
      }),
  }),

  projects: router({
    list: protectedProcedure.query(async () => {
      return await db.getAllProjects();
    }),

    create: protectedProcedure
      .input(
        z.object({
          name: z.string().min(1).max(255),
          description: z.string().optional(),
          teamId: z.string().nullable().optional(), // null or omitted: no team
        })
      )
      .mutation(async ({ ctx, input }) => {
        const projectId = nanoid();
        const project = {
          id: projectId,
          name: input.name,
          description: input.description || null,
          teamId: input.teamId || null,
          createdBy: ctx.user.id,
        };
        if (!(await db.createProject(project))) {
          throw new TRPCError({ code: "NOT_FOUND", message: TEAM_NOT_FOUND_MSG });
        }
        
        // Create default custom fields for the project
        await db.createCustomField({
          id: nanoid(),
          projectId: projectId,
          name: "Priority",
          fieldType: "dropdown",
          options: "low,medium,high,critical",
          isRequired: false,
        });
        
        await db.createCustomField({
          id: nanoid(),
          projectId: projectId,
          name: "Type",
          fieldType: "dropdown",
          options: "manual,automated",
          isRequired: false,
        });
        
        return project;
      }),

    get: protectedProcedure
      .input(z.object({ id: z.string() }))
      .query(async ({ input }) => {
        return await db.getProjectById(input.id);
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.string(),
          name: z.string().min(1).max(255).optional(),
          description: z.string().optional(),
          teamId: z.string().nullable().optional(), // null: move the project out of its team
        })
      )
      .mutation(async ({ input }) => {
        const { id, teamId, ...data } = input;
        if (!(await db.updateProject(id, { ...data, teamId: teamId === undefined ? undefined : teamId || null }))) {
          throw new TRPCError({ code: "NOT_FOUND", message: TEAM_NOT_FOUND_MSG });
        }
        return { success: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteProject(input.id);
        return { success: true };
      }),
  }),

  folders: router({
    list: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => {
        const [list, testCaseCounts] = await Promise.all([
          db.getFoldersByProject(input.projectId),
          db.countTestCasesByFolder(input.projectId),
        ]);
        return list.map((folder) => ({ ...folder, testCaseCount: testCaseCounts.get(folder.id) ?? 0 }));
      }),

    create: protectedProcedure
      .input(
        z.object({
          projectId: z.string(),
          name: z.string().min(1).max(255),
          parentId: z.string().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const folder = {
          id: nanoid(),
          projectId: input.projectId,
          name: input.name,
          parentId: input.parentId || null,
        };
        return await db.createFolder(folder);
      }),

    // The folder's test cases and subfolders move to its parent folder, or to the root
    delete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteFolder(input.id);
        return { success: true };
      }),
  }),

  customFields: router({
    list: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => {
        return await db.getCustomFieldsByProject(input.projectId);
      }),

    create: protectedProcedure
      .input(
        z.object({
          projectId: z.string(),
          name: z.string().min(1).max(255),
          fieldType: z.enum(["text", "number", "dropdown", "multiselect", "date", "checkbox"]),
          options: z.string().optional(),
          isRequired: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const field = {
          id: nanoid(),
          projectId: input.projectId,
          name: input.name,
          fieldType: input.fieldType,
          options: input.options || null,
          isRequired: input.isRequired || false,
        };
        return await db.createCustomField(field);
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.string(),
          name: z.string().min(1).max(255).optional(),
          fieldType: z.enum(["text", "number", "dropdown", "multiselect", "date", "checkbox"]).optional(),
          options: z.string().nullable().optional(),
          isRequired: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        await db.updateCustomField(input.id, {
          name: input.name,
          fieldType: input.fieldType,
          options: input.options,
          isRequired: input.isRequired,
        });
        return { success: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteCustomField(input.id);
        return { success: true };
      }),
  }),

  testCases: router({
    list: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => {
        const testCases = await db.getTestCasesByProject(input.projectId);
        
        // Fetch custom field values for each test case
        const testCasesWithCustomFields = await Promise.all(
          testCases.map(async (tc) => {
            const customFieldValues = await db.getCustomFieldValuesByTestCase(tc.id);
            const customFieldValuesMap: Record<string, string> = {};
            customFieldValues.forEach((cfv) => {
              customFieldValuesMap[cfv.customFieldId] = cfv.value;
            });
            
            return {
              ...tc,
              customFieldValues: customFieldValuesMap,
            };
          })
        );
        
        return testCasesWithCustomFields;
      }),

    listByFolder: protectedProcedure
      .input(z.object({ folderId: z.string() }))
      .query(async ({ input }) => {
        return await db.getTestCasesByFolder(input.folderId);
      }),

    get: protectedProcedure
      .input(z.object({ id: z.string() }))
      .query(async ({ input }) => {
        const testCase = await db.getTestCaseById(input.id);
        if (!testCase) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Test case not found" });
        }

        const steps = await db.getTestStepsByTestCase(input.id);
        const gherkin = await db.getGherkinScenarioByTestCase(input.id);
        const customFieldValues = await db.getCustomFieldValuesByTestCase(input.id);

        return {
          ...testCase,
          steps,
          gherkin,
          customFieldValues,
        };
      }),

    create: protectedProcedure
      .input(
        z.object({
          projectId: z.string(),
          folderId: z.string().optional(),
          title: z.string().min(1).max(500),
          description: z.string().optional(),
          preconditions: z.string().optional(),
          testType: z.enum(["manual", "automated"]).optional(),
          priority: z.enum(["low", "medium", "high", "critical"]).optional(),
          steps: z
            .array(
              z.object({
                stepNumber: z.number(),
                action: z.string(),
                expectedResult: z.string().optional(),
              })
            )
            .optional(),
          gherkin: z
            .object({
              feature: z.string().optional(),
              scenario: z.string(),
              given: z.string().optional(),
              when: z.string().optional(),
              then: z.string().optional(),
            })
            .optional(),
          customFieldValues: z
            .array(
              z.object({
                customFieldId: z.string(),
                value: z.string(),
              })
            )
            .optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const testCaseId = nanoid();
        
        // Get the next test case number for this project
        const testCaseNumber = await db.getNextTestCaseNumber(input.projectId);
        
        const testCase = {
          id: testCaseId,
          projectId: input.projectId,
          testCaseNumber,
          folderId: input.folderId || null,
          title: input.title,
          description: input.description || null,
          preconditions: input.preconditions || null,
          testType: input.testType || "manual",
          priority: input.priority || "medium",
          createdBy: ctx.user.id,
        };

        await db.createTestCase(testCase);

        // Create steps if provided
        if (input.steps && input.steps.length > 0) {
          for (const step of input.steps) {
            await db.createTestStep({
              id: nanoid(),
              testCaseId,
              stepNumber: step.stepNumber,
              action: step.action,
              expectedResult: step.expectedResult || null,
            });
          }
        }

        // Create gherkin scenario if provided
        if (input.gherkin) {
          await db.createGherkinScenario({
            id: nanoid(),
            testCaseId,
            feature: input.gherkin.feature || null,
            scenario: input.gherkin.scenario,
            given: input.gherkin.given || null,
            when: input.gherkin.when || null,
            then: input.gherkin.then || null,
          });
        }

        // Create custom field values if provided
        if (input.customFieldValues && input.customFieldValues.length > 0) {
          for (const cfv of input.customFieldValues) {
            await db.createCustomFieldValue({
              id: nanoid(),
              testCaseId,
              customFieldId: cfv.customFieldId,
              value: cfv.value,
            });
          }
        }

        // Create initial audit log entry
        await db.createAuditLog({
          id: `${testCaseId}_${Date.now()}_created`,
          testCaseId,
          userId: ctx.user.id,
          action: "created",
          fieldName: "test case",
          oldValue: null,
          newValue: input.title,
          timestamp: new Date(),
        });

        return { id: testCaseId };
      }),

    bulkCreate: protectedProcedure
      .input(
        z.object({
          projectId: z.string(),
          testCases: z.array(
            z.object({
              folderId: z.string().optional(),
              title: z.string().min(1).max(500),
              description: z.string().optional(),
              preconditions: z.string().optional(),
              testType: z.enum(["manual", "automated"]).optional(),
              priority: z.enum(["low", "medium", "high", "critical"]).optional(),
              steps: z
                .array(
                  z.object({
                    stepNumber: z.number(),
                    action: z.string(),
                    expectedResult: z.string().optional(),
                  })
                )
                .optional(),
            })
          ),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const createdIds: string[] = [];

        for (const tc of input.testCases) {
          const testCaseId = nanoid();
          const testCaseNumber = await db.getNextTestCaseNumber(input.projectId);
          const testCase = {
            id: testCaseId,
            projectId: input.projectId,
            testCaseNumber,
            folderId: tc.folderId || null,
            title: tc.title,
            description: tc.description || null,
            preconditions: tc.preconditions || null,
            testType: tc.testType || "manual",
            priority: tc.priority || "medium",
            createdBy: ctx.user.id,
          };

          await db.createTestCase(testCase);

          if (tc.steps && tc.steps.length > 0) {
            for (const step of tc.steps) {
              await db.createTestStep({
                id: nanoid(),
                testCaseId,
                stepNumber: step.stepNumber,
                action: step.action,
                expectedResult: step.expectedResult || null,
              });
            }
          }

          createdIds.push(testCaseId);
        }

        return { count: createdIds.length, ids: createdIds };
      }),

    getById: protectedProcedure
      .input(z.object({ id: z.string() }))
      .query(async ({ input }) => {
        const testCase = await db.getTestCaseById(input.id);
        if (!testCase) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Test case not found" });
        }
        
        // Get custom field values
        const customFieldValues = await db.getCustomFieldValuesByTestCase(input.id);
        const customFieldValuesMap: Record<string, string> = {};
        customFieldValues.forEach((cfv) => {
          customFieldValuesMap[cfv.customFieldId] = cfv.value;
        });
        
        return {
          ...testCase,
          customFieldValues: customFieldValuesMap,
        };
      }),

    getAuditLog: protectedProcedure
      .input(z.object({ testCaseId: z.string() }))
      .query(async ({ input }) => {
        return await db.getAuditLogByTestCase(input.testCaseId);
      }),

    getExecutions: protectedProcedure
      .input(z.object({ testCaseId: z.string() }))
      .query(async ({ input }) => {
        return await db.getTestExecutionsByTestCase(input.testCaseId);
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.string(),
          title: z.string().min(1).max(500).optional(),
          description: z.string().optional(),
          preconditions: z.string().optional(),
          folderId: z.string().optional(),
          customFieldValues: z.array(
            z.object({
              customFieldId: z.string(),
              value: z.string(),
            })
          ).optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const { id, customFieldValues, ...data } = input;
        
        // Get old test case for audit logging
        const oldTestCase = await db.getTestCaseById(id);
        if (!oldTestCase) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Test case not found" });
        }
        
        // Update test case
        await db.updateTestCase(id, data);
        
        // Log changes
        const userId = ctx.user.id;
        const timestamp = new Date();
        
        if (input.title && input.title !== oldTestCase.title) {
          await db.createAuditLog({
            id: `${id}_${Date.now()}_title`,
            testCaseId: id,
            userId,
            action: "updated",
            fieldName: "title",
            oldValue: oldTestCase.title,
            newValue: input.title,
            timestamp,
          });
        }
        
        if (input.description !== undefined && input.description !== oldTestCase.description) {
          await db.createAuditLog({
            id: `${id}_${Date.now()}_description`,
            testCaseId: id,
            userId,
            action: "updated",
            fieldName: "description",
            oldValue: oldTestCase.description || "",
            newValue: input.description,
            timestamp,
          });
        }
        
        if (input.preconditions !== undefined && input.preconditions !== oldTestCase.preconditions) {
          await db.createAuditLog({
            id: `${id}_${Date.now()}_preconditions`,
            testCaseId: id,
            userId,
            action: "updated",
            fieldName: "preconditions",
            oldValue: oldTestCase.preconditions || "",
            newValue: input.preconditions,
            timestamp,
          });
        }
        
        // Update custom field values and log changes
        if (customFieldValues) {
          // Fetch old custom field values
          const oldCFVs = await db.getCustomFieldValuesByTestCase(id);
          const oldMap: Record<string, string> = {};
          oldCFVs.forEach((c) => { oldMap[c.customFieldId] = c.value; });

          // Build new map
          const newMap: Record<string, string> = {};
          for (const cfv of customFieldValues) {
            newMap[cfv.customFieldId] = cfv.value;
          }

          // Fetch custom field definitions to show human-readable names
          const customFieldDefs = await db.getCustomFieldsByProject(oldTestCase.projectId);
          const fieldNameMap: Record<string, string> = {};
          customFieldDefs.forEach((f) => { fieldNameMap[f.id] = f.name; });

          // Compare and create audit logs for differences
          const allKeys = new Set<string>([...Object.keys(oldMap), ...Object.keys(newMap)]);
          for (const cfId of Array.from(allKeys)) {
            const oldVal = oldMap[cfId] ?? "";
            const newVal = newMap[cfId] ?? "";
            if (oldVal !== newVal) {
              await db.createAuditLog({
                id: `${id}_${cfId}_${Date.now()}`,
                testCaseId: id,
                userId,
                action: "updated",
                fieldName: fieldNameMap[cfId] || cfId,
                oldValue: oldVal,
                newValue: newVal,
                timestamp,
              });
            }
          }

          // Persist new values (replace existing)
          await db.deleteCustomFieldValuesByTestCase(id);
          for (const cfv of customFieldValues) {
            await db.createCustomFieldValue({
              id: `${id}_${cfv.customFieldId}_${Date.now()}`,
              testCaseId: id,
              customFieldId: cfv.customFieldId,
              value: cfv.value,
              createdAt: new Date(),
            });
          }
        }
        
        return { success: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteTestCase(input.id);
        return { success: true };
      }),
  }),

  testRuns: router({
    list: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => {
        return await db.getTestRunsByProject(input.projectId);
      }),

    get: protectedProcedure
      .input(z.object({ id: z.string() }))
      .query(async ({ input }) => {
        const run = await db.getTestRunById(input.id);
        if (!run) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Test run not found" });
        }

        const executions = await db.getTestExecutionsByRun(input.id);
        return { ...run, executions };
      }),

    create: protectedProcedure
      .input(
        z.object({
          projectId: z.string(),
          name: z.string().min(1).max(255),
          description: z.string().optional(),
          testCaseIds: z.array(z.string()),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const runId = nanoid();
        const run = {
          id: runId,
          projectId: input.projectId,
          runNumber: 0, // Will be auto-generated by createTestRun
          name: input.name,
          description: input.description || null,
          createdBy: ctx.user.id,
        };

        await db.createTestRun(run);

        // Create test executions for each test case
        for (const testCaseId of input.testCaseIds) {
          await db.createTestExecution({
            id: nanoid(),
            testRunId: runId,
            testCaseId,
            status: "not_run",
            executedBy: null,
            executedAt: null,
            duration: null,
            comment: null,
            errorMessage: null,
          });
        }

        return { id: runId };
      }),

    updateExecution: protectedProcedure
      .input(
        z.object({
          id: z.string(),
          status: z.enum(["not_run", "passed", "failed", "blocked", "skipped"]),
          comment: z.string().optional(),
          errorMessage: z.string().optional(),
          duration: z.number().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { id, ...data } = input;
        await db.updateTestExecution(id, {
          ...data,
          executedBy: ctx.user.id,
          executedAt: new Date(),
        });
        return { success: true };
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.string(),
          name: z.string(),
          description: z.string(),
          testCaseIds: z.array(z.string()),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Update test run basic info
        await db.updateTestRun(input.id, {
          name: input.name,
          description: input.description,
        });

        // Get current executions
        const currentExecutions = await db.getTestExecutionsByRun(input.id);
        const currentTestCaseIds = currentExecutions.map(e => e.testCaseId);

        // Remove executions for test cases no longer selected
        for (const execution of currentExecutions) {
          if (!input.testCaseIds.includes(execution.testCaseId)) {
            await db.deleteTestExecution(execution.id);
          }
        }

        // Add executions for newly selected test cases
        for (const testCaseId of input.testCaseIds) {
          if (!currentTestCaseIds.includes(testCaseId)) {
            await db.createTestExecution({
              id: nanoid(),
              testRunId: input.id,
              testCaseId,
              status: "not_run",
              executedBy: null,
              executedAt: null,
              duration: null,
              comment: null,
              errorMessage: null,
            });
          }
        }

        return { success: true };
      }),

    /** The run's self-contained HTML report, for the "Export HTML" download. */
    reportHtml: protectedProcedure
      .input(z.object({ id: z.string() }))
      .query(async ({ input }) => {
        const report = await renderRunReportById(input.id);
        if (!report) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Test run not found" });
        }
        return report;
      }),

    complete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        await db.updateTestRun(input.id, { completedAt: new Date() });
        return { success: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteTestRun(input.id);
        return { success: true };
      }),
  }),

  /** Public, read-only links to a run's HTML report (one per run). */
  reportShares: router({
    get: protectedProcedure
      .input(z.object({ testRunId: z.string() }))
      .query(async ({ input }) => {
        const share = await db.getReportShareByRun(input.testRunId);
        return { enabled: publicShareLinksEnabled(), share: share ? toShareInfo(share) : null };
      }),

    /** Creates the run's link, or replaces it: the previous URL stops working. */
    create: protectedProcedure
      .input(
        z.object({
          testRunId: z.string(),
          expiresInDays: z.number().int().min(1).max(365).nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        if (!publicShareLinksEnabled()) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Public report links are turned off on this server" });
        }
        const run = await db.getTestRunById(input.testRunId);
        if (!run || !(await db.getProjectById(run.projectId))) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Test run not found" });
        }
        await db.upsertReportShare({
          id: nanoid(),
          testRunId: run.id,
          projectId: run.projectId,
          token: generateShareToken(),
          createdBy: ctx.user.id,
          expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000) : null,
        });
        const share = await db.getReportShareByRun(run.id);
        if (!share) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not create the link" });
        }
        return toShareInfo(share);
      }),

    revoke: protectedProcedure
      .input(z.object({ testRunId: z.string() }))
      .mutation(async ({ input }) => {
        await db.deleteReportShareByRun(input.testRunId);
        return { success: true } as const;
      }),
  }),

  analytics: router({
    executionStats: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => {
        return await db.getTestExecutionStats(input.projectId);
      }),

    testCasesByFolder: protectedProcedure
      .input(z.object({ projectId: z.string() }))
      .query(async ({ input }) => {
        return await db.getTestCaseCountByFolder(input.projectId);
      }),

    executionHistory: protectedProcedure
      .input(z.object({ testCaseId: z.string() }))
      .query(async ({ input }) => {
        return await db.getTestExecutionsByTestCase(input.testCaseId);
      }),
  }),
});

export type AppRouter = typeof appRouter;

