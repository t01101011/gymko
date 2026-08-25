import argon2 from "argon2";
import type { FastifyRequest } from "fastify";
import type { GymkoDatabase } from "./database.js";
import { id, randomOpaque, safeHashEqual, sha256 } from "./security.js";

const SESSION_SECONDS = 60 * 60 * 24 * 7;

export async function createInvite(
  database: GymkoDatabase,
  expiresAt: Date,
): Promise<string> {
  const code = randomOpaque(24);
  database
    .prepare("INSERT INTO invites(code_hash, expires_at) VALUES (?, ?)")
    .run(sha256(code), expiresAt.toISOString());
  return code;
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(
  hash: string,
  password: string,
): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function consumeInvite(
  database: GymkoDatabase,
  code: string,
  userId: string,
): boolean {
  const now = new Date().toISOString();
  const result = database
    .prepare(
      "UPDATE invites SET consumed_by = ?, consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?",
    )
    .run(userId, now, sha256(code), now);
  return result.changes === 1;
}

export function createSession(database: GymkoDatabase, userId: string): string {
  const raw = randomOpaque();
  const expires = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  database
    .prepare(
      "INSERT INTO sessions(id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    )
    .run(sha256(raw), userId, expires, new Date().toISOString());
  return raw;
}

export function sessionCookie(raw: string, secure: boolean): string {
  return `gymko_session=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? "; Secure" : ""}`;
}

export interface Actor {
  userId: string;
  scopes: Set<string>;
  kind: "session" | "pat";
}

export function authenticate(
  database: GymkoDatabase,
  request: FastifyRequest,
): Actor | null {
  const session = request.cookies?.gymko_session;
  if (session) {
    const row = database
      .prepare(
        "SELECT user_id as userId FROM sessions WHERE id_hash = ? AND expires_at > ?",
      )
      .get(sha256(session), new Date().toISOString()) as
      { userId: string } | undefined;
    if (row)
      return {
        userId: row.userId,
        scopes: new Set([
          "profile:read",
          "profile:write",
          "pat:create",
          "workout:read",
          "workout:write",
        ]),
        kind: "session",
      };
  }
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer gko_")) {
    const raw = authorization.slice(7);
    const candidates = database
      .prepare(
        "SELECT user_id as userId, token_hash as tokenHash, scopes FROM personal_access_tokens WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
      )
      .all(new Date().toISOString()) as Array<{
      userId: string;
      tokenHash: string;
      scopes: string;
    }>;
    const hashed = sha256(raw);
    const match = candidates.find((candidate) =>
      safeHashEqual(candidate.tokenHash, hashed),
    );
    if (match)
      return {
        userId: match.userId,
        scopes: new Set(JSON.parse(match.scopes) as string[]),
        kind: "pat",
      };
  }
  return null;
}

export function newUserId() {
  return id("usr");
}
