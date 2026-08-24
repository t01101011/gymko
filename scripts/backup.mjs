#!/usr/bin/env node
import Database from "better-sqlite3";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const [source, destination] = process.argv.slice(2);
if (!source || !destination)
  throw new Error("usage: backup.mjs SOURCE.db DESTINATION.db");
await mkdir(dirname(destination), { recursive: true });
const database = new Database(source, { readonly: true });
try {
  const integrity = database.pragma("integrity_check", { simple: true });
  if (integrity !== "ok")
    throw new Error(`source integrity check failed: ${integrity}`);
  await database.backup(destination);
  await writeFile(
    `${destination}.manifest.json`,
    JSON.stringify(
      {
        schemaVersion: 1,
        applicationVersion: process.env.GYMKO_VERSION ?? "development",
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
} finally {
  database.close();
}
console.log(destination);
