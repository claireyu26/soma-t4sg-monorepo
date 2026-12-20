import "server-only";
import { readFile } from "node:fs/promises";
import { fetchAll } from "./db";
import type { PastDecision } from "./decisions";
import { repoAliasPath } from "./pipeline";
import type { RecordChanges, RecordEdit, RemovedRecord } from "./records";
import { mergedAliasCsv, parseAliasCsv, type Alias } from "./schools";
import type { createClient } from "./supabase/server";
import type { CandidateRow, ParticipantRow } from "./validate";

// Reading and saving the whole dataset, shared by the Upload and Schools pages.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const PARTICIPANT_SELECT =
  "record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated, dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event, school_year, source_file, source_row, cleaning_flags, person_id, event_name, sport_name, school_district, role_raw, uploaded_at";

/** The newest uploads.id, or null if nothing was ever uploaded. Saves check it hasn't changed. */
export async function latestUploadId(supabase: Supabase): Promise<number | null> {
  const { data, error } = await supabase.from("uploads").select("id").order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`Could not read uploads: ${error.message}`);
  return data ? Number(data.id) : null;
}

export async function loadParticipants(supabase: Supabase): Promise<ParticipantRow[]> {
  return fetchAll<ParticipantRow>((from, to) =>
    supabase.from("participants").select(PARTICIPANT_SELECT).order("record_id").range(from, to),
  );
}

export async function loadPastDecisions(supabase: Supabase): Promise<PastDecision[]> {
  return fetchAll<PastDecision>((from, to) =>
    supabase.from("decisions").select("record_a, record_b, fingerprint_a, fingerprint_b").order("id").range(from, to),
  );
}

export async function loadAppAliases(supabase: Supabase): Promise<(Alias & { raw_key: string; added_by: string; added_at: string })[]> {
  const { data, error } = await supabase
    .from("school_aliases")
    .select("raw_key, raw_value, school_name, county, added_by, added_at")
    .order("raw_value");
  if (error) throw new Error(`Could not read school aliases: ${error.message}`);
  return data ?? [];
}

export async function loadRepoAliases(): Promise<{ csv: string; aliases: Alias[] }> {
  const csv = await readFile(repoAliasPath(), "utf-8");
  return { csv, aliases: parseAliasCsv(csv) };
}

/** The alias table to give ingest: the repo's, plus aliases added in the app. */
export async function aliasCsvForIngest(supabase: Supabase): Promise<string> {
  const [{ csv, aliases }, added] = await Promise.all([loadRepoAliases(), loadAppAliases(supabase)]);
  return mergedAliasCsv(csv, aliases, added);
}

export type SavedEdit = RecordEdit & { changed_by: string; changed_at: string };
export type SavedRemoval = RemovedRecord & { row_data: ParticipantRow; changed_by: string; changed_at: string };

/** Edits and deletions made on the Records page (migration 0006). */
export async function loadRecordOverrides(supabase: Supabase): Promise<{ edits: SavedEdit[]; removed: SavedRemoval[] }> {
  const [edits, removed] = await Promise.all([
    fetchAll<SavedEdit>((from, to) =>
      supabase.from("record_edits").select("record_id, fingerprint, changes, changed_by, changed_at").order("record_id").range(from, to),
    ),
    fetchAll<SavedRemoval>((from, to) =>
      supabase
        .from("removed_records")
        .select("record_id, fingerprint, row_data, changed_by, changed_at")
        .order("changed_at", { ascending: false })
        .order("record_id")
        .range(from, to),
    ),
  ]);
  return { edits: edits.map((e) => ({ ...e, changes: (e.changes ?? {}) as RecordChanges })), removed };
}

export type SaveResult = { ok: true } | { ok: false; message: string };

/**
 * Replaces participants and pairs in one transaction. Refuses (and saves nothing) if
 * anyone saved since `expectedUploadId` was read.
 */
export async function saveDataset(
  supabase: Supabase,
  args: { participants: ParticipantRow[]; candidates: CandidateRow[]; label: string; candidatesLabel?: string; expectedUploadId: number | null },
): Promise<SaveResult> {
  const { error } = await supabase.rpc("save_dataset", {
    p_participants: args.participants,
    p_candidates: args.candidates,
    p_participants_file: args.label.length > 500 ? `${args.label.slice(0, 480)}…` : args.label,
    p_candidates_file: args.candidatesLabel ?? "scored by the app (dedup)",
    p_expected_upload_id: args.expectedUploadId,
  });
  if (!error) return { ok: true };
  if (error.code === "P0409") {
    return {
      ok: false,
      message: "Someone else changed the data while you were working, so nothing was saved. Reload the page and try again.",
    };
  }
  if (error.code === "PGRST202") {
    return { ok: false, message: "The database needs updating: run supabase/migrations/0004 in the Supabase SQL Editor." };
  }
  // Log the code and message only: error details can contain row values (PII).
  console.error("save_dataset failed:", error.code, error.message);
  return { ok: false, message: "Saving failed and nothing was changed. Try again, or tell the team." };
}
