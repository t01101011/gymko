import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/server/src/app.js";
import { openDatabase } from "../../apps/server/src/database.js";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

describe("walking skeleton", () => {
  it("reports live and database-ready health", async () => {
    const database = openDatabase(":memory:");
    cleanups.push(() => database.close());
    const app = await createApp({
      database,
      sessionSecret: "test-secret-that-is-long-enough",
    });
    cleanups.push(() => void app.close());

    const live = await app.inject({ method: "GET", url: "/health/live" });
    const ready = await app.inject({ method: "GET", url: "/health/ready" });

    expect(live.statusCode).toBe(200);
    expect(live.json()).toEqual({ status: "live" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: "ready", database: "ok" });
  });

  it("enables the SQLite safety pragmas and first migration", () => {
    const database = openDatabase(":memory:");
    cleanups.push(() => database.close());

    expect(database.pragma("journal_mode", { simple: true })).toBe("memory");
    expect(database.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(
      database.pragma("busy_timeout", { simple: true }),
    ).toBeGreaterThanOrEqual(5000);
    expect(
      database
        .prepare(
          "select count(*) as count from schema_migrations where version = 1",
        )
        .get(),
    ).toEqual({ count: 1 });
    expect(
      database
        .prepare(
          "select version, length(checksum) as checksumLength from schema_migrations order by version",
        )
        .all(),
    ).toEqual([
      { version: 1, checksumLength: 64 },
      { version: 2, checksumLength: 64 },
      { version: 3, checksumLength: 64 },
    ]);
  });

  it("refuses to open a database whose migration ledger was tampered with", () => {
    const directory = mkdtempSync(join(tmpdir(), "gymko-migration-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const filename = join(directory, "gymko.db");
    const database = openDatabase(filename);
    cleanups.push(() => database.close());
    database
      .prepare(
        "update schema_migrations set checksum='tampered' where version=2",
      )
      .run();
    database.close();
    expect(() => openDatabase(filename)).toThrow(/checksum/i);
  });
});
