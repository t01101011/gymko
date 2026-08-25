export const PLANNING_ENGINE_VERSION = "bodyweight-engine-v1";
export const PLANNING_RULE_VERSION = "bodyweight-rules-v1";

export const BODYWEIGHT_CATALOG = [
  {
    id: "bw_sit_to_stand",
    name: "Sit to stand",
    equipment: [] as string[],
    movement: "squat",
  },
  {
    id: "bw_wall_push_up",
    name: "Wall push-up",
    equipment: [] as string[],
    movement: "push",
  },
  {
    id: "bw_glute_bridge",
    name: "Glute bridge",
    equipment: [] as string[],
    movement: "hinge",
  },
  {
    id: "bw_dead_bug",
    name: "Dead bug",
    equipment: [] as string[],
    movement: "core",
  },
  {
    id: "bw_march_in_place",
    name: "March in place",
    equipment: [] as string[],
    movement: "conditioning",
  },
] as const;

export interface PlanningInput {
  experience: "beginner" | "intermediate" | "advanced";
  availabilityDays: number[];
  sessionDurationMinutes: number;
  limitations: string[];
  painAreas: string[];
  redFlags: string[];
  preferences: string[];
}

export type PlanningDecision =
  | {
      ok: true;
      engineVersion: typeof PLANNING_ENGINE_VERSION;
      ruleVersion: typeof PLANNING_RULE_VERSION;
      durationMinutes: number;
      exercises: Array<{
        catalogId: (typeof BODYWEIGHT_CATALOG)[number]["id"];
        sets: number;
        reps: number;
        restSeconds: number;
      }>;
    }
  | {
      ok: false;
      engineVersion: typeof PLANNING_ENGINE_VERSION;
      ruleVersion: typeof PLANNING_RULE_VERSION;
      code: string;
      reasons: string[];
      nextAction: string;
    };

export function generateBodyweightPlan(input: PlanningInput): PlanningDecision {
  const veto = (
    code: string,
    reasons: string[],
    nextAction: string,
  ): PlanningDecision => ({
    ok: false,
    engineVersion: PLANNING_ENGINE_VERSION,
    ruleVersion: PLANNING_RULE_VERSION,
    code,
    reasons,
    nextAction,
  });
  if (input.redFlags.length > 0)
    return veto(
      "SAFETY_RED_FLAG",
      input.redFlags,
      "Do not exercise now; seek appropriate medical guidance.",
    );
  if (input.painAreas.length > 0)
    return veto(
      "PAIN_REQUIRES_REVIEW",
      input.painAreas,
      "Pause planning and have the pain assessed before exercising.",
    );
  if (input.limitations.includes("no_weight_bearing"))
    return veto(
      "CONSTRAINT_CONFLICT",
      ["no_weight_bearing"],
      "Use a clinician-approved non-weight-bearing plan instead.",
    );
  const sets = input.experience === "beginner" ? 2 : 3;
  const reps = input.experience === "advanced" ? 12 : 8;
  const exerciseCount = input.sessionDurationMinutes <= 15 ? 3 : 5;
  return {
    ok: true,
    engineVersion: PLANNING_ENGINE_VERSION,
    ruleVersion: PLANNING_RULE_VERSION,
    durationMinutes: input.sessionDurationMinutes,
    exercises: BODYWEIGHT_CATALOG.slice(0, exerciseCount).map((exercise) => ({
      catalogId: exercise.id,
      sets,
      reps,
      restSeconds: 45,
    })),
  };
}
