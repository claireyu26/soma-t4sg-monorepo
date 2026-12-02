"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { latestUploadId, loadAppAliases, loadParticipants, loadRepoAliases, saveDataset } from "@/lib/dataset";
import { rescore } from "@/lib/pipeline";
import { applyAlias, knownKeys, officialSchools, schoolKey } from "@/lib/schools";
import { createClient } from "@/lib/supabase/server";

export type AliasResult = { ok: true; changed: number } | { ok: false; message: string };

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/**
 * Says which school a raw school value means. Saves it for future uploads, fills in the
 * school on matching records already in the app, and re-scores duplicates (school is
 * part of the score).
 */
export async function addSchoolAlias(
  rawValue: string,
  schoolName: string,
  county: string,
  basedOnUploadId: number | null,
): Promise<AliasResult> {
  await requireReviewer();
  const raw = clean(rawValue);
  const name = clean(schoolName);
  let cty = clean(county);
  const key = schoolKey(raw);
  if (!key) return { ok: false, message: "No school value given." };
  if (!name) return { ok: false, message: "Pick or type the official school name." };
  if (name.length > 200 || cty.length > 100) return { ok: false, message: "That name is too long." };

  const supabase = await createClient();
  const [{ aliases: repo }, added] = await Promise.all([loadRepoAliases(), loadAppAliases(supabase)]);

  // Don't contradict the repo's table: ingest would refuse the whole alias table.
  const repoHas = knownKeys(repo).get(key);
  if (repoHas && repoHas !== name) {
    return { ok: false, message: `"${raw}" already means ${repoHas} in the team's school list.` };
  }
  if (added.some((a) => a.raw_key === key)) {
    return { ok: false, message: `"${raw}" was already matched. Reload the page.` };
  }
  // Same official school: reuse its county so the export stays consistent.
  const known = officialSchools([...repo, ...added]).find((s) => s.name.toLowerCase() === name.toLowerCase());
  const finalName = known?.name ?? name;
  if (known?.county) cty = known.county;

  const latest = await latestUploadId(supabase);
  if (latest !== basedOnUploadId) {
    return { ok: false, message: "Someone else changed the data since this page loaded. Reload and try again." };
  }

  const existing = await loadParticipants(supabase);
  const { rows, changed } = applyAlias(existing, key, { name: finalName, county: cty || null });

  let candidates;
  try {
    ({ candidates } = await rescore(rows));
  } catch (e) {
    console.error("rescore failed:", (e as Error).message);
    return { ok: false, message: `Re-scoring failed and nothing was changed. ${(e as Error).message}` };
  }

  const ins = await supabase
    .from("school_aliases")
    .insert({ raw_key: key, raw_value: raw, school_name: finalName, county: cty || null });
  if (ins.error) {
    console.error("insert alias failed:", ins.error.code, ins.error.message);
    return {
      ok: false,
      message:
        ins.error.code === "42P01" || ins.error.code === "PGRST205"
          ? "The database needs updating: run supabase/migrations/0004 in the Supabase SQL Editor."
          : "Could not save the school. Try again.",
    };
  }

  if (changed > 0) {
    const saved = await saveDataset(supabase, {
      participants: rows,
      candidates,
      label: `School matched: "${raw}" = ${finalName}`,
      candidatesLabel: "re-scored by the app (dedup)",
      expectedUploadId: latest,
    });
    if (!saved.ok) {
      // Keep the alias table and the records in step: undo the alias if the records didn't save.
      await supabase.from("school_aliases").delete().eq("raw_key", key);
      return saved;
    }
  }

  revalidatePath("/", "layout");
  return { ok: true, changed };
}

/** Removes a school match added in the app. Records already filled in keep their school until their file is uploaded again. */
export async function removeSchoolAlias(rawKey: string): Promise<AliasResult> {
  await requireReviewer();
  if (typeof rawKey !== "string" || !rawKey) return { ok: false, message: "No school given." };
  const supabase = await createClient();
  const { error } = await supabase.from("school_aliases").delete().eq("raw_key", rawKey);
  if (error) {
    console.error("delete alias failed:", error.code, error.message);
    return { ok: false, message: "Could not remove it. Try again." };
  }
  revalidatePath("/schools");
  return { ok: true, changed: 0 };
}
