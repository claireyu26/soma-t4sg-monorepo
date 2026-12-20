"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireReviewer } from "@/lib/auth";
import {
  MAX_ROSTER_BYTES,
  MAX_UPLOAD_FIELD_LENGTH,
  UPLOAD_FIELD_COLUMNS,
  UPLOAD_FIELD_LABELS,
  type UploadFieldColumn,
} from "@/lib/contract";
import {
  aliasCsvForIngest,
  latestUploadId,
  loadParticipants,
  loadPastDecisions,
  loadRecordOverrides,
  saveDataset,
} from "@/lib/dataset";
import { fileFacts, logError, logInfo } from "@/lib/log";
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
  type KeptUploadField,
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
      /** Rows that got a reviewer's earlier edit again / were left out because a reviewer deleted them. */
      reappliedEdits: number;
      reappliedDeletions: number;
      uploadFields: Partial<Record<UploadFieldColumn, string>>;
      /** Fields left blank but kept from the earlier upload of the same file. */
      keptUploadFields: KeptUploadField[];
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
  const uploads = formData.getAll("rosters").filter((f): f is File => f instanceof File);
  const started = Date.now();
  try {
    await requireReviewer();
    const result = await processRostersInner(formData, save);
    logInfo("upload.rosters", {
      save,
      ok: result.ok,
      ms: Date.now() - started,
      files: fileFacts(uploads),
      ...(result.ok ? { rows: result.summary.participantCount, notImported: result.notImported.length } : { message: result.message }),
    });
    return result;
  } catch (e) {
    unstable_rethrow(e); // redirects (signed out, not approved) must still happen
    // Anything unexpected: log it with a reference code and show a message, instead of
    // throwing (which would replace the whole page with an error screen).
    const ref = logError("upload.rosters", e, { save, ms: Date.now() - started, files: fileFacts(uploads) });
    const detail = e instanceof Error && e.message ? ` (${e.message.slice(0, 300)})` : "";
    return {
      ok: false,
      message: `Something went wrong while ${save ? "saving" : "cleaning"} these files, and nothing was saved${detail}. Try again; if it keeps happening, send the team reference ${ref}.`,
    };
  }
}

async function processRostersInner(formData: FormData, save: boolean): Promise<RosterResult> {
  // Callers check requireReviewer() first.

  // Empty (0-byte) files are kept: ingest lists them as "The file is empty" by name.
  const uploads = formData.getAll("rosters").filter((f): f is File => f instanceof File && f.name !== "");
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

  const uploadFields: Partial<Record<UploadFieldColumn, string>> = {};
  for (const c of UPLOAD_FIELD_COLUMNS) {
    const v = String(formData.get(c) ?? "").replace(/\s+/g, " ").trim();
    if (v.length > MAX_UPLOAD_FIELD_LENGTH) {
      return { ok: false, message: `${UPLOAD_FIELD_LABELS[c]} is too long (${MAX_UPLOAD_FIELD_LENGTH} characters at most).` };
    }
    if (v) uploadFields[c] = v;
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
    try {
      files.push({ name, data: new Uint8Array(await f.arrayBuffer()) });
    } catch (e) {
      logError("upload.rosters.readFile", e, { file: fileFacts([f]) });
      return { ok: false, message: `"${name}" arrived incomplete. Choose it again and retry.` };
    }
  }

  const supabase = await createClient();
  let existing: ParticipantRow[], past: PastDecision[], basedOn: number | null, aliasCsv: string;
  let overrides: Awaited<ReturnType<typeof loadRecordOverrides>>;
  try {
    // Read the version first: if anyone saves after this, our save is refused.
    basedOn = await latestUploadId(supabase);
    [existing, past, aliasCsv, overrides] = await Promise.all([
      loadParticipants(supabase),
      loadPastDecisions(supabase),
      aliasCsvForIngest(supabase),
      loadRecordOverrides(supabase),
    ]);
  } catch (e) {
    const ref = logError("upload.rosters.readCurrent", e);
    const needsMigration = /column .* does not exist|record_edits|removed_records/i.test((e as Error).message);
    return {
      ok: false,
      message: needsMigration
        ? "The database needs updating: run supabase/migrations/0006 in the Supabase SQL Editor."
        : `Couldn't read the current data. Try again, or tell the team (reference ${ref}).`,
    };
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
    result = await runPipeline({ files, existing, removeFiles, schoolYear, aliasCsv, uploadFields, overrides });
  } catch (e) {
    // pipeline.ts already logged the details (step, exit code, stderr).
    return { ok: false, message: `Cleaning failed and nothing was saved. ${(e as Error).message}` };
  }

  if (result.newRowCount === 0 && result.reappliedDeletions === 0) {
    return {
      ok: false,
      message:
        "Nothing was saved: no student rows were found in " +
        (files.length === 1 ? `"${files[0].name}".` : "these files.") +
        (result.notImported.length
          ? ` Couldn't read: ${result.notImported.join("; ")}`
          : " The file has a header row but no students under it, or no column the app recognises as a name."),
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
    reappliedEdits: result.reappliedEdits,
    reappliedDeletions: result.reappliedDeletions,
    uploadFields,
    keptUploadFields: result.keptUploadFields,
  };
}

export type RemoveResult = { ok: true; removed: number; remaining: number } | { ok: false; message: string };

/** Takes every row from one roster file out of the app and re-scores duplicates. */
export async function removeRosterFile(fileName: string, basedOnUploadId: number | null): Promise<RemoveResult> {
  try {
    await requireReviewer();
    return await removeRosterFileInner(fileName, basedOnUploadId);
  } catch (e) {
    unstable_rethrow(e);
    const ref = logError("upload.removeFile", e);
    return { ok: false, message: `Removing the file failed and nothing was changed. Try again (reference ${ref}).` };
  }
}

async function removeRosterFileInner(fileName: string, basedOnUploadId: number | null): Promise<RemoveResult> {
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
    logError("upload.removeFile.rescore", e);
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
