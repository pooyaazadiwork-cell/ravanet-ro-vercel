import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getDatabaseConfig } from "../ro-live/server/config/database.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "db", "migrations");
let config;
try {
  config = getDatabaseConfig(process.env, "migration");
} catch (error) {
  console.error("Database configuration error:", error.message);
  process.exit(1);
}
const pg = await import("pg").catch(() => null);
if (!pg?.Client) {
  console.error("Missing PostgreSQL driver. Install dependencies with npm install.");
  process.exit(1);
}
const client = new pg.Client({
  connectionString: config.connectionString,
  ssl: config.ssl,
  application_name: "ravanet-migrator",
  connectionTimeoutMillis: config.connectionTimeoutMillis,
  statement_timeout: 30000
});
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
try {
  await client.connect();
  await client.query("CREATE SCHEMA IF NOT EXISTS ro");
  await client.query("CREATE TABLE IF NOT EXISTS ro.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  const names = (await readdir(migrationsDir)).filter((n) => /^\d+_[a-z0-9_-]+\.sql$/.test(n)).sort();
  for (const name of names) {
    const sql = await readFile(join(migrationsDir, name), "utf8");
    const checksum = sha256(sql);
    const prior = await client.query("SELECT checksum FROM ro.schema_migrations WHERE version = $1", [name]);
    if (prior.rowCount) {
      if (prior.rows[0].checksum !== checksum) throw new Error(`Checksum mismatch for applied migration ${name}; do not edit released migrations.`);
      console.log(`skip ${name} (already applied)`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO ro.schema_migrations(version,checksum) VALUES($1,$2)", [name, checksum]);
      await client.query("COMMIT");
      console.log(`applied ${name}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
  console.log("Database migrations complete.");
} catch (error) {
  // Avoid logging the full driver error because it may contain infrastructure details.
  console.error("Database migration failed:", error?.message || "unknown_error");
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
