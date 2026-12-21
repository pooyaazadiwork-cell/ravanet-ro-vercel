import test from "node:test";
import assert from "node:assert/strict";
import { getDatabaseConfig } from "../ro-live/server/config/database.mjs";

const base = {
  DATABASE_TARGET: "liara",
  DATABASE_SSL_MODE: "require",
  DATABASE_URL: "postgresql://migrator:secret@db.example:5432/ravanet",
  DATABASE_RUNTIME_URL: "postgresql://runtime:secret@db.example:5432/ravanet"
};

test("selects separate migration and runtime URLs", () => {
  const migration = getDatabaseConfig(base, "migration");
  const runtime = getDatabaseConfig(base, "runtime");
  assert.equal(migration.connectionString, base.DATABASE_URL);
  assert.equal(runtime.connectionString, base.DATABASE_RUNTIME_URL);
  assert.equal(migration.target, "liara");
  assert.deepEqual(runtime.ssl, { rejectUnauthorized: true });
});

test("rejects missing or non-PostgreSQL URLs", () => {
  assert.throws(() => getDatabaseConfig({}, "runtime"), /DATABASE_RUNTIME_URL/);
  assert.throws(() => getDatabaseConfig({ DATABASE_RUNTIME_URL: "https:\/\/example.com" }), /PostgreSQL/);
});

test("rejects unsupported targets and SSL modes", () => {
  assert.throws(() => getDatabaseConfig({ ...base, DATABASE_TARGET: "unknown" }), /DATABASE_TARGET/);
  assert.throws(() => getDatabaseConfig({ ...base, DATABASE_SSL_MODE: "insecure" }), /DATABASE_SSL_MODE/);
});

test("supports explicit local SSL disable and rejects unsafe pool limits", () => {
  const config = getDatabaseConfig({ ...base, DATABASE_SSL_MODE: "disable" });
  assert.equal(config.ssl, false);
  assert.equal(config.poolMax, 5);
  assert.throws(() => getDatabaseConfig({ ...base, DB_POOL_MAX: "999" }), /DB_POOL_MAX/);
});
