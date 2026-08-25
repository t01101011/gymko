import type { GymkoDatabase } from "./database.js";
import { isAdult, profileSchema, type ProfileInput } from "./contracts.js";
import { id } from "./security.js";

interface StoredProfile {
  display_name: string;
  birth_date: string;
  height_cm: number;
  weight_kg: number;
  timezone: string;
  goal: ProfileInput["goal"];
  consent_version: "m0-v1";
  updated_at: string;
  experience: ProfileInput["experience"];
  availability_days: string;
  session_duration_minutes: number;
  limitations: string;
  pain_areas: string;
  red_flags: string;
  preferences: string;
}
export interface ProfileOutput extends ProfileInput {
  updatedAt: string;
}

function output(row: StoredProfile): ProfileOutput {
  return {
    displayName: row.display_name,
    birthDate: row.birth_date,
    heightCm: row.height_cm,
    weightKg: row.weight_kg,
    timezone: row.timezone,
    goal: row.goal,
    consentVersion: row.consent_version,
    updatedAt: row.updated_at,
    experience: row.experience,
    availabilityDays: JSON.parse(row.availability_days) as number[],
    sessionDurationMinutes: row.session_duration_minutes,
    limitations: JSON.parse(row.limitations) as string[],
    painAreas: JSON.parse(row.pain_areas) as string[],
    redFlags: JSON.parse(row.red_flags) as string[],
    preferences: JSON.parse(row.preferences) as string[],
  };
}

export function getProfile(
  database: GymkoDatabase,
  actorUserId: string,
): ProfileOutput | null {
  const row = database
    .prepare(
      "SELECT p.display_name, p.birth_date, p.height_cm, p.weight_kg, p.timezone, p.goal, p.consent_version, p.updated_at, m.experience, m.availability_days, m.session_duration_minutes, m.limitations, m.pain_areas, m.red_flags, m.preferences FROM profiles p JOIN m1_profiles m ON m.user_id=p.user_id WHERE p.user_id = ?",
    )
    .get(actorUserId) as StoredProfile | undefined;
  return row ? output(row) : null;
}

export function updateProfile(
  database: GymkoDatabase,
  actorUserId: string,
  input: unknown,
  correlationId: string,
): ProfileOutput {
  const profile = profileSchema.parse(input);
  if (!isAdult(profile.birthDate)) throw new Error("ADULTS_ONLY");
  const updatedAt = new Date().toISOString();
  database.transaction(() => {
    database
      .prepare(
        `INSERT INTO profiles(user_id, display_name, birth_date, height_cm, weight_kg, timezone, goal, consent_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,birth_date=excluded.birth_date,height_cm=excluded.height_cm,weight_kg=excluded.weight_kg,timezone=excluded.timezone,goal=excluded.goal,consent_version=excluded.consent_version,updated_at=excluded.updated_at`,
      )
      .run(
        actorUserId,
        profile.displayName,
        profile.birthDate,
        profile.heightCm,
        profile.weightKg,
        profile.timezone,
        profile.goal,
        profile.consentVersion,
        updatedAt,
      );
    database
      .prepare(
        `INSERT INTO m1_profiles(user_id,experience,availability_days,session_duration_minutes,limitations,pain_areas,red_flags,preferences) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET experience=excluded.experience,availability_days=excluded.availability_days,session_duration_minutes=excluded.session_duration_minutes,limitations=excluded.limitations,pain_areas=excluded.pain_areas,red_flags=excluded.red_flags,preferences=excluded.preferences`,
      )
      .run(
        actorUserId,
        profile.experience,
        JSON.stringify(profile.availabilityDays),
        profile.sessionDurationMinutes,
        JSON.stringify(profile.limitations),
        JSON.stringify(profile.painAreas),
        JSON.stringify(profile.redFlags),
        JSON.stringify(profile.preferences),
      );
    database
      .prepare(
        "INSERT INTO audit_events(id, actor_user_id, action, subject_type, subject_id, correlation_id, created_at) VALUES (?, ?, 'profile.updated', 'profile', ?, ?, ?)",
      )
      .run(id("aud"), actorUserId, actorUserId, correlationId, updatedAt);
  })();
  return { ...profile, updatedAt };
}
