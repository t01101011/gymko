import { writeFile } from "node:fs/promises";
import { createApp } from "../apps/server/src/app.js";
import { openDatabase } from "../apps/server/src/database.js";

const database = openDatabase(":memory:");
const destination = process.argv[2] ?? "openapi.json";
const app = await createApp({
  database,
  sessionSecret: "openapi-export-secret",
});
await app.ready();
await writeFile(destination, JSON.stringify(app.swagger(), null, 2));
await app.close();
database.close();
