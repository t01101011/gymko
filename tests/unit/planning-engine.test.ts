import { describe, expect, it } from "vitest";
import {
  BODYWEIGHT_CATALOG,
  PLANNING_ENGINE_VERSION,
  generateBodyweightPlan,
} from "../../packages/planning-engine/src/index.js";

const base = {
  experience: "beginner" as const,
  availabilityDays: [1, 3, 5],
  targetDay: 1,
  sessionDurationMinutes: 20,
  limitations: [] as string[],
  painAreas: [] as string[],
  redFlags: [] as string[],
  preferences: ["low_impact"] as string[],
};

describe("versioned bodyweight planning engine", () => {
  it("returns the same equipment-free catalog plan for the same input and version", () => {
    const first = generateBodyweightPlan(base);
    const second = generateBodyweightPlan(structuredClone(base));

    expect(first).toEqual(second);
    expect(first).toMatchObject({
      ok: true,
      engineVersion: PLANNING_ENGINE_VERSION,
      ruleVersion: "bodyweight-rules-v1",
      durationMinutes: 20,
    });
    if (!first.ok) throw new Error("expected a plan");
    expect(first.exercises.length).toBeGreaterThan(0);
    for (const exercise of first.exercises) {
      const catalogExercise = BODYWEIGHT_CATALOG.find(
        (candidate) => candidate.id === exercise.catalogId,
      );
      expect(catalogExercise).toBeDefined();
      expect(catalogExercise?.equipment).toEqual([]);
    }
  });

  it.each([
    {
      input: { ...base, redFlags: ["chest_pain"] },
      code: "SAFETY_RED_FLAG",
      reason: "chest_pain",
    },
    {
      input: { ...base, painAreas: ["acute_knee_pain"] },
      code: "PAIN_REQUIRES_REVIEW",
      reason: "acute_knee_pain",
    },
    {
      input: { ...base, limitations: ["no_weight_bearing"] },
      code: "CONSTRAINT_CONFLICT",
      reason: "no_weight_bearing",
    },
  ])("vetoes $code instead of producing a plan", ({ input, code, reason }) => {
    const decision = generateBodyweightPlan(input);

    expect(decision).toMatchObject({ ok: false, code, reasons: [reason] });
    expect(decision).not.toHaveProperty("exercises");
  });

  it("vetoes a workout on a day outside the user's availability", () => {
    expect(
      generateBodyweightPlan({ ...base, availabilityDays: [1], targetDay: 2 }),
    ).toMatchObject({
      ok: false,
      code: "DAY_UNAVAILABLE",
      reasons: ["target_day_not_available"],
    });
  });

  it("excludes floor and kneeling movements for cannot_kneel", () => {
    const decision = generateBodyweightPlan({
      ...base,
      limitations: ["cannot_kneel"],
    });

    expect(decision).toMatchObject({ ok: true });
    if (!decision.ok) throw new Error("expected a constrained plan");
    expect(decision.exercises.map(({ catalogId }) => catalogId)).toEqual([
      "bw_sit_to_stand",
      "bw_wall_push_up",
      "bw_march_in_place",
    ]);
  });

  it("vetoes limitations and preferences the reviewed rules do not understand", () => {
    expect(
      generateBodyweightPlan({ ...base, limitations: ["recent_surgery"] }),
    ).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_CONSTRAINT",
      reasons: ["recent_surgery"],
    });
    expect(
      generateBodyweightPlan({ ...base, preferences: ["inverted_only"] }),
    ).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_PREFERENCE",
      reasons: ["inverted_only"],
    });
  });

  it.each([
    { name: "short beginner", input: { ...base, sessionDurationMinutes: 10 } },
    { name: "standard beginner", input: base },
    {
      name: "intermediate",
      input: { ...base, experience: "intermediate" as const },
    },
    { name: "advanced", input: { ...base, experience: "advanced" as const } },
    { name: "red flag", input: { ...base, redFlags: ["fainting"] } },
  ])("keeps the $name golden profile deterministic and safe", ({ input }) => {
    const first = generateBodyweightPlan(input);
    expect(first).toEqual(generateBodyweightPlan(structuredClone(input)));
    if (first.ok) {
      expect(
        first.exercises.every((exercise) =>
          exercise.catalogId.startsWith("bw_"),
        ),
      ).toBe(true);
    } else {
      expect(first).toMatchObject({ code: "SAFETY_RED_FLAG" });
    }
  });
});
