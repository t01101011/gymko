import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/server/src/app.js";
import { createInvite } from "../../apps/server/src/auth.js";
import { openDatabase } from "../../apps/server/src/database.js";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

async function setup(trustedOrigins?: string[]) {
  const database = openDatabase(":memory:");
  cleanups.push(() => database.close());
  const app = await createApp({
    database,
    sessionSecret: "test-secret-that-is-long-enough",
    trustedOrigins,
  });
  cleanups.push(() => void app.close());
  return { app, database };
}

async function register(
  app: Awaited<ReturnType<typeof createApp>>,
  inviteCode: string,
  email: string,
) {
  return app.inject({
    method: "POST",
    url: "/v1/auth/register",
    payload: {
      inviteCode,
      email,
      password: "correct horse battery staple",
      birthDate: "1990-04-12",
    },
  });
}

const m1Profile = {
  experience: "beginner" as const,
  availabilityDays: [1, 3, 5],
  sessionDurationMinutes: 20,
  limitations: [] as string[],
  painAreas: [] as string[],
  redFlags: [] as string[],
  preferences: ["low_impact"] as string[],
};

describe("invited account and canonical profile", () => {
  it("renders labeled date fields with an explicit iOS-readable color", async () => {
    const { app } = await setup();

    const signup = await app.inject({ method: "GET", url: "/signup" });

    expect(signup.statusCode).toBe(200);
    expect(signup.body).toContain('for="signup-birth-date"');
    expect(signup.body).toContain(
      'id="signup-birth-date" name="birthDate" type="date"',
    );
    expect(signup.body).toContain(
      "input[type=date]{font:inherit;color:#101014",
    );
    expect(signup.body).toContain(
      "input[type=date]::-webkit-date-and-time-value{color:#101014",
    );
    expect(signup.body).toContain(
      "input,select,button{display:block;margin:.5rem 0;padding:.65rem;width:100%;min-width:0;min-height:44px",
    );
    expect(signup.body).toContain("input[type=date]{font:inherit");
  });

  it("rejects an invalid invite and a minor, then consumes a valid invite once", async () => {
    const { app, database } = await setup();
    const invite = await createInvite(database, new Date(Date.now() + 60_000));

    expect(
      (await register(app, "wrong-invite", "wrong@example.com")).statusCode,
    ).toBe(403);
    const minor = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        inviteCode: invite,
        email: "minor@example.com",
        password: "correct horse battery staple",
        birthDate: "2012-04-12",
      },
    });
    expect(minor.statusCode).toBe(422);

    const accepted = await register(app, invite, "adult@example.com");
    expect(accepted.statusCode).toBe(201);
    expect(accepted.headers["set-cookie"]).toContain("gymko_session=");
    expect(
      database
        .prepare("select providerId from auth_accounts where userId = ?")
        .get(accepted.json<{ userId: string }>().userId),
    ).toEqual({ providerId: "credential" });
    const betterLogin = await app.inject({
      method: "POST",
      url: "/v1/auth/better/sign-in/email",
      headers: { origin: "http://localhost" },
      payload: {
        email: "adult@example.com",
        password: "correct horse battery staple",
      },
    });
    expect(betterLogin.statusCode).toBe(200);
    expect(betterLogin.headers["set-cookie"]).toContain(
      "better-auth.session_token=",
    );
    expect((await register(app, invite, "second@example.com")).statusCode).toBe(
      403,
    );
  });

  it("logs in and saves only the authenticated user's profile", async () => {
    const { app, database } = await setup();
    const inviteA = await createInvite(database, new Date(Date.now() + 60_000));
    const inviteB = await createInvite(database, new Date(Date.now() + 60_000));
    const registrationA = await register(app, inviteA, "a@example.com");
    await register(app, inviteB, "b@example.com");
    const setCookieA = registrationA.headers["set-cookie"];
    const cookieA = (
      Array.isArray(setCookieA) ? setCookieA[0] : setCookieA
    )?.split(";")[0];

    const profile = {
      displayName: "Adult A",
      birthDate: "1990-04-12",
      heightCm: 180,
      weightKg: 80,
      timezone: "Asia/Ho_Chi_Minh",
      goal: "general_fitness",
      consentVersion: "m0-v1",
      ...m1Profile,
    };
    const updated = await app.inject({
      method: "PUT",
      url: "/v1/me/profile",
      headers: { cookie: cookieA!, origin: "http://localhost" },
      payload: profile,
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject(profile);

    const unauthenticated = await app.inject({
      method: "GET",
      url: "/v1/me/profile",
    });
    expect(unauthenticated.statusCode).toBe(401);

    const loginB = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: {
        email: "b@example.com",
        password: "correct horse battery staple",
      },
    });
    const setCookieB = loginB.headers["set-cookie"];
    const cookieB = (
      Array.isArray(setCookieB) ? setCookieB[0] : setCookieB
    )?.split(";")[0];
    const readB = await app.inject({
      method: "GET",
      url: "/v1/me/profile",
      headers: { cookie: cookieB! },
    });
    expect(readB.statusCode).toBe(404);
    expect(JSON.stringify(readB.json())).not.toContain("Adult A");

    const audit = database
      .prepare(
        "select action from audit_events where action = 'profile.updated'",
      )
      .all();
    expect(audit).toHaveLength(1);
  });

  it("accepts profile mutations from both exact loopback tunnel origins", async () => {
    const trustedOrigins = ["http://localhost:3310", "http://127.0.0.1:3310"];
    const { app, database } = await setup(trustedOrigins);
    const invite = await createInvite(database, new Date(Date.now() + 60_000));
    const registration = await register(app, invite, "loopback@example.com");
    const setCookie = registration.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(
      ";",
    )[0];

    for (const [index, origin] of trustedOrigins.entries()) {
      const response = await app.inject({
        method: "PUT",
        url: "/v1/me/profile",
        headers: { cookie: cookie!, origin },
        payload: {
          displayName: `Loopback ${index}`,
          birthDate: "1990-04-12",
          heightCm: 180,
          weightKg: 80,
          timezone: "UTC",
          goal: "general_fitness",
          consentVersion: "m0-v1",
          ...m1Profile,
        },
      });
      expect(response.statusCode).toBe(200);
    }
  });

  it("rejects cross-site and origin-less cookie-authenticated mutations", async () => {
    const { app, database } = await setup([
      "http://localhost:3310",
      "http://127.0.0.1:3310",
    ]);
    const invite = await createInvite(database, new Date(Date.now() + 60_000));
    const registration = await register(app, invite, "csrf@example.com");
    const setCookie = registration.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(
      ";",
    )[0];
    const profile = {
      displayName: "CSRF Target",
      birthDate: "1990-04-12",
      heightCm: 180,
      weightKg: 80,
      timezone: "UTC",
      goal: "general_fitness",
      consentVersion: "m0-v1",
      ...m1Profile,
    };

    for (const origin of [undefined, "https://attacker.example"]) {
      const response = await app.inject({
        method: "PUT",
        url: "/v1/me/profile",
        headers: { cookie: cookie!, ...(origin ? { origin } : {}) },
        payload: profile,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "CSRF_REJECTED" });
    }
    expect(
      database.prepare("select count(*) as count from profiles").get(),
    ).toEqual({ count: 0 });
  });
});
