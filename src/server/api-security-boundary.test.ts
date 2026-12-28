import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const apiRoot = join(process.cwd(), "src/app/api");
const publicRoutes = new Set([
  "auth/login/route.ts",
  "auth/logout/route.ts",
  "auth/me/route.ts",
  "health/route.ts",
]);

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === "route.ts" ? [path] : [];
  });
}

describe("API security boundaries", () => {
  it("requires database-backed authorization in every operational API route", () => {
    const protectedRoutes = routeFiles(apiRoot).filter((path) => !publicRoutes.has(relative(apiRoot, path).replaceAll("\\", "/")));
    expect(protectedRoutes.length).toBeGreaterThan(0);
    for (const path of protectedRoutes) {
      const source = readFileSync(path, "utf8");
      const route = relative(apiRoot, path).replaceAll('\\', '/');
      const auditRoute = ['auditorias/route.ts', 'auditorias/files/route.ts', 'auditorias/export/route.ts'].includes(route);
      // Fuel loads: technicians reach only these routes, each one checks the session and role in the service.
      const fuelRoute = ['cargas/route.ts', 'cargas/revision/route.ts', 'cargas/archivo/route.ts', 'cargas/fotos/route.ts', 'cargas/tecnicos/route.ts', 'cargas/formulario/route.ts', 'cargas/reporte/route.ts', 'cargas/pendientes/route.ts', 'cargas/descargas/route.ts'].includes(route);
      expect(source.includes("requireAdminSession()") || source.includes("requireOperationsSession()") || source.includes("requireGlobalDataSession()") || (auditRoute && source.includes('requireAuditSession()')) || (fuelRoute && source.includes('requireFuelSession()')), route).toBe(true);
    }
  });

  it("lets CTIC accounts reach only the read side of the guard route", () => {
    const open = routeFiles(apiRoot).filter((path) => readFileSync(path, "utf8").includes("requireOperationsSession(true)")).map((path) => relative(apiRoot, path).replaceAll("\\", "/"));
    expect(open).toEqual(["operations/guard/route.ts"]);
  });

  it("keeps the authentication migration limited to FNET-owned tables", () => {
    const sql = readFileSync(join(process.cwd(), "prisma/migrations/20260924_add_app_users/migration.sql"), "utf8");
    const createdTables = [...sql.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"([^"]+)"/gi)].map((match) => match[1]);
    expect(createdTables.sort()).toEqual(["app_login_attempts", "app_sessions", "app_users"]);
    expect(sql).not.toMatch(/\b(?:ALTER|DROP)\s+TABLE\b/i);
  });
});
