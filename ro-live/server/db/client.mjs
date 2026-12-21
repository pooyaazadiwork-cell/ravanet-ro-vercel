/**
 * PostgreSQL runtime access. Never pass an owner/migration URL to this module.
 * End-user identity is resolved from verified server-side provider claims.
 */
import pg from "pg";
import { getDatabaseConfig } from "../config/database.mjs";

let pool;
export function getPool() {
  if (!pool) {
    const config = getDatabaseConfig(process.env, "runtime");
    pool = new pg.Pool({
      connectionString: config.connectionString,
      ssl: config.ssl,
      max: config.poolMax,
      idleTimeoutMillis: config.idleTimeoutMillis,
      connectionTimeoutMillis: config.connectionTimeoutMillis,
      statement_timeout: config.statementTimeoutMillis,
      application_name: config.applicationName
    });
    pool.on("error", (error) => {
      // Do not log connection strings, query values or user data.
      console.error("[ro-db] idle client error", { name: error?.name || "Error" });
    });
  }
  return pool;
}

async function runTransaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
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

/** Resolve provider identity and execute user-scoped work in the SAME transaction. */
export async function withIdentityTransaction(provider, subject, callback) {
  if (typeof provider !== "string" || !provider.trim() || provider.length > 64 ||
      typeof subject !== "string" || !subject.trim() || subject.length > 255) {
    throw new Error("verified_identity_required");
  }
  return runTransaction(async (client) => {
    const { rows } = await client.query(
      `WITH identity AS (SELECT ro.resolve_user_id($1,$2) AS user_id)
       SELECT user_id,set_config('ro.user_id',user_id::text,true) AS context_set
       FROM identity`,
      [provider.trim(), subject.trim()]
    );
    const userId = rows[0]?.user_id;
    if (!userId) throw new Error("identity_resolution_failed");
    return callback(client, userId);
  });
}

/** Internal-only helper. Never pass a UUID received from a browser or chat payload. */
export async function withUserTransaction(verifiedUserId, callback) {
  if (typeof verifiedUserId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(verifiedUserId)) {
    throw new Error("verified_user_id_required");
  }
  return runTransaction(async (client) => {
    await client.query("SELECT set_config('ro.user_id',$1,true)", [verifiedUserId]);
    return callback(client);
  });
}

export async function closePool() {
  if (pool) {
    const current = pool;
    pool = undefined;
    await current.end();
  }
}
