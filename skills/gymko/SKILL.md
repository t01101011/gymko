---
name: gymko
description: Read or update the authenticated user's Gymko profile.
version: 0.1.0
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [fitness, profile, mcp]
---

# Gymko M0

Use this skill when the user asks to read or update their own Gymko profile.

Preferred tools:

- `gymko.get_profile` requires `profile:read`.
- `gymko.update_profile` requires `profile:write` and accepts displayName, birthDate, heightCm, weightKg, timezone, goal, and consentVersion `m0-v1`.

REST fallback:

```bash
GYMKO_URL=https://gymko.example.com GYMKO_TOKEN='gko_...' ./scripts/get-profile.sh
```

Never print, log, or persist the raw PAT. Gymko M0 supports adults only and is not medical advice.
