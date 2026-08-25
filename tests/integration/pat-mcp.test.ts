import { afterEach, describe, expect, it } from "vitest";
import { Client } from "../../apps/server/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { StreamableHTTPClientTransport } from "../../apps/server/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js";
import { createApp } from "../../apps/server/src/app.js";
import { createInvite } from "../../apps/server/src/auth.js";
import { openDatabase } from "../../apps/server/src/database.js";
import { callGymkoTool } from "../../packages/mcp/src/tools.js";

const cleanup: Array<() => void> = [];
afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

const m1Profile = {
  experience: "beginner" as const,
  availabilityDays: [2, 3, 5],
  sessionDurationMinutes: 20,
  limitations: [] as string[],
  painAreas: [] as string[],
  redFlags: [] as string[],
  preferences: ["low_impact"] as string[],
};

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
      headers: { cookie: cookie!, origin: "http://localhost" },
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
          headers: { authorization: ["Bearer", token].join(" ") },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/v1/me/profile",
          headers: { authorization: ["Bearer", token].join(" ") },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/me/tokens",
          headers: { authorization: ["Bearer", token].join(" ") },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
  });

  it("web profile save creates the read-only agent token and shows it once", async () => {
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
        email: "profile-token@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const header = registration.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];

    const saved = await app.inject({
      method: "POST",
      url: "/profile",
      headers: { cookie: cookie!, origin: "http://localhost" },
      payload: {
        displayName: "Profile Token",
        birthDate: "1990-04-12",
        heightCm: "180",
        weightKg: "80",
        timezone: "Asia/Ho_Chi_Minh",
        goal: "general_fitness",
        consentVersion: "m0-v1",
        ...m1Profile,
      },
    });

    expect(saved.statusCode).toBe(200);
    expect(saved.headers["content-type"]).toContain("text/html");
    expect(saved.body).toContain("Profile saved");
    const token = saved.body.match(/gko_[A-Za-z0-9_-]+/)?.[0];
    expect(token).toBeDefined();
    expect(
      JSON.stringify(
        database.prepare("select * from personal_access_tokens").all(),
      ),
    ).not.toContain(token);
    expect(
      database.prepare("select scopes from personal_access_tokens").get(),
    ).toEqual({ scopes: JSON.stringify(["profile:read"]) });

    const profilePage = await app.inject({
      method: "GET",
      url: "/profile",
      headers: { cookie: cookie! },
    });
    expect(profilePage.body).not.toContain("Create read-only agent token");
  });

  it("rejects cross-site PAT creation with a valid session cookie", async () => {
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
        email: "csrf-token@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const header = registration.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];

    const response = await app.inject({
      method: "POST",
      url: "/v1/me/tokens",
      headers: { cookie: cookie!, origin: "https://attacker.example" },
      payload: { scopes: ["profile:read"] },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "CSRF_REJECTED" });
    expect(
      database
        .prepare("select count(*) as count from personal_access_tokens")
        .get(),
    ).toEqual({ count: 0 });
  });

  it("rejects invalid, expired, and non-future PAT expiry values", async () => {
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
        email: "pat-expiry@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const header = registration.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];

    for (const expiresAt of [
      "tomorrow",
      "2026-08-25T12:00:00+07:00",
      "2000-01-01T00:00:00.000Z",
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/me/tokens",
        headers: { cookie: cookie!, origin: "http://localhost" },
        payload: { scopes: ["profile:read"], expiresAt },
      });
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({ code: "INVALID_EXPIRY" });
    }
    expect(
      database
        .prepare("select count(*) as count from personal_access_tokens")
        .get(),
    ).toEqual({ count: 0 });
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
      ...m1Profile,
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

  it("serves authenticated MCP tools over Streamable HTTP", async () => {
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
        email: "mcp-http@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const header = registration.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];
    const created = await app.inject({
      method: "POST",
      url: "/v1/me/tokens",
      headers: { cookie: cookie!, origin: "http://localhost" },
      payload: {
        scopes: [
          "profile:read",
          "profile:write",
          "workout:read",
          "workout:write",
        ],
      },
    });
    const token = created.json<{ token: string }>().token;
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string")
      throw new Error("missing port");

    const client = new Client({ name: "gymko-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${address.port}/mcp`),
      {
        requestInit: {
          headers: { authorization: ["Bearer", token].join(" ") },
        },
      },
    );
    await client.connect(transport);
    cleanup.push(() => void client.close());
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      "gymko.complete_daily_plan",
      "gymko.generate_daily_plan",
      "gymko.get_profile",
      "gymko.get_daily_plan",
      "gymko.update_profile",
    ]);
    const result = await client.callTool({
      name: "gymko.update_profile",
      arguments: {
        displayName: "Remote MCP",
        birthDate: "1990-04-12",
        heightCm: 175,
        weightKg: 72,
        timezone: "UTC",
        goal: "strength",
        consentVersion: "m0-v1",
        ...m1Profile,
      },
    });
    expect(result.isError).not.toBe(true);
    const read = await client.callTool({
      name: "gymko.get_profile",
      arguments: {},
    });
    expect(JSON.stringify(read.structuredContent)).toContain("Remote MCP");
    const generated = await client.callTool({
      name: "gymko.generate_daily_plan",
      arguments: { date: "2026-08-25" },
    });
    expect(generated.isError).not.toBe(true);
    expect(generated.structuredContent).toMatchObject({
      date: "2026-08-25",
      status: "planned",
    });
    const completed = await client.callTool({
      name: "gymko.complete_daily_plan",
      arguments: { date: "2026-08-25", idempotencyKey: "mcp-complete-1" },
    });
    expect(completed.structuredContent).toMatchObject({ status: "completed" });
  });
});
