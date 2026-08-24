import type { GymkoDatabase } from "../../../apps/server/src/database.js";
import {
  getProfile,
  updateProfile,
} from "../../../apps/server/src/profile-service.js";

export interface ToolActor {
  userId: string;
  scopes: Set<string>;
}

export async function callGymkoTool(
  database: GymkoDatabase,
  actor: ToolActor,
  name: string,
  input: unknown,
  correlationId: string,
): Promise<unknown> {
  if (name === "gymko.get_profile") {
    if (!actor.scopes.has("profile:read")) throw new Error("SCOPE_REQUIRED");
    const profile = getProfile(database, actor.userId);
    if (!profile) throw new Error("PROFILE_NOT_FOUND");
    return profile;
  }
  if (name === "gymko.update_profile") {
    if (!actor.scopes.has("profile:write")) throw new Error("SCOPE_REQUIRED");
    return updateProfile(database, actor.userId, input, correlationId);
  }
  throw new Error("TOOL_NOT_FOUND");
}

export const toolDefinitions = [
  {
    name: "gymko.get_profile",
    description: "Read the authenticated Gymko profile",
    inputSchema: { type: "object", additionalProperties: false },
  },
  {
    name: "gymko.update_profile",
    description: "Update the authenticated adult Gymko profile",
    inputSchema: { type: "object", additionalProperties: false },
  },
] as const;
