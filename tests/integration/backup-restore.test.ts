import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../apps/server/src/database.js";

const paths: string[] = [];
afterEach(() =>
  paths
    .splice(0)
    .forEach((path) => rmSync(path, { recursive: true, force: true })),
);

describe("backup and clean restore", () => {
  it("restores a stored profile into a readable clean database", () => {
    const directory = mkdtempSync(join(tmpdir(), "gymko-backup-"));
    paths.push(directory);
    const source = join(directory, "source.db");
    const backup = join(directory, "backup.db");
    const database = openDatabase(source);
    database
      .prepare(
        "insert into users(id,email,password_hash,created_at) values('usr_backup','backup@example.com','unused',?)",
      )
      .run(new Date().toISOString());
    database
      .prepare(
        "insert into profiles(user_id,display_name,birth_date,height_cm,weight_kg,timezone,goal,consent_version,updated_at) values('usr_backup','Restored User','1990-01-01',170,70,'UTC','general_fitness','m0-v1',?)",
      )
      .run(new Date().toISOString());
    database.close();

    execFileSync(process.execPath, ["scripts/backup.mjs", source, backup], {
      cwd: process.cwd(),
    });
    expect(existsSync(`${backup}.manifest.json`)).toBe(true);
    expect(existsSync(`${backup}.tmp`)).toBe(false);
    writeFileSync(backup, "corrupt");
    expect(() =>
      execFileSync(process.execPath, ["scripts/backup.mjs", source, backup], {
        cwd: process.cwd(),
      }),
    ).not.toThrow();
    expect(
      JSON.parse(readFileSync(`${backup}.manifest.json`, "utf8")),
    ).toMatchObject({
      schemaVersion: 1,
    });
    expect(
      execFileSync(process.execPath, ["scripts/restore-smoke.mjs", backup], {
        cwd: process.cwd(),
        encoding: "utf8",
      }),
    ).toContain("restore smoke: ok");
    const restored = openDatabase(backup);
    expect(
      restored
        .prepare(
          "select display_name as displayName from profiles where user_id='usr_backup'",
        )
        .get(),
    ).toEqual({ displayName: "Restored User" });
    restored.close();
  });
});
