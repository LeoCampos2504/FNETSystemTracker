import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), status: vi.fn(), start: vi.fn(), download: vi.fn() }));
vi.mock("@/server/services/auth-sessions", () => ({ requireAdminSession: mocks.authorize }));
vi.mock("@/server/services/bas-fuel-export", () => ({
  basFuelExportStatus: mocks.status, downloadBasFuel: mocks.download, startBasFuelExport: mocks.start,
}));
import { GET, POST } from "./route";

const url = "https://fnet.example.invalid/api/operations/bas-fuel-export";
beforeEach(() => vi.resetAllMocks());

it("rejects all export operations without an admin session", async () => {
  mocks.authorize.mockImplementation(() => ({ ok: false, response: new Response(null, { status: 403 }) }));
  expect((await GET(new Request(url))).status).toBe(403);
  expect((await GET(new Request(url + "?csv=1"))).status).toBe(403);
  expect((await POST(new Request(url, { method: "POST" }))).status).toBe(403);
  expect(mocks.status).not.toHaveBeenCalled();
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.start).not.toHaveBeenCalled();
});

it("checks the origin before starting and returns a private download for the authenticated owner", async () => {
  mocks.authorize.mockResolvedValue({ ok: true, user: { id: "admin-id" } });
  expect((await POST(new Request(url, { method: "POST", headers: { "Sec-Fetch-Site": "cross-site" } }))).status).toBe(403);
  expect(mocks.start).not.toHaveBeenCalled();
  mocks.start.mockReturnValue({ running: true });
  expect(await (await POST(new Request(url, { method: "POST" }))).json()).toEqual({ running: true });
  expect(mocks.start).toHaveBeenCalledWith("admin-id");
  mocks.download.mockReturnValue("test");
  const download = await GET(new Request(url + "?csv=1"));
  expect(mocks.download).toHaveBeenCalledWith("admin-id");
  expect(download.headers.get("Cache-Control")).toBe("private, no-store");
  expect(download.headers.get("Content-Disposition")).toContain("attachment");
});
