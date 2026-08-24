#!/usr/bin/env node
import Database from "better-sqlite3";

const [backup] = process.argv.slice(2);
if (!backup) throw new Error("usage: restore-smoke.mjs BACKUP.db");
const database = new Database(backup, { readonly: true, fileMustExist: true });
try {
  const integrity = database.pragma("integrity_check", { simple: true });
  if (integrity !== "ok")
    throw new Error(`restored integrity check failed: ${integrity}`);
  database.prepare("select count(*) from schema_migrations").get();
  database.prepare("select count(*) from profiles").get();
  console.log("restore smoke: ok");
} finally {
  database.close();
}
