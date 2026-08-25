---
name: gymko
description: Manage a Gymko profile and safe daily bodyweight workout.
version: 0.2.0
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [fitness, profile, mcp]
---

# Gymko M1

Use this skill when the user asks to manage their Gymko profile or today's safe bodyweight workout.

Preferred tools:

- `gymko.get_profile` requires `profile:read`.
- `gymko.update_profile` requires `profile:write` and accepts displayName, birthDate, heightCm, weightKg, timezone, goal, and consentVersion `m0-v1`.
- `gymko.generate_daily_plan` requires `workout:write` and a local calendar `date` (`YYYY-MM-DD`). It returns a fixed, versioned equipment-free plan or a non-overridable safety veto.
- `gymko.get_daily_plan` requires `workout:read` and a `date`.
- `gymko.complete_daily_plan` requires `workout:write`, a `date`, and a stable `idempotencyKey`; retry with the same key rather than inventing another completion.

REST fallback:

```bash
GYMKO_URL=https://gymko.example.com GYMKO_TOKEN='gko_...' ./scripts/get-profile.sh
```

Never print, log, or persist the raw PAT. Never bypass a safety veto or substitute unknown exercise IDs. Gymko supports adults only and is not medical advice.
