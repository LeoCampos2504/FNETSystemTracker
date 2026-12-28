import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { importInitialSupplySources } from "./import-initial-supply-sources.mjs";

const guardSubzoneMigration = "20261204_add_guard_subzones";
const fuelSubzoneMigration = "20261210_add_fuel_subzones";
const fuelMendelMigration = "20261211_add_fuel_mendel_payment";
const formReviewMigration = "20261213_add_form_review_dates";
const ownedMigrations = [
  "20260916_add_fnet_task_assignments",
  "20260924_add_app_users",
  "20260925_add_mendel_transactions",
  "20261004_add_mendel_form_references",
  "20261004_add_sytex_supply_imports",
  "20261004_add_supply_control",
  "20261005_add_coordinator_operations",
  "20261005_add_sytex_form_contexts",
  "20261005_add_visit_shifts",
  "20261005_add_site_maintenance",
  "20261005_add_form_links",
  "20261005_add_form_states",
  "20261005_add_guard_duty",
  "20261005_add_guard_periods",
  "20261008_add_task_dates",
  "20261008_add_site_answers",
  "20261016_add_mendel_zone_control",
  "20261018_add_guard_crews",
  "20261029_add_physical_audits",
  "20261115_add_mendel_csv_archive",
  "20261116_add_mendel_purchase_comments",
  guardSubzoneMigration,
  "20261209_add_fuel_reports",
  fuelSubzoneMigration,
  fuelMendelMigration,
  "20261212_add_guard_calendar",
  "20261212_add_visit_planning",
  formReviewMigration,
  "20261218_add_site_pendings",
  "20261228_add_fuel_discharges",
];
const ownedTables = new Set([
  "fnet_audit_people", "fnet_audit_records", "fnet_audit_files",
  "fnet_fuel_technicians", "fnet_fuel_reports", "fnet_fuel_report_files", "fnet_fuel_report_events", "fnet_site_pendings", "fnet_fuel_discharges",
  "ops_guard_crews", "ops_guard_crew_changes", "ops_guard_days",
  "fnet_mendel_zone_expenses", "fnet_mendel_zone_access", "fnet_mendel_zone_decisions",
  "task_assignments", "task_assignment_history", "app_users", "app_sessions",
  "app_login_attempts", "mendel_transactions", "mendel_import_batches", "mendel_csv_archives", "mendel_purchase_details", "mendel_purchase_detail_events", "mendel_purchase_source_comments",
  "mendel_form_references",
  "sytex_supply_imports", "sytex_supply_import_items",
  "sytex_supply_form_contexts", "sytex_site_maintenance", "sytex_form_links", "sytex_form_states", "sytex_task_dates", "sytex_site_answers",
  "supply_invoices", "supply_invoice_lines", "supply_invoice_attachments", "supply_invoice_events", "supply_handoffs", "supply_movements", "supply_consumption_forms",
  "ops_user_access", "ops_preferences", "ops_days", "ops_visits", "ops_visit_shifts", "ops_supply_reviews", "ops_review_files", "ops_events",
  "ops_guard_weeks", "ops_guard_periods", "ops_holidays", "ops_visit_hours", "ops_ctic_users",
  "ops_visit_reschedules", "ops_visit_plans", "ops_visit_auto",
]);

