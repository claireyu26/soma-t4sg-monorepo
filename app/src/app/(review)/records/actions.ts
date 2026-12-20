"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { loadCandidates } from "@/lib/data";
import { latestUploadId, loadParticipants, loadRecordOverrides, saveDataset, type SavedEdit } from "@/lib/dataset";
import { logError } from "@/lib/log";
import { rescore } from "@/lib/pipeline";
import { applyChanges, cleanChanges, fingerprintOf, type EditableField, type RecordChanges } from "@/lib/records";
import { createClient } from "@/lib/supabase/server";
import type { ParticipantRow } from "@/lib/validate";

export type RecordActionResult = { ok: true; message: string } | { ok: false; message: string };

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Fields dedup scores on: changing one means duplicate pairs need re-scoring. */
const MATCH_FIELDS: ReadonlySet<EditableField> = new Set([
  "first_name", "last_name", "dob", "gender", "student_id", "school_name", "county",
]);

const STALE = "Someone else changed the data since this page loaded, so nothing was saved. Reload the page and try again.";

/**
 * Fingerprint of the record as ingest cleaned it, before any edit. Edits never change
 * name_key, so only an edited DOB can make it differ from the current record's.
 */
function originalFingerprint(record: ParticipantRow, edit: SavedEdit | undefined): string {
  if (edit && edit.fingerprint.split("|")[0] === record.name_key) {
    const editedDob = "dob" in edit.changes;
    if (editedDob ? (edit.changes.dob ?? null) === (record.dob ?? null) : edit.fingerprint === fingerprintOf(record)) {
      return edit.fingerprint;
    }
  }
  return fingerprintOf(record);
}

async function guarded(where: string, fn: () => Promise<RecordActionResult>): Promise<RecordActionResult> {
  try {
    return await fn();
  } catch (e) {
    const ref = logError(where, e);
    const msg = (e as Error).message ?? "";
    if (/record_edits|removed_records|does not exist/i.test(msg)) {
      return { ok: false, message: "The database needs updating: run supabase/migrations/0006 in the Supabase SQL Editor." };
    }
    return { ok: false, message: `That didn't work and nothing was changed. Try again (reference ${ref}).` };
  }
}

async function loadForChange(supabase: Supabase, basedOnUploadId: number | null) {
  const latest = await latestUploadId(supabase);
  if (latest !== basedOnUploadId) return null;
  const [participants, candidates, overrides] = await Promise.all([
    loadParticipants(supabase),
    loadCandidates(supabase),
    loadRecordOverrides(supabase),
  ]);
  return { latest, participants, candidates, overrides };
}

/** Edits one record's fields. The edit is also remembered for when its file is uploaded again. */
export async function updateRecord(
  recordId: string,
  submitted: Record<string, string>,
  basedOnUploadId: number | null,
): Promise<RecordActionResult> {
  const reviewer = await requireReviewer();
  return guarded("records.update", async () => {
    if (typeof recordId !== "string" || !recordId || typeof submitted !== "object" || submitted === null) {
      return { ok: false, message: "Nothing to save." };
    }
    const supabase = await createClient();
    const data = await loadForChange(supabase, basedOnUploadId);
    if (!data) return { ok: false, message: STALE };

    const record = data.participants.find((r) => r.record_id === recordId);
    if (!record) return { ok: false, message: "That record isn't in the app any more. Reload the page." };
    const checked = cleanChanges(record, submitted);
    if (!checked.ok) return checked;
    const changes = checked.changes;
    if (Object.keys(changes).length === 0) return { ok: true, message: "No changes to save." };

    const updated = applyChanges(record, changes);
    const rows = data.participants.map((r) => (r.record_id === recordId ? updated : r));
    const needsRescore = Object.keys(changes).some((f) => MATCH_FIELDS.has(f as EditableField));
    const candidates = needsRescore ? (await rescore(rows)).candidates : data.candidates;

    // Remember the edit first (merged with earlier edits of this record), so the records
    // and the edit log can't disagree: if saving the records fails, put the log back.
    const previous = data.overrides.edits.find((e) => e.record_id === recordId);
    const fp = originalFingerprint(record, previous);
    const merged: RecordChanges = previous && previous.fingerprint === fp ? { ...previous.changes, ...changes } : changes;
    const up = await supabase.from("record_edits").upsert({ record_id: recordId, fingerprint: fp, changes: merged });
    if (up.error) throw new Error(`record_edits: ${up.error.code} ${up.error.message}`);

    const label = `Record edited by ${reviewer.email}: ${Object.keys(changes).join(", ")}`;
    const saved = await saveDataset(supabase, { participants: rows, candidates, label, candidatesLabel: needsRescore ? "re-scored by the app (dedup)" : "unchanged", expectedUploadId: data.latest });
    if (!saved.ok) {
      if (previous) await supabase.from("record_edits").upsert({ record_id: recordId, fingerprint: previous.fingerprint, changes: previous.changes });
      else await supabase.from("record_edits").delete().eq("record_id", recordId);
      return saved;
    }
    revalidatePath("/", "layout");
    const decisionNote =
      "dob" in changes ? " Past review decisions about this record will need reviewing again (its date of birth changed)." : "";
    return { ok: true, message: `Saved.${needsRescore ? " Possible duplicates were re-checked." : ""}${decisionNote}` };
  });
}

