import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Actor } from "./auth.js";
import { profileSchema } from "./contracts.js";
import type { GymkoDatabase } from "./database.js";
import { getProfile, updateProfile } from "./profile-service.js";
import {
  generateDailyPlan,
  getDailyPlan,
  logWorkoutEvent,
} from "./workout-service.js";

export function createGymkoMcpServer(
  database: GymkoDatabase,
  actor: Actor,
  correlationId: string,
) {
  const server = new McpServer({ name: "gymko", version: "0.1.0" });
  server.registerTool(
    "gymko.complete_daily_plan",
    {
      description: "Mark the authenticated user's daily workout complete",
      inputSchema: {
        date: z.iso.date(),
        idempotencyKey: z.string().min(1).max(128),
      },
    },
    async ({ date, idempotencyKey }) => {
      if (!actor.scopes.has("workout:write")) throw new Error("SCOPE_REQUIRED");
      const plan = logWorkoutEvent(
        database,
        actor.userId,
        date,
        "complete",
        idempotencyKey,
        correlationId,
      );
      return {
        content: [
          { type: "text" as const, text: `Workout ${date}: completed` },
        ],
        structuredContent: plan as Record<string, unknown>,
      };
    },
  );
  server.registerTool(
    "gymko.generate_daily_plan",
    {
      description: "Generate a safe equipment-free daily workout",
      inputSchema: { date: z.iso.date() },
    },
    async ({ date }) => {
      if (!actor.scopes.has("workout:write")) throw new Error("SCOPE_REQUIRED");
      const result = generateDailyPlan(
        database,
        actor.userId,
        date,
        correlationId,
      );
      if (result.veto) throw new Error(result.veto.code);
      return {
        content: [
          {
            type: "text" as const,
            text: `${date}: ${result.value.durationMinutes} min, ${result.value.exercises.length} exercises (${result.value.status})`,
          },
        ],
        structuredContent: result.value as Record<string, unknown>,
      };
    },
  );
  server.registerTool(
    "gymko.get_profile",
    {
      description: "Read the authenticated Gymko profile",
      inputSchema: {},
    },
    async () => {
      if (!actor.scopes.has("profile:read")) throw new Error("SCOPE_REQUIRED");
      const profile = getProfile(database, actor.userId);
      if (!profile) throw new Error("PROFILE_NOT_FOUND");
      return {
        content: [{ type: "text" as const, text: JSON.stringify(profile) }],
        structuredContent: profile as unknown as Record<string, unknown>,
      };
    },
  );
  server.registerTool(
    "gymko.get_daily_plan",
    {
      description: "Read the authenticated user's daily workout",
      inputSchema: { date: z.iso.date() },
    },
    async ({ date }) => {
      if (!actor.scopes.has("workout:read")) throw new Error("SCOPE_REQUIRED");
      const plan = getDailyPlan(database, actor.userId, date);
      if (!plan) throw new Error("DAILY_PLAN_NOT_FOUND");
      return {
        content: [
          {
            type: "text" as const,
            text: `${date}: ${plan.durationMinutes} min, ${plan.exercises.length} exercises (${plan.status})`,
          },
        ],
        structuredContent: plan as Record<string, unknown>,
      };
    },
  );
  server.registerTool(
    "gymko.update_profile",
    {
      description: "Update the authenticated adult Gymko profile",
      inputSchema: profileSchema.shape,
    },
    async (input) => {
      if (!actor.scopes.has("profile:write")) throw new Error("SCOPE_REQUIRED");
      const profile = updateProfile(
        database,
        actor.userId,
        input,
        correlationId,
      );
      return {
        content: [{ type: "text" as const, text: JSON.stringify(profile) }],
        structuredContent: profile as unknown as Record<string, unknown>,
      };
    },
  );
  return server;
}
