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
  const tokenHash = Buffer.alloc(32, 9);
  await client.query(
    "INSERT INTO ro.identity_link_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '5 minutes')",
    [a[0].id, tokenHash]
  );
  const linked = await client.query(
    "SELECT ro.consume_identity_link_token($1,'telegram','ci-telegram-alice') AS user_id",
    [tokenHash]
  );
  if (linked.rows[0].user_id !== a[0].id) throw new Error("account linking did not preserve canonical user id");
  const resolved = await client.query(
    "SELECT ro.resolve_user_id('telegram','ci-telegram-alice') AS user_id"
  );
  if (resolved.rows[0].user_id !== a[0].id) throw new Error("Telegram identity did not resolve to the linked account");
  await client.query("SAVEPOINT link_token_replay");
  let replayRejected = false;
  try {
    await client.query(
      "SELECT ro.consume_identity_link_token($1,'telegram','ci-telegram-alice')",
      [tokenHash]
    );
  } catch (error) {
    replayRejected = error.message.includes("identity_link_token_invalid_or_expired");
    await client.query("ROLLBACK TO SAVEPOINT link_token_replay");
  }
  if (!replayRejected) throw new Error("single-use account link token accepted a replay");

  await client.query(
    "INSERT INTO ro.consent_records(user_id,purpose,policy_version,granted) VALUES($1,'memory_storage','ci-v1',TRUE)",
    [a[0].id]
  );
  const memory = await client.query(
    `INSERT INTO ro.memory_items(
       user_id,kind,content_ciphertext,encryption_key_version,provenance,review_status,sensitivity
     ) VALUES($1,'ai_observation',$2,'ci-v1','ai_observation','pending','elevated')
     RETURNING id`,
    [a[0].id, Buffer.from("encrypted-ci-placeholder")]
  );
  const memoryHidden = await client.query(
    "SELECT count(*)::int AS count FROM ro.memory_items WHERE id=$1",
    [memory.rows[0].id]
  );
  if (memoryHidden.rows[0].count !== 1) throw new Error("owner could not read own memory");
  const reviewed = await client.query(
    "UPDATE ro.memory_items SET review_status='confirmed',user_confirmed=TRUE,confirmed_at=now() WHERE id=$1 RETURNING sensitivity,review_status",
    [memory.rows[0].id]
  );
  if (reviewed.rows[0].review_status !== "confirmed" || reviewed.rows[0].sensitivity !== "elevated") {
    throw new Error("memory review changed sensitivity or failed to confirm");
  }
  await client.query("SELECT set_config('ro.user_id',$1,true)", [b[0].id]);
  const otherMemory = await client.query("SELECT count(*)::int AS count FROM ro.memory_items WHERE id=$1", [memory.rows[0].id]);
  if (otherMemory.rows[0].count !== 0) throw new Error("RLS leaked another user's memory");
  await client.query("SELECT set_config('ro.user_id',$1,true)", [a[0].id]);
  await client.query("DELETE FROM ro.memory_items WHERE id=$1", [memory.rows[0].id]);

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
  console.log("PostgreSQL smoke test passed: RLS isolation, memory ownership/review, canonical Telegram identity linking and one-time token replay protection.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
