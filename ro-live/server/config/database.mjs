/**
 * Central database configuration.
 *
 * The application targets PostgreSQL by protocol, not by vendor. Liara is the
 * initial hosting target; changing the host/provider later must not change
 * repositories or business logic.
 */
const TARGETS = new Set(["liara", "local", "managed", "custom"]);
const SSL_MODES = new Set(["require", "disable"]);

function boundedInt(value, name, fallback, max) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`${name} must be an integer between 1 and ${max}`);
  }
  return parsed;
}

function resolveSsl(env) {
  // PGSSL is retained temporarily for backwards compatibility with existing
  // deployment instructions. DATABASE_SSL_MODE is the canonical setting.
  const raw = String(env.DATABASE_SSL_MODE || env.PGSSL || "require").toLowerCase();
  if (!SSL_MODES.has(raw)) throw new Error("DATABASE_SSL_MODE must be require, verify-full, or disable");
  if (raw === "disable") return false;
  // Never silently disable certificate validation. If a provider requires a
  // custom CA, add an explicit CA setting rather than setting rejectUnauthorized=false.
  return { rejectUnauthorized: true };
}

export function getDatabaseConfig(env = process.env, purpose = "runtime") {
  if (purpose !== "runtime" && purpose !== "migration") {
    throw new Error("database_config_purpose_invalid");
  }

  const target = String(env.DATABASE_TARGET || "custom").toLowerCase();
  if (!TARGETS.has(target)) throw new Error("DATABASE_TARGET is not supported");

  const variable = purpose === "migration" ? "DATABASE_URL" : "DATABASE_RUNTIME_URL";
  const connectionString = env[variable];
  if (!connectionString) throw new Error(`${variable} is not configured`);

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error(`${variable} must be a valid PostgreSQL URL`);
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error(`${variable} must use the PostgreSQL protocol`);
  }
  if (!parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
    throw new Error(`${variable} must include a host and database name`);
  }

  return Object.freeze({
    target,
    purpose,
    connectionString,
    ssl: resolveSsl(env),
    poolMax: boundedInt(env.DB_POOL_MAX, "DB_POOL_MAX", 5, 20),
    idleTimeoutMillis: boundedInt(env.DB_IDLE_TIMEOUT_MS, "DB_IDLE_TIMEOUT_MS", 10000, 120000),
    connectionTimeoutMillis: boundedInt(env.DB_CONNECTION_TIMEOUT_MS, "DB_CONNECTION_TIMEOUT_MS", 5000, 60000),
    statementTimeoutMillis: boundedInt(env.DB_STATEMENT_TIMEOUT_MS, "DB_STATEMENT_TIMEOUT_MS", 10000, 120000),
    applicationName: "ravanet-api"
  });
}
