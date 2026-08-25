import { z } from "zod";

export const goals = [
  "general_fitness",
  "strength",
  "conditioning",
  "mobility",
  "maintain_weight",
  "lose_weight",
  "gain_weight",
] as const;

export const credentialsSchema = z.object({
  email: z
    .string()
    .email()
    .transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
});

export const registerSchema = credentialsSchema.extend({
  inviteCode: z.string().min(1),
  birthDate: z.iso.date(),
});

export const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  birthDate: z.iso.date(),
  heightCm: z.number().min(100).max(250),
  weightKg: z.number().min(30).max(350),
  timezone: z.string().refine((value) => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Invalid IANA timezone"),
  goal: z.enum(goals),
  consentVersion: z.literal("m0-v1"),
  experience: z.enum(["beginner", "intermediate", "advanced"]),
  availabilityDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  sessionDurationMinutes: z.number().int().min(10).max(60),
  limitations: z.array(z.string().trim().min(1).max(80)).max(20),
  painAreas: z.array(z.string().trim().min(1).max(80)).max(20),
  redFlags: z.array(z.string().trim().min(1).max(80)).max(20),
  preferences: z.array(z.string().trim().min(1).max(80)).max(20),
});

export type ProfileInput = z.infer<typeof profileSchema>;

export function isAdult(birthDate: string, now = new Date()): boolean {
  const birth = new Date(`${birthDate}T00:00:00Z`);
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const birthdayPassed =
    now.getUTCMonth() > birth.getUTCMonth() ||
    (now.getUTCMonth() === birth.getUTCMonth() &&
      now.getUTCDate() >= birth.getUTCDate());
  if (!birthdayPassed) age -= 1;
  return age >= 18;
}
