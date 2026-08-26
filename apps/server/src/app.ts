import { randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import swagger from "@fastify/swagger";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { betterAuth } from "better-auth";
import Fastify from "fastify";
import { ZodError } from "zod";
import type { GymkoDatabase } from "./database.js";
import {
  authenticate,
  consumeInvite,
  createSession,
  hashPassword,
  newUserId,
  sessionCookie,
  verifyPassword,
} from "./auth.js";
import { credentialsSchema, isAdult, registerSchema } from "./contracts.js";
import { createGymkoMcpServer } from "./mcp-server.js";
import { getProfile, updateProfile } from "./profile-service.js";
import { id, randomOpaque, sha256 } from "./security.js";
import {
  generateDailyPlan,
  getDailyPlan,
  logWorkoutEvent,
} from "./workout-service.js";

export interface AppOptions {
  database: GymkoDatabase;
  sessionSecret: string;
  secureCookies?: boolean;
  trustedOrigins?: string[];
}
const html = (body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Gymko</title><style>body{max-width:45rem;margin:3rem auto;padding:1rem;font:16px system-ui;background:#101014;color:#eee}label{display:block;margin-top:.75rem;font-weight:600}input,select,button{display:block;margin:.5rem 0;padding:.65rem;width:100%;min-width:0;min-height:44px;box-sizing:border-box}input,select{background:#fff;color:#101014;border:1px solid #aaa;border-radius:2px;-webkit-text-fill-color:#101014}input[type=date]{font:inherit;color:#101014;color-scheme:light;-webkit-appearance:none;appearance:none}input[type=date]::-webkit-date-and-time-value{color:#101014;text-align:left}button{background:#b7ff3c;color:#101014;border:0;font-weight:700}code{overflow-wrap:anywhere}</style><body>${body}</body></html>`;

const dateSchema = { type: "string", format: "date" } as const;
const errorSchema = {
  type: "object",
  required: ["code", "correlationId"],
  properties: { code: { type: "string" }, correlationId: { type: "string" } },
} as const;
const workoutSchema = {
  type: "object",
  required: [
    "date",
    "status",
    "engineVersion",
    "ruleVersion",
    "durationMinutes",
    "exercises",
  ],
  properties: {
    date: dateSchema,
    status: {
      type: "string",
      enum: ["planned", "started", "completed", "skipped"],
    },
    engineVersion: { type: "string" },
    ruleVersion: { type: "string" },
    durationMinutes: { type: "integer" },
    exercises: {
      type: "array",
      items: {
        type: "object",
        required: ["catalogId", "sets", "reps", "restSeconds"],
        properties: {
          catalogId: { type: "string" },
          sets: { type: "integer" },
          reps: { type: "integer" },
          restSeconds: { type: "integer" },
        },
      },
    },
  },
} as const;
const vetoSchema = {
  type: "object",
  required: [
    "ok",
    "code",
    "reasons",
    "nextAction",
    "engineVersion",
    "ruleVersion",
  ],
  properties: {
    ok: { type: "boolean", const: false },
    code: {
      type: "string",
      enum: [
        "SAFETY_RED_FLAG",
        "PAIN_REQUIRES_REVIEW",
        "CONSTRAINT_CONFLICT",
        "DAY_UNAVAILABLE",
        "UNSUPPORTED_CONSTRAINT",
        "UNSUPPORTED_PREFERENCE",
      ],
    },
    reasons: { type: "array", items: { type: "string" } },
    nextAction: { type: "string" },
    engineVersion: { type: "string" },
    ruleVersion: { type: "string" },
  },
} as const;

function createPersonalAccessToken(
  database: GymkoDatabase,
  userId: string,
  name: string,
  scopes: string[],
  correlationId: string,
  expiresAt: string | null = null,
) {
  const raw = `gko_${randomOpaque()}`;
  const tokenId = id("pat");
  const createdAt = new Date().toISOString();
  database.transaction(() => {
    database
      .prepare(
        "INSERT INTO personal_access_tokens(id,user_id,name,prefix,token_hash,scopes,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        tokenId,
        userId,
        name,
        raw.slice(0, 12),
        sha256(raw),
        JSON.stringify(scopes),
        expiresAt,
        createdAt,
      );
    database
      .prepare(
        "INSERT INTO audit_events(id,actor_user_id,action,subject_type,subject_id,correlation_id,created_at) VALUES(?,?,'pat.created','pat',?,?,?)",
      )
      .run(id("aud"), userId, tokenId, correlationId, createdAt);
  })();
  return { id: tokenId, token: raw, prefix: raw.slice(0, 12), scopes };
}

export async function createApp(options: AppOptions) {
  if (options.sessionSecret.length < 16)
    throw new Error("SESSION_SECRET must contain at least 16 characters");
  const app = Fastify({
    logger: {
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "body.password",
        "body.inviteCode",
      ],
    },
    genReqId: () => randomUUID(),
  });
  await app.register(cookie);
  await app.register(formbody);
  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "Gymko API", version: "0.1.0" },
    },
  });

  const auth = betterAuth({
    database: options.database,
    secret: options.sessionSecret,
    baseURL: options.trustedOrigins?.[0] ?? "http://localhost",
    basePath: "/v1/auth/better",
    trustedOrigins: options.trustedOrigins ?? ["http://localhost"],
    emailAndPassword: {
      enabled: true,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
    },
    user: { modelName: "users" },
    session: { modelName: "auth_sessions" },
    account: { modelName: "auth_accounts" },
    verification: { modelName: "auth_verifications" },
    advanced: { useSecureCookies: options.secureCookies ?? false },
  });

  const trustedOrigins = new Set(
    options.trustedOrigins ?? ["http://localhost"],
  );
  app.addHook("preHandler", async (request, reply) => {
    if (
      !request.cookies.gymko_session ||
      !["POST", "PUT", "PATCH", "DELETE"].includes(request.method) ||
      request.url.startsWith("/v1/auth/") ||
      request.url.startsWith("/web/login") ||
      request.url.startsWith("/web/signup")
    )
      return;
    const origin = request.headers.origin;
    if (!origin || !trustedOrigins.has(origin))
      return reply
        .code(403)
        .send({ code: "CSRF_REJECTED", correlationId: request.id });
  });

  app.setErrorHandler((error, request, reply) => {
    if (
      error instanceof ZodError ||
      (typeof error === "object" && error !== null && "validation" in error)
    )
      return reply
        .code(422)
        .send({ code: "VALIDATION_FAILED", correlationId: request.id });
    if (error instanceof Error && error.message === "ADULTS_ONLY")
      return reply
        .code(422)
        .send({ code: "ADULTS_ONLY", correlationId: request.id });
    if (
      error instanceof Error &&
      (error.message === "IDEMPOTENCY_CONFLICT" ||
        error.message === "WORKOUT_TERMINAL")
    )
      return reply
        .code(409)
        .send({ code: error.message, correlationId: request.id });
    request.log.error(
      { err: error, correlationId: request.id },
      "request failed",
    );
    return reply
      .code(500)
      .send({ code: "INTERNAL_ERROR", correlationId: request.id });
  });

  app.get("/health/live", async () => ({ status: "live" }));
  app.get("/health/ready", async (_request, reply) => {
    try {
      options.database.prepare("SELECT 1").get();
      return { status: "ready", database: "ok" };
    } catch {
      return reply.code(503).send({ status: "not_ready", database: "error" });
    }
  });

  app.post("/v1/auth/register", async (request, reply) => {
    const input = registerSchema.parse(request.body);
    if (!isAdult(input.birthDate))
      return reply
        .code(422)
        .send({ code: "ADULTS_ONLY", correlationId: request.id });
    const userId = newUserId();
    const passwordHash = await hashPassword(input.password);
    try {
      options.database.transaction(() => {
        options.database
          .prepare(
            "INSERT INTO users(id,email,password_hash,created_at,birth_date) VALUES(?,?,?,?,?)",
          )
          .run(
            userId,
            input.email,
            passwordHash,
            new Date().toISOString(),
            input.birthDate,
          );
        options.database
          .prepare(
            "INSERT INTO auth_accounts(id,issuer,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
          )
          .run(
            id("acc"),
            "local:credential",
            userId,
            "credential",
            userId,
            passwordHash,
            new Date().toISOString(),
            new Date().toISOString(),
          );
        if (!consumeInvite(options.database, input.inviteCode, userId))
          throw new Error("INVALID_INVITE");
      })();
    } catch (error) {
      if (error instanceof Error && error.message === "INVALID_INVITE")
        return reply
          .code(403)
          .send({ code: "INVALID_INVITE", correlationId: request.id });
      if (error instanceof Error && error.message.includes("UNIQUE"))
        return reply
          .code(409)
          .send({ code: "EMAIL_EXISTS", correlationId: request.id });
      throw error;
    }
    const session = createSession(options.database, userId);
    reply.header(
      "set-cookie",
      sessionCookie(session, options.secureCookies ?? false),
    );
    return reply.code(201).send({ userId });
  });

  app.post("/v1/auth/login", async (request, reply) => {
    const input = credentialsSchema.parse(request.body);
    const user = options.database
      .prepare(
        "SELECT id,password_hash as passwordHash FROM users WHERE email=?",
      )
      .get(input.email) as { id: string; passwordHash: string } | undefined;
    if (!user || !(await verifyPassword(user.passwordHash, input.password)))
      return reply
        .code(401)
        .send({ code: "INVALID_CREDENTIALS", correlationId: request.id });
    reply.header(
      "set-cookie",
      sessionCookie(
        createSession(options.database, user.id),
        options.secureCookies ?? false,
      ),
    );
    return { ok: true };
  });

  app.post("/v1/auth/logout", async (request, reply) => {
    const raw = request.cookies.gymko_session;
    if (raw)
      options.database
        .prepare("DELETE FROM sessions WHERE id_hash=?")
        .run(sha256(raw));
    reply.header(
      "set-cookie",
      "gymko_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
    );
    return { ok: true };
  });

  app.all("/v1/auth/better/*", async (request, reply) => {
    const response = await auth.handler(
      new Request(new URL(request.raw.url ?? "/", "http://localhost"), {
        method: request.method,
        headers: request.headers as HeadersInit,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : JSON.stringify(request.body ?? {}),
      }),
    );
    reply.code(response.status);
    response.headers.forEach((value, key) => reply.header(key, value));
    return reply.send(Buffer.from(await response.arrayBuffer()));
  });

  app.get("/v1/me/profile", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor || !actor.scopes.has("profile:read"))
      return reply.code(actor ? 403 : 401).send({
        code: actor ? "SCOPE_REQUIRED" : "UNAUTHENTICATED",
        correlationId: request.id,
      });
    const profile = getProfile(options.database, actor.userId);
    return (
      profile ??
      reply
        .code(404)
        .send({ code: "PROFILE_NOT_FOUND", correlationId: request.id })
    );
  });

  app.put("/v1/me/profile", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor || !actor.scopes.has("profile:write"))
      return reply.code(actor ? 403 : 401).send({
        code: actor ? "SCOPE_REQUIRED" : "UNAUTHENTICATED",
        correlationId: request.id,
      });
    return updateProfile(
      options.database,
      actor.userId,
      request.body,
      request.id,
    );
  });

  app.post(
    "/v1/plans/generate",
    {
      schema: {
        description:
          "Generate a deterministic workout or return a safety veto such as SAFETY_RED_FLAG.",
        body: {
          type: "object",
          required: ["date"],
          additionalProperties: false,
          properties: { date: dateSchema },
        },
        response: {
          200: workoutSchema,
          201: workoutSchema,
          401: errorSchema,
          403: errorSchema,
          422: { anyOf: [vetoSchema, errorSchema] },
        },
      },
    },
    async (request, reply) => {
      const actor = authenticate(options.database, request);
      if (!actor || !actor.scopes.has("workout:write"))
        return reply.code(actor ? 403 : 401).send({
          code: actor ? "SCOPE_REQUIRED" : "UNAUTHENTICATED",
          correlationId: request.id,
        });
      const date = ((request.body ?? {}) as { date?: unknown }).date;
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
        return reply
          .code(422)
          .send({ code: "VALIDATION_FAILED", correlationId: request.id });
      const result = generateDailyPlan(
        options.database,
        actor.userId,
        date,
        request.id,
      );
      if ("veto" in result) return reply.code(422).send(result.veto);
      return reply.code(result.created ? 201 : 200).send(result.value);
    },
  );

  app.get(
    "/v1/daily-plan",
    {
      schema: {
        querystring: {
          type: "object",
          required: ["date"],
          additionalProperties: false,
          properties: { date: dateSchema },
        },
        response: {
          200: workoutSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          422: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const actor = authenticate(options.database, request);
      if (!actor || !actor.scopes.has("workout:read"))
        return reply.code(actor ? 403 : 401).send({
          code: actor ? "SCOPE_REQUIRED" : "UNAUTHENTICATED",
          correlationId: request.id,
        });
      const date = (request.query as { date?: string }).date;
      const plan = date
        ? getDailyPlan(options.database, actor.userId, date)
        : null;
      return (
        plan ??
        reply
          .code(404)
          .send({ code: "DAILY_PLAN_NOT_FOUND", correlationId: request.id })
      );
    },
  );

  for (const event of ["start", "complete", "skip"] as const) {
    app.post(
      `/v1/daily-plan/${event}`,
      {
        schema: {
          headers: {
            type: "object",
            required: ["idempotency-key"],
            properties: {
              "idempotency-key": {
                type: "string",
                minLength: 1,
                maxLength: 128,
              },
            },
          },
          body: {
            type: "object",
            required: ["date"],
            additionalProperties: false,
            properties: { date: dateSchema },
          },
          response: {
            200: workoutSchema,
            401: errorSchema,
            403: errorSchema,
            409: errorSchema,
            422: errorSchema,
          },
        },
      },
      async (request, reply) => {
        const actor = authenticate(options.database, request);
        if (!actor || !actor.scopes.has("workout:write"))
          return reply.code(actor ? 403 : 401).send({
            code: actor ? "SCOPE_REQUIRED" : "UNAUTHENTICATED",
            correlationId: request.id,
          });
        const key = request.headers["idempotency-key"];
        const date = ((request.body ?? {}) as { date?: unknown }).date;
        if (typeof key !== "string" || typeof date !== "string")
          return reply
            .code(422)
            .send({ code: "VALIDATION_FAILED", correlationId: request.id });
        return logWorkoutEvent(
          options.database,
          actor.userId,
          date,
          event,
          key,
          request.id,
        );
      },
    );
  }

  app.post("/mcp", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor)
      return reply
        .code(401)
        .send({ code: "UNAUTHENTICATED", correlationId: request.id });
    const server = createGymkoMcpServer(options.database, actor, request.id);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    reply.hijack();
    try {
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } finally {
      await server.close();
    }
  });

  app.post("/v1/me/tokens", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor || actor.kind !== "session")
      return reply.code(actor ? 403 : 401).send({
        code: actor ? "SESSION_REQUIRED" : "UNAUTHENTICATED",
        correlationId: request.id,
      });
    const body = (request.body ?? {}) as {
      name?: unknown;
      scopes?: unknown;
      expiresAt?: unknown;
    };
    const name =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : "Hermes";
    const scopes = Array.isArray(body.scopes)
      ? body.scopes.filter(
          (scope): scope is string =>
            scope === "profile:read" ||
            scope === "profile:write" ||
            scope === "workout:read" ||
            scope === "workout:write",
        )
      : ["profile:read"];
    if (scopes.length === 0)
      return reply
        .code(422)
        .send({ code: "INVALID_SCOPES", correlationId: request.id });
    let expiresAt: string | null = null;
    if (body.expiresAt !== undefined) {
      if (
        typeof body.expiresAt !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.expiresAt) ||
        Number.isNaN(Date.parse(body.expiresAt)) ||
        Date.parse(body.expiresAt) <= Date.now()
      )
        return reply
          .code(422)
          .send({ code: "INVALID_EXPIRY", correlationId: request.id });
      expiresAt = body.expiresAt;
    }
    return reply
      .code(201)
      .send(
        createPersonalAccessToken(
          options.database,
          actor.userId,
          name,
          scopes,
          request.id,
          expiresAt,
        ),
      );
  });

  app.get("/", async (_request, reply) =>
    reply
      .type("text/html")
      .send(
        html(
          `<h1>Gymko</h1><p>Private, agent-first fitness profile.</p><p><a href="/signup">Use an invite</a></p><form method="post" action="/web/login"><input name="email" type="email" placeholder="Email" required><input name="password" type="password" placeholder="Password" required><button>Log in</button></form>`,
        ),
      ),
  );
  app.get("/signup", async (_request, reply) =>
    reply
      .type("text/html")
      .send(
        html(
          `<h1>Use your invite</h1><form method="post" action="/web/signup"><label for="signup-invite">Invite code</label><input id="signup-invite" name="inviteCode" autocomplete="one-time-code" required><label for="signup-email">Email</label><input id="signup-email" name="email" type="email" autocomplete="email" required><label for="signup-password">Password</label><input id="signup-password" name="password" type="password" minlength="12" autocomplete="new-password" required><label for="signup-birth-date">Date of birth</label><input id="signup-birth-date" name="birthDate" type="date" autocomplete="bday" required><button>Create account</button></form>`,
        ),
      ),
  );
  app.post("/web/signup", async (request, reply) => {
    const input = registerSchema.parse(request.body);
    if (!isAdult(input.birthDate))
      return reply
        .code(422)
        .type("text/html")
        .send(html("<p>Gymko M0 supports adults only.</p>"));
    const userId = newUserId();
    const passwordHash = await hashPassword(input.password);
    try {
      options.database.transaction(() => {
        options.database
          .prepare(
            "INSERT INTO users(id,email,password_hash,created_at,birth_date) VALUES(?,?,?,?,?)",
          )
          .run(
            userId,
            input.email,
            passwordHash,
            new Date().toISOString(),
            input.birthDate,
          );
        options.database
          .prepare(
            "INSERT INTO auth_accounts(id,issuer,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)",
          )
          .run(
            id("acc"),
            "local:credential",
            userId,
            "credential",
            userId,
            passwordHash,
            new Date().toISOString(),
            new Date().toISOString(),
          );
        if (!consumeInvite(options.database, input.inviteCode, userId))
          throw new Error("INVALID_INVITE");
      })();
    } catch (error) {
      if (error instanceof Error && error.message === "INVALID_INVITE")
        return reply
          .code(403)
          .type("text/html")
          .send(html("<p>Invite is invalid or already used.</p>"));
      if (error instanceof Error && error.message.includes("UNIQUE"))
        return reply
          .code(409)
          .type("text/html")
          .send(html("<p>Account already exists.</p>"));
      throw error;
    }
    reply.header(
      "set-cookie",
      sessionCookie(
        createSession(options.database, userId),
        options.secureCookies ?? false,
      ),
    );
    return reply.redirect("/profile");
  });
  app.post("/web/login", async (request, reply) => {
    const input = credentialsSchema.parse(request.body);
    const user = options.database
      .prepare(
        "SELECT id,password_hash as passwordHash FROM users WHERE email=?",
      )
      .get(input.email) as { id: string; passwordHash: string } | undefined;
    if (!user || !(await verifyPassword(user.passwordHash, input.password)))
      return reply
        .code(401)
        .type("text/html")
        .send(html("<p>Login failed.</p>"));
    reply.header(
      "set-cookie",
      sessionCookie(
        createSession(options.database, user.id),
        options.secureCookies ?? false,
      ),
    );
    return reply.redirect("/profile");
  });
  app.get("/profile", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor) return reply.redirect("/");
    const profile = getProfile(options.database, actor.userId);
    const registration = options.database
      .prepare("SELECT birth_date as birthDate FROM users WHERE id=?")
      .get(actor.userId) as { birthDate: string | null } | undefined;
    return reply
      .type("text/html")
      .send(
        html(
          `<h1>Your profile</h1><form method="post" action="/profile"><input name="displayName" value="${escapeHtml(profile?.displayName ?? "")}" placeholder="Display name" required><input name="birthDate" type="date" value="${profile?.birthDate ?? registration?.birthDate ?? ""}" required><input name="heightCm" type="number" value="${profile?.heightCm ?? 170}" required><input name="weightKg" type="number" value="${profile?.weightKg ?? 70}" required><input name="timezone" value="${profile?.timezone ?? "Asia/Ho_Chi_Minh"}" required><select name="goal"><option value="general_fitness">General fitness</option><option value="strength">Strength</option></select><label>Experience<select name="experience"><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></label><label>Available weekdays (0–6, comma-separated)<input name="availabilityDays" value="${profile?.availabilityDays.join(",") ?? "1,3,5"}" required></label><label>Session minutes<input name="sessionDurationMinutes" type="number" min="10" max="60" value="${profile?.sessionDurationMinutes ?? 20}" required></label><label>Limitations<input name="limitations" value="${escapeHtml(profile?.limitations.join(",") ?? "")}"></label><label>Pain areas<input name="painAreas" value="${escapeHtml(profile?.painAreas.join(",") ?? "")}"></label><label>Red flags<input name="redFlags" value="${escapeHtml(profile?.redFlags.join(",") ?? "")}"></label><label>Preferences<input name="preferences" value="${escapeHtml(profile?.preferences.join(",") ?? "low_impact")}"></label><input type="hidden" name="consentVersion" value="m0-v1"><button>Save profile and create agent token</button></form>`,
        ),
      );
  });
  app.post("/profile", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor) return reply.code(401).send("Unauthorized");
    const body = request.body as Record<
      string,
      string | string[] | number | number[]
    >;
    const list = (value: string | string[] | number | number[] | undefined) =>
      (Array.isArray(value) ? value : String(value ?? "").split(","))
        .map((item) => String(item).trim())
        .filter(Boolean);
    updateProfile(
      options.database,
      actor.userId,
      {
        ...body,
        heightCm: Number(body.heightCm),
        weightKg: Number(body.weightKg),
        availabilityDays: list(body.availabilityDays).map(Number),
        sessionDurationMinutes: Number(body.sessionDurationMinutes),
        limitations: list(body.limitations),
        painAreas: list(body.painAreas),
        redFlags: list(body.redFlags),
        preferences: list(body.preferences),
      },
      request.id,
    );
    const created = createPersonalAccessToken(
      options.database,
      actor.userId,
      "Hermes",
      ["profile:read"],
      request.id,
    );
    return reply
      .type("text/html")
      .send(
        html(
          `<h1>Profile saved</h1><p>Your read-only agent token was created automatically. Copy it now; it will not be shown again.</p><code>${created.token}</code><p><a href="/daily-workout">Open today's workout</a></p><p><a href="/profile">Back to profile</a></p>`,
        ),
      );
  });
  app.post("/web/token", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor) return reply.code(401).send("Unauthorized");
    const created = createPersonalAccessToken(
      options.database,
      actor.userId,
      "Hermes",
      ["profile:read"],
      request.id,
    );
    return reply
      .type("text/html")
      .send(
        html(
          `<h1>Copy this token now</h1><p>It will not be shown again.</p><code>${created.token}</code>`,
        ),
      );
  });
  app.get("/daily-workout", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor) return reply.redirect("/");
    const requestedDate = (request.query as { date?: string }).date;
    const date = requestedDate ?? new Date().toISOString().slice(0, 10);
    let plan = getDailyPlan(options.database, actor.userId, date);
    if (!plan) {
      const generated = generateDailyPlan(
        options.database,
        actor.userId,
        date,
        request.id,
      );
      if (generated.veto)
        return reply
          .code(422)
          .type("text/html")
          .send(
            html(
              `<h1>Workout unavailable</h1><p>${escapeHtml(generated.veto.code)}</p><p>${escapeHtml(generated.veto.nextAction)}</p>`,
            ),
          );
      plan = generated.value;
    }
    const exercises = plan.exercises
      .map(
        (exercise: {
          catalogId: string;
          sets: number;
          reps: number;
          restSeconds: number;
        }) =>
          `<li><code>${escapeHtml(exercise.catalogId)}</code>: ${exercise.sets} × ${exercise.reps}, rest ${exercise.restSeconds}s</li>`,
      )
      .join("");
    return reply
      .type("text/html")
      .send(
        html(
          `<h1>Today's workout</h1><p>${plan.durationMinutes} minutes · <strong>${plan.status}</strong></p><ol>${exercises}</ol><form method="post" action="/daily-workout/complete"><input type="hidden" name="date" value="${date}"><input type="hidden" name="idempotencyKey" value="web-complete-${date}"><button>Mark complete</button></form>`,
        ),
      );
  });
  app.post("/daily-workout/complete", async (request, reply) => {
    const actor = authenticate(options.database, request);
    if (!actor) return reply.code(401).send("Unauthorized");
    const body = request.body as { date?: string; idempotencyKey?: string };
    if (!body.date || !body.idempotencyKey)
      return reply.code(422).send("Invalid");
    logWorkoutEvent(
      options.database,
      actor.userId,
      body.date,
      "complete",
      body.idempotencyKey,
      request.id,
    );
    return reply.redirect(
      `/daily-workout?date=${encodeURIComponent(body.date)}`,
    );
  });
  return app;
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>'"]/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[
        char
      ]!,
  );
}
