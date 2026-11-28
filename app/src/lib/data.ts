import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "./db";
import { replayDecisions, type DecisionEvent } from "./decisions";
import type { QueueRecord } from "./queue";
import type { CandidateRow, ParticipantRow } from "./validate";

// One literal string (not concatenated) so supabase-js can type the result.
const RECORD_COLUMNS =
  "record_id, first_name, last_name, full_name_raw, dob, dob_is_estimated, dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event, school_year, source_file, source_row, cleaning_flags";

/** Everything the queue needs, read as the signed-in user (row level security applies). */
export async function loadReviewData(supabase: SupabaseClient) {
  const [candidates, events, records] = await Promise.all([
    fetchAll<CandidateRow>((from, to) =>
      supabase
        .from("match_candidates")
        .select("record_a, record_b, score, reasons")
        .order("record_a")
        .order("record_b")
        .range(from, to),
    ),
    loadDecisionEvents(supabase),
    fetchAll<QueueRecord>((from, to) =>
      supabase.from("participants").select(RECORD_COLUMNS).order("record_id").range(from, to),
    ),
  ]);

  return {
    candidates,
    records: new Map(records.map((r) => [r.record_id, r])),
    events,
    active: replayDecisions(events),
    decisionCount: events.length,
  };
}

// Every contract column, for the export. Single literal string so supabase-js can type it.
const EXPORT_SELECT =
  "record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated, dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event, school_year, source_file, source_row, cleaning_flags, person_id";

/** Everything the export needs: all participant columns, candidates and decisions. */
export async function loadExportData(supabase: SupabaseClient) {
  const [participants, candidates, events] = await Promise.all([
    fetchAll<ParticipantRow>((from, to) =>
      supabase.from("participants").select(EXPORT_SELECT).order("record_id").range(from, to),
    ),
    fetchAll<CandidateRow>((from, to) =>
      supabase
        .from("match_candidates")
        .select("record_a, record_b, score, reasons")
        .order("record_a")
        .order("record_b")
        .range(from, to),
    ),
    loadDecisionEvents(supabase),
  ]);
  return { participants, candidates, active: replayDecisions(events) };
}

/** The whole decision log, oldest first. */
export function loadDecisionEvents(supabase: SupabaseClient) {
  return fetchAll<DecisionEvent>((from, to) =>
    supabase
      .from("decisions")
      .select("id, record_a, record_b, decision, reviewed_by, reviewed_at")
      .order("id")
      .range(from, to),
  );
}

/** Decision history for one pair (record_a < record_b), oldest first. */
export async function loadPairEvents(supabase: SupabaseClient, a: string, b: string) {
  const { data, error } = await supabase
    .from("decisions")
    .select("record_a, record_b, decision, reviewed_by, reviewed_at")
    .eq("record_a", a)
    .eq("record_b", b)
    .order("id");
  if (error) throw new Error(`Could not read decisions: ${error.message}`);
  return (data ?? []) as DecisionEvent[];
}
