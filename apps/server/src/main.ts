import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createApp } from "./app.js";
import { openDatabase } from "./database.js";

const databasePath = process.env.DATABASE_PATH ?? "data/runtime/gymko.db";
mkdirSync(dirname(databasePath), { recursive: true });
const database = openDatabase(databasePath);
const app = await createApp({
  database,
  sessionSecret: process.env.SESSION_SECRET ?? "development-only-change-me",
  secureCookies: process.env.NODE_ENV === "production",
  trustedOrigins: (process.env.TRUSTED_ORIGINS ?? "http://localhost")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
});
const port = Number(process.env.PORT ?? 3000);
await app.listen({ host: "0.0.0.0", port });
const shutdown = async () => {
  await app.close();
  database.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
