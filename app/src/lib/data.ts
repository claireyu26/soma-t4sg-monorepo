import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "./db";
import { appliesTo, fingerprint, replayDecisions, type DecisionEvent } from "./decisions";
import { DEFAULT_MERGE_SETTINGS, isMergeField, isMergeRule, type MergeChoice, type MergeSettings } from "./merge";
import type { QueueRecord } from "./queue";
import type { CandidateRow, ParticipantRow } from "./validate";

// Literal strings (not concatenated) so supabase-js can type the results.
const RECORD_COLUMNS =
  "record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated, dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event, school_year, source_file, source_row, cleaning_flags, event_name, sport_name, school_district";
const EXPORT_SELECT =
  "record_id, first_name, last_name, full_name_raw, name_key, dob, dob_is_estimated, dob_raw, grade, gender, role, school_name, school_raw, county, student_id, event, school_year, source_file, source_row, cleaning_flags, person_id, event_name, sport_name, school_district, uploaded_at";
const DECISION_SELECT =
  "id, record_a, record_b, decision, reviewed_by, reviewed_at, fingerprint_a, fingerprint_b, score";

export function loadCandidates(supabase: SupabaseClient) {
  return fetchAll<CandidateRow>((from, to) =>
    supabase
      .from("match_candidates")
      .select("record_a, record_b, score, reasons")
      .order("record_a")
      .order("record_b")
      .range(from, to),
  );
}

/** record_id -> fingerprint of the student currently behind it. */
function fingerprintsOf(rows: { record_id: string; name_key: string; dob: string | null }[]) {
  return new Map(rows.map((r) => [r.record_id, fingerprint(r.name_key, r.dob)]));
}

/**
 * Decisions that still apply to the current data, plus how many don't (record IDs that
 * now belong to different students). Everything except the log page uses only these.
 */
function applicableDecisions(events: DecisionEvent[], fingerprints: Map<string, string>) {
  const applicable = events.filter((e) => appliesTo(e, fingerprints));
  return { applicable, staleCount: events.length - applicable.length };
}

/** Everything the queue, overview and log need, read as the signed-in user (RLS applies). */
export async function loadReviewData(supabase: SupabaseClient) {
  const [candidates, events, rows] = await Promise.all([
    loadCandidates(supabase),
    loadDecisionEvents(supabase),
    fetchAll<QueueRecord & { name_key: string }>((from, to) =>
      supabase.from("participants").select(RECORD_COLUMNS).order("record_id").range(from, to),
    ),
  ]);

  const fingerprints = fingerprintsOf(rows);
  const { applicable, staleCount } = applicableDecisions(events, fingerprints);
  // name_key is only for matching; keep it out of what pages render or send to the browser.
  const records = new Map<string, QueueRecord>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropping name_key on purpose
    rows.map(({ name_key, ...r }) => [r.record_id, r]),
  );

  return {
    candidates,
    records,
    /** The full log, including decisions that no longer apply. */
    events,
    fingerprints,
    staleCount,
    active: replayDecisions(applicable),
    decisionCount: events.length,
  };
}

/** Everything the export needs: all participant columns, candidates and decisions. */
export async function loadExportData(supabase: SupabaseClient) {
  const [participants, candidates, events] = await Promise.all([
    fetchAll<ParticipantRow>((from, to) =>
      supabase.from("participants").select(EXPORT_SELECT).order("record_id").range(from, to),
    ),
    loadCandidates(supabase),
    loadDecisionEvents(supabase),
  ]);
  const { applicable, staleCount } = applicableDecisions(events, fingerprintsOf(participants));
  return { participants, candidates, staleCount, active: replayDecisions(applicable) };
}

/** The whole decision log, oldest first. */
export function loadDecisionEvents(supabase: SupabaseClient) {
  return fetchAll<DecisionEvent>((from, to) =>
    supabase.from("decisions").select(DECISION_SELECT).order("id").range(from, to),
  );
}

/**
 * Decision history for one pair (record_a < record_b), oldest first, keeping only
 * decisions that apply to the students currently behind those record IDs.
 */
export async function loadPairEvents(supabase: SupabaseClient, a: string, b: string) {
  const [events, people] = await Promise.all([
    supabase.from("decisions").select(DECISION_SELECT).eq("record_a", a).eq("record_b", b).order("id"),
    supabase.from("participants").select("record_id, name_key, dob").in("record_id", [a, b]),
  ]);
  if (events.error) throw new Error(`Could not read decisions: ${events.error.message}`);
  if (people.error) throw new Error(`Could not read participants: ${people.error.message}`);
  const fingerprints = fingerprintsOf(people.data ?? []);
  return ((events.data ?? []) as DecisionEvent[]).filter((e) => appliesTo(e, fingerprints));
}

/** The merge rule (one row, migration 0006). Defaults to "keep each record's own value". */
export async function loadMergeSettings(supabase: SupabaseClient): Promise<MergeSettings> {
  const { data, error } = await supabase.from("merge_settings").select("rule, preferred_file").eq("id", 1).maybeSingle();
  if (error) throw new Error(`Could not read merge settings: ${error.message}`);
  return data && isMergeRule(data.rule) ? { rule: data.rule, preferred_file: data.preferred_file ?? null } : DEFAULT_MERGE_SETTINGS;
}

/** Values reviewers picked by hand on the Merge conflicts page. */
export async function loadMergeChoices(supabase: SupabaseClient): Promise<MergeChoice[]> {
  const rows = await fetchAll<{ group_key: string; field: string; record_id: string }>((from, to) =>
    supabase.from("merge_choices").select("group_key, field, record_id").order("group_key").order("field").range(from, to),
  );
  return rows.filter((r): r is MergeChoice => isMergeField(r.field));
}
