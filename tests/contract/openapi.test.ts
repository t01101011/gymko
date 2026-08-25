import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const paths: string[] = [];
afterEach(() =>
  paths
    .splice(0)
    .forEach((path) => rmSync(path, { recursive: true, force: true })),
);

describe("canonical OpenAPI export", () => {
  it("exports the profile, PAT, and daily workout contracts to the requested path", () => {
    const directory = mkdtempSync(join(tmpdir(), "gymko-openapi-"));
    paths.push(directory);
    const destination = join(directory, "openapi.json");
    execFileSync(
      "pnpm",
      ["exec", "tsx", "scripts/export-openapi.ts", destination],
      {
        cwd: process.cwd(),
      },
    );
    const document = JSON.parse(readFileSync(destination, "utf8")) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(document.openapi).toBe("3.1.0");
    expect(document.paths).toHaveProperty("/v1/me/profile");
    expect(document.paths).toHaveProperty("/v1/me/tokens");
    expect(document.paths).toHaveProperty("/v1/plans/generate");
    expect(document.paths).toHaveProperty("/v1/daily-plan");
    expect(document.paths).toHaveProperty("/v1/daily-plan/complete");
    expect(JSON.stringify(document.paths["/v1/plans/generate"])).toContain(
      "SAFETY_RED_FLAG",
    );
  });
});
