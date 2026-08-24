import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Actor } from "./auth.js";
import { profileSchema } from "./contracts.js";
import type { GymkoDatabase } from "./database.js";
import { getProfile, updateProfile } from "./profile-service.js";

export function createGymkoMcpServer(
  database: GymkoDatabase,
  actor: Actor,
  correlationId: string,
) {
  const server = new McpServer({ name: "gymko", version: "0.1.0" });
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
