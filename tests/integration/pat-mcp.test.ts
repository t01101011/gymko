import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/server/src/app.js";
import { createInvite } from "../../apps/server/src/auth.js";
import { openDatabase } from "../../apps/server/src/database.js";
import { callGymkoTool } from "../../packages/mcp/src/tools.js";

const cleanup: Array<() => void> = [];
afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

describe("scoped PAT and MCP adapter", () => {
  it("shows the raw PAT once, stores only its hash, and enforces scopes", async () => {
    const database = openDatabase(":memory:");
    cleanup.push(() => database.close());
    const app = await createApp({
      database,
      sessionSecret: "test-secret-that-is-long-enough",
    });
    cleanup.push(() => void app.close());
    const invite = await createInvite(database, new Date(Date.now() + 60_000));
    const registration = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        inviteCode: invite,
        email: "agent@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const header = registration.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];
    const created = await app.inject({
      method: "POST",
      url: "/v1/me/tokens",
      headers: { cookie: cookie! },
      payload: { name: "Hermes", scopes: ["profile:read"] },
    });
    expect(created.statusCode).toBe(201);
    const token = created.json<{ token: string }>().token;
    expect(token).toMatch(/^gko_/);
    expect(
      JSON.stringify(
        database.prepare("select * from personal_access_tokens").all(),
      ),
    ).not.toContain(token);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/me/profile",
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/v1/me/profile",
          headers: { authorization: `Bearer ${token}` },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/me/tokens",
          headers: { authorization: `Bearer ${token}` },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
  });

  it("MCP reads and updates through the same profile service", async () => {
    const database = openDatabase(":memory:");
    cleanup.push(() => database.close());
    database
      .prepare(
        "insert into users(id,email,password_hash,created_at) values('usr_test','mcp@example.com','unused',?)",
      )
      .run(new Date().toISOString());
    const actor = {
      userId: "usr_test",
      scopes: new Set(["profile:read", "profile:write"]),
    };
    const profile = {
      displayName: "MCP User",
      birthDate: "1990-04-12",
      heightCm: 175,
      weightKg: 72,
      timezone: "Asia/Ho_Chi_Minh",
      goal: "strength",
      consentVersion: "m0-v1",
    };
    const updated = await callGymkoTool(
      database,
      actor,
      "gymko.update_profile",
      profile,
      "corr-mcp",
    );
    expect(updated).toMatchObject(profile);
    expect(
      await callGymkoTool(
        database,
        actor,
        "gymko.get_profile",
        {},
        "corr-mcp-2",
      ),
    ).toMatchObject(profile);
  });
});
