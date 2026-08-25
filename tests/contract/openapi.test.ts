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
    const apiPaths = document.paths as Record<
      string,
      {
        get: { parameters: unknown[] };
        post: {
          parameters: unknown[];
          requestBody: unknown;
          responses: Record<string, unknown>;
        };
      }
    >;
    const generate = apiPaths["/v1/plans/generate"];
    const daily = apiPaths["/v1/daily-plan"];
    expect(generate).toBeDefined();
    expect(daily).toBeDefined();
    if (!generate || !daily)
      throw new Error("missing daily workout OpenAPI path");
    expect(generate.post.requestBody).toBeDefined();
    expect(generate.post.responses).toHaveProperty("201");
    expect(generate.post.responses).toHaveProperty("200");
    expect(generate.post.responses).toHaveProperty("422");
    expect(JSON.stringify(generate)).toContain("SAFETY_RED_FLAG");
    expect(daily.get.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "date", in: "query", required: true }),
      ]),
    );
    for (const event of ["start", "complete", "skip"]) {
      const eventPath = apiPaths[`/v1/daily-plan/${event}`];
      expect(eventPath).toBeDefined();
      if (!eventPath) throw new Error(`missing ${event} OpenAPI path`);
      const operation = eventPath.post;
      expect(operation.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "idempotency-key",
            in: "header",
            required: true,
          }),
        ]),
      );
      expect(operation.requestBody).toBeDefined();
      expect(operation.responses).toHaveProperty("200");
      expect(operation.responses).toHaveProperty("409");
      expect(operation.responses).toHaveProperty("422");
    }
  });
});
