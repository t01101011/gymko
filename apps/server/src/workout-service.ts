import type { GymkoDatabase } from "./database.js";
import { getProfile } from "./profile-service.js";
import { id } from "./security.js";
import { generateBodyweightPlan } from "../../../packages/planning-engine/src/index.js";

interface StoredPlan {
  plan_date: string;
  plan_json: string;
  status: "planned" | "started" | "completed" | "skipped";
}

function output(row: StoredPlan) {
  return {
    date: row.plan_date,
    status: row.status,
    ...JSON.parse(row.plan_json),
  };
}

export function getDailyPlan(
  database: GymkoDatabase,
  userId: string,
  date: string,
) {
  const row = database
    .prepare(
      `SELECT pv.plan_date,pv.plan_json,ds.status FROM program_versions pv JOIN daily_sessions ds ON ds.program_version_id=pv.id WHERE pv.user_id=? AND pv.plan_date=?`,
    )
    .get(userId, date) as StoredPlan | undefined;
  return row ? output(row) : null;
}

export function generateDailyPlan(
  database: GymkoDatabase,
  userId: string,
  date: string,
  correlationId: string,
) {
  const existing = getDailyPlan(database, userId, date);
  if (existing) return { created: false, value: existing };
  const profile = getProfile(database, userId);
  if (!profile) throw new Error("PROFILE_NOT_FOUND");
  const input = {
    experience: profile.experience,
    availabilityDays: profile.availabilityDays,
    targetDay: new Date(`${date}T00:00:00Z`).getUTCDay(),
    sessionDurationMinutes: profile.sessionDurationMinutes,
    limitations: profile.limitations,
    painAreas: profile.painAreas,
    redFlags: profile.redFlags,
    preferences: profile.preferences,
  };
  const decision = generateBodyweightPlan(input);
  if (!decision.ok) return { created: false, veto: decision };
  const now = new Date().toISOString();
  const programId = id("prg");
  database.transaction(() => {
    database
      .prepare(
        "INSERT INTO program_versions(id,user_id,plan_date,engine_version,rule_version,input_json,plan_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        programId,
        userId,
        date,
        decision.engineVersion,
        decision.ruleVersion,
        JSON.stringify(input),
        JSON.stringify(decision),
        now,
      );
    database
      .prepare(
        "INSERT INTO daily_sessions(id,user_id,program_version_id,plan_date,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
      )
      .run(id("day"), userId, programId, date, "planned", now, now);
    database
      .prepare(
        "INSERT INTO audit_events(id,actor_user_id,action,subject_type,subject_id,correlation_id,created_at) VALUES(?,?,'workout.plan.generated','program_version',?,?,?)",
      )
      .run(id("aud"), userId, programId, correlationId, now);
  })();
  return { created: true, value: getDailyPlan(database, userId, date)! };
}

export function logWorkoutEvent(
  database: GymkoDatabase,
  userId: string,
  date: string,
  event: "start" | "complete" | "skip",
  key: string,
  correlationId: string,
) {
  const session = database
    .prepare(
      "SELECT id,status FROM daily_sessions WHERE user_id=? AND plan_date=?",
    )
    .get(userId, date) as
    { id: string; status: StoredPlan["status"] } | undefined;
  if (!session) throw new Error("DAILY_PLAN_NOT_FOUND");
  const status =
    event === "start"
      ? "started"
      : event === "complete"
        ? "completed"
        : "skipped";
  const now = new Date().toISOString();
  database.transaction(() => {
    const prior = database
      .prepare(
        "SELECT daily_session_id,event_type FROM workout_events WHERE user_id=? AND idempotency_key=?",
      )
      .get(userId, key) as
      { daily_session_id: string; event_type: string } | undefined;
    if (prior) {
      if (prior.daily_session_id !== session.id || prior.event_type !== event)
        throw new Error("IDEMPOTENCY_CONFLICT");
      return;
    }
    if (session.status === "completed" || session.status === "skipped")
      throw new Error("WORKOUT_TERMINAL");
    database
      .prepare(
        "INSERT INTO workout_events(id,user_id,daily_session_id,event_type,idempotency_key,created_at) VALUES(?,?,?,?,?,?)",
      )
      .run(id("evt"), userId, session.id, event, key, now);
    database
      .prepare("UPDATE daily_sessions SET status=?,updated_at=? WHERE id=?")
      .run(status, now, session.id);
    database
      .prepare(
        "INSERT INTO audit_events(id,actor_user_id,action,subject_type,subject_id,correlation_id,created_at) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        id("aud"),
        userId,
        `workout.${status}`,
        "daily_session",
        session.id,
        correlationId,
        now,
      );
  })();
  return getDailyPlan(database, userId, date)!;
}
