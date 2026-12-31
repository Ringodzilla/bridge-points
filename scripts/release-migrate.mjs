import { spawnSync } from "node:child_process";
import { postgresTarget, samePostgresDatabase } from "./release-target.mjs";

const runtime = postgresTarget(process.env.DATABASE_URL);
const migration = postgresTarget(process.env.DIRECT_URL);
if (process.env.BRIDGEPOINT_MIGRATIONS_APPROVED !== "yes") {
  console.error("Release blocked: approve the verified DB target and backup before enabling migrations.");
  process.exit(1);
}
if (!runtime || !migration || migration.transaction || !samePostgresDatabase(runtime, migration)) {
  console.error("Release blocked: verify TLS, DB identity, schema, and a non-transaction migration connection.");
  process.exit(1);
}
const result = spawnSync("npm", ["run", "prisma:prod:migrate"], { stdio: "inherit" });
process.exit(result.status ?? 1);
