"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { logError } from "@/lib/log";
import { isMergeField, isMergeRule } from "@/lib/merge";
import { createClient } from "@/lib/supabase/server";

export type MergeActionResult = { ok: true } | { ok: false; message: string };

function failed(where: string, error: { code?: string; message: string }): MergeActionResult {
  const ref = logError(where, new Error(`${error.code ?? ""} ${error.message}`));
  if (error.code === "42P01" || error.code === "PGRST205") {
    return { ok: false, message: "The database needs updating: run supabase/migrations/0006 in the Supabase SQL Editor." };
  }
  return { ok: false, message: `Couldn't save that. Try again (reference ${ref}).` };
}

/** Sets the default rule for which value to keep when a merged person's records disagree. */
export async function saveMergeSettings(rule: string, preferredFile: string | null): Promise<MergeActionResult> {
  await requireReviewer();
  if (!isMergeRule(rule)) return { ok: false, message: "Unknown rule." };
  const file = rule === "prefer_file" ? (preferredFile ?? "").trim() : "";
  if (rule === "prefer_file" && !file) return { ok: false, message: "Choose the file to prefer." };
  if (file.length > 500) return { ok: false, message: "That file name is too long." };

  const supabase = await createClient();
  const { error } = await supabase.from("merge_settings").upsert({ id: 1, rule, preferred_file: file || null });
  if (error) return failed("merge.saveSettings", error);
  revalidatePath("/merge");
  revalidatePath("/export");
  return { ok: true };
}

/**
 * Picks which record's value a merged person keeps for one field (recordId), or clears
 * the pick (null) so the default rule applies again.
 */
export async function setMergeChoice(groupKey: string, field: string, recordId: string | null): Promise<MergeActionResult> {
  await requireReviewer();
  if (typeof groupKey !== "string" || !groupKey || groupKey.length > 20_000) return { ok: false, message: "Bad request." };
  if (!isMergeField(field)) return { ok: false, message: "Unknown field." };
  if (recordId !== null && (typeof recordId !== "string" || !groupKey.split(",").includes(recordId))) {
    return { ok: false, message: "That record isn't part of this person. Reload the page." };
  }

  const supabase = await createClient();
  const { error } =
    recordId === null
      ? await supabase.from("merge_choices").delete().eq("group_key", groupKey).eq("field", field)
      : await supabase.from("merge_choices").upsert({ group_key: groupKey, field, record_id: recordId });
  if (error) return failed("merge.setChoice", error);
  revalidatePath("/merge");
  revalidatePath("/export");
  return { ok: true };
}
