"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { MAX_ROSTER_BYTES } from "@/lib/contract";
import {
  aliasCsvForIngest,
  latestUploadId,
  loadParticipants,
  loadPastDecisions,
  saveDataset,
} from "@/lib/dataset";
import { compareDecisionsToData, fingerprint, type PastDecision } from "@/lib/decisions";
import {
  fileOf,
  isSchoolYear,
  MAX_ROSTER_FILES,
  olderVersions,
  rescore,
  ROSTER_EXTENSIONS,
  runPipeline,
  safeFileName,
  type LeftOutRow,
  type RosterFile,
} from "@/lib/pipeline";
import { createClient } from "@/lib/supabase/server";
import { summarize, type DatasetSummary, type Issue, type ParticipantRow } from "@/lib/validate";

export type RosterResult =
  | {
      ok: true;
      saved: boolean;
      files: string[];
      newRowCount: number;
      replacedRowCount: number;
      keptRowCount: number;
      summary: DatasetSummary;
      ingestLog: string;
      attention: string[];
      leftOut: LeftOutRow[];
      notImported: string[];
      skipped: Issue[];
      decisionImpact: { orphaned: number; changed: number };
      /** New file name -> files already in the app it looks like an older version of. */
      olderVersions: Record<string, string[]>;
      /** The data version this preview was made from; send it back when saving. */
      basedOnUploadId: number | null;
    }
  | { ok: false; message: string };

function impact(participants: ParticipantRow[], past: PastDecision[]) {
  const current = new Map(participants.map((p) => [p.record_id, fingerprint(p.name_key, p.dob)]));
  return compareDecisionsToData(past, current);
}

function parseExpected(v: FormDataEntryValue | null): number | null | undefined {
  if (v === null) return undefined;
  if (v === "" || v === "null") return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : undefined;
}

/**
 * Cleans raw roster files with ingest/, adds them to the records already in the app (a
 * file with the same name, or one ticked under "older versions", replaces its earlier
 * rows), and re-scores duplicates across everything with dedup/.
 * With save=false nothing is written: it's a preview.
 */
export async function processRosters(formData: FormData, save: boolean): Promise<RosterResult> {
  await requireReviewer();

  const uploads = formData.getAll("rosters").filter((f): f is File => f instanceof File && f.size > 0);
  if (uploads.length === 0) return { ok: false, message: "Choose at least one roster file." };
  if (uploads.length > MAX_ROSTER_FILES) {
    return { ok: false, message: `Upload at most ${MAX_ROSTER_FILES} files at a time.` };
  }
  const total = uploads.reduce((n, f) => n + f.size, 0);
  if (total > MAX_ROSTER_BYTES) return { ok: false, message: "The files are too large (50 MB total maximum)." };

  const schoolYear = String(formData.get("schoolYear") ?? "").trim() || null;
  if (schoolYear && !isSchoolYear(schoolYear)) {
    return { ok: false, message: `School year should look like 2025-26 (got "${schoolYear}").` };
  }

  const files: RosterFile[] = [];
  const names = new Set<string>();
  for (const f of uploads) {
    const name = safeFileName(f.name);
    if (!name) {
      return {
        ok: false,
        message: `"${f.name}" can't be read. Use ${ROSTER_EXTENSIONS.join(", ")} files (save old .xls/.doc files in the newer format first).`,
      };
    }
    if (names.has(name.toLowerCase())) return { ok: false, message: `"${name}" was chosen twice.` };
    names.add(name.toLowerCase());
    files.push({ name, data: new Uint8Array(await f.arrayBuffer()) });
  }

  const supabase = await createClient();
  let existing: ParticipantRow[], past: PastDecision[], basedOn: number | null, aliasCsv: string;
  try {
    // Read the version first: if anyone saves after this, our save is refused.
    basedOn = await latestUploadId(supabase);
    [existing, past, aliasCsv] = await Promise.all([
      loadParticipants(supabase),
      loadPastDecisions(supabase),
      aliasCsvForIngest(supabase),
    ]);
  } catch (e) {
    console.error("reading current data failed:", (e as Error).message);
    return { ok: false, message: "Couldn't read the current data. Try again, or tell the team." };
  }

  const expected = parseExpected(formData.get("basedOnUploadId"));
  if (save) {
    if (expected === undefined) return { ok: false, message: "Click Clean and preview again before saving." };
    if (expected !== basedOn) {
      return {
        ok: false,
        message: "Someone else changed the data since your preview, so nothing was saved. Click Clean and preview again.",
      };
    }
  }

  const existingFiles = [...new Set(existing.map((r) => fileOf(r.source_file)))];
  const removeFiles = formData.getAll("removeFiles").map(String).filter((n) => existingFiles.includes(n));

  let result;
  try {
    result = await runPipeline({ files, existing, removeFiles, schoolYear, aliasCsv });
  } catch (e) {
    console.error("pipeline failed:", (e as Error).message);
    return { ok: false, message: `Cleaning failed and nothing was saved. ${(e as Error).message}` };
  }

  if (result.participants.length === 0) {
    return {
      ok: false,
      message:
        "No student rows were found in these files, so nothing was saved." +
        (result.notImported.length ? ` Not read: ${result.notImported.join("; ")}` : ""),
    };
  }

  if (save) {
    const label = files.map((f) => f.name).join(", ") + (removeFiles.length ? ` (removed ${removeFiles.join(", ")})` : "");
    const saved = await saveDataset(supabase, {
      participants: result.participants,
      candidates: result.candidates,
      label,
      expectedUploadId: basedOn,
    });
    if (!saved.ok) return saved;
    revalidatePath("/", "layout");
  }

  return {
    ok: true,
    saved: save,
    files: files.map((f) => f.name),
    newRowCount: result.newRowCount,
    replacedRowCount: result.replacedRowCount,
    keptRowCount: result.keptRowCount,
    summary: summarize(result.participants, result.candidates),
    ingestLog: result.ingestLog,
    attention: result.attention,
    leftOut: result.leftOut,
    notImported: result.notImported,
    skipped: result.skipped.slice(0, 50),
    decisionImpact: impact(result.participants, past),
    olderVersions: olderVersions(files.map((f) => f.name), existingFiles),
    basedOnUploadId: basedOn,
  };
}

export type RemoveResult = { ok: true; removed: number; remaining: number } | { ok: false; message: string };

/** Takes every row from one roster file out of the app and re-scores duplicates. */
export async function removeRosterFile(fileName: string, basedOnUploadId: number | null): Promise<RemoveResult> {
  await requireReviewer();
  if (typeof fileName !== "string" || !fileName) return { ok: false, message: "No file given." };

  const supabase = await createClient();
  const latest = await latestUploadId(supabase);
  if (latest !== basedOnUploadId) {
    return { ok: false, message: "Someone else changed the data since this page loaded. Reload and try again." };
  }
  const existing = await loadParticipants(supabase);
  const remaining = existing.filter((r) => fileOf(r.source_file) !== fileName);
  if (remaining.length === existing.length) return { ok: false, message: `"${fileName}" isn't in the app. Reload the page.` };

  let candidates;
  try {
    ({ candidates } = await rescore(remaining));
  } catch (e) {
    console.error("rescore failed:", (e as Error).message);
    return { ok: false, message: `Re-scoring failed and nothing was changed. ${(e as Error).message}` };
  }

  const saved = await saveDataset(supabase, {
    participants: remaining,
    candidates,
    label: `Removed ${fileName}`,
    expectedUploadId: latest,
  });
  if (!saved.ok) return saved;
  revalidatePath("/", "layout");
  return { ok: true, removed: existing.length - remaining.length, remaining: remaining.length };
}
