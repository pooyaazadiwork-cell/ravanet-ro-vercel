import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for the RLS smoke test");
const client = new pg.Client({ connectionString });
try {
  await client.connect();
  await client.query(`DO $role$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ro_runtime') THEN
      CREATE ROLE ro_runtime LOGIN;
    END IF;
  END $role$;`);
  const grants = await readFile(join(root, "db", "grants.example.sql"), "utf8");
  await client.query(grants);

  await client.query("BEGIN");
  await client.query("SET LOCAL ROLE ro_runtime");
  const { rows: a } = await client.query("SELECT ro.resolve_user_id('ci','alice-subject') AS id");
  const { rows: b } = await client.query("SELECT ro.resolve_user_id('ci','bob-subject') AS id");
  await client.query("SELECT set_config('ro.user_id',$1,true)", [a[0].id]);
  await client.query("INSERT INTO ro.user_profiles(user_id,display_name) VALUES($1,'CI Alice')", [a[0].id]);
  const visible = await client.query("SELECT count(*)::int AS count FROM ro.user_profiles WHERE user_id=$1", [b[0].id]);
  if (visible.rows[0].count !== 0) throw new Error("RLS leaked another user's profile");

  await client.query("SAVEPOINT cross_user_write");
  let denied = false;
  try {
    await client.query("INSERT INTO ro.user_profiles(user_id,display_name) VALUES($1,'Must not be inserted')", [b[0].id]);
  } catch (error) {
    denied = error.code === "42501";
  }
  if (!denied) throw new Error("RLS did not reject a cross-user insert");

  await client.query("ROLLBACK");
  console.log("PostgreSQL RLS smoke test passed: cross-user read hidden and write denied.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