export function readAppMigrations() {
  return ownedMigrations.map((name) => {
    const source = readFileSync(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), "utf8");
    const checksum = createHash("sha256").update(source).digest("hex");
    if (name === guardSubzoneMigration) {
      // Allow only this additive column on the FNET guard crew table.
      if (!/^ALTER TABLE "ops_guard_crews"\s+ADD COLUMN IF NOT EXISTS "sub_zone" TEXT NOT NULL DEFAULT ''\s+CHECK \(length\(trim\("sub_zone"\)\) <= 100\);$/.test(source.trim())) {
        throw new Error("UNEXPECTED_APP_MIGRATION_STATEMENT");
      }
      return { name, sql: source, tables: [{ name: "ops_guard_crews", columns: ["sub_zone"] }], checksum };
    }
    if (name === fuelSubzoneMigration) {
      // Allow only these additive sub-zone columns on the FNET fuel load tables.
      if (!/^ALTER TABLE "fnet_fuel_reports"\s+ADD COLUMN IF NOT EXISTS "sub_zone" VARCHAR\(80\) NOT NULL DEFAULT '';\s+ALTER TABLE "fnet_fuel_technicians"\s+ADD COLUMN IF NOT EXISTS "sub_zone" VARCHAR\(80\) NOT NULL DEFAULT '';$/.test(source.trim())) {
        throw new Error("UNEXPECTED_APP_MIGRATION_STATEMENT");
      }
      return { name, sql: source, tables: [{ name: "fnet_fuel_reports", columns: ["sub_zone"] }, { name: "fnet_fuel_technicians", columns: ["sub_zone"] }], checksum };
    }
    if (name === fuelMendelMigration) {
      // Allow only Mendel as a payment and its reason column on the FNET fuel load table.
      if (!/^ALTER TABLE "fnet_fuel_reports"\s+DROP CONSTRAINT IF EXISTS "fnet_fuel_reports_payment_check";\s+ALTER TABLE "fnet_fuel_reports"\s+ADD CONSTRAINT "fnet_fuel_reports_payment_check" CHECK \("payment" IN \('YPF_RUTA', 'MENDEL', 'EFECTIVO', 'TARJETA', 'OTRO'\)\);\s+ALTER TABLE "fnet_fuel_reports"\s+ADD COLUMN IF NOT EXISTS "payment_note" VARCHAR\(500\) NOT NULL DEFAULT '';$/.test(source.trim())) {
        throw new Error("UNEXPECTED_APP_MIGRATION_STATEMENT");
      }
      return { name, sql: source, tables: [{ name: "fnet_fuel_reports", columns: ["payment", "payment_note"] }], checksum };
    }
    if (name === formReviewMigration) {
      // Allow only the closing date ("En revisión el") of each Sytex form state.
      if (!/^ALTER TABLE "sytex_form_states"\s+ADD COLUMN IF NOT EXISTS "review_at" TIMESTAMPTZ\(3\);$/.test(source.trim())) {
        throw new Error("UNEXPECTED_APP_MIGRATION_STATEMENT");
      }
      return { name, sql: source, tables: [{ name: "sytex_form_states", columns: ["review_at"] }], checksum };
    }
    if (/^\s*(?:ALTER|DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/im.test(source)) throw new Error("UNEXPECTED_APP_MIGRATION_STATEMENT");
    const tables = [...source.matchAll(/CREATE TABLE(?: IF NOT EXISTS)? "([^"]+)" \(\n([\s\S]*?)\n\);/g)].map((match) => ({
      name: match[1],
      columns: [...match[2].matchAll(/^  "([^"]+)" /gm)].map((column) => column[1]),
    }));
    if (!tables.length || tables.some((table) => !ownedTables.has(table.name))) throw new Error("UNEXPECTED_APP_MIGRATION_TABLE");
    // Reuse existing application tables from earlier manual SQL installations.
    const sql = source
      .replace(/CREATE TABLE (?!IF NOT EXISTS)/g, "CREATE TABLE IF NOT EXISTS ")
      .replace(/CREATE (UNIQUE )?INDEX (?!IF NOT EXISTS)/g, (_, unique = "") => `CREATE ${unique}INDEX IF NOT EXISTS `);
    return { name, sql, tables, checksum };
  });
}

export async function prepareAppDatabase(client, migrations = readAppMigrations(), report = console.log) {
  const applied = [];
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(680250134140)");
    await client.query(`CREATE TABLE IF NOT EXISTS "app_schema_migrations" (
      "name" TEXT PRIMARY KEY, "checksum" VARCHAR(64) NOT NULL,
      "applied_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const migration of migrations) {
      const previous = await client.query('SELECT "checksum" FROM "app_schema_migrations" WHERE "name" = $1', [migration.name]);
      if (previous.rows.length && previous.rows[0].checksum !== migration.checksum) throw new Error("APP_MIGRATION_CHECKSUM_CHANGED");
      if (!previous.rows.length) await client.query(migration.sql);
      for (const table of migration.tables) {
        const columns = table.columns.map((column) => `"${column}"`).join(", ");
        await client.query(`SELECT ${columns} FROM "${table.name}" LIMIT 0`);
      }
      if (!previous.rows.length) {
        await client.query('INSERT INTO "app_schema_migrations" ("name", "checksum") VALUES ($1, $2)', [migration.name, migration.checksum]);
        applied.push(migration.name);
      }
    }
    await client.query("COMMIT");
    if (applied.length) report(`Migraciones FNET aplicadas: ${applied.join(", ")}`);
    report("Tablas de aplicación FNET preparadas. Las tablas sincronizadas de Sytex se cargan desde n8n.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  if (process.argv.includes("--dry-run")) {
    for (const migration of readAppMigrations()) console.log(`${migration.name}: ${migration.tables.map((table) => table.name).join(", ")}`);
    return;
  }
  if (existsSync(".env.local") && process.loadEnvFile) process.loadEnvFile(".env.local");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL_NOT_CONFIGURED");
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000 });
  try {
    await client.connect();
    await prepareAppDatabase(client);
    // Production feature deploys can prepare owned tables without replaying initial Sytex/Mendel imports.
    if (!process.argv.includes("--migrations-only")) await importInitialSupplySources(client);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(() => {
    console.error("No se preparó la base de aplicación. Revisá la conexión, los permisos y las migraciones; la transacción se revierte si falla.");
    process.exitCode = 1;
  });
}
