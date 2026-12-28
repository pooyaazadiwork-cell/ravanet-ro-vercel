import { createPostgresRclsRepository } from "./postgres_repository.mjs";
import { createRclsService } from "./insight_service.mjs";
import { createRclsAdminHandler } from "./admin_http.mjs";
import { getKnowledgeChunks } from "../rag/retrieve.mjs";

export async function initializeRclsRuntime({ env = process.env } = {}) {
  if (env.RCLS_ENABLED !== "true") return { enabled:false,reason:"disabled_by_default" };
  if (!env.DATABASE_URL) return { enabled:false,reason:"database_url_missing" };
  if (String(env.RCLS_ADMIN_TOKEN || "").length < 32) return { enabled:false,reason:"admin_token_missing_or_weak" };
  let pg;
  try { pg = await import("pg"); }
  catch { return { enabled:false,reason:"postgres_driver_unavailable" }; }
  const pool = new pg.Pool({
    connectionString:env.DATABASE_URL,
    max:4,
    idleTimeoutMillis:10000,
    connectionTimeoutMillis:5000,
    ssl:env.RCLS_PG_SSL === "true" ? { rejectUnauthorized:true } : false,
  });
  const repository = createPostgresRclsRepository(pool);
  const service = createRclsService({ repository,getKnowledgeChunks });
  try {
    await pool.query("SELECT 1 FROM rcls.consent_records LIMIT 0");
  } catch (error) {
    await pool.end();
    return { enabled:false,reason:"schema_not_ready",detail:String(error?.message || error).slice(0,160) };
  }
  return {
    enabled:true,
    handle:createRclsAdminHandler({ repository,service,adminToken:env.RCLS_ADMIN_TOKEN }),
    service,
    repository,
    async close(){ await pool.end(); },
  };
}