/**
 * Takes records out of the app (e.g. a teacher listed on a roster). A copy is kept so they
 * can be restored, and they stay out when their file is uploaded again.
 */
export async function deleteRecords(recordIds: string[], basedOnUploadId: number | null): Promise<RecordActionResult> {
  const reviewer = await requireReviewer();
  return guarded("records.delete", async () => {
    if (!Array.isArray(recordIds) || recordIds.length === 0) return { ok: false, message: "Select at least one record." };
    if (recordIds.length > 1000) return { ok: false, message: "Delete at most 1,000 records at a time." };
    const ids = new Set(recordIds.filter((id) => typeof id === "string"));

    const supabase = await createClient();
    const data = await loadForChange(supabase, basedOnUploadId);
    if (!data) return { ok: false, message: STALE };

    const removing = data.participants.filter((r) => ids.has(r.record_id));
    if (removing.length !== ids.size) return { ok: false, message: "Some of those records aren't in the app any more. Reload the page." };
    const rows = data.participants.filter((r) => !ids.has(r.record_id));
    // Taking records out doesn't change how the others score: just drop their pairs.
    const candidates = data.candidates.filter((c) => !ids.has(c.record_a) && !ids.has(c.record_b));

    const editBy = new Map(data.overrides.edits.map((e) => [e.record_id, e]));
    const ins = await supabase.from("removed_records").upsert(
      removing.map((r) => ({ record_id: r.record_id, fingerprint: originalFingerprint(r, editBy.get(r.record_id)), row_data: r })),
    );
    if (ins.error) throw new Error(`removed_records: ${ins.error.code} ${ins.error.message}`);

    const saved = await saveDataset(supabase, {
      participants: rows,
      candidates,
      label: `${removing.length} record${removing.length === 1 ? "" : "s"} deleted by ${reviewer.email}`,
      candidatesLabel: "unchanged (pairs of deleted records dropped)",
      expectedUploadId: data.latest,
    });
    if (!saved.ok) {
      await supabase.from("removed_records").delete().in("record_id", [...ids]);
      return saved;
    }
    revalidatePath("/", "layout");
    return {
      ok: true,
      message: `Deleted ${removing.length} record${removing.length === 1 ? "" : "s"}. They're listed under "Deleted records" and can be restored.`,
    };
  });
}

/** Puts a deleted record back. */
export async function restoreRecord(recordId: string, basedOnUploadId: number | null): Promise<RecordActionResult> {
  await requireReviewer();
  return guarded("records.restore", async () => {
    if (typeof recordId !== "string" || !recordId) return { ok: false, message: "No record given." };
    const supabase = await createClient();
    const data = await loadForChange(supabase, basedOnUploadId);
    if (!data) return { ok: false, message: STALE };

    const entry = data.overrides.removed.find((r) => r.record_id === recordId);
    if (!entry) return { ok: false, message: "That record was already restored. Reload the page." };
    if (data.participants.some((r) => r.record_id === recordId)) {
      // Its file was uploaded again with someone else in that row: just forget the deletion.
      await supabase.from("removed_records").delete().eq("record_id", recordId);
      revalidatePath("/records");
      return { ok: true, message: "A record with that ID is already in the app (its file was uploaded again), so only the deletion was cleared." };
    }
    const rows = [...data.participants, entry.row_data];
    const { candidates } = await rescore(rows);
    const saved = await saveDataset(supabase, {
      participants: rows,
      candidates,
      label: "Deleted record restored",
      candidatesLabel: "re-scored by the app (dedup)",
      expectedUploadId: data.latest,
    });
    if (!saved.ok) return saved;
    const del = await supabase.from("removed_records").delete().eq("record_id", recordId);
    if (del.error) logError("records.restore.forget", new Error(`${del.error.code} ${del.error.message}`));
    revalidatePath("/", "layout");
    return { ok: true, message: "Restored." };
  });
}
