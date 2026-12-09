import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, TECH_SESSION_COOKIE } from "@/server/auth";
import { revokeSession } from "@/server/services/auth-sessions";

export async function POST() {
  const store = await cookies();
  const tokens = [store.get(SESSION_COOKIE)?.value, store.get(TECH_SESSION_COOKIE)?.value].filter((value): value is string => !!value);
  let status = 200;
  if (tokens.length) {
    try {
      for (const token of tokens) await revokeSession(token);
    } catch {
      status = 503;
    }
  }
  const response = NextResponse.json({ ok: status === 200, code: status === 200 ? undefined : "SESSION_REVOCATION_FAILED" }, { status, headers: { "Cache-Control": "no-store" } });
  response.cookies.set({ name: SESSION_COOKIE, value: "", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 0 });
  response.cookies.set({ name: TECH_SESSION_COOKIE, value: "", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 0 });
  return response;
}
