import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/server/src/app.js";
import { createInvite } from "../../apps/server/src/auth.js";
import { openDatabase } from "../../apps/server/src/database.js";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

describe("browser happy path", () => {
  it("renders invite signup and reaches the profile form after registration", async () => {
    const database = openDatabase(":memory:");
    cleanups.push(() => database.close());
    const app = await createApp({
      database,
      sessionSecret: "test-secret-that-is-long-enough",
    });
    cleanups.push(() => void app.close());
    const invite = await createInvite(database, new Date(Date.now() + 60_000));

    const page = await app.inject({ method: "GET", url: "/signup" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('name="inviteCode"');

    const signup = await app.inject({
      method: "POST",
      url: "/web/signup",
      payload: {
        inviteCode: invite,
        email: "browser@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    expect(signup.statusCode).toBe(302);
    expect(signup.headers.location).toBe("/profile");
    const setCookie = signup.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(
      ";",
    )[0];
    const profile = await app.inject({
      method: "GET",
      url: "/profile",
      headers: { cookie: cookie! },
    });
    expect(profile.statusCode).toBe(200);
    expect(profile.body).toContain("Your profile");
  });

  it("rejects a hostile-origin browser profile submission", async () => {
    const database = openDatabase(":memory:");
    cleanups.push(() => database.close());
    const app = await createApp({
      database,
      sessionSecret: "test-secret-that-is-long-enough",
    });
    cleanups.push(() => void app.close());
    const invite = await createInvite(database, new Date(Date.now() + 60_000));
    const signup = await app.inject({
      method: "POST",
      url: "/web/signup",
      payload: {
        inviteCode: invite,
        email: "browser-csrf@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const setCookie = signup.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(
      ";",
    )[0];
    const response = await app.inject({
      method: "POST",
      url: "/profile",
      headers: { cookie: cookie!, origin: "https://attacker.example" },
      payload: {
        displayName: "Owned",
        birthDate: "1990-04-12",
        heightCm: "170",
        weightKg: "70",
        timezone: "UTC",
        goal: "general_fitness",
        consentVersion: "m0-v1",
      },
    });
    expect(response.statusCode).toBe(403);
  });
});
