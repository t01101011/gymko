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
    expect(profile.body).toContain(
      'name="birthDate" type="date" value="1990-04-12"',
    );
  });

  it("accepts profile submission from the exact private staging HTTPS origin", async () => {
    const database = openDatabase(":memory:");
    cleanups.push(() => database.close());
    const stagingOrigin = "https://hermes-vps.tail169acc.ts.net";
    const app = await createApp({
      database,
      sessionSecret: "test-secret-that-is-long-enough",
      trustedOrigins: [stagingOrigin],
    });
    cleanups.push(() => void app.close());
    const invite = await createInvite(database, new Date(Date.now() + 60_000));
    const signup = await app.inject({
      method: "POST",
      url: "/web/signup",
      payload: {
        inviteCode: invite,
        email: "staging-origin@example.com",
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
      headers: { cookie: cookie!, origin: stagingOrigin },
      payload: {
        displayName: "Staging User",
        birthDate: "1990-04-12",
        heightCm: "170",
        weightKg: "70",
        timezone: "Asia/Ho_Chi_Minh",
        goal: "general_fitness",
        consentVersion: "m0-v1",
        experience: "beginner",
        availabilityDays: "1,3,5",
        sessionDurationMinutes: "20",
        limitations: "",
        painAreas: "",
        redFlags: "",
        preferences: "low_impact",
      },
    });
    expect(response.statusCode).toBe(200);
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
        experience: "beginner",
        availabilityDays: "1,3,5",
        sessionDurationMinutes: "20",
        limitations: "",
        painAreas: "",
        redFlags: "",
        preferences: "low_impact",
      },
    });
    expect(response.statusCode).toBe(403);
  });

  it("completes onboarding and today's workout through the browser", async () => {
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
        email: "workout-web@example.com",
        password: "correct horse battery staple",
        birthDate: "1990-04-12",
      },
    });
    const header = signup.headers["set-cookie"];
    const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];
    const profilePage = await app.inject({
      method: "GET",
      url: "/profile",
      headers: { cookie: cookie! },
    });
    expect(profilePage.body).toContain('name="experience"');
    expect(profilePage.body).toContain('name="sessionDurationMinutes"');
    expect(profilePage.body).toContain('name="redFlags"');

    const saved = await app.inject({
      method: "POST",
      url: "/profile",
      headers: { cookie: cookie!, origin: "http://localhost" },
      payload: {
        displayName: "Workout Web",
        birthDate: "1990-04-12",
        heightCm: "175",
        weightKg: "72",
        timezone: "UTC",
        goal: "general_fitness",
        consentVersion: "m0-v1",
        experience: "beginner",
        availabilityDays: "2,3,5",
        sessionDurationMinutes: "20",
        limitations: "",
        painAreas: "",
        redFlags: "",
        preferences: "low_impact",
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).toContain('href="/daily-workout"');

    const workout = await app.inject({
      method: "GET",
      url: "/daily-workout?date=2026-08-25",
      headers: { cookie: cookie! },
    });
    expect(workout.statusCode).toBe(200);
    expect(workout.body).toContain("Today's workout");
    expect(workout.body).toContain("bw_sit_to_stand");
    expect(workout.body).toContain('action="/daily-workout/complete"');

    const completed = await app.inject({
      method: "POST",
      url: "/daily-workout/complete",
      headers: { cookie: cookie!, origin: "http://localhost" },
      payload: { date: "2026-08-25", idempotencyKey: "web-complete-1" },
    });
    expect(completed.statusCode).toBe(302);
    const done = await app.inject({
      method: "GET",
      url: completed.headers.location!,
      headers: { cookie: cookie! },
    });
    expect(done.body).toContain("completed");
  });
});
