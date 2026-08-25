import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/server/src/app.js";
import { createInvite } from "../../apps/server/src/auth.js";
import { openDatabase } from "../../apps/server/src/database.js";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

async function setup() {
  const database = openDatabase(":memory:");
  cleanups.push(() => database.close());
  const app = await createApp({
    database,
    sessionSecret: "test-secret-that-is-long-enough",
  });
  cleanups.push(() => void app.close());
  const invite = await createInvite(database, new Date(Date.now() + 60_000));
  const registration = await app.inject({
    method: "POST",
    url: "/v1/auth/register",
    payload: {
      inviteCode: invite,
      email: "daily@example.com",
      password: "correct horse battery staple",
      birthDate: "1990-04-12",
    },
  });
  const header = registration.headers["set-cookie"];
  const cookie = (Array.isArray(header) ? header[0] : header)?.split(";")[0];
  return { app, database, cookie: cookie! };
}

const onboarding = {
  displayName: "Daily User",
  birthDate: "1990-04-12",
  heightCm: 175,
  weightKg: 72,
  timezone: "UTC",
  goal: "general_fitness",
  consentVersion: "m0-v1",
  experience: "beginner",
  availabilityDays: [2, 3, 5],
  sessionDurationMinutes: 20,
  limitations: [],
  painAreas: [],
  redFlags: [],
  preferences: ["low_impact"],
};

describe("daily workout REST service", () => {
  it("persists extended onboarding and an immutable deterministic daily plan", async () => {
    const { app, database, cookie } = await setup();
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/v1/me/profile",
          headers: { cookie, origin: "http://localhost" },
          payload: onboarding,
        })
      ).statusCode,
    ).toBe(200);

    const generated = await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { cookie, origin: "http://localhost" },
      payload: { date: "2026-08-25" },
    });
    expect(generated.statusCode).toBe(201);
    expect(generated.json()).toMatchObject({
      date: "2026-08-25",
      status: "planned",
      engineVersion: "bodyweight-engine-v1",
      ruleVersion: "bodyweight-rules-v1",
    });

    const retry = await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { cookie, origin: "http://localhost" },
      payload: { date: "2026-08-25" },
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(generated.json());
    expect(
      database.prepare("select count(*) as count from program_versions").get(),
    ).toEqual({ count: 1 });

    const daily = await app.inject({
      method: "GET",
      url: "/v1/daily-plan?date=2026-08-25",
      headers: { cookie },
    });
    expect(daily.statusCode).toBe(200);
    expect(daily.json()).toEqual(generated.json());
  });

  it("returns a stable safety veto without persisting a plan", async () => {
    const { app, database, cookie } = await setup();
    await app.inject({
      method: "PUT",
      url: "/v1/me/profile",
      headers: { cookie, origin: "http://localhost" },
      payload: { ...onboarding, redFlags: ["chest_pain"] },
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { cookie, origin: "http://localhost" },
      payload: { date: "2026-08-25" },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: "SAFETY_RED_FLAG",
      reasons: ["chest_pain"],
    });
    expect(
      database.prepare("select count(*) as count from program_versions").get(),
    ).toEqual({ count: 0 });
  });

  it("logs start and completion idempotently and isolates users", async () => {
    const { app, database, cookie } = await setup();
    await app.inject({
      method: "PUT",
      url: "/v1/me/profile",
      headers: { cookie, origin: "http://localhost" },
      payload: onboarding,
    });
    await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { cookie, origin: "http://localhost" },
      payload: { date: "2026-08-25" },
    });

    for (const event of ["start", "complete", "complete"]) {
      const response = await app.inject({
        method: "POST",
        url: `/v1/daily-plan/${event}`,
        headers: {
          cookie,
          origin: "http://localhost",
          "idempotency-key": `${event}-key`,
        },
        payload: { date: "2026-08-25" },
      });
      expect(response.statusCode).toBe(200);
    }
    expect(
      database.prepare("select count(*) as count from workout_events").get(),
    ).toEqual({ count: 2 });
    expect(
      database
        .prepare(
          "select action from audit_events where action like 'workout.%' order by created_at",
        )
        .all(),
    ).toEqual([
      { action: "workout.plan.generated" },
      { action: "workout.started" },
      { action: "workout.completed" },
    ]);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/daily-plan?date=2026-08-25",
        })
      ).statusCode,
    ).toBe(401);
  });

  it("does not regress a terminal workout state", async () => {
    const { app, cookie } = await setup();
    await app.inject({
      method: "PUT",
      url: "/v1/me/profile",
      headers: { cookie, origin: "http://localhost" },
      payload: onboarding,
    });
    await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { cookie, origin: "http://localhost" },
      payload: { date: "2026-08-25" },
    });
    for (const [event, key] of [
      ["complete", "terminal-complete"],
      ["start", "late-start"],
      ["skip", "late-skip"],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: `/v1/daily-plan/${event}`,
        headers: { cookie, origin: "http://localhost", "idempotency-key": key },
        payload: { date: "2026-08-25" },
      });
      expect(response.statusCode).toBe(event === "complete" ? 200 : 409);
    }
    const plan = await app.inject({
      method: "GET",
      url: "/v1/daily-plan?date=2026-08-25",
      headers: { cookie },
    });
    expect(plan.json()).toMatchObject({ status: "completed" });
  });

  it("rejects reuse of an idempotency key for another operation or date", async () => {
    const { app, cookie } = await setup();
    await app.inject({
      method: "PUT",
      url: "/v1/me/profile",
      headers: { cookie, origin: "http://localhost" },
      payload: { ...onboarding, availabilityDays: [1, 2] },
    });
    for (const date of ["2026-08-24", "2026-08-25"]) {
      await app.inject({
        method: "POST",
        url: "/v1/plans/generate",
        headers: { cookie, origin: "http://localhost" },
        payload: { date },
      });
    }
    const first = await app.inject({
      method: "POST",
      url: "/v1/daily-plan/start",
      headers: {
        cookie,
        origin: "http://localhost",
        "idempotency-key": "one-bound-operation",
      },
      payload: { date: "2026-08-24" },
    });
    expect(first.statusCode).toBe(200);
    for (const [event, date] of [
      ["complete", "2026-08-24"],
      ["start", "2026-08-25"],
    ] as const) {
      const conflict = await app.inject({
        method: "POST",
        url: `/v1/daily-plan/${event}`,
        headers: {
          cookie,
          origin: "http://localhost",
          "idempotency-key": "one-bound-operation",
        },
        payload: { date },
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    }
  });

  it("maps invalid calendar dates to validation errors", async () => {
    const { app, cookie } = await setup();
    const response = await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { cookie, origin: "http://localhost" },
      payload: { date: "2026-02-31" },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("requires workout scopes for PAT access", async () => {
    const { app, cookie } = await setup();
    await app.inject({
      method: "PUT",
      url: "/v1/me/profile",
      headers: { cookie, origin: "http://localhost" },
      payload: onboarding,
    });
    const created = await app.inject({
      method: "POST",
      url: "/v1/me/tokens",
      headers: { cookie, origin: "http://localhost" },
      payload: { scopes: ["profile:read"] },
    });
    const token = created.json<{ token: string }>().token;
    const response = await app.inject({
      method: "POST",
      url: "/v1/plans/generate",
      headers: { authorization: `Bearer ${token}` },
      payload: { date: "2026-08-25" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "SCOPE_REQUIRED" });
  });
});
