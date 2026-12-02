import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Where the sign-up confirmation email links to. Handles both link styles Supabase can
 * send (?code=... and ?token_hash=...&type=...), signs the person in, and sends them on.
 * New accounts land on /not-approved until a reviewer approves them.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  const supabase = await createClient();
  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && type) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }

  const to = request.nextUrl.clone();
  to.search = "";
  to.pathname = ok ? "/" : "/login";
  if (!ok) to.searchParams.set("confirm", "failed");
  return NextResponse.redirect(to);
}
