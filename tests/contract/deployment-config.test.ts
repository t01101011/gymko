import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repositoryFile = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("isolated M0 validation deployment", () => {
  it("trusts both exact loopback tunnel origins on port 3310", () => {
    const exactOrigins = "http://localhost:3310,http://127.0.0.1:3310";

    expect(repositoryFile("docker-compose.yml")).toContain(
      `TRUSTED_ORIGINS: \${TRUSTED_ORIGINS:-${exactOrigins}}`,
    );
    expect(repositoryFile(".env.example")).toContain(
      `TRUSTED_ORIGINS=${exactOrigins}`,
    );
  });
});
