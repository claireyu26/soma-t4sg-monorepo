// Receives errors that happened in the browser (see src/lib/client-errors.ts) and writes
// them to the server logs, so a crash someone saw on their own computer shows up in Render's
// logs with its reference code. Only signed-in users can post; nothing is stored.

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 16 * 1024;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims?.email;
  if (!email) return new Response(null, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_BYTES) return new Response(null, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const error = (body.error ?? {}) as Record<string, unknown>;
  console.error(
    JSON.stringify({
      level: "error",
      source: "browser",
      ref: str(body.ref, 20),
      where: str(body.where, 100),
      page: str(body.page, 200),
      user: String(email).toLowerCase(),
      userAgent: str(body.userAgent, 300),
      at: new Date().toISOString(),
      extra: body.extra,
      error: {
        name: str(error.name, 100),
        message: str(error.message, 2000),
        digest: str(error.digest, 100),
        stack: str(error.stack, 3000),
      },
    }),
  );
  return new Response(null, { status: 204 });
}
