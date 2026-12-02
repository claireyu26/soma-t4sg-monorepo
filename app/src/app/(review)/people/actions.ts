"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type PeopleResult = { ok: true } | { ok: false; message: string };

const MIGRATION_HINT = "The database needs updating: run supabase/migrations/0005 in the Supabase SQL Editor.";

async function call(fn: "approve_access" | "decline_access" | "remove_reviewer", email: string): Promise<PeopleResult> {
  await requireReviewer();
  if (typeof email !== "string" || !email.includes("@")) return { ok: false, message: "No email given." };
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, { p_email: email.toLowerCase() });
  if (error) {
    console.error(`${fn} failed:`, error.code, error.message);
    if (error.code === "PGRST202") return { ok: false, message: MIGRATION_HINT };
    if (error.code === "P0001" || error.code === "P0002") return { ok: false, message: error.message };
    return { ok: false, message: "That didn't work. Reload the page and try again." };
  }
  revalidatePath("/people");
  return { ok: true };
}

export async function approveAccess(email: string) {
  return call("approve_access", email);
}

export async function declineAccess(email: string) {
  return call("decline_access", email);
}

export async function removeReviewer(email: string) {
  return call("remove_reviewer", email);
}
