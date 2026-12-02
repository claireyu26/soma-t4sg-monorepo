import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";

export type Reviewer = { email: string };

/**
 * Data-access gate. Call at the top of every page, Server Action and Route
 * Handler that touches records. Redirects signed-out users to /login and
 * signed-in users who aren't on the reviewers allowlist to /not-approved.
 */
export const requireReviewer = cache(async (): Promise<Reviewer> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims?.email;
  if (!email) redirect("/login");

  const { data: approved, error } = await supabase.rpc("is_reviewer");
  if (error) throw new Error(`Could not check reviewer access: ${error.message}`);
  if (!approved) redirect("/not-approved");

  return { email: String(email).toLowerCase() };
});
