/**
 * PostgreSQL runtime access. Never pass an owner/migration URL to this module.
 * Identity must be established by verified server-side authentication.
 */
import pg from "pg";

let pool;
export function getPool() {
  if (!pool) {
    const connectionString = process.env.DATABASE_RUNTIME_URL;
    if (!connectionString) throw new Error("DATABASE_RUNTIME_URL is not configured");
    pool = new pg.Pool({
      connectionString,
      max: Number(process.env.DB_POOL_MAX || 5),
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      application_name: "ravanet-api"
    });
    pool.on("error", (error) => {
      console.error("[ro-db] idle client error", { name: error?.name || "Error" });
    });
  }
  return pool;
}

export async function withUserTransaction(verifiedUserId, callback) {
  if (typeof verifiedUserId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(verifiedUserId)) {
    throw new Error("verified_user_id_required");
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('ro.user_id', $1, true)", [verifiedUserId]);
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool) {
    const current = pool;
    pool = undefined;
    await current.end();
  }
}
